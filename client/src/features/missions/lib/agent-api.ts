import type { MissionUsage } from './mission-usage'
import type { SpecDraft } from '../../specs/lib/spec-draft'
import { getApiBase } from '../../../lib/api'
import { API_ORIGIN } from '../../../lib/origin'
import { ApiResponseError, parseApiJson, readApiJson as json, requestJson } from '../../../lib/api-response'
import i18n, { getActiveLanguage } from '../../../lib/i18n'
import { coerceRailPrStateSnapshot } from '../../delivery/lib/pr-delivery'
import type {
  RailDeliveryOutcome,
  RailImplementationOutcome,
  RailPrStateSnapshot,
  RailPrUnitOutcome,
} from '../../../types'

// App-level (NOT per-project) client for the global agent chat. The global fetch
// patch (lib/auth) attaches the desktop token automatically for localhost.

export type AgentTierLevel = 0 | 1 | 2 | 3
export const AGENT_TIER_NAMES = ['observe', 'edit', 'operate', 'autonomous'] as const
export type AgentTierName = (typeof AGENT_TIER_NAMES)[number]

export type ArchiveScope = 'active' | 'archived' | 'all'

export interface AgentConversation {
  missionRailCardsEnabled?: boolean
  forkSource?: { conversationId: string; messageId: string; title: string | null }
  id: string
  title: string | null
  provider: string
  model: string | null
  session_id: string | null
  pinned_project_id: string | null
  tier_level: AgentTierLevel
  archivedAt: string | null
  /** In the person's Favorite missions (server-side since migration 46). */
  favorite?: boolean
  /** How full the mission's provider session context is (absent/null = not measured). */
  contextUsage?: AgentContextUsage | null
  /** Consumption by agent, as last pushed (`agent_usage`); absent until a push or a read. */
  usage?: MissionUsage | null
  /** Reasoning effort for spawns; null = no provider-specific override. */
  reasoning_effort: string | null
  /** `mcp`: created by an external MCP client (or its session log); absent = made in the app. */
  origin?: 'mcp'
  /** The MCP client's name when `origin` is `mcp`. */
  origin_client?: string
  created_at: string
  updated_at: string
}

/** Server `ContextUsageSnapshot` (server/modules/missions/runtime/mission-context-usage.ts). */
export interface AgentContextUsage {
  provider: string
  model: string | null
  usedTokens: number | null
  windowTokens: number | null
  /** Not clamped: may exceed 100. */
  percent: number | null
  source: 'response' | 'session-file'
  measuredAt: string
  compacted?: boolean
}

export type AgentDeliveryReceipt = 'sent' | 'received' | 'read'

export interface AgentMessage {
  source_message_id?: string
  id: string
  conversation_id: string
  /** `system` rows are app-authored inline cards (e.g. the PR-decision card). */
  role: 'user' | 'assistant' | 'system'
  content: string
  attachment_ids?: string[]
  context_refs?: AgentContextReference[]
  delivery_status?: 'delivered' | 'interrupted' | 'cancelled'
  delivery_receipt?: AgentDeliveryReceipt
  /** The client's own id for a user message (the `queueId` it sent). Lets an optimistic bubble be matched to its saved row by id. */
  queue_id?: string
  /** Decisions taken on cards inside this message (mission-rail-cards), one per
   *  proposal index. Absent/[] for ordinary rows. */
  intents?: AgentMessageIntent[]
  /** Core agent sessions: the session turn this message settles (anchors its sub-agents). */
  core_turn_id?: string
  /** `subagent`/`system`: a turn the agent started on its own after background work. */
  turn_origin?: 'user' | 'subagent' | 'system'
  /** `mcp`: the person wrote it from an external MCP client (Claude Code, Codex…). */
  surface?: 'mcp'
  /** Client-only, on `err-` notes: the row that preceded it, so a revalidation puts it back in place. */
  client_after_id?: string | null
  created_at: string
}

export type AgentMessageIntentKind = 'rail-launch' | 'flow-offer' | 'flow-hand-off' | 'workspace-plan' | 'spec-draft-created' | 'spec-created-followup'

/** A persisted card decision. Unique per (kind, proposalIndex) on a message. */
export interface AgentMessageIntent {
  kind: AgentMessageIntentKind
  proposalIndex: number
  /** `accepted` for flow-offer and workspace-plan; launches are `launched`. */
  status: 'launched' | 'dismissed' | 'accepted' | 'created' | 'assigned'
  ticketId?: number
  projectId?: string
  decision?: 'assigned' | 'dismissed'
  at: string
  railIndex?: number
  runIds?: string[]
  prDeliveryId?: string | null
  config?: Record<string, unknown>
  recommendedMode?: 'flow' | 'implement' | null
  chosenMode?: 'flow' | 'implement' | null
}

export interface AgentPendingMessage {
  queueId: string
  text: string
  contextRefs?: AgentContextReference[]
  attachmentIds?: string[]
  deliveryMode?: 'queue' | 'steer'
  /** A steer the person sent with Interrupt (Intent): it cuts the running turn. */
  interrupt?: boolean
  deliveryReceipt?: AgentDeliveryReceipt
  timestamp?: string
}

export interface AgentConversationSnapshot {
  conversation: AgentConversation
  messages: AgentMessage[]
  pendingMessages?: AgentPendingMessage[]
  live?: { streamingText: string; isStreaming: boolean; startedAt?: string }
}

export interface AgentSendResponse {
  queued: boolean
  deliveryMode?: 'queue' | 'steer' | 'interrupt'
  message?: AgentMessage
  duplicate?: boolean
  /** The same text was sent moments ago: this is that message's queueId (nothing new was admitted). */
  duplicateOf?: string
  removed?: boolean
}

/** Autonomy that survives limits (server mission-autonomy.ts): on by default for autonomous missions. */
export interface MissionAutonomySettings {
  autoContinue: boolean
  maxAutoContinuesPerDay: number
  backgroundMaxHours: number
  /** Remind the agent when its plan drifts from the work in progress (every mission; on by default). Absent on an older server. */
  planNudge?: boolean
  /** Minutes without a plan change, while work goes on, before the plan counts as stale (default 10). */
  planStaleMinutes?: number
}

export interface MissionAutonomyView {
  settings: MissionAutonomySettings
  overrides: Partial<MissionAutonomySettings>
  defaults: MissionAutonomySettings
  /** Automatic continuations in the last 24 h (ISO). */
  continues: string[]
  /** The mission is autonomous (permission level 3): only then does it continue on its own. */
  applies: boolean
}

