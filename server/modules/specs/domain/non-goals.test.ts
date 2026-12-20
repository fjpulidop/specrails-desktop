import { describe, expect, it } from 'vitest'
import { NON_GOALS_MAX_ITEMS, NON_GOAL_MAX_CHARS, normalizeNonGoals, validateNonGoals } from './non-goals'

describe('ticket non-goals', () => {
  it('validates caller input: arrays of strings, null clears, anything else is rejected', () => {
    expect(validateNonGoals(['- one', ' two ', '', 'one'])).toEqual({ ok: true, nonGoals: ['one', 'two'] })
    expect(validateNonGoals(null)).toEqual({ ok: true, nonGoals: [] })
    expect(validateNonGoals('one')).toEqual({ ok: false, error: 'nonGoals must be an array of strings' })
    expect(validateNonGoals([1])).toMatchObject({ ok: false })
  })

  it('bounds the list and each item, and tolerates junk on read', () => {
    const many = Array.from({ length: 40 }, (_, i) => `item ${i}`)
    expect(normalizeNonGoals(many)).toHaveLength(NON_GOALS_MAX_ITEMS)
    expect(normalizeNonGoals(['x'.repeat(NON_GOAL_MAX_CHARS + 50)])[0]).toHaveLength(NON_GOAL_MAX_CHARS)
    expect(normalizeNonGoals('nope')).toEqual([])
    expect(normalizeNonGoals([null, 3, '  ', '1. numbered', '* starred'])).toEqual(['numbered', 'starred'])
  })
})
