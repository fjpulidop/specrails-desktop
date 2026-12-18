/**
 * Report long synchronous work to the server's event-loop probe.
 *
 * HTTP handlers are timed by the probe's middleware; work that runs from a
 * timer, a child process, a WebSocket or an in-process bus (broadcast fan-out,
 * session journal replay…) is wrapped here so a stall can be attributed to it.
 * The composition root installs the observer once; without one, `timedSync`
 * only runs `fn`. Labels name the kind of work, never ids or user data.
 */
import { performance } from 'node:perf_hooks'

export type SyncWorkObserver = (label: string, syncMs: number, endedAt: number) => void

/** Shorter runs are not reported (the probe ignores them too). */
const REPORT_MIN_MS = 50

let observer: SyncWorkObserver | null = null

/** Install (or with null, remove) the process-wide observer. */
export function observeSyncWork(next: SyncWorkObserver | null): void {
  observer = next
}

/** Run `fn` and report how long it held the event loop when that was long. */
export function timedSync<T>(label: string, fn: () => T): T {
  const report = observer
  if (!report) return fn()
  const started = performance.now()
  try {
    return fn()
  } finally {
    const endedAt = performance.now()
    if (endedAt - started >= REPORT_MIN_MS) {
      try { report(label, endedAt - started, endedAt) } catch { /* diagnostics never break the work */ }
    }
  }
}
