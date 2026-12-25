import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { render as baseRender, screen, fireEvent, act, waitFor } from '../../test-utils'
import { useSidebarPin } from '../../context/SidebarPinContext'
import { ArcSidebar } from '../ArcSidebar'
import type { DesktopProject } from '../../hooks/useDesktop'

function PinControls() {
  const { cycleLeftMode } = useSidebarPin()
  return <button onClick={cycleLeftMode}>Cycle sidebar from header</button>
}
function render(ui: React.ReactElement) { return baseRender(<>{ui}<PinControls /></>) }

const mockProjects: DesktopProject[] = [
  { id: 'proj-1', slug: 'proj-1', name: 'Project Alpha', path: '/alpha', db_path: '/alpha/.db', added_at: '', last_seen_at: '' },
  { id: 'proj-2', slug: 'proj-2', name: 'Project Beta', path: '/beta', db_path: '/beta/.db', added_at: '', last_seen_at: '' },
]

const mockSetActiveProjectId = vi.fn()
const mockRemoveProject = vi.fn()
const mockReorderProjects = vi.fn(() => Promise.resolve())

vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: mockProjects,
    activeProjectId: 'proj-1',
    setActiveProjectId: mockSetActiveProjectId,
    removeProject: mockRemoveProject,
    reorderProjects: mockReorderProjects,
    isLoading: false,
    addProject: vi.fn(),
  }),
}))

