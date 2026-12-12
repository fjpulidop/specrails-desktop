import { randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { normalizeLevel, type AgentTierLevel } from '../../missions/runtime/agent-tier'
import { parseContextUsageSnapshot, type ContextUsageSnapshot } from './conversation-context-usage'
import { parseMissionRoleRouting, readStoredJson, type MissionRoleRouting } from '../../../shared/agent-role-settings'
import {
  FALLBACK_SCAN_ROWS, MARK_END, MARK_START, TRIGRAM_MIN_CHARS,
  foldSearchText, ftsPhrase, parseMarkedSnippet, windowMarked, type SearchSnippet,
} from '../../../util/search-snippet'

export { foldSearchText }

// ─── App-global agent chat persistence (design D2) ────────────────────────────
//
// CRUD over the `agent_conversations` / `agent_messages` tables in desktop.sqlite
// (migration 17). The agent chat is NOT owned by any project, so it never touches
// a per-project jobs.sqlite. `pinned_project_id` is the selector target
// (null = Home); `tier_level` is the Shift+Tab ladder level.

export type ArchiveScope = 'active' | 'archived' | 'all'

export interface AgentForkSource {
  conversationId: string
  messageId: string
  title: string | null
}

export interface AgentConversation {
  forkSource?: AgentForkSource
  id: string
  title: string | null
  provider: string
  model: string | null
  session_id: string | null
  pinned_project_id: string | null
  tier_level: AgentTierLevel
  /** Reasoning effort for spawns (null = default "medium"). Validated against
   *  the provider's `capabilities.reasoningEfforts` at the router. */
  reasoning_effort: string | null
  /** Soft-delete stamp ("Recently deleted"); null = live. */
  deleted_at?: string | null
  archivedAt: string | null
  /** In the person's Favorite missions (migration 46). */
  favorite: boolean
  /** Latest "context used" snapshot of the provider session (migration 40); absent = not measured. */
  contextUsage?: ContextUsageSnapshot
  /** The mission's own helper-role override (migration 49); absent = none. */
  roleRouting?: MissionRoleRouting
  /** `mcp`: created by an external MCP client (or its session's log); absent = made in the app (migration 42). */
  origin?: 'mcp'
  /** The MCP client's name (e.g. "claude-code") when `origin` is `mcp`. */
  origin_client?: string
  created_at: string
  updated_at: string
}

/** `system` rows are app-authored inline cards (e.g. the PR-decision card),
 *  never AI turns — the DB column is unconstrained TEXT, so this is TS-only. */
export type AgentMessageRole = 'user' | 'assistant' | 'system'

export interface AgentMessage {
  source_message_id?: string
  delivery_status?: 'delivered' | 'interrupted' | 'cancelled'
  id: string
  conversation_id: string
  role: AgentMessageRole
  content: string
  /** Attachment ids carried by this (user) turn; [] for text-only turns. */
  attachment_ids: string[]
  /** Structured refs selected in the composer; [] when the turn has none. */
  context_refs: AgentMessageContextRef[]
  /** Decisions the user took on cards inside this message (mission-rail-cards),
   *  one per proposal index; [] for every ordinary message. */
  intents: AgentMessageIntent[]
  /** Set when the message settles a Core session turn (Core agent sessions). */
  core_turn_id?: string
  /** `subagent`/`system`: a turn Core started on its own after background work. */
  turn_origin?: 'user' | 'subagent' | 'system'
  /** `mcp`: the person wrote it from an external MCP client (migration 42). */
  surface?: 'mcp'
  created_at: string
}

/**
 * Persisted decision on an agent-emitted card. `rail-launch`: the proposal at
 * `proposalIndex` (0-based order of ```rail-launch blocks in the message) was
 * launched (→ runIds / railIndex / the FINAL edited config) or dismissed.
 * `flow-offer`: the Intent-or-Implement offer was accepted (`chosenMode`) or
 * dismissed (`recommendedMode` only on legacy decisions: Intent and Implement no
 * longer compete, so the card never records one). `flow-hand-off`: the Intent of
 * that offer was handed to a rail (the launch card's decision). Decisions are
 * unique per (kind, proposalIndex).
 */
export type AgentMessageIntentKind = 'rail-launch' | 'flow-offer' | 'flow-hand-off' | 'workspace-plan' | 'spec-draft-created' | 'spec-created-followup'
export type AgentFlowMode = 'flow' | 'implement'

export interface AgentMessageIntent {
  kind: AgentMessageIntentKind
  proposalIndex: number
  status: 'launched' | 'dismissed' | 'accepted' | 'created' | 'assigned'
  ticketId?: number
  projectId?: string
  decision?: 'assigned' | 'dismissed'
  at: string
  railIndex?: number
  runIds?: string[]
  prDeliveryId?: string | null
  config?: Record<string, unknown>
  recommendedMode?: AgentFlowMode | null
  chosenMode?: AgentFlowMode | null
}

const INTENT_KINDS: ReadonlySet<string> = new Set<AgentMessageIntentKind>(['rail-launch', 'flow-offer', 'flow-hand-off', 'workspace-plan', 'spec-draft-created', 'spec-created-followup'])

/** Legal statuses per card kind (an offer is accepted, a launch is launched). */
export function isIntentStatusFor(kind: AgentMessageIntentKind, status: unknown): status is AgentMessageIntent['status'] {
  if (kind === 'spec-draft-created') return status === 'created'
  if (kind === 'spec-created-followup') return status === 'assigned' || status === 'dismissed'
  // Offers and workspace plans are accepted; launches are launched.
  if (kind === 'flow-offer' || kind === 'workspace-plan') return status === 'accepted' || status === 'dismissed'
  return status === 'launched' || status === 'dismissed'
}

export function isAgentMessageIntentKind(kind: unknown): kind is AgentMessageIntentKind {
  return typeof kind === 'string' && INTENT_KINDS.has(kind)
}

export interface AgentMessageContextRef {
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

interface AgentMessageRaw {
  source_message_id?: string | null
  source_delivery_status?: AgentMessage['delivery_status'] | null
  id: string
  conversation_id: string
  role: AgentMessageRole
  content: string
  attachment_ids: string | null
  context_refs: string | null
  intent?: string | null
  core_turn_id?: string | null
  turn_origin?: string | null
  surface?: string | null
  created_at: string
}

function parseJsonArray<T>(raw: string | null | undefined, predicate: (value: unknown) => value is T): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter(predicate) : []
  } catch {
    return []
  }
}

