/**
 * Debugging a launched app beyond its log (OpenSpec change `add-mobile-app-debug`), the pure part:
 * - performance: the app's own CPU (from CPU time deltas, % of one core, as Xcode and Android Studio show it) and
 *   memory, sampled while it runs, summarised with the trend a leak shows;
 * - network (iOS): the app's HTTP requests rebuilt from what CFNetwork already writes to its unified log (the
 *   connection's URL, status, timings, bytes, redirects and errors), with no proxy and no certificate.
 */

// ── Performance ──────────────────────────────────────────────────────────────

export interface PerfSample {
  /** Milliseconds since the epoch. */
  t: number
  pid: number
  /** % of one core over the interval since the previous sample (null for the first sample of a process). */
  cpu: number | null
  /** Bytes. */
  memory: number
}

/** `ps -o cputime=,rss=` on macOS: "1:02.53  46208" → CPU seconds and resident kB. */
export function parseMacPs(output: string): { cpuSeconds: number; rssKb: number } | null {
  const match = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(\d+)\s*$/m.exec(output)
  if (!match) return null
  const [, days, hours, minutes, seconds, rss] = match
  const cpuSeconds = Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds)
  return { cpuSeconds, rssKb: Number(rss) }
}

/** `footprint -p <pid> -f bytes`: the physical footprint Xcode's memory gauge shows (RSS misses compressed memory). */
export function parseFootprint(output: string): number | null {
  const match = /phys_footprint:\s+(\d+)\s*B/.exec(output)
  return match ? Number(match[1]) : null
}

/** `dumpsys meminfo <package>`: TOTAL PSS in bytes, what Android Studio's memory view counts (swap included). */
export function parseMeminfoPss(output: string): number | null {
  const match = /TOTAL PSS:\s+(\d+)/.exec(output) ?? /^\s*TOTAL\s+(\d+)/m.exec(output)
  return match ? Number(match[1]) * 1024 : null
}

/** Android `/proc/<pid>/stat` then `VmRSS` of `/proc/<pid>/status`: CPU ticks (utime + stime) and resident kB. */
export function parseProcStat(output: string): { cpuTicks: number; rssKb: number } | null {
  const stat = /^\d+ \(.*\) \S (.*)$/m.exec(output)
  const rss = /VmRSS:\s+(\d+)\s*kB/.exec(output)
  if (!stat || !rss) return null
  // After "pid (comm) state": ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt utime stime …
  const fields = stat[1]!.trim().split(/\s+/)
  const utime = Number(fields[10]), stime = Number(fields[11])
  return Number.isFinite(utime) && Number.isFinite(stime) ? { cpuTicks: utime + stime, rssKb: Number(rss[1]) } : null
}

/** CPU % of one core between two cumulative CPU-second readings of the same process. */
export function cpuPercent(previous: { t: number; cpuSeconds: number } | null, current: { t: number; cpuSeconds: number }): number | null {
  if (!previous || current.t <= previous.t || current.cpuSeconds < previous.cpuSeconds) return null
  return Math.round(((current.cpuSeconds - previous.cpuSeconds) / ((current.t - previous.t) / 1000)) * 1000) / 10
}

export interface PerfSummary {
  samples: number
  since: number | null
  cpu: { now: number | null; average: number | null; peak: number | null }
  memory: { now: number | null; peak: number | null; start: number | null }
  /** Bytes per minute over the last minutes of the current process: steady growth hints at a leak. */
  memoryGrowthPerMinute: number | null
  /** The process changed (a relaunch or a crash) within the window. */
  restarts: number
}

/** Least-squares slope of memory over time, per minute, for the latest process (≥ 2 minutes of samples). */
function growthPerMinute(samples: PerfSample[]): number | null {
  if (samples.length < 4) return null
  const span = samples.at(-1)!.t - samples[0]!.t
  if (span < 120_000) return null
  const n = samples.length
  const mx = samples.reduce((sum, s) => sum + s.t, 0) / n
  const my = samples.reduce((sum, s) => sum + s.memory, 0) / n
  let num = 0, den = 0
  for (const s of samples) { num += (s.t - mx) * (s.memory - my); den += (s.t - mx) ** 2 }
  return den ? Math.round((num / den) * 60_000) : null
}

export function summarizePerf(samples: PerfSample[]): PerfSummary {
  const cpu = samples.map((s) => s.cpu).filter((value): value is number => value !== null)
  const last = samples.at(-1)
  const current = last ? samples.filter((s) => s.pid === last.pid) : []
  let restarts = 0
  for (let index = 1; index < samples.length; index++) if (samples[index]!.pid !== samples[index - 1]!.pid) restarts++
  return {
    samples: samples.length,
    since: samples[0]?.t ?? null,
    cpu: {
      now: last?.cpu ?? null,
      average: cpu.length ? Math.round((cpu.reduce((a, b) => a + b, 0) / cpu.length) * 10) / 10 : null,
      peak: cpu.length ? Math.max(...cpu) : null,
    },
    memory: { now: last?.memory ?? null, peak: samples.length ? Math.max(...samples.map((s) => s.memory)) : null, start: current[0]?.memory ?? null },
    memoryGrowthPerMinute: growthPerMinute(current.slice(-150)),
    restarts,
  }
}

