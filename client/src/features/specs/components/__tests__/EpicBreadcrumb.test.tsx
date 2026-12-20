import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

import { EpicBreadcrumb } from '../EpicBreadcrumb'
import type { LocalTicket } from '../../../../types'

function makeTicket(overrides: Partial<LocalTicket> = {}): LocalTicket {
  return {
    id: 1,
    title: 'Sample',
    description: '',
    status: 'todo',
    priority: 'medium',
    labels: [],
    assignee: null,
    prerequisites: [],
    metadata: {},
    origin_conversation_id: null,
    is_epic: false,
    parent_epic_id: null,
    execution_order: null,
    created_at: '2026-05-16T00:00:00Z',
    updated_at: '2026-05-16T00:00:00Z',
    created_by: 'test',
    source: 'manual',
    ...overrides,
  }
}

describe('EpicBreadcrumb', () => {
  it('renders the épica title and step indicator', () => {
    const epic = makeTicket({ id: 1, title: 'Real-time collab', is_epic: true })
    render(
      <EpicBreadcrumb
        epic={epic}
        childExecutionOrder={2}
        totalChildren={4}
        onOpenEpic={() => {}}
      />,
    )
    expect(screen.getByText(/Real-time collab/)).toBeInTheDocument()
    expect(screen.getByText(/step 2 of 4/)).toBeInTheDocument()
  })

  it('fires onOpenEpic when clicked', () => {
    const onOpenEpic = vi.fn()
    const epic = makeTicket({ id: 1, title: 'X', is_epic: true })
    render(
      <EpicBreadcrumb epic={epic} childExecutionOrder={1} totalChildren={2} onOpenEpic={onOpenEpic} />,
    )
    fireEvent.click(screen.getByText(/← X/))
    expect(onOpenEpic).toHaveBeenCalled()
  })

  it('hides the step indicator when execution_order is null', () => {
    const epic = makeTicket({ id: 1, title: 'X', is_epic: true })
    render(
      <EpicBreadcrumb epic={epic} childExecutionOrder={null} totalChildren={0} onOpenEpic={() => {}} />,
    )
    expect(screen.queryByText(/step/)).toBeNull()
  })
})
