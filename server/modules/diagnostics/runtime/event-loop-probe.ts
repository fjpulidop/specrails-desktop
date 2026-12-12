/**
 * Event-loop stall probe for the local server.
 *
 * One unref'd 1 s timer measures how late it fires (a coarse stall signal that
 * costs nothing while the app is idle). While the loop is busy (event-loop
 * utilization over the last tick above `busyUtilization`) it also arms
 * `monitorEventLoopDelay` for an exact maximum delay; after `quietTicksToDisarm`
 * idle ticks the histogram is disabled again, so an idle server pays only that
 * one timer per second.
 *
 * Attribution: `operationTiming()` measures how long each HTTP handler chain
 * ran before yielding, and `noteOperation` takes the same report from other
 * measured server work (`server/util/sync-timing.ts`). A stall is named after
 * the longest such run inside its window only when that run explains at least
 * half of it; otherwise it stays unattributed rather than blaming whatever ran
 * nearby. Every run of 50 ms or more also feeds per-minute totals, so the last
 * hour's lag percentiles, stalled time and top offenders are in `snapshot()`.
 */
import { monitorEventLoopDelay, performance, type EventLoopUtilization, type ELDHistogram } from 'node:perf_hooks'
import type { NextFunction, Request, Response } from 'express'
import { appendStall, DEFAULT_STALL_THRESHOLD_MS, operationLabel, percentile, topOperations, type EventLoopWindow, type OperationStat, type StallRecord, type StallSnapshot } from '../domain'

/** Synchronous runs shorter than this are neither attributed nor counted. */
export const OPERATION_MIN_MS = 50
/** The window of `snapshot().lastHour`. */
const WINDOW_MS = 60 * 60_000
const BUCKET_MS = 60_000
/** Runs kept for attribution (a stall is judged at the next tick, ~1 s later). */
const RECENT_RUNS = 64

interface MinuteBucket {
  minute: number
  operations: Map<string, OperationStat>
  stalls: number
  stalledMs: number
  unattributedMs: number
}

export interface EventLoopProbeOptions {
  thresholdMs?: number
  tickMs?: number
  busyUtilization?: number
  quietTicksToDisarm?: number
  resolutionMs?: number
  /** Minimum time between two stall log lines (more stalls are counted, not logged). */
  logIntervalMs?: number
  log?: (line: string) => void
  /** Wall clock for records. */
  now?: () => number
  /** Event-loop utilization since the previous call (0..1); defaults to `performance.eventLoopUtilization`. */
  utilization?: () => number | null
}

export interface EventLoopProbe {
  start(): void
  stop(): void
  /**
   * A run of synchronous work that just ended (`syncMs` long, ending at
   * `endedAt`, monotonic; default now): attributed to a stall it explains and
   * counted in the hour's top offenders.
   */
  noteOperation(label: string, syncMs: number, endedAt?: number): void
  snapshot(): StallSnapshot
  /** Exposed for tests: run one measurement as if the timer fired at `monotonicNow`. */
  tick(monotonicNow?: number): void
}

