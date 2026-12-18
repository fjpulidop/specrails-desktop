// ─── Intent HTTP client ─────────────────────────────────────────────────────────
// Project-scoped routes of the server Intent module (server/modules/flow). A
// mission is pinned to ONE project, which may differ from the app's active
// project, so every call names its project explicitly: the base is the same
// `${API_ORIGIN}/api/projects/<id>` that getApiBase() builds for the active one.

import { API_ORIGIN } from '../../../lib/origin'
import type { SpecIntent } from '../../specs/lib/spec-intent'
import type { CostBreakdown, CostMetrics } from '../../missions/lib/mission-cost'
import type { MissionUsage } from '../../missions/lib/mission-usage'

/** `closed`: a needs-review Intent the person ended keeping its branch (terminal). */
export type IntentState = 'active' | 'paused' | 'handed_off' | 'delivered' | 'discarded' | 'closed' | 'needs-review'
export type IntentStep = 'start:ticket' | 'start:worktree' | 'start:session' | 'handoff:freeze' | 'handoff:launch'

export interface IntentSession {
  id: string
  conversationId: string
  ticketId: number | null
  state: IntentState
  branch: string | null
  worktreePath: string | null
  baseSha: string | null
  headSha: string | null
  coreSessionId?: string | null
  railIndex: number | null
  deliveryId: string | null
  step: IntentStep | null
  /** Back to Intent: the review the agent receives on its next turn (absent once delivered). */
  returnBriefing?: string | null
  /** The non-primary repository the Intent runs in (absent ⇒ the primary). */
  repositoryId?: string | null
  /** The other repositories of a multi-repository Intent: one worktree each, on the same branch. */
  companions?: Array<{ repositoryId: string; branch: string; worktreePath: string; baseSha: string | null; headSha: string | null }>
  /** Which repositories' pull requests must merge before others. */
  launchOrder?: Array<{ repositoryId: string; dependsOn: string[] }>
  /** `existing`: started from the person's own spec (absent ⇒ its placeholder spec). */
  specOrigin?: 'placeholder' | 'existing'
  createdAt?: string
  updatedAt?: string
}

/** A conversation in Intent mode (GET /flow/open). */
export interface IntentOpenEntry {
  id: string
  conversationId: string
  state: IntentState
  branch: string | null
}

export type IntentCapability = 'sessions' | 'flowSessions' | 'deriveChange'

/** A project repository as the Intent entry card shows it. */
export interface IntentRepositoryOption {
  id: string
  name: string
  path: string
  isPrimary: boolean
  kind: 'git' | 'folder'
  available?: boolean
}

function isRepositoryOption(value: unknown): value is IntentRepositoryOption {
  const o = value as Record<string, unknown> | null
  return !!o && typeof o.id === 'string' && typeof o.name === 'string' && typeof o.path === 'string' && typeof o.isPrimary === 'boolean' && (o.kind === 'git' || o.kind === 'folder')
}

/**
 * The Git repositories an Intent session can run in, and whether the person must see the
 * choice: only a project with several Git repositories, or a folder primary
 * (a workspace), shows it. A single-repository project never does.
 */
export function flowRepositoryChoice(repositories: readonly IntentRepositoryOption[]): { show: boolean; candidates: IntentRepositoryOption[]; fallback: string | null } {
  const candidates = repositories.filter((repository) => repository.kind === 'git' && repository.available !== false)
  const primary = repositories.find((repository) => repository.isPrimary) ?? null
  const show = repositories.length > 1 && (candidates.length > 1 || primary?.kind !== 'git')
  const fallback = primary && primary.kind === 'git' && primary.available !== false ? primary.id : candidates.length === 1 ? candidates[0]!.id : null
  return { show, candidates, fallback }
}

export interface IntentAvailability {
  available: boolean
  reason: string
  missing: IntentCapability[]
}

export interface IntentDiffFile {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  additions: number | null
  deletions: number | null
}

export interface IntentDiff {
  branch: string | null
  baseSha: string | null
  headSha: string | null
  files: IntentDiffFile[]
  totals: { files: number; additions: number; deletions: number }
}

export interface IntentCost {
  flowId: string
  costUsd: number
  turns: number
  unpricedTurns: number
  /** Who spent it (own turns vs sub-agents, estimated split) and the efficiency metrics. */
  breakdown?: CostBreakdown
  metrics?: CostMetrics
  /** Consumption by agent: the Intent's agent, its sub-agents, what was not itemized. */
  usage?: MissionUsage
}

