/**
 * An Intent as it stands now. Its record says that it is being read, or that an Auto Check is at it, and that is only so
 * while somebody is: what was going on when Specrails closed is not going on. Whoever shows it is also told of what goes
 * on in another of their computers (`shownIntent`); whoever acts on it, only of what goes on in this one (`intentHere`).
 */
import { saysAtIt } from '../../specs/domain/intent-card'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { intentsBeside, planGoneWith, specOfConversation, summarizeSpec, type SpecRecordsEnv, type SpecSummary } from '../../specs/runtime/spec-records'
import { startingAs } from './about-to-start'
import { missionOf } from './intent-service'
import { yesOn } from './kept-agreements'
import { restOf } from './rest-asked'

type Work = 'auto-check' | 'reading'
type Where = Pick<SpecRecordsEnv, 'ticketStorePath'>
/** The ticket store's path tells the projects apart. */
export const intentKey = ({ ticketStorePath }: Where, id: number): string => `${ticketStorePath}\n${id}`
const underWay: Record<Work, Set<string>> = { 'auto-check': new Set(), reading: new Set() }
const waiting = new Map<string, Array<() => void>>()

/** Whoever begins says so, and says when it is over, with the record already as it leaves it. */
export function noteUnderWay(work: Work, env: Where, id: number, on: boolean): void {
  const key = intentKey(env, id)
  if (on) { underWay[work].add(key); return }
  underWay[work].delete(key)
  if (isBeingRead(env, id)) return
  const told = waiting.get(key) ?? []
  waiting.delete(key)
  for (const resolve of told) resolve()
}
export const isUnderWay = (work: Work, env: Where, id: number): boolean => underWay[work].has(intentKey(env, id))
/** Somebody is reading it, or settling what the reader marked. */
export const isBeingRead = (env: Where, id: number): boolean => isUnderWay('reading', env, id) || isUnderWay('auto-check', env, id)
/** Resolves once nobody is: at once, when nobody was. Its record says by then how it ended. */
export function whenRead(env: Where, id: number): Promise<void> {
  if (!isBeingRead(env, id)) return Promise.resolve()
  const key = intentKey(env, id)
  return new Promise(resolve => { waiting.set(key, [...(waiting.get(key) ?? []), resolve]) })
}

/** The record as it is shown. Nothing is written. */
export function shownIntent(env: Where & Pick<SpecRecordsEnv, 'ownership'>, record: SpecRecord): SpecRecord {
  if (!saysAtIt(record) || isBeingRead(env, record.id) || !env.ownership?.isAtIt?.(record.id)) return intentHere(env, record)
  // An Auto Check can only be stopped where it runs: here it is one more reading.
  const { autoCheck, ...rest } = record
  return autoCheck?.state === 'running' ? { ...rest, reading: { state: 'reading', round: 1, startedAt: autoCheck.startedAt } } : record
}
/** The record for whoever agrees to it here: another computer that is at it is not waited for, as nothing here would say that it ended. */
export function intentHere(env: Where, record: SpecRecord): SpecRecord {
  const { autoCheck, reading } = record
  let shown = record
  if (autoCheck?.state === 'running' && !isUnderWay('auto-check', env, record.id)) shown = { ...shown, autoCheck: { ...autoCheck, state: 'stopped', reason: 'interrupted', endedAt: record.updatedAt } }
  // Whatever it had not read is still to be read, and the Intent says so by itself.
  if ((reading?.state === 'reading' || reading?.state === 'settling') && !isUnderWay('reading', env, record.id)) shown = { ...shown, reading: { ...reading, state: 'done' } }
  return shown
}
/** What the board, the inbox and every screen are told of a Spec. `notAccepted`: the criteria whose proof does not run on this computer, when that is known. */
export function summaryOf(env: Where & Pick<SpecRecordsEnv, 'projectHome' | 'repositories' | 'ownership'>, record: SpecRecord, notAccepted?: readonly string[]): SpecSummary {
  const { kept, lapsed } = yesOn(env, { spec: record.id }), starting = record.state === 'saved' && !record.notStarted ? startingAs(env, { spec: record.id }) : undefined, rest = restOf(env, record)
  return { ...summarizeSpec(shownIntent(env, record), notAccepted, env.repositories?.()), ...(starting ? { starting } : {}), ...(record.state !== 'intent' ? {} : kept ? { kept } : lapsed ? { lapsed } : {}), ...(rest ? { rest } : {}) }
}
/**
 * What a mission shows of its Specs: the one it is about, whose summary says the mission that one is in (of a step of a
 * plan, the plan's: another one, when that took it up); the whole plan that went there from this one; and the other
 * Intents that this one is defining.
 */
export function specsOfMission(env: Parameters<typeof summaryOf>[0], conversationId: string): { id: number; state: SpecRecord['state']; summary: SpecSummary; plan?: { id: string; name: string; conversationId: string }; beside?: SpecSummary[] } | null {
  const record = specOfConversation(env, conversationId)
  if (!record) return null
  const mission = missionOf(env, record), plan = planGoneWith(env, conversationId, record), beside = intentsBeside(env, conversationId, record)
  return {
    id: record.id, state: record.state, summary: { ...summaryOf(env, record), ...(mission ? { conversationId: mission } : {}) },
    ...(plan ? { plan: { id: plan.id, name: plan.name, conversationId: plan.conversationId } } : {}), ...(beside.length ? { beside: beside.map(each => summaryOf(env, each)) } : {}),
  }
}
