import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '../../../../test-utils'
import { AgentWorkspaceSidebar } from '../AgentWorkspaceSidebar'
import { InterfaceLevelProvider } from '../../../../context/InterfaceLevelContext'
import { HEAVY_USER, NEW_USER, USER_WITH_SPECS, interfaceServer } from '../../../../__tests__/fixtures/interface-states'
import type { InterfaceState } from '../../../../lib/interface-level'

const desktopState = vi.hoisted(() => ({ activeProjectId: 'project-1' as string | null }))
const toggleSpecsPane = vi.hoisted(() => vi.fn())
const chatState = vi.hoisted(() => ({ active: { id: 'conversation-1' } as { id: string } | null }))
vi.mock('../../../../hooks/useDesktop', async () => {
  const actual = await vi.importActual<typeof import('../../../../hooks/useDesktop')>('../../../../hooks/useDesktop')
  return {
    ...actual,
    useDesktop: () => ({
      activeProjectId: desktopState.activeProjectId,
      projects: [{
        id: 'project-1',
        slug: 'project-1',
        name: 'Project 1',
        path: '/tmp/project-1',
        db_path: '/tmp/project-1/.specrails/specrails.db',
        provider: 'claude',
        providers: ['claude'],
        added_at: '2026-01-01T00:00:00Z',
        last_seen_at: '2026-01-01T00:00:00Z',
      }],
    }),
  }
})

vi.mock('../../../terminals/context/TerminalsContext', () => ({
  useTerminals: () => ({ togglePanel: vi.fn(), getState: () => ({ visibility: 'hidden' }) }),
}))

const workspaceState = vi.hoisted(() => ({ jobsPaneOpen: false, codePaneOpen: false }))
vi.mock('../../context/AgentWorkspaceContext', () => ({
  useAgentWorkspace: () => ({
    toggleJobsPane: vi.fn(),
    toggleAnalyticsPane: vi.fn(),
    openBrowser: vi.fn(),
    toggleCodePane: vi.fn(),
    toggleSpecsPane,
    specsPaneOpen: false,
    jobsPaneOpen: workspaceState.jobsPaneOpen,
    codePaneOpen: workspaceState.codePaneOpen,
    analyticsPaneOpen: false,
    browserOpen: false,
  }),
}))

vi.mock('../../context/AgentChatContext', () => ({
  useAgentChat: () => ({ active: chatState.active, builderMode: { active: false, enter: () => {}, exit: () => {}, session: { phase: 'chat', blueprint: null } } }),
}))

describe('AgentWorkspaceSidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    workspaceState.jobsPaneOpen = false
    desktopState.activeProjectId = 'project-1'
    workspaceState.codePaneOpen = false
    chatState.active = { id: 'conversation-1' }
  })

  it('shows workspace tools without the old Integrations entry', () => {
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    render(<AgentWorkspaceSidebar />)

    const toolLabels = screen.getAllByRole('button').map((button) => button.textContent)
    expect(toolLabels).toEqual(expect.arrayContaining(['Rails', 'Files']))
    expect(screen.queryByRole('button', { name: /integrations/i })).not.toBeInTheDocument()
  })

  it('has no Terminal tool inside a mission (it is a tab of the mission) and keeps it without one', () => {
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    const { unmount } = render(<AgentWorkspaceSidebar />)
    expect(screen.queryByRole('button', { name: 'Terminal' })).not.toBeInTheDocument()
    unmount()
    chatState.active = null
    render(<AgentWorkspaceSidebar />)
    expect(screen.getByRole('button', { name: 'Terminal' })).toBeInTheDocument()
  })

  it('shows which workspace pane is open (aria-pressed + lit row)', () => {
    workspaceState.jobsPaneOpen = true
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    render(<AgentWorkspaceSidebar />)
    expect(screen.getByRole('complementary', { name: 'On workspace' })).toBeInTheDocument()
    const jobs = screen.getByRole('button', { name: 'Rails' })
    expect(jobs).toHaveAttribute('aria-pressed', 'true')
    expect(jobs.className).toContain('bg-muted')
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('a hidden rail never floats open on hover or focus', () => {
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-collapsed')
    render(<AgentWorkspaceSidebar />)
    const rail = screen.getByRole('complementary', { name: 'On workspace' })
    fireEvent.mouseEnter(rail)
    fireEvent.focus(rail)
    expect(screen.getByTestId('workspace-sidebar-panel')).toHaveAttribute('inert')
  })

  it('a docked (pinned) rail stays open when a section is chosen', () => {
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    render(<AgentWorkspaceSidebar />)
    fireEvent.click(screen.getByRole('button', { name: 'Specs' }))
    expect(screen.getByTestId('workspace-sidebar-panel')).not.toHaveAttribute('inert')
  })

  it('hides workspace tools completely when the sidebar is closed', () => {
    render(<AgentWorkspaceSidebar />)
    expect(screen.queryByRole('button', { name: 'Rails' })).not.toBeInTheDocument()
    expect(screen.getByTestId('workspace-sidebar-panel')).toHaveAttribute('inert')
  })

  it('[spec:mission-specs-pane/specs-pane-availability-and-exclusivity] Specs tool toggles the pane when a project is pinned', () => {
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    render(<AgentWorkspaceSidebar />)
    const specs = screen.getByRole('button', { name: 'Specs' })
    expect(specs).not.toBeDisabled()
    fireEvent.click(specs)
    expect(toggleSpecsPane).toHaveBeenCalledTimes(1)
  })

  it('[spec:mission-specs-pane/specs-pane-availability-and-exclusivity] Specs tool is disabled for a Home mission without a project', () => {
    desktopState.activeProjectId = null
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
    render(<AgentWorkspaceSidebar />)
    const specs = screen.getByRole('button', { name: /Specs/ })
    expect(specs).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(specs)
    expect(toggleSpecsPane).not.toHaveBeenCalled()
  })
})

describe('AgentWorkspaceSidebar progressive disclosure', () => {
  afterEach(() => vi.unstubAllGlobals())
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    workspaceState.jobsPaneOpen = false
    desktopState.activeProjectId = 'project-1'
    localStorage.setItem('specrails-desktop:sidebar-mode:right', 'pinned-open')
  })

  async function withState(state: InterfaceState) {
    vi.stubGlobal('fetch', vi.fn(interfaceServer(state).fetch))
    render(<InterfaceLevelProvider><AgentWorkspaceSidebar /></InterfaceLevelProvider>)
    // Loaded once the answer is cached for the next first paint.
    await vi.waitFor(() => expect(localStorage.getItem('specrails-desktop:interface')).toContain(state.baseline))
  }

  it('a new user sees the CLI tools only: no Rails or Specs until there are some', async () => {
    await withState(NEW_USER)
    expect(screen.queryByRole('button', { name: 'Rails' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Specs' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Files' })).toBeInTheDocument()
  })

  it('a user with specs gets Specs; Rails join with the first rail, or while its pane is open', async () => {
    await withState(USER_WITH_SPECS)
    expect(screen.getByRole('button', { name: 'Specs' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rails' })).not.toBeInTheDocument()
  })

  it('never hides an open pane', async () => {
    workspaceState.jobsPaneOpen = true
    await withState(NEW_USER)
    expect(screen.getByRole('button', { name: 'Rails' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('an existing heavy user keeps every tool', async () => {
    await withState(HEAVY_USER)
    expect(screen.getByRole('button', { name: 'Rails' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Specs' })).toBeInTheDocument()
  })
})
