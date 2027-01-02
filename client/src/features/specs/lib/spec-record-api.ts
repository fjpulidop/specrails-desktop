// The Spec of a card over HTTP: reading it, what the person changes in it, and
// building it. Three answers, as the server gives them: done; refused, with the
// reason (`SpecRefusal`); or a failure of Specrails itself.

import { getApiBase } from '../../../lib/api'
import { ApiResponseError, requestJson } from '../../../lib/api-response'
import type { BringBackPreview, BringBackWay, HistoryView } from './spec-history'
import type { AgreedNext, CommandElsewhere, CommandTarget, ConversationSpec, CriterionKind, KeptYes, MergeAnswer, MergeView, NotStartedWhy, ArchivedRail, RailRow, SpecChain, SpecMode, SpecQuestion, SpecRecord, SpecRuleName, SpecRules, SpecStanding, SpecSummary } from './spec-record'

/** A spending limit that is used up, as the server states it (`daily_budget_exceeded`), to word it in the person's language. */
export interface SpentLimit { scope: 'project' | 'app'; period: 'day' | 'week' | 'month'; limitUsd: number; spentUsd: number; resetsAt: string | null }

export function spentLimitOf(body: Record<string, unknown>): SpentLimit | undefined {
  if (body.error !== 'daily_budget_exceeded' || typeof body.budgetUsd !== 'number' || typeof body.spentUsd !== 'number') return undefined
  const period = body.period === 'week' || body.period === 'month' ? body.period : 'day'
  return { scope: body.scope === 'app' ? 'app' : 'project', period, limitUsd: body.budgetUsd, spentUsd: body.spentUsd, resetsAt: typeof body.resetsAt === 'string' ? body.resetsAt : null }
}

/**
 * What the person has to decide before what they agreed to can start (`to-decide`): commands written elsewhere and not
 * accepted here, no rail free (`place`), a spending limit that is used up, or the repositories it is built in.
 */
export interface AgreeNeeds { commands?: true; place?: { running: number; most: number }; limit?: true; repositories?: true }

function needsOf(raw: unknown): AgreeNeeds | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const given = raw as Record<string, unknown>, place = given.place as { running?: unknown; most?: unknown } | undefined
  const some = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 : Boolean(value)
  return {
    ...(some(given.commands) ? { commands: true } : {}), ...(some(given.limit) ? { limit: true } : {}), ...(some(given.repositories) ? { repositories: true } : {}),
    ...(place && typeof place.running === 'number' && typeof place.most === 'number' ? { place: { running: place.running, most: place.most } } : {}),
  }
}

/** What was not there when Specrails needed it, and passes: an engine or git (`of`), and why. */
export interface Away { of: string; why: string }
function awayOf(raw: unknown): Away | undefined {
  const { of, why } = (raw ?? {}) as { of?: unknown; why?: unknown }
  return typeof of === 'string' && typeof why === 'string' ? { of, why } : undefined
}

/** The server refused a change (409/404), or Specrails itself failed (502). */
export class SpecRefusal extends Error {
  /** `action`: what the person can do about it, when the server says (a spent limit: raise it or wait). `away`: it did not fail either. */
  constructor(readonly code: string, readonly detail: string, readonly details: string[], readonly status: number, readonly action = '', readonly limit?: SpentLimit, readonly needs?: AgreeNeeds, readonly away?: Away) { super(detail || code); this.name = 'SpecRefusal' }
  /** A failure of Specrails itself, never something the person did wrong. */
  get specrailsFailed(): boolean { return this.code === 'specrails_failure' || this.status >= 500 }
}

