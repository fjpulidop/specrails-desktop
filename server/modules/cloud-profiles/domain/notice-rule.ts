/**
 * What of a document that this computer wrote deserves telling a phone, and for how long it does. Without effects: what the documents say
 * goes in, and facts come out.
 *
 * A fact is a word and a version. Each computer tells it once, ever: the same card that comes back after a turn is the same fact, and
 * another failure of the same Spec is another one. What is not in this list tells nothing.
 */
import type { SpecChain } from '../../specs/domain/spec-chain'
import { readProgress } from '../../specs/domain/spec-progress'
import { pendingAmendments, type SpecRecord } from '../../specs/domain/spec-record'
import { parseDocumentName, type Json, type MissionDocument, type MissionMessage, type SpecDocument } from './contract'
import { noticeAddress } from './notice-box'
import type { NoticeKind } from './notice-texts'

export interface Fact {
  fact: string
  kind: Exclude<NoticeKind, 'several' | 'removed' | 'test'>
  /** When it happened. Null: it goes on, so it is told however old it is. */
  at: number | null
  /** The only phone that is told. Absent: all of them. */
  to?: string
}
export interface NoticeReading {
  /** This computer, as the documents name it. */
  here: string
  /** The Specs of the same project, by their number. */
  spec(number: number): SpecDocument | null
  /** The Spec is in some chain, which is the one that says that it is ready. */
  isChained(number: number): boolean
  /** Specrails wrote it by itself, in the place of the person. */
  isAutomatic(message: MissionMessage): boolean
  /** The last turn of the agent of that mission here did not get to its end, though the mission may not say it: it waits for a limit, or for the network. */
  isCut(mission: string): boolean
}

const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS
/** What happened is of no use later than this; what waits is worth telling for a day. */
const NEWS_LAST_MS = 6 * HOUR_MS, WAITS_LAST_MS = 24 * HOUR_MS
/** Whoever is sitting at the computer may be about to answer: the phone is not told of what they do within it. */
export const HEAD_START_MS = MINUTE_MS

/** It is the computer or the agent that stopped, not the person. `personOnly` is told apart: it waits for them. */
const FAILS: readonly string[] = ['machine', 'keepTheBar', 'budget', 'noProgress', 'specrailsFailure']
/** A rule ran out after the delivery, and the checks of its pull request had not passed (`rail-supervisor.ts`). */
const ENDED_BADLY: readonly string[] = ['ended-budget', 'ended-failure']
/** What a delivered Spec that was built alone is told as when its rail ends. */
const ENDS: readonly string[] = ['ready', 'ended', 'ended_limit'] satisfies Fact['kind'][]

type Line = { at: string; code: string; checks?: string }
const lastOf = <T>(items: readonly T[], is: (item: T) => boolean): T | undefined => [...items].reverse().find(is)
/**
 * How the rail of a delivered Spec that was built alone ended, and since when it was running. The log is cut: `run` may not be in it any more.
 * `isLate`: it reached its limit first, and its checks were known later.
 */
function endOf({ record, rail }: SpecDocument): Line & { run: string; isLate: boolean } | null {
  const { mode, state } = (record ?? {}) as { mode?: string; state?: string }, { finished, log } = (rail ?? {}) as { finished?: boolean; log?: Line[] }, last = log?.at(-1)
  return mode === 'alone' && state === 'delivered' && finished === true && last ? { ...last, run: lastOf(log!, ({ code }) => code === 'started')?.at ?? '?', isLate: ENDED_BADLY.includes(log!.at(-2)?.code ?? '') } : null
}
/** The app keeps the moment of a message without saying that it is UTC. */
export const timeOf = (at: string): number => Date.parse(/Z$/.test(at) ? at : `${at.replace(' ', 'T')}Z`)
/** When a mission, a chain or a Spec began, by the clock of the computer it began in. */
export const beganAt = (content: Json): number => { const { createdAt, record } = (content ?? {}) as { createdAt?: string; record?: { createdAt: string } }; return timeOf(createdAt ?? record?.createdAt ?? '') }

