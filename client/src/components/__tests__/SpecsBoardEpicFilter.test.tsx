import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '../../test-utils'
import { SpecsBoard } from '../../features/specs/components/SpecsBoard'
import type { LocalTicket } from '../../types'

/** Opens the toolbar Filters popover (idempotent: single-selects keep it open). */
function openFilters() {
  if (!screen.queryByTestId('specs-filters-panel')) fireEvent.click(screen.getByTestId('specs-filters-trigger'))
  return screen.getByTestId('specs-filters-panel')
}

vi.mock('@dnd-kit/core', () => ({ useDroppable: () => ({ isOver: false, setNodeRef: vi.fn() }) }))
vi.mock('@dnd-kit/sortable', () => ({
  SortableContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  verticalListSortingStrategy: vi.fn(),
  useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: vi.fn(), transform: null, transition: undefined, isDragging: false }),
}))
vi.mock('@dnd-kit/utilities', () => ({ CSS: { Transform: { toString: () => '' }, Translate: { toString: () => '' } } }))
vi.mock('../../features/missions/lib/workspace-mission', () => ({ startProjectMission: vi.fn(async () => 'conv-1') }))

function makeTicket(id: number, title: string, epicKey?: string, epicName?: string): LocalTicket {
  return {
    id, title, description: '', status: 'todo', priority: 'medium', labels: [], assignee: null,
    prerequisites: [], metadata: {}, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z',
    created_by: 'tester', source: epicKey ? 'jira' : 'manual',
    ...(epicKey ? { jira_epic_key: epicKey, jira_epic_name: epicName ?? epicKey } : {}),
  }
}

describe('SpecsBoard epic filter', () => {
  const onTicketClick = vi.fn()

  it('hides the epic filter when no spec has an epic', () => {
    render(<SpecsBoard tickets={[makeTicket(1, 'Local')]} doneTickets={[]} isLoading={false} onTicketClick={onTicketClick} />)
    openFilters()
    expect(screen.queryByTestId('spec-filters-section-epic')).toBeNull()
  })

  it('shows the epic filter and filters the board to the chosen epic', () => {
    const tickets = [
      makeTicket(1, 'Auth spec', 'PROJ-100', 'Authentication'),
      makeTicket(2, 'Billing spec', 'PROJ-200', 'Billing'),
      makeTicket(3, 'Another auth spec', 'PROJ-100', 'Authentication'),
    ]
    render(<SpecsBoard tickets={tickets} doneTickets={[]} isLoading={false} onTicketClick={onTicketClick} />)

    // All three visible initially.
    expect(screen.getByText('Auth spec')).toBeInTheDocument()
    expect(screen.getByText('Billing spec')).toBeInTheDocument()

    // Open the epic dropdown and pick the Authentication epic.
    openFilters()
    fireEvent.click(screen.getByRole('option', { name: /Authentication/ }))

    // Only the two Authentication specs remain.
    expect(screen.getByText('Auth spec')).toBeInTheDocument()
    expect(screen.getByText('Another auth spec')).toBeInTheDocument()
    expect(screen.queryByText('Billing spec')).toBeNull()
    // The Active chip count reflects the filter (2 of 3).
    expect(screen.getByTestId('specs-status-count-active')).toHaveTextContent('2')
  })

  it('clears the filter with "All epics"', () => {
    const tickets = [makeTicket(1, 'Auth spec', 'PROJ-100', 'Authentication'), makeTicket(2, 'Billing spec', 'PROJ-200', 'Billing')]
    render(<SpecsBoard tickets={tickets} doneTickets={[]} isLoading={false} onTicketClick={onTicketClick} />)
    openFilters()
    fireEvent.click(screen.getByRole('option', { name: /Billing/ }))
    expect(screen.queryByText('Auth spec')).toBeNull()
    openFilters()
    fireEvent.click(screen.getByTestId('spec-epic-filter-all'))
    expect(screen.getByText('Auth spec')).toBeInTheDocument()
    expect(screen.getByText('Billing spec')).toBeInTheDocument()
  })
})
