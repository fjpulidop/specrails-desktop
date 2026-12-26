/**
 * Shared core of the mission chat provider: the open conversation and its
 * transcript (state plus the refs WS handlers read synchronously), the live
 * turn store (its clock orders what is heard and what is read), the
 * per-conversation receipt/queue bookkeeping every other agent-chat hook
 * coordinates through, and the window-editability rule. Created once per
 * provider; the focused hooks receive it as `core`.
 */
import { useCallback, useRef, useState } from 'react'
import { createLiveStore, type AgentConvLive, type AgentQueuedItem } from '../../lib/live-store'
import { useMissionWindows } from '../MissionWindowsContext'
import { isMissionWindowRoute } from '../../lib/mission-windows'
import type { AgentConversation, AgentMessage, AgentDeliveryReceipt, AgentPendingMessage } from '../../lib/agent-api'
import { hearRows, latestReceipt, mergeTranscriptRows, type CachedConversation, type HeardRows, type InflightSnapshot } from '../../lib/agent-chat-transcript'
import { prefersReducedMotion } from '../../../../lib/a11y-prefs'

export function useAgentChatCore() {
  const missionWindows = useMissionWindows()
  const windowsRef = useRef(missionWindows)
  windowsRef.current = missionWindows
  const secondaryWindow = isMissionWindowRoute()
  const editable = (id?: string | null) => id ? windowsRef.current.isEditable(id) : !secondaryWindow

  const [active, setActive] = useState<AgentConversation | null>(null)
  const [messages, setMessages] = useState<AgentMessage[]>([])
  const metadataVersion = useRef(new Map<string, number>())
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  // Live turn state is PER CONVERSATION: agents keep working in the background,
  // so switching threads never drops what they are saying or doing, nor queued
  // messages. It lives in an external store (lib/live-store.ts), NOT in React
  // state: a word that arrives must not re-render this provider or its consumers.
  // Components subscribe to their own slice through hooks/useAgentLive.ts.
  const [liveStore] = useState(() => createLiveStore({ isMotionReduced: prefersReducedMotion }))

  const activeIdRef = useRef<string | null>(null)
  activeIdRef.current = active?.id ?? null
  // queueIds whose agent_dequeued already ran — send()'s race reconciliation
  // must never re-add a chip that was consumed while the POST was in flight.
  const consumedQueueIdsRef = useRef(new Set<string>())
  const removedQueueIdsRef = useRef(new Set<string>())
  const inputReceiptsRef = useRef(new Map<string, AgentDeliveryReceipt>())
  const inputMessageIdsRef = useRef(new Map<string, string>())
  const withReceipt = (row: AgentMessage): AgentMessage => {
    const receipt = latestReceipt(row.delivery_receipt, inputReceiptsRef.current.get(`${row.conversation_id}:m:${row.id}`))
    return receipt ? { ...row, delivery_receipt: receipt } : row
  }
  const withPendingReceipt = (conversationId: string, item: AgentQueuedItem): AgentQueuedItem => {
    const receipt = latestReceipt(item.deliveryReceipt, inputReceiptsRef.current.get(`${conversationId}:q:${item.queueId}`))
    return receipt ? { ...item, deliveryReceipt: receipt } : item
  }
  /** The messages that wait, as an answer has them, without the ones that have gone meanwhile. */
  const stillQueued = (conversationId: string, items: AgentPendingMessage[] | undefined): AgentQueuedItem[] | undefined =>
    items?.filter((item) => !consumedQueueIdsRef.current.has(item.queueId)).map((item) => withPendingReceipt(conversationId, item))
  const deliveredMessageIdsRef = useRef(new Set<string>())
  // Revisit cache (stale-while-revalidate, see loadConversation) and the reads in flight.
  const archiveVersionsRef = useRef(new Map<string, number>())
  // Bumped when something of a mission came from another computer, it changed hands or events of it may
  // have been missed: a read that started before is old, though no event of a turn says so.
  const changeVersionsRef = useRef(new Map<string, number>())
  const conversationCacheRef = useRef(new Map<string, CachedConversation>())
  const inflightConversationRef = useRef(new Map<string, InflightSnapshot>())
  const queueClearVersionRef = useRef(new Map<string, number>())
  const heardRowsRef = useRef<HeardRows>(new Map())
  const draftMaterializeRef = useRef<Promise<AgentConversation> | null>(null)
  // Bumped whenever the open mission's view is replaced (a load, a switch): a
  // resync that started for the previous view must not write over the new one.
  const viewVersionRef = useRef(0)
  const conversationLoadEpochRef = useRef(0)

  /** Update one conversation's live slice; a fully-idle slice drops its entry. */
  const patchLive = useCallback((id: string, fn: (prev: AgentConvLive) => AgentConvLive | null) => {
    liveStore.patch(id, fn)
  }, [liveStore])
  const activeRef = useRef(active)
  activeRef.current = active

  /** Another mission is the open one (null: none) from now, not from when it is drawn: what comes meanwhile is for it. */
  const openMission = useCallback((conversation: AgentConversation | null, rows: AgentMessage[] = []) => {
    activeRef.current = conversation
    activeIdRef.current = conversation?.id ?? null
    messagesRef.current = rows
    setActive(conversation)
    setMessages(rows)
  }, [])

  /** Rows on the open mission, each in its place. */
  const showRows = useCallback((rows: AgentMessage[]) => {
    messagesRef.current = mergeTranscriptRows(messagesRef.current, rows)
    setMessages((current) => mergeTranscriptRows(current, rows))
  }, [])
  /** Rows that came on their own: no read that was asked for before has them for sure. */
  const appendRows = useCallback((id: string, rows: AgentMessage[]) => {
    hearRows(heardRowsRef.current, id, rows, liveStore.mark())
    if (id === activeIdRef.current) showRows(rows)
  }, [liveStore, showRows])
  /** A row that has another place now, or none, leaves its mission: the open one, or what is kept of it for the way back. */
  const dropRow = useCallback((id: string, rowId: string) => {
    const without = (rows: AgentMessage[]) => rows.filter((row) => row.id !== rowId)
    if (id === activeIdRef.current) setMessages(without)
    const cached = conversationCacheRef.current.get(id)
    if (cached) conversationCacheRef.current.set(id, { ...cached, messages: without(cached.messages) })
  }, [])

  return {
    windowsRef, secondaryWindow, editable,
    active, setActive, messages, setMessages, messagesRef, metadataVersion, activeIdRef, activeRef,
    liveStore, patchLive, openMission, showRows, appendRows, dropRow,
    consumedQueueIdsRef, removedQueueIdsRef, inputReceiptsRef, inputMessageIdsRef, withReceipt, stillQueued,
    deliveredMessageIdsRef, archiveVersionsRef, changeVersionsRef, conversationCacheRef, inflightConversationRef,
    queueClearVersionRef, heardRowsRef, draftMaterializeRef, viewVersionRef, conversationLoadEpochRef,
  }
}

export type AgentChatCore = ReturnType<typeof useAgentChatCore>
