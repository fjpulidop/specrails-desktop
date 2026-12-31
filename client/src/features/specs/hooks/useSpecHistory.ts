import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { specApi } from '../lib/spec-record-api'
import type { HistoryView } from '../lib/spec-history'

const PAGE = 50
/** The most the server gives at once. */
const MOST = 200

interface SpecHistoryState { history: HistoryView | null; loading: boolean; failed: boolean; refresh: () => void; more: () => void }

/** Something that may have written a line in the history of this Spec. */
function isAbout(raw: unknown, projectId: string, specId: number): boolean {
  const frame = raw as { type?: unknown; projectId?: unknown; ticketId?: unknown; ticket?: { id?: unknown } } | null
  if (!frame || frame.projectId !== projectId) return false
  if (frame.type === 'ticket_updated') return frame.ticket?.id === specId
  return (frame.type === 'spec_history_changed' || frame.type === 'spec_record_updated') && frame.ticketId === specId
}

/** The history of a Spec, read only while somebody looks at it (`open`) and again when it changes. One Spec for as long as it is mounted. */
export function useSpecHistory(projectId: string, specId: number, open: boolean): SpecHistoryState {
  const [state, setState] = useState<{ history: HistoryView | null; loading: boolean; failed: boolean }>({ history: null, loading: false, failed: false })
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const handlerId = `spec-history-${useId()}`
  // Only the last read counts: an earlier one may answer after it.
  const turn = useRef(0), shown = useRef<HistoryView | null>(null)
  shown.current = state.history

  const read = useCallback((from: string | null): void => {
    const mine = ++turn.current
    setState((now) => ({ ...now, loading: true, failed: false }))
    // What was already on screen stays there when it is read again.
    const ask = from ? { limit: PAGE, after: from } : { limit: Math.min(MOST, Math.max(PAGE, shown.current?.changes.length ?? 0)) }
    specApi.history(projectId, specId, ask).then((page) => {
      if (mine !== turn.current) return
      setState((now) => ({ history: from && now.history ? { ...page, changes: [...now.history.changes, ...page.changes] } : page, loading: false, failed: false }))
    }, () => { if (mine === turn.current) setState((now) => ({ ...now, loading: false, failed: true })) })
  }, [projectId, specId])
  const refresh = useCallback((): void => read(null), [read])
  const more = useCallback((): void => { const next = shown.current?.next; if (next) read(next) }, [read])

  useEffect(() => {
    if (!open) return
    refresh()
    return () => { turn.current++ }
  }, [open, refresh])
  useEffect(() => {
    if (!open) return
    registerHandler(handlerId, (raw) => { if (isAbout(raw, projectId, specId)) refresh() })
    return () => unregisterHandler(handlerId)
  }, [open, projectId, specId, handlerId, registerHandler, unregisterHandler, refresh])

  return { ...state, refresh, more }
}
