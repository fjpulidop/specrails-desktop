import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '../../../../test-utils'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const jira = vi.hoisted(() => ({ moveSpecToStatus: vi.fn(), listStatuses: vi.fn() }))
vi.mock('../../../integrations/lib/jira-api', () => ({ jiraApi: jira }))

import { useSpecBulkActions } from '../useSpecBulkActions'

const result = (ok: number[], failed: number[] = [], undoable = true) => ({ ok, failed, undoable })

function setup() {
  const store = {
    bulkDelete: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdateStatus: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdatePriority: vi.fn(async (ids: readonly number[]) => result([...ids])),
    bulkUpdateLabels: vi.fn(async (ids: readonly number[]) => result([...ids])),
  }
  const hook = renderHook(() => useSpecBulkActions({ jiraConnected: true, allLabels: ['bug'], store }))
  return { store, get h() { return hook.result.current.handlers } }
}

describe('useSpecBulkActions (CD4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    jira.moveSpecToStatus.mockResolvedValue({ ok: true })
    jira.listStatuses.mockResolvedValue({ statuses: [{ name: 'To Do' }, { name: 'Done' }] })
  })

  it('runs the store handlers for a local status, labels, priority and delete, staying quiet when Undo is offered', async () => {
    const s = setup()
    await act(async () => { await s.h.onStatus([1, 2], { kind: 'local', status: 'done' }) })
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
    expect(toast.error).toHaveBeenCalledWith('Couldn’t update 2 specs')
  })

  it('moves Jira-backed specs through the Jira outbox call, one per spec, with ONE summary', async () => {
    const s = setup()
    await act(async () => { await s.h.onStatus([5, 6, 7], { kind: 'jira', status: 'Code Review' }) })
    expect(jira.moveSpecToStatus.mock.calls.map((c) => c.slice(0, 2))).toEqual([[5, 'Code Review'], [6, 'Code Review'], [7, 'Code Review']])
    expect(s.store.bulkUpdateStatus).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('Moved 3 specs')
  })

  it('a Jira move that fails for some specs is reported once as partial', async () => {
    const s = setup()
    jira.moveSpecToStatus.mockImplementation(async (id: number) => { if (id === 6) throw new Error('403'); return { ok: true } })
    await act(async () => { await s.h.onStatus([5, 6, 7], { kind: 'jira', status: 'Done' }) })
    expect(toast.warning).toHaveBeenCalledWith('2 of 3 done · 1 failed')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('lists the Jira board statuses', async () => {
    const s = setup()
    await expect(s.h.loadJiraStatuses()).resolves.toEqual(['To Do', 'Done'])
  })

  it('offers no launch and no lane: a Spec is launched from its own panel or as part of a chain', () => {
    const s = setup()
    expect(Object.keys(s.h).sort()).toEqual(['allLabels', 'jiraConnected', 'loadJiraStatuses', 'onDelete', 'onLabel', 'onPriority', 'onStatus'])
  })
})
