import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '../../../../test-utils'
import { useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom'
import DashboardPage from '../DashboardPage'
import type { LocalTicket } from '../../../../types'

vi.mock('../../../../lib/api', () => ({
  getApiBase: () => '/api',
}))

let activeThemeId = 'dracula'

vi.mock('../../../settings/context/ThemeContext', () => ({
  useActiveTheme: () => ({ id: activeThemeId }),
}))

vi.mock('../../../settings/components/theme-effects/Starfield', () => ({
  Starfield: () => <div data-testid="dashboard-starfield" />,
}))

vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: vi.fn(),
    unregisterHandler: vi.fn(),
    connectionStatus: 'connected',
  }),
}))

let mockTickets: LocalTicket[] = [
  {
    id: 1,
    title: 'Spec ticket',
    description: 'A spec',
    status: 'todo',
    priority: 'medium',
    labels: ['backend'],
    assignee: null,
    prerequisites: [],
    metadata: {},
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    created_by: 'user',
    source: 'propose-spec',
  },
]

const mockUpdateTicket = vi.fn()
const mockUpdateTicketStatus = vi.fn()
const mockDeleteTicket = vi.fn()
const mockCreateTicket = vi.fn()

vi.mock('../../../specs/hooks/useTickets', () => ({
  useTickets: () => ({
    tickets: mockTickets,
    isLoading: false,
    deleteTicket: mockDeleteTicket,
    updateTicket: mockUpdateTicket,
    updateTicketStatus: mockUpdateTicketStatus,
    createTicket: mockCreateTicket,
  }),
}))

// Mock SpecsBoard to expose onTicketClick for testing
const mockOnTicketClick = vi.fn()
vi.mock('../../../specs/components/SpecsBoard', () => ({
  SpecsBoard: ({ tickets, isLoading, onTicketClick, onTicketDelete, onTicketStatusChange, bulk }: {
    tickets: LocalTicket[]
    isLoading: boolean
    onTicketClick: (t: LocalTicket) => void
    onTicketDelete: (id: number) => void
    onTicketStatusChange: (id: number, status: 'done') => void
    bulk?: import('../../../specs/lib/bulk-actions').SpecBulkHandlers
  }) => (
    <div data-testid="specs-board">
      <span data-testid="specs-board-ticket-count">{tickets.length}</span>
      <span data-testid="specs-board-loading">{String(isLoading)}</span>
      <button
        data-testid="specs-board-open-ticket"
        onClick={() => { mockOnTicketClick(tickets[0]); onTicketClick(tickets[0]) }}
      >
        open ticket
      </button>
      <button data-testid="specs-board-delete-ticket" onClick={() => onTicketDelete(tickets[0].id)}>delete ticket</button>
      <button data-testid="specs-board-close-ticket" onClick={() => onTicketStatusChange(tickets[0].id, 'done')}>close ticket</button>
      <span data-testid="bulk-handlers">{bulk ? Object.keys(bulk).sort().join(',') : 'none'}</span>
    </div>
  ),
}))

// The rails list reads its own data: here only that the page mounts it for the active project.
vi.mock('../../../rails/components/SpecRailsList', () => ({
  SpecRailsList: ({ projectId }: { projectId: string }) => <div data-testid="spec-rails-list-stub">{projectId}</div>,
}))

