/**
 * Reading an Intent because somebody goes on with it now: what nobody has read is put in front of the fresh reader, and
 * the reading is closed, so that what is left is what the person has to know.
 *
 * One reading at a time for each Spec: whoever asks while it is read waits for that one.
 */
import { SPECRAILS } from '../../specs/domain/spec-history'
import { beginReading, closeReading, noteReading } from '../../specs/domain/intent-card'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, specHash, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { getDefiningHost } from './harness-hosts'
import { checkIntent, intentUnread, standingOf, type IntentStanding, type ReaderDeps } from './intent-service'
import { intentKey, noteUnderWay } from './intent-shown'

export interface ReadingPorts {
  /** Who reads it, and what they are told besides. */
  readerOf: (record: SpecRecord) => ReaderDeps
  /** Every change of the Intent on the way, for whoever has it in front. */
  onStep: (change: SpecChange) => void
}

const inCourse = new Map<string, Promise<IntentStanding>>()

/** `onStep`: told of every change it writes, the last one included. */
export function readNow(env: SpecRecordsEnv, id: number, deps: ReaderDeps, onStep: (change: SpecChange) => void = () => undefined): Promise<IntentStanding> {
  const key = intentKey(env, id), current = inCourse.get(key)
  if (current) return current
  const mine = read(env, id, deps, onStep).finally(() => { inCourse.delete(key); noteUnderWay('reading', env, id, false) })
  inCourse.set(key, mine)
  return mine
}

async function read(env: SpecRecordsEnv, id: number, deps: ReaderDeps, onStep: (change: SpecChange) => void): Promise<IntentStanding> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'intent') return standingOf(env, record)
  noteUnderWay('reading', env, id, true)
  if (intentUnread(record)) onStep(changeSpec(SPECRAILS, env, id, (current, at) => beginReading(current, 1, at)))
  try {
    const { read: called, usage } = await checkIntent(env, id, deps)
    // Whoever changed it meanwhile goes first: what changed is still to be read, and it says so.
    if (loadSpec(env, id).record.state !== 'intent') return standingOf(env, loadSpec(env, id).record, { read: called })
    const change = changeSpec(SPECRAILS, env, id, (current, at) => intentUnread(current) ? { ...current, reading: undefined } : closeReading(current, specHash, at))
    noteUnderWay('reading', env, id, false)
    onStep(change)
    return standingOf(env, change.record, { change, read: called, ...(usage ? { usage } : {}) })
  } catch (error) {
    noteUnderWay('reading', env, id, false)
    try { onStep(changeSpec(SPECRAILS, env, id, (current, at) => current.state === 'intent' ? noteReading(current, 'failed', at, (error instanceof Error ? error.message : String(error)).slice(0, 500)) : current)) } catch { /* what failed is what is told */ }
    throw error
  }
}

/** The person leaves a mark to the agent, or asks it for something from the card. False: its mission takes no messages. */
export function askAgent(env: SpecRecordsEnv, id: number, _ports: ReadingPorts, asked: { mark?: string; text?: string }): boolean {
  const { record } = loadSpec(env, id), host = getDefiningHost(), { conversationId } = record
  if (record.state !== 'intent' || !conversationId || !host?.takesMessages(conversationId)) return false
  const mark = record.marks.find(({ id: each }) => each === asked.mark)
  void host.tell(conversationId, `Spec ${id}, "${record.title}": ${[mark?.text, asked.text].filter(Boolean).join('\n')}`, `intent:${id}:${Date.now()}`)
  return true
}
