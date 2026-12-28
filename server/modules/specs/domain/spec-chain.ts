/**
 * A chain: several saved Specs in order, launched at once and built one after another.
 *
 * It adds nothing to a Spec. Each one keeps its criteria, its rules, its own gate and its
 * own agent; the chain only says in which order they go, and that the next one starts when
 * the one before it has finished. They share one checkout and one branch, and end in one
 * pull request.
 *
 * Pure: what a chain is, what may be done to it and what it does next. Where it is kept
 * and who starts a Spec live in the runtime.
 */
import type { SpecMode, SpecState } from './spec-record'

export const CHAIN_LIMITS = { name: 120, specs: 40, text: 200 } as const

/** `draft`: being put together. `running`: launched. `held`: launched and paused. `done`: every Spec finished. */
type ChainState = 'draft' | 'running' | 'held' | 'done'
export interface ChainEngine { provider: string; model?: string; effort?: string }

export interface SpecChain {
  id: string
  name: string
  /** The Specs, in the order they are built. */
  specs: number[]
  state: ChainState
  /** The conversation whose plan this chain is. Absent: it was put together from Specs that existed. */
  conversationId?: string
  /** Who builds each Spec. Absent: the project's usual agent. */
  engine?: ChainEngine
  /** Why Specrails itself held it (a Spec could not be started). Absent when the person held it. */
  heldReason?: string
  /** Of one of its Specs that could not be started: which one, and what refused it, for whoever tells it in the person's language. */
  heldStart?: { spec: number; reason: string; code?: string; details?: string[] }
  /** Its turn came to an Intent that only they can move on: which one, and since when it waits for them. */
  asking?: { spec: number; at: string }
  createdAt: string
  updatedAt: string
  launchedAt?: string
  doneAt?: string
  /**
   * The person gave it up: when, and the Specs it had. It holds none since (`specs` is empty), so each is on its own as if
   * the chain were gone; it is only kept to be shown among what is over. Its state is `done`: nothing moves it.
   */
  cancelled?: { at: string; specs: number[] }
}

/** What a chain needs to know of each of its Specs. */
export interface ChainMember {
  id: number
  title: string
  state: SpecState
  mode?: SpecMode
  /** Built alone, delivered, and its rail ended: its checks pass or there are none. */
  railFinished?: boolean
  /** What it delivered is in a pull request, so there are checks to wait for. */
  published?: boolean
  /** Stopped because its pull request was closed without being merged: launching the chain again builds it again. */
  prClosed?: boolean
  /** Its card is in the trash: it keeps its place for when it comes back, and counts for nothing meanwhile. */
  gone?: boolean
  /** Another computer than the one that builds the chain worked on it, by itself: it is not in the checkout that the chain shares. */
  apart?: boolean
}

/** Why Specrails holds a chain whose pull request was closed without being merged. */
export const CHAIN_PR_CLOSED = 'prClosed'

type SpecChainErrorCode = 'unknown-chain' | 'unknown-spec' | 'missing-field' | 'too-long' | 'too-many' | 'in-another-chain' | 'not-saved' | 'already-started' | 'invalid-state'
export class SpecChainError extends Error {
  constructor(readonly code: SpecChainErrorCode, message: string, readonly details?: string[]) { super(message); this.name = 'SpecChainError' }
}
function refuse(code: SpecChainErrorCode, message: string, details?: string[]): never { throw new SpecChainError(code, message, details) }

