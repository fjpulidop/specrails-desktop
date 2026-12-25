import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useBoardSpecColumns } from '../useBoardSpecColumns'
import type { LocalTicket } from '../../../../types'

const ticket = (id: number, source: string, status: LocalTicket['status'] = 'todo'): LocalTicket =>
  ({ id, title: `Spec ${id}`, status, source, labels: [], created_by: source } as unknown as LocalTicket)

const columns = (tickets: LocalTicket[], specOrderIds: number[] | null = null) => renderHook(() => useBoardSpecColumns({
  tickets, isLoading: false, specOrderIds, sortMode: 'default', sortDir: 'asc', handleSortChange: vi.fn(),
})).result.current

describe('useBoardSpecColumns', () => {
  it('shows a spec created through the HTTP API without a named source (legacy "hub")', () => {
    const { specTickets } = columns([ticket(1, 'hub', 'on_review'), ticket(2, 'propose-spec')])
    expect(specTickets.map((t) => t.id)).toEqual([1, 2])
  })

  it('shows the specs of a sample project of an earlier version', () => {
    const sample = { ...ticket(1, 'manual'), created_by: 'specrails' }
    expect(columns([sample]).specTickets.map((t) => t.id)).toEqual([1])
  })

  it('keeps every Spec on the board whatever it is doing, done ones in their own column', () => {
    const { specTickets, doneSpecTickets, ticketMap } = columns([ticket(1, 'hub', 'in_progress'), ticket(2, 'hub'), ticket(3, 'mcp', 'done')])
    expect(specTickets.map((t) => t.id)).toEqual([1, 2])
    expect(doneSpecTickets.map((t) => t.id)).toEqual([3])
    expect(ticketMap.get(3)?.title).toBe('Spec 3')
  })

  it('follows the order the person dragged the Specs into, with new ones at the end', () => {
    const { specTickets } = columns([ticket(1, 'hub'), ticket(2, 'hub'), ticket(3, 'hub')], [3, 1])
    expect(specTickets.map((t) => t.id)).toEqual([3, 1, 2])
  })
})
