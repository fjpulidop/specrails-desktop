import { randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { addAgentMessage, listAgentMessages, type AgentMessage, type AgentMessageContextRef } from '../../agents/runtime/agent-store'

interface AgentInputOptions {
  model?: string
  attachmentIds?: string[]
  contextRefs?: AgentMessageContextRef[]
  deliveryMode?: 'queue' | 'steer'
  /** The person explicitly chose Interrupt (Intent): the steer cuts the running turn instead of waiting for the next tool boundary. */
  interrupt?: boolean
  /** Where the person wrote it: `mcp` = their own MCP client (no Specrails window in front of them). */
  surface?: 'mcp'
  /** Sent by another mission's in-app agent, not by the person (person-messages.ts never counts it as their yes). */
  byAgent?: boolean
  /** The person wrote it on this other computer, or phone, of theirs. */
  byOrder?: string
  /** They wrote it there before something that the agent said had reached them (person-messages.ts never counts it as their yes). */
  unseen?: boolean
  /** What the agent had said that this answers. */
  questionId?: string
}

/** Who worded a message, and where, when it was not the person writing here. */
export type WordedBy = Pick<AgentInputOptions, 'surface' | 'byAgent' | 'byOrder' | 'unseen'>

type AgentInputStatus = 'pending' | 'delivered' | 'cancelled' | 'interrupted'
type AgentInputDeliveryStatus = Exclude<AgentInputStatus, 'pending'>
type AgentInputReceipt = 'sent' | 'received' | 'read'
type AgentInputMessage = AgentMessage & { delivery_status: AgentInputDeliveryStatus; delivery_receipt?: AgentInputReceipt; queue_id?: string }
interface AgentInput {
  id: string
  conversationId: string
  queueId: string
  text: string
  options: AgentInputOptions
  status: AgentInputStatus
  receipt: AgentInputReceipt
  createdAt: string
  messageId: string | null
}
interface AgentInputSettlement { input: AgentInput; message: AgentInputMessage }
interface AgentInputReceiptUpdate { input: AgentInput; message?: AgentInputMessage }

interface RawInput {
  id: string
  conversation_id: string
  queue_id: string
  text: string
  options_json: string
  enqueue_payload: string
  status: AgentInputStatus
  receipt: AgentInputReceipt
  created_at: string
  message_id: string | null
}

export const MAX_PENDING_AGENT_INPUTS = 50
export class AgentInputConflictError extends Error {
  readonly code = 'agent_input_conflict'
  constructor() { super('This message ID was already used for different content.'); this.name = 'AgentInputConflictError' }
}
export class AgentInputLimitError extends Error {
  readonly code = 'agent_input_limit'
  constructor() { super(`A conversation can have at most ${MAX_PENDING_AGENT_INPUTS} pending messages.`); this.name = 'AgentInputLimitError' }
}

function mapInput(row: RawInput): AgentInput {
  return {
    id: row.id, conversationId: row.conversation_id, queueId: row.queue_id, text: row.text,
    options: JSON.parse(row.options_json) as AgentInputOptions,
    status: row.status, receipt: row.receipt, createdAt: row.created_at, messageId: row.message_id,
  }
}

/** Stable key ordering makes equivalent HTTP retries independent of JSON key order. */
function canonicalJson(value: unknown): string {
  const sort = (entry: unknown): unknown => Array.isArray(entry)
    ? entry.map(sort)
    : entry && typeof entry === 'object'
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sort(item)]))
      : entry
  return JSON.stringify(sort(value))
}

/** Whether what somebody sent under this key is in the mission: waiting in its queue, or said already. */
export const hasAgentInput = (db: DbInstance, conversationId: string, queueId: string): boolean => readRaw(db, conversationId, queueId) !== undefined
function readRaw(db: DbInstance, conversationId: string, queueId: string): RawInput | undefined {
  return db.prepare('SELECT * FROM agent_inputs WHERE conversation_id = ? AND queue_id = ?').get(conversationId, queueId) as RawInput | undefined
}

export function getAgentInput(db: DbInstance, conversationId: string, queueId: string): AgentInput | undefined {
  const row = readRaw(db, conversationId, queueId)
  return row ? mapInput(row) : undefined
}

