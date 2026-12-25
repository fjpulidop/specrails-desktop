/**
 * What only the person decides, when the agent of their mission asks for it because they said so. It passes on the words
 * they wrote, and here they are looked for: in the mission whose turn makes the call (never one that the call names),
 * after what they are about was put in front of them, and written by them.
 */
import type { Request } from 'express'
import { callerOf } from './caller'
import type { DbInstance } from './db'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { answersFrom, outsiderSaid, personSaid, saidInPart, wholeMessage } from './modules/missions/runtime/person-messages'
import { refuse, type Said, type SpecRecord } from './modules/specs/domain/spec-record'
import { chainOfSpec, type SpecChain } from './modules/specs/domain/spec-chain'
import { keptSince } from './modules/harness/runtime/kept-agreements'
import { readSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { arrivalOf, listSpecChains } from './modules/specs/runtime/spec-record-store'
import { buildOfConversation, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import { readStore } from './modules/specs/runtime/ticket-store'

export interface TheirWords {
  said: Said
  /** All they wrote in that message: it may ask for something more. */
  message: string
}
/** What words can be about. */
export interface WordsAbout {
  /** From when on they are about it. Nothing: it was never put in front of them. */
  since: number | undefined
  /** What happened then, for the refusal. */
  after: string
  /** A message from before that counts all the same: they said several things in it, or it is the same call once more. */
  also?: { since: number | undefined; message: string | undefined }
}

/** The mission a Spec was defined in, also while its building has a conversation of its own. */
export const originOf = ({ ticketStorePath }: Pick<SpecRecordsEnv, 'ticketStorePath'>, id: number): string | null | undefined => readStore(ticketStorePath).tickets[String(id)]?.origin_conversation_id
/** The missions a Spec belongs to: the one that builds it, the one that defined it, and the one that split the work it is a step of. */
export const missionsOf = (env: SpecRecordsEnv, { id, conversationId }: SpecRecord): Array<string | null | undefined> => [conversationId, originOf(env, id), chainOfSpec(listSpecChains(env.projectHome), id)?.conversationId]

/** Since each of them was last put in front of the person, here. Nothing while one never was. */
function shownSince({ projectHome }: SpecRecordsEnv, records: readonly SpecRecord[]): number | undefined {
  if (!records.length || records.some(({ wordedAt }) => !wordedAt)) return undefined
  return Math.max(...records.flatMap(({ id, wordedAt }) => { const arrived = arrivalOf(projectHome, id); return [answersFrom(wordedAt!), ...(arrived ? [Date.parse(arrived)] : [])] }))
}
/** Since they agreed to it, or saved it. */
const agreedSince = (records: readonly SpecRecord[]): number | undefined => {
  const times = records.flatMap(({ agreed, savedAt }) => { const at = agreed?.at ?? savedAt; return at ? [Date.parse(at)] : [] })
  return times.length ? Math.max(...times) : undefined
}
const lastSaid = (records: readonly SpecRecord[]): string | undefined => records.find(({ agreed }) => agreed?.said)?.agreed?.said?.messageId

/** A yes: to what is still an Intent, or, once all of it is saved, to have it built. */
export function aboutAgreeing(env: SpecRecordsEnv, records: readonly SpecRecord[]): WordsAbout {
  const intents = records.filter(({ state }) => state === 'intent')
  if (intents.length) return { since: shownSince(env, intents), after: 'the Intent last changed' }
  return { since: agreedSince(records), after: 'it was saved', also: { since: shownSince(env, records), message: lastSaid(records) } }
}
/** Taking back the last thing they said of a Spec, or of a plan (`chain`): a yes, also one that still waits for the reading, or a start they asked for apart from it. */
export function aboutUndoing(env: SpecRecordsEnv, records: readonly SpecRecord[], chain?: SpecChain): WordsAbout {
  const startedApart = ({ id, state, agreed }: SpecRecord): string[] => { const at = state === 'building' && agreed?.then !== 'live' && agreed?.then !== 'alone' ? readSpecWorkspace(env.projectHome, id)?.createdAt : undefined; return at ? [at] : [] }
  const kept = keptSince(env, chain ? { chain: chain.id } : { spec: records[0]!.id }), agreed = agreedSince(records.filter(({ state }) => state !== 'intent'))
  const times = [...[kept, chain?.launchedAt, ...records.flatMap(startedApart)].flatMap(at => at ? [Date.parse(at)] : []), ...(agreed === undefined ? [] : [agreed])]
  return { since: times.length ? Math.max(...times) : undefined, after: 'they said to go on with it' }
}
/** What they ask for while it is built, or on seeing it. The message they agreed with may have asked for more, and one message for several things. */
export function aboutAmending(env: SpecRecordsEnv, record: SpecRecord): WordsAbout {
  const shown = shownSince(env, [record]) ?? agreedSince([record])
  if (!record.delivery) return { since: shown, after: 'the Intent last changed' }
  return { since: Date.parse(record.delivery.deliveredAt), after: 'it was delivered', also: { since: shown, message: record.amendments.filter(({ said }) => said).at(-1)?.said?.messageId } }
}

/** The words of the person that a call brings. Throws why they do not count (`person-only`). `missions`: the ones it belongs to. */
export function theirWords(desktopDb: DbInstance, env: SpecRecordsEnv, req: Pick<Request, 'headers'>, words: unknown, missions: ReadonlyArray<string | null | undefined>, { since, after, also }: WordsAbout): TheirWords {
  const caller = callerOf(req), mission = caller.kind === 'agent' ? caller.mission : null, conversation = mission ? getAgentConversation(desktopDb, mission) : undefined
  if (!mission || !conversation || conversation.elsewhere || conversation.archivedAt || !getAgentChatManager()?.isBusy(mission)) refuse('person-only', 'Only the person decides this, or the agent of their mission while it answers them.')
  if (!missions.includes(mission)) refuse('person-only', 'It belongs to another mission: they decide it there, or on its card.')
  const build = buildOfConversation(env, mission)
  if (build?.mode === 'alone' && (build.state === 'building' || build.state === 'delivered')) refuse('person-only', 'Nobody is in this mission to say it: you work alone. An amendment without words applies at once, with your reason.')
  if (typeof words !== 'string' || !words.trim()) refuse('person-only', 'Copy in words all they wrote, exactly as they wrote it.')
  const from = (when: number | undefined): Said | null => when === undefined ? null : personSaid(desktopDb, mission, when, words)
  const earlier = also?.message ? from(also.since) : null, said = from(since) ?? (earlier?.messageId === also?.message ? earlier : null)
  if (said) return { said, message: wholeMessage(desktopDb, said) }
  if (since !== undefined && saidInPart(desktopDb, mission, since, words)) refuse('person-only', 'Copy all they wrote in that message: a part of it may leave out what they asked for.')
  if (since !== undefined && outsiderSaid(desktopDb, mission, since, words)) refuse('person-only', 'An outside assistant wrote that, not them. It can ask them itself: specrails_specs(record), op agree.')
  return refuse('person-only', `That is not something they wrote since ${after}. Ask them, or let them use the card.`)
}