export interface AgentAttachment {
  id: string
  filename: string
  storedName: string
  mimeType: string
  size: number
  addedAt: string
}

export interface AgentContextReference {
  kind: string
  id: string
  label: string
  token: string
  scope?: {
    projectId?: string | null
    projectName?: string | null
    repositoryId?: string | null
    repositoryName?: string | null
  }
  status?: string | null
  metadata?: Record<string, unknown>
}

const base = `${API_ORIGIN}/api/agent`

export interface AgentModel {
  value: string
  label: string
  default?: boolean
}

export interface AgentModelsResponse {
  models: AgentModel[]
  /** Provider accepts safe aliases configured outside Specrails. */
  customModelAliases: boolean
  /** Composer gates the image affordance on this capability (design D22). */
  supportsImageInput: boolean
  /** Provider's reasoning-effort tiers, ascending. Empty ⇒ no selector (gemini). */
  efforts: string[]
}

export async function getAgentModels(provider: string): Promise<AgentModelsResponse> {
  const data = await requestJson<{
    models: AgentModel[]
    customModelAliases?: boolean
    supportsImageInput?: boolean
    efforts?: string[]
  }>(`${base}/models?provider=${encodeURIComponent(provider)}`)
  return {
    models: data.models,
    customModelAliases: data.customModelAliases === true,
    supportsImageInput: data.supportsImageInput !== false,
    efforts: Array.isArray(data.efforts) ? data.efforts : [],
  }
}

export async function listAgentConversations(opts: { archiveScope?: ArchiveScope } = {}): Promise<AgentConversation[]> {
  return (await requestJson<{ conversations: AgentConversation[] }>(`${base}/conversations?archiveScope=${opts.archiveScope ?? 'active'}`)).conversations
}

// ─── Mission search (search-missions-in-palette) ──────────────────────────────

/** A highlighted excerpt: plain text plus `[start, end)` ranges to mark. The
 *  server never sends HTML — the palette renders the marks itself. */
export interface MissionSearchSnippet {
  text: string
  ranges: Array<[number, number]>
}

export interface MissionSearchHit {
  conversation: AgentConversation
  /** Title hits rank first; a mission matching both keeps `'title'` and still
   *  carries the content snippet. */
  match: 'title' | 'content'
  messageId: string | null
  snippet: MissionSearchSnippet | null
}

/** Full-text search over missions (title + user/assistant content). Pass an
 *  `AbortSignal` so a superseded keystroke can cancel its request. */
export async function searchMissions(q: string, limit = 20, signal?: AbortSignal): Promise<MissionSearchHit[]> {
  const params = new URLSearchParams({ q, limit: String(limit) })
  return (await requestJson<{ results: MissionSearchHit[] }>(`${base}/search?${params.toString()}`, { signal })).results
}

export interface AgentActiveTurnsSnapshot {
  snapshotVersion: number
  capturedAt: string
  turns: Array<{ conversationId: string; startedAt: string; pendingMessages?: AgentPendingMessage[]; streamingText?: string }>
  /** Missions whose Core agent session still has background work. */
  sessions?: Array<AgentSessionState & { conversationId: string }>
}

// ── Core agent session sub-agents ───────────────────────────────────────────

export type AgentSubagentPhase = 'running' | 'idle' | 'failed' | 'stopped' | 'killed' | 'interrupted'

export interface AgentUsage {
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  totalTokens: number | null
  costUsd: number | null
  costEstimated: boolean
  model: string | null
}

export interface AgentSubagent {
  subagentId: string
  parentId: string | null
  kind: 'foreground' | 'background'
  agentType: string | null
  description: string
  phase: AgentSubagentPhase
  reason: string | null
  restarts: number
  startedAt: string
  endedAt: string | null
  usage: AgentUsage | null
  /** Its own tokens by kind (Core 5.26; fresh input only): what the usage panel counts. */
  consumed?: { inputTokens: number | null; cacheReadTokens: number | null; cacheWriteTokens: number | null; outputTokens: number | null }
  /** Its own context window (Core 5.26). */
  context?: { usedTokens: number | null; windowTokens: number | null; model: string | null; compacted?: boolean }
  toolUses: number | null
  durationMs: number | null
  resultSummary: string | null
  /** Core turn whose activity launched it. */
  launchedInTurnId: string | null
  /** Set when Specrails launched it on another provider (delegated runtime). */
  delegated?: { driver: string; model: string } | null
}

export interface AgentSessionState {
  residentPhase: 'idle' | 'turn' | 'background'
  processAlive: boolean
  liveSubagents: number
  subagents: AgentSubagent[]
}

export interface AgentSubagentTool {
  toolUseId: string
  name: string
  phase: 'started' | 'completed'
  input?: unknown
  output?: string
  isError?: boolean
}

export interface AgentSubagentEvent {
  seq: number
  channel: 'text' | 'tool'
  delta: string | null
  tool: AgentSubagentTool | null
  createdAt?: string
}

export async function getMissionSubagents(conversationId: string): Promise<{ subagents: AgentSubagent[]; session: AgentSessionState | null }> {
  return requestJson(`${base}/conversations/${encodeURIComponent(conversationId)}/subagents`)
}

export async function getMissionSubagentEvents(conversationId: string, subagentId: string, after = 0, limit = 500): Promise<{ events: AgentSubagentEvent[]; hasMore: boolean }> {
  return requestJson(`${base}/conversations/${encodeURIComponent(conversationId)}/subagents/${encodeURIComponent(subagentId)}/events?after=${after}&limit=${limit}`)
}

export interface MissionFileMatch {
  repositoryId: string
  repositoryName: string
  path: string
  /** Found in the mission's Intent worktree (not in the main checkout). */
  worktree: boolean
}

/**
 * `@file`: fuzzy file names in the mission's working copy (its Intent
 * worktrees while one is active, else the pinned project's repositories).
 * `scope` says which; `unavailable` / `none` mean there is nothing to search.
 */
export async function findMissionFiles(conversationId: string, q: string, limit = 20, signal?: AbortSignal): Promise<{ scope: 'worktree' | 'project' | 'none' | 'unavailable'; matches: MissionFileMatch[]; truncated: boolean }> {
  const params = new URLSearchParams({ q, limit: String(limit) })
  return requestJson(`${base}/conversations/${encodeURIComponent(conversationId)}/files?${params.toString()}`, { signal })
}

