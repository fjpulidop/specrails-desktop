import { useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { cloudStore } from '../lib/cloud-store'
import type { CloudView } from '../lib/types'

/**
 * What this window knows of the cloud. It asks for nothing: `useCloudConnection` does, once per window.
 * `read`: only a part, for what is always on screen; it is drawn again when that part changes and not with
 * every message. It answers a word, a number or an object of the view itself, never a new one.
 */
export function useCloud(): CloudView
export function useCloud<Part>(read: (cloud: CloudView) => Part): Part
export function useCloud<Part>(read?: (cloud: CloudView) => Part): CloudView | Part {
  const get = (): CloudView | Part => (read ? read(cloudStore.get()) : cloudStore.get())
  return useSyncExternalStore(cloudStore.subscribe, get, get)
}

/** The same at this moment, for what is asked when the person does something and is not on screen all the time. */
export const cloudNow = (): CloudView => cloudStore.get()

/** Reads the cloud and keeps it current: for what every window has (its title bar) and for Settings, a window of its own. */
export function useCloudConnection(): void {
  useEffect(() => { void cloudStore.ready() }, [])
  useDesktopMessage('desktop.cloud', (message) => cloudStore.apply(message.cloud))
  const status = useContext(SharedWebSocketContext)?.connectionStatus
  const wasDown = useRef(false)
  useEffect(() => {
    if (status === undefined) return
    if (status !== 'connected') { wasDown.current = true; return }
    if (!wasDown.current) return
    wasDown.current = false
    void cloudStore.reconnected()
  }, [status])
}
