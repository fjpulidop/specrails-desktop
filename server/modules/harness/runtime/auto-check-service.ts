/**
 * Auto Check, asked for by the person: read, settle what the reader marked, read once more what that changed, save.
 *
 * It runs in the server, so it goes on with the panel closed. The record says where it is (`autoCheck`). It never calls
 * the agent: it is for when nobody is there. Any change that is not its own stops it: the person's hand goes first. It
 * ends saved, or stops and says why, and what it settled until then stays.
 */
import { isAppClosing } from '../../../process-admission'
import { beginAutoCheck, endAutoCheck, finishAutoCheck, mayReadAgain, nextPass, settleMarks } from '../../specs/domain/auto-check'
import { noteReading } from '../../specs/domain/intent-card'
import { SpecRecordError, type AutoCheck, type ReadingFailure, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, specHash, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { checkIntent, intentUnread, whyUnread, type ReaderDeps } from './intent-service'
import { forget, inItsTurn } from './intent-reading'
import { intentKey, noteUnderWay } from './intent-shown'
import { roomForQuestions } from './plan-questions'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'

type StopReason = 'person' | 'edited'
interface Run { controller: AbortController; why: StopReason; done: Promise<void> }
/** What runs now, by Spec. */
const running = new Map<string, Run>()

/** The Intent changed under it. */
class ChangedMeanwhile extends Error {}

/**
 * Starts it and answers at once; asked again while it runs, it answers with the one that runs.
 * `onStep` is told of every change it writes. `done` settles when it has ended, and never rejects.
 */
export function startAutoCheck(author: ChangeAuthor, env: SpecRecordsEnv, id: number, deps: Omit<ReaderDeps, 'signal'>, onStep: (change: SpecChange) => void): { record: SpecRecord; done: Promise<void> } {
  const key = intentKey(env, id), current = running.get(key)
  if (current) return { record: loadSpec(env, id).record, done: current.done }
  const begun = changeSpec(author, env, id, (record, at) => beginAutoCheck(record, at, env.repositories?.()))
  const run: Run = { controller: new AbortController(), why: 'person', done: Promise.resolve() }
  running.set(key, run)
  noteUnderWay('auto-check', env, id, true)
  // Whatever was waiting for its agent goes this way now.
  forget(env, id)
  noteUnderWay('reading', env, id, false)
  onStep(begun)
  run.done = settleAll(env, id, { ...deps, signal: run.controller.signal }, begun.record, run, onStep)
    .catch(error => { console.error(`[harness] auto-check of spec ${id} failed:`, error) })
    .finally(() => { if (running.get(key) === run) { running.delete(key); noteUnderWay('auto-check', env, id, false) } })
  return { record: begun.record, done: run.done }
}

async function settleAll(env: SpecRecordsEnv, id: number, deps: ReaderDeps, begun: SpecRecord, run: Run, onStep: (change: SpecChange) => void): Promise<void> {
  let mine = begun
  /** Writes on what it last saw, or not at all. */
  const write = (apply: (record: SpecRecord, at: string) => SpecRecord): void => {
    const change = changeSpec(SPECRAILS, env, id, (record, at) => { if (run.controller.signal.aborted || record.updatedAt !== mine.updatedAt) throw new ChangedMeanwhile(); return { ...apply(record, at), updatedAt: at } })
    mine = change.record
    onStep(change)
  }
  const end = (state: AutoCheck['state'], reason: AutoCheck['reason'], detail?: string, why?: ReadingFailure): void => {
    const ended = changeSpec(SPECRAILS, env, id, (record, at) => endAutoCheck(state === 'failed' && record.state === 'intent' ? noteReading(record, 'failed', at, detail, why) : record, { state, reason, ...(detail ? { detail } : {}) }, at))
    noteUnderWay('auto-check', env, id, false)
    onStep(ended)
  }
  try {
    // A reading that was going on ends first, and what it marked is settled here too.
    await inItsTurn(env, id, async () => { mine = loadSpec(env, id).record })
    if (mine.updatedAt !== begun.updatedAt) write(settleMarks)
    while (intentUnread(mine) && mayReadAgain(mine)) {
      write(nextPass)
      const read = await inItsTurn(env, id, () => checkIntent(env, id, deps))
      // It was edited while it was being read.
      if (intentUnread(read.record)) throw new ChangedMeanwhile()
      mine = read.record
      write(settleMarks)
    }
    write((record, at) => finishAutoCheck(record, specHash, at, roomForQuestions(env, id), env.repositories?.()))
  } catch (error) {
    // Another computer took it meanwhile: what it says is that one's to write.
    if (env.ownership?.elsewhere({ spec: id })) return
    // Or this number is now another Spec's, and this one goes on under the next.
    if (loadSpec(env, id).record.createdAt !== begun.createdAt) return
    // Cut by closing: on opening, its record says by itself that it was interrupted (`shownIntent`).
    if (isAppClosing()) return
    if (run.controller.signal.aborted) end('stopped', run.why)
    else if (error instanceof ChangedMeanwhile) end('stopped', 'edited')
    else if (error instanceof SpecRecordError) end('needs-you', 'marks', [error.message, ...(error.details ?? [])].join(' '))
    else end('failed', 'specrails', ...whyUnread(error))
  }
}

/** Stops it, if it runs. What it settled so far stays. */
export function stopAutoCheck(env: SpecRecordsEnv, id: number, why: StopReason): Promise<void> {
  const run = running.get(intentKey(env, id))
  if (!run) return Promise.resolve()
  if (!run.controller.signal.aborted) { run.why = why; run.controller.abort() }
  return run.done
}

/** While it runs, nobody else has the Intent read or saved. */
export function refuseDuringAutoCheck(env: SpecRecordsEnv, id: number): void {
  if (running.has(intentKey(env, id))) throw new SpecRecordError('auto-checking', 'Auto Check is reading this Intent. Wait for it to end, or stop it first.')
}
