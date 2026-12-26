/**
 * The mission chat's WebSocket `agent_*` frame shape, the window-wide counter
 * of queue ids, and how a turn failure reads for the person: known Core
 * failures localized, others keep the server's own text.
 */
import i18n from '../../../lib/i18n'
import type { AgentAttachment, AgentContextReference, AgentDeliveryReceipt, AgentMessage } from './agent-api'
import type { TurnWork, WorkKind } from './turn-work'

/**
 * Known Core turn failures, matched on Core's own (English) wording, read in
 * the person's language. Order matters: the tool variant contains the plain one.
 */
const KNOWN_TURN_ERRORS: ReadonlyArray<readonly [string, string]> = [
  ['A tool call produced no provider activity before the tool inactivity limit', 'agent:turnErrors.toolInactivity'],
  ['No provider activity before the inactivity limit', 'agent:turnErrors.providerInactivity'],
]

/** A Core failure the user can act on reads in their language; others keep the server text. */
/** Toast form of a turn failure: always a localized headline; the server's own text stays secondary. */
export function describeAgentErrorToast(msg: Pick<WsAgentMsg, 'error' | 'code' | 'provider'>): { title: string; detail?: string } {
  const explained = msg.code === 'policy_unenforceable' || (!!msg.error && KNOWN_TURN_ERRORS.some(([text]) => msg.error!.includes(text)))
  return explained ? { title: describeAgentError(msg) } : { title: i18n.t('agent:turnErrors.generic'), detail: msg.error || undefined }
}

export function describeAgentError(msg: Pick<WsAgentMsg, 'error' | 'code' | 'provider'>): string {
  if (msg.code === 'policy_unenforceable') {
    const provider = msg.provider ? msg.provider.charAt(0).toUpperCase() + msg.provider.slice(1) : ''
    return i18n.t('agent:subagents.policyUnenforceable', { provider })
  }
  const known = msg.error ? KNOWN_TURN_ERRORS.find(([text]) => msg.error!.includes(text)) : undefined
  if (known) return i18n.t(known[1])
  return msg.error || i18n.t('agent:turnErrors.generic')
}

export interface WsAgentMsg {
  type: string
  conversationId?: string
  /** `agent_stream`: more of what `messageId` says, from `offset` on. */
  delta?: string
  offset?: number
  /** `agent_stream`, when the text shows one more picture: the files of the ones that it shows by then. */
  attachments?: AgentAttachment[]
  /** When that piece began. */
  startedAt?: string
  /** `agent_message`: the row of a piece, or of a group of calls that was written again. */
  message?: AgentMessage
  /** `agent_tool`, `agent_tool_result`: the group the call is in, as it is now. Without it, the call is being written. */
  workId?: string
  work?: TurnWork
  do?: WorkKind | 'plan'
  /** `agent_error`: the conversation says it in a row of its own. */
  stored?: boolean
  /** `agent_live`: a turn of the person's runs, or it is over. */
  live?: boolean
  fullText?: string
  /** Core session turn a user turn settled (agent_done). */
  coreTurnId?: string
  error?: string
  /** Known failure the client explains in the user's language. */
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