function cleanName(value: unknown): string {
  if (typeof value !== 'string') refuse('missing-field', 'The name of a chain must be text')
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) refuse('missing-field', 'A chain needs a name')
  if (text.length > CHAIN_LIMITS.name) refuse('too-long', `The name of a chain is longer than ${CHAIN_LIMITS.name} characters`)
  return text
}
export function cleanEngine(value: unknown): ChainEngine | undefined {
  if (value === undefined || value === null) return undefined
  const engine = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  const short = (text: unknown): string | undefined => typeof text === 'string' && text.trim() && text.trim().length <= CHAIN_LIMITS.text ? text.trim() : undefined
  const provider = short(engine?.provider)
  if (!provider) refuse('missing-field', 'Who builds a chain is sent as { provider, model?, effort? }')
  const model = short(engine?.model), effort = short(engine?.effort)
  return { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

/** Work on it began at some point: it is being built, stopped, delivered or closed. */
const started = (member: ChainMember): boolean => member.state === 'building' || member.state === 'stopped' || member.state === 'delivered' || member.state === 'closed'
/** Nothing is left to do on it before the next one may start. */
export function memberFinished(member: ChainMember): boolean {
  if (member.state === 'closed') return true
  // With the person present there is nobody watching its checks afterwards: delivered is finished.
  return member.state === 'delivered' && (member.mode !== 'alone' || member.railFinished === true)
}
const launched = (chain: Pick<SpecChain, 'state'>): boolean => chain.state !== 'draft'

/**
 * The order of a chain as asked for, checked. `find` gives what is known of a Spec;
 * `taken` says which other chain already holds one.
 */
function order(chain: Pick<SpecChain, 'id' | 'specs' | 'state' | 'conversationId'>, asked: unknown, find: (id: number) => ChainMember | undefined, taken: (id: number) => string | undefined): number[] {
  const isPlan = chain.conversationId !== undefined
  if (!Array.isArray(asked)) refuse('missing-field', 'The Specs of a chain are sent as a list of their numbers, in the order they are built')
  if (asked.length > CHAIN_LIMITS.specs) refuse('too-many', `A chain can have at most ${CHAIN_LIMITS.specs} Specs`)
  const ids: number[] = []
  for (const value of asked) {
    const id = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN
    if (!Number.isInteger(id) || id <= 0) refuse('missing-field', `${String(value)} is not the number of a Spec`)
    if (ids.includes(id)) refuse('missing-field', `Spec #${id} is in the list twice`)
    ids.push(id)
  }
  // Whoever orders them does not see one whose card was deleted: it stays behind the one it follows.
  const ahead = (list: readonly number[], id: number): number[] => list.slice(0, list.indexOf(id))
  for (const id of chain.specs) {
    if (ids.includes(id) || !find(id)?.gone) continue
    const follows = ahead(chain.specs, id).filter(other => ids.includes(other)).pop()
    ids.splice(follows === undefined ? 0 : ids.indexOf(follows) + 1, 0, id)
  }
  for (const id of ids) {
    const member = find(id)
    if (!member || (member.gone && !chain.specs.includes(id))) refuse('unknown-spec', `There is no Spec #${id}`)
    const other = taken(id)
    if (other && other !== chain.id) refuse('in-another-chain', `Spec #${id} is already in another chain: a Spec is in one chain at most`)
    if (chain.specs.includes(id)) continue
    // A Spec joins a chain before any work on it: afterwards its work already has a branch of its own. The one that a plan
    // begins with may be under way when the rest is defined: the others go on from that branch.
    const isGround = isPlan && !chain.specs.length && id === ids[0]
    if (member.state === 'discarded' || (started(member) && !isGround)) refuse('invalid-state', `Spec #${id} cannot join a chain: work on it has already begun, or it was discarded`)
    // A plan under way waits for its Intents in their turn: it can still be given one more.
    if (launched(chain) && member.state !== 'saved' && !(isPlan && member.state === 'intent')) refuse('not-saved', `Spec #${id} is still an Intent: a chain that was launched takes only saved Specs`)
  }
  if (launched(chain)) {
    // What was already built is the ground the rest stands on: it stays, and nothing goes above it that was not there.
    const built = chain.specs.filter(id => { const member = find(id); return member ? started(member) : false })
    if (built.some(id => !ids.includes(id) || ahead(ids, id).some(other => !ahead(chain.specs, id).includes(other)))) refuse('already-started', `Work has begun on ${built.map(id => `#${id}`).join(', ')}: they keep their place at the front of the chain`)
  }
  return ids
}

export interface ChainInput { name?: unknown; specs?: unknown; conversationId?: string; engine?: unknown }

/** A new chain, not launched. It may still hold Intents: it is a plan until every one is saved. */
export function newChain(id: string, input: ChainInput, find: (id: number) => ChainMember | undefined, taken: (id: number) => string | undefined, now: string): SpecChain {
  const engine = cleanEngine(input.engine)
  const chain: SpecChain = { id, name: cleanName(input.name), specs: [], state: 'draft', ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(engine ? { engine } : {}), createdAt: now, updatedAt: now }
  return { ...chain, specs: order(chain, input.specs ?? [], find, taken) }
}

/** Renames it, sets its order (which also adds and removes Specs) or says who builds it. Only what is sent changes. */
export function changeChain(chain: SpecChain, input: ChainInput, find: (id: number) => ChainMember | undefined, taken: (id: number) => string | undefined, now: string): SpecChain {
  if (chain.state === 'done') refuse('invalid-state', 'This chain is finished')
  const next: SpecChain = { ...chain, updatedAt: now }
  if (input.name !== undefined) next.name = cleanName(input.name)
  if (input.specs !== undefined) next.specs = order(chain, input.specs, find, taken)
  if (input.engine !== undefined) { const engine = cleanEngine(input.engine); if (engine) next.engine = engine; else delete next.engine }
  return next
}

/**
 * Where a chain is at: the Spec whose work has begun and is not over, else its first one still to be built. They share
 * a checkout, so one that comes back to its place before that one (it was discarded, or its card deleted) waits for it.
 */
export function atWork(members: readonly ChainMember[]): ChainMember | undefined {
  const left = members.filter(member => member.state !== 'discarded' && !memberFinished(member))
  // One whose pull request was closed is built again in its turn, as if nothing had begun.
  const begun = left.filter(member => started(member) && !member.prClosed && !member.apart)
  return begun.find(member => member.state === 'building') ?? begun[0] ?? left[0]
}

/**
 * Whether the person may start this saved Spec of a chain by itself. The chain keeps the order: its
 * first Spec still to be built may start (a chain not launched then runs: its plan is under way, see
 * `adoptChain`); any other waits for the one before it, or for the one the chain is at; a running chain
 * starts its own Specs.
 * Null: it may start. Otherwise why not, in words for the person's client.
 */
export function personStartRefusal(chain: Pick<SpecChain, 'state' | 'name'>, members: readonly ChainMember[], specId: number): string | null {
  if (chain.state === 'done') return null
  if (chain.state === 'running') return `Spec #${specId} is part of the chain «${chain.name}», which is running: the chain starts it when its turn comes.`
  const first = atWork(members)
  if (first && first.id !== specId) return `Spec #${specId} is part of the chain «${chain.name}» and comes after #${first.id}: launch the chain, and its Specs are built in order.`
  return null
}

/**
 * A chain not launched whose Specs were started in its order (the first by the person) runs: its plan
 * is under way, and its next Specs follow on the same branch; one whose every Spec already finished
 * then ends. Later Specs may still be Intents: the chain waits for them. A Spec started out of order
 * (one still to start before it) is left to the person. Null when there is nothing to adopt.
 */
export function adoptChain(chain: SpecChain, members: readonly ChainMember[], now: string): SpecChain | null {
  if (chain.state !== 'draft') return null
  const live = members.filter(member => member.state !== 'discarded')
  const last = live.map(started).lastIndexOf(true)
  if (last === -1 || live.slice(0, last).some(member => !started(member))) return null
  return { ...chain, state: 'running', launchedAt: chain.launchedAt ?? now, updatedAt: now }
}

/** The person launches it: from here on Specrails starts each Spec when the one before it has finished. */
export function launchChain(chain: SpecChain, members: readonly ChainMember[], now: string): SpecChain {
  if (chain.state === 'running') return chain
  if (chain.state === 'done') refuse('invalid-state', 'This chain is finished')
  const live = members.filter(member => member.state !== 'discarded')
  if (!live.length) refuse('missing-field', 'A chain needs at least one Spec to be launched')
  const unsaved = live.filter(member => member.state === 'intent')
  if (unsaved.length) refuse('not-saved', 'Every Spec of a chain is saved before it is launched.', unsaved.map(member => `#${member.id} ${member.title} is still an Intent.`))
  const { heldReason: _heldReason, heldStart: _heldStart, ...rest } = chain
  return { ...rest, state: 'running', launchedAt: chain.launchedAt ?? now, updatedAt: now }
}

/** No further Spec starts until it is launched again. The one being built goes on: stopping it is done on the Spec. */
export function holdChain(chain: SpecChain, now: string, reason?: string): SpecChain {
  if (chain.state !== 'running') refuse('invalid-state', 'Only a chain that is running can be held')
  return { ...chain, state: 'held', ...(reason ? { heldReason: reason.slice(0, 1000) } : {}), updatedAt: now }
}
/** The turn of one of its Specs came, and it could not be started. */
export function holdForStart(chain: SpecChain, now: string, { spec, reason, code, details }: NonNullable<SpecChain['heldStart']>): SpecChain {
  const why = { spec, reason: reason.slice(0, 1000), ...(code ? { code: code.slice(0, 100) } : {}), ...(details?.length ? { details: details.slice(0, 20).map(each => each.slice(0, 200)) } : {}) }
  return { ...holdChain(chain, now, `Spec #${spec} could not be started: ${reason}`), heldStart: why }
}

/**
 * Its pull request was closed without being merged: the chain is held whatever it was doing (running, or
 * finished), so it neither starts its next Spec nor says it is done. Launching it again builds its stopped
 * Specs again, in order, to a new pull request.
 */
export function holdForClosedPullRequest(chain: SpecChain, now: string): SpecChain {
  if (chain.state === 'draft' || (chain.state === 'held' && chain.heldReason === CHAIN_PR_CLOSED)) return chain
  const { doneAt: _doneAt, heldStart: _heldStart, ...rest } = chain
  return { ...rest, state: 'held', heldReason: CHAIN_PR_CLOSED, updatedAt: now }
}

/** It had finished, and a Spec of it that was not built came back: from the trash, or taken up again. It goes on once the person launches it. */
export function holdAgain(chain: SpecChain, now: string): SpecChain {
  const { doneAt: _doneAt, ...rest } = chain
  return { ...rest, state: 'held', updatedAt: now }
}

/** What launching it did, undone while no work on it has begun: it is being put together again. */
export function reopenChain(chain: SpecChain, members: readonly ChainMember[], now: string): SpecChain {
  if (chain.state === 'draft' || members.some(started)) return chain
  const { launchedAt: _launchedAt, heldReason: _heldReason, heldStart: _heldStart, doneAt: _doneAt, ...rest } = chain
  return { ...rest, state: 'draft', updatedAt: now }
}

/** The person gives it up: it lets go of its Specs, and remembers which ones it had. */
export function cancelChain(chain: SpecChain, now: string): SpecChain {
  const { id, name, conversationId, engine, createdAt, launchedAt } = chain
  return { id, name, specs: [], state: 'done', ...(conversationId ? { conversationId } : {}), ...(engine ? { engine } : {}), createdAt, updatedAt: now, ...(launchedAt ? { launchedAt } : {}), cancelled: { at: now, specs: chain.specs } }
}
/** Nothing is left of it for anybody: every Spec was closed or discarded. One delivered and not merged is still the person's to merge. */
export const chainOver = (members: ReadonlyArray<Pick<ChainMember, 'state'>>): boolean => members.length > 0 && members.every(({ state }) => state === 'closed' || state === 'discarded')

export function finishChain(chain: SpecChain, now: string): SpecChain {
  return chain.state === 'done' ? chain : { ...chain, state: 'done', doneAt: now, updatedAt: now }
}

/**
 * What a launched chain does next. `start`: this Spec is next and nothing stands before
 * it. `wait`: the Spec named is in the way, and why. A Spec that stopped is never skipped.
 */
export type ChainStep =
  | { kind: 'idle' }
  | { kind: 'start'; id: number }
  | { kind: 'wait'; id: number; why: 'building' | 'stopped' | 'checks' | 'intent' }
  | { kind: 'done' }

export function chainStep(chain: Pick<SpecChain, 'state'>, members: readonly ChainMember[]): ChainStep {
  if (chain.state !== 'running') return { kind: 'idle' }
  const member = atWork(members)
  if (!member) return { kind: 'done' }
  // Stopped because its pull request was closed, and the person launched the chain again: it is built again, in its turn.
  if (member.state === 'saved' || (member.state === 'stopped' && member.prClosed)) return { kind: 'start', id: member.id }
  return { kind: 'wait', id: member.id, why: member.state === 'building' ? 'building' : member.state === 'stopped' ? 'stopped' : member.state === 'delivered' ? 'checks' : 'intent' }
}

/** Notes the Intent whose turn it is and that waits for them, once; `null`: it waits for nobody. */
export function noteAsking(chain: SpecChain, spec: number | null, now: string): SpecChain {
  if ((chain.asking?.spec ?? null) === spec) return chain
  const { asking: _asking, ...rest } = chain
  return { ...rest, ...(spec === null ? {} : { asking: { spec, at: now } }), updatedAt: now }
}

/**
 * Where a chain stands, for whoever shows it. `plan`: not launched and something is still
 * an Intent. `ready`: not launched, every Spec saved. `working`: a Spec is being built or
 * about to be. `asks`: it is the turn of an Intent that they have not agreed to. `checks`:
 * the last delivery waits for its checks. `stopped`: a Spec stopped and waits for the person.
 */
type ChainStanding = 'plan' | 'ready' | 'working' | 'asks' | 'checks' | 'stopped' | 'held' | 'done'
export interface ChainProgress {
  standing: ChainStanding
  /** Specs that count: every one but the discarded. */
  total: number
  /** Of those, the finished ones. */
  done: number
  /** The Spec being built, waited for or next to start. */
  current?: number
}

export function chainProgress(chain: Pick<SpecChain, 'state'>, members: readonly ChainMember[]): ChainProgress {
  const live = members.filter(member => member.state !== 'discarded')
  const done = live.filter(memberFinished).length
  const first = atWork(live)
  const base = { total: live.length, done, ...(first ? { current: first.id } : {}) }
  // Finished, unless a Spec went back to work since (its pull request was closed without being merged, or it came back).
  if (chain.state === 'done' && !first) return { ...base, standing: 'done' }
  if (chain.state === 'draft') return { ...base, standing: live.length > 0 && live.every(member => member.state !== 'intent') ? 'ready' : 'plan' }
  // Held or running, a Spec that stopped is what the person has to look at first.
  if (first?.state === 'stopped') return { ...base, standing: 'stopped' }
  // Also one that was held while its last Spec was being built: what it delivered can go in.
  if (!first) return { ...base, standing: 'done' }
  if (chain.state === 'held') return { ...base, standing: 'held' }
  return { ...base, standing: first.state === 'intent' ? 'asks' : first.state === 'delivered' && first.published ? 'checks' : 'working' }
}

/** Where a Spec is in its chain, as its card says it. */
interface ChainPlace {
  id: string
  name: string
  /** From 1, among the Specs that count. */
  position: number
  total: number
  /** Launched, and this Spec waits for that one to finish. */
  waitsFor?: number
}

export function chainPlace(chain: Pick<SpecChain, 'id' | 'name' | 'state'>, members: readonly ChainMember[], specId: number): ChainPlace | undefined {
  const live = members.filter(member => member.state !== 'discarded' || member.id === specId)
  const index = live.findIndex(member => member.id === specId)
  if (index === -1) return undefined
  const self = live[index]
  const ahead = atWork(live)
  const waits = launched(chain) && chain.state !== 'done' && self.state === 'saved' && ahead && ahead.id !== specId
  return { id: chain.id, name: chain.name, position: index + 1, total: live.length, ...(waits ? { waitsFor: ahead.id } : {}) }
}

/** The chain a Spec is in, if any. */
export function chainOfSpec<Chain extends Pick<SpecChain, 'specs'>>(chains: readonly Chain[], specId: number): Chain | undefined {
  return chains.find(chain => chain.specs.includes(specId))
}

/**
 * Whether undoing the delivery of a Spec is allowed inside its chain: only the last one
 * delivered, while nothing was built on top of it.
 */
export function mayTakeBackInChain(members: readonly ChainMember[], specId: number): boolean {
  const index = members.findIndex(member => member.id === specId)
  if (index === -1) return true
  return !members.slice(index + 1).some(member => started(member))
}

const LIST_RANK: Record<ChainProgress['standing'], number> = { stopped: 0, asks: 0, held: 2, working: 1, checks: 1, ready: 3, plan: 3, done: 4 }
/**
 * The order the chains of a project are listed in, for every client: what
 * waits for the person first (a Spec stopped, or Specrails held the chain and
 * says why), then what is at work, then what the person holds, then what has
 * not been launched, and what finished last. The newest change first within each.
 */
export function chainListOrder(a: Pick<ChainProgress, 'standing'> & Pick<SpecChain, 'heldReason' | 'updatedAt'>, b: Pick<ChainProgress, 'standing'> & Pick<SpecChain, 'heldReason' | 'updatedAt'>): number {
  const rank = (chain: typeof a): number => chain.standing === 'held' && chain.heldReason ? 0 : LIST_RANK[chain.standing]
  return rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt)
}
