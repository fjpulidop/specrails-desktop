/**
 * Sending to the active mission: materialising the EMPTY compose draft into a
 * conversation, the optimistic send (user bubble or queued chip) with its
 * race reconciliation, abort, and editing / steering / removing a queued
 * message. Every write is refused for a mission owned by another window.
 */
import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { ApiResponseError } from '../../../../lib/api-response'
import i18n from '../../../../lib/i18n'
import { notifyError } from '../../../../lib/notify-error'
import type { AgentQueuedItem } from '../../lib/live-store'
import {
  createAgentConversation,
  sendAgentMessage,
  abortAgentTurn,
  editQueuedAgentMessage,
  steerQueuedAgentMessage,
  removeQueuedAgentMessage,
  type AgentConversation,
  type MissionElsewhere,
} from '../../lib/agent-api'
import { elsewhereOf } from '../../lib/mission-elsewhere'
import { takesWhatIsAdded } from '../../lib/mission-input'
import { migrateNewMissionComposerDrafts } from '../../lib/agent-composer-drafts'
import { latestReceipt } from '../../lib/agent-chat-transcript'
import { nextQueueSeq } from '../../lib/agent-chat-ws'
import type { AgentChatCore } from './useAgentChatCore'
import type { AgentSendOptions } from './types'

