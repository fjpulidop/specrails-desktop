import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { specApi } from '../lib/spec-record-api'
import { movedSpecs } from '../lib/moved-specs'
import { specStandingStore } from '../lib/spec-standing-store'
import type { ConversationSpec, SpecStanding } from '../lib/spec-record'
import { useKeptCurrent } from './useKeptCurrent'
import { isSpecRecordUpdated } from './useSpecSummaries'

/** How often a Spec that is being built is read again for what no frame announces: time worked, spend, the supervisor's last line. */
const BUILD_REFRESH_MS = 20_000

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
  const read = useCallback((maxAgeMs?: number): Promise<void> => projectId && specId !== null ? specStandingStore.refresh(projectId, specId, maxAgeMs) : Promise.resolve(), [projectId, specId])
  const refresh = useCallback(() => read(), [read])
  const state = cell.standing?.record.state
  const moves = state === 'building' || (state === 'delivered' && cell.standing?.standing !== undefined && cell.standing.standing !== 'delivered')
  useKeptCurrent(projectId && specId !== null ? `${projectId}:${specId}` : null, {
    refresh: (maxAgeMs) => void read(maxAgeMs),
    isChange: (frame) => {
      if (!isSpecRecordUpdated(frame) || frame.projectId !== projectId || frame.ticketId !== specId) return false
      specStandingStore.moved(projectId, specId, frame.summary.state)
      return true
    },
    everyMs: moves ? BUILD_REFRESH_MS : null,
  })

  return { standing: cell.standing, loading: cell.loading || (!cell.standing && !cell.error && !!projectId && specId !== null), error: cell.error, refresh }
}

/** The Spec that was defined in a conversation and is built in one of its own, while the window is open. */
export function useMovedSpec(projectId: string | null, conversationId: string | null): number | null {
  return useSyncExternalStore(movedSpecs.subscribe, () => movedSpecs.read(projectId, conversationId))
}

/** The Spec a conversation is defining, has saved or is building; null when it has none (or none yet). */
export function useConversationSpec(projectId: string | null, conversationId: string | null): { spec: ConversationSpec | null; refresh: () => void } {
  const [spec, setSpec] = useState<ConversationSpec | null>(null)
  const of = projectId && conversationId ? `${projectId}:${conversationId}` : null, target = useRef(of)
  target.current = of

  const refresh = useCallback((): void => {
    if (!projectId || !conversationId) return
    void specApi.ofConversation(projectId, conversationId).then((found) => { if (target.current === of) setSpec(found) }, () => undefined)
  }, [projectId, conversationId, of])

  useEffect(() => setSpec(null), [of])
  useKeptCurrent(of, {
    refresh,
    // A change of a Spec of this conversation, or of one shown (it may have stopped being this conversation's).
    isChange: (frame) => isSpecRecordUpdated(frame) && frame.projectId === projectId
      && (frame.summary.conversationId === conversationId || frame.ticketId === spec?.id || !!spec?.beside?.some(({ id }) => id === frame.ticketId)),
    everyMs: null,
  })

  return { spec, refresh }
}
