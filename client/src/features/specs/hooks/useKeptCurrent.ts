import { useEffect, useId, useRef } from 'react'
import { subscribeNow } from '../../../hooks/useNow'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'

interface Kept {
  /** Reads it. `maxAgeMs`: unless what is held was read more recently than that. */
  refresh: (maxAgeMs?: number) => void
  /** This frame says that it changed. */
  isChange: (frame: unknown) => boolean
  /** How often it is read while it moves without a frame. Null: it does not. */
  everyMs: number | null
}

/**
 * Keeps `what` current while it is on screen: read when it is first shown, when a frame says that it changed, each time
 * the connection is back (what happened while it was down is not told again), and on a slow clock while it moves. Null: nothing.
 */
export function useKeptCurrent(what: string | null, kept: Kept): void {
  const latest = useRef(kept), { everyMs } = kept
  latest.current = kept
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const handlerId = `kept-current-${useId()}`

  useEffect(() => { if (what) latest.current.refresh(1_000) }, [what])

  const before = useRef(connectionStatus)
  useEffect(() => {
    if (what && connectionStatus === 'connected' && before.current !== 'connected') latest.current.refresh()
    before.current = connectionStatus
  }, [what, connectionStatus])

  useEffect(() => {
    if (!what) return
    registerHandler(handlerId, (frame) => { if (latest.current.isChange(frame)) latest.current.refresh() })
    return () => unregisterHandler(handlerId)
  }, [what, handlerId, registerHandler, unregisterHandler])

  useEffect(() => {
    if (!what || !everyMs) return
    return subscribeNow(everyMs, () => { if (document.visibilityState !== 'hidden') latest.current.refresh(everyMs / 2) })
  }, [what, everyMs])
}
