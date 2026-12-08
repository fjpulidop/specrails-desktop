import { StringDecoder } from 'node:string_decoder'
import type { DbInstance } from '../../../db'
import { attachmentManager } from '../../../attachment-manager'
import { getAgentConversation } from '../../agents/runtime/agent-store'

/**
 * A mission as the Companion (the phone) renders it: the conversation screen's
 * own wire contract, shared by the legacy REST route (server/mobile) and the
 * MCP v2 `specrails_missions(get|list, options.view:"mobile")` so the two can
 * never drift. Explicit DTOs: provider session ids, attachment paths, tool
 * inputs and arbitrary context metadata never cross.
 */

/** What a message's attachment looks like to the phone: no stored name or path. */
export interface MobileAttachmentView { id: string; name: string; mimeType: string; size: number }
export type MobileAttachmentLookup = (attachmentId: string) => MobileAttachmentView | null

const ID = /^[A-Za-z0-9_-]{1,160}$/
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const pick = (value: unknown, keys: string[]) => Object.fromEntries(Object.entries(record(value)).filter(([key]) => keys.includes(key)))

/** Missions one phone list shows at most (the newest first). */
export const MOBILE_MISSION_LIST_MAX = 200

/** A conversation's attachment, as the phone may see it, or null when unknown. */
export function mobileAttachmentView(conversationId: string, attachmentId: string): MobileAttachmentView | null {
  if (!ID.test(attachmentId)) return null
  try {
    const meta = attachmentManager.getAgentMeta(conversationId, attachmentId)
    if (!meta) return null
    return { id: meta.id, name: String(meta.filename).split(/[\\/]/).pop() ?? '', mimeType: meta.mimeType, size: meta.size }
  } catch { return null }
}

/** The conversation's header as the phone shows it (engine, permission level, the context ring). */
export function conversationView(value: unknown) {
  // How full the provider session's context window is (the phone's context
  // ring): the provider's own numbers, nothing else of the session.
  const usage = record(record(value).contextUsage)
  const contextUsage = Object.keys(usage).length ? pick(usage, ['usedTokens', 'windowTokens', 'percent', 'compacted', 'measuredAt']) : null
  return { ...pick(value, ['id', 'title', 'provider', 'model', 'pinned_project_id', 'tier_level', 'reasoning_effort', 'created_at', 'updated_at']), ...(contextUsage ? { contextUsage } : {}) }
}

/** A user turn the SERVER wrote (Desktop shows it as a muted chip, never a
 *  bubble): the Intent's opening turn, a Back-to-Intent turn, or a run-failure
 *  briefing. Only that kind crosses; the reference's metadata does not. */
export function automaticTurnOf(message: unknown): 'opening' | 'automatic' | 'briefing' | undefined {
  if (record(message).role !== 'user') return undefined
  const refs = Array.isArray(record(message).context_refs) ? record(message).context_refs as unknown[] : []
  const ref = refs.map(record).find(value => value.kind === 'system-briefing')
  if (!ref) return undefined
  if (record(ref.metadata).automatic !== true) return 'briefing'
  return typeof ref.id === 'string' && ref.id.startsWith('flow-opening:') ? 'opening' : 'automatic'
}

/** Explicit mobile DTO of `GET /api/agent/conversations/:id` (its raw body):
 * the last 200 messages with receipts, automatic turns, intents, attachments
 * and cards, the queue and the live reply, within one shared text budget. */
