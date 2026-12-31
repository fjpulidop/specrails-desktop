/**
 * What the person has asked for of what comes after their Intents, and how it stands. Kept in memory, and nothing of an
 * Intent changes by asking: after a restart it is offered again. Who writes it is `rest-service.ts`.
 */
import type { RestFailure, RestOfPlan, SpecRecord } from '../../specs/domain/spec-record'
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { getDefiningHost } from './harness-hosts'
import { missionOf } from './intent-service'
import { agreementKey } from './kept-agreements'

export interface AskedRest {
  /** The Intent it comes after. */
  id: number
  conversationId: string
  /** The message that asked for it. Absent: they said it in words, and its agent is at it. */
  key?: string
  /** Its lines when it began. */
  lines: readonly string[]
  /** How many new steps have come since. */
  sent: number
  /** It is not being written: why. */
  why?: RestFailure
}
type Where = Pick<SpecRecordsEnv, 'ticketStorePath'>
const asked = new Map<string, AskedRest>()
const keyOf = (env: Where, id: number): string => agreementKey(env, { spec: id })

export const askedOf = (env: Where, id: number): AskedRest | undefined => asked.get(keyOf(env, id))
export const askedIn = (env: Where, conversationId: string): AskedRest[] => [...asked].flatMap(([key, each]) => each.conversationId === conversationId && key === keyOf(env, each.id) ? [each] : [])
export const noteAsked = (env: Where, each: AskedRest): AskedRest => { asked.set(keyOf(env, each.id), each); return each }
export const forgetAsked = (env: Where, id: number): void => { asked.delete(keyOf(env, id)) }

/** How it stands, for whoever shows the Intent. Nothing: nothing comes after it, or nobody can be asked for it here. */
export function restOf(env: Where & Pick<SpecRecordsEnv, 'projectHome' | 'ownership'>, record: SpecRecord): RestOfPlan | undefined {
  if (!record.later?.length) return undefined
  const known = askedOf(env, record.id)
  if (known && !known.why) return { state: 'writing' }
  if (record.state !== 'intent' || env.ownership?.elsewhere({ spec: record.id })) return undefined
  const mission = missionOf(env, record)
  if (!mission || !getDefiningHost()?.takesMessages(mission)) return undefined
  return known?.why ? { state: 'failed', why: known.why } : { state: 'offered' }
}
