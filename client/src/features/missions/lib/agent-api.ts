import type { MissionUsage } from './mission-usage'
import type { ToolCallView } from './tool-activity'
import type { TurnWork, WorkKind } from './turn-work'
import { API_ORIGIN } from '../../../lib/origin'
import { ApiResponseError, readApiJson as json, requestJson } from '../../../lib/api-response'
import i18n, { getActiveLanguage } from '../../../lib/i18n'

// App-level (NOT per-project) client for the global agent chat. The global fetch
// patch (lib/auth) attaches the desktop token automatically for localhost.

export type ArchiveScope = 'active' | 'archived' | 'all'

export interface AgentConversation {
  forkSource?: { conversationId: string; messageId: string; title: string | null }
  id: string
  title: string | null
  provider: string
  model: string | null
  session_id: string | null
  pinned_project_id: string | null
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
  /** Another computer of the person has it: here it can only be read until it is continued here. */
  elsewhere?: MissionElsewhere
  created_at: string
  updated_at: string
}
/** `name` is empty when that computer is not in the account any more. */
export interface MissionElsewhere { computerId: string; name: string; /** Its agent is working there since. */ workingSince?: string; /** This computer asked for it, and the cloud has not taken note yet: the computer named is this one. */ coming?: true }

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

/** `sending`: this window has sent it, and nobody has said yet that it got there. */
export type AgentDeliveryReceipt = 'sending' | 'sent' | 'received' | 'read'

export interface AgentMessage {
  source_message_id?: string
  id: string
  conversation_id: string
  /** `system` rows are app-authored records: some show as an inline card or line, others as nothing. */
  role: 'user' | 'assistant' | 'system'
  content: string
  attachment_ids?: string[]
  /** What each of them is. Absent in a message that has just come from another window or a phone. */
  attachments?: AgentAttachment[]
  /** The names of the files it had on the computer it was written on. They are only there. */
  remote_files?: string[]
  context_refs?: AgentContextReference[]
  delivery_status?: 'delivered' | 'interrupted' | 'cancelled'
  delivery_receipt?: AgentDeliveryReceipt
  /** The client's own id for a user message (the `queueId` it sent). Lets an optimistic bubble be matched to its saved row by id. */
  queue_id?: string
  /** Decisions taken on cards inside this message, one per card. Absent/[] for ordinary rows. */
  intents?: AgentMessageIntent[]
  /** Core agent sessions: the session turn this message settles (anchors its sub-agents). */
  core_turn_id?: string
  /** `subagent`/`system`: a turn the agent started on its own after background work. */
  turn_origin?: 'user' | 'subagent' | 'system'
  /** `mcp`: the person wrote it from an external MCP client (Claude Code, Codex…). */
  surface?: 'mcp'
  /** The person wrote it on another of their computers, or on a phone: which one. */
  by_order?: string
  /** Client-only, on `err-` notes: the row that preceded it, so a revalidation puts it back in place. */
  client_after_id?: string | null
  created_at: string
}

/** The cards whose decision is kept on their message. */
export type AgentMessageIntentKind = 'workspace-plan' | 'schedule-plan'

/**
 * A persisted card decision. Unique per (kind, proposalIndex) on a message.
 * A mission from before Specs may hold decisions of cards that no longer exist:
 * their kind is some other word, and nothing reads them.
 */
export interface AgentMessageIntent {
  kind: AgentMessageIntentKind | (string & {})
  proposalIndex: number
  status: 'accepted' | 'dismissed' | (string & {})
  at: string
  config?: Record<string, unknown>
}

export interface AgentPendingMessage {
  queueId: string
  text: string
  contextRefs?: AgentContextReference[]
  attachmentIds?: string[]
  /** What each of them is, in one that this window has just sent. */
  attachments?: AgentAttachment[]
  deliveryMode?: 'queue' | 'steer'
  /** A steer the person sent with Interrupt (Intent): it cuts the running turn. */
  interrupt?: boolean
  /** `mcp`: an assistant outside the app worded it. */
  surface?: 'mcp' | null
  deliveryReceipt?: AgentDeliveryReceipt
  timestamp?: string
}

