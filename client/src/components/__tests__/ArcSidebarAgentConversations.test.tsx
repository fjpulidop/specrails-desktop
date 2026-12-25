import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '../../test-utils'
import { OPEN_PROJECT_SETTINGS_EVENT } from '../../lib/app-settings-events'
import { ArcSidebar } from '../ArcSidebar'
import type { DesktopProject } from '../../hooks/useDesktop'
import type { AgentConversation, ArchiveScope } from '../../features/missions/lib/agent-api'
import { cloudView } from '../../features/cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../features/cloud-profiles/lib/cloud-store'

const mockProjects: DesktopProject[] = [
  { id: 'proj-1', slug: 'proj-1', name: 'Project Alpha', path: '/alpha', db_path: '/alpha/.db', added_at: '', last_seen_at: '' },
  { id: 'proj-2', slug: 'proj-2', name: 'Project Beta', path: '/beta', db_path: '/beta/.db', added_at: '', last_seen_at: '' },
]

// Mutable so tests can move the active project the way a real switch would.
const desktopState = { activeProjectId: 'proj-1' }

const mockSetActiveProjectId = vi.fn()
vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: mockProjects,
    activeProjectId: desktopState.activeProjectId,
    setActiveProjectId: mockSetActiveProjectId,
    removeProject: vi.fn(),
    isLoading: false,
    addProject: vi.fn(),
  }),
}))

let sidebarUiMode = 'agent'
const mockToggleUiMode = vi.fn()
vi.mock('../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: sidebarUiMode, setUiMode: vi.fn(), toggleUiMode: mockToggleUiMode }),
}))

const toastMocks = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: toastMocks.error, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

function conv(id: string, title: string | null, pinned: string | null): AgentConversation {
  return {
    id, title, provider: 'claude', model: null, session_id: null,
    pinned_project_id: pinned, archivedAt: agentChatState.archivedIds.has(id) ? 'stamp' : null, reasoning_effort: null, created_at: '', updated_at: '',
    ...(agentChatState.elsewhere.has(id) ? { elsewhere: agentChatState.elsewhere.get(id) } : {}),
  }
}

const mockDeleteConversation = vi.fn((): Promise<void> => Promise.resolve())
const mockArchiveConversation = vi.fn(async (id: string) => { agentChatState.archivedIds.add(id) })
const mockUnarchiveConversation = vi.fn(async (id: string) => { agentChatState.archivedIds.delete(id) })
const mockSelectConversation = vi.fn(() => Promise.resolve())
const mockToggleFavoriteConversation = vi.fn()
const mockSetPinnedProject = vi.fn()
const mockRenameConversation = vi.fn((_id: string, _title: string): Promise<void> => Promise.resolve())

// Mutable so individual tests can activate a conversation / streaming state.
const agentChatState: {
  active: AgentConversation | null
  streamingIds: Set<string>
  unreadIds: Set<string>
  attentionIds: Set<string>
  attentionKinds: Map<string, 'decision' | 'failed'>
  archiveScope: ArchiveScope
  archivedIds: Set<string>
  loading: boolean
  empty: boolean
  favoriteIds: Set<string>
  elsewhere: Map<string, NonNullable<AgentConversation['elsewhere']>>
} = {
  active: null,
  streamingIds: new Set(),
  unreadIds: new Set(),
  attentionIds: new Set(),
  attentionKinds: new Map(),
  archiveScope: 'active', archivedIds: new Set(), loading: false, empty: false,
  favoriteIds: new Set(),
  elsewhere: new Map(),
}

let useRealChat = false
vi.mock('../../features/missions/context/AgentChatContext', async (original) => {
  const actual = await original<typeof import('../../features/missions/context/AgentChatContext')>()
  return { ...actual, useAgentChat: () => useRealChat ? actual.useAgentChat() : ({
    archiveScope: agentChatState.archiveScope,
    setArchiveScope: mockSetArchiveScope,
    conversationsLoading: agentChatState.loading,
    conversations: agentChatState.empty ? [] : [
      conv('c-1', 'Fix the build', 'proj-1'),
      conv('c-2', null, null),
      conv('c-3', 'Beta mission', 'proj-2'),
      conv('c-4', 'Ghost mission', 'proj-gone'),
    ],
    active: agentChatState.active,
    isStreaming: agentChatState.active ? agentChatState.streamingIds.has(agentChatState.active.id) : false,
    streamingConversationIds: agentChatState.streamingIds,
    unreadConversationIds: agentChatState.unreadIds,
    attentionConversationIds: agentChatState.attentionIds,
    attentionKinds: agentChatState.attentionKinds,
    favoriteConversationIds: agentChatState.favoriteIds,
    selectConversation: mockSelectConversation,
    archiveConversation: mockArchiveConversation,
    unarchiveConversation: mockUnarchiveConversation,
    deleteConversation: mockDeleteConversation,
    renameConversation: mockRenameConversation,
    toggleFavoriteConversation: mockToggleFavoriteConversation,
    startNewConversation: vi.fn(),
    setPinnedProject: mockSetPinnedProject,
  }) }
})

const mockSetArchiveScope = vi.fn((scope: ArchiveScope) => { agentChatState.archiveScope = scope })

