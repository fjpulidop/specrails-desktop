/**
 * What the person can ask another of their computers to do, from here: the closed list, the exact shape of each one, and what
 * says that they were looking at what is there.
 *
 * An order of the list never says how: no route, no tool, no path, no id that only one computer knows, no command and no setting. The computer that
 * gets it knows what each word of the list means (`runtime/order-kinds.ts`), and takes nothing else.
 *
 * A `call` is apart: the person has their phone in front of that computer from afar. It carries the same call that the phone makes to a computer it is
 * connected to directly, and goes through the same door, with what that door lets a phone do (`runtime/phone-calls.ts`).
 *
 * `connect` is the phone asking for a direct line with that computer, over which the rest goes without the mailbox (`live-link.ts`).
 *
 * It runs in a browser too: nothing of Node here. Whoever has a synchronous SHA-256 puts it over the `seen…` texts; `seenHash`
 * is the same one for whoever has none.
 */
import { z } from 'zod'
import { LIVE_LIMITS } from './live-link'
import { PICTURE_LIMITS } from './pictures'
import { canonical, definitionOf, type SpecDefinition } from '../../specs/domain/spec-history'

export const ORDER_KINDS = ['check', 'spec.start', 'spec.stop', 'spec.answer', 'spec.deliver', 'spec.discard', 'chain.launch', 'chain.hold', 'mission.send', 'mission.card', 'mission.stop'] as const
export type OrderKind = typeof ORDER_KINDS[number] | 'call' | 'connect'

const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS
export const ORDER_LIMITS = {
  /** How long it waits for a computer that is not there. What stops something is of no use an hour later. */
  lifeMs: HOUR_MS, stopLifeMs: 10 * MINUTE_MS,
  /** What the computer that gets it takes, whatever its sender says. */
  longestLifeMs: 24 * HOUR_MS, aheadMs: 5 * MINUTE_MS,
  text: 20_000, commands: 500, findings: 200,
  /** In an hour, from one sender. What stops something is not counted, nor held back by it. */
  perHour: 60, launchesPerHour: 10,
  /** Calls of a phone, which are counted apart: each thing the person does is one, or two. Over a direct line each takes an instant; the mailbox has its own measure, far below this. */
  callsPerHour: 900,
  /** A phone that cannot connect tries again less and less. */
  connectsPerHour: 60,
  /** Whoever makes one waits in front of the screen: a computer that does not take it soon is not there. A little over the least that the server keeps one. */
  callLifeMs: 75_000,
  /** Of those, in a minute: more than anybody presses, and little enough not to bury what else is told here. */
  stopsPerMinute: 20,
} as const

/** What stops something waits behind nothing, neither here nor on the server. */
export const isUrgent = (kind: OrderKind): boolean => kind === 'spec.stop' || kind === 'mission.stop'
/** It begins a build that was not under way there. */
export const isLaunch = (kind: OrderKind): boolean => kind === 'spec.start' || kind === 'chain.launch'
/** Nobody is told of it there, nor is it listed among what was asked: it only looks, or it is the person doing something on their phone, who sees how it goes. */
export const isQuiet = (kind: OrderKind): boolean => kind === 'check' || isOfNow(kind)
/** A phone waits for it in front of the screen: it waits behind nothing, and is of no use a while later. */
export const isOfNow = (kind: OrderKind): boolean => kind === 'call' || kind === 'connect'
export const lifeOf = (kind: OrderKind): number => isOfNow(kind) ? ORDER_LIMITS.callLifeMs : isUrgent(kind) ? ORDER_LIMITS.stopLifeMs : ORDER_LIMITS.lifeMs

// ── What an order says ─────────────────────────────────────────────────────────────────────