export async function stopMissionSubagents(conversationId: string, subagentIds?: string[]): Promise<{ stopped: string[] }> {
  return requestJson(`${base}/conversations/${encodeURIComponent(conversationId)}/subagents/stop`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(subagentIds ? { subagentIds } : {}),
  })
}

/** Retry a Core session host scope that degraded (e.g. after closing another Desktop instance). */
export async function retryAgentSessionHost(scope: string): Promise<{ host: { scope: string; status: string; detail: string | null; code: string | null } }> {
  return requestJson(`${base}/session-hosts/${encodeURIComponent(scope)}/retry`, { method: 'POST' })
}

export async function getAgentActiveTurns(): Promise<AgentActiveTurnsSnapshot> {
  return requestJson(`${base}/active-turns`)
}

/** The permission level new missions start at everywhere (app, MCP clients, Run on a PR). */
export async function fetchMissionDefaultTier(): Promise<AgentTierLevel> {
  return (await requestJson<{ tierLevel: AgentTierLevel }>(`${base}/mission-defaults`)).tierLevel
}

export async function saveMissionDefaultTier(tierLevel: AgentTierLevel): Promise<void> {
  await requestJson(`${base}/mission-defaults`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tierLevel }) })
}

export async function createAgentConversation(input: {
  provider?: string
  model?: string | null
  pinnedProjectId?: string | null
  tierLevel?: AgentTierLevel
  reasoningEffort?: string | null
  /** The agent's first message, written by the app (Add project ▸ Talk it through in a mission). */
  opening?: { kind: 'workspace'; text: string }
}): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })).conversation
}

/** Materialise a separate mission without sending the selected prompt. */
export interface SideQuestionTurn { role: 'user' | 'assistant'; content: string }
export interface SideQuestionAnswer { answer: string; provider: string; model: string }

/** "Ask about this": one no-tool side question about selected mission text.
 * Nothing is stored server-side and the mission's conversation is untouched. */
export async function askAboutSelection(conversationId: string, body: {
  selection: string; throughMessageId: string; question: string; thread: SideQuestionTurn[]; language?: string
}, signal?: AbortSignal): Promise<SideQuestionAnswer> {
  return requestJson<SideQuestionAnswer>(`${base}/conversations/${encodeURIComponent(conversationId)}/side-questions`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  })
}

/** The `session-summary` marker a renewal stores (role `system`). */
export interface SessionSummaryRow {
  kind: 'session-summary'
  summary: string
  provider: string
  model: string
  includedMessages: number
  totalMessages: number
  at: string
}

/** A refused or failed renewal; `code` is the server's (MISSION_BUSY, MISSION_IN_INTENT, …). */
export class SessionRenewError extends Error {
  constructor(message: string, readonly code: string | null, readonly status: number) {
    super(message)
    this.name = 'SessionRenewError'
  }
}

/** "Start fresh with a summary": the server writes a summary of the mission,
 * stores it as the transcript marker and the next turn opens a new provider
 * session seeded with it. The marker also arrives as `agent_system_row`. */
export async function renewAgentSessionWithSummary(conversationId: string): Promise<{ messageId: string; summary: SessionSummaryRow }> {
  const res = await fetch(`${base}/conversations/${encodeURIComponent(conversationId)}/session/renew`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: i18n.language }),
  })
  let data: unknown = null
  try { data = await res.json() } catch { /* empty or non-JSON body */ }
  const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  if (!res.ok) {
    throw new SessionRenewError(
      typeof body.error === 'string' && body.error ? body.error : i18n.t('network.httpError', { ns: 'common', status: res.status }),
      typeof body.code === 'string' ? body.code : null,
      res.status,
    )
  }
  return body as unknown as { messageId: string; summary: SessionSummaryRow }
}

export async function branchAgentConversation(sourceId: string, throughMessageId: string, mode: 'empty' | 'fork'): Promise<AgentConversation> {
  // A fresh mission needs no history-copy operation. Use the established API
  // so a frontend preview also works against a server without fork support.
  if (mode === 'empty') {
    const { conversation: source, messages } = await getAgentConversation(sourceId)
    if (!messages.some(message => message.id === throughMessageId)) throw new Error('Unknown source message')
    return createAgentConversation({
      provider: source.provider, model: source.model, pinnedProjectId: source.pinned_project_id,
      tierLevel: source.tier_level, reasoningEffort: source.reasoning_effort,
    })
  }
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${encodeURIComponent(sourceId)}/branch`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ throughMessageId, mode }),
  })).conversation
}

export async function getAgentConversation(
  id: string,
): Promise<AgentConversationSnapshot> {
  // Sub-agents load through GET …/subagents; the snapshot's own list stays short.
  return requestJson(`${base}/conversations/${encodeURIComponent(id)}?subagents=recent`)
}

export async function patchAgentConversation(
  id: string,
  patch: Partial<{ title: string | null; provider: string; model: string | null; pinnedProjectId: string | null; tierLevel: AgentTierLevel; reasoningEffort: string | null }>,
): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })).conversation
}

/** Soft delete: the mission moves to "Recently deleted" (restorable for 30 days). */
export async function deleteAgentConversation(id: string): Promise<void> {
  await requestJson(`${base}/conversations/${id}`, { method: 'DELETE' })
}

export async function archiveAgentConversation(id: string): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${encodeURIComponent(id)}/archive`, { method: 'POST' })).conversation
}