function isContextRef(value: unknown): value is AgentMessageContextRef {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.kind === 'string' &&
    typeof row.id === 'string' &&
    typeof row.label === 'string' &&
    typeof row.token === 'string'
  )
}

function mapMessage(row: AgentMessageRaw): AgentMessage {
  const ids = parseJsonArray(row.attachment_ids, (x): x is string => typeof x === 'string')
  return {
    ...(row.source_message_id ? { source_message_id: row.source_message_id } : {}),
    ...(row.source_delivery_status ? { delivery_status: row.source_delivery_status } : {}),
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    attachment_ids: ids,
    context_refs: parseJsonArray(row.context_refs, isContextRef),
    intents: parseIntents(row.intent),
    ...(row.core_turn_id ? { core_turn_id: row.core_turn_id } : {}),
    ...(row.turn_origin === 'user' || row.turn_origin === 'subagent' || row.turn_origin === 'system' ? { turn_origin: row.turn_origin } : {}),
    ...(row.surface === 'mcp' ? { surface: 'mcp' as const } : {}),
    created_at: row.created_at,
  }
}

function isIntent(v: unknown): v is AgentMessageIntent {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return isAgentMessageIntentKind(o.kind) && typeof o.proposalIndex === 'number' && isIntentStatusFor(o.kind, o.status)
}

/** The column holds a JSON ARRAY (one decision per proposal index); a legacy
 *  single-object value from the first cut is read as a one-element array. */
function parseIntents(raw: string | null | undefined): AgentMessageIntent[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as unknown
    if (Array.isArray(v)) return v.filter(isIntent)
    return isIntent(v) ? [v] : []
  } catch {
    return []
  }
}

/**
 * Persist a card decision on a message (mission-rail-cards). APPENDS to the
 * message's decisions; refuses a second decision for the SAME kind and proposal index (a decision is
 * final) — returns `{ ok: false, reason: 'already_decided' }` so the router
 * answers 409. Does NOT bump conversation activity.
 */