const Id = z.guid(), Time = z.int().min(0).max(8.64e15), Hash = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const Spec = z.string().regex(/^spec\/[1-9]\d{0,8}$/), Chain = z.string().regex(/^chain\/K[1-9]\d{0,5}$/), Mission = z.string().regex(/^mission\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
/** It ends in the command line of an agent: never something that could be taken for an option of it. */
const Word = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._:/@+[\]-]{0,199}$/)
const Engine = z.strictObject({ provider: Word, model: Word.optional(), effort: Word.optional() })
/** By `commandHash` of `accepted-commands`: what whoever asks has seen that will run. */
const Commands = z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(ORDER_LIMITS.commands)
/** As it is named inside its record. */
const Named = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/)

const all = {
  v: z.literal(1),
  /** Above the last one of the same sender: of two that arrive the wrong way round, the older is not carried out. */
  seq: z.int().min(1), at: Time, expiresAt: Time,
  /** In the cloud, the same on every computer. */
  profile: Id, project: Id,
}
/** `from`: the computer that has it now. It is taken from that one, and only if it still has it. */
const launch = { seen: Hash, engine: Engine.optional(), from: Id.optional(), commands: Commands.optional() }
export const Order = z.discriminatedUnion('kind', [
  z.strictObject({ ...all, kind: z.literal('check'), item: z.union([Spec, Chain]) }),
  z.strictObject({ ...all, kind: z.literal('spec.start'), item: Spec, ...launch }),
  z.strictObject({ ...all, kind: z.literal('spec.stop'), item: Spec, seen: Hash }),
  z.strictObject({ ...all, kind: z.literal('spec.answer'), item: Spec, seen: Hash, change: Named, accept: z.boolean() }),
  /** `acceptFindings`: the ones that block and the person lets through. Another one that blocks is not let through with them. */
  z.strictObject({ ...all, kind: z.literal('spec.deliver'), item: Spec, seen: Hash, acceptFindings: z.array(Named).max(ORDER_LIMITS.findings) }),
  z.strictObject({ ...all, kind: z.literal('spec.discard'), item: Spec, seen: Hash }),
  z.strictObject({ ...all, kind: z.literal('chain.launch'), item: Chain, ...launch }),
  z.strictObject({ ...all, kind: z.literal('chain.hold'), item: Chain, seen: Hash }),
  /** `seen`: the last message that was there for whoever writes. */
  z.strictObject({ ...all, kind: z.literal('mission.send'), item: Mission, seen: Named, text: z.string().max(ORDER_LIMITS.text).refine(text => text.trim() !== ''), pictures: z.array(z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), name: z.string().min(1).max(200) })).min(1).max(PICTURE_LIMITS.sent).optional() }),
  /** `answer`: which of its options, counted from 0, or that none is wanted. */
  z.strictObject({ ...all, kind: z.literal('mission.card'), item: Mission, seen: Hash, card: Named, answer: z.union([z.int().min(0).max(50), z.literal('dismiss')]) }),
  z.strictObject({ ...all, kind: z.literal('mission.stop'), item: Mission }),
  /** `project`: about nothing in particular. `picture`: on its way already, it is the file of the call. What `args` says is seen to by the door that it goes through. */
  z.strictObject({
    ...all, kind: z.literal('call'), item: z.union([Spec, Chain, Mission, z.literal('project')]), tool: z.string().regex(/^specrails_[a-z_]{1,40}$/), args: z.record(z.string(), z.unknown()),
    /** What the phone calls the project in what it names (`spec:<slug>/3`): each device has a name of its own for it. */
    slug: z.string().min(1).max(200), picture: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
  }),
  /** `offer`: where the phone is, and what it will prove that it is it with. */
  z.strictObject({ ...all, kind: z.literal('connect'), item: z.literal('project'), offer: z.string().min(1).max(LIVE_LIMITS.sdp) }),
])
export type Order = z.infer<typeof Order>
export type OrderOf<K extends OrderKind> = Extract<Order, { kind: K }>
/** What each one says besides what all of them do. */
export type OrderSays = { [K in OrderKind]: { kind: K } & Omit<OrderOf<K>, keyof typeof all | 'kind'> }[OrderKind]

