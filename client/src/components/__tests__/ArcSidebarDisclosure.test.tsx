import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '../../test-utils'
import userEvent from '@testing-library/user-event'
import { ArcSidebar } from '../ArcSidebar'
import { InterfaceLevelProvider } from '../../context/InterfaceLevelContext'
import { HEAVY_USER, NEW_USER, USER_WITH_SPECS, interfaceServer } from '../../__tests__/fixtures/interface-states'
import type { InterfaceState } from '../../lib/interface-level'

// Progressive disclosure in the left sidebar: the Board switch and Loops appear
// when they become useful; "Show everything" is there while something is hidden.

vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: [{ id: 'p1', slug: 'p1', name: 'Repo', path: '/repo', db_path: '/repo/.db', added_at: '', last_seen_at: '' }],
    activeProjectId: 'p1',
    setActiveProjectId: vi.fn(),
    removeProject: vi.fn(),
    reorderProjects: vi.fn(() => Promise.resolve()),
    isLoading: false,
  }),
}))

const mode = vi.hoisted(() => ({ uiMode: 'agent' as 'agent' | 'kanban' }))
vi.mock('../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: mode.uiMode, requestedMode: mode.uiMode, isPending: false, setUiMode: vi.fn(), toggleUiMode: vi.fn() }),
}))

const props = { onAddProject: vi.fn(), onOpenLoops: vi.fn(), onOpenPlugins: vi.fn() }

function renderWith(state: InterfaceState) {
  const server = interfaceServer(state)
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  render(<InterfaceLevelProvider><ArcSidebar {...props} /></InterfaceLevelProvider>)
  return server
}

beforeEach(() => {
  localStorage.clear()
  mode.uiMode = 'agent'
})
afterEach(() => vi.unstubAllGlobals())

describe('ArcSidebar progressive disclosure', () => {
  it('a new user lands on a chat: no Board switch, no Loops, a quiet "Show everything"', async () => {
    renderWith(NEW_USER)
    await screen.findByTestId('show-everything')
    expect(screen.queryByTestId('ui-mode-switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Loops' })).not.toBeInTheDocument()
    // What a CLI user already knows stays: missions, projects, plugins, search.
    expect(screen.getByRole('button', { name: 'Plugins' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add project' })).toBeInTheDocument()
  })

  it('a user with specs gets the Board switch; Loops waits for a loop', async () => {
    renderWith(USER_WITH_SPECS)
    await screen.findByTestId('show-everything')
    expect(screen.getByTestId('ui-mode-switch')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Loops' })).not.toBeInTheDocument()
  })

  it('an existing heavy user keeps everything, with no "Show everything"', async () => {
    renderWith(HEAVY_USER)
    await waitFor(() => expect(localStorage.getItem('specrails-desktop:interface')).toContain('"existing"'))
    expect(screen.getByTestId('ui-mode-switch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Loops' })).toBeInTheDocument()
    expect(screen.queryByTestId('show-everything')).not.toBeInTheDocument()
  })

  it('never hides the Board switch while the Board is on screen', async () => {
    mode.uiMode = 'kanban'
    renderWith(NEW_USER)
    await screen.findByTestId('show-everything')
    expect(screen.getByTestId('ui-mode-switch')).toBeInTheDocument()
  })

  it('"Show everything" sets the interface level to full and shows every surface', async () => {
    const user = userEvent.setup()
    const server = renderWith(NEW_USER)
    await user.click(await screen.findByTestId('show-everything'))
    await waitFor(() => expect(server.patches).toContainEqual({ level: 'full' }))
    expect(await screen.findByTestId('ui-mode-switch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Loops' })).toBeInTheDocument()
    expect(screen.queryByTestId('show-everything')).not.toBeInTheDocument()
  })
})
