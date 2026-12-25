/**
 * Opening and reconciling the active mission. Stale-while-revalidate: the last
 * snapshot of every mission the person opened (or hovered) paints a revisit at
 * once; a fresh read reconciles right after. Only the transcript/identity is
 * cached: live turn state and the queue are owned by the WS stream and the
 * live store, which never go stale. Also the self-healing resync of the open
 * mission and the reconnect reconciliation of active turns.
 */
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { ApiResponseError } from '../../../../lib/api-response'
import { FEATURE_AGENT_CHAT } from '../../../../lib/feature-flags'
import { getAgentConversation, getAgentActiveTurns, type AgentConversation } from '../../lib/agent-api'
import {
  cacheConversation,
  keepingRows,
  mergeTranscriptRows,
  placeOptimisticRows,
  retainOptimisticRows,
  rowsHeardSince,
  type ConversationSnapshot,
  type InflightSnapshot,
} from '../../lib/agent-chat-transcript'
import { useConversationResync } from '../useConversationResync'
import type { AgentChatCore } from './useAgentChatCore'

export function useConversationLoader(core: AgentChatCore, opts: {
  fixedConversationId: string | undefined
  clearUnread: (conversationId: string) => void
  setConversations: Dispatch<SetStateAction<AgentConversation[]>>
}) {
  const {
    secondaryWindow, active, setActive, setMessages, messagesRef, metadataVersion, activeIdRef, activeRef,
    liveStore, showRows, inputMessageIdsRef, withReceipt, stillQueued, deliveredMessageIdsRef,
    archiveVersionsRef, changeVersionsRef, conversationCacheRef, inflightConversationRef, heardRowsRef,
    viewVersionRef, conversationLoadEpochRef,
  } = core
  const { fixedConversationId, clearUnread, setConversations } = opts
  /** What of other computers the open mission already shows (see `changeVersionsRef`). */
  const changeReadRef = useRef(new Map<string, number>())
  const shownIdRef = useRef<string | null>(null)
  useEffect(() => { shownIdRef.current = null }, [active?.id])

  /** An answer is right up to when it was asked for: what was heard after it goes on top. */
  const persistedRows = (id: string, snapshot: ConversationSnapshot, asked: number) =>
    mergeTranscriptRows(snapshot.messages, rowsHeardSince(heardRowsRef.current, id, asked)).map(withReceipt)
  const adoptLive = (id: string, { live, messages, pendingMessages }: ConversationSnapshot, asked: number): void =>
    liveStore.adopt(id, { live, rows: messages, queued: stillQueued(id, pendingMessages) }, asked)

  /** One GET per mission at a time: concurrent opens, hovers and focus syncs share it. */
  const startConversationSnapshot = useCallback((id: string): InflightSnapshot => {
    const pending = inflightConversationRef.current.get(id)
    if (pending) return pending
    const archiveVersion = archiveVersionsRef.current.get(id) ?? 0
    const changeVersion = changeVersionsRef.current.get(id) ?? 0
    const asked = liveStore.mark()
    const promise = getAgentConversation(id)
      .then((snapshot) => {
        if (archiveVersion === (archiveVersionsRef.current.get(id) ?? 0) && changeVersion === (changeVersionsRef.current.get(id) ?? 0)) cacheConversation(conversationCacheRef.current, id, { ...snapshot, asked })
        return snapshot
      })
      .finally(() => { if (inflightConversationRef.current.get(id) === entry) inflightConversationRef.current.delete(id) })
    const entry: InflightSnapshot = { promise, asked, archiveVersion, changeVersion }
    inflightConversationRef.current.set(id, entry)
    return entry
  }, [liveStore])

  const prefetchConversation = useCallback((id: string): void => {
    if (id === activeIdRef.current || fixedConversationId || secondaryWindow) return
    if (conversationCacheRef.current.has(id) || inflightConversationRef.current.has(id)) return
    void startConversationSnapshot(id).promise.catch(() => { /* a hover must never surface an error */ })
  }, [startConversationSnapshot, fixedConversationId, secondaryWindow])

  /** Paint a snapshot as the open mission: transcript and rows' receipts. */
  const showConversation = useCallback((id: string, snapshot: ConversationSnapshot, asked: number) => {
    viewVersionRef.current++
    const merged = persistedRows(id, snapshot, asked)
    // `shownIdRef` leads `active` by a render: a cached paint followed at once by
    // its revalidation must still see that this mission is the one on screen.
    const optimistic = (shownIdRef.current ?? activeRef.current?.id) === id ? retainOptimisticRows(messagesRef.current, merged, (queueId) => inputMessageIdsRef.current.get(`${id}:q:${queueId}`)) : []
    const msgs = optimistic.length ? placeOptimisticRows(merged, optimistic) : merged
    for (const message of msgs) if (message.delivery_status === 'delivered' || message.delivery_status === 'interrupted') deliveredMessageIdsRef.current.add(message.id)
    shownIdRef.current = id
    setActive(snapshot.conversation)
    messagesRef.current = msgs
    setMessages(msgs)
    clearUnread(id)
  }, [clearUnread])

  const loadConversation = useCallback(async (id: string, signal?: AbortSignal) => {
    const epoch = ++conversationLoadEpochRef.current
    // Invalidates a focus/reconnect resync for the previous view even when
    // navigation later returns to the same conversation (C1→C2→C1 ABA).
    viewVersionRef.current++
    // Leaving a mission: remember exactly what the person saw, for the way back.
    const leaving = activeRef.current
    if (leaving && leaving.id !== id) {
      cacheConversation(conversationCacheRef.current, leaving.id, { conversation: leaving, messages: messagesRef.current, asked: liveStore.mark() })
    }
    const cached = conversationCacheRef.current.get(id)
    const revalidate = async (): Promise<void> => {
      const request = startConversationSnapshot(id)
      const fetched = await request.promise
      if (signal?.aborted) throw new DOMException('Window transfer cancelled', 'AbortError')
      if (epoch !== conversationLoadEpochRef.current || request.archiveVersion !== (archiveVersionsRef.current.get(id) ?? 0)) {
        if (signal) throw new DOMException('The mission changed during restoration', 'AbortError')
        return
      }
      showConversation(id, fetched, request.asked)
      adoptLive(id, fetched, request.asked)
      changeReadRef.current.set(id, request.changeVersion)
      // Something came from another computer while this was on its way.
      if (request.changeVersion !== (changeVersionsRef.current.get(id) ?? 0)) await revalidate()
    }
    if (cached && !signal && leaving?.id !== id) {
      // A revisit paints from its snapshot and resolves; the fresh read follows
      // on its own (a failed refresh is not a failed open).
      showConversation(id, cached, cached.asked)
      void revalidate().catch(() => { /* the snapshot stays; the next focus/reconnect sync retries */ })
      return
    }
    await revalidate()
  }, [startConversationSnapshot, showConversation, liveStore])

  // Re-read the open mission after events may have been missed: its identity,
  // its transcript, the receipts of what the person sent and the queue.
  const resyncActiveConversation = useCallback(async (): Promise<boolean> => {
    const conversationId = activeIdRef.current
    if (!conversationId) return true
    const version = viewVersionRef.current
    const asked = liveStore.mark()
    const metaVersion = metadataVersion.current.get(conversationId) ?? 0
    const changeVersion = changeVersionsRef.current.get(conversationId) ?? 0
    const changed = changeVersion !== (changeReadRef.current.get(conversationId) ?? 0)
    try {
      const fresh = await getAgentConversation(conversationId)
      if (activeIdRef.current !== conversationId || viewVersionRef.current !== version) return true
      if (metaVersion === (metadataVersion.current.get(conversationId) ?? 0)) {
        setActive(current => current?.id === conversationId ? keepingRows([current], [fresh.conversation])[0]! : current)
        setConversations(current => keepingRows(current, current.map(item => item.id === conversationId ? fresh.conversation : item)))
      }
      // The persisted transcript is authoritative (a system row updated while the socket was down heals here).
      const persisted = persistedRows(conversationId, fresh, asked)
      for (const message of persisted) if (message.delivery_status === 'delivered' || message.delivery_status === 'interrupted') deliveredMessageIdsRef.current.add(message.id)
      setMessages((current) => keepingRows(current, placeOptimisticRows(persisted, retainOptimisticRows(current, persisted, (queueId) => inputMessageIdsRef.current.get(`${conversationId}:q:${queueId}`)))))
      adoptLive(conversationId, fresh, asked)
      changeReadRef.current.set(conversationId, changeVersion)
      return true
    } catch (error) {
      // Deleted on another computer while it was open here.
      if (changed && error instanceof ApiResponseError && error.status === 404 && activeIdRef.current === conversationId) {
        setActive(null)
        setMessages([])
        return true
      }
      /* Advisory convergence path; the next focus or reconnect retries. */
      return false
    }
  }, [liveStore])

  // Visibility, focus and system resume re-read the open mission, so a missed
  // broadcast never needs a reload.
  const requestResync = useConversationResync({ enabled: FEATURE_AGENT_CHAT && active !== null, resync: resyncActiveConversation })
  // Something of a turn was missed, a cut in the middle of it: what was open stays where it was until it is read again.
  useEffect(() => liveStore.start((id, left) => {
    if (id !== activeIdRef.current) return
    if (left) showRows([left])
    requestResync()
  }), [liveStore, showRows, requestResync])

  const reconcileActiveTurns = useCallback(async (): Promise<void> => {
    try {
      const asked = liveStore.mark()
      const { turns } = await getAgentActiveTurns()
      const ended = liveStore.reconcile(turns.map(({ conversationId, startedAt, streamingText = '', turn = null, pendingMessages }) => ({
        id: conversationId, live: { isStreaming: true, streamingText, startedAt, turn }, queued: stillQueued(conversationId, pendingMessages),
      })), asked)
      // How it ended is in its rows.
      if (activeIdRef.current && ended.includes(activeIdRef.current)) requestResync()
    } catch {
      /* The connection may still be stabilising; a later reconnect can retry. */
    }
  }, [liveStore, requestResync])

  return { prefetchConversation, loadConversation, resyncActiveConversation, requestResync, reconcileActiveTurns }
}
