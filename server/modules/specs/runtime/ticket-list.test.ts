import { describe, expect, it } from 'vitest'
import { PageCursorError } from '../../../util/page-cursor'
import { ticketList } from './ticket-list'
import type { Ticket, TicketStore } from './ticket-store'

const ticket = (id: number, status: string, priority: string, day: number): Ticket => ({ id, title: `Spec ${id}`, description: '', status, priority, labels: [], created_at: `2026-03-0${id}`, updated_at: `2026-03-0${day}` }) as unknown as Ticket
const store = { revision: 7, tickets: { 1: ticket(1, 'todo', 'low', 3), 2: ticket(2, 'done', 'critical', 1), 3: ticket(3, 'todo', 'high', 2) } } as unknown as Pick<TicketStore, 'tickets' | 'revision'>
const ids = (list: Record<string, unknown>): number[] => (list.tickets as Ticket[]).map(({ id }) => id)

describe('the list of cards', () => {
  it('is all of them, the last one changed first, unless another order is asked for', () => {
    expect(ticketList(store, {})).toMatchObject({ revision: 7, total: 3 })
    expect([ids(ticketList(store, {})), ids(ticketList(store, { sort: 'priority' })), ids(ticketList(store, { sort: 'id' })), ids(ticketList(store, { sort: 'created' }))]).toEqual([[1, 3, 2], [2, 3, 1], [1, 2, 3], [3, 2, 1]])
  })

  it('is by pages or by status when it is asked', () => {
    const first = ticketList(store, { limit: '2' })
    expect(first).toMatchObject({ total: 3, matched: 3, statusCounts: { todo: 2, done: 1 } })
    expect(ids(first)).toEqual([1, 3])
    expect(ids(ticketList(store, { limit: '2', cursor: first.nextCursor }))).toEqual([2])
    expect(ticketList(store, { groupBy: 'status', perGroup: '1' })).toMatchObject({ groups: [{ status: 'todo', count: 2, tickets: [{ id: 1 }] }, { status: 'done', count: 1 }], perGroup: 1 })
    expect(() => ticketList(store, { limit: '2', cursor: 'nothing' })).toThrow(PageCursorError)
  })

  it('takes only words as filters', () => {
    expect(ids(ticketList(store, { status: 'done' }))).toEqual([2])
    expect(ids(ticketList(store, { status: ['done'], q: { a: 1 } }))).toEqual([1, 3, 2])
  })
})