export function createEventLoopProbe(options: EventLoopProbeOptions = {}): EventLoopProbe {
  const thresholdMs = options.thresholdMs ?? DEFAULT_STALL_THRESHOLD_MS
  const tickMs = options.tickMs ?? 1000
  const busy = options.busyUtilization ?? 0.05
  const quietTicksToDisarm = options.quietTicksToDisarm ?? 10
  const resolutionMs = options.resolutionMs ?? 20
  const logIntervalMs = options.logIntervalMs ?? 10_000
  const log = options.log ?? ((line: string) => console.warn(line))
  const now = options.now ?? Date.now

  let stalls: StallRecord[] = []
  let total = 0
  let longestMs = 0
  const sinceMs = now()
  let timer: NodeJS.Timeout | null = null
  let histogram: ELDHistogram | null = null
  let quietTicks = 0
  let lastElu: EventLoopUtilization | null = null
  const readUtilization = options.utilization ?? (() => {
    const elu = performance.eventLoopUtilization(lastElu ?? undefined)
    lastElu = performance.eventLoopUtilization()
    return Number.isFinite(elu.utilization) ? elu.utilization : null
  })
  let lastTickAt = performance.now()
  let expectedAt = lastTickAt + tickMs
  /** Recent runs, oldest first: `[label, startedAt, endedAt]` on the monotonic clock. */
  let runs: Array<{ label: string; startedAt: number; endedAt: number }> = []
  let lastLogAt = -Infinity
  let unlogged = 0
  // Last hour: one lag sample per tick (ring) and per-minute totals.
  const lagMs = new Float64Array(Math.ceil(WINDOW_MS / tickMs) + 1)
  const lagAt = new Float64Array(lagMs.length)
  let lagNext = 0
  let lagCount = 0
  const buckets: MinuteBucket[] = []

  const bucketAt = (wallMs: number): MinuteBucket => {
    const minute = Math.floor(wallMs / BUCKET_MS)
    let bucket = buckets[buckets.length - 1]
    if (!bucket || bucket.minute !== minute) {
      bucket = { minute, operations: new Map(), stalls: 0, stalledMs: 0, unattributedMs: 0 }
      buckets.push(bucket)
      const oldest = minute - Math.ceil(WINDOW_MS / BUCKET_MS)
      while (buckets.length && buckets[0]!.minute <= oldest) buckets.shift()
    }
    return bucket
  }

  /** The longest run that overlaps [from, to], if it explains at least half of `stallMs`. */
  const culprit = (from: number, to: number, stallMs: number): { label: string; ms: number } | null => {
    let best: { label: string; ms: number } | null = null
    for (const run of runs) {
      if (run.endedAt < from || run.startedAt > to) continue
      const ms = run.endedAt - run.startedAt
      if (!best || ms > best.ms) best = { label: run.label, ms }
    }
    return best && best.ms >= stallMs / 2 ? { label: best.label, ms: Math.min(stallMs, best.ms) } : null
  }

  const arm = () => {
    if (histogram) return
    histogram = monitorEventLoopDelay({ resolution: resolutionMs })
    histogram.enable()
  }
  const disarm = () => {
    histogram?.disable()
    histogram = null
  }

  function tick(monotonicNow = performance.now()) {
    const drift = Math.max(0, monotonicNow - expectedAt)
    let delay = drift
    if (histogram) {
      // The histogram records whole sampling intervals; the delay is what exceeds one.
      const maxMs = histogram.max / 1e6 - resolutionMs
      if (Number.isFinite(maxMs)) delay = Math.max(delay, maxMs)
      histogram.reset()
    }
    const utilization = readUtilization()
    if ((utilization ?? 0) >= busy || drift >= thresholdMs) { quietTicks = 0; arm() }
    else if (++quietTicks >= quietTicksToDisarm) disarm()

    const wallNow = now()
    lagMs[lagNext] = delay
    lagAt[lagNext] = wallNow
    lagNext = (lagNext + 1) % lagMs.length
    lagCount = Math.min(lagCount + 1, lagMs.length)

    if (delay >= thresholdMs) {
      // A run that explains at least half of the stall, inside this window, caused it.
      const cause = culprit(lastTickAt - resolutionMs, monotonicNow, delay)
      const operation = cause?.label ?? null
      const stall: StallRecord = {
        atMs: wallNow, durationMs: Math.round(delay), operation,
        ...(cause ? { attributedMs: Math.round(cause.ms) } : {}),
        utilization: utilization === null ? null : Math.round(utilization * 1000) / 1000,
      }
      stalls = appendStall(stalls, stall)
      total++
      longestMs = Math.max(longestMs, stall.durationMs)
      const bucket = bucketAt(wallNow)
      bucket.stalls++
      bucket.stalledMs += delay
      bucket.unattributedMs += delay - (cause?.ms ?? 0)
      if (monotonicNow - lastLogAt >= logIntervalMs) {
        const extra = unlogged ? ` (+${unlogged} more since the last report)` : ''
        log(`[event-loop] stall of ${stall.durationMs} ms${operation ? ` during ${operation}` : ''}${extra}`)
        lastLogAt = monotonicNow
        unlogged = 0
      } else {
        unlogged++
      }
    }
    // Keep only runs that can still overlap the next window.
    if (runs.length) runs = runs.filter(run => run.endedAt >= monotonicNow - tickMs - resolutionMs)
    lastTickAt = monotonicNow
    expectedAt = monotonicNow + tickMs
  }

  function lastHour(): EventLoopWindow {
    const since = now() - WINDOW_MS
    const samples: number[] = []
    for (let i = 0; i < lagCount; i++) if (lagAt[i]! >= since) samples.push(lagMs[i]!)
    samples.sort((a, b) => a - b)
    const recent = buckets.filter(bucket => (bucket.minute + 1) * BUCKET_MS > since)
    const sum = (pick: (bucket: MinuteBucket) => number) => Math.round(recent.reduce((acc, bucket) => acc + pick(bucket), 0))
    return {
      windowMs: WINDOW_MS,
      samples: samples.length,
      lagP50Ms: Math.round(percentile(samples, 50)),
      lagP99Ms: Math.round(percentile(samples, 99)),
      lagMaxMs: Math.round(samples[samples.length - 1] ?? 0),
      stalls: sum(bucket => bucket.stalls),
      stalledMs: sum(bucket => bucket.stalledMs),
      unattributedMs: sum(bucket => bucket.unattributedMs),
      topOperations: topOperations(recent.map(bucket => bucket.operations)),
    }
  }

  const schedule = () => {
    timer = setTimeout(() => {
      tick()
      if (timer) schedule()
    }, tickMs)
    timer.unref?.()
  }

  return {
    start() {
      if (timer) return
      lastElu = performance.eventLoopUtilization()
      lastTickAt = performance.now()
      expectedAt = lastTickAt + tickMs
      schedule()
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
      disarm()
    },
    noteOperation(label, syncMs, endedAt = performance.now()) {
      if (syncMs < OPERATION_MIN_MS) return
      runs.push({ label, startedAt: endedAt - syncMs, endedAt })
      if (runs.length > RECENT_RUNS) runs.shift()
      const operations = bucketAt(now()).operations
      const stat = operations.get(label)
      if (stat) { stat.count++; stat.totalMs += syncMs; stat.maxMs = Math.max(stat.maxMs, syncMs) }
      else operations.set(label, { label, count: 1, totalMs: syncMs, maxMs: syncMs })
    },
    snapshot() {
      return { thresholdMs, sampling: histogram !== null, sinceMs, total, longestMs, recent: [...stalls].reverse(), lastHour: lastHour() }
    },
    tick,
  }
}

/** Express middleware: report how long each request's handlers ran before yielding. */
export function operationTiming(probe: Pick<EventLoopProbe, 'noteOperation'>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const started = performance.now()
    try {
      next()
    } finally {
      const syncMs = performance.now() - started
      // Cheap path: only slow requests are labelled.
      if (syncMs >= OPERATION_MIN_MS) probe.noteOperation(operationLabel(req.method, req.originalUrl || req.url), syncMs)
    }
  }
}
