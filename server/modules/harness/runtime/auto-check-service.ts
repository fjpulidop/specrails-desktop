/**
 * Auto Check, running: read, settle what the reader marked, read again what changed, save.
 *
 * It runs in the server, so it goes on with the panel closed. The record says where it is
 * (`autoCheck`). Any change that is not its own stops it: the person's hand goes first.
 * It ends saved, or stops and says why, and what it settled until then stays.
 */
import { AUTO_CHECK_PASSES, beginAutoCheck, endAutoCheck, nextPass, saveAutoChecked, settleMarks } from '../../specs/domain/auto-check'
import { SpecRecordError, openMarks, type AutoCheck, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { checkIntent, intentUnread, type ReaderDeps } from './intent-service'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'

type StopReason = 'person' | 'edited'
interface Run { controller: AbortController; why: StopReason; done: Promise<void> }
/** What runs now, by Spec. The ticket store's path tells the projects apart. */
const running = new Map<string, Run>()
const keyOf = (env: SpecRecordsEnv, id: number): string => `${env.ticketStorePath}\n${id}`

/** The Intent changed under it. */
class ChangedMeanwhile extends Error {}

/**
 * Starts it and answers at once; asked again while it runs, it answers with the one that runs.
 * `onStep` is told of every change it writes. `done` settles when it has ended, and never rejects.
 */
export function startAutoCheck(author: ChangeAuthor, env: SpecRecordsEnv, id: number, deps: Omit<ReaderDeps, 'signal'>, onStep: (change: SpecChange) => void): { record: SpecRecord; done: Promise<void> } {
  const key = keyOf(env, id), current = running.get(key)
  if (current) return { record: loadSpec(env, id).record, done: current.done }
  const begun = changeSpec(author, env, id, (record, at) => beginAutoCheck(record, at, env.repositories?.()))
  const run: Run = { controller: new AbortController(), why: 'person', done: Promise.resolve() }
  running.set(key, run)
  onStep(begun)
  run.done = settleAll(env, id, { ...deps, signal: run.controller.signal }, begun.record, run, onStep)
    .catch(error => { console.error(`[harness] auto-check of spec ${id} failed:`, error) })
    .finally(() => { if (running.get(key) === run) running.delete(key) })
  return { record: begun.record, done: run.done }
}

async function settleAll(env: SpecRecordsEnv, id: number, deps: ReaderDeps, begun: SpecRecord, run: Run, onStep: (change: SpecChange) => void): Promise<void> {
  let mine = begun
  /** Writes on what it last saw, or not at all. */
  const write = (apply: (record: SpecRecord, at: string) => SpecRecord, tell = true): void => {
    const change = changeSpec(SPECRAILS, env, id, (record, at) => { if (run.controller.signal.aborted || record.updatedAt !== mine.updatedAt) throw new ChangedMeanwhile(); return apply(record, at) })
    mine = change.record
    if (tell) onStep(change)
  }
  const end = (state: AutoCheck['state'], reason: AutoCheck['reason'], detail?: string): void => {
    onStep(changeSpec(SPECRAILS, env, id, (record, at) => endAutoCheck(record, { state, reason, ...(detail ? { detail } : {}) }, at)))
  }
  try {
    for (;;) {
      let rewrote = false
      if (intentUnread(mine)) {
        write(nextPass)
        const read = await checkIntent(env, id, deps)
        // Nothing was recorded as read: it was edited while it was being read.
        if (intentUnread(read.record)) throw new ChangedMeanwhile()
        mine = read.record
        const last = mine.autoCheck!.pass >= AUTO_CHECK_PASSES
        write((record, at) => { const settled = settleMarks(record, at, { rewrite: !last }); rewrote = settled.rewrote; return { ...settled.record, updatedAt: at } })
        if (openMarks(mine).length) { end('needs-you', last && openMarks(mine).every(mark => mark.suggestion) ? 'passes' : 'marks'); return }
      }
      // Leaving questions to the agent changes nothing a reader would judge: only new wording is read again.
      if (!rewrote) { write((record, at) => saveAutoChecked(record, at, env.repositories?.())); return }
    }
  } catch (error) {
    // Another computer took it meanwhile: what it says is that one's to write.
    if (env.ownership?.elsewhere({ spec: id })) return
    // Or this number is now another Spec's, and this one goes on under the next.
    if (loadSpec(env, id).record.createdAt !== begun.createdAt) return
    if (run.controller.signal.aborted) end('stopped', run.why)
    else if (error instanceof ChangedMeanwhile) end('stopped', 'edited')
    else if (error instanceof SpecRecordError) end('needs-you', 'marks', [error.message, ...(error.details ?? [])].join(' '))
    else end('failed', 'specrails', error instanceof Error ? error.message : String(error))
  }
}

/** Stops it, if it runs. What it settled so far stays. */
export function stopAutoCheck(env: SpecRecordsEnv, id: number, why: StopReason): Promise<void> {
  const run = running.get(keyOf(env, id))
  if (!run) return Promise.resolve()
  if (!run.controller.signal.aborted) { run.why = why; run.controller.abort() }
  return run.done
}

/** While it runs, nobody else has the Intent read or saved. */
export function refuseDuringAutoCheck(env: SpecRecordsEnv, id: number): void {
  if (running.has(keyOf(env, id))) throw new SpecRecordError('auto-checking', 'Auto Check is reading this Intent. Wait for it to end, or stop it first.')
}

/** The record as it is shown: one that was running when the server closed is not running any more. */
export function shownAutoCheck(env: SpecRecordsEnv, record: SpecRecord): SpecRecord {
  const run = record.autoCheck
  if (run?.state !== 'running' || running.has(keyOf(env, record.id))) return record
  return { ...record, autoCheck: { ...run, state: 'stopped', reason: 'interrupted', endedAt: record.updatedAt } }
}