// ── Network (iOS, from CFNetwork's log) ──────────────────────────────────────

export interface NetworkRequest {
  /** CFNetwork's task id (`<UUID>.<n>`). */
  id: string
  /** When the task resumed (ms since the epoch). */
  at: number
  url: string | null
  /** True when the connection was reused: the URL is the one that opened it, so only its host is certain. */
  hostOnly: boolean
  status: number | null
  outcome: 'success' | 'redirect' | 'failure' | 'pending'
  durationMs: number | null
  requestBytes: number | null
  responseBytes: number | null
  cached: boolean
  error: string | null
  /** Log line numbers it came from (#N in the explorer). */
  lines: number[]
}

interface LogLine { i: number; t: number; m: string; tag?: string }

const TASK = /Task <([0-9A-F-]{36})>\.<(\d+)>/i
const CONNECTION_URL = /^\[C(\d+)(?:\.\d+)* [0-9A-F-]{36} .*?, url: (\S+?),/i

/** The app's requests, oldest first, from its log entries (CFNetwork lines only are read). */
export function networkRequests(entries: readonly LogLine[]): NetworkRequest[] {
  const connections = new Map<string, string>()
  const used = new Set<string>()
  const tasks = new Map<string, NetworkRequest & { connection: string | null }>()
  const order: string[] = []
  for (const entry of entries) {
    const message = entry.m
    const connection = CONNECTION_URL.exec(message)
    if (connection) { connections.set(connection[1]!, connection[2]!); continue }
    const task = TASK.exec(message)
    if (!task) continue
    const id = `${task[1]}.${task[2]}`
    let request = tasks.get(id)
    if (!request) {
      request = { id, at: entry.t, url: null, hostOnly: false, status: null, outcome: 'pending', durationMs: null, requestBytes: null, responseBytes: null, cached: false, error: null, lines: [], connection: null }
      tasks.set(id, request)
      order.push(id)
    }
    request.lines.push(entry.i)
    const using = /(?:setting up|now using) Connection (\d+)/.exec(message)
    if (using && !request.connection) {
      request.connection = using[1]!
      // A connection's URL is that of the task that opened it: a later task on it shares only its host.
      request.hostOnly = used.has(using[1]!)
      used.add(using[1]!)
    }
    const received = /received response, status (\d{3})/.exec(message)
    if (received) request.status = Number(received[1])
    const summary = /summary for (task success|task failure|redirection|task error)\s*\{(.*)\}/.exec(message)
    if (summary) {
      const fields = Object.fromEntries([...summary[2]!.matchAll(/(\w+)=([^,}]*)/g)].map((match) => [match[1], match[2]!.trim()]))
      request.outcome = summary[1] === 'redirection' ? 'redirect' : summary[1] === 'task success' ? 'success' : 'failure'
      if (fields.response_status) request.status = Number(fields.response_status)
      if (fields.transaction_duration_ms) request.durationMs = Number(fields.transaction_duration_ms)
      if (fields.request_bytes) request.requestBytes = Number(fields.request_bytes)
      if (fields.response_bytes) request.responseBytes = Number(fields.response_bytes)
      request.cached = fields.cache_hit === 'true'
    }
    const failed = /finished with error \[(-?\d+)\](?: Error Domain=(\S+) Code=(-?\d+) "([^"]*)")?/.exec(message)
    if (failed) { request.outcome = 'failure'; request.error = failed[4] ? `${failed[4]} (${failed[2]} ${failed[3]})` : `Error ${failed[1]}` }
  }
  return order.map((id) => {
    const { connection, ...request } = tasks.get(id)!
    const url = connection ? connections.get(connection) ?? null : null
    return { ...request, url, hostOnly: Boolean(url) && request.hostOnly }
  })
}

/** Counts for a digest: requests, failures, slowest, the hosts by number of requests. */
export function networkDigest(requests: NetworkRequest[]) {
  const failures = requests.filter((request) => request.outcome === 'failure' || (request.status !== null && request.status >= 400))
  const hosts = new Map<string, number>()
  for (const request of requests) {
    if (!request.url) continue
    try { const host = new URL(request.url).host; hosts.set(host, (hosts.get(host) ?? 0) + 1) } catch { /* not a URL */ }
  }
  const timed = requests.filter((request) => request.durationMs !== null)
  return {
    total: requests.length,
    failed: failures.length,
    slowest: [...timed].sort((a, b) => b.durationMs! - a.durationMs!).slice(0, 3),
    hosts: [...hosts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([host, count]) => ({ host, count })),
    failures: failures.slice(-10),
  }
}