/** One message by id (any conversation), or undefined. */
export function getAgentMessage(db: DbInstance, messageId: string): AgentMessage | undefined {
  const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as AgentMessageRaw | undefined
  return row ? mapMessage(row) : undefined
}

export function setAgentMessageIntent(
  db: DbInstance,
  messageId: string,
  intent: AgentMessageIntent,
): { ok: true; message: AgentMessage } | { ok: false; reason: 'not_found' | 'already_decided' } {
  const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as AgentMessageRaw | undefined
  if (!row) return { ok: false, reason: 'not_found' }
  const current = parseIntents(row.intent)
  if (current.some((i) => i.kind === intent.kind && i.proposalIndex === intent.proposalIndex)) return { ok: false, reason: 'already_decided' }
  db.prepare('UPDATE agent_messages SET intent = ? WHERE id = ?').run(JSON.stringify([...current, intent]), messageId)
  const updated = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as AgentMessageRaw
  return { ok: true, message: mapMessage(updated) }
}

interface AgentConversationRaw {
  fork_source?: string | null
  id: string
  title: string | null
  provider: string
  model: string | null
  session_id: string | null
  pinned_project_id: string | null
  tier_level: number
  reasoning_effort: string | null
  deleted_at?: string | null
  archived_at: string | null
  favorited_at?: string | null
  context_usage?: string | null
  origin?: string | null
  origin_client?: string | null
  role_routing?: string | null
  created_at: string
  updated_at: string
}

function mapConversation(row: AgentConversationRaw | undefined): AgentConversation | undefined {
  if (!row) return undefined
  const { archived_at, favorited_at, fork_source, context_usage, origin, origin_client, role_routing, ...fields } = row
  const contextUsage = parseContextUsageSnapshot(context_usage)
  const roleRouting = readStoredJson(role_routing, parseMissionRoleRouting)
  return { ...fields, ...(fork_source ? { forkSource: JSON.parse(fork_source) as AgentForkSource } : {}), archivedAt: archived_at, favorite: favorited_at != null, ...(contextUsage ? { contextUsage } : {}), ...(roleRouting ? { roleRouting } : {}), ...(origin === 'mcp' ? { origin: 'mcp' as const, ...(origin_client ? { origin_client } : {}) } : {}), tier_level: normalizeLevel(row.tier_level) }
}

/**
 * Replace the mission's helper-role override (null clears it). Not mission
 * activity: `updated_at` stays. Returns false when the conversation is unknown.
 */
export function setAgentConversationRoleRouting(db: DbInstance, id: string, value: MissionRoleRouting | null): boolean {
  if (!db.prepare('SELECT 1 FROM agent_conversations WHERE id = ?').get(id)) return false
  db.prepare('UPDATE agent_conversations SET role_routing = ? WHERE id = ?').run(value ? JSON.stringify(value) : null, id)
  return true
}

/**
 * Replace the mission's context snapshot (null clears it). Does NOT bump
 * `updated_at`: measuring a session is not mission activity. Returns whether
 * the stored value changed.
 */
export function setAgentConversationContextUsage(db: DbInstance, id: string, snapshot: ContextUsageSnapshot | null): boolean {
  const value = snapshot ? JSON.stringify(snapshot) : null
  return db.prepare('UPDATE agent_conversations SET context_usage = ? WHERE id = ? AND context_usage IS NOT ?').run(value, id, value).changes > 0
}

const DEFAULT_TIER_KEY = 'missions.default_tier_level'

/**
 * The permission level a new mission starts at, wherever it is created (the app, an MCP client,
 * Run on a PR): the level the person last chose in the app, Autonomous until they choose one.
 */
export function missionDefaultTierLevel(db: DbInstance): AgentTierLevel {
  const row = db.prepare('SELECT value FROM desktop_settings WHERE key = ?').get(DEFAULT_TIER_KEY) as { value?: string } | undefined
  return row?.value === undefined ? 3 : normalizeLevel(Number(row.value))
}

export function setMissionDefaultTierLevel(db: DbInstance, level: AgentTierLevel): void {
  db.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(DEFAULT_TIER_KEY, String(level))
}