export function missionSnapshot(value: unknown, attachmentOf: MobileAttachmentLookup = () => null) {
  const data = record(value)
  const messages = Array.isArray(data.messages) ? data.messages : []
  // Shared UTF-8 budget for all text, with pending inputs and the current
  // response reserved first. Metadata is bounded separately by row counts.
  let remaining = 480_000
  let truncated = messages.length > 200
  const take = (raw: string, maximum: number) => {
    const bytes = Buffer.from(raw)
    const budget = Math.min(remaining, maximum)
    const text = bytes.length <= budget ? raw : new StringDecoder('utf8').write(bytes.subarray(0, budget))
    remaining -= Buffer.byteLength(text)
    if (text.length < raw.length) truncated = true
    return text
  }
  const live = record(data.live), liveRaw = String(live.streamingText ?? '')
  const streamingText = take(liveRaw, 80_000)
  const pending = Array.isArray(data.pendingMessages) ? data.pendingMessages : []
  const pendingMessages = pending.slice(0, 50).map(value => {
    const raw = String(record(value).text ?? ''), text = take(raw, 4_000)
    return { ...pick(value, ['queueId', 'deliveryMode', 'timestamp']), text, textTruncated: text.length < raw.length }
  })
  const bounded: Record<string, unknown>[] = []
  for (const message of messages.slice(-200).reverse()) {
    const raw = String(record(message).content ?? '')
    let card: Record<string, unknown> | undefined
    if (record(message).role === 'system') {
      try {
        const parsed = record(JSON.parse(raw))
        // Intent boundaries (entered, paused, resumed, left): the phone shows them as system lines.
        if (parsed.kind === 'flow-boundary') card = pick(parsed, ['kind', 'event', 'reason', 'branch', 'at'])
        else if (parsed.kind === 'pr_decision') card = { ...pick(parsed, ['kind', 'prDeliveryId', 'railIndex', 'ticketIds', 'decision', 'implementationOutcome', 'deliveryOutcome', 'prNumber', 'railName', 'phase', 'statusDetail', 'baseBranch']), runIds: (Array.isArray(parsed.runIds) ? parsed.runIds : []).filter(id => typeof id === 'string' && ID.test(id)).slice(0, 30), runtime: pick(parsed.runtime, ['status', 'currentStep', 'pendingApproval']), repositoryDeliveries: (Array.isArray(parsed.repositoryDeliveries) ? parsed.repositoryDeliveries : []).slice(0, 30).map(value => pick(value, ['repositoryId', 'repositoryName', 'decision'])) }
      } catch { /* Non-card system rows do not expose internal provider payloads. */ }
    }
    if (remaining === 0) { truncated = true; break }
    const content = record(message).role === 'system' ? '' : take(raw, 40_000)
    const attachments = (Array.isArray(record(message).attachment_ids) ? record(message).attachment_ids as unknown[] : [])
      .filter((id): id is string => typeof id === 'string').slice(0, 10)
      .map(attachmentOf).filter((view): view is MobileAttachmentView => view !== null)
    const automatic = automaticTurnOf(message)
    bounded.unshift({ ...pick(message, ['id', 'role', 'created_at', 'delivery_status', 'delivery_receipt']), content, ...(automatic ? { automatic } : {}), ...(attachments.length ? { attachments } : {}), intents: (Array.isArray(record(message).intents) ? record(message).intents as unknown[] : []).slice(0, 30).map(value => pick(value, ['kind', 'proposalIndex', 'status', 'railIndex', 'runIds'])), ...(card ? { card } : {}) })
  }
  // A branch: where it came from, and the copied turn the new conversation
  // starts after (its own id here: copies keep their source's id apart).
  const fork = record(record(data.conversation).forkSource)
  const forkedAfter = typeof fork.messageId === 'string'
    ? messages.map(record).find(message => message.source_message_id === fork.messageId)?.id
    : undefined
  const forkedFrom = typeof fork.conversationId === 'string'
    ? { mission: fork.conversationId, title: typeof fork.title === 'string' ? fork.title : null, after: typeof forkedAfter === 'string' ? forkedAfter : null }
    : null
  return { conversation: conversationView(data.conversation), ...(forkedFrom ? { forkedFrom } : {}), messages: bounded, truncated,
    pendingMessages, pendingTruncated: pending.length > 50,
    live: { ...pick(live, ['isStreaming', 'startedAt']), streamingText, textTruncated: streamingText.length < liveRaw.length } }
}

/**
 * A project's missions as the phone lists them, newest first: the project is
 * queried before the limit, so an active project never disappears behind
 * another project's recent conversations. `running`: the conversations with a
 * turn in flight (`/api/agent/active-turns`).
 */
export function mobileMissionList(db: DbInstance, projectId: string, limit: number, running: ReadonlySet<string>): { conversations: Array<Record<string, unknown>>; truncated: boolean } {
  const rows = db.prepare('SELECT id FROM agent_conversations WHERE pinned_project_id = ? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT ?').all(projectId, limit + 1) as Array<{ id: string }>
  return {
    conversations: rows.slice(0, limit).map(row => ({ ...conversationView(getAgentConversation(db, row.id)), isStreaming: running.has(row.id) })),
    truncated: rows.length > limit,
  }
}
