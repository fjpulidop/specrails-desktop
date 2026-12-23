import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { SortableContext } from '@dnd-kit/sortable'
import { setActiveProjectId } from '../../../../lib/api'
import { cloudView } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { TicketPostitCard } from '../TicketPostitCard'
import type { LocalTicket } from '../../../../types'

function makeTicket(overrides: Partial<LocalTicket> = {}): LocalTicket {
  return {
    id: 42,
    title: 'Add dark mode toggle',
    description: 'body',
    status: 'todo',
    priority: 'high',
    labels: [],
    assignee: null,
    prerequisites: [],
    metadata: {},
    short_summary: 'Lets users switch theme persisted app-wide.',
    is_epic: false,
    parent_epic_id: null,
    execution_order: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    created_by: 'user',
    source: 'propose-spec',
    ...overrides,
  } as LocalTicket
}

function wrap(ui: React.ReactNode, ids: number[] = [42]) {
  return (
    <DndContext>
      <SortableContext items={ids}>{ui}</SortableContext>
    </DndContext>
  )
}

describe('TicketPostitCard', () => {
  it('renders id, title, priority, and summary when present', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket()}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.getByText('Add dark mode toggle')).toBeInTheDocument()
    expect(screen.getByText(/high/i)).toBeInTheDocument()
    expect(screen.getByTestId('postit-short-summary')).toHaveTextContent('Lets users switch theme persisted app-wide.')
  })

  it('hides the summary region when short_summary is null', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket({ short_summary: null })}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.queryByTestId('postit-short-summary')).not.toBeInTheDocument()
  })

  it('hides the summary region when short_summary is empty string', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket({ short_summary: '   ' })}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.queryByTestId('postit-short-summary')).not.toBeInTheDocument()
  })

  it('offers no way onto a rail and no old editing shortcut: a Spec is launched and corrected from its own panel', () => {
    render(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} />))
    expect(screen.queryByTestId('move-to-rail-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('postit-continue-editing')).not.toBeInTheDocument()
  })

  it('shows a dependency indicator when the ticket has prerequisites', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket({ prerequisites: [1, 2, 3] })}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.getByText(/Depends on 3/)).toBeInTheDocument()
  })

  it('does not fire onClick when in jiggleMode', () => {
    const onClick = vi.fn()
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket()}
          onClick={onClick}
          jiggleMode
        />,
      ),
    )
    fireEvent.click(screen.getByText('Add dark mode toggle'))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('is not dragged and has no delete button while another computer builds it', () => {
    setActiveProjectId('p1')
    cloudStore.apply(cloudView({ builds: [{ projectId: 'p1', item: { spec: 42 }, computer: { id: 'office', name: 'Office', here: false, lastSeenAt: null } }] }))
    try {
      const { rerender } = render(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} onDelete={vi.fn()} />))
      const card = document.querySelector('[data-ticket-id="42"]')!
      expect(card).toHaveTextContent('Being built on Office')
      expect(card).toHaveAttribute('aria-disabled', 'true')
      rerender(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} onDelete={vi.fn()} jiggleMode />))
      expect(screen.queryByRole('button', { name: /delete/i })).toBeNull()
      act(() => cloudStore.reset())
      expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument()
      rerender(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} onDelete={vi.fn()} />))
      expect(card).toHaveAttribute('aria-disabled', 'false')
    } finally { act(() => cloudStore.reset()); setActiveProjectId(null) }
  })

  it('renders a Raw badge for a free-prompt ticket', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket({ source: 'free-prompt' })}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.getByTestId('raw-badge-42')).toBeInTheDocument()
    expect(screen.getByText('Raw')).toBeInTheDocument()
  })

  it('does not render a Raw badge for a non-free-prompt ticket', () => {
    render(
      wrap(
        <TicketPostitCard
          ticket={makeTicket({ source: 'propose-spec' })}
          onClick={() => {}}
        />,
      ),
    )
    expect(screen.queryByTestId('raw-badge-42')).not.toBeInTheDocument()
  })
})

describe('TicketPostitCard selection (CD4)', () => {
  const sel = (selected: boolean, active = false) => ({ selected, active, onSelect: vi.fn() })

  it('is an option with aria-selected, a checkbox and the selected state', () => {
    render(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} selection={sel(true, true)} />))
    const card = document.querySelector('[data-ticket-id="42"]')!
    expect(card).toHaveAttribute('role', 'option')
    expect(card).toHaveAttribute('aria-selected', 'true')
    expect(card.className).toContain('border-accent-primary')
    expect(screen.getByTestId('spec-select-42')).toHaveAttribute('aria-checked', 'true')
  })

  it('⌘/Shift-click select instead of opening; a plain click opens', () => {
    const onClick = vi.fn()
    const selection = sel(false)
    render(wrap(<TicketPostitCard ticket={makeTicket()} onClick={onClick} selection={selection} />))
    const card = document.querySelector('[data-ticket-id="42"]')!
    fireEvent.click(card, { ctrlKey: true })
    fireEvent.click(card, { shiftKey: true })
    expect(selection.onSelect.mock.calls.map((c) => c[1])).toEqual(['toggle', 'range'])
    expect(onClick).not.toHaveBeenCalled()
    fireEvent.click(card)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('stays a plain button without a selection', () => {
    render(wrap(<TicketPostitCard ticket={makeTicket()} onClick={() => {}} />))
    expect(document.querySelector('[data-ticket-id="42"]')).toHaveAttribute('role', 'button')
    expect(screen.queryByTestId('spec-select-42')).toBeNull()
  })
})
