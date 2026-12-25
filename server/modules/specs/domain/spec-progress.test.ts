import { describe, expect, it } from 'vitest'
import { isGoingOn, progressOn, readProgress, totalProgress } from './spec-progress'

describe('how a Spec goes on each computer', () => {
  it('adds up what all of them did; what a provider does not say is not zero', () => {
    expect(totalProgress([])).toEqual({ workedMs: 0, spentUsd: null, turns: 0 })
    expect(totalProgress([{ workedMs: 5, spentUsd: null, turns: 1 }, { workedMs: 7, spentUsd: 2, turns: 2 }])).toEqual({ workedMs: 12, spentUsd: 2, turns: 3 })
  })

  it('is what the one that has it says of now, with the total of all', () => {
    const laptop = { workedMs: 5, spentUsd: 1, turns: 1, workingSince: '2026-12-22T10:00:00.000Z' }, tower = { workedMs: 7, spentUsd: 2, turns: 2, held: 'quota' as const }
    expect(progressOn('tower', { laptop, tower })).toEqual({ workedMs: 12, spentUsd: 3, turns: 3, held: 'quota' })
    // It has just taken it, or its Specrails says nothing of this.
    expect(progressOn('tower', { laptop })).toEqual({ workedMs: 5, spentUsd: 1, turns: 1 })
    expect(progressOn('tower', {})).toBeNull()
  })

  it('reads what another version wrote without believing it', () => {
    const step = { number: 1, of: 2, text: 'Form' }
    expect(readProgress({ a: { workedMs: 1, spentUsd: 'x', turns: null, held: 'other', delivering: 'yes', workingSince: 'soon', step: { number: 1 }, more: 1 }, b: { workedMs: 'x' }, c: null, d: { workedMs: 2, spentUsd: 1, turns: 3, step, limitSpent: true } }))
      .toEqual({ a: { workedMs: 1, spentUsd: null, turns: 0 }, d: { workedMs: 2, spentUsd: 1, turns: 3, step, limitSpent: true } })
    expect([null, [], 'x', undefined].map(readProgress)).toEqual([{}, {}, {}, {}])
  })
  it('reads the better reason of a wait when it knows it, and is left with the one that every version knows when it does not', () => {
    const read = (why: unknown) => readProgress({ a: { workedMs: 1, spentUsd: null, turns: 0, held: 'network', why } }).a
    for (const why of ['provider', 'signin', 'engine']) expect(read(why)).toMatchObject({ held: 'network', why })
    for (const why of ['quota', 'other', 7, undefined]) expect(read(why)).toEqual({ workedMs: 1, spentUsd: null, turns: 0, held: 'network' })
  })
  it('reads what can be decided from elsewhere, and leaves out what cannot be answered', () => {
    const read = (asks: unknown) => readProgress({ a: { workedMs: 1, spentUsd: null, turns: 0, asks } }).a!.asks
    const whole = { build: 's1', changes: [{ id: 'A1', seen: 's2' }], delivery: { waits: 'findings', findings: ['F1'], seen: 's3' } }
    expect(read({ ...whole, more: 1 })).toEqual(whole)
    expect(read({ build: 7, changes: [{ id: 'A1' }, null, { seen: 's' }], delivery: { waits: 'other', seen: 's' } })).toBeUndefined()
    expect([read(null), read('x'), read([]), read({ delivery: { waits: 'word' } })]).toEqual([undefined, undefined, undefined, undefined])
    expect(isGoingOn({ workedMs: 0, spentUsd: null, turns: 0, asks: { build: 's' } })).toBe(true)
  })
})
