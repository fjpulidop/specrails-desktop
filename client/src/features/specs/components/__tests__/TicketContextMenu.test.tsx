import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '../../../../test-utils'
import { TicketContextMenu } from '../TicketContextMenu'
import type { LocalTicket } from '../../../../types'
import type { SpecSummary } from '../../lib/spec-record'

const specs = vi.hoisted(() => new Map<number, SpecSummary>())
vi.mock('../../hooks/useSpecSummaries', () => ({ useSpecSummaries: () => specs }))

// ─── Helpers ─────────────────────────────────────────────────────────────────

const defaultTicket: Pick<LocalTicket, 'id' | 'title' | 'status' | 'priority'> = {
  id: 1,
  title: 'Test ticket',
  status: 'todo',
  priority: 'medium',
}

function makeDefaultProps(overrides: Partial<{
  ticket: typeof defaultTicket
  onDelete: (id: number) => void
  onStatusChange: (id: number, s: LocalTicket['status']) => void
  onPriorityChange: (id: number, p: LocalTicket['priority']) => void
}> = {}) {
  return {
    ticket: defaultTicket,
    onDelete: vi.fn(),
    onStatusChange: vi.fn(),
    onPriorityChange: vi.fn(),
    ...overrides,
  }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('TicketContextMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    specs.clear()
  })

  it('renders children', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Child content</span>
      </TicketContextMenu>
    )
    expect(screen.getByText('Child content')).toBeDefined()
  })

  it('menu is not visible before right-click', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens context menu on right-click', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    expect(screen.getByRole('menu', { name: 'Spec actions' })).toBeDefined()
  })

  it('menu contains "Delete spec" option', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    expect(screen.getByText('Delete Spec')).toBeDefined()
  })

  it('menu contains "Change status" option', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    expect(screen.getByText('Change status')).toBeDefined()
  })

  it('menu contains "Set priority" option', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    expect(screen.getByText('Set priority')).toBeDefined()
  })

  it('clicking "Delete spec" deletes at once, without a confirmation dialog', () => {
    const onDelete = vi.fn()
    render(
      <TicketContextMenu {...makeDefaultProps({ onDelete })}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    fireEvent.click(screen.getByText('Delete Spec'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith(1)
  })

  it('closes menu on Escape key', () => {
    render(
      <TicketContextMenu {...makeDefaultProps()}>
        <span>Target</span>
      </TicketContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    expect(screen.getByRole('menu', { name: 'Spec actions' })).toBeDefined()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'Spec actions' })).toBeNull()
  })

  describe('Change status', () => {
    const open = (status: LocalTicket['status'], onStatusChange = vi.fn()) => {
      render(
        <TicketContextMenu {...makeDefaultProps({ ticket: { ...defaultTicket, status }, onStatusChange })}>
          <span>Target</span>
        </TicketContextMenu>
      )
      fireEvent.contextMenu(screen.getByText('Target'))
      return onStatusChange
    }
    const choices = () => { fireEvent.click(screen.getByText('Change status')); return Array.from(screen.getByRole('menu', { name: 'Status options' }).querySelectorAll('[role="menuitem"]')) }

    it.each<[SpecSummary['state'], LocalTicket['status'], string, LocalTicket['status']]>([
      ['saved', 'todo', 'Discarded', 'cancelled'],
      ['delivered', 'on_review', 'Closed', 'done'],
      ['discarded', 'cancelled', 'Restore', 'todo'],
    ])('offers for a Spec that is %s only what can be done with it', (state, status, words, move) => {
      specs.set(1, { state } as SpecSummary)
      const onStatusChange = open(status)
      const items = choices()
      expect(items.map((item) => item.textContent)).toEqual([words])
      fireEvent.click(items[0]!)
      expect(onStatusChange).toHaveBeenCalledWith(1, move)
    })

    it('is not there for a closed Spec: nothing more happens to it', () => {
      specs.set(1, { state: 'closed' } as SpecSummary)
      open('done')
      expect(screen.queryByText('Change status')).toBeNull()
      expect(screen.getByText('Set priority')).toBeInTheDocument()
    })
  })

  it('shows extra actions (Start in Intent) first, and they can close the menu', () => {
    const extra = vi.fn((close: () => void) => <button role="menuitem" type="button" onClick={close}>Start in Intent</button>)
    render(
      <TicketContextMenu {...makeDefaultProps()} extraItems={extra}>
        <span>Target</span>
      </TicketContextMenu>,
    )
    fireEvent.contextMenu(screen.getByText('Target'))
    const items = screen.getAllByRole('menuitem')
    expect(items[0]).toHaveTextContent('Start in Intent')
    fireEvent.click(items[0]!)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
