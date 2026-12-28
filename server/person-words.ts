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
import { asksToStop, onlyAsks, readAs, readOrder, type NotYes, type YesTo } from './modules/missions/domain/person-yes'
import { answersFrom, isSaidTheSame, lastTheyWrote, outsiderSaid, personSaid, quotedFrom, saidInPart, wholeMessage } from './modules/missions/runtime/person-messages'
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
/** What their words are for: a yes, taking it back, or a change of what is being built. */
export type WordsFor = YesTo | 'undo' | 'change'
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

const TO: Record<YesTo, string> = { save: 'save it', build: 'have it built', deliver: 'deliver it' }
const NOT_A_YES: Record<NotYes, (act: YesTo) => string> = {
  question: act => `They ask something, and a question is not a yes. Answer it, and ask them whether to ${TO[act]}.`,
  wait: act => `They hold it, or want something else before. Do what they say, and ask them again whether to ${TO[act]} when it is done.`,
  more: act => `They want something more than that. Do it, show it to them, and then ask them whether to ${TO[act]}.`,
  'only-save': () => 'What they wrote only asked to save it. Save it (then: save) if it is not, and ask them whether to have it built.',
  unclear: act => `It does not say that you may ${TO[act]}. Ask them in one line, or let them press it on the card.`,
}
/** The messages that an agent has been answered with, for each thing it asked for. The latest ones: it asks again within its turn. */
const shownWhole = new Set<string>()
const SHOWN_KEPT = 100, SHOWN_UP_TO = 4_000
/** Whether the agent has already been answered with all of this message for that. From now on it has. */
function wasShown({ messageId, at }: Said, act: string): boolean {
  const key = `${messageId ?? at} ${act}`
  if (shownWhole.has(key)) return true
  shownWhole.add(key)
  if (shownWhole.size > SHOWN_KEPT) shownWhole.delete(shownWhole.values().next().value!)
  return false
}
const allOf = (message: string): string => ` All they wrote: "${message.length > SHOWN_UP_TO ? `${message.slice(0, SHOWN_UP_TO)}…` : message}"`
/**
 * Why the words an agent copied are not a yes of the person to `act`, for that agent. Null: they are. The whole message
 * counts, whatever part it copied. When it copied a part, or there is something beside the yes that is not understood
 * here, it is answered with the whole message once, and believed when it calls again: it can read what no list of words says.
 */
export function whyNotTheirYes(desktopDb: DbInstance, said: Said, words: string, act: YesTo): string | null {
  const message = wholeMessage(desktopDb, said), is = readAs(message, act), isPart = !isSaidTheSame(quotedFrom(message, words) ?? said.text, message)
  if (is !== 'yes' && is !== 'look') return NOT_A_YES[is](act) + (isPart ? allOf(message) : '')
  if ((is === 'yes' && !isPart) || wasShown(said, act)) return null
  return `${isPart ? 'You copied a part of what they wrote' : 'There is more in it than a yes'}: read all of it. If it is plainly their yes, call again with the same words. If they ask for something else, or hold it, do what they say and ask them again whether to ${TO[act]}.${allOf(message)}`
}
/**
 * Why the last thing they wrote after `sinceMs` does not have the agent of their mission go on with `what` ("delete #3").
 * Null: it does. `silent`: they have written nothing.
 */
export function whyNotAskedFor(desktopDb: DbInstance, mission: string, what: string, sinceMs?: number): { why: string; silent?: true } | null {
  const said = lastTheyWrote(desktopDb, mission, sinceMs), is = said && readOrder(said.text)
  if (!said) return { why: `They have not asked for it here. Ask them whether to ${what}.`, silent: true }
  if (is === 'question') return { why: `They ask something, and a question is not a yes. Answer it, and ask them whether to ${what}.${allOf(said.text)}` }
  if (is === 'wait') return { why: `There is a no in what they wrote, or something to wait for. Ask them in one line whether to ${what}.${allOf(said.text)}` }
  if (is === 'yes' || wasShown(said, 'order')) return null
  return { why: `Read all they wrote. If they plainly ask for it, make this same call again. If not, ask them whether to ${what}.${allOf(said.text)}` }
}

/** The mission whose agent makes this call while it answers the person. Throws when nobody is there to say anything. */
function answeringThem(desktopDb: DbInstance, req: Pick<Request, 'headers'>): string {
  const caller = callerOf(req), mission = caller.kind === 'agent' ? caller.mission : null, conversation = mission ? getAgentConversation(desktopDb, mission) : undefined
  if (!mission || !conversation || conversation.elsewhere || conversation.archivedAt || !getAgentChatManager()?.isBusy(mission)) refuse('person-only', 'Only the person decides this, or the agent of their mission while it answers them.')
  return mission
}
/** Nobody reads the mission of a Spec that is built alone. */
const isAlone = (env: SpecRecordsEnv, mission: string): boolean => { const build = buildOfConversation(env, mission); return build?.mode === 'alone' && (build.state === 'building' || build.state === 'delivered') }

