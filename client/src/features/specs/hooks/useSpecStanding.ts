import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { specApi } from '../lib/spec-record-api'
import { movedSpecs } from '../lib/moved-specs'
import { specStandingStore } from '../lib/spec-standing-store'
import type { SpecStanding, SpecState, SpecSummary } from '../lib/spec-record'
import { isSpecRecordUpdated } from './useSpecSummaries'

/** How often a Spec that is being built is read again for what no frame announces: time worked, spend, the supervisor's last line. */
const BUILD_REFRESH_MS = 20_000

/** Calls `then` each time the connection is back: what happened while it was down is not told again. */
function useOnReturn(status: string, then: () => void): void {
  const latest = useRef(then), before = useRef(status)
  latest.current = then
  useEffect(() => {
    if (status === 'connected' && before.current !== 'connected') latest.current()
    before.current = status
  }, [status])
}

interface SpecStandingState {
  standing: SpecStanding | null
  /** The first read has not answered yet. */
  loading: boolean
  /** The last read failed; what was read before stays on screen. */
  error: unknown
  refresh: () => Promise<void>
}

/**
 * Everything the screen shows of one Spec, kept current: read when first shown, again
 * whenever the Spec changes (`spec_record_updated`), and on a slow clock while it is being
 * built. Every surface that shows the same Spec shares one read.
 */
export function useSpecStanding(projectId: string | null, specId: number | null): SpecStandingState {
  const cell = useSyncExternalStore((listener) => specStandingStore.subscribe(projectId, specId, listener), () => specStandingStore.read(projectId, specId))
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const handlerId = `spec-standing-${useId()}`
  const refresh = useCallback((): Promise<void> => projectId && specId !== null ? specStandingStore.refresh(projectId, specId) : Promise.resolve(), [projectId, specId])

  useEffect(() => { if (projectId && specId !== null) void specStandingStore.refresh(projectId, specId, 1_000) }, [projectId, specId])
  useOnReturn(connectionStatus, () => void refresh())

  useEffect(() => {
    if (!projectId || specId === null) return
    registerHandler(handlerId, (raw) => {
      if (!isSpecRecordUpdated(raw) || raw.projectId !== projectId || raw.ticketId !== specId) return
      specStandingStore.moved(projectId, specId, raw.summary.state)
      void specStandingStore.refresh(projectId, specId)
    })
    return () => unregisterHandler(handlerId)
  }, [projectId, specId, handlerId, registerHandler, unregisterHandler])

  const state = cell.standing?.record.state
  const moving = state === 'building' || (state === 'delivered' && cell.standing?.standing !== undefined && cell.standing.standing !== 'delivered')
  useEffect(() => {
    if (!moving || !projectId || specId === null) return
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void specStandingStore.refresh(projectId, specId, BUILD_REFRESH_MS / 2) }, BUILD_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [moving, projectId, specId])

  return { standing: cell.standing, loading: cell.loading || (!cell.standing && !cell.error && !!projectId && specId !== null), error: cell.error, refresh }
}

interface ConversationSpec { id: number; state: SpecState; summary: SpecSummary }

/** The Spec that was defined in a conversation and is built in one of its own, while the window is open. */
export function useMovedSpec(projectId: string | null, conversationId: string | null): number | null {
  return useSyncExternalStore(movedSpecs.subscribe, () => movedSpecs.read(projectId, conversationId))
}

/** The Spec a conversation is defining, has saved or is building; null when it has none (or none yet). */
export function useConversationSpec(projectId: string | null, conversationId: string | null): { spec: ConversationSpec | null; refresh: () => void } {
  const [spec, setSpec] = useState<ConversationSpec | null>(null)
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const handlerId = `conversation-spec-${useId()}`
  const target = useRef('')
  target.current = projectId && conversationId ? `${projectId}:${conversationId}` : ''
  const current = useRef<ConversationSpec | null>(null)
  current.current = spec

  const refresh = useCallback((): void => {
    if (!projectId || !conversationId) return
    const key = `${projectId}:${conversationId}`
    void specApi.ofConversation(projectId, conversationId).then((found) => { if (target.current === key) setSpec(found) }, () => undefined)
  }, [projectId, conversationId])

  useEffect(() => {
    setSpec(null)
    refresh()
  }, [refresh])
  useOnReturn(connectionStatus, refresh)

  useEffect(() => {
    if (!projectId || !conversationId) return
    registerHandler(handlerId, (raw) => {
      if (!isSpecRecordUpdated(raw) || raw.projectId !== projectId) return
      // A change of this conversation's Spec, or of the one shown (it may have stopped being this conversation's).
      if (raw.summary.conversationId === conversationId || raw.ticketId === current.current?.id) refresh()
    })
    return () => unregisterHandler(handlerId)
  }, [projectId, conversationId, handlerId, registerHandler, unregisterHandler, refresh])

  return { spec, refresh }
}
