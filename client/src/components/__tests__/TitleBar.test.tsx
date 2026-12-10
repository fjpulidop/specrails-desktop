/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'
import { SidebarPinProvider } from '../../context/SidebarPinContext'
import { ThemeProvider } from '../../features/settings/context/ThemeContext'
import { UiModeProvider } from '../../context/UiModeContext'
import { TitleBar as TitleBarComponent } from '../TitleBar'
import { OPEN_SHELL_TOOL_EVENT } from '../../lib/shell-tool-events'
import { useTitleBarToolsInset } from '../../lib/titlebar-tools-inset'

function TitleBar({ path = '/', showSidebarToggles }: { path?: string; showSidebarToggles?: boolean } = {}): ReactElement {
  return <MemoryRouter initialEntries={[path]}><TitleBarComponent showSidebarToggles={showSidebarToggles} /></MemoryRouter>
}

const mocks = vi.hoisted(() => ({
  minimize: vi.fn(),
  isMaximized: vi.fn(),
  onResized: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  useDesktop: vi.fn(),
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    minimize: mocks.minimize,
    isMaximized: mocks.isMaximized,
    onResized: mocks.onResized,
    toggleMaximize: mocks.toggleMaximize,
    close: mocks.close,
  }),
}))

vi.mock('../PlaceNavButtons', () => ({
  PlaceNavButtons: () => <div data-testid="place-nav" />,
}))

vi.mock('../../features/inbox/components/InboxButton', () => ({
  InboxButton: () => <button type="button" data-testid="inbox-button">Inbox</button>,
}))

vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => mocks.useDesktop(),
}))

