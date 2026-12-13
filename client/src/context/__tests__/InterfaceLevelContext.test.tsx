import { act, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '../../test-utils'
import userEvent from '@testing-library/user-event'
import { InterfaceLevelProvider, useInterfaceLevel } from '../InterfaceLevelContext'
import { ConceptHint } from '../../components/ConceptHint'
import { SharedWebSocketContext } from '../../hooks/useSharedWebSocket'
import { tourRunning } from '../../features/onboarding/lib/tour-model'
import { INTERFACE_CACHE_KEY, applyInterfacePatch, hasHiddenConcepts, isConceptVisible, isHintPending, readInterfaceState } from '../../lib/interface-level'
import { HEAVY_USER, NEW_USER, USER_WITH_SPECS, interfaceServer } from '../../__tests__/fixtures/interface-states'
import { OPEN_DOCS_EVENT } from '../../lib/docs-events'

function Probe() {
  const { isVisible, state } = useInterfaceLevel()
  return (
    <p data-testid="probe">
      {(['board', 'specs', 'rails', 'intent', 'loops'] as const).filter((concept) => isVisible(concept)).join(',')}|{state?.effective ?? 'unknown'}
    </p>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  tourRunning.set(false)
})
beforeEach(() => localStorage.clear())

describe('interface level model', () => {
  it('reads the wire record defensively: unknown shows everything, a missing key never hides', () => {
    expect(readInterfaceState(null)).toBeNull()
    expect(readInterfaceState({ effective: 'weird' })).toBeNull()
    expect(readInterfaceState({ effective: 'guided', concepts: { board: false } })?.concepts).toEqual({ board: false, specs: true, rails: true, intent: true, loops: true })
    expect(isConceptVisible(null, 'board')).toBe(true)
    expect(isHintPending(null, 'mission')).toBe(false)
    expect(hasHiddenConcepts(null)).toBe(false)
  })

  it('knows when something is still hidden, and what a patch changes', () => {
    expect(hasHiddenConcepts(NEW_USER)).toBe(true)
    expect(hasHiddenConcepts(HEAVY_USER)).toBe(false)
    // Intent has no chrome of its own: it alone does not justify "Show everything".
    expect(hasHiddenConcepts({ ...NEW_USER, concepts: { board: true, specs: true, rails: true, loops: true, intent: false } })).toBe(false)
    const revealed = applyInterfacePatch(NEW_USER, { reveal: ['specs'] })
    expect(revealed.concepts).toMatchObject({ specs: true, board: true, loops: false })
    expect(applyInterfacePatch(NEW_USER, { level: 'full' })).toMatchObject({ effective: 'full', concepts: { loops: true } })
    expect(applyInterfacePatch(USER_WITH_SPECS, { seeHints: ['spec'] }).hintsSeen).toEqual(['mission', 'spec'])
  })
})

describe('InterfaceLevelProvider', () => {
  it('a new user sees nothing but the chat; a user with specs sees the Board; an existing heavy user sees everything', async () => {
    for (const [state, expected] of [[NEW_USER, '|guided'], [USER_WITH_SPECS, 'board,specs|guided'], [HEAVY_USER, 'board,specs,rails,intent,loops|full']] as const) {
      vi.stubGlobal('fetch', vi.fn(interfaceServer(state).fetch))
      const { unmount } = render(<InterfaceLevelProvider><Probe /></InterfaceLevelProvider>)
      await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent(expected))
      unmount()
      localStorage.clear()
    }
  })

  it('shows everything while unknown or when the server cannot answer, and nothing without a provider', async () => {
    render(<Probe />)
    expect(screen.getByTestId('probe')).toHaveTextContent('board,specs,rails,intent,loops|unknown')
    vi.stubGlobal('fetch', vi.fn(interfaceServer(NEW_USER, { fail: true }).fetch))
    render(<InterfaceLevelProvider><Probe /></InterfaceLevelProvider>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getAllByTestId('probe')[1]).toHaveTextContent('board,specs,rails,intent,loops|unknown')
  })

  it('remembers the last answer for the next first paint', async () => {
    vi.stubGlobal('fetch', vi.fn(interfaceServer(USER_WITH_SPECS).fetch))
    const { unmount } = render(<InterfaceLevelProvider><Probe /></InterfaceLevelProvider>)
    await waitFor(() => expect(localStorage.getItem(INTERFACE_CACHE_KEY)).toContain('"guided"'))
    unmount()
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    render(<InterfaceLevelProvider><Probe /></InterfaceLevelProvider>)
    expect(screen.getByTestId('probe')).toHaveTextContent('board,specs|guided')
  })

  it('records a first use made before the server answered once it does', async () => {
    const server = interfaceServer(NEW_USER)
    let answer: () => void = () => {}
    const gate = new Promise<void>((resolve) => { answer = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => { if (!init?.method) await gate; return server.fetch(url, init) }))
    function OpenLoops() {
      const { reveal } = useInterfaceLevel()
      useEffect(() => { reveal('loops') }, [reveal])
      return null
    }
    render(<InterfaceLevelProvider><OpenLoops /><Probe /></InterfaceLevelProvider>)
    expect(server.patches).toEqual([])
    answer()
    await waitFor(() => expect(server.patches).toEqual([{ reveal: ['loops'] }]))
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('loops|guided'))
  })

  it('applies a change made elsewhere (Settings, MCP) from the desktop.interface broadcast', async () => {
    vi.stubGlobal('fetch', vi.fn(interfaceServer(NEW_USER).fetch))
    const handlers = new Map<string, (msg: unknown) => void>()
    const ws = { registerHandler: (id: string, fn: (msg: unknown) => void) => { handlers.set(id, fn) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' as const }
    render(<SharedWebSocketContext.Provider value={ws}><InterfaceLevelProvider><Probe /></InterfaceLevelProvider></SharedWebSocketContext.Provider>)
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('|guided'))
    act(() => { for (const fn of handlers.values()) fn({ type: 'desktop.interface', state: HEAVY_USER }) })
    expect(screen.getByTestId('probe')).toHaveTextContent('board,specs,rails,intent,loops|full')
  })
})

