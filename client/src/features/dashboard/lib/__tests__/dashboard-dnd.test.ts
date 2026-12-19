import { describe, it, expect } from 'vitest'
import { insertAt, resolveDestContainer } from '../dashboard-dnd'

describe('insertAt', () => {
  it('inserts before the matching id', () => {
    expect(insertAt([1, 2, 3], 99, 2)).toEqual([1, 99, 2, 3])
  })

  it('appends when beforeId is not in the array', () => {
    expect(insertAt([1, 2, 3], 99, 42)).toEqual([1, 2, 3, 99])
  })

  it('appends when beforeId is a string (container id)', () => {
    expect(insertAt([1, 2, 3], 99, 'specs')).toEqual([1, 2, 3, 99])
  })

  it('is a no-op when dropping an item on itself', () => {
    const arr = [1, 2, 3]
    expect(insertAt(arr, 2, 2)).toBe(arr)
  })

  it('does not mutate the input array on insert', () => {
    const arr = [1, 2, 3]
    const out = insertAt(arr, 99, 2)
    expect(arr).toEqual([1, 2, 3])
    expect(out).not.toBe(arr)
  })
})

describe('resolveDestContainer', () => {
  const containerIds = new Set(['specs', 'done-specs'])
  const findTicketContainer = (id: number): string | null => {
    if (id === 10) return 'specs'
    if (id === 20) return 'done-specs'
    return null
  }

  it('returns specs / done-specs when over those droppables', () => {
    expect(resolveDestContainer('specs', containerIds, findTicketContainer)).toBe('specs')
    expect(resolveDestContainer('done-specs', containerIds, findTicketContainer)).toBe('done-specs')
  })

  it('resolves a numeric ticket id to its owning container', () => {
    expect(resolveDestContainer(10, containerIds, findTicketContainer)).toBe('specs')
    expect(resolveDestContainer(20, containerIds, findTicketContainer)).toBe('done-specs')
  })

  it('returns null for an unknown ticket id', () => {
    expect(resolveDestContainer(999, containerIds, findTicketContainer)).toBeNull()
  })

  it('returns null for an unknown string id', () => {
    expect(resolveDestContainer('mystery', containerIds, findTicketContainer)).toBeNull()
  })
})
