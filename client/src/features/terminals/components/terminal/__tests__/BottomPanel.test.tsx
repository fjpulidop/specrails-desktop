/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { BottomPanel } from '../BottomPanel'
import { TerminalsProvider } from '../../../context/TerminalsContext'
import type { ProjectPanelState, TerminalRef } from '../../../context/TerminalsContext'
import { DEFAULT_TERMINAL_SETTINGS, type TerminalSettings } from '../../../../settings/lib/terminal-settings-types'
import { TERMINAL_SETTINGS_UPDATED_EVENT } from '../../../../settings/lib/terminal-settings-events'
import { openExternalUrl } from '../../../../../lib/tauri-shell'

vi.mock('../../../../../lib/tauri-shell', () => ({
  isTauri: () => false,
  revealItemInDir: vi.fn(),
  openExternalUrl: vi.fn(),
}))

vi.mock('@xterm/xterm', () => {
  class Terminal {
    cols = 80; rows = 24; element: HTMLElement | null = null
    options = { fontSize: 12 }
    unicode = { activeVersion: '6' }
    buffer = { active: { cursorY: 0, viewportY: 0, length: 0, getLine: () => null } }
    modes = { mouseTrackingMode: 'none' }
    loadAddon = vi.fn(); open = (el: HTMLElement) => { this.element = el }
    focus = vi.fn(); write = vi.fn(); dispose = vi.fn()
    clear = vi.fn(); paste = vi.fn(); selectAll = vi.fn()
    getSelection = () => ''
    scrollToLine = vi.fn()
    attachCustomKeyEventHandler = vi.fn()
    onData = () => ({ dispose: vi.fn() })
    onResize = () => ({ dispose: vi.fn() })
  }
  return { Terminal }
})
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = vi.fn() } }))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    findNext = vi.fn(); findPrevious = vi.fn(); clearDecorations = vi.fn()
    onDidChangeResults = () => ({ dispose: vi.fn() })
  },
}))
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }))
vi.mock('@xterm/addon-image', () => ({ ImageAddon: class {} }))
vi.mock('@xterm/addon-ligatures', () => ({ LigaturesAddon: class {} }))
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss = vi.fn(); dispose = vi.fn() } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
class MockWebSocket extends EventTarget {
  readyState = 0; binaryType = 'arraybuffer'
  constructor(_url: string) { super() }
  send() {}; close() { this.readyState = 3 }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(globalThis as any).WebSocket = MockWebSocket

function wrap(node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <TerminalsProvider activeProjectId="p">{node}</TerminalsProvider>
    </MemoryRouter>,
  )
}

function makeState(overrides: Partial<ProjectPanelState> = {}): ProjectPanelState {
  return {
    visibility: 'restored',
    userHeight: 320,
    sessions: [],
    activeId: null,
    ...overrides,
  }
}

