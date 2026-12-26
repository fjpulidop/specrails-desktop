import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '../../../../test-utils'
import { getPaletteSurface, resetPaletteSurfaces } from '../../../../lib/palette-bridge'
import type { LocalTicket } from '../../../../types'
import { cloudView } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { specSummariesStore, type SpecSummaries } from '../../../specs/lib/spec-summaries-store'
import { useBoardPalette } from '../useBoardPalette'

const ticket = (id: number, status: LocalTicket['status'] = 'todo') => ({ id, title: `Spec ${id}`, status }) as LocalTicket
afterEach(() => { cloudStore.reset(); resetPaletteSurfaces() })

describe('the board in the palette', () => {
  it('offers to move the open Specs, except the ones another computer builds', () => {
    const at = (here: boolean) => ({ id: here ? 'here' : 'office', name: 'Office', here, lastSeenAt: null })
    renderHook(() => useBoardPalette({ projectId: 'p1', tickets: [ticket(1), ticket(2), ticket(3), ticket(4, 'done')], jiraConnected: false, moveCard: vi.fn() }))
    const listed = () => getPaletteSurface('board')!.specs().map(({ id }) => id)
    expect(listed()).toEqual([1, 2, 3])
    act(() => cloudStore.apply(cloudView({ builds: [{ projectId: 'p1', item: { spec: 2 }, computer: at(false) }, { projectId: 'p1', item: { spec: 3 }, computer: at(true) }, { projectId: 'p2', item: { spec: 1 }, computer: at(false) }] })))
    expect(listed()).toEqual([1, 3])
  })

  it('names where each stands in the words of its Spec, and offers only what its Spec allows', async () => {
    const states = new Map([[1, 'saved'], [2, 'stopped'], [3, 'delivered']].map(([id, state]) => [id, { state }])) as unknown as SpecSummaries
    const read = vi.spyOn(specSummariesStore, 'read').mockReturnValue(states), moveCard = vi.fn()
    renderHook(() => useBoardPalette({ projectId: 'p1', tickets: [ticket(1), ticket(2, 'in_progress'), ticket(3, 'on_review'), ticket(4)], jiraConnected: false, moveCard }))
    const board = getPaletteSurface('board')!
    expect(board.specs().map(({ status }) => status)).toEqual(['Saved', 'Stopped', 'Delivered', 'Intent'])
    expect(await board.statusOptions(2)).toEqual([{ id: 'cancelled', label: 'Discarded', current: false }])
    expect(await board.statusOptions(3)).toEqual([{ id: 'done', label: 'Closed', current: false }])
    board.moveStatus(3, 'done')
    expect(moveCard).toHaveBeenCalledWith(3, 'done')
    read.mockRestore()
  })
})
