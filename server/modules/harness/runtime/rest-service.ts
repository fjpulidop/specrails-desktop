/**
 * What comes after an Intent, defined too. The person asks for it with one press under those lines, or in words, and the
 * agent of its mission writes them as the steps of the plan that this Intent begins: the same record, with all they did on
 * it, which they can agree to meanwhile. A line leaves the Intent when its step is there.
 */
import { randomUUID } from 'crypto'
import { laterTaken } from '../../specs/domain/intent-card'
import type { SpecChain } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { SpecRecordError, fields, refuse, type RestFailure, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, intentOfConversation, loadSpec, onBoard, type SpecChange } from '../../specs/runtime/spec-records'
import { linesLeft, linesTaken, restAsked, type LineLeft } from '../domain/rest-of-plan'
import type { BuildEnv } from './build-service'
import { getDefiningHost, type AskedFrom } from './harness-hosts'
import { missionOf } from './intent-service'
import { planOf, stepsOf } from './plan-service'
import { askedIn, askedOf, forgetAsked, noteAsked, type AskedRest } from './rest-asked'

/** The Intent as it is now. Nothing: it is given up, or its card is not there any more. */
function recordOf(env: BuildEnv, id: number): SpecRecord | undefined {
  try { const { record } = loadSpec(env, id); return record.state !== 'discarded' && onBoard(env)(record) ? record : undefined } catch { return undefined }
}

/** The messages that ask for it begin their key with this: the app words them, and the person only presses. */
export const REST_KEY = 'define-later:'

/** The person asks for it, in `text`: it is said in the mission as something of theirs. Nothing more is said while it is being written. */
export function askForRest(env: BuildEnv, id: number, text: string, from: AskedFrom): void {
  const { record } = loadSpec(env, id), host = getDefiningHost(), conversationId = missionOf(env, record), before = askedOf(env, id)
  refuseElsewhere(env.ownership, { spec: id })
  if (record.state !== 'intent') refuse('not-an-intent', 'It is no longer an Intent: ask for what comes after it in its mission.')
  if (!record.later?.length) refuse('changed-since', 'Nothing comes after it any more.')
  if (!conversationId || !host?.takesMessages(conversationId)) refuse('invalid-state', 'The mission it was defined in takes no messages here, so there is no agent to write it.')
  if (before && !before.why) return
  // Its agent has it already, and only waits for the connection.
  if (before?.why === 'network' && host.goOn(conversationId)) { delete before.why; return }
  const key = `${REST_KEY}${id}:${randomUUID()}`
  noteAsked(env, { id, conversationId, key, lines: record.later, sent: 0 })
  let isSaid = false
  try { isSaid = host.ask(conversationId, text, key, from) } finally { if (!isSaid) { if (before) noteAsked(env, before); else forgetAsked(env, id) } }
  if (!isSaid) refuse('invalid-state', 'That was asked for a moment ago. Try again in a few seconds.')
}

/** What the agent of a mission is told as a turn of it begins, while something was asked for and is not written. `again`: what had failed, and is taken up in this turn. */
export function restNews(env: BuildEnv, conversationId: string): { text: string; again: SpecRecord[] } {
  const host = getDefiningHost(), again: SpecRecord[] = []
  const texts = askedIn(env, conversationId).flatMap(each => {
    if (!each.key || each.why === 'stopped' || host?.isWaiting(conversationId, each.key)) return []
    const record = recordOf(env, each.id), left = linesLeft(each.lines, record?.later)
    if (!record || !left.length) { forgetAsked(env, each.id); return [] }
    if (each.why) { delete each.why; again.push(record) }
    const plan = planOf(env, conversationId, record), steps = stepsOf(env, plan)
    return [restAsked({ id: record.id, title: record.title, step: Math.max(steps.findIndex(({ id }) => id === record.id), 0) + 1, next: Math.max(steps.length, 1) + 1, left, ...(plan ? { plan: plan.name } : {}) })]
  })
  return { text: texts.join('\n\n'), again }
}