export function enqueueAgentInput(db: DbInstance, input: {
  conversationId: string
  queueId?: string | null
  text: string
  options?: AgentInputOptions
}): { input: AgentInput; created: boolean } {
  const queueId = input.queueId ?? randomUUID()
  if (typeof queueId !== 'string' || queueId.trim().length === 0) throw new Error('A message ID must be a nonempty string.')
  if (typeof input.text !== 'string') throw new Error('A message must contain text.')
  if (input.options?.deliveryMode !== undefined && input.options.deliveryMode !== 'queue' && input.options.deliveryMode !== 'steer') {
    throw new Error('Message deliveryMode must be queue or steer.')
  }
  // Copy only the supported options. Persist arrays even when empty so absent
  // and explicitly empty metadata have the same idempotency semantics.
  const options = {
    ...(input.options?.model !== undefined ? { model: input.options.model } : {}),
    ...(input.options?.deliveryMode !== undefined ? { deliveryMode: input.options.deliveryMode } : {}),
    ...(input.options?.interrupt === true ? { interrupt: true } : {}),
    ...(input.options?.surface === 'mcp' ? { surface: 'mcp' as const } : {}),
    ...(input.options?.byAgent === true ? { byAgent: true } : {}),
    ...(input.options?.byOrder ? { byOrder: input.options.byOrder } : {}),
    ...(input.options?.unseen === true ? { unseen: true } : {}),
    ...(input.options?.questionId ? { questionId: input.options.questionId } : {}),
    attachmentIds: input.options?.attachmentIds ?? [], contextRefs: input.options?.contextRefs ?? [],
  }
  const optionsJson = canonicalJson(options)
  const payload = canonicalJson({ text: input.text, options })
  return db.transaction(() => {
    const existing = readRaw(db, input.conversationId, queueId)
    if (existing) {
      if (existing.enqueue_payload !== payload) throw new AgentInputConflictError()
      return { input: mapInput(existing), created: false }
    }
    const count = db.prepare("SELECT COUNT(*) AS n FROM agent_inputs WHERE conversation_id = ? AND status = 'pending'").get(input.conversationId) as { n: number }
    if (count.n >= MAX_PENDING_AGENT_INPUTS) throw new AgentInputLimitError()
    db.prepare(`INSERT INTO agent_inputs (id, conversation_id, queue_id, text, options_json, enqueue_payload)
      VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), input.conversationId, queueId, input.text, optionsJson, payload)
    return { input: mapInput(readRaw(db, input.conversationId, queueId)!), created: true }
  })()
}

/** Identical text sent again within this window is the same message (a double tap, a retried pick). */
const DUPLICATE_INPUT_WINDOW_SECONDS = 10

/**
 * The input this message repeats, if any: same conversation, same text, same
 * attachments and references, sent (pending or delivered) within the last
 * {@link DUPLICATE_INPUT_WINDOW_SECONDS} seconds. The caller returns its
 * queueId instead of admitting a second copy.
 */
export function findRecentDuplicateAgentInput(db: DbInstance, conversationId: string, input: { text: string; options?: Pick<AgentInputOptions, 'attachmentIds' | 'contextRefs' | 'questionId'> & WordedBy }): AgentInput | undefined {
  if (typeof input.text !== 'string' || !input.text.trim()) return undefined
  const rows = db.prepare(`SELECT * FROM agent_inputs WHERE conversation_id = ? AND text = ? AND status IN ('pending', 'delivered')
    AND created_at >= datetime('now', ?) ORDER BY rowid DESC LIMIT 5`).all(conversationId, input.text, `-${DUPLICATE_INPUT_WINDOW_SECONDS} seconds`) as RawInput[]
  // What the person says here is not what they sent from another computer, nor what an agent or an outside assistant wrote, though it says the same: not all of them can be a yes.
  // Nor is a yes to one question the yes to the next.
  const resources = (options: (Pick<AgentInputOptions, 'attachmentIds' | 'contextRefs' | 'questionId'> & WordedBy) | undefined) =>
    canonicalJson({ attachmentIds: options?.attachmentIds ?? [], contextRefs: options?.contextRefs ?? [], byOrder: options?.byOrder ?? null, unseen: options?.unseen === true, surface: options?.surface ?? null, byAgent: options?.byAgent === true, questionId: options?.questionId ?? null })
  const wanted = resources(input.options)
  const match = rows.find((row) => resources(JSON.parse(row.options_json) as AgentInputOptions) === wanted)
  return match ? mapInput(match) : undefined
}

export function listPendingAgentInputs(db: DbInstance, conversationId: string): AgentInput[] {
  return (db.prepare("SELECT * FROM agent_inputs WHERE conversation_id = ? AND status = 'pending' ORDER BY created_at, rowid").all(conversationId) as RawInput[]).map(mapInput)
}

/** Editing changes the pending intent, never its original HTTP dedup fingerprint. What it says from then on was worded by whoever edits it: nobody named, the person here. */
export function editPendingAgentInput(db: DbInstance, conversationId: string, queueId: string, text: string, by: WordedBy = {}): AgentInput | undefined {
  if (typeof text !== 'string') throw new Error('A message must contain text.')
  return db.transaction(() => {
    const row = readRaw(db, conversationId, queueId)
    if (!row || row.status !== 'pending') return undefined
    db.prepare("UPDATE agent_inputs SET text = ?, options_json = ? WHERE id = ? AND status = 'pending'").run(text, canonicalJson(wordedAgain(JSON.parse(row.options_json) as AgentInputOptions, by)), row.id)
    return getAgentInput(db, conversationId, queueId)
  })()
}
/** The options of a message whose words are somebody else's from now on. */
export function wordedAgain<Options extends WordedBy>(options: Options, by: WordedBy): Options {
  const { surface: _surface, byAgent: _byAgent, byOrder: _byOrder, unseen: _unseen, ...rest } = options
  return { ...rest, ...by } as Options
}

/** Promote pending input without rewriting its original HTTP identity. The
 * manager owns the synchronous in-flight claim and must reject a claimed row. */
export function steerPendingAgentInput(db: DbInstance, conversationId: string, queueId: string): AgentInput | undefined {
  return db.transaction(() => {
    const row = readRaw(db, conversationId, queueId)
    if (!row || row.status !== 'pending') return undefined
    const options: AgentInputOptions = { ...JSON.parse(row.options_json), deliveryMode: 'steer' }
    db.prepare("UPDATE agent_inputs SET options_json = ? WHERE id = ? AND status = 'pending'").run(canonicalJson(options), row.id)
    return getAgentInput(db, conversationId, queueId)
  })()
}

/** Removing a queue chip is an explicit deletion of unsent input. Keep its
 * dedup tombstone, but do not add the removed text to conversation history. */
export function deletePendingAgentInput(db: DbInstance, conversationId: string, queueId: string): boolean {
  return db.prepare("UPDATE agent_inputs SET status = 'cancelled' WHERE conversation_id = ? AND queue_id = ? AND status = 'pending'")
    .run(conversationId, queueId).changes > 0
}

const receiptOrder: Record<AgentInputReceipt, number> = { sent: 0, received: 1, read: 2 }

function validateReceipt(receipt: AgentInputReceipt): void {
  if (receipt !== 'sent' && receipt !== 'received' && receipt !== 'read') throw new Error('Message receipt must be sent, received or read.')
}

function latestReceipt(existing: AgentInputReceipt, incoming: AgentInputReceipt): AgentInputReceipt {
  return receiptOrder[incoming] > receiptOrder[existing] ? incoming : existing
}

/** The caller must hold a transaction while moving a pending row and user message together. */
function settleInput(db: DbInstance, row: RawInput, status: AgentInputDeliveryStatus, receipt = row.receipt): AgentInputSettlement {
  const options = JSON.parse(row.options_json) as AgentInputOptions
  const message = addAgentMessage(db, {
    conversationId: row.conversation_id, role: 'user', content: row.text,
    attachmentIds: options.attachmentIds, contextRefs: options.contextRefs, ...(options.byOrder ? { byOrder: options.byOrder } : {}),
  })
  const nextReceipt = latestReceipt(row.receipt, receipt)
  db.prepare("UPDATE agent_inputs SET status = ?, message_id = ?, receipt = ? WHERE id = ? AND status = 'pending'").run(status, message.id, nextReceipt, row.id)
  return {
    input: mapInput(readRaw(db, row.conversation_id, row.queue_id)!),
    message: { ...message, delivery_status: status, delivery_receipt: nextReceipt, queue_id: row.queue_id },
  }
}

/** Provider acknowledgements can arrive out of order or after a reconnect. Only
 * advance receipt state, retaining the same transcript identity and metadata. */
export function setAgentInputReceipt(db: DbInstance, conversationId: string, queueId: string, receipt: AgentInputReceipt): AgentInputReceiptUpdate | undefined {
  validateReceipt(receipt)
  return db.transaction(() => {
    const row = readRaw(db, conversationId, queueId)
    if (!row || (row.status !== 'pending' && row.status !== 'delivered')) return undefined
    const nextReceipt = latestReceipt(row.receipt, receipt)
    if (nextReceipt !== row.receipt) db.prepare('UPDATE agent_inputs SET receipt = ? WHERE id = ?').run(nextReceipt, row.id)
    const updated = { ...row, receipt: nextReceipt }
    const message = row.message_id ? listAgentMessages(db, conversationId).find((entry) => entry.id === row.message_id) : undefined
    return {
      input: mapInput(updated),
      ...(message ? { message: { ...message, delivery_status: row.status as AgentInputDeliveryStatus, delivery_receipt: nextReceipt, queue_id: row.queue_id } } : {}),
    }
  })()
}

export function deliverAgentInput(db: DbInstance, conversationId: string, queueId: string, receipt: AgentInputReceipt = 'received'): AgentInputMessage | undefined {
  validateReceipt(receipt)
  return db.transaction(() => {
    const row = readRaw(db, conversationId, queueId)
    if (!row) return undefined
    if (row.status === 'delivered') {
      return setAgentInputReceipt(db, conversationId, queueId, receipt)?.message
    }
    if (row.status !== 'pending') return undefined
    return settleInput(db, row, 'delivered', receipt).message
  })()
}

/** A native write whose acknowledgement was lost must not be replayed. */
export function interruptAgentInput(db: DbInstance, conversationId: string, queueId: string): AgentInputMessage | undefined {
  return db.transaction(() => {
    const row = readRaw(db, conversationId, queueId)
    if (!row || row.status !== 'pending') return undefined
    return settleInput(db, row, 'interrupted').message
  })()
}

function settlePending(db: DbInstance, status: 'cancelled' | 'interrupted', conversationId?: string): AgentInputSettlement[] {
  return db.transaction(() => {
    const rows = conversationId === undefined
      ? db.prepare("SELECT * FROM agent_inputs WHERE status = 'pending' ORDER BY created_at, rowid").all()
      : db.prepare("SELECT * FROM agent_inputs WHERE conversation_id = ? AND status = 'pending' ORDER BY created_at, rowid").all(conversationId)
    return (rows as RawInput[]).map((row) => settleInput(db, row, status))
  })()
}

export function cancelPendingAgentInputs(db: DbInstance, conversationId: string): AgentInputSettlement[] {
  return settlePending(db, 'cancelled', conversationId)
}

/** Conversations with input still pending (startup recovery). */
export function conversationsWithPendingInputs(db: DbInstance): string[] {
  return (db.prepare("SELECT DISTINCT conversation_id AS id FROM agent_inputs WHERE status = 'pending'").all() as Array<{ id: string }>).map((row) => row.id)
}

/** Startup preserves unsent messages for review; it never silently replays them. */
export function recoverPendingAgentInputs(db: DbInstance, conversationId?: string): AgentInputSettlement[] {
  return settlePending(db, 'interrupted', conversationId)
}

/**
 * Adds the delivery state and the client's own `queue_id` to persisted user rows. The
 * client matches its optimistic bubble to the saved row by that id, so a revalidation that
 * lands between the save and the send acknowledgement never shows the message twice.
 */
export function decorateAgentInputMessages<T extends AgentMessage>(db: DbInstance, messages: readonly T[]): Array<T & { delivery_status?: AgentInputDeliveryStatus; delivery_receipt?: AgentInputReceipt; queue_id?: string }> {
  if (messages.length === 0) return []
  const ids = messages.map((message) => message.id)
  const rows = db.prepare(`SELECT message_id, status, receipt, queue_id FROM agent_inputs
    WHERE message_id IN (SELECT value FROM json_each(?)) AND status <> 'pending'`).all(JSON.stringify(ids)) as Array<{ message_id: string; status: AgentInputDeliveryStatus; receipt: AgentInputReceipt; queue_id: string }>
  const statuses = new Map(rows.map((row) => [row.message_id, row]))
  return messages.map((message) => {
    const status = statuses.get(message.id)
    return status ? { ...message, delivery_status: status.status, delivery_receipt: status.receipt, queue_id: status.queue_id } : message
  })
}