export function useAgentSending(core: AgentChatCore, opts: {
  setConversations: Dispatch<SetStateAction<AgentConversation[]>>
  draftPinRef: MutableRefObject<string | null>
  draftConvRef: MutableRefObject<{ provider: string; model: string | null; effort: string | null }>
  reconcileActiveTurns: () => Promise<void>
  resyncActiveConversation: () => Promise<boolean>
  requestResync: () => void
  setMissionPlace: (conversationId: string, elsewhere: MissionElsewhere | null) => void
}) {
  const {
    editable, active, setActive, openMission, setMessages, activeIdRef, liveStore, patchLive, appendRows, dropRow,
    consumedQueueIdsRef, removedQueueIdsRef, inputReceiptsRef, inputMessageIdsRef, withReceipt,
    queueClearVersionRef, draftMaterializeRef,
  } = core
  const { setConversations, draftPinRef, draftConvRef, reconcileActiveTurns, resyncActiveConversation, requestResync, setMissionPlace } = opts

  const materializeDraftConversation = useCallback(async (): Promise<AgentConversation> => {
    if (!editable(active?.id)) throw new Error('This mission is active in another window.')
    if (active) return active
    if (draftMaterializeRef.current) return draftMaterializeRef.current

    const promise = createAgentConversation({
      pinnedProjectId: draftPinRef.current,
      provider: draftConvRef.current.provider,
      model: draftConvRef.current.model,
      reasoningEffort: draftConvRef.current.effort,
    })
      .then((created) => {
        // Move the empty-compose-screen drafts (typed text + attachment chips)
        // to the real conversation id BEFORE flipping `active`, so the
        // composer's restore-on-switch effect finds them under the new key —
        // this covers materialization triggered OUTSIDE the composer too
        // (e.g. a browser capture from the workspace sidebar).
        migrateNewMissionComposerDrafts(created.id)
        setConversations((c) => [created, ...c.filter((row) => row.id !== created.id)])
        openMission(created)
        return created
      })
      .finally(() => {
        draftMaterializeRef.current = null
      })

    draftMaterializeRef.current = promise
    return promise
  }, [active])

  const send = useCallback(async (text: string, opts?: AgentSendOptions): Promise<{ accepted: boolean; conversationId?: string }> => {
    if (!editable(active?.id) || active?.archivedAt || active?.elsewhere) return { accepted: false }
    const trimmed = text.trim()
    if (!trimmed) return { accepted: false }
    // EMPTY compose screen (no active conversation) ALWAYS starts a fresh
    // conversation with the draft pin — it never resurrects the latest chat.
    const conv = active ?? await materializeDraftConversation()
    const mark = liveStore.mark()
    const queueClearVersion = queueClearVersionRef.current.get(conv.id) ?? 0
    const queueId = opts?.queueId ?? `q-${Date.now()}-${nextQueueSeq()}`
    const nowIso = new Date().toISOString()
    // "Last interaction" is NOW — bump the conversation's updated_at (so the
    // mission-list time-since counter resets immediately to "now") and float it
    // to the top (newest-first, matching the server's ORDER BY updated_at DESC).
    setConversations((cs) => {
      const found = cs.find((c) => c.id === conv!.id)
      const bumped = { ...(found ?? conv!), updated_at: nowIso }
      return [bumped, ...cs.filter((c) => c.id !== conv!.id)]
    })
    setActive((a) => (a && a.id === conv!.id ? { ...a, updated_at: nowIso } : a))
    const userBubble = {
      id: `local-u-${queueId}`,
      conversation_id: conv.id,
      role: 'user' as const,
      content: trimmed,
      attachment_ids: opts?.attachmentIds ?? [],
      attachments: opts?.attachments,
      context_refs: opts?.contextRefs ?? [],
      delivery_receipt: 'sending' as const,
      created_at: nowIso,
    }
    // A turn the agent runs on its own counts as busy: the server steers (or queues) the input.
    const wasBusy = liveStore.get(conv.id)?.isStreaming === true || opts?.agentBusy === true
    // A steer reaches the running turn at its next tool boundary; an interrupt (the person's explicit
    // choice) is admitted as a steer that cuts it. What they choose nothing for goes as in the server.
    const steer = wasBusy && (opts?.deliveryMode ?? (takesWhatIsAdded(conv) ? 'steer' : 'queue')) !== 'queue'
    const pendingItem: AgentQueuedItem = { queueId, text: trimmed, contextRefs: opts?.contextRefs, attachmentIds: opts?.attachmentIds, attachments: opts?.attachments, deliveryMode: steer ? 'steer' : 'queue', deliveryReceipt: 'sending', timestamp: nowIso }
    const answered = liveStore.sending(conv.id)
    if (wasBusy) {
      patchLive(conv.id, (p) => ({ ...p, queued: p.queued.some((item) => item.queueId === queueId)
        ? p.queued.map((item) => item.queueId === queueId ? { ...pendingItem, deliveryReceipt: latestReceipt(item.deliveryReceipt, pendingItem.deliveryReceipt), deliveryMode: item.deliveryMode ?? pendingItem.deliveryMode, timestamp: item.timestamp ?? pendingItem.timestamp } : item)
        : [...p.queued, pendingItem] }))
    } else {
      setMessages((m) => [...m, userBubble])
      liveStore.begin(conv.id, nowIso)
    }
    /** The turn that this window had begun for it, if nothing came of it meanwhile, does not begin. */
    const undoStart = (): void => { if (!wasBusy && !liveStore.heardSince(conv.id, mark)) liveStore.end(conv.id) }
    const attachments = opts?.attachmentIds && opts.attachmentIds.length ? { ids: opts.attachmentIds } : undefined
    try {
      const contextRefs = opts?.contextRefs && opts.contextRefs.length ? opts.contextRefs : undefined
      const res = await sendAgentMessage(conv.id, trimmed, { attachments, queueId, contextRefs, ...(opts?.deliveryMode && (steer || opts.deliveryMode === 'queue') ? { deliveryMode: opts.deliveryMode } : {}), ...(opts?.questionId ? { questionId: opts.questionId } : {}) })
      if (res.duplicateOf && res.duplicateOf !== queueId) {
        // The same text was sent moments ago (a double tap, the same option twice):
        // the server kept that message. Drop this send's optimistic bubble or chip.
        consumedQueueIdsRef.current.add(queueId)
        dropRow(conv.id, userBubble.id)
        patchLive(conv.id, (previous) => ({ ...previous, queued: previous.queued.filter((item) => item.queueId !== queueId) }))
        undoStart()
        if (res.message) appendRows(conv.id, [withReceipt(res.message)])
        // The original's turn (or chip) is the server's truth: re-read the live state.
        answered()
        void reconcileActiveTurns()
        return { accepted: true, conversationId: conv.id }
      }
      if (res.removed) {
        // A durable deletion survives reloads, unlike this window's tombstones.
        // Its idempotent retry must never become a new user bubble or turn.
        consumedQueueIdsRef.current.add(queueId)
        removedQueueIdsRef.current.add(queueId)
        dropRow(conv.id, userBubble.id)
        patchLive(conv.id, (previous) => ({ ...previous, queued: previous.queued.filter((item) => item.queueId !== queueId) }))
        undoStart()
        return { accepted: true, conversationId: conv.id }
      }
      if (res.message) {
        inputMessageIdsRef.current.set(`${conv.id}:q:${queueId}`, res.message.id)
        const receipt = latestReceipt(res.message.delivery_receipt, inputReceiptsRef.current.get(`${conv.id}:q:${queueId}`))
        const canonical = withReceipt({ ...res.message, ...(receipt ? { delivery_receipt: receipt } : {}) })
        consumedQueueIdsRef.current.add(queueId)
        dropRow(conv.id, userBubble.id)
        appendRows(conv.id, [canonical])
        patchLive(conv.id, (previous) => ({ ...previous, queued: previous.queued.filter((item) => item.queueId !== queueId) }))
        if (res.duplicate) { answered(); void reconcileActiveTurns() }
        return { accepted: true, conversationId: conv.id }
      }
      if (queueClearVersion !== (queueClearVersionRef.current.get(conv.id) ?? 0)) {
        dropRow(conv.id, userBubble.id)
        return { accepted: true, conversationId: conv.id }
      }
      const queued = res?.queued === true
      if (queued && wasBusy) {
        patchLive(conv.id, (p) => ({ ...p, queued: p.queued.map((q) => q.queueId === queueId ? { ...q, deliveryReceipt: latestReceipt(q.deliveryReceipt, 'sent') } : q) }))
      } else if (queued) {
        // Rare race: the server was actually mid-turn — re-home the optimistic
        // bubble as a queued chip (the agent_queued event dedupes by queueId).
        // If its agent_dequeued ALREADY ran while this POST was in flight, the
        // chip is consumed — re-adding it would park a phantom chip forever.
        dropRow(conv.id, userBubble.id)
        if (!consumedQueueIdsRef.current.has(queueId)) {
          patchLive(conv.id, (p) =>
            p.queued.some((q) => q.queueId === queueId)
              ? p
              : { ...p, queued: [...p.queued, { ...pendingItem, deliveryReceipt: 'sent', deliveryMode: res.deliveryMode === 'interrupt' ? 'steer' : res.deliveryMode ?? pendingItem.deliveryMode }] },
          )
        }
      } else if (wasBusy && !consumedQueueIdsRef.current.has(queueId)) {
        // Rare race: the turn had just settled — our chip is running as a direct
        // turn (no agent_dequeued will ever come for it), promote it now.
        patchLive(conv.id, (p) => ({ ...p, queued: p.queued.filter((q) => q.queueId !== queueId) }))
        liveStore.begin(conv.id, nowIso)
        if (activeIdRef.current === conv.id) setMessages((m) => [...m, { ...userBubble, delivery_receipt: 'sent' }])
      } else {
        // It got there, and its row is still to come.
        setMessages((m) => m.map((row) => (row.id === userBubble.id ? { ...row, delivery_receipt: 'sent' } : row)))
      }
      return { accepted: true, conversationId: conv.id }
    } catch (e) {
      // Another computer went on with it meanwhile, or the mission after what it answers: the text did not go, whatever else happened to the queue.
      const elsewhere = elsewhereOf(e), hasPassed = e instanceof ApiResponseError && e.code === 'QUESTION_PASSED'
      if (!elsewhere && !hasPassed && (consumedQueueIdsRef.current.has(queueId) || queueClearVersion !== (queueClearVersionRef.current.get(conv.id) ?? 0))) return { accepted: true, conversationId: conv.id }
      // No agent_* WS event will arrive (the POST never spawned a turn) — reset
      // the optimistic state here, mirroring the agent_error handler.
      if (wasBusy) {
        patchLive(conv.id, (p) => ({ ...p, queued: p.queued.filter((q) => q.queueId !== queueId) }))
      } else {
        liveStore.end(conv.id)
        dropRow(conv.id, userBubble.id)
      }
      // What takes the place of the composer says which one: no other notice.
      if (elsewhere) setMissionPlace(conv.id, elsewhere)
      else if (hasPassed) { notifyError(i18n.t('agent:errors.questionPassed')); requestResync() }
      else notifyError(i18n.t('agent:errors.sendFailed'), { detail: e instanceof Error ? e.message : undefined })
      return { accepted: false, conversationId: conv.id }
    } finally {
      answered()
    }
  }, [active, materializeDraftConversation, patchLive, liveStore, appendRows, dropRow, reconcileActiveTurns, requestResync])

  const abort = useCallback(async () => {
    if (!active || !editable(active.id)) return
    const { id } = active
    // It is over when its end comes: until then the provider can still spend tokens and change things.
    liveStore.stop(id, true)
    const waited = new Set(liveStore.get(id)?.queued.map(({ queueId }) => queueId))
    try {
      const { aborted } = await abortAgentTurn(id)
      // What is written meanwhile is not of what it stopped.
      patchLive(id, (previous) => ({ ...previous, queued: previous.queued.filter(({ queueId }) => !waited.has(queueId)) }))
      // Nothing was running, so no end will come.
      if (aborted === false) { liveStore.stop(id, false); requestResync() }
    } catch (err) {
      liveStore.stop(id, false)
      const elsewhere = elsewhereOf(err)
      if (elsewhere) { setMissionPlace(id, elsewhere); return }
      notifyError(i18n.t('agent:errors.stopFailed'), { detail: err instanceof Error ? err.message : undefined })
    }
  }, [active, patchLive, liveStore, requestResync])

  const editQueuedMessage = useCallback(async (queueId: string, text: string): Promise<'saved' | 'conflict'> => {
    const conv = active
    if (!conv || !editable(conv.id) || liveStore.get(conv.id)?.queued.find((item) => item.queueId === queueId)?.deliveryMode === 'steer') return 'conflict'
    const r = await editQueuedAgentMessage(conv.id, queueId, text)
    if (r === 'saved') {
      // Optimistic chip update — the agent_queue_edited broadcast is a no-op here.
      patchLive(conv.id, (p) => ({
        ...p,
        queued: p.queued.map((q) => (
          q.queueId === queueId
            ? { ...q, text }
            : q
        )),
      }))
    }
    return r
  }, [active, patchLive, liveStore])

  const steerQueuedMessage = useCallback(async (queueId: string): Promise<'saved' | 'conflict'> => {
    const conv = active
    const item = conv && liveStore.get(conv.id)?.queued.find((entry) => entry.queueId === queueId)
    if (!conv || !editable(conv.id) || !item || item.deliveryMode === 'steer') return 'conflict'
    const result = await steerQueuedAgentMessage(conv.id, queueId)
    if (result === 'saved') {
      patchLive(conv.id, (previous) => ({ ...previous, queued: previous.queued.map((entry) => entry.queueId === queueId ? { ...entry, deliveryMode: 'steer' } : entry) }))
    } else if (activeIdRef.current === conv.id) void resyncActiveConversation()
    return result
  }, [active, patchLive, liveStore, resyncActiveConversation])

  const removeQueuedMessage = useCallback(async (queueId: string): Promise<'saved' | 'conflict'> => {
    const conv = active
    const item = conv && liveStore.get(conv.id)?.queued.find((entry) => entry.queueId === queueId)
    if (!conv || !editable(conv.id) || !item || item.deliveryMode === 'steer') return 'conflict'
    const result = await removeQueuedAgentMessage(conv.id, queueId)
    if (result === 'saved') {
      consumedQueueIdsRef.current.add(queueId)
      removedQueueIdsRef.current.add(queueId)
      patchLive(conv.id, (previous) => ({ ...previous, queued: previous.queued.filter((entry) => entry.queueId !== queueId) }))
    } else if (activeIdRef.current === conv.id) void resyncActiveConversation()
    return result
  }, [active, patchLive, liveStore, resyncActiveConversation])

  const wasQueueConsumed = useCallback((queueId: string): boolean => consumedQueueIdsRef.current.has(queueId) && !removedQueueIdsRef.current.has(queueId), [])

  return { materializeDraftConversation, send, abort, editQueuedMessage, steerQueuedMessage, removeQueuedMessage, wasQueueConsumed }
}