/**
 * An MCP client's log mission for a project ("MCP · <client>", Home for none) that is still in use
 * (not archived or deleted), newest first: a reconnecting client keeps logging there instead of
 * opening another one. A log mission the person renamed is theirs and is not reused.
 */
export function findMcpLogMission(db: DbInstance, client: string, title: string, projectId: string | null): AgentConversation | undefined {
  return mapConversation(db.prepare(
    `SELECT * FROM agent_conversations WHERE origin = 'mcp' AND origin_client = ? AND title = ? AND pinned_project_id IS ?
       AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
  ).get(client, title, projectId) as AgentConversationRaw | undefined)
}

export function createAgentConversation(
  db: DbInstance,
  input: { forkSource?: AgentForkSource; provider?: string; model?: string | null; pinnedProjectId?: string | null; tierLevel?: AgentTierLevel; reasoningEffort?: string | null; title?: string | null; origin?: { kind: 'mcp'; client?: string | null } } = {},
): AgentConversation {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO agent_conversations (id, provider, model, pinned_project_id, tier_level, reasoning_effort, fork_source, title, origin, origin_client)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.provider ?? 'claude',
    input.model ?? null,
    input.pinnedProjectId ?? null,
    input.tierLevel ?? missionDefaultTierLevel(db),
    input.reasoningEffort ?? null,
    input.forkSource ? JSON.stringify(input.forkSource) : null,
    input.title ?? null,
    input.origin?.kind ?? null,
    input.origin?.client ? input.origin.client.slice(0, 80) : null,
  )
  return getAgentConversation(db, id)!
}

export function getAgentConversation(db: DbInstance, id: string): AgentConversation | undefined {
  return mapConversation(
    db.prepare('SELECT * FROM agent_conversations WHERE id = ?').get(id) as AgentConversationRaw | undefined,
  )
}

export function listAgentConversations(db: DbInstance, opts: { archiveScope?: ArchiveScope; limit?: number } | number = {}): AgentConversation[] {
  const { archiveScope = 'active', limit = 100 } = typeof opts === 'number' ? { limit: opts } : opts
  const archivePredicate = archiveScope === 'all' ? '' : archiveScope === 'archived' ? ' AND archived_at IS NOT NULL' : ' AND archived_at IS NULL'
  return (
    db
      .prepare(`SELECT * FROM agent_conversations WHERE deleted_at IS NULL${archivePredicate} ORDER BY updated_at DESC LIMIT ?`)
      .all(limit) as AgentConversationRaw[]
  ).map((r) => mapConversation(r)!)
}

export function archiveAgentConversation(db: DbInstance, id: string, now: Date = new Date()): AgentConversation | null {
  const result = db.prepare('UPDATE agent_conversations SET archived_at = COALESCE(archived_at, ?) WHERE id = ? AND deleted_at IS NULL').run(now.toISOString(), id)
  return result.changes > 0 ? getAgentConversation(db, id)! : null
}

/** Adds the mission to (or takes it out of) the Favorite missions. Null when it does not exist. */
export function setAgentConversationFavorite(db: DbInstance, id: string, favorite: boolean, now: Date = new Date()): AgentConversation | null {
  const result = favorite
    ? db.prepare('UPDATE agent_conversations SET favorited_at = COALESCE(favorited_at, ?) WHERE id = ? AND deleted_at IS NULL').run(now.toISOString(), id)
    : db.prepare('UPDATE agent_conversations SET favorited_at = NULL WHERE id = ?').run(id)
  return result.changes ? getAgentConversation(db, id) ?? null : null
}

/** The Favorite missions, oldest mark first (deleted ones excluded; archived ones kept). */
export function listFavoriteAgentConversationIds(db: DbInstance): string[] {
  return (db.prepare('SELECT id FROM agent_conversations WHERE favorited_at IS NOT NULL AND deleted_at IS NULL ORDER BY favorited_at ASC').all() as Array<{ id: string }>).map((row) => row.id)
}

export function unarchiveAgentConversation(db: DbInstance, id: string): AgentConversation | null {
  const result = db.prepare('UPDATE agent_conversations SET archived_at = NULL WHERE id = ? AND deleted_at IS NULL').run(id)
  return result.changes > 0 ? getAgentConversation(db, id)! : null
}

/** Patch a conversation. Only the provided fields change; `updated_at` always bumps. */
export function updateAgentConversation(
  db: DbInstance,
  id: string,
  patch: Partial<{
    title: string | null
    provider: string
    model: string | null
    session_id: string | null
    pinned_project_id: string | null
    tier_level: AgentTierLevel
    reasoning_effort: string | null
    /** JSON snapshot column; prefer {@link setAgentConversationContextUsage}. */
    context_usage: string | null
  }>,
): AgentConversation | undefined {
  const sets: string[] = []
  const vals: unknown[] = []
  for (const [k, v] of Object.entries(patch)) {
    sets.push(`${k} = ?`)
    vals.push(v)
  }
  sets.push("updated_at = datetime('now')")
  if (sets.length > 0) {
    db.prepare(`UPDATE agent_conversations SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id)
  }
  return getAgentConversation(db, id)
}