/** A turn that runs, and what of it is open: one thing it is saying, the calls it is making, or nothing yet. */
export interface AgentLiveTurn {
  id: string
  origin: 'user' | 'subagent' | 'system'
  startedAt: string
  /** The provider does not answer and its process tries again. */
  isRetrying?: boolean
  /** The text of a `said` one travels beside the turn; `attachments`: the pictures that it shows. `now`: the newest of the calls that run. */
  piece:
    | { kind: 'said'; id: string; startedAt: string; attachments?: AgentAttachment[] }
    | { kind: 'work'; id: string; startedAt: string; work: TurnWork; now: { toolId: string; tool: string; do?: WorkKind; input?: string; startedAt: string } | null }
    | null
}

/** What the agent of a mission is doing now, as the server has it. */
export interface AgentLive {
  isStreaming: boolean
  streamingText: string
  startedAt?: string
  turn?: AgentLiveTurn | null
  /** A turn that the agent runs on its own. */
  background?: { turnId: string; startedAt: string; text: string; turn: AgentLiveTurn | null } | null
}

export interface AgentConversationSnapshot {
  conversation: AgentConversation
  messages: AgentMessage[]
  pendingMessages?: AgentPendingMessage[]
  live?: AgentLive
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

/** The mission's plan reminder: every mission, on by default. */
export interface MissionPlanReminderSettings {
  /** Remind the agent when its plan drifts from the work in progress. */
  planNudge: boolean
  /** Minutes without a plan change, while work goes on, before the plan counts as stale (default 10). */
  planStaleMinutes: number
}

export interface MissionPlanReminderView {
  settings: MissionPlanReminderSettings
  overrides: Partial<MissionPlanReminderSettings>
  defaults: MissionPlanReminderSettings
}

export interface AgentAttachment {
  id: string
  filename: string
  storedName: string
  mimeType: string
  size: number
  addedAt: string
  /** A picture that the text of its message shows by the path of a file: the path, as the text says it. */
  writtenAs?: string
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
  /** An older version of its family, listed under "Archived". */
  archived?: boolean
}

interface AgentModelsResponse {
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
  const body = await requestJson<{ conversations?: AgentConversation[] }>(`${base}/conversations?archiveScope=${opts.archiveScope ?? 'active'}`)
  // A body without the list (an older server, a stub) is an empty list, never undefined handed to every consumer.
  return Array.isArray(body?.conversations) ? body.conversations : []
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

interface AgentActiveTurnsSnapshot {
  snapshotVersion: number
  capturedAt: string
  turns: Array<{ conversationId: string; startedAt: string; pendingMessages?: AgentPendingMessage[]; streamingText?: string; turn?: AgentLiveTurn | null }>
  /** Missions whose Core agent session still has background work. */
  sessions?: Array<AgentSessionState & { conversationId: string }>
}

// ── Core agent session sub-agents ───────────────────────────────────────────

export type AgentSubagentPhase = 'running' | 'idle' | 'failed' | 'stopped' | 'killed' | 'interrupted'

interface AgentUsage {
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

interface MissionFileMatch {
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

/** Has the session host of a project open before the message that is being written needs it. */
export async function startAgentSessionHost(projectId: string | null): Promise<void> {
  await requestJson(`${base}/session-hosts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) })
}

export async function getAgentActiveTurns(): Promise<AgentActiveTurnsSnapshot> {
  return requestJson(`${base}/active-turns`)
}

export async function createAgentConversation(input: {
  provider?: string
  model?: string | null
  pinnedProjectId?: string | null
  reasoningEffort?: string | null
  /** Without one, it is named after the first thing written in it. */
  title?: string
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
interface SideQuestionAnswer { answer: string; provider: string; model: string }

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
      reasoningEffort: source.reasoning_effort,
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
  patch: Partial<{ title: string | null; provider: string; model: string | null; pinnedProjectId: string | null; reasoningEffort: string | null }>,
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
    model?: string
    attachments?: { ids: string[] }
    queueId?: string
    contextRefs?: AgentContextReference[]
    /** A busy send: `steer` reaches the running turn at its next tool boundary, `queue` waits for the next one;
     *  `interrupt` (while a Spec is built, the person's explicit choice) cuts it. Without it the server decides. */
    deliveryMode?: 'queue' | 'steer' | 'interrupt'
    /** The message whose question it answers: refused (`QUESTION_PASSED`) when it is not the last thing said any more. */
    questionId?: string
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

/** The mission's plan reminder settings (defaults unless changed). */
export async function getMissionPlanReminder(conversationId: string): Promise<MissionPlanReminderView> {
  return (await requestJson<{ planReminder: MissionPlanReminderView }>(`${base}/conversations/${encodeURIComponent(conversationId)}/plan-reminder`)).planReminder
}

/** Change the mission's plan reminder settings; `null` resets them to the defaults. */
export async function patchMissionPlanReminder(conversationId: string, patch: Partial<MissionPlanReminderSettings> | null): Promise<MissionPlanReminderView> {
  return (await requestJson<{ planReminder: MissionPlanReminderView }>(`${base}/conversations/${encodeURIComponent(conversationId)}/plan-reminder`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch === null ? { reset: true } : patch),
  })).planReminder
}

export async function uploadAgentAttachment(conversationId: string, file: File): Promise<AgentAttachment> {
  const form = new FormData()
  form.append('file', file)
  return (await requestJson<{ attachment: AgentAttachment }>(`${base}/conversations/${conversationId}/attachments`, { method: 'POST', body: form })).attachment
}

export async function listAgentAttachments(conversationId: string): Promise<AgentAttachment[]> {
  return (await requestJson<{ attachments: AgentAttachment[] }>(`${base}/conversations/${conversationId}/attachments`)).attachments
}

function agentAttachmentFileUrl(conversationId: string, attachmentId: string): string {
  return `${base}/conversations/${conversationId}/attachments/${attachmentId}`
}

export async function fetchAgentAttachmentBlob(conversationId: string, attachmentId: string): Promise<Blob> {
  const res = await fetch(agentAttachmentFileUrl(conversationId, attachmentId))
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.blob()
}

/** A picture of a message that is on another computer of the person. */
export interface PictureElsewhere { message: string; name: string; /** Of several with that name, which, from 0. */ nth: number }
/** The error says why in one word (`runtime/picture-asker.ts` of server/modules/cloud-profiles). */
export async function fetchPictureElsewhere(conversationId: string, { message, name, nth }: PictureElsewhere, size: 'small' | 'large'): Promise<Blob> {
  const res = await fetch(`${base}/conversations/${conversationId}/pictures-elsewhere?${new URLSearchParams({ message, name, nth: String(nth), size })}`)
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`)
  return res.blob()
}

export async function deleteAgentAttachment(conversationId: string, attachmentId: string): Promise<void> {
  await requestJson(`${base}/conversations/${conversationId}/attachments/${attachmentId}`, { method: 'DELETE' })
}

/** The calls of a group of a turn (a `turn-work` row, or the one that is open), whole. */
export async function getWorkCalls(id: string, workId: string): Promise<ToolCallView[]> {
  return (await requestJson<{ calls: ToolCallView[] }>(`${base}/conversations/${id}/work/${encodeURIComponent(workId)}`)).calls
}

/** `aborted: false`: nothing was running. */
export async function abortAgentTurn(id: string): Promise<{ aborted?: boolean }> {
  return requestJson<{ aborted?: boolean }>(`${base}/conversations/${id}/abort`, { method: 'POST' })
}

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

/**
 * Edit a still-queued message in place (composer ↑/↓ queue navigation).
 * `'conflict'` = the queue already dispatched it (server 409) — the caller
 * keeps the user's text as a draft. Other failures throw.
 */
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

/**
 * Persist the decision taken on a card the agent wrote in a message (a
 * workspace plan accepted or dismissed). 409 ⇒ already decided.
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
