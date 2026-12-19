import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '../../test-utils'
import { SharedWebSocketContext } from '../../hooks/useSharedWebSocket'
import { announce, announcer } from '../../lib/announce'

const h = vi.hoisted(() => ({ activeId: 'p1' as string | null }))
vi.mock('../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: h.activeId }) }))

import { LiveAnnouncer } from '../LiveAnnouncer'

type Handler = (msg: unknown) => void
function mount() {
  const handlers = new Map<string, Handler>()
  const ctx = {
    registerHandler: (id: string, fn: Handler) => { handlers.set(id, fn) },
    unregisterHandler: (id: string) => { handlers.delete(id) },
    connectionStatus: 'connected' as const,
  }
  const view = render(<SharedWebSocketContext.Provider value={ctx}><LiveAnnouncer /></SharedWebSocketContext.Provider>)
  return view
}
const region = () => screen.getByTestId('live-announcer')

describe('LiveAnnouncer', () => {
  beforeEach(() => { vi.useFakeTimers(); h.activeId = 'p1'; announcer.reset() })
  afterEach(() => { vi.useRealTimers() })

  it('is one visually hidden polite status region', () => {
    mount()
    expect(region()).toHaveAttribute('role', 'status')
    expect(region()).toHaveAttribute('aria-live', 'polite')
    expect(region()).toHaveClass('sr-only')
  })

  it('forgets what was said when the project changes', () => {
    const view = mount()
    act(() => { announce('Saved') })
    expect(region().textContent).toContain('Saved')
    h.activeId = 'p2'
    view.rerender(<SharedWebSocketContext.Provider value={{ registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' }}><LiveAnnouncer /></SharedWebSocketContext.Provider>)
    expect(region().textContent).toBe('')
  })

  it('speaks anything sent through announce()', () => {
    mount()
    act(() => { announce('Saved') })
    expect(region().textContent).toContain('Saved')
  })
})
