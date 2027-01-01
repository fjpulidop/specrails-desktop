/**
 * The mission chat's app-global WebSocket handler (`agent_*` events, no
 * projectId filter): titles and context usage for the list, per-conversation
 * live turn state (what is being said and done, queue, receipts) and the rows
 * of every conversation, drawn on the ACTIVE thread only.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useSharedWebSocket } from '../../../../hooks/useSharedWebSocket'
import { FEATURE_AGENT_CHAT } from '../../../../lib/feature-flags'
import { notifyError } from '../../../../lib/notify-error'
import { isMissionOnScreen } from '../../../../lib/attention/mission-screen'
import { readWindowFocus } from '../../../../lib/attention/window-focus'
import type { AgentConversation, AgentContextUsage, AgentMessage } from '../../lib/agent-api'
import { isMissionUsage, type MissionUsage } from '../../lib/mission-usage'
import { latestReceipt, patchCachedTitle, withIntents } from '../../lib/agent-chat-transcript'
import { describeAgentError, describeAgentErrorToast, nextQueueSeq, type WsAgentMsg } from '../../lib/agent-chat-ws'
import type { ToolCallView } from '../../lib/tool-activity'
import type { AgentChatCore } from './useAgentChatCore'

/** Kinds that are not a message to read: the person's own action, a plan step, quiet lines of what goes on by itself. */
const QUIET_ROWS = new Set<unknown>(['session-summary', 'session-handoff', 'mission-plan', 'mission-healed', 'mission-auto-continue', 'rail-wait', 'turn-end'])
/** Failures that the conversation tells in a card of its own. */
const TOLD_IN_A_CARD = new Set<string | undefined>(['provider_limit', 'provider_unavailable'])
const sentFrom = ({ byOrder }: WsAgentMsg): Pick<AgentMessage, 'by_order'> => (byOrder ? { by_order: byOrder } : {})

