import { useCallback, useEffect, useRef } from 'react'

// ── Self-healing of the open mission ─────────────────────────────────────────
// The persisted conversation is authoritative; the WebSocket is only the fast
// path. A missed event (socket half-open across sleep, a server restart
// mid-turn, a race with a conversation load) must never leave the open mission
// showing a state it is no longer in until the person reloads. This hook
// re-reads the active conversation on every signal that events may have been
// missed: the window becoming visible or focused again, and a system resume.

/** Coalescing window: bursts of signals (focus + visibility + reconnect) → one fetch. */
const RESYNC_MIN_GAP_MS = 2_000
/** Wall-clock heartbeat used to notice a system resume (timers freeze in sleep). */
const RESYNC_RESUME_TICK_MS = 15_000
/** A heartbeat gap this much longer than its tick means the machine slept. */
const RESYNC_RESUME_DRIFT_MS = 30_000

interface ConversationResyncOptions {
  enabled: boolean
  /** Re-reads the active conversation; resolves false when the fetch failed. */
  resync: () => Promise<boolean>
}

/**
 * Returns a deduplicated `request()` trigger (in-flight coalescing + a minimum
 * gap) and wires the automatic triggers: visibility regain, window focus and
 * system resume.
 */
export function useConversationResync({ enabled, resync }: ConversationResyncOptions): () => void {
  const resyncRef = useRef(resync)
  resyncRef.current = resync
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const inFlightRef = useRef<Promise<void> | null>(null)
  const pendingRef = useRef(false)
  const lastRunRef = useRef(0)
  const gapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  const request = useCallback((): void => {
    if (!enabledRef.current || !mountedRef.current) return
    if (inFlightRef.current) { pendingRef.current = true; return }
    const wait = lastRunRef.current + RESYNC_MIN_GAP_MS - Date.now()
    if (wait > 0) {
      if (!gapTimerRef.current) {
        gapTimerRef.current = setTimeout(() => { gapTimerRef.current = null; request() }, wait)
      }
      return
    }
    lastRunRef.current = Date.now()
    inFlightRef.current = resyncRef.current()
      .then(() => undefined, () => undefined)
      .finally(() => {
        inFlightRef.current = null
        if (pendingRef.current) { pendingRef.current = false; request() }
      })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (gapTimerRef.current) clearTimeout(gapTimerRef.current)
      gapTimerRef.current = null
    }
  }, [])

  // Visibility regain, window focus and system resume.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    const onVisibility = (): void => { if (document.visibilityState === 'visible') request() }
    const onFocus = (): void => request()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    let lastTick = Date.now()
    const heartbeat = setInterval(() => {
      const now = Date.now()
      const slept = now - lastTick > RESYNC_RESUME_TICK_MS + RESYNC_RESUME_DRIFT_MS
      lastTick = now
      if (slept) request()
    }, RESYNC_RESUME_TICK_MS)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      clearInterval(heartbeat)
    }
  }, [enabled, request])

  return request
}