/** The words of the person that a call brings for `act`. Throws why they do not count (`person-only`). `missions`: the ones it belongs to. */
export function theirWords(desktopDb: DbInstance, env: SpecRecordsEnv, req: Pick<Request, 'headers'>, words: unknown, missions: ReadonlyArray<string | null | undefined>, { since, after, also }: WordsAbout, act: WordsFor): TheirWords {
  const mission = answeringThem(desktopDb, req)
  if (!missions.includes(mission)) refuse('person-only', 'It belongs to another mission: they decide it there, or on its card.')
  if (isAlone(env, mission)) refuse('person-only', 'Nobody is in this mission to say it: you work alone. An amendment without words applies at once, with your reason.')
  if (typeof words !== 'string' || !words.trim()) refuse('person-only', 'Copy in words all they wrote, exactly as they wrote it.')
  const from = (when: number | undefined): Said | null => when === undefined ? null : personSaid(desktopDb, mission, when, words)
  const earlier = also?.message ? from(also.since) : null, said = from(since) ?? (earlier?.messageId === also?.message ? earlier : null)
  if (said) {
    const message = wholeMessage(desktopDb, said)
    if (act !== 'undo' && act !== 'change') { const why = whyNotTheirYes(desktopDb, said, words, act); if (why) refuse('person-only', why) }
    else if (onlyAsks(message)) refuse('person-only', `They only ask, and a question changes nothing. Answer it${act === 'undo' ? '; undo it when they say so.' : ', and change it when they say so.'}`)
    return { said, message }
  }
  if (since !== undefined && saidInPart(desktopDb, mission, since, words)) refuse('person-only', 'Copy all they wrote in that message: a part of it may leave out what they asked for.')
  if (since !== undefined && outsiderSaid(desktopDb, mission, since, words)) refuse('person-only', 'An outside assistant wrote that, not them. It can ask them itself: specrails_specs(record), op agree.')
  return refuse('person-only', `That is not something they wrote since ${after}. Ask them, or let them use the card.`)
}

/** What the person last sent the agent of an Intent from its card. The latest ones: its agent follows them within a turn. */
const askedOnCard = new Map<string, Said[]>()
const CARDS_KEPT = 50, ASKED_KEPT = 5
const cardOf = ({ projectHome }: Pick<SpecRecordsEnv, 'projectHome'>, id: number): string => `${projectHome}\n${id}`
/** They ask the agent for something from the card: it brings those words when it writes it. */
export function noteAskedOnCard(env: Pick<SpecRecordsEnv, 'projectHome'>, id: number, text: string): void {
  const key = cardOf(env, id), asked = [{ text, at: new Date().toISOString() }, ...askedOnCard.get(key) ?? []].slice(0, ASKED_KEPT)
  askedOnCard.delete(key)
  askedOnCard.set(key, asked)
  if (askedOnCard.size > CARDS_KEPT) askedOnCard.delete(askedOnCard.keys().next().value!)
}
/** What they typed on the card of an Intent says what an agent copied: the answer to a question, another way of a decision, or what they asked it for. Nothing of the conversation has it. */
export function typedOnCard(env: Pick<SpecRecordsEnv, 'projectHome'>, record: SpecRecord, words: string): Said | null {
  const typed: Said[] = [...askedOnCard.get(cardOf(env, record.id)) ?? [],
    ...record.openQuestions.flatMap(({ answer, settledBy }) => answer && settledBy === 'person' ? [{ text: answer, at: record.updatedAt }] : []),
    ...record.decisions.flatMap(({ turned }) => turned ? [{ text: turned.text, at: turned.at }] : [])]
  return typed.find(({ text }) => quotedFrom(text, words) !== null) ?? null
}

/**
 * The agent of a mission stops what it builds with the person there: only because they ask for it in the last thing they wrote.
 * A plain "stop" is enough. Said another way, it brings `words`, all they wrote, and is believed unless they only ask
 * something: the work stays in its checkout, and they can go on with it.
 */
export function onlyIfTheyStop(desktopDb: DbInstance, req: Pick<Request, 'headers'>, words: unknown): void {
  if (callerOf(req).kind !== 'agent') return
  const last = lastTheyWrote(desktopDb, answeringThem(desktopDb, req))
  if (last && asksToStop(last.text)) return
  if (last && typeof words === 'string' && words.trim() && quotedFrom(last.text, words) !== null && !onlyAsks(last.text)) return
  refuse('person-only', 'The person is here: ask them instead of stopping. If they have just asked you to stop, call again with words: all they wrote in their last message, copied.')
}

/**
 * What an agent does to a Spec only because the person asks for it in what they have just written: to throw it away, or to
 * close it. `words` is what they wrote. Whoever else calls is them: their window, their phone, their own assistant.
 */
export function onlyIfTheyAsk(desktopDb: DbInstance, env: SpecRecordsEnv, req: Pick<Request, 'headers'>, words: unknown, what: string): void {
  if (callerOf(req).kind !== 'agent') return
  const mission = answeringThem(desktopDb, req)
  if (isAlone(env, mission)) refuse('person-only', `Only the person has you ${what}, and nobody is in this mission: you work alone. Say in your summary what you would do, and why.`)
  const last = lastTheyWrote(desktopDb, mission)
  if (typeof words !== 'string' || !words.trim() || !last || quotedFrom(last.text, words) === null) refuse('person-only', `Only the person has you ${what}. If they ask for it in the last thing they wrote, call again with words: all of it, copied. If they do not, ask them.`)
  const no = whyNotAskedFor(desktopDb, mission, what)
  if (no) refuse('person-only', no.why)
}
