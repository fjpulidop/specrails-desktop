import { randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { missionElsewhere, type MissionElsewhere } from './mission-home'
import { parseContextUsageSnapshot, type ContextUsageSnapshot } from './conversation-context-usage'
import { searchIndexLeft } from './search-index'
import {
  FALLBACK_SCAN_ROWS, MARK_END, MARK_START, TRIGRAM_MIN_CHARS,
  foldSearchText, ftsPhrase, parseMarkedSnippet, typedMarks, windowMarked, type SearchSnippet,
} from '../../../util/search-snippet'

export { foldSearchText }

// ─── App-global agent chat persistence (design D2) ────────────────────────────
//
// CRUD over the `agent_conversations` / `agent_messages` tables in desktop.sqlite
// (migration 17). The agent chat is NOT owned by any project, so it never touches
// a per-project jobs.sqlite. `pinned_project_id` is the selector target
// (null = Home). The `tier_level` column of an older version stays and is not read or written.

type ArchiveScope = 'active' | 'archived' | 'all'

interface AgentForkSource {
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
  /** `mcp`: created by an external MCP client (or its session's log); absent = made in the app (migration 42). */
  origin?: 'mcp'
  /** The MCP client's name (e.g. "claude-code") when `origin` is `mcp`. */
  origin_client?: string
  /** Another computer of the person has it (migration 54): here it can only be read until it is continued here. */
  elsewhere?: MissionElsewhere
  created_at: string
  updated_at: string
}

/** `system` rows are app-authored inline rows (a plan, a session handoff, a policy denial),
 *  never AI turns — the DB column is unconstrained TEXT, so this is TS-only. */
type AgentMessageRole = 'user' | 'assistant' | 'system'

export interface AgentMessage {
  source_message_id?: string
  delivery_status?: 'delivered' | 'interrupted' | 'cancelled'
  id: string
  conversation_id: string
  role: AgentMessageRole
  content: string
  /** Attachment ids carried by this (user) turn; [] for text-only turns. */
  attachment_ids: string[]
  /** The names of the files it had on the computer it was written on (migration 54). They are only there. */
  remote_files?: string[]
  /** Structured refs selected in the composer; [] when the turn has none. */
  context_refs: AgentMessageContextRef[]
  /** Decisions the user took on cards inside this message, one per proposal
   *  index; [] for every ordinary message. */
  intents: AgentMessageIntent[]
  /** Set when the message settles a Core session turn (Core agent sessions). */
  core_turn_id?: string
  /** `subagent`/`system`: a turn Core started on its own after background work. */
  turn_origin?: 'user' | 'subagent' | 'system'
  /** `mcp`: the person wrote it from an external MCP client (migration 42). */
  surface?: 'mcp'
  /** The id of the other computer, or of the phone, where the person wrote it: it came as an order. */
  by_order?: string
  created_at: string
}

/**
 * Persisted decision on an agent-emitted card. `workspace-plan`: the plan at
 * `proposalIndex` (0-based order of ```workspace-plan blocks in the message) was
 * accepted (→ the FINAL edited config) or dismissed. `schedule-plan`: what was left
 * for an hour (→ its list and when it starts). Decisions are unique per
 * (kind, proposalIndex). A decision of a kind that no longer exists (stored by an
 * older version) is not read back.
 */
type AgentMessageIntentKind = 'workspace-plan' | 'schedule-plan'

export interface AgentMessageIntent {
  kind: AgentMessageIntentKind
  proposalIndex: number
  status: 'accepted' | 'dismissed'
  at: string
  config?: Record<string, unknown>
}

const INTENT_KINDS: ReadonlySet<string> = new Set<AgentMessageIntentKind>(['workspace-plan', 'schedule-plan'])

/** Legal statuses of a card decision: both plans are accepted or dismissed. */
export function isIntentStatusFor(_kind: AgentMessageIntentKind, status: unknown): status is AgentMessageIntent['status'] {
  return status === 'accepted' || status === 'dismissed'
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
  by_order?: string | null
  remote_files?: string | null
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
  const isText = (x: unknown): x is string => typeof x === 'string'
  const ids = parseJsonArray(row.attachment_ids, isText), remoteFiles = parseJsonArray(row.remote_files, isText)
  return {
    ...(row.source_message_id ? { source_message_id: row.source_message_id } : {}),
    ...(row.source_delivery_status ? { delivery_status: row.source_delivery_status } : {}),
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    attachment_ids: ids,
    ...(remoteFiles.length ? { remote_files: remoteFiles } : {}),
    context_refs: parseJsonArray(row.context_refs, isContextRef),
    intents: parseIntents(row.intent),
    ...(row.core_turn_id ? { core_turn_id: row.core_turn_id } : {}),
    ...(row.turn_origin === 'user' || row.turn_origin === 'subagent' || row.turn_origin === 'system' ? { turn_origin: row.turn_origin } : {}),
    ...(row.surface === 'mcp' ? { surface: 'mcp' as const } : {}),
    ...(row.by_order ? { by_order: row.by_order } : {}),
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

/** One message by id (any conversation), or undefined. */
export function getAgentMessage(db: DbInstance, messageId: string): AgentMessage | undefined {
  const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as AgentMessageRaw | undefined
  return row ? mapMessage(row) : undefined
}

/**
 * Persist a card decision on a message. APPENDS to the
 * message's decisions; refuses a second decision for the SAME kind and proposal index (a decision is
 * final) — returns `{ ok: false, reason: 'already_decided' }` so the router
 * answers 409. Does NOT bump conversation activity.
 */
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
  /** Written by an older version (a permission level); the column stays and is not read. */
  tier_level?: number
  reasoning_effort: string | null
  deleted_at?: string | null
  archived_at: string | null
  favorited_at?: string | null
  context_usage?: string | null
  origin?: string | null
  origin_client?: string | null
  /** Written by an older version (helper roles of a mission); the column stays and is not read. */
  role_routing?: string | null
  /** For whoever keeps a copy of it (migration 60). */
  changes?: number
  home_computer?: string | null
  home_working_since?: string | null
  created_at: string
  updated_at: string
}

function mapConversation(row: AgentConversationRaw | undefined): AgentConversation | undefined {
  if (!row) return undefined
  const { archived_at, favorited_at, fork_source, context_usage, origin, origin_client, role_routing: _unread, tier_level: _level, changes: _changes, home_computer, home_working_since, ...fields } = row
  const elsewhere = missionElsewhere({ home_computer, home_working_since })
  const contextUsage = parseContextUsageSnapshot(context_usage)
  return { ...fields, ...(fork_source ? { forkSource: JSON.parse(fork_source) as AgentForkSource } : {}), archivedAt: archived_at, favorite: favorited_at != null, ...(contextUsage ? { contextUsage } : {}), ...(origin === 'mcp' ? { origin: 'mcp' as const, ...(origin_client ? { origin_client } : {}) } : {}), ...(elsewhere ? { elsewhere } : {}) }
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

/** Forget the provider session: the next turn starts a new one. Unlike {@link updateAgentConversation}, it is not activity of the mission. */
export function clearAgentConversationSession(db: DbInstance, id: string): void {
  db.prepare('UPDATE agent_conversations SET session_id = NULL WHERE id = ? AND session_id IS NOT NULL').run(id)
}

/**
 * An MCP client's log mission for a project ("MCP · <client>", Home for none) that is still in use
 * (not archived or deleted), newest first: a reconnecting client keeps logging there instead of
 * opening another one. A log mission the person renamed is theirs and is not reused, and one that
 * another computer has can only be read here.
 */
export function findMcpLogMission(db: DbInstance, client: string, title: string, projectId: string | null): AgentConversation | undefined {
  return (db.prepare(
    `SELECT * FROM agent_conversations WHERE origin = 'mcp' AND origin_client = ? AND title = ? AND pinned_project_id IS ?
       AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC`,
  ).all(client, title, projectId) as AgentConversationRaw[]).map((row) => mapConversation(row)!).find((mission) => !mission.elsewhere)
}

export function createAgentConversation(
  db: DbInstance,
  input: { forkSource?: AgentForkSource; provider?: string; model?: string | null; pinnedProjectId?: string | null; reasoningEffort?: string | null; title?: string | null; origin?: { kind: 'mcp'; client?: string | null } } = {},
): AgentConversation {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO agent_conversations (id, provider, model, pinned_project_id, reasoning_effort, fork_source, title, origin, origin_client)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.provider ?? 'claude',
    input.model ?? null,
    input.pinnedProjectId ?? null,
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

/** The newest first. `limit`: of the ones of this computer, and as many of the ones another one has, so that what is done there never pushes out what is done here. */
export function listAgentConversations(db: DbInstance, opts: { archiveScope?: ArchiveScope; limit?: number } | number = {}): AgentConversation[] {
  const { archiveScope = 'active', limit = 100 } = typeof opts === 'number' ? { limit: opts } : opts
  const archivePredicate = archiveScope === 'all' ? '' : archiveScope === 'archived' ? ' AND archived_at IS NOT NULL' : ' AND archived_at IS NULL'
  return (
    db
      .prepare(['IS NULL', 'IS NOT NULL'].map((home) => `SELECT * FROM (SELECT * FROM agent_conversations WHERE home_computer ${home} AND deleted_at IS NULL${archivePredicate} ORDER BY updated_at DESC LIMIT ?)`).join(' UNION ALL ') + ' ORDER BY updated_at DESC')
      .all(limit, limit) as AgentConversationRaw[]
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

/**
 * A time as the rows keep it, with milliseconds: two rows of the same second keep their order. Now, when it is not one.
 * All of them come from this clock: on Windows the one of the database is up to 16 ms behind it, and what a person wrote
 * right after a turn ended went before its end.
 */
const rowTime = (iso = ''): string => new Date(Date.parse(iso) || Date.now()).toISOString().slice(0, 23).replace('T', ' ')

export function addAgentMessage(
  db: DbInstance,
  input: {
    /** The one it always has, for a row that can be written more than once: the next times change its content, the files it is given, and nothing else. */
    id?: string
    /** When it began and ended (ISO), for a row that is written after the fact. */
    span?: { startedAt: string; endedAt: string }
    conversationId: string
    role: AgentMessageRole
    content: string
    attachmentIds?: string[]
    contextRefs?: AgentMessageContextRef[]
    /** Who started the turn this assistant message settles (`subagent`: Core continued after sub-agents finished). */
    turnOrigin?: 'user' | 'subagent' | 'system'
    /** The Core session turn this message settles (anchors its sub-agents). */
    coreTurnId?: string
    /** The other computer, or the phone, where the person wrote it. */
    byOrder?: string
  },
): AgentMessage {
  const id = input.id ?? randomUUID()
  const attachmentIds = input.attachmentIds && input.attachmentIds.length ? JSON.stringify(input.attachmentIds) : null
  const contextRefs = input.contextRefs && input.contextRefs.length ? JSON.stringify(input.contextRefs) : null
  db.prepare(`INSERT INTO agent_messages (id, conversation_id, role, content, attachment_ids, context_refs, turn_origin, core_turn_id, by_order, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET content = excluded.content, attachment_ids = COALESCE(excluded.attachment_ids, attachment_ids)`)
    .run(id, input.conversationId, input.role, input.content, attachmentIds, contextRefs, input.turnOrigin ?? null, input.coreTurnId ?? null, input.byOrder ?? null, rowTime(input.span?.startedAt))
  // Touch the parent so the list stays ordered by latest activity: what is written after the fact does not move it up.
  if (input.span) {
    const activeAt = rowTime(input.span.endedAt).slice(0, 19)
    db.prepare('UPDATE agent_conversations SET updated_at = ? WHERE id = ? AND updated_at < ?').run(activeAt, input.conversationId, activeAt)
  } else db.prepare("UPDATE agent_conversations SET updated_at = datetime('now') WHERE id = ?").run(input.conversationId)
  return mapMessage(db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(id) as AgentMessageRaw)
}

/** Caller owns the snapshot transaction and attachment rollback. Never copy input
 * admission rows or Core session IDs: inherited history cannot replay work. The
 * turn of a message is copied to tell which of them are one answer. */
export function copyAgentHistory(db: DbInstance, targetId: string, messages: readonly AgentMessage[]): void {
  const insert = db.prepare(`INSERT INTO agent_messages
    (id, conversation_id, role, content, attachment_ids, context_refs, intent, created_at, source_message_id, source_delivery_status, remote_files, by_order, turn_origin, core_turn_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const message of messages) {
    insert.run(randomUUID(), targetId, message.role, message.content,
      JSON.stringify(message.attachment_ids), JSON.stringify(message.context_refs),
      JSON.stringify(message.intents), message.created_at, message.id, message.delivery_status ?? null, message.remote_files ? JSON.stringify(message.remote_files) : null, message.by_order ?? null, message.turn_origin ?? null, message.core_turn_id ?? null)
  }
}

export function listAgentMessages(db: DbInstance, conversationId: string): AgentMessage[] {
  return (
    db
      .prepare('SELECT * FROM agent_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId) as AgentMessageRaw[]
  ).map(mapMessage)
}

/** The last thing said in a conversation, by the person or by the agent. */
export function lastSaidId(db: DbInstance, conversationId: string): string | undefined {
  return db.prepare("SELECT id FROM agent_messages WHERE conversation_id = ? AND role <> 'system' ORDER BY created_at DESC, rowid DESC LIMIT 1").pluck().get(conversationId) as string | undefined
}

/** Whether the agent of a conversation said something after that message, or that message is not there. */
export function hasSaidAfter(db: DbInstance, conversationId: string, messageId: string): boolean {
  const seen = db.prepare('SELECT created_at AS at, rowid AS row FROM agent_messages WHERE id = ? AND conversation_id = ?').get(messageId, conversationId) as { at: string; row: number } | undefined
  return !seen || db.prepare("SELECT 1 FROM agent_messages WHERE conversation_id = ? AND role = 'assistant' AND (created_at > ? OR (created_at = ? AND rowid > ?)) LIMIT 1").get(conversationId, seen.at, seen.at, seen.row) !== undefined
}

/** The last things the agent of a conversation said, the newest first. */
export function lastSaidByAgent(db: DbInstance, conversationId: string, limit: number): string[] {
  return db.prepare("SELECT content FROM agent_messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC, rowid DESC LIMIT ?").pluck().all(conversationId, limit) as string[]
}

/**
 * Every `system`-role message in a conversation whose content satisfies
 * `predicate` (oldest first). The store stays payload-agnostic — callers own
 * the content parsing.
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
type MissionSearchSnippet = SearchSnippet

interface MissionSearchHit {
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

/** Any one character stands for an apostrophe, so that either finds the other. */
const likeQuery = (query: string): string => `%${typedMarks(query).replace(/[\\%_]/g, (c) => `\\${c}`).replace(/'/g, '_')}%`

function markedHit(row: { conversation_id: string; message_id: string; content: string }, query: string): ContentHitRow {
  const needle = typedMarks(query).toLowerCase(), at = typedMarks(row.content).toLowerCase().indexOf(needle)
  const marked = at < 0
    ? row.content
    : row.content.slice(0, at) + MARK_START + row.content.slice(at, at + needle.length) + MARK_END + row.content.slice(at + needle.length)
  return { conversation_id: row.conversation_id, message_id: row.message_id, marked }
}

function contentHitsSubstring(db: DbInstance, query: string, limit: number): ContentHitRow[] {
  const rows = db
    .prepare(
      `SELECT conversation_id, id AS message_id, content
       FROM agent_messages
       WHERE role IN ('user', 'assistant') AND content LIKE ? ESCAPE '\\'
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(likeQuery(query), FALLBACK_SCAN_ROWS) as Array<{ conversation_id: string; message_id: string; content: string }>
  const seen = new Set<string>()
  const hits: ContentHitRow[] = []
  for (const row of rows) {
    if (seen.has(row.conversation_id)) continue
    seen.add(row.conversation_id)
    hits.push(markedHit(row, query))
    if (hits.length >= limit) break
  }
  return hits
}

/** How many of the messages that are not in the index are read at a time: a few milliseconds of work. */
const LEFT_AT_A_TIME = 500

/** What is said in the messages that are not in the index yet, from the newest back, a few at a time. */
async function contentHitsLeft(db: DbInstance, query: string, limit: number, signal?: AbortSignal): Promise<ContentHitRow[]> {
  const hits = new Map<string, ContentHitRow>()
  let from = searchIndexLeft(db)
  while (from !== null && hits.size < limit) {
    const rows = db
      .prepare(
        `SELECT rowid AS at, conversation_id, id AS message_id,
                CASE WHEN role IN ('user', 'assistant') AND content LIKE ? ESCAPE '\\' THEN content END AS content
         FROM agent_messages WHERE rowid <= ? ORDER BY rowid DESC LIMIT ?`,
      )
      .all(likeQuery(query), from, LEFT_AT_A_TIME) as Array<{ at: number; conversation_id: string; message_id: string; content: string | null }>
    for (const { content, ...row } of rows) if (content !== null && !hits.has(row.conversation_id)) hits.set(row.conversation_id, markedHit({ ...row, content }, query))
    if (rows.length < LEFT_AT_A_TIME) break
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    if (signal?.aborted || !db.open) break
    // The ones that went into the index meanwhile are found there.
    const left = searchIndexLeft(db)
    from = left === null ? null : Math.min(left, rows[rows.length - 1].at - 1)
  }
  return [...hits.values()]
}

/**
 * Search missions by title and by the text of their user/assistant messages.
 * Returns at most `limit` conversations, one row each: title matches first
 * (newest first), then content matches by relevance. `system` rows (the
 * app-authored PR-decision envelopes) never match. An empty query yields [].
 * `left`: what was found out of the index, which goes after what is in it.
 */
export function searchAgentConversations(db: DbInstance, rawQuery: string, limit = MISSION_SEARCH_DEFAULT_LIMIT, left: ContentHitRow[] = []): MissionSearchHit[] {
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
    ? [...contentHitsFts(db, query, cap + titleHits.length), ...left]
    : contentHitsSubstring(db, query, cap + titleHits.length)
  const contentById = new Map<string, ContentHitRow>()
  for (const row of contentRows) if (!contentById.has(row.conversation_id)) contentById.set(row.conversation_id, row)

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
  for (const row of contentById.values()) {
    if (titleIds.has(row.conversation_id)) continue
    const conversation = byId.get(row.conversation_id)
    if (!conversation) continue
    results.push({ conversation, match: 'content', messageId: row.message_id, snippet: parseMarkedSnippet(windowMarked(row.marked)) })
    if (results.length >= cap) break
  }
  return results
}

/**
 * The same search, complete while the index is being made again too (`fillSearchIndex`): the messages that are not in it yet are read
 * one by one, which with a lot of them takes seconds, and the app goes on in between. `signal`: nobody waits for it any more.
 */
export async function searchMissions(db: DbInstance, rawQuery: string, limit = MISSION_SEARCH_DEFAULT_LIMIT, signal?: AbortSignal): Promise<MissionSearchHit[]> {
  const query = rawQuery.trim()
  // One that is too short for the index reads all of them anyway. Of the rest, no answer needs more: the missions found by their title may be there too.
  const left = [...query].length >= TRIGRAM_MIN_CHARS ? await contentHitsLeft(db, query, 2 * MISSION_SEARCH_MAX_LIMIT, signal) : []
  return signal?.aborted ? [] : searchAgentConversations(db, query, limit, left)
}