export function useAgentWsEvents(core: AgentChatCore, opts: {
  handlerId: string
  fixedConversationId: string | undefined
  refreshConversations: () => Promise<void>
  setConversations: Dispatch<SetStateAction<AgentConversation[]>>
  markUnread: (conversationId: string) => void
  conversationChanged: (conversationId: string) => void
}) {
  const {
    setActive, setMessages, messagesRef, activeIdRef, liveStore, patchLive, appendRows,
    consumedQueueIdsRef, removedQueueIdsRef, inputReceiptsRef, inputMessageIdsRef, withReceipt,
    deliveredMessageIdsRef, conversationCacheRef, queueClearVersionRef, heardRowsRef,
  } = core
  const { handlerId, fixedConversationId, refreshConversations, setConversations, markUnread, conversationChanged } = opts
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const [projectRecoveryRevision, setProjectRecoveryRevision] = useState(0)

  // ── WebSocket: app-global agent_* events (no projectId filter) ──────────────
  useEffect(() => {
    if (!FEATURE_AGENT_CHAT) return
    const handler = (raw: unknown): void => {
      const msg = raw as WsAgentMsg
      if (!msg) return
      if (fixedConversationId && msg.conversationId && msg.conversationId !== fixedConversationId) return
      if (msg.type === 'desktop.project_recovered') {
        setProjectRecoveryRevision((revision) => revision + 1)
        return
      }
      if (typeof msg.type !== 'string' || !msg.type.startsWith('agent_')) return
      if (msg.type === 'agent_conversation_created') {
        void refreshConversations()
        return
      }
      // Something of it came from another computer, or it changed hands.
      if (msg.type === 'agent_conversation_changed') {
        if (msg.conversationId) conversationChanged(msg.conversationId)
        return
      }
      // Auto-title updates apply to the LIST (any conversation), not just the
      // active one — handle before the active-conversation filter.
      if (msg.type === 'agent_title' && msg.conversationId) {
        const title = (msg as { title?: string }).title ?? null
        setConversations((cs) => cs.map((c) => (c.id === msg.conversationId ? { ...c, title } : c)))
        setActive((a) => (a && a.id === msg.conversationId ? { ...a, title } : a))
        patchCachedTitle(conversationCacheRef.current, msg.conversationId, title)
        return
      }
      // Context snapshot of the mission's provider session (list + active, like titles).
      if (msg.type === 'agent_context_usage' && msg.conversationId) {
        const contextUsage = ((msg as { contextUsage?: AgentContextUsage | null }).contextUsage) ?? null
        setConversations((cs) => cs.map((c) => (c.id === msg.conversationId ? { ...c, contextUsage } : c)))
        setActive((a) => (a && a.id === msg.conversationId ? { ...a, contextUsage } : a))
        const cached = conversationCacheRef.current.get(msg.conversationId)
        if (cached) conversationCacheRef.current.set(msg.conversationId, { ...cached, conversation: { ...cached.conversation, contextUsage } })
        return
      }
      // Consumption by agent (coalesced by the server, at most one a second per mission).
      if (msg.type === 'agent_usage' && msg.conversationId) {
        const raw = (msg as { usage?: unknown }).usage
        const usage: MissionUsage | null = isMissionUsage(raw) ? raw : null
        setConversations((cs) => cs.map((c) => (c.id === msg.conversationId ? { ...c, usage } : c)))
        setActive((a) => (a && a.id === msg.conversationId ? { ...a, usage } : a))
        const cached = conversationCacheRef.current.get(msg.conversationId)
        if (cached) conversationCacheRef.current.set(msg.conversationId, { ...cached, conversation: { ...cached.conversation, usage } })
        return
      }
      // A card of this mission was decided somewhere else (another window, the phone).
      if (msg.type === 'agent_message_updated' && msg.conversationId) {
        const { messageId, intents } = msg as { messageId?: string; intents?: AgentMessage['intents'] }
        if (!messageId || !Array.isArray(intents)) return
        const patch = (messages: AgentMessage[]) => withIntents(messages, messageId, intents)
        const held = heardRowsRef.current.get(msg.conversationId)
        if (held) heardRowsRef.current.set(msg.conversationId, held.map(({ at, row }) => ({ at, row: patch([row])[0] })))
        const cached = conversationCacheRef.current.get(msg.conversationId)
        if (cached) conversationCacheRef.current.set(msg.conversationId, { ...cached, messages: patch(cached.messages) })
        if (msg.conversationId === activeIdRef.current) {
          messagesRef.current = patch(messagesRef.current)
          setMessages(patch)
        }
        return
      }
      const convId = msg.conversationId
      if (!convId) return
      liveStore.heard(convId)
      const isActive = convId === activeIdRef.current
      if (msg.type === 'agent_input_receipt') {
        if (msg.receipt !== 'received' && msg.receipt !== 'read') return
        const queueKey = `${convId}:q:${msg.queueId}`
        const messageId = msg.messageId ?? inputMessageIdsRef.current.get(queueKey)
        if (msg.queueId) inputReceiptsRef.current.set(queueKey, latestReceipt(inputReceiptsRef.current.get(queueKey), msg.receipt)!)
        if (messageId) {
          const key = `${convId}:m:${messageId}`
          inputReceiptsRef.current.set(key, latestReceipt(inputReceiptsRef.current.get(key), msg.receipt)!)
          const rows = isActive ? messagesRef.current : (heardRowsRef.current.get(convId) ?? []).map(({ row }) => row)
          const existing = rows.find((row) => row.id === messageId)
          if (existing) appendRows(convId, [withReceipt(existing)])
        }
        patchLive(convId, (previous) => ({ ...previous, queued: previous.queued.map((item) => item.queueId === msg.queueId
          ? { ...item, deliveryReceipt: latestReceipt(item.deliveryReceipt, msg.receipt) } : item) }))
      } else if (msg.type === 'agent_live') {
        if (msg.live) liveStore.begin(convId, msg.timestamp ?? new Date().toISOString())
        else liveStore.end(convId, { at: msg.timestamp })
      } else if (msg.type === 'agent_stream') {
        if (!msg.turnId || !msg.messageId || !msg.startedAt) return
        markUnread(convId)
        liveStore.hearText(convId, { turnId: msg.turnId, origin: msg.origin ?? 'user', id: msg.messageId, startedAt: msg.startedAt, offset: msg.offset ?? 0, delta: msg.delta ?? '' })
      } else if (msg.type === 'agent_tool' || msg.type === 'agent_tool_result') {
        if (!msg.turnId || !msg.toolId) return
        if (!msg.workId || !msg.work) { liveStore.hearCallComing(convId); return }
        const call: Partial<ToolCallView> & { id: string } = msg.type === 'agent_tool'
          ? {
              id: msg.toolId, tool: msg.tool ?? 'tool',
              ...(msg.do && msg.do !== 'plan' ? { do: msg.do } : {}),
              ...(msg.input ? { input: msg.input } : {}),
              ...(msg.detail ? { detail: msg.detail, ...(msg.detailTruncated ? { detailTruncated: true } : {}) } : {}),
              ...(msg.timestamp ? { at: msg.timestamp } : {}),
            }
          : { id: msg.toolId, output: msg.output ?? '', ...(msg.isError ? { isError: true } : {}), ...(msg.timestamp ? { doneAt: msg.timestamp } : {}) }
        // A call that only moves the plan has its own place on the screen: it only separates what is said.
        liveStore.hearCall(convId, { turnId: msg.turnId, origin: msg.origin ?? 'user', id: msg.workId, startedAt: msg.work.startedAt, work: msg.work, call: msg.do === 'plan' ? null : call })
      } else if (msg.type === 'agent_message') {
        if (!msg.message) return
        if (msg.message.role === 'assistant') markUnread(convId)
        appendRows(convId, [withReceipt(msg.message)])
        liveStore.hearRow(convId, msg.message)
      } else if (msg.type === 'agent_turn_started') {
        // The agent goes on by itself after its sub-agents ended, or runs what was said to it meanwhile.
        if (msg.turnId) liveStore.beginBackground(convId, { id: msg.turnId, origin: msg.origin ?? 'system', startedAt: msg.timestamp ?? new Date().toISOString() })
      } else if (msg.type === 'agent_turn_done') {
        markUnread(convId)
        if (msg.turnId) liveStore.endBackground(convId, msg.turnId)
      } else if (msg.type === 'agent_session_notice') {
        if (msg.code === 'provider.retrying') liveStore.hearRetrying(convId)
      } else if (msg.type === 'agent_done') {
        markUnread(convId)
        // The messages that wait stay: the turn of the next one is about to begin (`agent_dequeued` follows).
        liveStore.end(convId, { turnId: msg.coreTurnId, at: msg.timestamp })
      } else if (msg.type === 'agent_error') {
        liveStore.end(convId, { at: msg.timestamp })
        // A rail that waits says it in its own place: nobody is called for each try, and nothing is added for it.
        if (msg.waits) return
        markUnread(convId)
        if (!fixedConversationId) {
          void readWindowFocus().then((focus) => {
            if (isMissionOnScreen(convId, focus)) return
            const { title, detail } = describeAgentErrorToast(msg)
            notifyError(title, { detail })
          })
        }
        // The conversation says it itself, in a row of its own or in a card; a failure that left no row is said only here.
        if (isActive && !msg.stored && !TOLD_IN_A_CARD.has(msg.code)) {
          setMessages((m) => [
            ...m,
            { id: `err-${Date.now()}`, conversation_id: convId, role: 'assistant', content: `⚠️ ${describeAgentError(msg)}`, client_after_id: m[m.length - 1]?.id ?? null, created_at: new Date().toISOString() },
          ])
        }
      } else if (msg.type === 'agent_queued') {
        // Dedupe by queueId: the sending window already parked its own chip.
        if (msg.queueId && consumedQueueIdsRef.current.has(msg.queueId)) return
        patchLive(convId, (p) => {
          const receipt = latestReceipt(msg.deliveryReceipt ?? msg.delivery_receipt, inputReceiptsRef.current.get(`${convId}:q:${msg.queueId}`))
          const item = { queueId: msg.queueId ?? `srv-${nextQueueSeq()}`, text: msg.text ?? '', contextRefs: msg.contextRefs, attachmentIds: msg.attachmentIds, deliveryMode: msg.deliveryMode, ...(msg.surface ? { surface: msg.surface } : {}), ...(receipt ? { deliveryReceipt: receipt } : {}), timestamp: msg.timestamp }
          if (msg.queueId && p.queued.some((q) => q.queueId === msg.queueId)) {
            return { ...p, queued: p.queued.map((q) => q.queueId === msg.queueId ? { ...q, ...item, deliveryReceipt: latestReceipt(q.deliveryReceipt, item.deliveryReceipt), deliveryMode: q.deliveryMode === 'steer' ? 'steer' : item.deliveryMode ?? q.deliveryMode, attachmentIds: item.attachmentIds ?? q.attachmentIds, contextRefs: item.contextRefs ?? q.contextRefs } : q) }
          }
          return {
            ...p,
            queued: [...p.queued, item],
          }
        })
      } else if (msg.type === 'agent_steered') {
        if (!msg.messageId) return
        if (deliveredMessageIdsRef.current.has(msg.messageId)) {
          if (msg.queueId) consumedQueueIdsRef.current.add(msg.queueId)
          patchLive(convId, (p) => ({ ...p, queued: p.queued.filter((q) => q.queueId !== msg.queueId) }))
          return
        }
        deliveredMessageIdsRef.current.add(msg.messageId)
        if (msg.queueId) consumedQueueIdsRef.current.add(msg.queueId)
        inputMessageIdsRef.current.set(`${convId}:q:${msg.queueId}`, msg.messageId)
        const receipt = latestReceipt(msg.delivery_receipt ?? msg.deliveryReceipt, inputReceiptsRef.current.get(`${convId}:q:${msg.queueId}`))
        appendRows(convId, [withReceipt({ id: msg.messageId, conversation_id: convId, role: 'user', content: msg.text ?? '', ...sentFrom(msg), context_refs: msg.contextRefs ?? [], attachment_ids: msg.attachmentIds ?? [], ...(msg.queueId ? { queue_id: msg.queueId } : {}), delivery_status: msg.deliveryStatus ?? 'delivered', ...(receipt ? { delivery_receipt: receipt } : {}), created_at: msg.timestamp ?? new Date().toISOString() })])
        // The turn goes on: what it was saying stops here, and is seen whole.
        liveStore.showAll(convId)
        patchLive(convId, (p) => ({ ...p, queued: p.queued.filter((q) => q.queueId !== msg.queueId) }))
      } else if (msg.type === 'agent_dequeued' || msg.type === 'agent_input_started') {
        if (isActive && msg.queueId) {
          messagesRef.current = messagesRef.current.filter(row => row.id !== `local-u-${msg.queueId}`)
          setMessages(current => current.filter(row => row.id !== `local-u-${msg.queueId}`))
        }
        // The queued message's turn starts now: chip → real user bubble.
        if (msg.queueId && consumedQueueIdsRef.current.has(msg.queueId)) return
        if (msg.queueId) consumedQueueIdsRef.current.add(msg.queueId)
        // What waited goes when the turn before it is over, whether or not its end was heard.
        if (msg.type === 'agent_dequeued') liveStore.end(convId, { at: msg.timestamp })
        liveStore.begin(convId, msg.timestamp ?? new Date().toISOString())
        patchLive(convId, (p) => ({ ...p, queued: msg.queueId ? p.queued.filter((q) => q.queueId !== msg.queueId) : p.queued.slice(1) }))
        if (msg.text) {
          if (msg.messageId) inputMessageIdsRef.current.set(`${convId}:q:${msg.queueId}`, msg.messageId)
          const receipt = latestReceipt(msg.delivery_receipt ?? msg.deliveryReceipt, inputReceiptsRef.current.get(`${convId}:q:${msg.queueId}`))
          appendRows(convId, [
            withReceipt({
              id: msg.messageId ?? `local-u-${Date.now()}`,
              conversation_id: convId,
              role: 'user',
              content: msg.text!,
              context_refs: msg.contextRefs ?? [],
              attachment_ids: msg.attachmentIds ?? [],
              ...(msg.queueId ? { queue_id: msg.queueId } : {}),
              ...(msg.messageId ? { delivery_status: 'delivered' as const } : {}),
              ...(receipt ? { delivery_receipt: receipt } : {}),
              ...((msg as { surface?: unknown }).surface === 'mcp' ? { surface: 'mcp' as const } : {}),
              ...sentFrom(msg),
              created_at: msg.timestamp ?? new Date().toISOString(),
            }),
          ])
        }
      } else if (msg.type === 'agent_queue_cleared') {
        queueClearVersionRef.current.set(convId, (queueClearVersionRef.current.get(convId) ?? 0) + 1)
        if (msg.messages?.length) appendRows(convId, msg.messages)
        patchLive(convId, (p) => ({ ...p, queued: [] }))
      } else if (msg.type === 'agent_queue_removed') {
        if (!msg.queueId) return
        consumedQueueIdsRef.current.add(msg.queueId)
        removedQueueIdsRef.current.add(msg.queueId)
        patchLive(convId, (p) => ({ ...p, queued: p.queued.filter((item) => item.queueId !== msg.queueId) }))
      } else if (msg.type === 'agent_queue_edited') {
        // A queued chip was edited in place (this window or another) — update
        // its text; the editing window's optimistic update makes this a no-op.
        patchLive(convId, (p) => ({
          ...p,
          queued: p.queued.map((q) => (
            msg.queueId && q.queueId === msg.queueId
              ? { ...q, text: msg.text ?? q.text, contextRefs: msg.contextRefs ?? q.contextRefs, deliveryMode: msg.deliveryMode ?? q.deliveryMode, surface: msg.surface === undefined ? q.surface : msg.surface }
              : q
          )),
        }))
      } else if (msg.type === 'agent_system_row') {
        // A row re-sent with a known id was updated in place (a card filling in as its work goes on).
        const { type: _t, conversationId: _c, messageId, timestamp, ...row } = msg as unknown as { type: string; conversationId: string; messageId: string; timestamp: string } & Record<string, unknown>
        if (!QUIET_ROWS.has(row.kind)) markUnread(convId)
        if (typeof messageId !== 'string') return
        const systemRow: AgentMessage = { id: messageId, conversation_id: convId, role: 'system', content: JSON.stringify(row), ...(typeof row.turnId === 'string' ? { core_turn_id: row.turnId } : {}), created_at: typeof timestamp === 'string' ? timestamp : new Date().toISOString() }
        appendRows(convId, [systemRow])
        liveStore.hearRow(convId, systemRow)
      }
    }
    registerHandler(handlerId, handler)
    return () => unregisterHandler(handlerId)
  }, [registerHandler, unregisterHandler, patchLive, appendRows, liveStore, markUnread, refreshConversations, handlerId, fixedConversationId])

  return { projectRecoveryRevision }
}