describe('TitleBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isMaximized.mockResolvedValue(false)
    mocks.onResized.mockResolvedValue(() => {})
    mocks.useDesktop.mockReturnValue({
      projects: [{ id: 'p1', name: 'Project One' }],
      activeProjectId: 'p1',
    })
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  })

  it('[spec:mission-window-titlebar/other-windows-keep-their-title-bar] provides sidebar recovery controls outside Tauri', () => {
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    render(<TitleBar />)
    expect(screen.getByRole('button', { name: /left sidebar/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /right sidebar/i })).toBeInTheDocument()
    // The inbox works in the browser too, so its button is there as in the desktop title bar.
    expect(screen.getByTestId('inbox-button')).toBeInTheDocument()
  })

  it('labels the search shortcut for the keyboard in use (Ctrl on Windows and Linux)', () => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    render(<TitleBar />)
    expect(screen.getByTitle('Search (Ctrl+K)')).toBeInTheDocument()
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
  })

  it('exposes the platform shortcut and a name that leads with the visible project name', () => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    const { unmount } = render(<TitleBar />)
    const pill = screen.getByRole('button', { name: 'Search Project One' })
    expect(pill).toHaveAttribute('aria-keyshortcuts', 'Control+K')
    unmount()
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<TitleBar />)
    expect(screen.getByRole('button', { name: 'Search Project One' })).toHaveAttribute('aria-keyshortcuts', 'Meta+K')
  })

  it('uses theme tokens for the macOS overlay titlebar', () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<TitleBar />)

    const pill = screen.getByTitle('Search (⌘K)')
    expect(pill).toHaveAttribute('aria-keyshortcuts', 'Meta+K')
    const titlebar = pill.parentElement as HTMLElement
    expect(titlebar.tagName).toBe('HEADER')
    expect(titlebar.style.background).toBe('var(--color-background-deep)')
    expect(titlebar.style.borderBottom).toBe('1px solid var(--color-border)')
    expect(titlebar.style.height).toBe('36px')
    expect(pill).toHaveStyle({
      color: 'var(--color-foreground)',
    })
  })

  it('updates Windows maximize/restore controls after native resize and acts on this window', async () => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    let resized!: () => void
    const unlisten = vi.fn()
    mocks.onResized.mockImplementation(async (handler: () => void) => { resized = handler; return unlisten })
    const { unmount } = render(<TitleBar />)
    await waitFor(() => expect(mocks.isMaximized).toHaveBeenCalled())
    fireEvent.click(screen.getByLabelText('Maximize window'))
    expect(mocks.toggleMaximize).toHaveBeenCalledTimes(1)
    mocks.isMaximized.mockResolvedValue(true)
    await act(async () => { resized() })
    expect(screen.getByLabelText('Restore window')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Minimize window'))
    fireEvent.click(screen.getByLabelText('Close window'))
    expect(mocks.minimize).toHaveBeenCalledTimes(1)
    expect(mocks.close).toHaveBeenCalledTimes(1)
    unmount()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('toggles both sidebars from the titlebar without making buttons drag targets', () => {
    localStorage.clear()
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<SidebarPinProvider><TitleBar /></SidebarPinProvider>)
    // New users start with the left sidebar shown.
    const left = screen.getByRole('button', { name: 'Hide left sidebar' })
    expect(left).not.toHaveAttribute('data-tauri-drag-region')
    expect(left).toHaveAttribute('aria-pressed', 'true')
    expect(left.getAttribute('title')).toContain('⌘B')
    expect(left.getAttribute('title')).not.toContain('⌥')
    fireEvent.click(left)
    expect(screen.getByRole('button', { name: 'Show left sidebar' })).toBeInTheDocument()
    const right = screen.getByRole('button', { name: 'Show right sidebar' })
    expect(right).toHaveAttribute('aria-pressed', 'false')
    expect(right.getAttribute('title')).toContain('⌥⌘B')
    fireEvent.click(right)
    expect(screen.getByRole('button', { name: 'Hide right sidebar' })).toBeInTheDocument()
    localStorage.clear()
  })

  it('hides the right sidebar button where no right sidebar is mounted', () => {
    localStorage.clear()
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    const { unmount } = render(<SidebarPinProvider><TitleBar path="/docs" /></SidebarPinProvider>)
    expect(screen.queryByRole('button', { name: 'Show right sidebar' })).not.toBeInTheDocument()
    unmount()
    mocks.useDesktop.mockReturnValue({ projects: [], activeProjectId: null })
    render(<SidebarPinProvider><TitleBar /></SidebarPinProvider>)
    expect(screen.queryByRole('button', { name: 'Show right sidebar' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide left sidebar' })).toBeInTheDocument()
  })

  it.each(['web', 'macOS', 'Windows'])('keeps the right sidebar control between missions and settings on %s', (surface) => {
    localStorage.removeItem('specrails-desktop:sidebar-mode:right')
    if (surface === 'web') Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
    Object.defineProperty(navigator, 'platform', { value: surface === 'Windows' ? 'Win32' : 'MacIntel', configurable: true })
    render(
      <MemoryRouter>
        <UiModeProvider initialMode="agent" persist={false}>
          <SidebarPinProvider>
            <TitleBarComponent />
            <Link to="/settings">Project settings</Link>
            <Link to="/">Mission</Link>
          </SidebarPinProvider>
        </UiModeProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Show right sidebar' }))
    fireEvent.click(screen.getByRole('link', { name: 'Project settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide right sidebar' }))
    expect(screen.getByRole('button', { name: 'Show right sidebar' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Mission' }))
    expect(screen.getByRole('button', { name: 'Show right sidebar' })).toBeInTheDocument()
    localStorage.removeItem('specrails-desktop:sidebar-mode:right')
  })

  it('uses theme tokens for default window controls', () => {
    Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true })
    render(<TitleBar />)

    const titlebar = screen.getByLabelText('Minimize window').closest('[data-tauri-drag-region]') as HTMLElement
    expect(titlebar.style.background).toBe('var(--color-background-deep)')
    expect(titlebar.style.borderBottom).toBe('1px solid var(--color-border)')
    expect(screen.getByLabelText('Minimize window')).toHaveStyle({
      color: 'var(--color-muted-foreground)',
    })
  })

  it('[spec:mission-window-titlebar/mission-window-hides-sidebar-toggles] [spec:mission-window-titlebar/mission-window-keeps-the-rest-of-the-title-bar] omits both sidebar buttons in the macOS mission window and keeps the rest of the bar', () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<SidebarPinProvider><TitleBar showSidebarToggles={false} /></SidebarPinProvider>)
    expect(screen.queryByRole('button', { name: /left sidebar/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /right sidebar/i })).not.toBeInTheDocument()
    const pill = screen.getByTitle('Search (⌘K)')
    expect(pill).toBeInTheDocument()
    const leftCluster = screen.getByTestId('place-nav').parentElement as HTMLElement
    expect(leftCluster).toHaveClass('ml-[80px]')
    expect(leftCluster.parentElement).toBe(pill.parentElement)
  })

  it('[spec:mission-window-titlebar/mission-window-hides-sidebar-toggles] [spec:mission-window-titlebar/mission-window-keeps-the-rest-of-the-title-bar] omits sidebar buttons in the Windows/Linux mission window and keeps window controls', () => {
    Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true })
    render(<SidebarPinProvider><TitleBar showSidebarToggles={false} /></SidebarPinProvider>)
    expect(screen.queryByRole('button', { name: /left sidebar/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /right sidebar/i })).not.toBeInTheDocument()
    const minimize = screen.getByLabelText('Minimize window')
    fireEvent.click(minimize)
    fireEvent.click(screen.getByLabelText('Maximize window'))
    fireEvent.click(screen.getByLabelText('Close window'))
    expect(mocks.minimize).toHaveBeenCalledTimes(1)
    expect(mocks.toggleMaximize).toHaveBeenCalledTimes(1)
    expect(mocks.close).toHaveBeenCalledTimes(1)
    const controls = minimize.parentElement as HTMLElement
    expect(controls.style.minWidth).toBe('116px')
    expect(controls.style.justifyContent).toBe('flex-end')
  })

  it.each([['MacIntel'], ['Linux x86_64']])('[spec:mission-window-titlebar/other-windows-keep-their-title-bar] shows both sidebar buttons by default on %s', (platform) => {
    localStorage.clear()
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
    render(<SidebarPinProvider><TitleBar /></SidebarPinProvider>)
    expect(screen.getByRole('button', { name: 'Hide left sidebar' }).getAttribute('title')).toContain('B')
    expect(screen.getByRole('button', { name: 'Show right sidebar' })).toBeInTheDocument()
    localStorage.clear()
  })

  it('[spec:mission-window-titlebar/other-windows-keep-their-title-bar] titles the sidebar buttons with the ⌘B and ⌥⌘B shortcuts on macOS', () => {
    localStorage.clear()
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<SidebarPinProvider><TitleBar /></SidebarPinProvider>)
    expect(screen.getByRole('button', { name: 'Hide left sidebar' }).getAttribute('title')).toContain('⌘B')
    expect(screen.getByRole('button', { name: 'Show right sidebar' }).getAttribute('title')).toContain('⌥⌘B')
    localStorage.clear()
  })

  it('opens the app-level tools from the title bar, grouped and ordered, left of the inbox', () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    const opened: unknown[] = []
    const listener = (event: Event) => opened.push((event as CustomEvent).detail)
    window.addEventListener(OPEN_SHELL_TOOL_EVENT, listener)
    render(<SidebarPinProvider><TitleBar /></SidebarPinProvider>)
    const tools = screen.getAllByTestId(/^titlebar-tool-/)
    expect(tools.map(b => b.getAttribute('aria-label'))).toEqual([
      'Live board', 'All-projects analytics', 'Companion', 'Docs', 'Settings',
    ])
    for (const tool of tools) fireEvent.click(tool)
    expect(opened).toEqual(['live-board', 'analytics', 'companion', 'docs', 'settings'])
    window.removeEventListener(OPEN_SHELL_TOOL_EVENT, listener)
  })

  it('switches Graphite between light and dark, and saves the choice', async () => {
    const sent: unknown[] = []
    vi.spyOn(global, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') sent.push(JSON.parse(String(init.body)))
      return { ok: true, status: 200, json: async () => ({ theme: 'graphite' }) } as unknown as Response
    })
    localStorage.setItem('specrails-desktop:ui-theme', 'graphite')
    document.documentElement.dataset.theme = 'graphite'
    render(<ThemeProvider><SidebarPinProvider><TitleBar /></SidebarPinProvider></ThemeProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }))
    expect(document.documentElement.dataset.theme).toBe('graphite-light')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeEnabled())
    expect(sent).toEqual([{ theme: 'graphite-light' }])
    expect(localStorage.getItem('specrails-desktop:ui-theme')).toBe('graphite-light')
    localStorage.clear()
  })

  it('has no light / dark button in any other theme', () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => ({ theme: 'dracula' }) } as unknown as Response)
    localStorage.setItem('specrails-desktop:ui-theme', 'dracula')
    document.documentElement.dataset.theme = 'dracula'
    render(<ThemeProvider><SidebarPinProvider><TitleBar /></SidebarPinProvider></ThemeProvider>)
    expect(screen.queryByTestId('titlebar-theme-toggle')).not.toBeInTheDocument()
    localStorage.clear()
  })

  it('leaves the app-level tools out of mission windows', () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    render(<SidebarPinProvider><TitleBar showSidebarToggles={false} /></SidebarPinProvider>)
    expect(screen.queryAllByTestId(/^titlebar-tool-/)).toHaveLength(0)
  })

  it("publishes how far its first tool's icon sits from the right edge, for the right sidebar to align to", () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    const seen: Array<number | null> = []
    const Probe = () => { seen.push(useTitleBarToolsInset()); return null }
    const { unmount } = render(<SidebarPinProvider><TitleBar /><Probe /></SidebarPinProvider>)
    expect(seen.at(-1)).toBe(window.innerWidth)
    unmount()
  })
})