/** What a call of its agent goes on from: the Intent whose lines its steps are of. */
export interface Rest { asked: AskedRest; own: SpecRecord }
/**
 * What `entries` write of the rest of a plan: they pressed for it, or its agent says which lines each step is of (`takes`).
 * That is then the first Intent of its plan that leaves something for later, or the one it defines on its own. `isOne`: they
 * are one card, by its number, which is of the rest only when it says so.
 */
export function restToWrite(env: BuildEnv, conversationId: string, entries: readonly unknown[], isOne = false): Rest | undefined {
  const host = getDefiningHost(), isNamed = entries.some(each => fields(each)?.takes !== undefined)
  if (isOne && !isNamed) return undefined
  // One that its agent has not been told of yet is not what it is writing now.
  const known = askedIn(env, conversationId).find(({ key, why }) => isNamed || (why !== 'stopped' && !(key && host?.isWaiting(conversationId, key))))
  if (known) {
    const own = recordOf(env, known.id)
    if (!own) { forgetAsked(env, known.id); return undefined }
    if (isNamed) delete known.why
    return { asked: known, own }
  }
  const own = isNamed ? [...stepsOf(env, planOf(env, conversationId)), intentOfConversation(env, conversationId)].find(record => record?.later?.length) : undefined
  return own && { asked: noteAsked(env, { id: own.id, conversationId, lines: own.later!, sent: 0 }), own }
}

/** What an earlier step of a plan leaves for later, when steps were added after it that do not say whether they are that. */
export function leftBefore(env: BuildEnv, plan: SpecChain, added: ReadonlySet<number>): { id: number; left: LineLeft[] } | undefined {
  const steps = stepsOf(env, plan), first = steps.findIndex(({ id }) => added.has(id)), before = steps.slice(0, Math.max(first, 0)).find(({ later }) => later?.length)
  return before && { id: before.id, left: linesLeft(before.later!, before.later) }
}

/** The lines that those steps are of leave the Intent they came after. `left`: the ones of which there is no step yet. */
export function takeLines(author: ChangeAuthor, env: BuildEnv, { asked }: Rest, steps: ReadonlyArray<{ created: boolean; takes?: unknown }>): { change?: SpecChange; left: LineLeft[] } {
  asked.sent += steps.filter(({ created }) => created).length
  const were = linesLeft(asked.lines, recordOf(env, asked.id)?.later), taken = linesTaken(were, steps.flatMap(({ takes }) => takes === undefined ? [] : [takes]), { sent: asked.sent, asked: asked.lines.length }), left = were.filter(line => !taken.includes(line))
  if (!left.length) forgetAsked(env, asked.id)
  if (!taken.length) return { left }
  // Another computer may have it by now: what comes after it is told there, then.
  try { return { change: changeSpec(author, env, asked.id, (record, at) => laterTaken(record, taken.map(({ text }) => text), at)), left } } catch (error) { if (error instanceof SpecRecordError) return { left }; throw error }
}

/** Nothing is at work in a mission any more. What was asked for in it and is not written says why; what was only said in words is offered again. The Intents it is about. */
export function restNotWritten(env: BuildEnv, conversationId: string, why: () => RestFailure): SpecRecord[] {
  return askedIn(env, conversationId).flatMap(each => {
    if (each.why || (each.key && getDefiningHost()?.isWaiting(conversationId, each.key))) return []
    if (each.key) each.why = why()
    else forgetAsked(env, each.id)
    return recordOf(env, each.id) ?? []
  })
}
/** They took back the message that asked for it, before its agent had it: it is offered again. The Intents it is about. */
export function restTakenBack(env: BuildEnv, conversationId: string): SpecRecord[] {
  return askedIn(env, conversationId).flatMap(each => {
    if (!each.key || !getDefiningHost()?.isTakenBack(conversationId, each.key)) return []
    forgetAsked(env, each.id)
    return recordOf(env, each.id) ?? []
  })
}