export interface IntentHandOffResult {
  flow: IntentSession
  loopRunIds: string[]
  deliveryId: string | null
}

/** A refused Intent request: `code` is the server's `error` (e.g. `feature_unavailable`). */
export class IntentApiError extends Error {
  constructor(readonly code: string, readonly status: number, readonly detail?: string, readonly missing?: IntentCapability[], readonly action?: string) {
    super(detail || code)
    this.name = 'IntentApiError'
  }
}

/** What a spec sync left (server: `SpecHealth`, loop-spec-sync-recipe). */
export interface IntentSpecHealth {
  change: string | null
  adopted: boolean
  files: { changed: number; explained: number; unexplained: string[] }
  decisions: { total: number; accounted: number; missing: Array<{ id: string; text: string }> }
  requirements: { added: number; modified: number; touched: number | null; tagged: number | null; untested: Array<{ id: string; name: string }>; unknownTags: number | null }
}

/** Where the living spec of an Intent stands (server: `SpecSyncStatus`). */
export interface IntentSpecStatus {
  enabled: boolean
  state: 'never' | 'syncing' | 'current' | 'failed'
  step: { ref: string; state: string; at: string } | null
  syncedAt: string | null
  health: IntentSpecHealth | null
  /** A pre-hand-off (the hand-off checks, run on the work as it is) is running. */
  checking: boolean
  /** What the last finished pre-hand-off said; `current`: the files are still the ones it checked (null: not known). */
  checks: IntentPreHandOffChecks | null
  /** What the review of the last pre-hand-off found (null: it had none). */
  review?: { approved: boolean; score: number | null; summary: string | null; issues: string[]; unrequested: string[]; judged?: number; notDemonstrated?: string[]; step: string; at: string | null } | null
  history: IntentSpecEntry[]
  /** The Intent's repositories, its own first; more than one groups what the pill lists. */
  repositories?: Array<{ id: string; name: string }>
}

export interface IntentPreHandOffChecks {
  verdict: 'passed' | 'failed' | 'blocked'
  summary: string | null
  commands: Array<{ command: string; ok: boolean; seconds: number | null; failures: string[]; repositoryId?: string | null }>
  /** Repositories no check covers (ids). */
  uncovered?: string[]
  /** What the pre-hand-off installed on this machine to let a check run. */
  installed?: string[]
  step: string
  at: string | null
  current: boolean | null
}

export interface IntentSpecEntry {
  ref: string
  kind: 'sync' | 'pre-hand-off'
  state: string
  at: string
  seconds: number | null
  costUsd: number | null
  checks: 'passed' | 'failed' | 'blocked' | null
  /** Specrails started it by itself (a checkpoint). */
  automatic?: boolean
}

/** What the pre-hand-off says in one line, as a message key (`flow.spec.*`); null when none ran and none runs. */
export function checksStatusLine(status: IntentSpecStatus | null): { key: string; values?: Record<string, number> } | null {
  if (!status) return null
  if (status.checking) return { key: 'checksRunning' }
  const checks = status.checks
  if (!checks) return null
  if (checks.verdict === 'blocked') return { key: 'checksBlocked' }
  const failing = checks.commands.filter((command) => !command.ok).length
  if (checks.verdict === 'failed') return { key: 'checksFailed', values: { count: Math.max(1, failing), total: checks.commands.length } }
  return { key: checks.current === false ? 'checksPassedStale' : 'checksPassed', values: { count: checks.commands.length } }
}

/** One repository's share of what the pill lists (a multi-repository Intent). */
export interface IntentSpecRepositoryGroup {
  id: string
  name: string
  commands: IntentPreHandOffChecks['commands']
  /** No check covers this repository: the checks could not run because of it. */
  uncovered: boolean
  /** Changed files of this repository the spec does not explain. */
  unexplained: string[]
}

/**
 * What the checks and the spec say, by repository. Null for an Intent in one repository (nothing to
 * tell apart). A command or a file whose repository is not one of the Intent's goes to a last group.
 */