describe('ConceptHint (coming from Claude Code / Codex)', () => {
  it('shows once: recorded as seen when it appears, never again after a remount', async () => {
    const server = interfaceServer(NEW_USER)
    vi.stubGlobal('fetch', vi.fn(server.fetch))
    const { unmount } = render(<InterfaceLevelProvider><ConceptHint id="intent" /><ConceptHint id="intent" /></InterfaceLevelProvider>)
    const hint = await screen.findByTestId('concept-hint-intent')
    expect(hint).toHaveTextContent('Coming from Claude Code or Codex?')
    expect(hint).toHaveTextContent('An Intent is a Claude Code or Codex session in its own worktree that Specrails can verify and deliver.')
    // Two places met Intent at once: one note, one record.
    expect(screen.getAllByTestId('concept-hint-intent')).toHaveLength(1)
    await waitFor(() => expect(server.patches).toEqual([{ seeHints: ['intent'] }]))
    unmount()
    render(<InterfaceLevelProvider><ConceptHint id="intent" /></InterfaceLevelProvider>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByTestId('concept-hint-intent')).not.toBeInTheDocument()
    expect(server.patches).toHaveLength(1)
  })

  it('is dismissible and links to its glossary entry', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(interfaceServer(NEW_USER).fetch))
    const opened = vi.fn()
    window.addEventListener(OPEN_DOCS_EVENT, opened)
    try {
      render(<InterfaceLevelProvider><ConceptHint id="rail" /></InterfaceLevelProvider>)
      await screen.findByTestId('concept-hint-rail')
      await user.click(screen.getByTestId('concept-hint-rail-glossary'))
      expect((opened.mock.calls[0][0] as CustomEvent).detail.target).toEqual({ category: 'getting-started', slug: 'glossary', anchor: 'rail' })
      await user.click(screen.getByRole('button', { name: 'Hide this tip' }))
      expect(screen.queryByTestId('concept-hint-rail')).not.toBeInTheDocument()
    } finally { window.removeEventListener(OPEN_DOCS_EVENT, opened) }
  })

  it('never shows to an existing install, nor before the server answered, nor without the provider', async () => {
    vi.stubGlobal('fetch', vi.fn(interfaceServer(HEAVY_USER).fetch))
    render(<InterfaceLevelProvider><ConceptHint id="mission" /></InterfaceLevelProvider>)
    render(<ConceptHint id="spec" />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByTestId('concept-hint-mission')).not.toBeInTheDocument()
    expect(screen.queryByTestId('concept-hint-spec')).not.toBeInTheDocument()
  })

  it('waits while a tour card is on screen', async () => {
    vi.stubGlobal('fetch', vi.fn(interfaceServer(NEW_USER).fetch))
    tourRunning.set(true)
    render(<InterfaceLevelProvider><ConceptHint id="mission" /></InterfaceLevelProvider>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByTestId('concept-hint-mission')).not.toBeInTheDocument()
    act(() => tourRunning.set(false))
    expect(await screen.findByTestId('concept-hint-mission')).toBeInTheDocument()
  })

  it('shows again after "Show the tips again"', async () => {
    const server = interfaceServer({ ...NEW_USER, hintsSeen: ['loop'] })
    vi.stubGlobal('fetch', vi.fn(server.fetch))
    function Reset() {
      const { resetHints } = useInterfaceLevel()
      return <button type="button" onClick={() => { void resetHints() }}>reset</button>
    }
    const user = userEvent.setup()
    render(<InterfaceLevelProvider><Reset /><ConceptHint id="loop" /></InterfaceLevelProvider>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByTestId('concept-hint-loop')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'reset' }))
    expect(await screen.findByTestId('concept-hint-loop')).toBeInTheDocument()
    expect(server.patches).toEqual([{ hintsSeen: [] }, { seeHints: ['loop'] }])
  })
})
