import React from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen } from '../../../../test-utils'
import { TicketStatusDot } from '../TicketStatusIndicator'

describe('TicketStatusDot', () => {
  it('renders with aria-label "Todo" for todo status', () => {
    render(<TicketStatusDot status="todo" />)
    expect(screen.getByLabelText('Todo')).toBeDefined()
  })

  it('renders with aria-label "In progress" for in_progress status', () => {
    render(<TicketStatusDot status="in_progress" />)
    expect(screen.getByLabelText('In progress')).toBeDefined()
  })

  it('renders with aria-label "Done" for done status', () => {
    render(<TicketStatusDot status="done" />)
    expect(screen.getByLabelText('Done')).toBeDefined()
  })

  it('renders with aria-label "Cancelled" for cancelled status', () => {
    render(<TicketStatusDot status="cancelled" />)
    expect(screen.getByLabelText('Cancelled')).toBeDefined()
  })

  it('renders with aria-label "On review" for on_review status', () => {
    render(<TicketStatusDot status="on_review" />)
    expect(screen.getByLabelText('On review')).toBeDefined()
  })
})

describe('run-state vocabulary', () => {
  it('draws a done spec with the success CheckCircle2', () => {
    const { container } = render(<TicketStatusDot status="done" />)
    expect(container.querySelector('[data-run-state="done"]')).toHaveClass('text-accent-success')
  })

  it('pulses an in-progress spec with the info lamp', () => {
    const { container } = render(<TicketStatusDot status="in_progress" />)
    expect(container.querySelector('[data-live-ring]')).not.toBeNull()
    expect(container.innerHTML).toContain('bg-accent-info')
  })
})