const decoder = new TextDecoder('utf-8', { fatal: true }), encoder = new TextEncoder()
export const writeOrder = (order: Order): Uint8Array => encoder.encode(JSON.stringify(Order.parse(order)))
/** Null for anything that is not one of these, exactly. */
export function readOrder(content: Uint8Array): Order | null {
  try { const read = Order.safeParse(JSON.parse(decoder.decode(content))); return read.success ? read.data : null } catch { return null }
}

// ── What it answers ────────────────────────────────────────────────────────────────────────

/** Why the other computer did not do it. Any other word is the app's own, of the action that was refused. */
export const ORDER_REFUSALS = [
  /** It did not open there: the letters of both were never compared on that computer. The only one that comes from the server. */
  'not_opened',
  'bad_order', 'clock', 'expired', 'out_of_order',
  /** That computer takes no orders from this one, or did not when this one was sent. */
  'not_accepted', 'too_many',
  'project_closed', 'not_there', 'elsewhere',
  /** That computer closed before it began: nothing was done. */
  'interrupted',
  /** It is not as it was when it was sent. */
  'changed',
  /** Somebody is at it on that computer already, or it is over: only what is saved or stopped begins. */
  'not_to_start',
  /** It comes with its whole chain (`comes`): then the chain is what has to be asked for. */
  'more_comes',
  /** Something it would run is not accepted on that computer. */
  'commands',
  /** What a start needs there: its agent installed and signed in, the repositories, the remote within reach, the branch it starts from. */
  'agent', 'repository', 'fetch', 'no_access', 'base_branch',
  /** A spending limit of that computer is used up. */
  'limit',
  /** A finding blocks that was not among the accepted ones. */
  'findings',
  /** What it does goes out of Specrails: it is answered on that computer. */
  'only_there',
  /** It is a Spec that is being built alone: that is what has to be stopped. */
  'built_alone',
] as const
export type OrderRefusalCode = typeof ORDER_REFUSALS[number]

/** Short texts of another computer: they are shown, and never taken for anything else. */
const Told = z.string().max(500), Label = z.string().max(200)
/** What a computer has to build something with, as it says it itself. */
export const OrderCheck = z.object({
  app: Label,
  /** `free`: nobody builds it. `here`: that computer does. `elsewhere`: another one. `missing`: it does not have it. */
  item: z.enum(['free', 'here', 'elsewhere', 'missing']),
  missing: z.object({
    tools: z.array(z.object({ id: Label, name: Label, why: Label })).max(50),
    variables: z.array(Label).max(500), repositories: z.array(Label).max(100), unchecked: z.literal(true).optional(),
  }),
  /** The agents that can work there now. `usual`: the one it would build with if nothing is said. */
  agents: z.array(z.object({ id: Label, name: Label, usual: z.literal(true).optional(), models: z.array(z.object({ id: Label, name: Label, usual: z.literal(true).optional() })).max(200), efforts: z.array(Label).max(20) })).max(50),
  /** How many Specs it builds alone at once, and how many it is building. */
  places: z.object({ total: z.int().min(0), taken: z.int().min(0) }),
})
export type OrderCheck = z.infer<typeof OrderCheck>
/** `running` is followed by one of the others. `unknown`: that computer was cut in the middle, and does not know how it ended. */
export const OrderReply = z.object({
  v: z.literal(1), state: z.enum(['running', 'done', 'refused', 'failed', 'unknown']),
  code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).optional(), detail: Told.optional(),
  /** With `out_of_order`: the next one goes above it. */
  seq: z.int().min(0).optional(),
  comes: z.array(z.object({ spec: z.int().min(1), title: Label, chain: z.object({ id: Label, name: Label }).optional() })).max(100).optional(),
  check: OrderCheck.optional(),
  /** What a `call` answered, compressed (`runtime/phone-calls.ts`). */
  answer: z.base64().max(64 * 1024).optional(),
  /** What a `connect` is answered: where the computer is. */
  sdp: z.string().max(LIVE_LIMITS.sdp).optional(),
  /** And what the phone says first over the line. */
  pass: z.string().max(64).optional(),
})
export type OrderReply = z.infer<typeof OrderReply>
export const writeReply = (reply: OrderReply): Uint8Array => encoder.encode(JSON.stringify(OrderReply.parse(reply)))
export function readReply(content: Uint8Array): OrderReply | null {
  try { const read = OrderReply.safeParse(JSON.parse(decoder.decode(content))); return read.success ? read.data : null } catch { return null }
}