export function specByRepository(status: IntentSpecStatus | null): IntentSpecRepositoryGroup[] | null {
  const repositories = status?.repositories ?? []
  if (!status || repositories.length < 2) return null
  const groups: IntentSpecRepositoryGroup[] = repositories.map((repository) => ({ ...repository, commands: [], uncovered: status.checks?.uncovered?.includes(repository.id) === true, unexplained: [] }))
  const other: IntentSpecRepositoryGroup = { id: '', name: '', commands: [], uncovered: false, unexplained: [] }
  const groupOf = (id: string | null | undefined) => groups.find((group) => group.id === id) ?? other
  for (const command of status.checks?.commands ?? []) groupOf(command.repositoryId).commands.push(command)
  // Core labels a file of a multi-repository change `<repository id>:<path>`.
  for (const file of status.health?.files.unexplained ?? []) {
    const cut = file.indexOf(':')
    const group = cut > 0 ? groups.find((candidate) => candidate.id === file.slice(0, cut)) : undefined
    if (group) group.unexplained.push(file.slice(cut + 1))
    else other.unexplained.push(file)
  }
  return other.commands.length || other.unexplained.length ? [...groups, other] : groups
}

/**
 * Somebody (the agent calling its work finished, or the person) is running a pre-hand-off right now: the
 * agent is about to read what it finds and fix it, so handing off this instant hands off work its own
 * author has not finished checking. A checkpoint Specrails started by itself is only watching: it never counts.
 */
export function requestedCheckRunning(status: IntentSpecStatus | null): boolean {
  if (!status?.checking) return false
  const running = status.history[0]
  return !!running && running.kind === 'pre-hand-off' && running.automatic !== true
}

/** How many things the pill counts as open: failing commands plus what the spec still misses. */
export function specOpenCount(status: IntentSpecStatus | null): number {
  if (!status) return 0
  const failing = status.checks && status.checks.verdict !== 'passed' ? Math.max(1, status.checks.commands.filter((command) => !command.ok).length) : 0
  return failing + specStatusLines(status).misses.reduce((sum, miss) => sum + miss.count, 0) + (status.review?.issues.length ?? 0)
}

/**
 * What the hand-off card says about the living spec, as message keys (`flow.spec.*`). Nothing at all
 * for an Intent whose spec Specrails does not keep and that never synced: the card is then as it was.
 */
export function specStatusLines(status: IntentSpecStatus | null): { headline: { key: string; values?: Record<string, number> } | null; misses: Array<{ key: string; count: number }>; canSync: boolean } {
  if (!status || (!status.enabled && status.state === 'never')) return { headline: null, misses: [], canSync: false }
  if (status.state === 'syncing') return { headline: { key: 'syncing' }, misses: [], canSync: false }
  if (status.checking) return { headline: status.health ? null : { key: 'never' }, misses: [], canSync: false }
  if (status.state === 'never') return { headline: { key: 'never' }, misses: [], canSync: true }
  const health = status.health
  if (!health) return { headline: { key: status.state === 'failed' ? 'failed' : 'currentUnknown' }, misses: [], canSync: true }
  const touched = health.requirements.touched ?? health.requirements.added + health.requirements.modified
  const tagged = health.requirements.tagged
  const misses = [
    { key: 'missUntested', count: health.requirements.untested.length },
    { key: 'missTags', count: health.requirements.unknownTags ?? 0 },
    { key: 'missDecisions', count: health.decisions.missing.length },
    { key: 'missFiles', count: health.files.unexplained.length },
  ].filter((miss) => miss.count > 0)
  return {
    headline: status.state === 'failed'
      ? { key: 'failed' }
      : tagged === null ? { key: 'currentRequirements', values: { count: touched } } : { key: 'currentTested', values: { tagged, count: touched } },
    misses,
    canSync: true,
  }
}

export function flowBase(projectId: string): string {
  return `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/flow`
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  let body: Record<string, unknown> | null = null
  try { body = await res.json() as Record<string, unknown> } catch { body = null }
  if (!res.ok) {
    throw new IntentApiError(
      typeof body?.error === 'string' ? body.error : `http_${res.status}`,
      res.status,
      typeof body?.detail === 'string' ? body.detail : undefined,
      Array.isArray(body?.missing) ? body.missing as IntentCapability[] : undefined,
      typeof body?.action === 'string' ? body.action : undefined,
    )
  }
  return body as T
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body ?? {}),
})

