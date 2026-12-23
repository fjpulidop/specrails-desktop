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
import { EMPTY_LIVE } from '../../lib/live-store'
import { getAgentConversation, getAgentActiveTurns, type AgentConversation } from '../../lib/agent-api'
import {
  cacheConversation,
  keepingRows,
  mergeTranscriptRows,
  placeOptimisticRows,
  retainOptimisticRows,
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
    liveStore, patchLive, consumedQueueIdsRef, inputMessageIdsRef, withReceipt, withPendingReceipt, deliveredMessageIdsRef,
    conversationEventVersionRef, archiveVersionsRef, changeVersionsRef, conversationCacheRef, inflightConversationRef, transcriptEventsRef,
    viewVersionRef, conversationLoadEpochRef, localTurnStartedAtRef,
  } = core
  const { fixedConversationId, clearUnread, setConversations } = opts
  /** What of other computers the open mission already shows (see `changeVersionsRef`). */
  const changeReadRef = useRef(new Map<string, number>())
  const requestResyncRef = useRef<() => void>(() => {})
  const shownIdRef = useRef<string | null>(null)
  useEffect(() => { shownIdRef.current = null }, [active?.id])

  /** One GET per mission at a time: concurrent opens, hovers and focus syncs share it.
   *  The WS event version is stamped when the request is CREATED (a hover prefetch
   *  included): a response older than any live event must never overwrite live state. */
  const startConversationSnapshot = useCallback((id: string): InflightSnapshot => {
    const pending = inflightConversationRef.current.get(id)
    if (pending) return pending
    const archiveVersion = archiveVersionsRef.current.get(id) ?? 0
    const changeVersion = changeVersionsRef.current.get(id) ?? 0
    const promise = getAgentConversation(id)
      .then((snapshot) => {
        if (archiveVersion === (archiveVersionsRef.current.get(id) ?? 0) && changeVersion === (changeVersionsRef.current.get(id) ?? 0)) cacheConversation(conversationCacheRef.current, id, snapshot)
        return snapshot
      })
      .finally(() => { if (inflightConversationRef.current.get(id) === entry) inflightConversationRef.current.delete(id) })
    const entry: InflightSnapshot = { promise, versionAtStart: conversationEventVersionRef.current.get(id) ?? 0, archiveVersion, changeVersion }
    inflightConversationRef.current.set(id, entry)
    return entry
  }, [])

  const prefetchConversation = useCallback((id: string): void => {
    if (id === activeIdRef.current || fixedConversationId || secondaryWindow) return
    if (conversationCacheRef.current.has(id) || inflightConversationRef.current.has(id)) return
    void startConversationSnapshot(id).promise.catch(() => { /* a hover must never surface an error */ })
  }, [startConversationSnapshot, fixedConversationId, secondaryWindow])

  /** Paint a snapshot as the open mission: transcript and rows' receipts. */
  const showConversation = useCallback((id: string, snapshot: ConversationSnapshot) => {
    viewVersionRef.current++
    const merged = mergeTranscriptRows(snapshot.messages, transcriptEventsRef.current.get(id) ?? []).map(withReceipt)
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
      cacheConversation(conversationCacheRef.current, leaving.id, { conversation: leaving, messages: messagesRef.current })
    }
    const cached = conversationCacheRef.current.get(id)
    const revalidate = async (): Promise<void> => {
      const request = startConversationSnapshot(id)
      const eventVersion = request.versionAtStart
      const fetched = await request.promise
      const { pendingMessages, live } = fetched
      if (signal?.aborted) throw new DOMException('Window transfer cancelled', 'AbortError')
      if (epoch !== conversationLoadEpochRef.current || request.archiveVersion !== (archiveVersionsRef.current.get(id) ?? 0)) {
        if (signal) throw new DOMException('The mission changed during restoration', 'AbortError')
        return
      }
      showConversation(id, fetched)
      changeReadRef.current.set(id, request.changeVersion)
      if (eventVersion === (conversationEventVersionRef.current.get(id) ?? 0) && (pendingMessages !== undefined || live)) {
        patchLive(id, (previous) => ({
          ...previous,
          ...(live ? { isStreaming: live.isStreaming, streamingText: live.streamingText } : {}),
          queued: pendingMessages?.filter((item) => !consumedQueueIdsRef.current.has(item.queueId)).map((item) => withPendingReceipt(id, item)) ?? previous.queued,
        }))
      }
      // Something came from another computer while this was on its way.
      if (request.changeVersion !== (changeVersionsRef.current.get(id) ?? 0)) await revalidate()
    }
    if (cached && !signal && leaving?.id !== id) {
      // A revisit paints from its snapshot and resolves; the fresh read follows
      // on its own (a failed refresh is not a failed open).
      showConversation(id, cached)
      void revalidate().catch(() => { /* the snapshot stays; the next focus/reconnect sync retries */ })
      return
    }
    await revalidate()
    // Old servers omit live snapshots; retain background state in that case.
    // Modern snapshots hydrate reloads without overwriting newer WS events.
  }, [startConversationSnapshot, showConversation, patchLive])

  // Re-read the open mission after events may have been missed: its identity,
  // its transcript, the receipts of what the person sent and the queue.
  const resyncActiveConversation = useCallback(async (): Promise<boolean> => {
    const conversationId = activeIdRef.current
    if (!conversationId) return true
    const version = viewVersionRef.current
    const eventVersion = conversationEventVersionRef.current.get(conversationId) ?? 0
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
      // The persisted transcript is authoritative (a system row updated while the socket was
      // down heals here), but never overwrite a newer event with the snapshot.
      if (eventVersion === (conversationEventVersionRef.current.get(conversationId) ?? 0)) {
        const persisted = mergeTranscriptRows(fresh.messages, transcriptEventsRef.current.get(conversationId) ?? []).map(withReceipt)
        for (const message of persisted) if (message.delivery_status === 'delivered' || message.delivery_status === 'interrupted') deliveredMessageIdsRef.current.add(message.id)
        setMessages((current) => keepingRows(current, placeOptimisticRows(persisted, retainOptimisticRows(current, persisted, (queueId) => inputMessageIdsRef.current.get(`${conversationId}:q:${queueId}`)))))
        patchLive(conversationId, (previous) => ({
          ...previous,
          ...(fresh.live ? { isStreaming: fresh.live.isStreaming, streamingText: fresh.live.streamingText } : {}),
          queued: fresh.pendingMessages?.filter((item) => !consumedQueueIdsRef.current.has(item.queueId)).map((item) => withPendingReceipt(conversationId, item)) ?? previous.queued,
        }))
        changeReadRef.current.set(conversationId, changeVersion)
      } else if (changed) requestResyncRef.current()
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
  }, [patchLive])

  // Visibility, focus and system resume re-read the open mission, so a missed
  // broadcast never needs a reload.
  const requestResync = useConversationResync({ enabled: FEATURE_AGENT_CHAT && active !== null, resync: resyncActiveConversation })
  requestResyncRef.current = requestResync

  const reconcileActiveTurns = useCallback(async (): Promise<void> => {
    try {
      const eventVersions = new Map(conversationEventVersionRef.current)
      const snapshot = await getAgentActiveTurns()
      const activeIds = new Set(snapshot.turns.map((turn) => turn.conversationId))
      const capturedAt = Date.parse(snapshot.capturedAt)
      // React may defer or repeat a state updater. Derive side effects before
      // queuing it, otherwise the interruption notice depends on eager render.
      const interrupted = [...liveStore.snapshot()].flatMap(([conversationId, live]) => {
        if (!live.isStreaming || activeIds.has(conversationId)) return []
        if ((eventVersions.get(conversationId) ?? 0) !== (conversationEventVersionRef.current.get(conversationId) ?? 0)) return []
        const startedAt = localTurnStartedAtRef.current.get(conversationId)
        if (startedAt && Date.parse(startedAt) > capturedAt) return []
        return [conversationId]
      })
      liveStore.replaceAll((current) => {
        const next = new Map(current)
        for (const [conversationId, live] of current) {
          if (!live.isStreaming || activeIds.has(conversationId)) continue
          if ((eventVersions.get(conversationId) ?? 0) !== (conversationEventVersionRef.current.get(conversationId) ?? 0)) continue
          const localStartedAt = localTurnStartedAtRef.current.get(conversationId)
          if (localStartedAt && Date.parse(localStartedAt) > capturedAt) continue
          next.set(conversationId, { ...EMPTY_LIVE, queued: live.queued, turnTools: live.liveTools.length ? live.liveTools : live.turnTools })
        }
        for (const turn of snapshot.turns) {
          const conversationId = turn.conversationId
          if ((eventVersions.get(conversationId) ?? 0) !== (conversationEventVersionRef.current.get(conversationId) ?? 0)) continue
          const live = next.get(conversationId) ?? EMPTY_LIVE
          next.set(conversationId, { ...live, isStreaming: true,
            streamingText: turn.streamingText ?? live.streamingText,
            queued: turn.pendingMessages?.filter((item) => !consumedQueueIdsRef.current.has(item.queueId)).map((item) => withPendingReceipt(conversationId, item)) ?? live.queued,
          })
        }
        return next
      })
      for (const conversationId of interrupted) localTurnStartedAtRef.current.delete(conversationId)
      const activeId = activeIdRef.current
      if (activeId && interrupted.includes(activeId)) {
        const id = `interrupted-${activeId}-${snapshot.snapshotVersion}`
        setMessages((current) => current.some((message) => message.id === id) ? current : [
          ...current,
          { id, conversation_id: activeId, role: 'assistant', content: '⚠️ The agent turn was interrupted when the Specrails server reconnected. It was not retried.', created_at: snapshot.capturedAt },
        ])
      }
      console.info('[agent-chat] reconciled active turns', { snapshotVersion: snapshot.snapshotVersion, active: activeIds.size, interrupted: interrupted.length })
    } catch {
      /* The connection may still be stabilising; a later reconnect can retry. */
    }
  }, [liveStore])

  return { prefetchConversation, loadConversation, resyncActiveConversation, requestResync, reconcileActiveTurns }
}