/** Hard delete: the permanent step (purge / "Delete permanently"). Prefer {@link softDeleteAgentConversation}. */
export function deleteAgentConversation(db: DbInstance, id: string): void {
  db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(id)
}

/** 30 days: how long a deleted mission stays restorable. */
export const AGENT_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/** Hide a mission and start its restore window. Idempotent: a repeat keeps the first stamp. */
export function softDeleteAgentConversation(db: DbInstance, id: string, now: Date = new Date()): boolean {
  const result = db
    .prepare('UPDATE agent_conversations SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ? AND (archived_at IS NOT NULL OR deleted_at IS NOT NULL)')
    .run(now.toISOString(), id)
  return result.changes > 0
}

/** Undo a soft delete. Idempotent; returns the live row, or undefined when it no longer exists. */
export function restoreAgentConversation(db: DbInstance, id: string): AgentConversation | undefined {
  db.prepare('UPDATE agent_conversations SET deleted_at = NULL WHERE id = ?').run(id)
  return getAgentConversation(db, id)
}

/** Soft-deleted missions (newest deletion first), optionally of one pinned project. */
export function listDeletedAgentConversations(db: DbInstance, pinnedProjectId?: string): AgentConversation[] {
  const rows = pinnedProjectId === undefined
    ? db.prepare('SELECT * FROM agent_conversations WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all()
    : db.prepare('SELECT * FROM agent_conversations WHERE deleted_at IS NOT NULL AND pinned_project_id = ? ORDER BY deleted_at DESC').all(pinnedProjectId)
  return (rows as AgentConversationRaw[]).map((r) => mapConversation(r)!)
}

/** Ids of missions deleted longer ago than the retention window. */
export function listExpiredAgentConversationIds(db: DbInstance, now: Date = new Date(), retentionMs: number = AGENT_TRASH_RETENTION_MS): string[] {
  const cutoff = new Date(now.getTime() - retentionMs).toISOString()
  return (db.prepare('SELECT id FROM agent_conversations WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(cutoff) as Array<{ id: string }>).map((r) => r.id)
}

/** Marks a person's message as written from an external MCP client. */
export function markAgentMessageSurface(db: DbInstance, messageId: string, surface: 'mcp'): void {
  db.prepare('UPDATE agent_messages SET surface = ? WHERE id = ?').run(surface, messageId)
}

export function addAgentMessage(
  db: DbInstance,
  input: {
    conversationId: string
    role: AgentMessageRole
    content: string
    attachmentIds?: string[]
    contextRefs?: AgentMessageContextRef[]
    /** Who started the turn this assistant message settles (`subagent`: Core continued after sub-agents finished). */
    turnOrigin?: 'user' | 'subagent' | 'system'
    /** The Core session turn this message settles (anchors its sub-agents). */
    coreTurnId?: string
  },
): AgentMessage {
  const id = randomUUID()
  const attachmentIds = input.attachmentIds && input.attachmentIds.length ? JSON.stringify(input.attachmentIds) : null
  const contextRefs = input.contextRefs && input.contextRefs.length ? JSON.stringify(input.contextRefs) : null
  db.prepare(
    'INSERT INTO agent_messages (id, conversation_id, role, content, attachment_ids, context_refs, turn_origin, core_turn_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, input.conversationId, input.role, input.content, attachmentIds, contextRefs, input.turnOrigin ?? null, input.coreTurnId ?? null)
  // Touch the parent so the list stays ordered by latest activity.
  db.prepare("UPDATE agent_conversations SET updated_at = datetime('now') WHERE id = ?").run(input.conversationId)
  return mapMessage(db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(id) as AgentMessageRaw)
}

/** Caller owns the snapshot transaction and attachment rollback. Never copy input
 * admission rows or Core turn/session IDs: inherited history cannot replay work. */
export function copyAgentHistory(db: DbInstance, targetId: string, messages: readonly AgentMessage[]): void {
  const insert = db.prepare(`INSERT INTO agent_messages
    (id, conversation_id, role, content, attachment_ids, context_refs, intent, created_at, source_message_id, source_delivery_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const message of messages) {
    insert.run(randomUUID(), targetId, message.role, message.content,
      JSON.stringify(message.attachment_ids), JSON.stringify(message.context_refs),
      JSON.stringify(message.intents), message.created_at, message.id, message.delivery_status ?? null)
  }
}

export function listAgentMessages(db: DbInstance, conversationId: string): AgentMessage[] {
  return (
    db
      .prepare('SELECT * FROM agent_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId) as AgentMessageRaw[]
  ).map(mapMessage)
}

/**
 * Every `system`-role message in a conversation whose content satisfies
 * `predicate` (oldest first). The store stays payload-agnostic — callers own
 * the content parsing (e.g. matching a PR-decision card by prDeliveryId).
 */
export function findAgentSystemMessages(
  db: DbInstance,
  conversationId: string,
  predicate: (content: string) => boolean = () => true,
): AgentMessage[] {
  const rows = db
    .prepare(
      "SELECT * FROM agent_messages WHERE conversation_id = ? AND role = 'system' ORDER BY created_at ASC, rowid ASC",
    )
    .all(conversationId) as AgentMessageRaw[]
  return rows.filter((row) => predicate(row.content)).map(mapMessage)
}

export function findAgentSystemMessage(
  db: DbInstance,
  conversationId: string,
  predicate: (content: string) => boolean = () => true,
): AgentMessage | undefined {
  return findAgentSystemMessages(db, conversationId, predicate)[0]
}

/** Delete exact message ids without bumping conversation activity. Callers use
 * this only to consolidate duplicate derived system cards, never user turns. */
export function deleteAgentMessagesByIds(db: DbInstance, messageIds: readonly string[]): number {
  if (messageIds.length === 0) return 0
  const remove = db.prepare('DELETE FROM agent_messages WHERE id = ?')
  let deleted = 0
  for (const id of messageIds) deleted += remove.run(id).changes
  return deleted
}

/**
 * Replace a message's content in place (inline-card state updates). Does NOT
 * bump the conversation's `updated_at` — a card mutation is not new activity
 * and must not reorder the sidebar list. Returns the updated message, or
 * undefined when the row no longer exists.
 */
export function updateAgentMessageContent(db: DbInstance, messageId: string, content: string): AgentMessage | undefined {
  db.prepare('UPDATE agent_messages SET content = ? WHERE id = ?').run(content, messageId)
  const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as AgentMessageRaw | undefined
  return row ? mapMessage(row) : undefined
}

// ─── Mission search (search-missions-in-palette) ──────────────────────────────

/** A highlighted excerpt: plain text plus `[start, end)` ranges to mark. */
export type MissionSearchSnippet = SearchSnippet

export interface MissionSearchHit {
  conversation: AgentConversation
  /** Title matches rank above content matches; a mission can satisfy both, in
   *  which case `match` stays `'title'` and the content snippet still rides along. */
  match: 'title' | 'content'
  /** Best-ranked matching message for content hits; null for title-only hits. */
  messageId: string | null
  snippet: MissionSearchSnippet | null
}

export const MISSION_SEARCH_DEFAULT_LIMIT = 20
export const MISSION_SEARCH_MAX_LIMIT = 50
interface ContentHitRow {
  conversation_id: string
  message_id: string
  /** Full message content with the FIRST-match window still to be cut. */
  marked: string
}

function contentHitsFts(db: DbInstance, query: string, limit: number): ContentHitRow[] {
  return db
    .prepare(
      `WITH hits AS (
         SELECT conversation_id, message_id,
                bm25(agent_messages_fts) AS rank,
                highlight(agent_messages_fts, 3, ?, ?) AS marked
         FROM agent_messages_fts
         WHERE agent_messages_fts MATCH ? AND role IN ('user', 'assistant')
       ),
       ranked AS (
         SELECT conversation_id, message_id, rank, marked,
                row_number() OVER (PARTITION BY conversation_id ORDER BY rank, message_id) AS rn
         FROM hits
       )
       SELECT conversation_id, message_id, marked
       FROM ranked WHERE rn = 1
       ORDER BY rank, conversation_id
       LIMIT ?`,
    )
    .all(MARK_START, MARK_END, ftsPhrase(query), limit) as ContentHitRow[]
}

function contentHitsSubstring(db: DbInstance, query: string, limit: number): ContentHitRow[] {
  const escaped = query.replace(/[\\%_]/g, (c) => `\\${c}`)
  const rows = db
    .prepare(
      `SELECT conversation_id, id AS message_id, content
       FROM agent_messages
       WHERE role IN ('user', 'assistant') AND content LIKE ? ESCAPE '\\'
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(`%${escaped}%`, FALLBACK_SCAN_ROWS) as Array<{ conversation_id: string; message_id: string; content: string }>
  const seen = new Set<string>()
  const hits: ContentHitRow[] = []
  const needle = query.toLowerCase()
  for (const row of rows) {
    if (seen.has(row.conversation_id)) continue
    seen.add(row.conversation_id)
    const at = row.content.toLowerCase().indexOf(needle)
    const marked = at < 0
      ? row.content
      : row.content.slice(0, at) + MARK_START + row.content.slice(at, at + needle.length) + MARK_END + row.content.slice(at + needle.length)
    hits.push({ conversation_id: row.conversation_id, message_id: row.message_id, marked })
    if (hits.length >= limit) break
  }
  return hits
}

/**
 * Search missions by title and by the text of their user/assistant messages.
 * Returns at most `limit` conversations, one row each: title matches first
 * (newest first), then content matches by relevance. `system` rows (the
 * app-authored PR-decision envelopes) never match. An empty query yields [].
 */
export function searchAgentConversations(db: DbInstance, rawQuery: string, limit = MISSION_SEARCH_DEFAULT_LIMIT): MissionSearchHit[] {
  const query = rawQuery.trim()
  if (!query) return []
  const cap = Math.max(1, Math.min(MISSION_SEARCH_MAX_LIMIT, Math.floor(limit)))

  const conversations = (
    db.prepare('SELECT * FROM agent_conversations WHERE deleted_at IS NULL ORDER BY updated_at DESC').all() as AgentConversationRaw[]
  ).map((r) => mapConversation(r)!)
  const byId = new Map(conversations.map((c) => [c.id, c]))

  const folded = foldSearchText(query)
  const titleHits = conversations.filter((c) => c.title && foldSearchText(c.title).includes(folded))

  const contentRows = [...query].length >= TRIGRAM_MIN_CHARS
    ? contentHitsFts(db, query, cap + titleHits.length)
    : contentHitsSubstring(db, query, cap + titleHits.length)
  const contentById = new Map(contentRows.map((r) => [r.conversation_id, r]))

  const results: MissionSearchHit[] = []
  for (const conversation of titleHits) {
    const content = contentById.get(conversation.id)
    results.push({
      conversation,
      match: 'title',
      messageId: content?.message_id ?? null,
      snippet: content ? parseMarkedSnippet(windowMarked(content.marked)) : null,
    })
    if (results.length >= cap) return results
  }
  const titleIds = new Set(titleHits.map((c) => c.id))
  for (const row of contentRows) {
    if (titleIds.has(row.conversation_id)) continue
    const conversation = byId.get(row.conversation_id)
    if (!conversation) continue
    results.push({ conversation, match: 'content', messageId: row.message_id, snippet: parseMarkedSnippet(windowMarked(row.marked)) })
    if (results.length >= cap) break
  }
  return results
}
