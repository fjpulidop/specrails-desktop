import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { getExecutionSlots, readSlotsSnapshot, type SlotsSnapshot } from '../lib/execution-slots-api'

/**
 * Execution slots (machine-wide): read once when the Resources popover opens,
 * then kept live by the server's `slots.state` broadcast (holders and queues
 * change without polling here). Nothing is read while it is closed.
 */
export function useExecutionSlots(open: boolean) {
  const [snapshot, setSnapshot] = useState<SlotsSnapshot | null>(null)
  const controller = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    try {
      const next = await getExecutionSlots(current.signal)
      if (!current.signal.aborted) setSnapshot(next)
    } catch {
      // A secondary view: a failed read keeps the last snapshot.
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
    return () => { controller.current?.abort() }
  }, [open, refresh])

  const ws = useContext(SharedWebSocketContext)
  const handlerId = `execution-slots:${useId()}`
  const registerHandler = ws?.registerHandler
  const unregisterHandler = ws?.unregisterHandler
  useEffect(() => {
    if (!open || !registerHandler || !unregisterHandler) return
    registerHandler(handlerId, (message) => {
      const msg = message as { type?: unknown } | null
      if (msg?.type !== 'slots.state') return
      const next = readSlotsSnapshot(msg)
      if (next) setSnapshot(next)
    })
    return () => unregisterHandler(handlerId)
  }, [open, registerHandler, unregisterHandler, handlerId])

  return { snapshot, refresh }
}