vi.mock('../../../specs/components/TicketDetailModal', () => ({
  TicketDetailModal: ({ ticket, onClose }: { ticket: LocalTicket; onClose: () => void }) => (
    <div data-testid="ticket-detail-modal">
      <span data-testid="ticket-detail-title">{ticket.title}</span>
      <button onClick={onClose}>close</button>
    </div>
  ),
}))

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    activeThemeId = 'dracula'
  })

  it('renders the Specs and, beside them, the rails: the Specs the agent builds alone', () => {
    render(<DashboardPage />)
    expect(screen.getByTestId('specs-board')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Rails' })).toBeInTheDocument()
    expect(screen.getByText('Specs the agent builds alone.')).toBeInTheDocument()
    // No project is active in this test: there is nothing to list yet.
    expect(screen.queryByTestId('spec-rails-list-stub')).toBeNull()
  })

  it('passes tickets and loading state to SpecsBoard', () => {
    render(<DashboardPage />)
    expect(screen.getByTestId('specs-board-ticket-count')).toHaveTextContent('1')
    expect(screen.getByTestId('specs-board-loading')).toHaveTextContent('false')
  })

  it('mounts Starfield only for the Galaxy theme', () => {
    activeThemeId = 'galaxy'
    const { rerender } = render(<DashboardPage />)

    expect(screen.getByTestId('dashboard-starfield')).toBeInTheDocument()

    activeThemeId = 'dracula'
    rerender(<DashboardPage />)

    expect(screen.queryByTestId('dashboard-starfield')).toBeNull()
  })

  it('includes free-prompt (Raw) tickets on the spec board', () => {
    const original = mockTickets
    mockTickets = [
      ...original,
      { ...original[0], id: 99, title: 'Raw spec', source: 'free-prompt' },
    ]
    try {
      render(<DashboardPage />)
      // Both the propose-spec and the free-prompt ticket must reach the board.
      expect(screen.getByTestId('specs-board-ticket-count')).toHaveTextContent('2')
    } finally {
      mockTickets = original
    }
  })

  it('includes Jira-sourced specs on the spec board', () => {
    // Regression: Jira-backed specs are materialized with source:'jira'. They
    // must pass the board's source allow-list like any other spec.
    const original = mockTickets
    mockTickets = [
      ...original,
      { ...original[0], id: 100, title: 'SKILLS-17', source: 'jira', jira_key: 'SKILLS-17' },
    ]
    try {
      render(<DashboardPage />)
      expect(screen.getByTestId('specs-board-ticket-count')).toHaveTextContent('2')
    } finally {
      mockTickets = original
    }
  })

  it('includes Project Builder specs, including the legacy manual classification', () => {
    const original = mockTickets
    mockTickets = [
      ...original,
      { ...original[0], id: 101, title: 'Builder spec', source: 'project-builder', created_by: 'project-builder' },
      { ...original[0], id: 102, title: 'Legacy builder spec', source: 'manual', created_by: 'project-builder' },
    ]
    try {
      render(<DashboardPage />)
      expect(screen.getByTestId('specs-board-ticket-count')).toHaveTextContent('3')
    } finally {
      mockTickets = original
    }
  })

  it('TicketDetailModal is not shown initially', () => {
    render(<DashboardPage />)
    expect(screen.queryByTestId('ticket-detail-modal')).not.toBeInTheDocument()
  })

  it('opens TicketDetailModal when SpecsBoard fires onTicketClick', () => {
    render(<DashboardPage />)
    fireEvent.click(screen.getByTestId('specs-board-open-ticket'))
    expect(screen.getByTestId('ticket-detail-modal')).toBeInTheDocument()
    expect(screen.getByTestId('ticket-detail-title')).toHaveTextContent('Spec ticket')
  })

  it('closes TicketDetailModal on close callback', () => {
    render(<DashboardPage />)
    fireEvent.click(screen.getByTestId('specs-board-open-ticket'))
    expect(screen.getByTestId('ticket-detail-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByText('close'))
    expect(screen.queryByTestId('ticket-detail-modal')).not.toBeInTheDocument()
  })

  describe('spec modal as a place (?spec=)', () => {
    let loc: Location
    let nav: NavigateFunction
    function Probe() {
      loc = useLocation()
      nav = useNavigate()
      return null
    }
    const renderWithProbe = (route = '/') => render(<><DashboardPage /><Probe /></>, { route })

    it('opening a spec writes ?spec=<id> and closing pops back', () => {
      renderWithProbe()
      fireEvent.click(screen.getByTestId('specs-board-open-ticket'))
      expect(loc.search).toBe('?spec=1')
      fireEvent.click(screen.getByText('close'))
      expect(loc.search).toBe('')
      expect(screen.queryByTestId('ticket-detail-modal')).not.toBeInTheDocument()
    })

    it('the browser Back closes the modal and Forward reopens it', () => {
      renderWithProbe()
      fireEvent.click(screen.getByTestId('specs-board-open-ticket'))
      act(() => nav(-1))
      expect(screen.queryByTestId('ticket-detail-modal')).not.toBeInTheDocument()
      act(() => nav(1))
      expect(screen.getByTestId('ticket-detail-title')).toHaveTextContent('Spec ticket')
    })

    it('a link with ?spec= opens that spec', () => {
      renderWithProbe('/?spec=1')
      expect(screen.getByTestId('ticket-detail-title')).toHaveTextContent('Spec ticket')
    })

    it('a link to a spec that does not exist opens nothing', () => {
      renderWithProbe('/?spec=404')
      expect(screen.queryByTestId('ticket-detail-modal')).not.toBeInTheDocument()
    })

    it('filters and sorting do not add history entries', () => {
      renderWithProbe()
      act(() => nav('/?status=done', { replace: true }))
      act(() => nav('/?status=failed&sort=cost', { replace: true }))
      fireEvent.click(screen.getByTestId('specs-board-open-ticket'))
      fireEvent.click(screen.getByText('close'))
      expect(loc.search).toBe('?status=failed&sort=cost')
    })
  })

  it('a delete that fails can be tried again, unless it was already said who builds the Spec', async () => {
    mockDeleteTicket.mockResolvedValue(false)
    render(<DashboardPage />)
    await act(async () => { fireEvent.click(screen.getByTestId('specs-board-delete-ticket')) })
    expect(notifyError).toHaveBeenCalledWith('Could not delete the spec', { retry: expect.any(Function) as () => void })
    notifyError.mockClear()
    mockDeleteTicket.mockImplementation(async (_id: number, options: { refused: () => void }) => { options.refused(); return false })
    await act(async () => { fireEvent.click(screen.getByTestId('specs-board-delete-ticket')) })
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('a card that cannot be moved is told, unless it was already said who builds the Spec', async () => {
    mockUpdateTicketStatus.mockResolvedValue(false)
    render(<DashboardPage />)
    await act(async () => { fireEvent.click(screen.getByTestId('specs-board-close-ticket')) })
    expect(notifyError).toHaveBeenCalledWith('Couldn’t update 1 spec')
    notifyError.mockClear()
    mockUpdateTicketStatus.mockImplementation(async (_id: number, _move: string, options: { refused: () => void }) => { options.refused(); return false })
    await act(async () => { fireEvent.click(screen.getByTestId('specs-board-close-ticket')) })
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('gives the page its single level-1 heading, naming the project', () => {
    render(<DashboardPage />)
    const h1 = screen.getAllByRole('heading', { level: 1 })
    expect(h1).toHaveLength(1)
    expect(h1[0]).toHaveClass('sr-only')
    expect(h1[0].textContent).toMatch(/Board$/)
  })

  describe('board bulk actions (CD4)', () => {
    it('hands the board its bulk handlers, none of which launches: a Spec is launched from its own panel', () => {
      render(<DashboardPage />)
      expect(screen.getByTestId('bulk-handlers').textContent).toBe('allLabels,jiraConnected,loadJiraStatuses,onDelete,onLabel,onPriority,onStatus')
    })
  })
})