describe('BottomPanel', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.mocked(openExternalUrl).mockClear()
    localStorage.clear()
  })

  it('returns null when hidden', () => {
    const { queryByTestId } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'hidden' })} viewportHeight={800} statusBarHeight={28} />,
    )
    expect(queryByTestId('terminal-bottom-panel')).toBeNull()
  })

  it('renders at userHeight in restored mode', () => {
    const { getByTestId } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'restored', userHeight: 400 })} viewportHeight={800} statusBarHeight={28} />,
    )
    const panel = getByTestId('terminal-bottom-panel') as HTMLElement
    expect(panel.style.height).toBe('400px')
  })

  it('opens through a painted curtain frame in mission mode', () => {
    const rafCallbacks: FrameRequestCallback[] = []
    const requestFrame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    const cancelFrame = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})

    try {
      const { getByTestId, queryByTestId, rerender } = wrap(
        <BottomPanel projectId="p" state={makeState({ visibility: 'hidden', userHeight: 400 })} viewportHeight={800} statusBarHeight={0} />,
      )
      expect(queryByTestId('terminal-bottom-panel')).toBeNull()

      rerender(
        <MemoryRouter>
          <TerminalsProvider activeProjectId="p">
            <BottomPanel projectId="p" state={makeState({ visibility: 'restored', userHeight: 400 })} viewportHeight={800} statusBarHeight={0} />
          </TerminalsProvider>
        </MemoryRouter>,
      )

      const openingPanel = getByTestId('terminal-bottom-panel') as HTMLElement
      expect(openingPanel.style.height).toBe('0px')
      expect(openingPanel.style.transform).toBe('translateY(14px) scaleY(0.96)')

      act(() => { rafCallbacks.shift()?.(0) })
      expect(openingPanel.style.height).toBe('0px')

      act(() => { rafCallbacks.shift()?.(16) })
      expect(openingPanel.style.height).toBe('400px')
      expect(openingPanel.style.transform).toBe('translateY(0) scaleY(1)')
    } finally {
      requestFrame.mockRestore()
      cancelFrame.mockRestore()
    }
  })

  it('plays a curtain close before unmounting when hidden after being open', () => {
    vi.useFakeTimers()
    try {
      const { getByTestId, queryByTestId, rerender } = wrap(
        <BottomPanel projectId="p" state={makeState({ visibility: 'restored', userHeight: 400 })} viewportHeight={800} statusBarHeight={28} />,
      )
      expect((getByTestId('terminal-bottom-panel') as HTMLElement).style.height).toBe('400px')

      rerender(
        <MemoryRouter>
          <TerminalsProvider activeProjectId="p">
            <BottomPanel projectId="p" state={makeState({ visibility: 'hidden', userHeight: 400 })} viewportHeight={800} statusBarHeight={28} />
          </TerminalsProvider>
        </MemoryRouter>,
      )
      const closingPanel = getByTestId('terminal-bottom-panel') as HTMLElement
      expect(closingPanel.style.height).toBe('0px')
      expect(closingPanel.style.opacity).toBe('0')

      act(() => { vi.advanceTimersByTime(310) })
      expect(queryByTestId('terminal-bottom-panel')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses a stronger curtain offset without the footer bar', () => {
    vi.useFakeTimers()
    try {
      const { getByTestId, rerender } = wrap(
        <BottomPanel projectId="p" state={makeState({ visibility: 'restored', userHeight: 400 })} viewportHeight={800} statusBarHeight={0} />,
      )

      rerender(
        <MemoryRouter>
          <TerminalsProvider activeProjectId="p">
            <BottomPanel projectId="p" state={makeState({ visibility: 'hidden', userHeight: 400 })} viewportHeight={800} statusBarHeight={0} />
          </TerminalsProvider>
        </MemoryRouter>,
      )

      const closingPanel = getByTestId('terminal-bottom-panel') as HTMLElement
      expect(closingPanel.style.transform).toBe('translateY(14px) scaleY(0.96)')

      act(() => { vi.advanceTimersByTime(310) })
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders at viewport-statusbar in maximized mode', () => {
    const { getByTestId } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'maximized', userHeight: 400 })} viewportHeight={800} statusBarHeight={28} />,
    )
    const panel = getByTestId('terminal-bottom-panel') as HTMLElement
    expect(panel.style.height).toBe('772px')
  })

  it('clamps userHeight to maxHeight', () => {
    const { getByTestId } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'restored', userHeight: 10000 })} viewportHeight={800} statusBarHeight={28} />,
    )
    const panel = getByTestId('terminal-bottom-panel') as HTMLElement
    const h = parseInt(panel.style.height, 10)
    expect(h).toBeLessThanOrEqual(800 - 28 - 40)
    expect(h).toBeGreaterThanOrEqual(120)
  })

  it('shows empty placeholder when no sessions', () => {
    const { getByText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [] })} viewportHeight={800} statusBarHeight={28} />,
    )
    expect(getByText(/no terminals yet/i)).toBeDefined()
  })

  it('empty placeholder button fires create', () => {
    const { getAllByRole } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [] })} viewportHeight={800} statusBarHeight={28} />,
    )
    const buttons = getAllByRole('button', { name: /new terminal/i })
    // Placeholder CTA (text includes "New terminal"), not the + icon
    const placeholder = buttons.find((b) => b.textContent?.toLowerCase().includes('new terminal')) ?? buttons[buttons.length - 1]
    fireEvent.click(placeholder)
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(1)
  })

  it('renders sessions and sidebar when non-empty', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { getByText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    expect(getByText('zsh')).toBeDefined()
  })

  it('top-bar + button fires create action', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.click(getByLabelText(/^new terminal$/i))
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(1)
  })

  it('refreshes shortcut settings when terminal settings are saved', async () => {
    const oldSettings: TerminalSettings = {
      ...DEFAULT_TERMINAL_SETTINGS,
      browserShortcutUrl: 'https://old.example',
      quickScript: '',
    }
    const newSettings: TerminalSettings = {
      ...oldSettings,
      browserShortcutUrl: 'https://new.example',
      quickScript: 'npm test',
    }
    let resolved = oldSettings
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith('/terminal-settings')) {
        return Promise.resolve({ ok: true, json: async () => ({ resolved }) })
      }
      if (String(url).endsWith('/terminals')) {
        return Promise.resolve({ ok: true, json: async () => ({ sessions: [] }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({}) })
    })
    global.fetch = fetchMock

    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/terminal-settings'))).toBe(true)
    })
    // Same race as the refetch below: the initial fetch being issued does not
    // mean its response has reached state, so retry the click until the loaded
    // shortcut (not the default URL) is what opens.
    await waitFor(() => {
      fireEvent.click(getByLabelText('Open in browser'))
      expect(openExternalUrl).toHaveBeenLastCalledWith('https://old.example')
    })
    expect(getByLabelText('No active terminal to paste into')).toBeDisabled()

    resolved = newSettings
    window.dispatchEvent(new CustomEvent(TERMINAL_SETTINGS_UPDATED_EVENT, {
      detail: { mode: 'project', projectId: 'p' },
    }))

    await waitFor(() => {
      const terminalSettingsCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/terminal-settings'))
      expect(terminalSettingsCalls).toHaveLength(2)
    })
    // Wait for the refetch's state update to flush before asserting on
    // click side-effects — the fetch resolving and React updating state
    // are separate microtasks, and CI is slow enough to expose the race.
    await waitFor(() => {
      expect(getByLabelText('Paste quick script into active terminal')).not.toBeDisabled()
    })
    fireEvent.click(getByLabelText('Open in browser'))
    expect(openExternalUrl).toHaveBeenLastCalledWith('https://new.example')
  })

  it('kill-active button fires DELETE', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.click(getByLabelText(/kill active terminal/i))
    // Fetch called with DELETE method
    const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls
    const sawDelete = calls.some(([, init]) => init?.method === 'DELETE')
    expect(sawDelete).toBe(true)
  })

  // spec: project-terminal-panel/panel-top-bar-has-no-collapse-control-when-a-statusbar-is-present
  it('renders no collapse control above a StatusBar while maximize and kill remain', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { queryByLabelText, getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'restored', sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    expect(queryByLabelText(/collapse terminal panel/i)).toBeNull()
    expect(getByLabelText(/maximize panel/i)).toBeDefined()
    expect(getByLabelText(/kill active terminal/i)).toBeDefined()
  })

  // spec: project-terminal-panel/panel-top-bar-has-no-collapse-control-when-a-statusbar-is-present
  it('footerless panel keeps a collapse control that hides the panel without killing a PTY', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    localStorage.setItem('specrails-desktop:terminal-panel:p', JSON.stringify({ visibility: 'restored', userHeight: 320 }))
    const { getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ visibility: 'restored', sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={0} />,
    )
    fireEvent.click(getByLabelText(/collapse terminal panel/i))
    const stored = JSON.parse(localStorage.getItem('specrails-desktop:terminal-panel:p')!) as { visibility: string }
    expect(stored.visibility).toBe('hidden')
    const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  })

  it('maximize then restore toggles state', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'zsh', cols: 80, rows: 24, createdAt: 1 }
    const { getByLabelText, rerender } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.click(getByLabelText(/maximize panel/i))
    let stored = JSON.parse(localStorage.getItem('specrails-desktop:terminal-panel:p')!) as { visibility: string }
    expect(stored.visibility).toBe('maximized')
    rerender(
      <MemoryRouter>
        <TerminalsProvider activeProjectId="p">
          <BottomPanel projectId="p" state={makeState({ visibility: 'maximized', sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />
        </TerminalsProvider>
      </MemoryRouter>,
    )
    fireEvent.click(getByLabelText(/restore panel/i))
    stored = JSON.parse(localStorage.getItem('specrails-desktop:terminal-panel:p')!) as { visibility: string }
    expect(stored.visibility).toBe('restored')
  })

  it('sidebar rename triggers PATCH', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'initial', cols: 80, rows: 24, createdAt: 1 }
    const { getByText, getByDisplayValue } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.doubleClick(getByText('initial'))
    const input = getByDisplayValue('initial')
    fireEvent.change(input, { target: { value: 'renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const sawPatch = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.some(([, init]) => init?.method === 'PATCH')
    expect(sawPatch).toBe(true)
  })

  it('sidebar rename button triggers PATCH', () => {
    const s: TerminalRef = { id: 's1', projectId: 'p', name: 'initial', cols: 80, rows: 24, createdAt: 1 }
    const { getByLabelText, getByDisplayValue } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.click(getByLabelText(/rename initial/i))
    const input = getByDisplayValue('initial')
    fireEvent.change(input, { target: { value: 'renamed-from-button' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const sawPatch = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.some(([, init]) => init?.method === 'PATCH')
    expect(sawPatch).toBe(true)
  })

  it('sidebar ✕ triggers kill DELETE for that session', () => {
    const s1: TerminalRef = { id: 's1', projectId: 'p', name: 'one', cols: 80, rows: 24, createdAt: 1 }
    const s2: TerminalRef = { id: 's2', projectId: 'p', name: 'two', cols: 80, rows: 24, createdAt: 2 }
    const { getByLabelText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s1, s2], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    fireEvent.click(getByLabelText(/close two/i))
    const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls
    const sawDelete2 = calls.some(([url, init]) => init?.method === 'DELETE' && String(url).endsWith('/terminals/s2'))
    expect(sawDelete2).toBe(true)
  })

  it('sidebar click fires setActive', () => {
    const s1: TerminalRef = { id: 's1', projectId: 'p', name: 'one', cols: 80, rows: 24, createdAt: 1 }
    const s2: TerminalRef = { id: 's2', projectId: 'p', name: 'two', cols: 80, rows: 24, createdAt: 2 }
    const { getByText } = wrap(
      <BottomPanel projectId="p" state={makeState({ sessions: [s1, s2], activeId: 's1' })} viewportHeight={800} statusBarHeight={28} />,
    )
    // Should not throw; activeId tracking is via context state — we just exercise the handler
    fireEvent.click(getByText('two'))
  })
})
