import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const socket = vi.hoisted(() => {
  const hears = new Map<string, (frame: unknown) => void>()
  return { hears, registerHandler: (id: string, hear: (frame: unknown) => void) => { hears.set(id, hear) }, unregisterHandler: (id: string) => { hears.delete(id) }, connectionStatus: 'connected' }
})
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ ...socket }) }))

import { useKeptCurrent } from '../useKeptCurrent'

const refresh = vi.fn(), say = (frame: string): void => { for (const hear of socket.hears.values()) hear(frame) }
const keep = (what: string | null, everyMs: number | null = null) => renderHook((given: { what: string | null; everyMs: number | null }) => useKeptCurrent(given.what, { refresh, isChange: (frame) => frame === 'changed', everyMs: given.everyMs }), { initialProps: { what, everyMs } })

beforeEach(() => { refresh.mockReset(); socket.hears.clear(); socket.connectionStatus = 'connected'; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('what is kept current while it is on screen', () => {
  it('is read when it is first shown, unless it has just been, when a frame says that it changed, and when the connection is back', () => {
    const shown = keep('p1')
    expect(refresh.mock.calls).toEqual([[1_000]])
    say('something else')
    expect(refresh).toHaveBeenCalledTimes(1)
    say('changed')
    expect(refresh.mock.calls.slice(1)).toEqual([[]])
    // What happened while it was down is not told again.
    socket.connectionStatus = 'disconnected'; shown.rerender({ what: 'p1', everyMs: null })
    expect(refresh).toHaveBeenCalledTimes(2)
    socket.connectionStatus = 'connected'; shown.rerender({ what: 'p1', everyMs: null })
    expect(refresh.mock.calls.slice(2)).toEqual([[]])
    shown.unmount()
    say('changed')
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('is read on a slow clock while it moves and somebody can see it', () => {
    const shown = keep('p1', 15_000), hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    refresh.mockReset()
    vi.advanceTimersByTime(15_000)
    // Not twice for two surfaces that share it.
    expect(refresh.mock.calls).toEqual([[7_500]])
    hidden.mockReturnValue('hidden')
    vi.advanceTimersByTime(30_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue('visible')
    shown.rerender({ what: 'p1', everyMs: null })
    vi.advanceTimersByTime(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('is nothing at all when there is nothing to keep', () => {
    keep(null, 15_000)
    say('changed'); vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })
})
