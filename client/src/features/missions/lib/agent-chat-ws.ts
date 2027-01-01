/**
 * The mission chat's WebSocket `agent_*` frame shape, the window-wide counter
 * of queue ids, and how a turn that failed is told outside its own row.
 */
import i18n from '../../../lib/i18n'
import type { AgentContextReference, AgentDeliveryReceipt, AgentMessage } from './agent-api'
import { endWords, type TurnEnd, type TurnWork, type WorkKind } from './turn-work'

type Failure = Pick<WsAgentMsg, 'error' | 'code' | 'provider'>

/** Toast form of a turn failure: why, in the person's language; the words of its provider only when nothing more is known. */
export function describeAgentErrorToast({ error, code = 'other', provider }: Failure): { title: string; detail?: string } {
  const t = i18n.getFixedT(null, 'agent') as unknown as Parameters<typeof endWords>[1]
  const title = endWords({ code, provider }, t)
  return error && title === t('turnErrors.generic') ? { title, detail: error } : { title }
}

/** The row that says it, for one that the server could not write in the conversation. */
export function rowOfFailure(conversationId: string, { error, code = 'other', provider }: Failure, at: string): AgentMessage {
  const end: TurnEnd = { kind: 'turn-end', turnId: '', status: 'failed', code, ...(provider ? { provider } : {}), ...(error ? { detail: error } : {}) }
  return { id: `err-${Date.now()}`, conversation_id: conversationId, role: 'system', content: JSON.stringify(end), created_at: at }
}

export interface WsAgentMsg {
  /** `agent_error` of a rail that waits: why. It is tried again by itself, and nobody is called for it. */
  waits?: string
  type: string
  conversationId?: string
  /** `agent_stream`: more of what `messageId` says, from `offset` on. */
  delta?: string
  offset?: number
  /** `agent_stream`, when the text shows one more picture: the files of the ones that it shows by then. */
  attachments?: AgentMessage['attachments']
  /** When that piece began. */
  startedAt?: string
  /** `agent_message`: the row of a piece, or of a group of calls that was written again. */
  message?: AgentMessage
  /** `agent_tool`, `agent_tool_result`: the group the call is in, as it is now. Without it, the call is being written. */
  workId?: string
  work?: TurnWork
  do?: WorkKind | 'plan'
  /** `agent_error`: the conversation says it in a row of its own, or in a card (a usage limit, a wait for the network). */
  stored?: boolean
  card?: boolean
  /** `agent_live`: a turn of the person's runs, or it is over. */
  live?: boolean
  fullText?: string
  /** Core session turn a user turn settled (agent_done). */
  coreTurnId?: string
  /** `agent_error`: what the provider said last. `code`: why, as a `turn-end` row says it. */
  error?: string
  code?: string
  provider?: string
  tool?: string
  input?: string
  /** The whole tool input as JSON when longer than `input` (newer servers). */
  detail?: string
  detailTruncated?: boolean
  toolId?: string
  output?: string
  isError?: boolean
  timestamp?: string
  queueId?: string | null
  text?: string
  contextRefs?: AgentContextReference[]
  attachmentIds?: string[]
  deliveryMode?: 'queue' | 'steer'
  deliveryStatus?: 'delivered' | 'interrupted'
  delivery_receipt?: AgentDeliveryReceipt
  deliveryReceipt?: AgentDeliveryReceipt
  receipt?: 'received' | 'read'
  messageId?: string
  messages?: AgentMessage[]
  /** The other computer, or the phone, the person wrote it on. */
  byOrder?: string
  /** `mcp`: an assistant outside the app worded it. */
  surface?: 'mcp' | null
  /** The turn it is of. */
  turnId?: string
  origin?: 'user' | 'subagent' | 'system'
}

let _queueSeq = 0
/** Window-wide counter for client-side queue ids. */
export const nextQueueSeq = (): number => _queueSeq++