export const flowApi = {
  async availability(projectId: string): Promise<IntentAvailability> {
    try {
      return await call<IntentAvailability>(`${flowBase(projectId)}/availability`)
    } catch (error) {
      // The routes answer 409 feature_unavailable when the project has no Intent service.
      if (error instanceof IntentApiError && error.code === 'feature_unavailable') {
        return { available: false, reason: error.detail ?? error.code, missing: error.missing ?? [] }
      }
      throw error
    }
  },
  /** The living spec of the Intent: whether Specrails keeps it, the last sync and what it still misses. */
  async spec(projectId: string, flowId: string): Promise<IntentSpecStatus> {
    return (await call<{ spec: IntentSpecStatus }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/spec?fresh=1`)).spec
  },
  /** Run the pre-hand-off now (the hand-off checks on the work as it is); answers where things stand. */
  async preHandOff(projectId: string, flowId: string): Promise<IntentSpecStatus> {
    return (await call<{ spec: IntentSpecStatus }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/pre-hand-off`, post())).spec
  },
  /** Hand the notes (failing checks, what the spec still misses) to the Intent's agent. */
  async tellAgent(projectId: string, flowId: string): Promise<{ sent: boolean; reason?: string }> {
    return call<{ sent: boolean; reason?: string }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/spec/tell-agent`, post())
  },
  async byConversation(projectId: string, conversationId: string): Promise<IntentSession | null> {
    return (await call<{ flow: IntentSession | null }>(`${flowBase(projectId)}/by-conversation/${encodeURIComponent(conversationId)}`)).flow
  },
  /** `ticketId`: start from that existing spec (the idea is then optional). */
  /** `intent`: start from the mission's settled intent card (stored on the placeholder spec). */
  async start(projectId: string, input: { conversationId: string; idea: string; title?: string; repositoryId?: string; repositoryIds?: string[]; ticketId?: number; intent?: SpecIntent }): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(flowBase(projectId), post(input))).flow
  },
  /** The project's repositories (the entry card's target picker). */
  /** The project's conversations in Intent mode (the mission list's mark). */
  async open(projectId: string): Promise<IntentOpenEntry[]> {
    const body = await call<{ flows?: IntentOpenEntry[] }>(`${flowBase(projectId)}/open`)
    return Array.isArray(body.flows) ? body.flows.filter((entry) => typeof entry?.conversationId === 'string') : []
  },
  async repositories(projectId: string): Promise<IntentRepositoryOption[]> {
    const body = await call<{ repositories?: unknown }>(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/repositories`)
    return Array.isArray(body.repositories) ? body.repositories.filter(isRepositoryOption) : []
  },
  /** Where a new Intent runs when nobody names a repository: the Git primary, else the
   * project's last Intent repository, else the first Git member (server `defaultFlowRepositoryId`). */
  async repositoryDefault(projectId: string): Promise<string | null> {
    const body = await call<{ repositoryId?: unknown }>(`${flowBase(projectId)}/repository-default`)
    return typeof body.repositoryId === 'string' ? body.repositoryId : null
  },
  async pause(projectId: string, flowId: string): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/pause`, post())).flow
  },
  async resume(projectId: string, flowId: string): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/resume`, post())).flow
  },
  async discard(projectId: string, flowId: string): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/discard`, post())).flow
  },
  /** Close a needs-review Intent keeping its branch (nothing is deleted). */
  async close(projectId: string, flowId: string): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/close`, post())).flow
  },
  async handOff(projectId: string, flowId: string, input: { railIndex: number; loopId?: string; aiEngine?: string; model?: string; reasoningEffort?: string; verifyInCi?: boolean }): Promise<IntentHandOffResult> {
    return call<IntentHandOffResult>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/hand-off`, post(input))
  },
  /** Back to Intent: the stopped Intent → Spec delivery gives the worktree back to its Intent. */
  async returnToFlow(projectId: string, deliveryId: string): Promise<IntentSession> {
    return (await call<{ flow: IntentSession }>(`${flowBase(projectId)}/by-delivery/${encodeURIComponent(deliveryId)}/return`, post())).flow
  },
  /** Run Intent → Spec again on the same worktree (same rail and engine choices). */
  async relaunch(projectId: string, deliveryId: string): Promise<IntentHandOffResult> {
    return call<IntentHandOffResult>(`${flowBase(projectId)}/by-delivery/${encodeURIComponent(deliveryId)}/relaunch`, post())
  },
  async diff(projectId: string, flowId: string): Promise<IntentDiff> {
    return call<IntentDiff>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/diff`)
  },
  async cost(projectId: string, flowId: string): Promise<IntentCost> {
    return call<IntentCost>(`${flowBase(projectId)}/${encodeURIComponent(flowId)}/cost`)
  },
}

/** Open Flows own the conversation's look and the board label. */
export function isOpenFlow(flow: Pick<IntentSession, 'state'> | null | undefined): boolean {
  return !!flow && (flow.state === 'active' || flow.state === 'paused')
}
