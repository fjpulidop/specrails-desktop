/**
 * Work that takes minutes (a verification, a delivery) behind a call that must
 * answer soon. A call starts the work, or joins it when it is already running,
 * and waits a bounded time: it gets the result, or is told the work is still
 * running and asks again. The same for every provider, whatever limit its tool
 * calls have.
 */
interface RunningJob<T> {
  key: string; startedAt: number; lastLine: string; promise: Promise<T>; controller: AbortController
  /** What the call that started it brought. */
  asked?: string
  /** Somebody was told that it goes on and will call again, and nobody has had its end yet. */
  owed?: true
}
type JobAnswer<T> = { running: false; value: T } | { running: true; elapsedMs: number; lastLine: string }

const jobs = new Map<string, RunningJob<unknown>>()

export const DEFAULT_WAIT_MS = 45_000
const MAX_WAIT_MS = 280_000
/** How long the end of a work is remembered for whoever was told that it was going on. */
const ENDED_KEPT_MS = 60_000
const ended = new Map<string, RunningJob<unknown>>()

export function runningJob(key: string): RunningJob<unknown> | undefined { return jobs.get(key) }
/** How the work under `key` ends, or has just ended. Whoever only waits for it asks here: asking for the work again may start another one. */
export function endOfJob(key: string): Promise<unknown> | undefined { return (jobs.get(key) ?? ended.get(key))?.promise }
/** Whoever was told that the work under `key` goes on has had its end some other way: a call that comes now is for new work. */
export function endHeard(key: string): void { const job = ended.get(key); if (job) delete job.owed }
function noteEnd(job: RunningJob<unknown>): void {
  ended.set(job.key, job)
  setTimeout(() => { if (ended.get(job.key) === job) ended.delete(job.key) }, ENDED_KEPT_MS).unref()
}
/** What the keys of the work on a Spec, or on a chain as a whole, start with. */
export const specJobs = (projectId: string, id: number): string => `${projectId}:${id}:`
export const chainJobs = (projectId: string, chainId: string): string => `${projectId}:chain:${chainId}:`
/** A Spec is going out right now: its verification, its review or its commit is running. */
export const isDelivering = (projectId: string, id: number): boolean => jobs.has(`${specJobs(projectId, id)}deliver`)
/** Cuts the work whose key starts with `prefix`: whoever waits for it gets `reason`. */
export function cancelJobs(prefix: string, reason: Error): void {
  for (const job of jobs.values()) if (job.key.startsWith(prefix)) job.controller.abort(reason)
}

/**
 * Starts `work` under `key` unless it is already running, and waits up to `waitMs` for it. `asked`, where whoever is told
 * that the work goes on calls again for its end: what this call brings, or '' for nothing. When the work ended between the
 * two calls, the second one gets that end instead of doing it all again, unless it brings something else.
 */
export async function startOrJoin<T>(key: string, work: (job: { progress: (line: string) => void; signal: AbortSignal }) => Promise<T>, waitMs: number = DEFAULT_WAIT_MS, asked?: string): Promise<JobAnswer<T>> {
  let job = jobs.get(key) as RunningJob<T> | undefined
  if (!job) {
    const last = asked === undefined ? undefined : ended.get(key) as RunningJob<T> | undefined
    // The end of what was cut is nobody's result.
    if (last?.owed && !last.controller.signal.aborted && (asked === '' || asked === last.asked)) { delete last.owed; return { running: false, value: await last.promise } }
    const created: RunningJob<T> = { key, startedAt: Date.now(), lastLine: '', promise: undefined as unknown as Promise<T>, controller: new AbortController(), asked }
    created.promise = Promise.resolve().then(() => work({ progress: line => { created.lastLine = line.slice(0, 300) }, signal: created.controller.signal })).finally(() => { if (jobs.get(key) === created) { jobs.delete(key); noteEnd(created) } })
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
  ]).catch(error => { delete current.owed; throw error }).finally(() => { if (timer) clearTimeout(timer) })
  // Whoever does not wait at all follows it in another way.
  if (!waited.running) delete current.owed
  else if (bounded > 0) current.owed = true
  return waited.running ? { running: true, elapsedMs: Date.now() - current.startedAt, lastLine: current.lastLine } : waited
}