// ── What says that it was seen ─────────────────────────────────────────────────────────────

/**
 * What the person had in front of them, as one text that both computers write the same from the documents that travel. Its hash goes
 * with the order; the computer that gets it writes its own, and does nothing when they differ.
 */
type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const inside = (value: unknown, field: string): Fields => isObject(value) && isObject(value[field]) ? value[field] : {}
const text = (what: string, ...of: unknown[]): string => canonical([`specrails ${what}`, ...of])
/** As a page of the phone writes it that was open since before a Spec said how each criterion is shown, what was decided and how it will be seen. It wrote the questions as they are. */
const toldBefore = ({ decisions: _decisions, seeing: _seeing, completes: _completes, later: _later, careful: _careful, criteria, openQuestions, ...same }: SpecDefinition, record?: Fields): Fields =>
  ({ ...same, ...(criteria ? { criteria: criteria.map(({ id, text, kind }) => ({ id, text, kind })) } : {}), ...(openQuestions ? { openQuestions: record?.openQuestions } : {}) })
const asksFor = (document: unknown, before: boolean): unknown[] => {
  const record = isObject(document) && isObject(document.record) ? document.record : undefined, told = definitionOf(inside(document, 'card'), record)
  return [before ? toldBefore(told, record) : told, record?.rules ?? {}]
}
const standing = (document: unknown): unknown[] => { const { state, stop } = inside(document, 'record'); return [state ?? null, inside({ stop }, 'stop').at ?? null] }

/** What would be built, as it stands and under which rules. `rules`: the ones of the project, for what the Spec does not say. `before`: as an earlier page of the phone writes it. */
export const seenToStart = (spec: unknown, rules: unknown, before = false): string => text('start', ...asksFor(spec, before), ...standing(spec), rules ?? {})
/** That it is being built, and not again after having been stopped. */
export const seenToStop = (spec: unknown): string => text('stop', ...standing(spec))
export const seenToDiscard = (spec: unknown): string => text('discard', isObject(spec) ? spec.uid ?? null : null, ...standing(spec))
/** One proposed change of its criteria (`SpecAmendment`). */
export const seenToAnswer = (change: unknown): string => text('answer', change)
/** Whether it begins with an order: a Spec that is saved or stopped, a chain that waits. What is under way only when it is taken from the computer that is at it. */
export function isToStart(document: unknown, isTaken: boolean): boolean {
  const state = isObject(document) && isObject(document.record) ? document.record.state : (document as Fields).state
  return ['saved', 'stopped', 'draft', 'held', ...(isTaken ? ['building', 'running'] : [])].includes(String(state))
}
/** `content`: what was verified. `findings`: the ones that block. */
export const seenToDeliver = (content: string, findings: readonly string[]): string => text('deliver', content, [...findings].sort())
/** Each Spec of it with its own rules: launching it launches them. */
export const seenToLaunch = (chain: unknown, specs: readonly unknown[], rules: unknown, before = false): string => text('launch', ...chainStands(chain), specs.map(spec => asksFor(spec, before)), rules ?? {})
export const seenToHold = (chain: unknown): string => text('hold', ...chainStands(chain))
const chainStands = (chain: unknown): unknown[] => { const { id, createdAt, state, specs } = isObject(chain) ? chain : {}; return [id, createdAt, state, specs] }
/** A card of a mission: what it asks, and what it lets be answered. */
export const seenOfCard = (card: string, options: readonly string[]): string => text('card', card, options)

/** SHA-256 of one of those texts, as it goes in an order. */
export async function seenHash(seen: string): Promise<string> {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(seen)))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