function ofSpec(number: number, document: SpecDocument, { here, isChained }: NoticeReading): Fact[] {
  const record = document.record as unknown as SpecRecord | undefined
  // In the trash it keeps all that it had, and nobody waits for it.
  if (!record || document.trashedAt) return []
  const { asks } = (document.rail ?? {}) as { asks?: { why: string; of: string; since: string } }
  const { stop } = record, end = endOf(document), delivery = readProgress(document.progress)[here]?.asks?.delivery
  const stopped = record.state === 'stopped' && stop ? stop.rule === 'personOnly' ? 'waits_you' : FAILS.includes(stop.rule) ? 'stopped' : null : null
  // Only of checks that were failing is it said that they did not pass: they may still run, or have passed and nobody wrote it down.
  const badly = end && ENDED_BADLY.includes(end.code) ? end.checks === 'failing' ? 'ended' : 'ended_limit' : null
  return [
    ...(stopped ? [{ fact: `stopped:${stop!.rule}:${stop!.at}`, kind: stopped, at: timeOf(stop!.at) } as const] : []),
    ...pendingAmendments(record).map(({ id }) => ({ fact: `amendment:${id}`, kind: 'waits_change', at: null }) as const),
    ...(record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered') && asks ? [{ fact: `asks:${asks.why}:${asks.of}:${asks.since}`, kind: 'waits_you', at: timeOf(asks.since) } as const] : []),
    ...(delivery ? [{ fact: `delivery:${delivery.waits}:${delivery.seen}`, kind: 'waits_delivery', at: null } as const] : []),
    ...(badly ? [{ fact: `${badly}:${end!.run === '?' ? '?' : `${end!.code}:${end!.run}`}`, kind: badly, at: timeOf(end!.at) } as const] : []),
    // Its chain says that it is ready, unless it has already said itself that it reached its limit.
    ...(end?.code === 'finished' && (end.isLate || !isChained(number)) ? [{ fact: `ready:${end.run}`, kind: 'ready', at: timeOf(end.at) } as const] : []),
  ]
}
/** The Spec that ended badly has already said so: its chain does not say that it is ready. Nor does one that was only built live, with the person there. */
function ofChain({ state, doneAt, specs, asking }: SpecChain, { spec }: NoticeReading): Fact[] {
  // Its next step is an Intent, and nothing goes on until they answer what it asks.
  if (state === 'running') return asking && (spec(asking.spec)?.record as { state?: string } | undefined)?.state === 'intent' ? [{ fact: `asks:${asking.spec}:${asking.at}`, kind: 'waits_card', at: timeOf(asking.at) }] : []
  const members = specs.flatMap(number => spec(number) ?? []), isBuilt = ({ record }: SpecDocument): boolean => ['delivered', 'closed'].includes(String(record?.state)) && record?.mode === 'alone'
  return state === 'done' && doneAt && members.some(isBuilt) && !members.some(member => ENDED_BADLY.includes(endOf(member)?.code ?? '')) ? [{ fact: `done:${doneAt}`, kind: 'ready_chain', at: timeOf(doneAt) }] : []
}
/** The last thing that the person wrote. */
const questionIn = ({ messages }: MissionDocument, { isAutomatic }: NoticeReading): MissionMessage | undefined => lastOf(messages, message => message.role === 'user' && (message.turnOrigin ?? 'user') === 'user' && !isAutomatic(message))
/** That turn of its agent did not end by itself, by what the app writes in the mission: it was stopped, or it failed. */
const isCutIn = (messages: readonly MissionMessage[], turn: string | undefined): boolean => turn !== undefined && messages.some(message => message.turn === turn && message.role === 'system' && message.content.startsWith('{"kind":"turn-end"'))
/** Whoever wrote the last thing from a phone is told there that the agent answered. Writing it at a computer, the person is there. */
function answerIn(id: string, mission: MissionDocument, reading: NoticeReading): Fact[] {
  const { messages, workingSince } = mission, question = questionIn(mission, reading)
  if (!question?.byOrder || question.delivery || workingSince) return []
  const answer = lastOf(messages.slice(messages.indexOf(question) + 1), ({ role, content }) => role === 'assistant' && content.trim() !== '')
  // What it had said when it was cut is not its answer: if it goes on, that one comes later.
  return answer && !isCutIn(messages, answer.turn) && !reading.isCut(id) ? [{ fact: `answer:${question.id}`, kind: 'answers', at: timeOf(answer.at), to: question.byOrder }] : []
}

/** All there is to tell of a document as it is, the most pressing first. */
export function factsIn(name: string, content: Json, reading: NoticeReading): Fact[] {
  const { kind, key } = parseDocumentName(name) ?? {}
  if (content === null || !key) return []
  if (kind === 'spec') return ofSpec(Number(key), content as unknown as SpecDocument, reading)
  if (kind === 'chain') return ofChain(content as unknown as SpecChain, reading)
  if (kind !== 'mission') return []
  const mission = content as unknown as MissionDocument
  return [...(mission.asks ?? []).map(({ card, seen }) => ({ fact: `card:${card}:${seen}`, kind: 'waits_card', at: null }) as const), ...answerIn(key, mission, reading)]
}
/** It is of what works with nobody there: a chain, or a Spec that is built alone. A mission has somebody writing in it. */
export function isAlone(name: string, content: Json): boolean {
  const { kind } = parseDocumentName(name) ?? {}
  return kind === 'chain' || (kind === 'spec' && (content as unknown as SpecDocument | null)?.record?.mode === 'alone')
}
/** The log no longer says when that run began: it is news only if nothing of the same word was known. */
export const isNew = (fact: string, known: ReadonlySet<string>): boolean => !known.has(fact) && !(fact.endsWith(':?') && [...known].some(other => other.startsWith(fact.slice(0, -1))))

/** Until when it is worth telling, noted now. */
export const lastsUntil = ({ kind, at }: Pick<Fact, 'kind' | 'at'>, now: number): number => kind.startsWith('waits_') || at === null ? now + WAITS_LAST_MS : at + NEWS_LAST_MS
/** From when: what can be answered at the computer gives whoever is there a moment. */
export const dueFrom = ({ kind }: Pick<Fact, 'kind'>, now: number): number => ['waits_change', 'waits_card', 'waits_delivery'].includes(kind) ? now + HEAD_START_MS : now

/** Still so: it can be told. `later`: its agent is working, and what it asks leaves the document while it does and comes back the same. `over`: nobody waits any more, or the person has already seen to it. */
export function standsNow(name: string, content: Json, { fact, kind }: Pick<Fact, 'fact' | 'kind'>, reading: NoticeReading): 'yes' | 'later' | 'over' {
  if (content === null || (content as { trashedAt?: string }).trashedAt) return 'over'
  const facts = factsIn(name, content, reading)
  if (facts.some(other => other.fact === fact)) return 'yes'
  // Delivered, it still is while its agent solves a conflict, and whatever chain it is put in, unless it has ended another time.
  if (ENDS.includes(kind)) return (content as unknown as SpecDocument).record?.state === 'delivered' && !facts.some(other => ENDS.includes(other.kind)) ? 'yes' : 'over'
  // Its agent may go on by itself after it.
  if (kind === 'answers') return fact === `answer:${questionIn(content as unknown as MissionDocument, reading)?.id}` ? 'yes' : 'over'
  const progress = kind === 'waits_delivery' ? readProgress((content as unknown as SpecDocument).progress)[reading.here] : undefined
  return progress?.workingSince || progress?.delivering || (kind === 'waits_card' && (content as unknown as MissionDocument).workingSince) ? 'later' : 'over'
}

/** It waits for the person while it stands. The rest only happened. Needs you has both, on the phone. */
export const isWaiting = ({ kind }: Pick<Fact, 'kind'>): boolean => kind === 'stopped' || kind.startsWith('waits_')
/** Where it is seen in the app. It says what the notice is about too: a later one about the same takes its place. */
export function addressOf(name: string): string {
  const { cloudProjectId = '', kind, key = '' } = parseDocumentName(name) ?? {}
  return kind === 'spec' ? noticeAddress.spec(cloudProjectId, Number(key)) : kind === 'chain' ? noticeAddress.chain(cloudProjectId, key) : kind === 'mission' ? noticeAddress.mission(cloudProjectId, key) : noticeAddress.inbox
}
