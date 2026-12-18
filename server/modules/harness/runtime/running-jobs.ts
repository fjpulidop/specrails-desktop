/**
 * Work that takes minutes (a verification, a delivery) behind a call that must
 * answer soon. A call starts the work, or joins it when it is already running,
 * and waits a bounded time: it gets the result, or is told the work is still
 * running and asks again. The same for every provider, whatever limit its tool
 * calls have.
 */
export interface RunningJob<T> { key: string; startedAt: number; lastLine: string; promise: Promise<T>; controller: AbortController }
export type JobAnswer<T> = { running: false; value: T } | { running: true; elapsedMs: number; lastLine: string }

const jobs = new Map<string, RunningJob<unknown>>()

export const DEFAULT_WAIT_MS = 45_000
export const MAX_WAIT_MS = 280_000

export function runningJob(key: string): RunningJob<unknown> | undefined { return jobs.get(key) }

/** Starts `work` under `key` unless it is already running, and waits up to `waitMs` for it. */
export async function startOrJoin<T>(key: string, work: (job: { signal: AbortSignal; progress: (line: string) => void }) => Promise<T>, waitMs: number = DEFAULT_WAIT_MS): Promise<JobAnswer<T>> {
  let job = jobs.get(key) as RunningJob<T> | undefined
  if (!job) {
    const controller = new AbortController()
    const created: RunningJob<T> = { key, startedAt: Date.now(), lastLine: '', controller, promise: undefined as unknown as Promise<T> }
    created.promise = Promise.resolve().then(() => work({ signal: controller.signal, progress: line => { created.lastLine = line.slice(0, 300) } })).finally(() => { if (jobs.get(key) === created) jobs.delete(key) })
    // Whoever is not waiting when it fails must not turn it into an unhandled rejection.
    created.promise.catch(() => undefined)
    jobs.set(key, created as RunningJob<unknown>)
    job = created
  }
  const current = job
  const bounded = Math.max(0, Math.min(waitMs, MAX_WAIT_MS))
  let timer: NodeJS.Timeout | undefined
  const waited = await Promise.race([
    current.promise.then(value => ({ running: false as const, value })),
    new Promise<{ running: true }>(resolve => { timer = setTimeout(() => resolve({ running: true }), bounded) }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
  return waited.running ? { running: true, elapsedMs: Date.now() - current.startedAt, lastLine: current.lastLine } : waited
}

/** Stops the work under `key`, if any. */
export function cancelJob(key: string): boolean {
  const job = jobs.get(key)
  if (!job) return false
  job.controller.abort()
  return true
}