const defaultProps = {
  onAddProject: vi.fn(),
  onOpenPlugins: vi.fn(),
}

function renderExpanded() {
  // New users start pinned open, so the tree labels render.
  return render(<ArcSidebar {...defaultProps} />)
}

function renderCollapsed() {
  window.localStorage.setItem('specrails-desktop:sidebar-mode:left', 'pinned-collapsed')
  return render(<ArcSidebar {...defaultProps} />)
}

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
  useRealChat = false
  sidebarUiMode = 'agent'
  agentChatState.archiveScope = 'active'
  agentChatState.archivedIds = new Set()
  agentChatState.loading = false
  agentChatState.empty = false
  desktopState.activeProjectId = 'proj-1'
  agentChatState.active = null
  agentChatState.streamingIds = new Set()
  agentChatState.unreadIds = new Set()
  agentChatState.attentionIds = new Set()
  agentChatState.attentionKinds = new Map()
  agentChatState.favoriteIds = new Set()
  agentChatState.elsewhere = new Map()
})

function conversationIcon(title: string): SVGElement {
  const row = screen.getAllByText(title)[0].closest('button')
  const icon = row?.querySelector('svg')
  expect(icon).toBeInTheDocument()
  return icon as SVGElement
}

describe('ArcSidebar agent-mode conversation rows', () => {
  it('renders project-pinned conversations under the auto-expanded active project', () => {
    renderExpanded()
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
  })

  it('[spec:mission-archive/mission-archive-row-actions] offers Archive without Delete on active rows', () => {
    renderExpanded()
    expect(screen.getByRole('button', { name: 'Archive “Fix the build”' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete “Fix the build”' })).not.toBeInTheDocument()
  })

  it('[spec:mission-archive/mission-archive-row-actions] first click arms confirm, second click deletes the conversation', () => {
    agentChatState.archiveScope = 'archived'
    agentChatState.archivedIds.add('c-1')
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Fix the build”' }))
    expect(mockDeleteConversation).not.toHaveBeenCalled()
    const confirmBtn = screen.getByRole('button', { name: 'Confirm deleting “Fix the build”' })
    fireEvent.click(confirmBtn)
    expect(mockDeleteConversation).toHaveBeenCalledWith('c-1')
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it('confirm state expires after 5 seconds without a second click', () => {
    vi.useFakeTimers()
    try {
      agentChatState.archiveScope = 'archived'
      agentChatState.archivedIds.add('c-1')
      renderExpanded()
      fireEvent.click(screen.getByRole('button', { name: 'Delete “Fix the build”' }))
      expect(screen.getByRole('button', { name: 'Confirm deleting “Fix the build”' })).toHaveTextContent('Delete?')
      act(() => { vi.advanceTimersByTime(3100) })
      expect(screen.getByRole('button', { name: 'Confirm deleting “Fix the build”' })).toBeInTheDocument()
      act(() => { vi.advanceTimersByTime(2000) })
      expect(screen.queryByRole('button', { name: 'Confirm deleting “Fix the build”' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Delete “Fix the build”' })).toBeInTheDocument()
      expect(mockDeleteConversation).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('delete click does not select the conversation (stopPropagation)', () => {
    agentChatState.archiveScope = 'archived'
    agentChatState.archivedIds.add('c-1')
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Fix the build”' }))
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it('favorite heart toggles a project mission without selecting it', () => {
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Add “Fix the build” to favorites' }))
    expect(mockToggleFavoriteConversation).toHaveBeenCalledWith('c-1')
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it('renders favorite missions above projects and removes them from the project tree', () => {
    agentChatState.favoriteIds = new Set(['c-1'])
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Favorite missions' }))
    expect(screen.getByText('Favorite missions')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove “Fix the build” from favorites' })).toBeInTheDocument()
    expect(screen.getAllByText('Fix the build')).toHaveLength(1)
  })

  it('hides favorite missions and their icon when the sidebar is hidden', () => {
    agentChatState.favoriteIds = new Set(['c-1'])
    renderCollapsed()
    expect(screen.queryByRole('button', { name: 'Favorite missions' })).not.toBeInTheDocument()
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('inert')
    expect(screen.queryByText('Favorite missions')).not.toBeInTheDocument()
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove “Fix the build” from favorites' })).not.toBeInTheDocument()
  })

  it('favorite missions section expands and collapses like a project tree', () => {
    agentChatState.favoriteIds = new Set(['c-1'])
    renderExpanded()
    expect(screen.queryByRole('button', { name: 'Remove “Fix the build” from favorites' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Favorite missions' }))
    expect(screen.getByRole('button', { name: 'Remove “Fix the build” from favorites' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Favorite missions' }))
    expect(screen.queryByRole('button', { name: 'Remove “Fix the build” from favorites' })).not.toBeInTheDocument()
  })

  it('removing a favorite from the favorite section calls the same toggle', () => {
    agentChatState.favoriteIds = new Set(['c-1'])
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Favorite missions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove “Fix the build” from favorites' }))
    expect(mockToggleFavoriteConversation).toHaveBeenCalledWith('c-1')
  })

  it('untitled Home conversation gets a delete button labelled with the fallback title', () => {
    agentChatState.archiveScope = 'archived'
    agentChatState.archivedIds.add('c-2')
    renderExpanded()
    // Home group renders null-pinned conversations behind its own toggle.
    fireEvent.click(screen.getByRole('button', { name: 'Unassigned missions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Untitled mission”' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm deleting “Untitled mission”' }))
    expect(mockDeleteConversation).toHaveBeenCalledWith('c-2')
  })

  describe('rename from the row menu', () => {
    const openRename = (title = 'Fix the build') => {
      fireEvent.contextMenu(screen.getByText(title), { clientX: 20, clientY: 20 })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
      return screen.getByTestId('conversation-rename-input') as HTMLInputElement
    }

    it('turns the name into a field with all of it selected; Enter saves and returns focus to the row', async () => {
      renderExpanded()
      const input = openRename()
      expect(input).toHaveValue('Fix the build')
      expect(input).toHaveFocus()
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Fix the build'.length])
      fireEvent.change(input, { target: { value: '  Fix the release build ' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(mockRenameConversation).toHaveBeenCalledOnce()
      expect(mockRenameConversation).toHaveBeenCalledWith('c-1', 'Fix the release build')
      expect(screen.queryByTestId('conversation-rename-input')).not.toBeInTheDocument()
      expect(mockSelectConversation).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByText('Fix the build').closest('button')).toHaveFocus())
    })

    it('a double-click on the name edits it too', () => {
      renderExpanded()
      fireEvent.doubleClick(screen.getByText('Fix the build'))
      const input = screen.getByTestId('conversation-rename-input') as HTMLInputElement
      expect(input).toHaveFocus()
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Fix the build'.length])
    })

    it('Escape keeps the old name; leaving the field saves; an unchanged name saves nothing', () => {
      renderExpanded()
      let input = openRename()
      fireEvent.change(input, { target: { value: 'Something else' } })
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(mockRenameConversation).not.toHaveBeenCalled()
      expect(screen.getByText('Fix the build')).toBeInTheDocument()

      input = openRename()
      fireEvent.blur(input)
      expect(mockRenameConversation).not.toHaveBeenCalled()

      input = openRename()
      fireEvent.change(input, { target: { value: 'Ship it' } })
      fireEvent.blur(input)
      expect(mockRenameConversation).toHaveBeenCalledWith('c-1', 'Ship it')
    })

    it('an untitled mission starts from an empty field; a failed save says so', async () => {
      mockRenameConversation.mockRejectedValueOnce(new Error('offline'))
      renderExpanded()
      fireEvent.click(screen.getByRole('button', { name: 'Unassigned missions' }))
      const input = openRename('Untitled mission')
      expect(input).toHaveValue('')
      fireEvent.change(input, { target: { value: 'Named' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      await waitFor(() => expect(toastMocks.error).toHaveBeenCalled())
    })

    it('keys typed in the field stay in it; the sidebar never selects text', () => {
      renderExpanded()
      expect(screen.getByTestId('arc-sidebar-panel')).toHaveClass('select-none')
      const input = openRename()
      expect(input).toHaveClass('select-text')
      const outside = vi.fn()
      document.addEventListener('keydown', outside)
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      document.removeEventListener('keydown', outside)
      expect(outside).not.toHaveBeenCalled()
      // Right-click in the field keeps the native editing menu.
      fireEvent.contextMenu(input)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
  })

  it('clicking the row itself selects the conversation', () => {
    renderExpanded()
    fireEvent.click(screen.getByText('Fix the build'))
    expect(mockSelectConversation).toHaveBeenCalledWith('c-1')
  })

  describe('selecting a mission follows its pinned project', () => {
    const openBetaMission = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expand Project Beta' }))
      return screen.getByText('Beta mission')
    }

    it('[spec:mission-project-follow/selecting-a-mission-activates-its-pinned-project] switches the active project to the mission\'s pinned project and selects it', () => {
      renderExpanded()
      fireEvent.click(openBetaMission())
      expect(mockSetActiveProjectId).toHaveBeenCalledWith('proj-2')
      expect(mockSelectConversation).toHaveBeenCalledWith('c-3')
    })

    it('[spec:mission-project-follow/selection-leaves-the-project-unchanged-when-there-is-nothing-to-switch-to] does not switch for a mission of the already-active project', () => {
      renderExpanded()
      fireEvent.click(screen.getByText('Fix the build'))
      expect(mockSetActiveProjectId).not.toHaveBeenCalled()
      expect(mockSelectConversation).toHaveBeenCalledWith('c-1')
    })

    it('[spec:mission-project-follow/selection-leaves-the-project-unchanged-when-there-is-nothing-to-switch-to] does not switch for a Home mission and still opens it', () => {
      renderExpanded()
      fireEvent.click(screen.getByRole('button', { name: 'Unassigned missions' }))
      fireEvent.click(screen.getByText('Untitled mission'))
      expect(mockSetActiveProjectId).not.toHaveBeenCalled()
      expect(mockSelectConversation).toHaveBeenCalledWith('c-2')
    })

    it('[spec:mission-project-follow/selection-leaves-the-project-unchanged-when-there-is-nothing-to-switch-to] does not switch for an unregistered project and still opens the mission', () => {
      renderExpanded()
      fireEvent.click(screen.getByRole('button', { name: 'Unassigned missions' }))
      fireEvent.click(screen.getByText('Ghost mission'))
      expect(mockSetActiveProjectId).not.toHaveBeenCalled()
      expect(mockSelectConversation).toHaveBeenCalledWith('c-4')
    })

    it('[spec:mission-project-follow/selecting-a-mission-activates-its-pinned-project] ends on the last selected mission\'s project for rapid A to B to A selections', () => {
      const view = render(<ArcSidebar {...defaultProps} />)
      fireEvent.click(openBetaMission())
      desktopState.activeProjectId = 'proj-2'
      view.rerender(<ArcSidebar {...defaultProps} />)
      fireEvent.click(screen.getByText('Fix the build'))
      expect(mockSetActiveProjectId.mock.calls).toEqual([['proj-2'], ['proj-1']])
    })

    it('[spec:mission-project-follow/the-switch-never-alters-pins-or-user-work] never rewrites a mission pin', () => {
      renderExpanded()
      fireEvent.click(openBetaMission())
      expect(mockSetPinnedProject).not.toHaveBeenCalled()
    })
  })

  it('sweeps the title shimmer while the active conversation streams', () => {
    agentChatState.active = conv('c-1', 'Fix the build', 'proj-1')
    agentChatState.streamingIds = new Set(['c-1'])
    renderExpanded()
    const overlay = document.querySelector('.title-shimmer')
    expect(overlay).toBeInTheDocument()
    expect(overlay?.textContent).toBe('Fix the build')
    expect(overlay?.className).toContain('opacity-100')
  })

  it('keeps the shimmer on a BACKGROUND conversation that is still streaming', () => {
    // Focus moved to c-2 (Home) while c-1's agent keeps working — the c-1 row
    // must keep its luminous working cue.
    agentChatState.active = conv('c-2', null, null)
    agentChatState.streamingIds = new Set(['c-1'])
    renderExpanded()
    const overlay = document.querySelector('.title-shimmer')
    expect(overlay).toBeInTheDocument()
    expect(overlay?.textContent).toBe('Fix the build')
    expect(overlay?.className).toContain('opacity-100')
  })

  it('marks a mission waiting for the person’s decision with a dot AND words (not color alone)', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    renderExpanded()
    const row = screen.getAllByText('Fix the build')[0].closest('button') as HTMLElement
    const mark = row.querySelector('[data-testid="mission-attention-mark"]') as HTMLElement
    expect(mark).toBeInTheDocument()
    expect(mark).toHaveAttribute('title', 'Waiting for your decision')
    expect(mark).toHaveTextContent('Waiting for your decision')
    expect(document.querySelectorAll('[data-testid="mission-attention-mark"]')).toHaveLength(1)
  })

  it('tells a failed run apart from a waiting decision, in words', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    agentChatState.attentionKinds = new Map([['c-1', 'failed']])
    renderExpanded()
    const mark = document.querySelector('[data-testid="mission-attention-mark"]') as HTMLElement
    expect(mark).toHaveAttribute('data-kind', 'failed')
    expect(mark).toHaveAttribute('title', 'Needs attention: something stopped')
    expect(mark).toHaveTextContent('Needs attention: something stopped')
    expect(mark).not.toHaveTextContent('Waiting for your decision')
  })

  it('marks unread background conversations calmly: accent icon, dot and words', () => {
    agentChatState.active = conv('c-2', null, null)
    agentChatState.unreadIds = new Set(['c-1'])
    renderExpanded()
    const icon = conversationIcon('Fix the build')
    expect(icon.className.baseVal).not.toContain('text-destructive')
    expect(icon.className.baseVal).toContain('conversation-unread-glow')
    const row = screen.getAllByText('Fix the build')[0].closest('button') as HTMLElement
    expect(row.querySelector('[data-testid="conversation-unread-dot"]')).toBeInTheDocument()
    expect(row).toHaveTextContent('Unread')
    expect(screen.getAllByText('Fix the build')[0].className).toContain('font-medium')
  })

  it('keeps the streaming title shimmer when a row is also unread', () => {
    agentChatState.active = conv('c-2', null, null)
    agentChatState.streamingIds = new Set(['c-1'])
    agentChatState.unreadIds = new Set(['c-1'])
    renderExpanded()
    const icon = conversationIcon('Fix the build')
    const overlay = document.querySelector('.title-shimmer')
    expect(icon.className.baseVal).toContain('conversation-unread-glow')
    expect(icon.className.baseVal).not.toContain('animate-pulse')
    // Running is the working lamp at the row's end, never a pulsing icon.
    expect(screen.getByTestId('conversation-live-dot')).toHaveAttribute('data-run-state', 'working')
    expect(overlay).toBeInTheDocument()
    expect(overlay?.textContent).toBe('Fix the build')
    expect(overlay?.className).toContain('opacity-100')
  })

  it('requests the selected project’s settings from the hover gear', () => {
    const listener = vi.fn()
    window.addEventListener(OPEN_PROJECT_SETTINGS_EVENT, listener, { once: true })
    render(<ArcSidebar {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Project Alpha' }))
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ detail: { projectId: 'proj-1', section: 'general' } }))
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it('no shimmer overlay when idle', () => {
    agentChatState.active = conv('c-1', 'Fix the build', 'proj-1')
    agentChatState.streamingIds = new Set()
    renderExpanded()
    expect(document.querySelector('.title-shimmer')).not.toBeInTheDocument()
  })

  it('conversation rows are real buttons with the actions as siblings (no nested controls)', () => {
    renderExpanded()
    const row = screen.getAllByText('Fix the build')[0].closest('button') as HTMLElement
    expect(row.querySelector('button')).toBeNull()
    expect(document.querySelector('[role="button"]')).toBeNull()
  })

  it('rolls a waiting mission up to its project row while the tree is closed', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    agentChatState.attentionKinds = new Map([['c-1', 'failed']])
    renderExpanded()
    // Close the auto-expanded tree.
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project Alpha' }))
    const projectRow = screen.getByText('Project Alpha').closest('button') as HTMLElement
    const mark = projectRow.querySelector('[data-testid="mission-attention-mark"]') as HTMLElement
    expect(mark).toHaveAttribute('data-kind', 'failed')
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
  })

  it('shows the rolled-up attention as a badge on the collapsed rail', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    renderCollapsed()
    expect(screen.getByTestId('project-attention-badge')).toBeInTheDocument()
  })

  it('hides Unassigned missions together with the sidebar', () => {
    renderCollapsed()
    expect(screen.queryByRole('button', { name: 'Unassigned missions' })).not.toBeInTheDocument()
    expect(screen.getByTestId('arc-sidebar-panel')).toHaveAttribute('inert')
  })

  it('reports a failed delete with a toast', async () => {
    mockDeleteConversation.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    agentChatState.archiveScope = 'archived'
    agentChatState.archivedIds.add('c-1')
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Fix the build”' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm deleting “Fix the build”' }))
    await act(async () => { await Promise.resolve() })
    expect(toastMocks.error).toHaveBeenCalledWith("Couldn't delete the mission. Try again.")
  })

  it('names the current mode in a labelled segmented control', () => {
    renderExpanded()
    const group = screen.getByRole('radiogroup', { name: 'Interface mode' })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Mission' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'Mission' }))
    expect(mockToggleUiMode).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }))
    expect(mockToggleUiMode).toHaveBeenCalledOnce()
  })

  it('arrow keys move focus to the other radio at once (no waiting for the transition)', () => {
    renderExpanded()
    const mission = screen.getByRole('radio', { name: 'Mission' })
    const board = screen.getByRole('radio', { name: 'Board' })
    mission.focus()
    fireEvent.keyDown(mission, { key: 'ArrowRight' })
    expect(mockToggleUiMode).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(board)
  })

  it('hides the mode switch together with the sidebar', () => {
    renderCollapsed()
    expect(screen.queryByRole('button', { name: 'Current mode: Mission. Click to switch.' })).not.toBeInTheDocument()
  })
})

const FILTER_LABEL = { all: 'All', active: 'Active', archived: 'Archived' } as const
const filterButton = () => screen.getByTestId('mission-filter')
/** Open the sidebar's one mission filter and pick a choice. */
function pickFilter(filter: keyof typeof FILTER_LABEL) {
  fireEvent.click(filterButton())
  fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${FILTER_LABEL[filter]}`) }))
}

describe('ArcSidebar mission filter', () => {
  const ACTIVE_ONLY_KEY = 'specrails-desktop:agentActiveOnly'

  it('[spec:mission-sidebar-active-filter/one-mission-filter-in-the-sidebar] offers one filter beside Projects with All, Active and Archived, All checked', () => {
    renderExpanded()
    const button = filterButton()
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('aria-label', 'Filter missions')
    expect(button.parentElement).toHaveTextContent('Projects')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    fireEvent.click(button)
    const items = screen.getAllByRole('menuitemradio')
    expect(items.map((item) => item.firstChild?.nextSibling?.firstChild?.textContent)).toEqual(['All', 'Active', 'Archived'])
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
  })

  it('[spec:mission-sidebar-active-filter/one-mission-filter-in-the-sidebar] is not rendered on the collapsed rail or in Board mode', () => {
    const view = renderCollapsed()
    expect(screen.queryByTestId('mission-filter')).not.toBeInTheDocument()
    view.unmount()
    localStorage.clear()
    sidebarUiMode = 'kanban'
    renderExpanded()
    expect(screen.queryByTestId('mission-filter')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/filter-state-is-visible] lights the icon (with a dot) and names the choice while filtered', () => {
    renderExpanded()
    expect(filterButton()).not.toHaveAttribute('data-filtered')
    expect(screen.queryByTestId('mission-filter-dot')).not.toBeInTheDocument()
    pickFilter('active')
    expect(filterButton()).toHaveAttribute('data-filtered', 'true')
    expect(filterButton()).toHaveAttribute('aria-label', 'Filter missions (showing: Active)')
    expect(screen.getByTestId('mission-filter-dot')).toBeInTheDocument()
    pickFilter('all')
    expect(filterButton()).not.toHaveAttribute('data-filtered')
  })

  it('[spec:mission-sidebar-active-filter/active-limits-missions-to-live-ones] shows only live missions across Home and project groups', () => {
    agentChatState.streamingIds = new Set(['c-1'])
    renderExpanded()
    pickFilter('active')
    expect(screen.getAllByText('Fix the build').length).toBeGreaterThan(0)
    expect(screen.queryByText('Unassigned missions')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/active-limits-missions-to-live-ones] keeps a live favorite and drops a non-live one', () => {
    agentChatState.favoriteIds = new Set(['c-1', 'c-2'])
    agentChatState.streamingIds = new Set(['c-1'])
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    renderExpanded()
    fireEvent.click(screen.getByRole('button', { name: 'Favorite missions' }))
    expect(screen.getAllByText('Fix the build').length).toBeGreaterThan(0)
    expect(screen.queryByText('Untitled mission')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/active-limits-missions-to-live-ones] hides the favorites group when no favorite is live', () => {
    agentChatState.favoriteIds = new Set(['c-1'])
    agentChatState.streamingIds = new Set(['c-2'])
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    renderExpanded()
    expect(screen.queryByText('Favorite missions')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/active-limits-missions-to-live-ones] lists every mission again with All', () => {
    agentChatState.streamingIds = new Set(['c-1'])
    renderExpanded()
    pickFilter('active')
    pickFilter('all')
    expect(screen.getByText('Unassigned missions')).toBeInTheDocument()
    expect(screen.getAllByText('Fix the build').length).toBeGreaterThan(0)
  })

  it('[spec:mission-sidebar-active-filter/open-mission-stays-visible] keeps the open mission visible even when it is not live', () => {
    agentChatState.active = conv('c-1', 'Fix the build', 'proj-1')
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    renderExpanded()
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
    expect(screen.queryByText('No mission is working right now')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/empty-groups-and-empty-state] shows the empty state when nothing is working', () => {
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    renderExpanded()
    expect(screen.getByText('No mission is working right now')).toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/live-updates-without-reload] drops a mission that stops being live without a reload', () => {
    agentChatState.streamingIds = new Set(['c-1'])
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    const { rerender } = render(<ArcSidebar {...defaultProps} />)
    expect(screen.getAllByText('Fix the build').length).toBeGreaterThan(0)
    agentChatState.streamingIds = new Set()
    rerender(<ArcSidebar {...defaultProps} />)
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/live-updates-without-reload] shows a mission that starts streaming without a reload', () => {
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    const { rerender } = render(<ArcSidebar {...defaultProps} />)
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
    expect(screen.getByText('No mission is working right now')).toBeInTheDocument()
    agentChatState.streamingIds = new Set(['c-1'])
    rerender(<ArcSidebar {...defaultProps} />)
    expect(screen.getAllByText('Fix the build').length).toBeGreaterThan(0)
    expect(screen.queryByText('No mission is working right now')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/filter-state-persists] persists the choice and restores it after an unmount and remount', () => {
    const first = render(<ArcSidebar {...defaultProps} />)
    pickFilter('active')
    expect(window.localStorage.getItem(ACTIVE_ONLY_KEY)).toBe('true')
    first.unmount()
    render(<ArcSidebar {...defaultProps} />)
    expect(filterButton()).toHaveAttribute('aria-label', 'Filter missions (showing: Active)')
  })

  it('[spec:mission-sidebar-active-filter/filter-state-persists] falls back to All for a corrupt stored value', () => {
    window.localStorage.setItem(ACTIVE_ONLY_KEY, '{oops')
    renderExpanded()
    expect(filterButton()).not.toHaveAttribute('data-filtered')
  })

  it('[spec:mission-sidebar-active-filter/live-updates-without-reload] keeps filtering on the collapsed rail (a waiting, non-live mission no longer rolls up)', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    agentChatState.attentionKinds = new Map([['c-1', 'failed']])
    window.localStorage.setItem(ACTIVE_ONLY_KEY, 'true')
    renderCollapsed()
    expect(screen.queryByTestId('project-attention-badge')).not.toBeInTheDocument()
  })

  it('[spec:mission-sidebar-active-filter/live-updates-without-reload] the collapsed rail shows the waiting mission with All', () => {
    agentChatState.attentionIds = new Set(['c-1'])
    agentChatState.attentionKinds = new Map([['c-1', 'failed']])
    renderCollapsed()
    expect(screen.getByTestId('project-attention-badge')).toBeInTheDocument()
  })
})

describe('sidebar archived missions', () => {
  it('[spec:mission-archive/archived-missions-in-the-sidebar-filter] Archived lists only archived missions; All and Active list none', () => {
    agentChatState.archivedIds = new Set(['c-1', 'c-2'])
    agentChatState.active = conv('c-1', 'Fix the build', 'proj-1')
    agentChatState.favoriteIds = new Set(['c-1'])
    localStorage.setItem('specrails-desktop:agentTreeExpanded', JSON.stringify(['__favorites__', '__home__', 'proj-2']))
    const view = renderExpanded()
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
    expect(screen.queryByText('Untitled mission')).not.toBeInTheDocument()
    expect(screen.getByText('Beta mission')).toBeInTheDocument()
    pickFilter('archived')
    view.rerender(<ArcSidebar {...defaultProps} />)
    expect(mockSetArchiveScope).toHaveBeenCalledWith('archived')
    expect(filterButton()).toHaveAttribute('aria-label', 'Filter missions (showing: Archived)')
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
    expect(screen.getByText('Untitled mission')).toBeInTheDocument()
    expect(screen.queryByText('Beta mission')).not.toBeInTheDocument()
    pickFilter('all')
    view.rerender(<ArcSidebar {...defaultProps} />)
    expect(screen.getByText('Beta mission')).toBeInTheDocument()
    expect(screen.queryByText('Untitled mission')).not.toBeInTheDocument()
  })

  it('reads the retired "archived and current together" scope as All', () => {
    agentChatState.archiveScope = 'all'
    renderExpanded()
    expect(mockSetArchiveScope).toHaveBeenCalledWith('active')
  })

  it.each([['all', 'No missions yet'], ['active', 'No mission is working right now'], ['archived', 'No archived missions']] as const)('shows the empty %s state', (filter, text) => {
    agentChatState.archiveScope = filter === 'archived' ? 'archived' : 'active'
    if (filter === 'active') localStorage.setItem('specrails-desktop:agentActiveOnly', 'true')
    agentChatState.empty = true
    renderExpanded()
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('shows loading instead of a false empty state', () => {
    agentChatState.archiveScope = 'archived'
    agentChatState.empty = true
    agentChatState.loading = true
    renderExpanded()
    expect(screen.getAllByRole('status').some((status) => status.textContent === 'Loading missions…')).toBe(true)
    expect(screen.queryByText('No archived missions')).not.toBeInTheDocument()
  })

  it.each(['archived-first', 'active-first'])('Active and Archived replace each other (%s)', (order) => {
    agentChatState.archivedIds = new Set(['c-1'])
    agentChatState.streamingIds = new Set(['c-1'])
    const view = renderExpanded()
    const archived = () => { pickFilter('archived'); view.rerender(<ArcSidebar {...defaultProps} />) }
    const active = () => { pickFilter('active'); view.rerender(<ArcSidebar {...defaultProps} />) }
    if (order === 'archived-first') { archived(); active() } else { active(); archived() }
    const last = order === 'archived-first' ? 'Active' : 'Archived'
    expect(filterButton()).toHaveAttribute('aria-label', `Filter missions (showing: ${last})`)
    expect(localStorage.getItem('specrails-desktop:agentActiveOnly')).toBe(order === 'archived-first' ? 'true' : 'false')
    expect(mockSetArchiveScope).toHaveBeenLastCalledWith(order === 'archived-first' ? 'active' : 'archived')
  })
})

vi.mock('../../hooks/useSharedWebSocket', async (original) => ({
  ...await original<typeof import('../../hooks/useSharedWebSocket')>(),
  useSharedWebSocket: () => ({ registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' }),
}))
vi.mock('../../features/missions/lib/agent-api', async (original) => ({
  ...await original<typeof import('../../features/missions/lib/agent-api')>(),
  listAgentConversations: vi.fn(async () => []),
  getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
  getAvailableProviders: vi.fn(async () => ({ any: true, installed: [] })),
  getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: '', turns: [] })),
}))
import { AgentChatProvider } from '../../features/missions/context/AgentChatContext'

it('restores the Archived choice across real-provider remounts', async () => {
  useRealChat = true
  const first = render(<AgentChatProvider><ArcSidebar {...defaultProps} /></AgentChatProvider>)
  expect(filterButton()).not.toHaveAttribute('data-filtered')
  pickFilter('archived')
  await waitFor(() => expect(screen.getByText('No archived missions')).toBeInTheDocument())
  expect(localStorage.getItem('specrails-desktop:missionArchiveScope')).toBe('archived')
  first.unmount()
  render(<AgentChatProvider><ArcSidebar {...defaultProps} /></AgentChatProvider>)
  expect(filterButton()).toHaveAttribute('aria-label', 'Filter missions (showing: Archived)')
  await waitFor(() => expect(screen.getByText('No archived missions')).toBeInTheDocument())
})

vi.mock('../../features/missions/hooks/useAgentLive', async (original) => {
  const actual = await original<typeof import('../../features/missions/hooks/useAgentLive')>()
  return { ...actual, useStreamingConversationIds: () => useRealChat ? actual.useStreamingConversationIds() : agentChatState.streamingIds }
})

describe('sidebar archive actions', () => {
  it.each(['project', 'favorite', 'home'])('[spec:mission-archive/mission-archive-row-actions] archives from the %s group without selecting', async (group) => {
    if (group === 'favorite') agentChatState.favoriteIds.add('c-1')
    localStorage.setItem('specrails-desktop:agentTreeExpanded', JSON.stringify(['__favorites__', '__home__']))
    renderExpanded()
    const id = group === 'home' ? 'c-2' : 'c-1'
    const label = group === 'home' ? 'Untitled mission' : 'Fix the build'
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `Archive “${label}”` })) })
    expect(mockArchiveConversation).toHaveBeenCalledWith(id)
    expect(mockSelectConversation).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: `Archive “${label}”` })).not.toBeInTheDocument()
    expect(mockDeleteConversation).not.toHaveBeenCalled()
  })

  it('[spec:mission-archive/mission-archive-row-actions] restores archived rows to Active and keeps favorite membership', async () => {
    agentChatState.archiveScope = 'archived'
    agentChatState.archivedIds.add('c-1')
    agentChatState.favoriteIds.add('c-1')
    localStorage.setItem('specrails-desktop:agentTreeExpanded', JSON.stringify(['__favorites__']))
    const view = renderExpanded()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore “Fix the build”' })) })
    expect(mockUnarchiveConversation).toHaveBeenCalledWith('c-1')
    expect(screen.queryByText('Fix the build')).not.toBeInTheDocument()
    pickFilter('all')
    view.rerender(<ArcSidebar {...defaultProps} />)
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
    expect(agentChatState.favoriteIds.has('c-1')).toBe(true)
  })

  it('[spec:mission-archive/mission-archive-row-actions] delegates open-mission selection to the archive context action', async () => {
    agentChatState.active = conv('c-1', 'Fix the build', 'proj-1')
    renderExpanded()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Archive “Fix the build”' })) })
    expect(mockArchiveConversation).toHaveBeenCalledWith('c-1')
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it.each([
    ['MISSION_LIVE', 'Wait for this mission to finish its work before archiving.'],
    ['network', 'Couldn’t archive the mission'],
  ])('shows %s errors without removing rows', async (code, message) => {
    mockArchiveConversation.mockRejectedValueOnce(Object.assign(new Error('refused'), { code }))
    renderExpanded()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Archive “Fix the build”' })) })
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
    expect(mockSelectConversation).not.toHaveBeenCalled()
  })

  it('disables duplicate pending actions', async () => {
    let finish!: () => void
    mockArchiveConversation.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    renderExpanded()
    const button = screen.getByRole('button', { name: 'Archive “Fix the build”' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(mockArchiveConversation).toHaveBeenCalledOnce()
    await act(async () => { finish() })
    expect(button).not.toBeDisabled()
  })
})

describe('a mission that another computer has', () => {
  const tower = { computerId: 'tower', name: 'Tower' }
  const seenAt = (lastSeenAt: string): void => act(() => cloudStore.apply(cloudView({ computers: [{ id: 'tower', name: 'Tower', platform: 'win32', state: 'approved', here: false, lastSeenAt }] })))
  afterEach(() => cloudStore.reset())
  const rowOf = (title: string) => screen.getByText(title).closest('button')!

  it('carries a quiet mark with the name of that computer', () => {
    const here = renderExpanded()
    expect(within(rowOf('Fix the build')).queryByTestId('mission-elsewhere')).toBeNull()
    here.unmount()
    agentChatState.elsewhere.set('c-1', tower)
    renderExpanded()
    const mark = within(rowOf('Fix the build')).getByTestId('mission-elsewhere')
    expect(mark).toHaveAttribute('title', 'On Tower')
    expect(mark.querySelector('[data-run-state]')).toBeNull()
    expect(rowOf('Fix the build')).toHaveAccessibleName(/On Tower/)
  })

  it('is seen working there, and neither runs nor counts as running here', () => {
    agentChatState.elsewhere.set('c-1', { ...tower, workingSince: '2026-12-23T10:00:00Z' })
    seenAt(new Date().toISOString())
    // What was streaming here until it went there.
    agentChatState.streamingIds = new Set(['c-1'])
    window.localStorage.setItem('specrails-desktop:agentActiveOnly', 'true')
    const working = renderExpanded()
    expect(screen.queryByText('Fix the build')).toBeNull()
    working.unmount()
    window.localStorage.removeItem('specrails-desktop:agentActiveOnly')
    renderExpanded()
    const row = rowOf('Fix the build')
    expect(within(row).getByTestId('mission-elsewhere')).toHaveAttribute('title', 'Working on Tower')
    expect(within(row).getByTestId('mission-elsewhere').querySelector('[data-run-state="working"]')).not.toBeNull()
    expect(within(row).queryByTestId('conversation-live-dot')).toBeNull()
    expect(row.querySelector('.title-shimmer')).toBeNull()
    // Once it has not been seen for a while nobody knows whether it goes on.
    seenAt('2026-12-23T10:00:00Z')
    expect(within(row).getByTestId('mission-elsewhere')).toHaveAttribute('title', 'On Tower')
  })

  it('can be forked and renamed from its menu; one that is here has no fork', async () => {
    const here = renderExpanded()
    fireEvent.contextMenu(rowOf('Fix the build'))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Create a fork' })).toBeNull()
    here.unmount()
    agentChatState.elsewhere.set('c-1', tower)
    renderExpanded()
    fireEvent.contextMenu(rowOf('Fix the build'))
    expect(await screen.findByRole('menuitem', { name: 'Create a fork' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
  })
})
