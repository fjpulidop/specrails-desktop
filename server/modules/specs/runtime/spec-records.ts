/**
 * The Spec of a board card: reading it, changing it, and keeping the card in step.
 *
 * A card that has no record yet is a spec from before criteria existed. It is read
 * as an Intent to complete (or as closed or discarded when the card already is), and
 * nothing is written until somebody changes it: reading never moves a card.
 */
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { mutateStore, readStore, type Ticket } from './ticket-store'
import { activeCriteria, boardStatus, decidedAt, decisionsInForce, effectiveRules, followCardMove, intentFromLegacy, mechanicalProblems, newIntent, openFindings, openMarks, pendingAmendments, toFillIn, unprovenCriteria, type AutoCheck, type BoardStatus, type BuildableRepository, type KeptYes, type LapsedYes, type RestOfPlan, type SpecMode, type SpecRecord, type SpecRules, type SpecState } from '../domain/spec-record'
import { intentView, type IntentView } from '../domain/intent-card'
import { OwnershipError, refuseElsewhere, type Buildable, type SpecOwnership } from '../domain/spec-ownership'
import { chainOfSpec, type SpecChain } from '../domain/spec-chain'
import type { ChangeAuthor } from '../domain/spec-history'
import { tellHistory } from './spec-history-binding'
import { listSpecChains, listSpecRecords, readProjectSpecRules, readSpecRecord, specRecordDir, writeSpecChain, writeSpecRecord } from './spec-record-store'

/** A model Specrails itself called for a Spec: the fresh reader of its Intent, or the reviewer of its work. */
export interface SpecModelCall {
  kind: 'reader' | 'reviewer'; specId: number; conversationId?: string; provider: string; model: string | null; startedAt: string; durationMs: number
  tokensIn: number | null; tokensOut: number | null; tokensCacheRead?: number | null; tokensCacheCreate?: number | null; costUsd: number | null; costEstimated: boolean
  /** How full its context was when it ended, when its provider says it: what its longest request held, which its price may go by. */ context?: { usedTokens: number | null; windowTokens: number | null } | null
  /** It answered in the form it was asked for. A call that did not is still paid for. */ ok: boolean
}
export interface SpecRecordsEnv { projectHome: string; ticketStorePath: string; now?: () => string; /** The project's repositories a Spec can be built in (Git ones): a Spec of a project with several names the ones it changes. */ repositories?: () => BuildableRepository[]; /** A Spec ended in another state than it was in: whatever follows a Spec outside its own record (the issue it is linked to, a notice) is told here. Never a reason to fail. */ onStateMoved?: (move: SpecStateMove) => void; /** For whoever keeps the accounts: every model Specrails calls for a Spec is told here. Never a reason to fail. */ noteModelCall?: (call: SpecModelCall) => void; /** Who may work on each Spec, in a project the person's computers share. Absent: it is only on this one. */ ownership?: SpecOwnership }
/** A Spec that moved: where it was, where it is now, and when. */
export interface SpecStateMove { id: number; from: SpecState; to: SpecState; record: SpecRecord; at: string }
export class SpecNotFoundError extends Error { constructor(id: number) { super(`Spec ${id} not found`); this.name = 'SpecNotFoundError' } }

/** Whether this computer acts on it by itself. Always, in a project that is only here. */
export function buildsHere(env: Pick<SpecRecordsEnv, 'ownership'>, item: Buildable): boolean { return env.ownership?.builds(item) ?? true }
/** Writes a chain, and has the person's other computers told. Refused, whoever asks, while another one builds it. */
export function saveChain(env: SpecRecordsEnv, chain: SpecChain): SpecChain {
  refuseElsewhere(env.ownership, { chain: chain.id })
  const saved = writeSpecChain(env.projectHome, chain)
  env.ownership?.publish()
  return saved
}

/**
 * What has this number now is remembered; the function it answers refuses once something else has it. Two computers
 * may have given one number to two things, and the one that came second gets another: whoever waits for anything
 * between reading a Spec, or a chain, and changing it asks before it writes.
 */
