import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '../../../../test-utils'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { useSpecBulkActions } from '../useSpecBulkActions'

const result = (ok: number[], failed: number[] = [], undoable = true) => ({ ok, failed, undoable })

function setup() {
  const store = {
    bulkDelete: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdateStatus: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdatePriority: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdateLabels: vi.fn(async (ids: readonly number[]) => result([...ids])),
  }
  const hook = renderHook(() => useSpecBulkActions({ allLabels: ['bug'], store }))
  return { store, get h() { return hook.result.current.handlers } }
}

describe('useSpecBulkActions (CD4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('runs the store handlers for a local status, labels, priority and delete, staying quiet when Undo is offered', async () => {
    const s = setup()
    await act(async () => { await s.h.onStatus([1, 2], 'done') })
    await act(async () => { await s.h.onLabel([1], 'bug', 'add') })
    await act(async () => { await s.h.onLabel([1], 'bug', 'remove') })
    await act(async () => { await s.h.onPriority([1, 2], 'high') })
    await act(async () => { await s.h.onDelete([3]) })
    expect(s.store.bulkUpdateStatus).toHaveBeenCalledWith([1, 2], 'done')
    expect(s.store.bulkUpdateLabels).toHaveBeenNthCalledWith(1, [1], { add: ['bug'] })
    expect(s.store.bulkUpdateLabels).toHaveBeenNthCalledWith(2, [1], { remove: ['bug'] })
    expect(s.store.bulkUpdatePriority).toHaveBeenCalledWith([1, 2], 'high')
    expect(s.store.bulkDelete).toHaveBeenCalledWith([3])
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('reports a partial failure in ONE toast with counts', async () => {
    const s = setup()
    s.store.bulkDelete.mockResolvedValueOnce(result([1, 2, 3], [4, 5]))
    await act(async () => { await s.h.onDelete([1, 2, 3, 4, 5]) })
    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(toast.warning).toHaveBeenCalledWith('3 of 5 done · 2 failed')
  })

  it('reports a total failure as an error', async () => {
    const s = setup()
    s.store.bulkUpdatePriority.mockResolvedValueOnce(result([], [1, 2], false))
    await act(async () => { await s.h.onPriority([1, 2], 'low') })
    expect(toast.error).toHaveBeenCalledWith('Couldn’t update 2 Specs')
  })

  it('offers no launch and no lane: a Spec is launched from its own panel or as part of a chain', () => {
    const s = setup()
    expect(Object.keys(s.h).sort()).toEqual(['allLabels', 'onDelete', 'onLabel', 'onPriority', 'onStatus'])
  })
})
