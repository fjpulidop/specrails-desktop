import { describe, expect, it } from 'vitest'
import { isLastOfPlan, specAttention } from '../useSpecNotifications'
import type { SpecChain } from '../../lib/spec-record'
import type { SpecSummary } from '../../lib/spec-record'

const summary = (over: Partial<SpecSummary> = {}): SpecSummary => ({ id: 7, state: 'building', mode: 'alone', conversationId: 'conv-7', title: 'Export customers', criteria: { total: 2, accepted: 2, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 }, ...over })

describe('what a change of a Spec is worth telling the person', () => {
  it('says nothing the first time a Spec is seen, nor for a change that needs nobody', () => {
    expect(specAttention(undefined, summary({ state: 'stopped', stop: { rule: 'budget', reason: 'r', at: 't' } }), 'p1', 'Shop')).toBeNull()
    expect(specAttention(summary(), summary({ decisions: 3 }), 'p1', 'Shop')).toBeNull()
    expect(specAttention(summary({ state: 'saved' }), summary(), 'p1', 'Shop')).toBeNull()
  })

  it('tells a stop with the rule that caused it, in the category that fits it', () => {
    const stopped = (rule: 'budget' | 'personOnly' | 'noProgress') => specAttention(summary(), summary({ state: 'stopped', stop: { rule, reason: 'r', at: '2026-12-19T10:00:00.000Z' } }), 'p1', 'Shop')!
    expect(stopped('budget')).toMatchObject({ category: 'budget', title: 'Stopped by: Limit', body: '[Shop] Export customers', key: 'spec:p1:7:stopped:2026-12-19T10:00:00.000Z', copy: { kind: 'stopped', project: 'Shop', subject: 'Export customers' } })
    expect(stopped('personOnly')).toMatchObject({ category: 'question', title: 'Stopped by: What only a person has' })
    expect(stopped('noProgress')).toMatchObject({ category: 'failed', title: 'Stopped by: No progress' })
    // Already stopped: the same stop is not told twice.
    expect(specAttention(summary({ state: 'stopped' }), summary({ state: 'stopped', stop: { rule: 'budget', reason: 'r', at: 't' } }), 'p1', 'Shop')).toBeNull()
  })

  it('asks nothing of one that another computer builds, and tells that it is delivered', () => {
    const tell = (next: SpecSummary) => specAttention(summary(), next, 'p1', 'Shop', true)
    expect(tell(summary({ state: 'stopped', stop: { rule: 'budget', reason: 'r', at: 't' } }))).toBeNull()
    expect(tell(summary({ amendments: { applied: 0, pending: 1 } }))).toBeNull()
    expect(tell(summary({ state: 'delivered' }))).toMatchObject({ category: 'done' })
  })

  it('leaves it to the plan to say that it ended when the last of its Specs is delivered', () => {
    const chain = (state: string, ...finished: boolean[]): SpecChain => ({ id: 'K1', state, members: finished.map((done, index) => ({ id: index + 6, finished: done })) }) as unknown as SpecChain
    expect(isLastOfPlan([chain('running', true, false)], 7)).toBe(true)
    // Told once it is marked as finished too, whichever comes first.
    expect(isLastOfPlan([chain('done', true, true)], 7)).toBe(true)
    expect(isLastOfPlan([chain('running', false, false)], 7)).toBe(false)
    expect(isLastOfPlan([chain('running', true, false)], 9)).toBe(false)
    expect(isLastOfPlan([], 7)).toBe(false)
    expect(specAttention(summary(), summary({ state: 'delivered' }), 'p1', 'Shop', false, true)).toBeNull()
    // What stops it is told all the same.
    expect(specAttention(summary(), summary({ state: 'stopped', stop: { rule: 'budget', reason: 'r', at: 't' } }), 'p1', 'Shop', false, true)).not.toBeNull()
  })

  it('tells a delivery only when a rail made it, and an amendment when one more waits for an answer', () => {
    expect(specAttention(summary(), summary({ state: 'delivered' }), 'p1', '')).toMatchObject({ category: 'done', title: 'Delivered', body: 'Export customers' })
    expect(specAttention(summary({ mode: 'live' }), summary({ state: 'delivered', mode: 'live' }), 'p1', 'Shop')).toBeNull()
    expect(specAttention(summary({ mode: 'live' }), summary({ mode: 'live', amendments: { applied: 0, pending: 1 } }), 'p1', 'Shop')).toMatchObject({ category: 'question', title: 'The agent asks to amend a criterion', copy: { kind: 'approval' } })
    expect(specAttention(summary({ amendments: { applied: 0, pending: 1 } }), summary({ amendments: { applied: 1, pending: 0 } }), 'p1', 'Shop')).toBeNull()
    // A Spec without a title is named by its number.
    expect(specAttention(summary(), summary({ state: 'delivered', title: '' }), 'p1', 'Shop')!.body).toBe('[Shop] #7')
  })
})