const defaultProps = {
  onAddProject: vi.fn(),
  onOpenLoops: vi.fn(),
  onOpenPlugins: vi.fn(),
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

const LEFT_MODE_KEY = 'specrails-desktop:sidebar-mode:left'
function startUnpinned() {
  window.localStorage.setItem(LEFT_MODE_KEY, 'unpinned')
}
function sidebarRoot(container: HTMLElement): Element {
  return container.querySelector('aside') as Element
}

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('ArcSidebar', () => {
  it('is a labelled landmark with labelled navigation lists', () => {
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByRole('complementary', { name: 'Projects and missions' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Projects' })).toBeInTheDocument()
  })

  it('does not offer the active-missions filter outside Mission mode', () => {
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.queryByRole('button', { name: 'Show only active missions' })).not.toBeInTheDocument()
  })

  it('leaves the app-level tools to the title bar (no footer rows)', () => {
    render(<ArcSidebar {...defaultProps} />)
    for (const name of ['Live board', 'All-projects analytics', 'Docs', 'Companion', 'Settings']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('renders pinned open by default for a new user', () => {
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'false')
  })

  it('reads the floating mode of earlier versions as hidden', () => {
    startUnpinned()
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('inert')
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'true')
  })

  it('the toggle only shows and hides the sidebar', () => {
    const { container } = render(<ArcSidebar {...defaultProps} />)
    const btn = () => screen.getByRole('button', { name: 'Cycle sidebar from header' })
    fireEvent.click(btn())
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'true')
    expect((sidebarRoot(container) as HTMLElement).style.width).toBe('0px')
    fireEvent.click(btn())
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'false')
    expect((sidebarRoot(container) as HTMLElement).style.width).toBe('300px')
  })

  it('never floats over the content: no hover edge and no overlay', () => {
    window.localStorage.setItem(LEFT_MODE_KEY, 'pinned-collapsed')
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.queryByTestId('sidebar-edge-left')).not.toBeInTheDocument()
    expect(screen.getByTestId('arc-sidebar-panel')).not.toHaveAttribute('data-overlay')
  })

  it('does not expand on mouse enter when pinned-collapsed', () => {
    vi.useFakeTimers()
    window.localStorage.setItem(LEFT_MODE_KEY, 'pinned-collapsed')
    const { container } = render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.mouseEnter(sidebarRoot(container))
    act(() => { vi.advanceTimersByTime(500) })
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'true')
  })

  it('stays expanded on mouse leave when pinned-open and reserves its width', () => {
    const { container } = render(<ArcSidebar {...defaultProps} />)
    fireEvent.mouseLeave(sidebarRoot(container))
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('aria-hidden', 'false')
    expect((sidebarRoot(container) as HTMLElement).style.width).toBe('300px')
  })

  it('[spec:app-area-chrome/sidebars-can-be-fully-hidden] hides all project tiles when explicitly hidden', () => {
    window.localStorage.setItem(LEFT_MODE_KEY, 'pinned-collapsed')
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getAllByTestId('project-monogram').map((el) => el.textContent)).toEqual(['PA', 'PB'])
    expect(screen.queryByRole('button', { name: 'Project Beta' })).not.toBeInTheDocument()
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('inert')
  })

  it('renders Add project button', () => {
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByRole('button', { name: /Add project/i })).toBeInTheDocument()
  })

  it('calls onAddProject when Add project button is clicked', () => {
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: /Add project/i }))
    expect(defaultProps.onAddProject).toHaveBeenCalledOnce()
  })

  it('renders project rows as real buttons with sibling actions', () => {
    render(<ArcSidebar {...defaultProps} />)
    const row = screen.getByText('Project Alpha').closest('button') as HTMLElement
    expect(row).toHaveAttribute('aria-current', 'page')
    expect(row.querySelector('button')).toBeNull()
    expect(screen.getByText('Project Beta')).toBeInTheDocument()
    expect(document.querySelector('[role="button"]')).toBeNull()
  })

  it('calls setActiveProjectId when a project is clicked', () => {
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.click(screen.getByText('Project Beta'))
    expect(mockSetActiveProjectId).toHaveBeenCalledWith('proj-2')
  })

  it('leaves Plugins route when active project is clicked in board mode', () => {
    render(
      <>
        <ArcSidebar {...defaultProps} />
        <LocationProbe />
      </>,
      { route: '/plugins' },
    )

    fireEvent.click(screen.getByText('Project Alpha'))

    expect(screen.getByTestId('location')).toHaveTextContent('/')
    expect(mockSetActiveProjectId).not.toHaveBeenCalled()
  })

  it('shows confirm prompt then removes project on second click', async () => {
    render(<ArcSidebar {...defaultProps} />)

    const removeBtn = screen.getByRole('button', { name: /Remove Project Beta/i })
    fireEvent.click(removeBtn)
    const confirm = screen.getByRole('button', { name: /Confirm remove Project Beta/i })
    expect(confirm).toHaveTextContent('Remove?')

    fireEvent.click(confirm)
    expect(mockRemoveProject).toHaveBeenCalledWith('proj-2')
  })

  it('says that a project could not be removed, and tries it again', async () => {
    const told = vi.spyOn(toast, 'error').mockReturnValue('told')
    mockRemoveProject.mockRejectedValueOnce(new Error('Failed to remove project: the disk is full'))
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: /Remove Project Beta/i }))
    fireEvent.click(screen.getByRole('button', { name: /Confirm remove Project Beta/i }))
    await waitFor(() => expect(told).toHaveBeenCalledWith('Failed to remove project', expect.objectContaining({ description: expect.stringContaining('the disk is full') })))
    const { action } = told.mock.calls[0][1] as unknown as { action: { onClick: () => void } }
    action.onClick()
    expect(mockRemoveProject.mock.calls).toEqual([['proj-2'], ['proj-2']])
    told.mockRestore()
  })

  it('keeps the remove confirmation armed for 5 seconds', () => {
    vi.useFakeTimers()
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: /Remove Project Beta/i }))
    act(() => { vi.advanceTimersByTime(3000) })
    expect(screen.getByRole('button', { name: /Confirm remove Project Beta/i })).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(2000) })
    expect(screen.queryByRole('button', { name: /Confirm remove Project Beta/i })).not.toBeInTheDocument()
  })
})

