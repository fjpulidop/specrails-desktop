// The connection of a window in the hands of a test: what arrives by it, and when it is cut and is back.

import { useSyncExternalStore } from 'react'
import { act } from '../../../../../test-utils'

type Status = 'connected' | 'connecting' | 'disconnected'
const handlers = new Map<string, (raw: unknown) => void>(), listeners = new Set<() => void>()
const registerHandler = (id: string, handler: (raw: unknown) => void): void => { handlers.set(id, handler) }
const unregisterHandler = (id: string): void => { handlers.delete(id) }
let value = { registerHandler, unregisterHandler, connectionStatus: 'connected' as Status }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** In place of `useSharedWebSocket`. */
export const useFakeSocket = (): typeof value => useSyncExternalStore(subscribe, () => value)
export const fakeSocket = {
  send(message: object): void { act(() => { for (const handler of [...handlers.values()]) handler(message) }) },
  status(connectionStatus: Status): void { act(() => { value = { ...value, connectionStatus }; for (const listener of [...listeners]) listener() }) },
}
