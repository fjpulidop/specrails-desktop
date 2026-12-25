import React from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen } from '../../../../test-utils'
import { TicketStatusDot } from '../TicketStatusIndicator'

describe('TicketStatusDot', () => {
  it.each([['draft', 'Intent'], ['todo', 'Saved'], ['in_progress', 'Being built'], ['on_review', 'Delivered'], ['done', 'Closed'], ['cancelled', 'Discarded']] as const)('says a card that is %s aloud as its Spec: %s', (status, words) => {
    render(<TicketStatusDot status={status} />)
    expect(screen.getByLabelText(words)).toBeInTheDocument()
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