export async function unarchiveAgentConversation(id: string): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${encodeURIComponent(id)}/unarchive`, { method: 'POST' })).conversation
}

/** Undo a delete: the mission comes back with its whole history. */
/** The Favorite missions, shared by every window, the companion and the MCP. */
export async function listFavoriteAgentConversations(): Promise<string[]> {
  return (await requestJson<{ conversationIds: string[] }>(`${base}/favorites`)).conversationIds
}

export async function setAgentConversationFavorite(id: string, favorite: boolean): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorite }),
  })).conversation
}

export async function restoreAgentConversation(id: string): Promise<AgentConversation> {
  return (await requestJson<{ conversation: AgentConversation }>(`${base}/conversations/${encodeURIComponent(id)}/restore`, { method: 'POST' })).conversation
}

/** "Delete permanently": removes the mission, its messages and attachments for good. */
export async function purgeAgentConversation(id: string): Promise<void> {
  await requestJson(`${base}/conversations/${encodeURIComponent(id)}?permanent=1`, { method: 'DELETE' })
}

export interface DeletedAgentConversation {
  conversation: AgentConversation
  deletedAt: string | null
  purgeAt: string | null
}

/** Missions of one project deleted within the retention window, newest deletion first. */
export async function listDeletedAgentConversations(projectId: string, signal?: AbortSignal): Promise<{ items: DeletedAgentConversation[]; retentionDays: number }> {
  return requestJson(`${base}/conversations/trash?projectId=${encodeURIComponent(projectId)}`, { signal })
}

export async function sendAgentMessage(
  id: string,
  text: string,
  opts: {
    tierLevel?: AgentTierLevel
    model?: string
    attachments?: { ids: string[] }
    queueId?: string
    contextRefs?: AgentContextReference[]
    /** A busy send: `steer` reaches the running turn at its next tool boundary;
     *  `interrupt` (Intent only, the person's explicit choice) cuts it. */
    deliveryMode?: 'steer' | 'interrupt'
  } = {},
): Promise<AgentSendResponse> {
  let body: (Partial<AgentSendResponse> & { accepted: boolean }) | null
  const post = (payload: Record<string, unknown>) => fetch(`${base}/conversations/${id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  try {
    // The app's language rides every turn: the agent writes its intent card in it (specs stay English).
    let res = await post({ text, ...opts, language: getActiveLanguage() })
    // The Intent ended between render and send (paused, handed off): the server
    // refused the interrupt WITHOUT admitting the input — send it normally.
    if (opts.deliveryMode === 'interrupt' && res.status === 409) {
      const refused = await res.clone().json().catch(() => null) as { error?: string } | null
      if (refused?.error === 'interrupt_requires_flow') {
        const { deliveryMode: _interrupt, ...rest } = opts
        res = await post({ text, ...rest, language: getActiveLanguage() })
      }
    }
    body = await json(res)
    // An empty/unrelated HTTP 200 is not an admission acknowledgement. Throwing
    // retains the composer's draft and queueId for an explicit idempotent retry.
    if (body?.accepted !== true || typeof body.queued !== 'boolean') {
      throw new ApiResponseError('invalidResponse', 200)
    }
  } catch (error) {
    // An unreadable answer or no answer: delivery is unconfirmed. An HTTP refusal is not.
    if ((error instanceof ApiResponseError && !error.fromHttpStatus) || error instanceof TypeError) {
      const detail = error instanceof ApiResponseError ? error.message : i18n.t('network.requestFailed', { ns: 'common' })
      throw new Error(`${detail} ${i18n.t('network.deliveryUnconfirmed', { ns: 'common' })}`)
    }
    throw error
  }
  return { queued: body?.queued === true, ...(body?.deliveryMode ? { deliveryMode: body.deliveryMode } : {}), ...(body?.message ? { message: body.message } : {}), ...(body?.duplicate !== undefined ? { duplicate: body.duplicate } : {}), ...(typeof body?.duplicateOf === 'string' && body.duplicateOf ? { duplicateOf: body.duplicateOf } : {}), ...(body?.removed !== undefined ? { removed: body.removed } : {}) }
}

/** The mission's autonomy settings (defaults unless changed). */
export async function getMissionAutonomy(conversationId: string): Promise<MissionAutonomyView> {
  return (await requestJson<{ autonomy: MissionAutonomyView }>(`${base}/conversations/${encodeURIComponent(conversationId)}/autonomy`)).autonomy
}

/** Change the mission's autonomy settings; `null` resets them to the defaults. */
export async function patchMissionAutonomy(conversationId: string, patch: Partial<MissionAutonomySettings> | null): Promise<MissionAutonomyView> {
  return (await requestJson<{ autonomy: MissionAutonomyView }>(`${base}/conversations/${encodeURIComponent(conversationId)}/autonomy`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch === null ? { reset: true } : patch),
  })).autonomy
}

export async function uploadAgentAttachment(conversationId: string, file: File): Promise<AgentAttachment> {
  const form = new FormData()
  form.append('file', file)
  return (await requestJson<{ attachment: AgentAttachment }>(`${base}/conversations/${conversationId}/attachments`, { method: 'POST', body: form })).attachment
}

export async function listAgentAttachments(conversationId: string): Promise<AgentAttachment[]> {
  return (await requestJson<{ attachments: AgentAttachment[] }>(`${base}/conversations/${conversationId}/attachments`)).attachments
}

export function agentAttachmentFileUrl(conversationId: string, attachmentId: string): string {
  return `${base}/conversations/${conversationId}/attachments/${attachmentId}`
}

export async function fetchAgentAttachmentBlob(conversationId: string, attachmentId: string): Promise<Blob> {
  const res = await fetch(agentAttachmentFileUrl(conversationId, attachmentId))
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.blob()
}

export async function deleteAgentAttachment(conversationId: string, attachmentId: string): Promise<void> {
  await requestJson(`${base}/conversations/${conversationId}/attachments/${attachmentId}`, { method: 'DELETE' })
}

export async function abortAgentTurn(id: string): Promise<void> {
  await requestJson(`${base}/conversations/${id}/abort`, { method: 'POST' })
}

/**
 * Edit a still-queued message in place (composer ↑/↓ queue navigation).
 * `'conflict'` = the queue already dispatched it (server 409) — the caller
 * keeps the user's text as a draft. Other failures throw.
 */
/** A queue edit the server refused with 409 lost a race with the turn that took it. */
async function conflictOrSaved(request: Promise<unknown>): Promise<'saved' | 'conflict'> {
  try {
    await request
    return 'saved'
  } catch (error) {
    if (error instanceof ApiResponseError && error.status === 409) return 'conflict'
    throw error
  }
}