async function call<T>(projectId: string, path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', body?: unknown): Promise<T> {
  try {
    return await requestJson<T>(`${getApiBase(projectId)}${path}`, method === 'GET' ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  } catch (error) {
    if (error instanceof ApiResponseError && error.fromHttpStatus) {
      const data = (error.body ?? {}) as { error?: unknown; detail?: unknown; details?: unknown; action?: unknown; needs?: unknown; away?: unknown }
      throw new SpecRefusal(typeof data.error === 'string' ? data.error : 'httpError', typeof data.detail === 'string' ? data.detail : '', Array.isArray(data.details) ? data.details.map(String) : [], error.status, typeof data.action === 'string' ? data.action : '', spentLimitOf(data as Record<string, unknown>), needsOf(data.needs), awayOf(data.away))
    }
    throw error
  }
}

export interface SpecView { record: SpecRecord; persisted: boolean; summary: SpecSummary; rules: SpecRules; project: SpecRules; changed: string[] }
export interface IntentPatch {
  title?: string
  problem?: string
  outcome?: string
  /** The whole list as it should stand: an entry with an id keeps that criterion. */
  criteria?: Array<{ id?: string; text: string; kind?: CriterionKind }>
  constraints?: string[]
  outOfScope?: string[]
  openQuestions?: SpecQuestion[]
}
/**
 * One part of an Intent, and only that one. A question and its options are named by their position, from 0; `asked`: the
 * question as it is on the screen, and `chosen` the words of the option. `answers`: the reader's marks that writing it settles.
 */
export type IntentItem =
  | ({ question: number; asked: string } & ({ option: number; chosen?: string } | { answer: string } | { delegated: true } | { open: true }))
  | ({ decision: string } & ({ turn: true } | { instead: string } | { back: true }))
  | { criterion: string; text?: string; kind?: CriterionKind; shown?: string; answers?: string[] }
  | { criterion: string; remove: true }
  | { text: string; answers?: string[] }
  | { small: boolean }
/** `seen`: the version of the Intent the person had in front (`IntentView.version`). `press`: the name of their press, the same however many times it is sent. `decided`: they were shown what had to be decided before it starts. */
export interface AgreeInput { then: AgreedNext; seen: string; press: string; decided?: true }
/** What came of a yes. `kept`: it is read first, and Specrails goes on with it by itself. `notStarted`: it is saved, and its building could not start. */
interface Agreed { kept?: KeptYes; started?: { mode: SpecMode; conversationId?: string }; /** Of a plan built with them: what its later Specs still ask them before their turn. */ asks?: Array<{ spec: number; question: string }>; notStarted?: { mode: SpecMode } & NotStartedWhy }
export interface AgreeAnswer extends Agreed { record: SpecRecord; summary: SpecSummary; queued?: true }
/** What taking a yes back leaves: `keptIn`, the branches or the folders where what had already been written is now. */
export interface TakenBack { keptIn?: string[] }
/** Only a yes that waits: one that has gone on already stays as it is. */
export interface OnlyWaiting { waiting: true }
/** Why the gate did not let it through: `why`, for the app to say it, and `reason`, as its agent reads it. */
export interface NotDelivered { why?: string; reason: string; refs?: string[]; findings?: Array<{ id: string }>; remarks?: Array<{ id: string }> }
type DeliverAnswer =
  | { running: true; elapsedMs: number; lastLine?: string }
  | { delivered: true; pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>; withOpenFindings?: boolean }
  | ({ delivered: false; step: string; forPerson?: boolean } & NotDelivered)
type WorkAnswer<T> = { running: true; elapsedMs: number } | ({ running?: false } & T)

const ticket = (id: number): string => `/tickets/${id}`
const commandsOf = (target: CommandTarget): string => 'chain' in target ? `/spec-chains/${encodeURIComponent(target.chain)}/commands` : `${ticket(target.spec)}/build/commands`

export const specApi = {
  /** The Spec a conversation is defining, has saved or is building; null when it has none. */
  ofConversation: (projectId: string, conversationId: string) => call<ConversationSpec | null>(projectId, `/conversations/${encodeURIComponent(conversationId)}/spec`),
  standing: (projectId: string, id: number) => call<SpecStanding>(projectId, `${ticket(id)}/build/state`),
  /** The first commit of a repository that has none, with no files in it. */
  firstCommit: (projectId: string, repositoryId: string) => call<{ sha: string }>(projectId, `/repositories/${encodeURIComponent(repositoryId)}/git/initial-commit`, 'POST'),
  summaries: async (projectId: string) => (await call<{ records: SpecSummary[] }>(projectId, '/spec-records')).records,
  /** `limitSpent`: a spending limit of the project or the app is used up, so the rails wait (its text). */
  rails: (projectId: string) => call<{ rails: RailRow[]; capacity: number; limitSpent?: string }>(projectId, '/spec-rails'),
  /** What is over on the rails, chains and Specs built alone alike, the newest first. */
  archivedRails: async (projectId: string) => (await call<{ archived: ArchivedRail[] }>(projectId, '/spec-rails/archived')).archived,
  // Chains: several saved Specs in order, launched at once.
  chains: async (projectId: string) => (await call<{ chains: SpecChain[] }>(projectId, '/spec-chains')).chains,
  /** The plan a conversation holds (several Intents in order), or null. */
  planOfConversation: async (projectId: string, conversationId: string) => (await call<{ chain: SpecChain | null }>(projectId, `/conversations/${encodeURIComponent(conversationId)}/plan`)).chain,
  createChain: async (projectId: string, input: { name: string; specs: number[]; conversationId?: string }) => (await call<{ chain: SpecChain }>(projectId, '/spec-chains', 'POST', input)).chain,
  /** Only what is sent changes; `specs` is the whole order. */
  changeChain: async (projectId: string, chainId: string, input: { name?: string; specs?: number[] }) => (await call<{ chain: SpecChain }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}`, 'PUT', input)).chain,
  /** `rules`: set on every Spec of the chain that has not started. `engine`: who builds them (provider, model, effort); absent leaves it as it is. */
  launchChain: async (projectId: string, chainId: string, rules?: Partial<Record<SpecRuleName, unknown>>, engine?: { provider: string; model?: string; effort?: string }) => (await call<{ chain: SpecChain }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/launch`, 'POST', { ...(rules ? { rules } : {}), ...(engine ? { engine } : {}) })).chain,
  /** Every Intent of the plan settled and saved, one after another. It answers at once and goes on in the server. */
  autoCheckChain: async (projectId: string, chainId: string) => (await call<{ chain: SpecChain }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/auto-check`, 'POST')).chain,
  stopAutoCheckChain: async (projectId: string, chainId: string) => (await call<{ chain: SpecChain }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/auto-check/stop`, 'POST')).chain,
  holdChain: async (projectId: string, chainId: string) => (await call<{ chain: SpecChain }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/hold`, 'POST')).chain,
  dissolveChain: (projectId: string, chainId: string) => call<{ dissolved: true }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}`, 'DELETE'),
  /** The person gives the chain up: its Specs not closed are discarded and the chain is gone. */
  discardChain: (projectId: string, chainId: string) => call<{ discarded: number[] }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/discard`, 'POST'),
  projectRules: (projectId: string) => call<{ rules: SpecRules; changed: string[]; defaults: SpecRules }>(projectId, '/spec-rules'),
  setProjectRule: (projectId: string, rule: SpecRuleName, value?: unknown) => call<{ rules: SpecRules; changed: string[]; defaults: SpecRules }>(projectId, `/spec-rules/${rule}`, 'PUT', value === undefined ? {} : { value }),

  // While it is an Intent.
  editIntent: (projectId: string, id: number, patch: IntentPatch) => call<SpecView>(projectId, `${ticket(id)}/record/intent`, 'PUT', patch),
  dismissMark: (projectId: string, id: number, markId: string) => call<SpecView>(projectId, `${ticket(id)}/record/marks/${encodeURIComponent(markId)}/dismiss`, 'POST'),
  /** Has it read now, by the reader that was not there: the first time, or again after a failure. */
  check: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/check`, 'POST'),
  /** Has every reading settled for the person, up to the save. It answers at once and goes on in the server. */
  autoCheck: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/auto-check`, 'POST'),
  stopAutoCheck: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/auto-check/stop`, 'POST'),
  /** One part of the Intent; the rest stays as it is written. */
  changeItem: (projectId: string, id: number, item: IntentItem) => call<SpecView>(projectId, `${ticket(id)}/record/intent/item`, 'PUT', item),
  /** Leaves something of the Intent to the agent that defines it: it settles it in its conversation. */
  askAgent: (projectId: string, id: number, about: { mark: string } | { text: string }) => call<{ asked: true }>(projectId, `${ticket(id)}/record/ask-agent`, 'POST', about),
  /** Has what comes after an Intent defined too: `text`, in the person's words, is said in its mission, and its agent writes the next steps of a plan. */
  defineLater: (projectId: string, id: number, asked: { text: string; language: string }) => call<SpecView>(projectId, `${ticket(id)}/record/define-later`, 'POST', asked),
  /** The person's one gesture: accepts and saves the Intent, and starts building it when they ask for it. */
  agree: (projectId: string, id: number, input: AgreeInput) => call<AgreeAnswer>(projectId, `${ticket(id)}/record/agree`, 'POST', input),
  /** Takes back what agreeing did, while nothing is built: an Intent again. A yes that Specrails holds only stops waiting. */
  undoAgree: (projectId: string, id: number, only?: OnlyWaiting) => call<SpecView & TakenBack>(projectId, `${ticket(id)}/record/undo`, 'POST', only),
  /** The page the agent drew to agree on how it looks. */
  sketch: (projectId: string, id: number) => call<{ html: string; note?: string; hash: string }>(projectId, `${ticket(id)}/record/sketch`),
  /** The same gesture for a whole plan: `live` builds its first Spec with them, and the others follow. */
  agreeChain: (projectId: string, chainId: string, input: AgreeInput) => call<{ chain: SpecChain } & Agreed>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/agree`, 'POST', input),
  /** Takes back what agreeing to the plan did, or only its launch when it was launched apart, while nothing of it is built. */
  undoPlan: (projectId: string, chainId: string, only?: OnlyWaiting) => call<{ chain: SpecChain } & TakenBack>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/undo`, 'POST', only),
  /** The repositories the Spec is built in (ids or names), before its work starts. */
  repositories: (projectId: string, id: number, repositories: string[]) => call<SpecView>(projectId, `${ticket(id)}/record/repositories`, 'PUT', { repositories }),

  // Once it is a Spec.
  amend: (projectId: string, id: number, input: { change: 'added' | 'changed' | 'retired'; criterionId?: string; text?: string; kind?: CriterionKind; reason: string }) => call<SpecView>(projectId, `${ticket(id)}/record/amendments`, 'POST', input),
  answerAmendment: (projectId: string, id: number, amendmentId: string, accept: boolean) => call<SpecView>(projectId, `${ticket(id)}/record/amendments/${encodeURIComponent(amendmentId)}/decide`, 'POST', { accept }),
  setRule: (projectId: string, id: number, rule: SpecRuleName, value?: unknown) => call<SpecView>(projectId, `${ticket(id)}/record/rules/${rule}`, 'PUT', value === undefined ? {} : { value }),
  /** What it waits for is there again: it is tried now, and so is everything that waits for the same. */
  retry: (projectId: string, id: number) => call<{ retrying: string }>(projectId, `${ticket(id)}/build/retry`, 'POST'),
  /** The person stops its build, live or alone. Its work stays where it is. */
  stop: (projectId: string, id: number) => call<{ record: SpecRecord }>(projectId, `${ticket(id)}/build/stop-by-person`, 'POST'),
  discard: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/discard`, 'POST'),
  restore: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/restore`, 'POST'),
  close: (projectId: string, id: number) => call<SpecView>(projectId, `${ticket(id)}/record/close`, 'POST'),

  // What changed in it, and what it said each time.
  history: (projectId: string, id: number, { limit, after }: { limit?: number; after?: string } = {}) => {
    const query = new URLSearchParams({ ...(limit ? { limit: String(limit) } : {}), ...(after ? { after } : {}) }).toString()
    return call<HistoryView>(projectId, `${ticket(id)}/history${query ? `?${query}` : ''}`)
  },
  /** What the Spec said after a change, and what would come out of bringing it back. `asNew`: as a new Intent. */
  version: (projectId: string, id: number, change: string, asNew = false) => call<BringBackPreview>(projectId, `${ticket(id)}/history/${encodeURIComponent(change)}${asNew ? '?asNew=1' : ''}`),
  /** `expect`: the mark of the preview the person saw. */
  bringBack: (projectId: string, id: number, change: string, expect: string, asNew = false) => call<{ way: BringBackWay; id: number }>(projectId, `${ticket(id)}/history/${encodeURIComponent(change)}/bring-back`, 'POST', { expect, ...(asNew ? { asNew } : {}) }),
  forgetVersion: (projectId: string, id: number, change: string) => call<{ forgotten: true }>(projectId, `${ticket(id)}/history/${encodeURIComponent(change)}/forget`, 'POST'),
  clearHistory: (projectId: string, id: number) => call<{ cleared: true }>(projectId, `${ticket(id)}/history`, 'DELETE'),

  // Building and delivering.
  /** What building it here would run that was written elsewhere and nobody accepted on this computer. */
  commands: async (projectId: string, target: CommandTarget) => (await call<{ commands?: CommandElsewhere[] }>(projectId, commandsOf(target))).commands ?? [],
  /** The person accepts the ones they were shown, by their hash. */
  acceptCommands: (projectId: string, target: CommandTarget, commands: string[]) => call<{ commands: CommandElsewhere[] }>(projectId, `${commandsOf(target)}/accept`, 'POST', { commands }),
  start: (projectId: string, id: number, mode: SpecMode, conversationId?: string) => call<{ record: SpecRecord; summary: SpecSummary; created: boolean }>(projectId, `${ticket(id)}/build/start`, 'POST', { mode, ...(conversationId ? { conversationId } : {}) }),
  /** What a decision left empty for the person is filled in, or not yet after all. */
  fillIn: (projectId: string, id: number, decisionId: string, filledIn: boolean) => call<{ record: SpecRecord }>(projectId, `${ticket(id)}/build/decisions/${encodeURIComponent(decisionId)}/filled-in`, 'PUT', { filledIn }),
  /** The person's own word: it goes out. `acceptOpenFindings`: with review findings that still block. */
  deliver: (projectId: string, id: number, options: { acceptOpenFindings?: boolean; waitMs?: number } = {}) => call<DeliverAnswer>(projectId, `${ticket(id)}/build/deliver`, 'POST', { byPerson: true, ...options }),
  verify: (projectId: string, id: number, waitMs?: number) => call<WorkAnswer<{ verification: unknown }>>(projectId, `${ticket(id)}/build/verify`, 'POST', waitMs === undefined ? {} : { waitMs }),
  review: (projectId: string, id: number, waitMs?: number) => call<WorkAnswer<{ round: unknown }>>(projectId, `${ticket(id)}/build/review`, 'POST', waitMs === undefined ? {} : { waitMs }),
  takeBack: (projectId: string, id: number, reason: string) => call<{ record: SpecRecord; summary: SpecSummary }>(projectId, `${ticket(id)}/build/take-back`, 'POST', { reason }),
  /** Whether what the Spec delivered can be merged now (read from GitHub). */
  mergeState: async (projectId: string, id: number) => (await call<{ merge: MergeView }>(projectId, `${ticket(id)}/build/merge`)).merge,
  /** The person merges it: Specrails merges every pull request of the Spec, as its checks passed. */
  merge: (projectId: string, id: number) => call<WorkAnswer<MergeAnswer>>(projectId, `${ticket(id)}/build/merge`, 'POST', {}),
  /** The person asks the Spec's agent to put right what holds the merge back (a conflict, failing checks, a branch behind). */
  resolve: async (projectId: string, id: number) => (await call<{ merge: MergeView }>(projectId, `${ticket(id)}/build/resolve`, 'POST', {})).merge,
  resolveChain: async (projectId: string, chainId: string) => (await call<{ merge: MergeView }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/resolve`, 'POST', {})).merge,
  /** The person has the pull request of the delivery opened, when it could not be. It answers the merge as it stands then. */
  openPullRequest: (projectId: string, id: number) => call<WorkAnswer<{ merge: MergeView }>>(projectId, `${ticket(id)}/build/pull-request`, 'POST', {}),
  openChainPullRequest: (projectId: string, chainId: string) => call<WorkAnswer<{ merge: MergeView }>>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/pull-request`, 'POST', {}),
  chainMergeState: async (projectId: string, chainId: string) => (await call<{ merge: MergeView }>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/merge`)).merge,
  mergeChain: (projectId: string, chainId: string) => call<WorkAnswer<MergeAnswer>>(projectId, `/spec-chains/${encodeURIComponent(chainId)}/merge`, 'POST', {}),
}

/**
 * Work that can take minutes (a delivery, a verification, a review) behind calls that answer
 * soon: asks again while the server says it is still running. `onProgress` gets the elapsed time.
 */
export async function untilDone<T extends object>(ask: () => Promise<T>, onProgress?: (elapsedMs: number) => void, signal?: AbortSignal): Promise<Exclude<T, { running: true }>> {
  for (;;) {
    const answer = await ask()
    if (!('running' in answer) || answer.running !== true) return answer as Exclude<T, { running: true }>
    onProgress?.((answer as { elapsedMs?: number }).elapsedMs ?? 0)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }
}
