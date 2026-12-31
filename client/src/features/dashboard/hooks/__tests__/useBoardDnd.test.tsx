import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DragEndEvent } from '@dnd-kit/core'
import { act, renderHook } from '../../../../test-utils'
import type { LocalTicket } from '../../../../types'
import type { SpecState } from '../../../specs/lib/spec-record'
import { specSummariesStore, type SpecSummaries } from '../../../specs/lib/spec-summaries-store'
import { useBoardDnd } from '../useBoardDnd'

const toasts = vi.hoisted(() => ({ info: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))

const ticket = (id: number, status: LocalTicket['status'] = 'todo') => ({ id, title: `Spec ${id}`, status }) as LocalTicket
const drop = (id: number, over: number | string) => ({ active: { id }, over: { id: over } }) as unknown as DragEndEvent

/** Two open cards and a closed one, with the state of the Spec behind each (none for a card without one). */
function board(states: Record<number, SpecState>) {
  vi.spyOn(specSummariesStore, 'read').mockReturnValue(new Map(Object.entries(states).map(([id, state]) => [Number(id), { state }])) as unknown as SpecSummaries)
  const open = [ticket(1), ticket(2)], closed = [ticket(9, 'done')], moveCard = vi.fn(), updateSpecOrder = vi.fn()
  const { result } = renderHook(() => useBoardDnd({
    projectId: 'p1', ticketMap: new Map([...open, ...closed].map((tk) => [tk.id, tk])), specTickets: open, doneSpecTickets: closed,
    updateSpecOrder, moveCard, resetSortAfterManualReorder: vi.fn(),
  }))
  return { drop: (id: number, over: number | string) => act(() => result.current.handleDragEnd(drop(id, over))), moveCard, order: () => updateSpecOrder.mock.calls.map(([next]) => (next as (ids: number[] | null) => number[])(null)) }
}

describe('dropping a card on the other list', () => {
  beforeEach(() => toasts.info.mockClear())
  afterEach(() => { vi.restoreAllMocks() })

  it('leaves it where its Spec is, and says why', () => {
    const b = board({ 1: 'saved', 9: 'closed' })
    b.drop(1, 'done-specs')
    b.drop(9, 2)
    expect(b.moveCard).not.toHaveBeenCalled()
    expect(b.order()).toEqual([])
    expect(toasts.info.mock.calls).toEqual([['This card follows its Spec, so it can’t be moved there.'], ['This card follows its Spec, so it can’t be moved there.']])
  })

  it('closes a Spec that was delivered', () => {
    const b = board({ 1: 'delivered' })
    b.drop(1, 9)
    expect(b.moveCard).toHaveBeenCalledWith(1, 'done')
    expect(b.order()).toEqual([[2]])
  })

  it('moves a card that has no Spec behind it, both ways', () => {
    const b = board({})
    b.drop(1, 'done-specs')
    b.drop(9, 2)
    expect(b.moveCard.mock.calls).toEqual([[1, 'done'], [9, 'todo']])
    expect(b.order()).toEqual([[2], [1, 9, 2]])
    expect(toasts.info).not.toHaveBeenCalled()
  })
})