describe('removing a project without the hover X', () => {
  it('takes the hover X out of the Tab order and announces Delete on the row', () => {
    render(<ArcSidebar {...defaultProps} />)
    expect(screen.getByRole('button', { name: /Remove Project Beta/i })).toHaveAttribute('tabindex', '-1')
    const row = document.querySelector('[data-project-row="proj-2"]')!
    expect(row).toHaveAttribute('aria-keyshortcuts', 'Delete')
  })

  it('Delete on the focused row arms the confirmation and a second Delete removes the project', () => {
    render(<ArcSidebar {...defaultProps} />)
    const row = document.querySelector('[data-project-row="proj-2"]')!
    fireEvent.keyDown(row, { key: 'Delete' })
    expect(screen.getByRole('button', { name: /Confirm remove Project Beta/i })).toBeInTheDocument()
    expect(mockRemoveProject).not.toHaveBeenCalled()
    fireEvent.keyDown(row, { key: 'Delete' })
    expect(mockRemoveProject).toHaveBeenCalledWith('proj-2')
  })

  it('the context menu offers the same two-step removal and Escape dismisses it', () => {
    render(<ArcSidebar {...defaultProps} />)
    const row = document.querySelector('[data-project-row="proj-2"]')!
    fireEvent.contextMenu(row)
    const item = screen.getByRole('menuitem', { name: /Remove Project Beta/i })
    fireEvent.click(item)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm remove Project Beta/i })).toBeInTheDocument()
    expect(mockRemoveProject).not.toHaveBeenCalled()

    fireEvent.contextMenu(row)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})

describe('ArcSidebar project order', () => {
  beforeEach(() => { mockReorderProjects.mockClear() })

  it('moves a project from its row menu (the keyboard way to drag), offering only the moves that exist', () => {
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.contextMenu(document.querySelector('[data-project-row="proj-1"]')!)
    expect(screen.queryByRole('menuitem', { name: 'Move up' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }))
    expect(mockReorderProjects).toHaveBeenCalledWith(['proj-2', 'proj-1'])

    fireEvent.contextMenu(document.querySelector('[data-project-row="proj-2"]')!)
    expect(screen.queryByRole('menuitem', { name: 'Move down' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }))
    expect(mockReorderProjects).toHaveBeenLastCalledWith(['proj-2', 'proj-1'])
  })

  it('arrow keys walk the row menu', () => {
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.contextMenu(document.querySelector('[data-project-row="proj-1"]')!)
    const menu = screen.getByRole('menu')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Move down' }))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /Remove Project Alpha/ }))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Move down' }))
  })

  it('makes every project a drag target without adding a tab stop', () => {
    render(<ArcSidebar {...defaultProps} />)
    const sortable = screen.getByTestId('sortable-project-proj-1')
    expect(sortable).not.toHaveAttribute('tabindex')
    expect(sortable.querySelector('[data-project-handle]')).not.toBeNull()
  })
})

describe('projectMonogram', () => {
  it('uses the initials of the first two words, else the first two characters', async () => {
    const { projectMonogram } = await import('../ArcSidebar')
    expect(projectMonogram('specrails-desktop')).toBe('SD')
    expect(projectMonogram('Project Alpha')).toBe('PA')
    expect(projectMonogram('tetris')).toBe('TE')
    expect(projectMonogram('x')).toBe('X')
    expect(projectMonogram('---')).toBe('?')
  })
})

describe('ArcSidebar in a narrow window', () => {
  const originalMatchMedia = window.matchMedia
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
  })
  afterEach(() => { window.matchMedia = originalMatchMedia })

  it('stays docked and keeps the same show/hide toggle', () => {
    const { container } = render(<ArcSidebar {...defaultProps} onOpenLiveBoard={vi.fn()} />)
    const panel = screen.getByTestId('arc-sidebar-panel')
    expect(panel).toHaveAttribute('aria-hidden', 'false')
    expect((sidebarRoot(container) as HTMLElement).style.width).toBe('300px')
    expect(panel).not.toHaveAttribute('data-overlay')
    fireEvent.click(screen.getByText('Cycle sidebar from header'))
    expect(panel).toHaveAttribute('aria-hidden', 'true')
  })
})