export function refuseRenumbered(env: SpecRecordsEnv, item: Buildable): () => void {
  const asked = String('spec' in item ? item.spec : item.chain)
  const all = (): Array<{ id: string; createdAt: string }> => 'chain' in item ? listSpecChains(env.projectHome)
    : Object.values(readStore(env.ticketStorePath).tickets).map(ticket => ({ id: String(ticket.id), createdAt: ticket.created_at }))
  const createdAt = (): string | undefined => all().find(({ id }) => id === asked)?.createdAt
  const before = createdAt()
  return () => {
    if (createdAt() === before) return
    const now = all().find(other => other.createdAt === before)?.id
    throw new OwnershipError('renumbered', `Another computer had already used that number${now ? `: this one is now ${'spec' in item ? '#' : ''}${now}` : ''}. Try again.`, [now])
  }
}

const LEGACY_FILE = 'legacy-description.md'
const now = (env: SpecRecordsEnv): string => env.now?.() ?? new Date().toISOString()

function ticketOf(env: SpecRecordsEnv, id: number): Ticket {
  const ticket = readStore(env.ticketStorePath).tickets[String(id)]
  if (!ticket) throw new SpecNotFoundError(id)
  return ticket
}
function legacyRecord(ticket: Ticket, at: string): SpecRecord {
  const record = intentFromLegacy(ticket.id, at, { title: ticket.title, description: ticket.description, ...(ticket.intent ? { intent: ticket.intent } : {}), ...(ticket.nonGoals ? { nonGoals: ticket.nonGoals } : {}), ...(ticket.repositoryIds ? { repositoryIds: ticket.repositoryIds } : {}) })
  return ticket.status === 'done' ? { ...record, state: 'closed' } : ticket.status === 'cancelled' ? { ...record, state: 'discarded' } : record
}

/**
 * Whether the card of a Spec is on the board, for whoever goes through the records. The record of a card in the
 * trash stays, for when it comes back: meanwhile it is shown to nobody and nobody works on it. The board is read
 * once, when the first Spec is asked about; one that cannot be read hides nothing.
 */
export function onBoard(env: Pick<SpecRecordsEnv, 'ticketStorePath'>): (spec: { id: number }) => boolean {
  let cards: Record<string, Ticket> | null | undefined
  return ({ id }) => {
    if (cards === undefined) try { cards = readStore(env.ticketStorePath).tickets } catch { cards = null }
    return !cards || !!cards[String(id)]
  }
}

/** The Spec of a card. `persisted: false` means it is still only the card, read as an Intent. */
export function loadSpec(env: SpecRecordsEnv, id: number): { record: SpecRecord; persisted: boolean } {
  const stored = readSpecRecord(env.projectHome, id)
  if (stored) return { record: stored, persisted: true }
  return { record: legacyRecord(ticketOf(env, id), now(env)), persisted: false }
}

