/**
 * Pure transcript helpers of the mission chat: delivery receipt ordering,
 * merging WS/HTTP rows, keeping optimistic rows across a revalidation, and the
 * small revisit cache of conversation snapshots.
 */
import { parseTimestampMs } from '../../../lib/relative-time'
import type { getAgentConversation, AgentDeliveryReceipt, AgentMessage } from './agent-api'

const receiptRank = { sending: 0, sent: 1, received: 2, read: 3 }
export function latestReceipt(a?: AgentDeliveryReceipt, b?: AgentDeliveryReceipt): AgentDeliveryReceipt | undefined {
  return !a ? b : !b || receiptRank[a] >= receiptRank[b] ? a : b
}

/**
 * What is known of each row stays, with what comes about it on top; a new row goes where its
 * time says, and a message that has its row leaves the bubble that it had on its way.
 */
export function mergeTranscriptRows(current: AgentMessage[], incoming: AgentMessage[]): AgentMessage[] {
  const saved = new Set(incoming.map((row) => row.queue_id && `local-u-${row.queue_id}`))
  const rows = current.filter((row) => !saved.has(row.id))
  for (const message of incoming) {
    const index = rows.findIndex((row) => row.id === message.id)
    if (index >= 0) {
      const receipt = latestReceipt(rows[index].delivery_receipt, message.delivery_receipt)
      rows[index] = { ...rows[index], ...message, ...(receipt ? { delivery_receipt: receipt } : {}) }
      continue
    }
    const at = parseTimestampMs(message.created_at)
    let place = rows.length
    while (place > 0 && parseTimestampMs(rows[place - 1].created_at) > at) place--
    rows.splice(place, 0, message)
  }
  return rows
}

/** Rows heard of each mission, with the moment they came at (`LiveStore.mark`). */
export type HeardRows = Map<string, Array<{ at: number; row: AgentMessage }>>
const MAX_HEARD = 500

export function hearRows(heard: HeardRows, id: string, rows: readonly AgentMessage[], at: number): void {
  heard.set(id, [...(heard.get(id) ?? []), ...rows.map((row) => ({ at, row }))].slice(-MAX_HEARD))
}

/** What an answer that was asked for at `asked` can be missing. */
export function rowsHeardSince(heard: HeardRows, id: string, asked: number): AgentMessage[] {
  return (heard.get(id) ?? []).filter(({ at }) => at > asked).map(({ row }) => row)
}

export type ConversationSnapshot = Awaited<ReturnType<typeof getAgentConversation>>
/** `asked`: when it was asked for; what was heard after it goes on top (`rowsHeardSince`). */
export type CachedConversation = ConversationSnapshot & { asked: number }

/**
 * Optimistic rows the server has not echoed yet (`local-u-<queueId>` user bubbles, `err-`
 * failure notes). A background revalidation replaces the transcript with the
 * persisted one; these must survive it — unless the snapshot already carries
 * the persisted copy of the same user message. That copy is recognised by id only:
 * the bubble's own id, the persisted row's `queue_id` (the id the client sent, which the
 * server stores with the message), or the server message id the send acknowledged
 * (`serverIdOf`). Never by content: a repeated "ok" is a different message.
 */
export function retainOptimisticRows(current: AgentMessage[], persisted: AgentMessage[], serverIdOf?: (queueId: string) => string | undefined): AgentMessage[] {
  return current.filter((message) => {
    if (message.id.startsWith('err-')) return !persisted.some((row) => row.id === message.id)
    if (!message.id.startsWith('local-u-')) return false
    const queueId = message.id.slice('local-u-'.length)
    const serverId = serverIdOf?.(queueId)
    return !persisted.some((row) => row.id === message.id || row.queue_id === queueId || (serverId !== undefined && row.id === serverId))
  })
}

/**
 * Put retained optimistic rows back on a persisted transcript. A row that remembers the row
 * before it (`client_after_id`, set on `err-` notes) goes right after it; the rest append.
 */
export function placeOptimisticRows(base: AgentMessage[], optimistic: AgentMessage[]): AgentMessage[] {
  const rows = [...base]
  const placed = new Set<string>()
  // An anchor on an optimistic bubble (`local-u-<queueId>`) follows it to its saved row once the send is acknowledged.
  const anchorId = (id: string): string => {
    if (!id.startsWith('local-u-')) return id
    const queueId = id.slice('local-u-'.length)
    return rows.find((row) => row.queue_id === queueId)?.id ?? id
  }
  for (const message of optimistic) {
    const anchor = message.client_after_id ? anchorId(message.client_after_id) : null
    let index = anchor ? rows.findIndex((row) => row.id === anchor) : -1
    if (index >= 0) {
      while (index + 1 < rows.length && placed.has(rows[index + 1].id)) index++
      rows.splice(index + 1, 0, message)
    } else rows.push(message)
    placed.add(message.id)
  }
  return rows
}

/** A message's decisions as they now stand (taken in another window, or on the phone). */
export function withIntents(messages: AgentMessage[], messageId: string, intents: AgentMessage['intents']): AgentMessage[] {
  return messages.some((message) => message.id === messageId)
    ? messages.map((message) => (message.id === messageId ? { ...message, intents } : message))
    : messages
}

/**
 * What was read again, with every row that says the same being the same object as before, and
 * the same list when nothing differs: only what really changed is drawn again.
 */
export function keepingRows<Row extends { id: string }>(current: Row[], next: Row[]): Row[] {
  const before = new Map(current.map((row) => [row.id, row]))
  const rows = next.map((row) => {
    const held = before.get(row.id)
    return held && (held === row || JSON.stringify(held) === JSON.stringify(row)) ? held : row
  })
  return rows.length === current.length && rows.every((row, index) => row === current[index]) ? current : rows
}

/** A renamed mission must also read renamed when it is repainted from the revisit cache. */
export function patchCachedTitle(cache: Map<string, CachedConversation>, id: string, title: string | null): void {
  const cached = cache.get(id)
  if (cached) cache.set(id, { ...cached, conversation: { ...cached.conversation, title } })
}

/** A read in flight, with the moment it was asked at, and with what had arrived from other computers. */
export interface InflightSnapshot { promise: Promise<ConversationSnapshot>; asked: number; archiveVersion: number; changeVersion: number }

/** Revisit cache size: a transcript is the heavy part, a dozen missions is plenty. */
const CONVERSATION_CACHE_LIMIT = 12
export function cacheConversation(cache: Map<string, CachedConversation>, id: string, snapshot: CachedConversation): void {
  cache.delete(id) // re-insert as most recent
  cache.set(id, snapshot)
  while (cache.size > CONVERSATION_CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
}