export async function editQueuedAgentMessage(
  conversationId: string,
  queueId: string,
  text: string,
): Promise<'saved' | 'conflict'> {
  return conflictOrSaved(requestJson<{ ok: boolean }>(`${base}/conversations/${conversationId}/queue/${encodeURIComponent(queueId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  }))
}

export async function steerQueuedAgentMessage(conversationId: string, queueId: string): Promise<'saved' | 'conflict'> {
  return conflictOrSaved(requestJson<{ ok: boolean }>(`${base}/conversations/${encodeURIComponent(conversationId)}/queue/${encodeURIComponent(queueId)}/steer`, { method: 'POST' }))
}

export async function removeQueuedAgentMessage(conversationId: string, queueId: string): Promise<'saved' | 'conflict'> {
  return conflictOrSaved(requestJson<{ ok: boolean }>(`${base}/conversations/${encodeURIComponent(conversationId)}/queue/${encodeURIComponent(queueId)}`, { method: 'DELETE' }))
}

// ── PR-decision card (safe-pr-review-flow) ────────────────────────────────────
// A rail launched from an agent conversation posts a `system`-role row whose
// content is this JSON envelope; the server updates the SAME row in place on
// every decision transition and mirrors it over the app-global
// `agent_pr_decision` WS event.

export type AgentPrDecisionValue =
  | 'building' | 'on_review' | 'pr_draft' | 'pr_ready' | 'no_changes' | 'completed' | 'pr_closed' | 'superseded'
  | 'merged' | 'discarded' | 'implementation_failed' | 'pr_failed'

export type AgentPrDeliveryState = 'none' | 'local-only' | 'pushed' | 'pr-created'

const PR_DECISION_VALUES: readonly string[] =
  ['building', 'on_review', 'pr_draft', 'pr_ready', 'no_changes', 'completed', 'pr_closed', 'superseded', 'merged', 'discarded', 'implementation_failed', 'pr_failed']
const PR_DELIVERY_STATES: readonly string[] = ['none', 'local-only', 'pushed', 'pr-created']

/** Parsed content of a `system` pr_decision row (mirrors the server envelope). */
export interface AgentPrDecisionEnvelope {
  executionManifest?: import('../../projects/types/multi-repo').RunExecutionManifest | null
  repositoryDeliveries?: import('../../projects/types/multi-repo').RepositoryDeliverySnapshot[]
  kind: 'pr_decision'
  prDeliveryId: string
  railIndex: number
  projectId: string
  baseBranch: string
  ticketIds: number[]
  decision: AgentPrDecisionValue
  prUrl: string | null
  prNumber: number | null
  prState: AgentPrDeliveryState
  branch: string | null
  /** The launch's loop-run ids, in ticket order ([] until allocation lands, and
   *  for rows persisted before the column existed) — one "View log" chip each. */
  runIds: string[]
  implementationOutcome?: RailImplementationOutcome
  deliveryOutcome?: RailDeliveryOutcome
  statusCode?: string | null
  statusDetail?: string | null
  deliverySha?: string | null
  isContinuation?: boolean
  supersedesDeliveryId?: string | null
  restoredFromDeliveryId?: string | null
  operation?: AgentPrDecisionAction | 'checkout' | 'refresh-on-base' | null
  cleanupWarnings?: string[]
  safetyArchives?: string[]
  units?: RailPrUnitOutcome[]
  createdAt?: string
  updatedAt?: string
  // ── mission-rail-cards (all optional; absent on legacy envelopes) ──
  /** False for shared-cwd launches (no git / no commits): no delivery phase. */
  hasDelivery?: boolean
  phase?: MissionRunPhase
  railName?: string | null
  runtime?: MissionRunRuntime | null
  /** Reviewer risk brief summary: the card's top-risk line (absent without a brief). */
  riskSummary?: import('../../../types').PrDeliveryRiskSummary
  /** Intent → Spec stopped with requested changes: the reviewer's issues and failing checks. */
  flowReview?: import('../../../types').PrDeliveryFlowReview
  /** "Integrate locally" saved the person's uncommitted work as a stash. */
  localStash?: import('../../../types').PrDeliveryLocalStash
  /** The loop that produced the delivery (absent on older cards). */
  loopId?: string | null
  loopName?: string | null
}

export type MissionRunPhase = 'launched' | 'running' | 'settled' | 'delivery'

export interface MissionRunFailure {
  code: string
  detail: string | null
  stepId: string | null
}

export interface MissionRunRuntime {
  status: 'running' | 'succeeded' | 'failed' | 'stalled' | 'cancelled' | 'unknown'
  currentStep: string | null
  canResume: boolean
  recoverableSteps: string[]
  pendingApproval: boolean
  failure: MissionRunFailure | null
  at: string
}

const MISSION_RUN_PHASES: readonly string[] = ['launched', 'running', 'settled', 'delivery']
const MISSION_RUNTIME_STATUSES: readonly string[] = ['running', 'succeeded', 'failed', 'stalled', 'cancelled', 'unknown']

function coerceMissionRuntime(v: unknown): MissionRunRuntime | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const f = o.failure && typeof o.failure === 'object' ? o.failure as Record<string, unknown> : null
  return {
    status: typeof o.status === 'string' && MISSION_RUNTIME_STATUSES.includes(o.status) ? o.status as MissionRunRuntime['status'] : 'unknown',
    currentStep: typeof o.currentStep === 'string' ? o.currentStep : null,
    canResume: o.canResume === true,
    recoverableSteps: Array.isArray(o.recoverableSteps) ? o.recoverableSteps.filter((s): s is string => typeof s === 'string') : [],
    pendingApproval: o.pendingApproval === true,
    failure: f && typeof f.code === 'string'
      ? { code: f.code, detail: typeof f.detail === 'string' ? f.detail : null, stepId: typeof f.stepId === 'string' ? f.stepId : null }
      : null,
    at: typeof o.at === 'string' ? o.at : '',
  }
}

/**
 * Defensive coercion of an untyped object (a parsed system row OR the WS
 * `agent_pr_decision` message, which carries the envelope's fields top-level).
 * Returns null for foreign/malformed payloads — callers render nothing.
 */
export function coercePrDecisionEnvelope(v: unknown): AgentPrDecisionEnvelope | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (o.kind !== 'pr_decision') return null
  if (typeof o.prDeliveryId !== 'string' || !o.prDeliveryId) return null
  if (typeof o.railIndex !== 'number' || !Number.isFinite(o.railIndex)) return null
  if (typeof o.projectId !== 'string' || !o.projectId) return null
  if (typeof o.baseBranch !== 'string') return null
  if (typeof o.decision !== 'string' || !PR_DECISION_VALUES.includes(o.decision)) return null
  const snapshot = coerceRailPrStateSnapshot({ ...o, prDeliveryId: o.prDeliveryId }, o.railIndex)
  if (!snapshot) return null
  return {
    kind: 'pr_decision',
    prDeliveryId: o.prDeliveryId,
    railIndex: o.railIndex,
    projectId: o.projectId,
    baseBranch: o.baseBranch,
    ticketIds: snapshot.ticketIds,
    decision: o.decision as AgentPrDecisionValue,
    prUrl: typeof o.prUrl === 'string' && o.prUrl ? o.prUrl : null,
    prNumber: typeof o.prNumber === 'number' && Number.isInteger(o.prNumber) && o.prNumber > 0
      ? o.prNumber
      : null,
    prState: typeof o.prState === 'string' && PR_DELIVERY_STATES.includes(o.prState)
      ? (o.prState as AgentPrDeliveryState)
      : 'none',
    branch: typeof o.branch === 'string' && o.branch ? o.branch : null,
    // Pre-runIds persisted cards (and mid-build inserts) default to [] — the
    // card simply renders no run chips.
    runIds: snapshot.runIds,
    implementationOutcome: snapshot.implementationOutcome,
    deliveryOutcome: snapshot.deliveryOutcome,
    statusCode: snapshot.statusCode,
    statusDetail: snapshot.statusDetail,
    deliverySha: snapshot.deliverySha,
    isContinuation: snapshot.isContinuation,
    supersedesDeliveryId: snapshot.supersedesDeliveryId,
    restoredFromDeliveryId: snapshot.restoredFromDeliveryId,
    operation: snapshot.operation,
    cleanupWarnings: snapshot.cleanupWarnings,
    safetyArchives: snapshot.safetyArchives,
    units: snapshot.units,
    executionManifest: snapshot.executionManifest,
    repositoryDeliveries: snapshot.repositoryDeliveries,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    // mission-rail-cards — optional, legacy envelopes leave them undefined.
    ...(o.hasDelivery === false ? { hasDelivery: false } : {}),
    ...(typeof o.phase === 'string' && MISSION_RUN_PHASES.includes(o.phase) ? { phase: o.phase as MissionRunPhase } : {}),
    ...(typeof o.railName === 'string' ? { railName: o.railName } : {}),
    ...(o.runtime ? { runtime: coerceMissionRuntime(o.runtime) } : {}),
    ...(snapshot.riskSummary ? { riskSummary: snapshot.riskSummary } : {}),
    ...(snapshot.flowReview ? { flowReview: snapshot.flowReview } : {}),
    ...(snapshot.localStash ? { localStash: snapshot.localStash } : {}),
    ...(snapshot.loopId ? { loopId: snapshot.loopId } : {}),
    ...(snapshot.loopName ? { loopName: snapshot.loopName } : {}),
  }
}

/** Parse a persisted system row's content string; null when not a pr_decision card. */
export function parsePrDecisionEnvelope(content: string): AgentPrDecisionEnvelope | null {
  try {
    return coercePrDecisionEnvelope(JSON.parse(content))
  } catch {
    return null
  }
}

export type AgentPrDecisionAction = 'create-pr' | 'publish' | 'discard' | 'poll-merge' | 'merge-local' | 'dismiss' | 'reopen' | 'acknowledge-no-changes' | 'recover-and-retry'

const PR_DECISION_ACTION_VALUES: readonly AgentPrDecisionAction[] = [
  'create-pr', 'publish', 'discard', 'poll-merge', 'merge-local', 'dismiss', 'reopen', 'acknowledge-no-changes', 'recover-and-retry',
]

/** The saved-local-changes part of an integrate / restore response. */
export interface LocalChangesOutcome {
  state: 'saved' | 'restored' | 'needs_attention' | 'released'
  stashName: string
  stashSha: string
  branch: string
  restoreBranch: string | null
  conflictPaths: string[]
}

const LOCAL_CHANGES_STATES: readonly string[] = ['saved', 'restored', 'needs_attention', 'released']

export function coerceLocalChanges(v: unknown): LocalChangesOutcome | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o.state !== 'string' || !LOCAL_CHANGES_STATES.includes(o.state)) return null
  return {
    state: o.state as LocalChangesOutcome['state'],
    stashName: typeof o.stashName === 'string' ? o.stashName : '',
    stashSha: typeof o.stashSha === 'string' ? o.stashSha : '',
    branch: typeof o.branch === 'string' ? o.branch : '',
    restoreBranch: typeof o.restoreBranch === 'string' && o.restoreBranch ? o.restoreBranch : null,
    conflictPaths: Array.isArray(o.conflictPaths) ? o.conflictPaths.filter((p): p is string => typeof p === 'string') : [],
  }
}

export type RestoreLocalChangesOutcome =
  | { kind: 'ok'; localChanges: LocalChangesOutcome | null; snapshot: RailPrStateSnapshot | null }
  | { kind: 'blocked'; reason: 'wrong_branch' | 'dirty' | 'branch_changed' | 'target_conflict' | 'unavailable'; detail: string; current: string | null; base: string; snapshot: RailPrStateSnapshot | null }
  /** Bring back / discard: the restore branch is not ready, or its resolver is still running. */
  | { kind: 'not_ready'; snapshot: RailPrStateSnapshot | null }
  | { kind: 'in_progress'; snapshot: RailPrStateSnapshot | null }
  | { kind: 'busy'; snapshot: RailPrStateSnapshot | null }
  | { kind: 'recovering' }
  | { kind: 'failed'; detail: string }

/**
 * "Restore my changes": re-apply the stash "Integrate locally" saved. Project
 * base from the card's own `projectId` (see postRailPrDecision). Never throws
 * on HTTP errors.
 */
export async function postRestoreLocalChanges(projectId: string, prDeliveryId: string): Promise<RestoreLocalChangesOutcome> {
  return postLocalChangesAction(projectId, prDeliveryId, 'restore')
}

/** "Bring them back" (fast-forward the target to the reviewed restore branch)
 *  or "Discard the restored branch" (the stash is kept). Never throws. */
export async function postLocalChangesAction(
  projectId: string,
  prDeliveryId: string,
  action: 'restore' | 'bring-back' | 'discard-branch',
): Promise<RestoreLocalChangesOutcome> {
  let res: Response
  let data: Record<string, unknown> | null = null
  try {
    res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/rails/pr-local-changes/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prDeliveryId }),
    })
    data = await parseApiJson<Record<string, unknown>>(res)
  } catch (error) {
    return { kind: 'failed', detail: error instanceof Error ? error.message : i18n.t('network.invalidResponse', { ns: 'common' }) }
  }
  const snapshot = coerceRailPrStateSnapshot(data?.snapshot)
  if (res.ok) return { kind: 'ok', localChanges: coerceLocalChanges(data?.localChanges), snapshot }
  if (res.status === 409) {
    if (data?.error === 'project_recovery_in_progress') return { kind: 'recovering' }
    if (data?.error === 'operation_in_progress') return { kind: 'busy', snapshot }
    if (data?.error === 'restore_not_ready') return { kind: 'not_ready', snapshot }
    if (data?.error === 'restore_in_progress') return { kind: 'in_progress', snapshot }
    if (data?.error === 'local_restore_blocked') {
      const known = ['wrong_branch', 'dirty', 'branch_changed', 'target_conflict'] as const
      const reason = known.find((r) => r === data?.reason) ?? 'unavailable'
      return {
        kind: 'blocked', reason, detail: typeof data.detail === 'string' ? data.detail : '',
        current: typeof data.current === 'string' ? data.current : null, base: typeof data.base === 'string' ? data.base : '', snapshot,
      }
    }
  }
  return { kind: 'failed', detail: String(data?.detail ?? data?.error ?? `HTTP ${res.status}`) }
}

export type AgentPrDecisionOutcome =
  | {
      kind: 'ok'
      decision: string
      prUrl: string | null
      prState: AgentPrDeliveryState
      merged: boolean
      detail: string | null
      deliveryVerified: boolean | null
      verifiedSha: string | null
      remoteHeadSha: string | null
      pushed: boolean | null
      /** "Integrate locally" with push on: why pushing the integration branch failed. */
      pushError: string | null
      recoveryUnavailable: boolean
      /** "Integrate locally" saved the person's uncommitted work (absent otherwise). */
      localChanges: LocalChangesOutcome | null
      snapshot: RailPrStateSnapshot | null
    }
  /** Startup reconciliation owns the project; no decision effect was run. */
  | { kind: 'recovering'; snapshot: RailPrStateSnapshot | null }
  /** Decision changed before this request; the authoritative snapshot reconciles. */
  | { kind: 'stale'; current: string; snapshot: RailPrStateSnapshot | null }
  /** Another surface owns the durable operation lease; snapshot disables actions. */
  | { kind: 'busy'; operation: AgentPrDecisionAction | 'checkout' | null; snapshot: RailPrStateSnapshot | null }
  /** merge-local precondition failed — USER-fixable (checkout base / clean tree). */
  | { kind: 'blocked'; reason: 'wrong_branch' | 'dirty'; base: string; current: string | null; snapshot: RailPrStateSnapshot | null }
  | { kind: 'failed'; detail: string; snapshot: RailPrStateSnapshot | null }
  /** A multi-repository delivery's launch order blocks this merge/publish (resend with force to override). */
  | { kind: 'out_of_order'; detail: string; snapshot: RailPrStateSnapshot | null }
  /** merge-local: the base moved since the change was verified (resend with mergeUnverified to integrate it as it is). */
  | { kind: 'base_moved'; base: string; snapshot: RailPrStateSnapshot | null }

/**
 * POST the user's decision to the CARD's project. The agent chat is app-global,
 * so this deliberately builds the project base from the envelope's `projectId`
 * (the raw `${API_ORIGIN}/api/projects/…` precedent — TerminalsContext) and
 * NEVER via getApiBase(), which is bound to the ACTIVE project. Never throws on
 * HTTP errors — outcomes are discriminated for the card's UX branches.
 */
export async function postRailPrDecision(
  projectId: string,
  body: { repositoryId?: string; prDeliveryId: string; action: AgentPrDecisionAction; expectedDecision: AgentPrDecisionValue; conversationId?: string; force?: boolean; mergeUnverified?: boolean },
): Promise<AgentPrDecisionOutcome> {
  const res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/rails/pr-decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data: Record<string, unknown> | null = null
  try {
    data = await parseApiJson<Record<string, unknown>>(res)
    if (res.ok && (!data || typeof data !== 'object' || Array.isArray(data))) throw new ApiResponseError('invalidResponse', res.status)
  } catch (error) {
    return { kind: 'failed', detail: error instanceof Error ? error.message : i18n.t('network.invalidResponse', { ns: 'common' }), snapshot: null }
  }
  if (res.ok) {
    const snapshot = coerceRailPrStateSnapshot(data?.snapshot)
    return {
      kind: 'ok',
      decision: typeof data?.decision === 'string' ? data.decision : snapshot?.decision ?? body.expectedDecision,
      prUrl: typeof data?.prUrl === 'string' ? data.prUrl : snapshot?.prUrl ?? null,
      prState: typeof data?.prState === 'string' && PR_DELIVERY_STATES.includes(data.prState)
        ? data.prState as AgentPrDeliveryState
        : snapshot?.prState ?? 'none',
      merged: data?.merged === true,
      detail: typeof data?.detail === 'string' && data.detail ? data.detail : null,
      deliveryVerified: typeof data?.deliveryVerified === 'boolean' ? data.deliveryVerified : null,
      verifiedSha: typeof data?.verifiedSha === 'string' ? data.verifiedSha : null,
      remoteHeadSha: typeof data?.remoteHeadSha === 'string' ? data.remoteHeadSha : null,
      pushed: typeof data?.pushed === 'boolean' ? data.pushed : null,
      pushError: typeof data?.pushError === 'string' && data.pushError ? data.pushError : null,
      recoveryUnavailable: data?.recoveryUnavailable === true,
      localChanges: coerceLocalChanges(data?.localChanges),
      snapshot,
    }
  }
  if (res.status === 409) {
    // The group's launch order: another repository's PR must merge first (forceable).
    if (data?.error === 'launch_order_blocked') {
      return { kind: 'out_of_order', detail: typeof data?.detail === 'string' ? data.detail : '', snapshot: null }
    }
    if (data?.error === 'project_recovery_in_progress') {
      return { kind: 'recovering', snapshot: coerceRailPrStateSnapshot(data?.snapshot) }
    }
    if (data?.error === 'operation_in_progress') {
      const snapshot = coerceRailPrStateSnapshot(data?.snapshot)
      const rawOperation = snapshot?.operation ?? data?.operation
      return {
        kind: 'busy',
        operation: typeof rawOperation === 'string' && (rawOperation === 'checkout' || PR_DECISION_ACTION_VALUES.includes(rawOperation as AgentPrDecisionAction))
          ? rawOperation as AgentPrDecisionAction | 'checkout'
          : null,
        snapshot,
      }
    }
    if (data?.error === 'merge_local_blocked' && data.reason === 'base_moved') {
      return { kind: 'base_moved', base: String(data.base ?? ''), snapshot: coerceRailPrStateSnapshot(data.snapshot) }
    }
    if (data?.error === 'merge_local_blocked' && (data.reason === 'dirty' || data.reason === 'wrong_branch')) {
      return {
        kind: 'blocked',
        reason: data?.reason === 'dirty' ? 'dirty' : 'wrong_branch',
        base: String(data?.base ?? ''),
        current: typeof data?.current === 'string' ? data.current : null,
        snapshot: coerceRailPrStateSnapshot(data?.snapshot),
      }
    }
    if (data?.error === 'stale_decision') {
      return { kind: 'stale', current: String(data?.current ?? ''), snapshot: coerceRailPrStateSnapshot(data?.snapshot) }
    }
  }
  return {
    kind: 'failed',
    detail: String(data?.detail ?? data?.error ?? `HTTP ${res.status}`),
    snapshot: coerceRailPrStateSnapshot(data?.snapshot),
  }
}

/** Merge a project-scoped authoritative rail snapshot into an agent card. */
export function agentEnvelopeFromSnapshot(
  previous: AgentPrDecisionEnvelope,
  snapshot: RailPrStateSnapshot,
): AgentPrDecisionEnvelope {
  return {
    ...previous,
    prDeliveryId: snapshot.prDeliveryId,
    railIndex: snapshot.railIndex,
    baseBranch: snapshot.baseBranch,
    ticketIds: snapshot.ticketIds,
    decision: snapshot.decision,
    prUrl: snapshot.prUrl,
    prNumber: snapshot.prNumber,
    prState: snapshot.prState,
    branch: snapshot.branch,
    runIds: snapshot.runIds,
    implementationOutcome: snapshot.implementationOutcome,
    deliveryOutcome: snapshot.deliveryOutcome,
    statusCode: snapshot.statusCode,
    statusDetail: snapshot.statusDetail,
    deliverySha: snapshot.deliverySha,
    isContinuation: snapshot.isContinuation,
    supersedesDeliveryId: snapshot.supersedesDeliveryId,
    restoredFromDeliveryId: snapshot.restoredFromDeliveryId,
    operation: snapshot.operation,
    cleanupWarnings: snapshot.cleanupWarnings,
    safetyArchives: snapshot.safetyArchives,
    units: snapshot.units,
    executionManifest: snapshot.executionManifest,
    repositoryDeliveries: snapshot.repositoryDeliveries,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    localStash: snapshot.localStash,
  }
}

export type AgentPrCheckoutOutcome =
  | { kind: 'ok'; branch: string | null; cleanupWarnings: string[] }
  | { kind: 'recovering' }
  | { kind: 'failed'; error: string; detail: string }

export async function postRailPrCheckout(projectId: string, prDeliveryId: string, repositoryId?: string): Promise<AgentPrCheckoutOutcome> {
  const res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/rails/pr-checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prDeliveryId, ...(repositoryId ? { repositoryId } : {}) }),
  })
  let data: Record<string, unknown> | null = null
  try {
    data = await parseApiJson<Record<string, unknown>>(res)
    if (res.ok && (!data || typeof data !== 'object' || Array.isArray(data))) throw new ApiResponseError('invalidResponse', res.status)
  } catch (error) {
    return { kind: 'failed', error: 'invalid_api_response', detail: error instanceof Error ? error.message : i18n.t('network.invalidResponse', { ns: 'common' }) }
  }
  if (res.ok) return {
    kind: 'ok',
    branch: typeof data?.branch === 'string' ? data.branch : null,
    cleanupWarnings: Array.isArray(data?.cleanupWarnings)
      ? data.cleanupWarnings.filter((warning): warning is string => typeof warning === 'string' && warning.length > 0)
      : [],
  }
  if (res.status === 409 && data?.error === 'project_recovery_in_progress') return { kind: 'recovering' }
  return {
    kind: 'failed',
    error: String(data?.error ?? `http_${res.status}`),
    detail: String(data?.detail ?? data?.error ?? `HTTP ${res.status}`),
  }
}

// ── Provider availability (no AI CLI installed → degraded banner) ─────────────
export async function getAvailableProviders(): Promise<{ any: boolean; installed: string[] }> {
  const data = await requestJson<Record<string, unknown>>(`${API_ORIGIN}/api/available-providers`)
  const installed = Object.entries(data)
    .filter(([k, v]) => k !== 'tiers' && v === true)
    .map(([k]) => k)
  return { any: installed.length > 0, installed }
}

// ── MCP enable (degraded banner) ──────────────────────────────────────────────
export async function getMcpStatus(): Promise<{ enabled: boolean; running: boolean }> {
  return requestJson(`${API_ORIGIN}/api/mcp-admin/status`)
}
export async function enableMcp(): Promise<void> {
  await requestJson(`${API_ORIGIN}/api/mcp-admin/enable`, { method: 'POST' })
}

export type SpecDraftPayload = SpecDraft & { missionId: string; messageId: string }

export type CreateFromDraftResult =
  | { ok: true; ticketId: number }
  | { ok: false; code: 'intent_incomplete' | 'network' | 'server'; message: string }

export async function createTicketFromAgentDraft(projectId: string, draft: SpecDraftPayload): Promise<CreateFromDraftResult> {
  const { missionId, messageId, ...snapshot } = draft
  let response: Response
  try {
    response = await fetch(`${getApiBase(projectId)}/tickets/from-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...snapshot, agentDraft: { missionId, messageId } }),
    })
  } catch (error) {
    return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
  }
  const data = await response.json().catch(() => null) as { ticket?: { id: number }; code?: string; error?: string } | null
  if (response.ok && typeof data?.ticket?.id === 'number') return { ok: true, ticketId: data.ticket.id }
  const code = data?.code === 'intent_incomplete' ? 'intent_incomplete' : 'server'
  return { ok: false, code, message: data?.error ?? `HTTP ${response.status}` }
}

/**
 * Persist a decision taken on an agent-emitted card (mission-rail-cards):
 * a ```rail-launch proposal launched or dismissed. 409 ⇒ already decided.
 */
export async function patchAgentMessageIntent(
  conversationId: string,
  messageId: string,
  intent: Omit<AgentMessageIntent, 'at'>,
): Promise<{ ok: true; intent: AgentMessageIntent } | { ok: false; status: number; error: string; intent?: AgentMessageIntent }> {
  const res = await fetch(`${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/intent`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(intent),
  })
  let data: Record<string, unknown> | null = null
  try { data = await res.json() as Record<string, unknown> } catch { data = null }
  const message = data?.message as { intents?: AgentMessageIntent[] } | undefined
  const stored = message?.intents?.find((i) => i.kind === intent.kind && i.proposalIndex === intent.proposalIndex)
  if (!res.ok) return { ok: false, status: res.status, error: typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`, ...(stored ? { intent: stored } : {}) }
  return { ok: true, intent: stored ?? { ...intent, at: new Date().toISOString() } }
}