/** The Intents a conversation is defining, not saved yet, the last one to change first. One whose card they deleted holds nobody, here and below. */
const intentsOf = (env: SpecRecordsEnv, conversationId: string): SpecRecord[] => listSpecRecords(env.projectHome).filter(record => record.conversationId === conversationId && record.state === 'intent').filter(onBoard(env)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
/** The one it is about when none is named. */
export const intentOfConversation = (env: SpecRecordsEnv, conversationId: string): SpecRecord | undefined => intentsOf(env, conversationId)[0]
/** Of them, those that are not seen in a plan of its own. */
function intentsApart(env: SpecRecordsEnv, conversationId: string): SpecRecord[] {
  const chains = listSpecChains(env.projectHome)
  return intentsOf(env, conversationId).filter(({ id }) => chainOfSpec(chains, id)?.conversationId !== conversationId)
}
/** The other Intents it is defining, beside the Spec it is about. */
export const intentsBeside = (env: SpecRecordsEnv, conversationId: string, { id }: SpecRecord): SpecRecord[] => intentsApart(env, conversationId).filter(record => record.id !== id)

const latest = (records: SpecRecord[], by: 'updatedAt' | 'createdAt' = 'updatedAt'): SpecRecord | undefined => [...records].sort((a, b) => b[by].localeCompare(a[by]))[0]
/** The Spec a conversation is building, else the last one it built: with two of them, its turns are about the one at work. */
export function buildOfConversation(env: SpecRecordsEnv, conversationId: string): SpecRecord | undefined {
  const own = listSpecRecords(env.projectHome).filter(record => record.conversationId === conversationId && ['building', 'stopped', 'delivered'].includes(record.state)).filter(onBoard(env))
  return latest(own.filter(record => record.state === 'building')) ?? latest(own)
}

/** When the person last decided something about a Spec that was defined or built in a conversation, also one that is over: what its agent had asked before is answered. */
export function decidedIn(env: SpecRecordsEnv, conversationId: string): string | undefined {
  const tickets = readStore(env.ticketStorePath).tickets
  return listSpecRecords(env.projectHome).filter(({ id, conversationId: own, cameFrom }) => own === conversationId || cameFrom?.includes(conversationId) || tickets[String(id)]?.origin_conversation_id === conversationId)
    .map(decidedAt).filter(at => at !== undefined).sort().pop()
}

/** What was defined in a conversation and goes on in another one, whose agent took it up: the last one to change first. */
export function leftFrom(env: SpecRecordsEnv, conversationId: string): SpecRecord[] {
  return listSpecRecords(env.projectHome).filter(record => record.cameFrom?.includes(conversationId) && record.state !== 'closed' && record.state !== 'discarded').filter(onBoard(env)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** The plan that went from a conversation to another one with this Spec in it, until it is finished: other steps of it were here too. One that the Spec became a step of there is no plan of this conversation. */
export function planGoneWith(env: SpecRecordsEnv, conversationId: string, { id }: SpecRecord): (SpecChain & { conversationId: string }) | undefined {
  const plan = chainOfSpec(listSpecChains(env.projectHome), id), there = plan?.conversationId
  if (!plan || !there || there === conversationId || plan.state === 'done') return undefined
  const left = new Set(leftFrom(env, conversationId).map(record => record.id))
  return plan.specs.filter(step => left.has(step)).length > 1 ? { ...plan, conversationId: there } : undefined
}
/** The one of them a conversation is about: of a plan always its first step, whichever of them changes there. */
function goneFrom(env: SpecRecordsEnv, conversationId: string): SpecRecord | undefined {
  const left = leftFrom(env, conversationId), plan = left[0] && planGoneWith(env, conversationId, left[0])
  return plan?.specs.map(id => left.find(record => record.id === id)).find(Boolean) ?? left[0]
}

/**
 * The Spec a conversation is about, for whoever shows it: the one it builds now, else the Intent it is defining, else
 * the newest of the others: saved, stopped or delivered here, or agreed to here and built in a conversation of its own.
 * With none of them, the one that goes on in another conversation, for this one to say where. Closed and discarded ones
 * are over, and the steps of a plan are shown with their plan: an Intent apart from it comes before them.
 */
export function specOfConversation(env: SpecRecordsEnv, conversationId: string): SpecRecord | undefined {
  const build = buildOfConversation(env, conversationId)
  if (build?.state === 'building') return build
  const intent = intentsApart(env, conversationId)[0] ?? intentOfConversation(env, conversationId)
  if (intent) return intent
  const tickets = readStore(env.ticketStorePath).tickets, chains = listSpecChains(env.projectHome)
  const cameFromHere = ({ id }: SpecRecord): boolean => tickets[String(id)]?.origin_conversation_id === conversationId && !chainOfSpec(chains, id)
  return latest(listSpecRecords(env.projectHome).filter(record => tickets[String(record.id)] && ['saved', 'building', 'stopped', 'delivered'].includes(record.state) && (record.conversationId === conversationId || cameFromHere(record))), 'createdAt') ?? goneFrom(env, conversationId)
}

/**
 * A new card on the board for an Intent that a conversation starts to define, with its
 * record. The card is a draft until the person saves the Spec.
 */
export function createIntentCard(by: ChangeAuthor, env: SpecRecordsEnv, seed: { title?: string; conversationId?: string; repositoryIds?: string[] }): { record: SpecRecord; ticket: Ticket; revision: number } {
  const at = now(env)
  let created: Ticket | undefined
  const store = mutateStore(null, env.ticketStorePath, current => {
    const id = current.next_id++
    created = { ...(seed.repositoryIds?.length ? { repositoryIds: [...seed.repositoryIds] } : {}), id, title: seed.title?.trim().slice(0, 200) || 'New Intent', description: '', status: 'draft', priority: null, labels: [], assignee: null, prerequisites: [], metadata: {}, comments: [],
      origin_conversation_id: seed.conversationId ?? null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: at, updated_at: at, created_by: 'hub', source: 'hub' }
    current.tickets[String(id)] = created
  })
  const ticket = created!
  const record = writeSpecRecord(env.projectHome, newIntent(ticket.id, at, { ...(seed.title?.trim() ? { title: seed.title.trim().slice(0, 200) } : {}), ...(seed.conversationId ? { conversationId: seed.conversationId } : {}) }))
  tellHistory(env.ticketStorePath, history => history.spec(by, null, { ticket, record }))
  return { record, ticket, revision: store.revision }
}

/** What the card shows of its Spec: the problem, the outcome and the criteria. */
function specCardBody(record: SpecRecord): string {
  const criteria = activeCriteria(record)
  return [record.problem ? `**Problem.** ${record.problem}` : '', record.outcome ? `**Outcome.** ${record.outcome}` : '',
    criteria.length ? '**Criteria**\n' + criteria.map(criterion => `- ${criterion.id}: ${criterion.text}${criterion.kind === 'judgement' ? ' _(for the person to judge)_' : ''}`).join('\n') : '',
    record.constraints.length ? '**Constraints**\n' + record.constraints.map(item => `- ${item}`).join('\n') : '', record.outOfScope.length ? '**Out of scope**\n' + record.outOfScope.map(item => `- ${item}`).join('\n') : ''].filter(Boolean).join('\n\n')
}

export interface SpecChange { record: SpecRecord; ticket: Ticket; revision: number; cardChanged: boolean }
type Watcher = (change: SpecChange) => void
const watchers = new Map<string, Set<Watcher>>()
const watched = (env: SpecRecordsEnv, id: number): string => `${env.ticketStorePath}\n${id}`
/** Tells `changed` of every change of this Spec here, whoever makes it, once it is written; until what it answers is called. */
export function watchSpec(env: SpecRecordsEnv, id: number, changed: Watcher): () => void {
  const key = watched(env, id), all = watchers.get(key) ?? new Set<Watcher>()
  all.add(changed)
  watchers.set(key, all)
  return () => { all.delete(changed); if (!all.size && watchers.get(key) === all) watchers.delete(key) }
}
/**
 * Applies `change` to a card's Spec and writes it. The first change of a card from
 * before criteria keeps its original text beside the record. The card follows: its
 * title, its status when the Spec's state moved, and its text. Refused, whoever asks,
 * while another computer builds the Spec, and while its card is not on the board. `by`: who changes
 * it, for its history. `onCard`: what changes in the card itself, as part of the same change.
 */
export function changeSpec<T>(by: ChangeAuthor, env: SpecRecordsEnv, id: number, change: (record: SpecRecord, at: string) => SpecRecord | { record: SpecRecord; value: T }, onCard?: (ticket: Ticket) => void): SpecChange & { value?: T } {
  refuseElsewhere(env.ownership, { spec: id })
  ticketOf(env, id)
  const at = now(env)
  const { record: before, persisted } = loadSpec(env, id)
  const outcome = change(before, at)
  const after = 'record' in outcome && 'value' in outcome ? outcome.record : outcome as SpecRecord
  const value = 'record' in outcome && 'value' in outcome ? outcome.value : undefined
  if (!persisted) {
    const original = ticketOf(env, id).description
    if (original?.trim()) {
      fs.mkdirSync(specRecordDir(env.projectHome, id), { recursive: true, mode: 0o700 })
      const file = path.join(specRecordDir(env.projectHome, id), LEGACY_FILE)
      if (!fs.existsSync(file)) fs.writeFileSync(file, original, { mode: 0o600 })
    }
  }
  writeSpecRecord(env.projectHome, after)
  let cardChanged = false, cardBefore: Ticket | undefined
  const store = mutateStore(null, env.ticketStorePath, current => {
    const ticket = current.tickets[String(id)]
    if (!ticket) return
    cardBefore = structuredClone(ticket)
    if (onCard) { onCard(ticket); cardChanged = true }
    const title = after.title || ticket.title, body = specCardBody(after), status = boardStatus(after.state)
    const statusMoved = !persisted || before.state !== after.state
    if (ticket.title !== title) { ticket.title = title; cardChanged = true }
    if (body && ticket.description !== body) { ticket.description = body; cardChanged = true }
    if (statusMoved && ticket.status !== status) { ticket.status = status; cardChanged = true }
    if (after.repositoryIds?.length && JSON.stringify(ticket.repositoryIds ?? []) !== JSON.stringify(after.repositoryIds)) { ticket.repositoryIds = [...after.repositoryIds]; cardChanged = true }
    if (cardChanged) ticket.updated_at = at
  })
  const ticket = store.tickets[String(id)]
  if (!ticket) throw new SpecNotFoundError(id)
  tellHistory(env.ticketStorePath, history => history.spec(by, { ticket: cardBefore!, record: before, isWritten: persisted }, { ticket, record: after }))
  if (before.state !== after.state) {
    try { env.onStateMoved?.({ id, from: before.state, to: after.state, record: after, at }) } catch (error) { console.error(`[specs] a follower of Spec ${id} failed:`, error) }
  }
  const changed = { record: after, ticket, revision: store.revision, cardChanged }
  for (const tell of watchers.get(watched(env, id)) ?? []) setImmediate(tell, changed)
  return { ...changed, ...(value !== undefined ? { value } : {}) }
}

/**
 * A card is about to be moved on the board by hand. A card without a record is only a card: nothing
 * follows (`false`). With one, the move either means something for its Spec (`true`: call `followCard`
 * once the card's own change is accepted) or is refused with a `SpecRecordError`.
 */
export function cardMoveFollows(env: SpecRecordsEnv, id: number, status: BoardStatus): boolean {
  const stored = readSpecRecord(env.projectHome, id)
  return !!stored && followCardMove(stored, status, now(env)) !== stored
}
/** The Spec follows a move of its card: discarded, closed or restored. The card ends where the Spec says. */
export function followCard(by: ChangeAuthor, env: SpecRecordsEnv, id: number, status: BoardStatus): SpecChange {
  return changeSpec(by, env, id, (record, at) => followCardMove(record, status, at))
}

function autoCheckSummary(record: SpecRecord): Pick<SpecSummary, 'autoCheck'> {
  const run = record.autoCheck
  if (!run || (run.state !== 'running' && run.endedAt !== record.updatedAt)) return {}
  return { autoCheck: { state: run.state, pass: run.pass, maxPasses: run.maxPasses, ...(run.reason ? { reason: run.reason } : {}) } }
}
/** How the content of a Spec is told apart from another: what its reader saw, and the version of its card. */
export const specHash = (text: string): string => createHash('sha256').update(text).digest('hex')

export interface SpecSummary {
  id: number
  state: SpecRecord['state']
  mode?: SpecRecord['mode']
  /** The conversation that defines or builds it. */
  conversationId?: string
  title: string
  criteria: { total: number; accepted: number; proven: number; judgement: number }
  /** The ones that hold: one that another took the place of does not count. */
  decisions: number
  /** What was left empty for the person to give before it is published, and is still to be filled in. Absent: nothing. */
  toFillIn?: number
  amendments: { applied: number; pending: number }
  marks: number
  findings: { open: number; blocking: number }
  stop?: SpecRecord['stop']
  /** Saved, and its building is being started this way. */
  starting?: SpecMode
  /** Saved to be built, and its building could not start. */
  notStarted?: { reason: string; code?: string }
  delivery?: { prUrl?: string; withOpenFindings?: boolean }
  /** What its delivery waits for from the person, when nothing else is missing. Only where one Spec is told of (harness/runtime/delivery-waiting.ts). */
  waits?: 'word' | 'findings'
  /** When the person last decided what its agent may have asked them: what it had asked before is answered. */
  decidedAt?: string
  /** What code alone says is missing before an Intent can be saved. */
  missing?: string[]
  /** An Intent: how its card stands, and which one the person has in front. */
  intent?: IntentView
  /** An Intent they said yes to before it was read. */
  kept?: KeptYes
  /** What became of a yes that waited and holds no more, until they give it again or change something of it. */
  lapsed?: LapsedYes
  /** What comes after an Intent, defined too. Absent: nothing comes after it, or nobody can be asked for it here. */
  rest?: RestOfPlan
  /** An Intent whose readings are being settled without the person, or how that ended while nothing changed since. */
  autoCheck?: { state: AutoCheck['state']; pass: number; maxPasses: number; reason?: AutoCheck['reason'] }
}
/** `notAccepted`: the criteria whose proof does not run on this computer, when that is known. `repositories`: the project's, that an Intent may have to name. */
export function summarizeSpec(record: SpecRecord, notAccepted?: readonly string[], repositories?: readonly BuildableRepository[]): SpecSummary {
  const criteria = activeCriteria(record), empty = toFillIn(record).length, decided = decidedAt(record)
  return { id: record.id, state: record.state, ...(record.mode ? { mode: record.mode } : {}), ...(record.conversationId ? { conversationId: record.conversationId } : {}), title: record.title,
    criteria: { total: criteria.length, accepted: criteria.filter(criterion => criterion.accepted).length, proven: criteria.length - unprovenCriteria(record, notAccepted).length, judgement: criteria.filter(criterion => criterion.kind === 'judgement').length },
    decisions: decisionsInForce(record).length, ...(empty ? { toFillIn: empty } : {}), amendments: { applied: record.amendments.filter(item => item.state === 'applied').length, pending: pendingAmendments(record).length },
    marks: openMarks(record).length, findings: { open: openFindings(record).length, blocking: openFindings(record, true).length },
    ...(record.stop ? { stop: record.stop } : {}), ...(record.state === 'saved' && record.notStarted ? { notStarted: { reason: record.notStarted.reason, ...(record.notStarted.code ? { code: record.notStarted.code } : {}) } } : {}), ...(record.delivery ? { delivery: { ...(record.delivery.prUrl ? { prUrl: record.delivery.prUrl } : {}), ...(record.delivery.withOpenFindings ? { withOpenFindings: true } : {}) } } : {}), ...(decided ? { decidedAt: decided } : {}),
    ...(record.state === 'intent' ? { missing: mechanicalProblems(record, repositories), intent: intentView(record, specHash, repositories), ...autoCheckSummary(record) } : {}) }
}

/** The rules in force for a Spec, and which of them the person changed for it. */
export function specRules(env: SpecRecordsEnv, record: SpecRecord): { rules: SpecRules; project: SpecRules; changed: string[] } {
  const project = readProjectSpecRules(env.projectHome)
  return { rules: effectiveRules(project, record.rules), project, changed: Object.keys(record.rules) }
}
