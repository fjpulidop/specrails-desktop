import { useContext, useEffect, useId, useRef } from 'react'
import { SharedWebSocketContext } from './useSharedWebSocket'

/** Listens to one kind of app-level message. Silent where the window has no connection (isolated tests and previews). */
export function useDesktopMessage(type: string, onMessage: (message: Record<string, unknown>) => void): void {
  const ws = useContext(SharedWebSocketContext)
  const registerHandler = ws?.registerHandler
  const unregisterHandler = ws?.unregisterHandler
  const id = `${type}:${useId()}`
  const latest = useRef(onMessage)
  latest.current = onMessage
  useEffect(() => {
    if (!registerHandler || !unregisterHandler) return
    registerHandler(id, (raw) => {
      const message = raw as Record<string, unknown> | null
      if (message?.type === type) latest.current(message)
    })
    return () => unregisterHandler(id)
  }, [registerHandler, unregisterHandler, id, type])
}
