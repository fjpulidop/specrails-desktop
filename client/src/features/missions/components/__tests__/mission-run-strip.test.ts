import { describe, expect, it } from 'vitest'
import { heldStripKey, mergeAttention, newlyUrgentKey, pickStripRun, urgencyOfTone } from '../mission-run-strip'

describe('urgency and attention', () => {
  it('a launching run ranks as running; every other tone is its own urgency', () => {
    expect(urgencyOfTone('launching')).toBe('running')
    for (const tone of ['running', 'decision', 'failed', 'paused', 'info'] as const) expect(urgencyOfTone(tone)).toBe(tone)
  })
  it('a waiting decision outranks a failure when a mission has both', () => {
    expect(mergeAttention([])).toBeNull()
    expect(mergeAttention(['failed'])).toBe('failed')
    expect(mergeAttention(['failed', 'decision', 'failed'])).toBe('decision')
  })
})

describe('pickStripRun / newlyUrgentKey', () => {
  const runs = [
    { key: 'a', urgency: 'running' as const },
    { key: 'b', urgency: 'paused' as const },
    { key: 'c', urgency: 'failed' as const },
    { key: 'd', urgency: 'decision' as const },
  ]
  it('needs-you › failed › running › paused; ties go to the newest; a live pick holds', () => {
    expect(pickStripRun(runs, null)?.key).toBe('d')
    expect(pickStripRun(runs.slice(0, 3), null)?.key).toBe('c')
    expect(pickStripRun([{ key: 'x', urgency: 'running' }, { key: 'y', urgency: 'running' }], null)?.key).toBe('y')
    expect(pickStripRun(runs, 'b')?.key).toBe('b')
    expect(pickStripRun(runs, 'gone')?.key).toBe('d')
    expect(pickStripRun([], null)).toBeNull()
  })
  it('a run newly waiting for the person (or newly failed) takes over; an unchanged one does not', () => {
    const before = new Map([['a', 'running' as const], ['d', 'decision' as const]])
    expect(newlyUrgentKey(before, [{ key: 'a', urgency: 'failed' }, { key: 'd', urgency: 'decision' }])).toBe('a')
    expect(newlyUrgentKey(before, [{ key: 'a', urgency: 'running' }, { key: 'd', urgency: 'decision' }])).toBeNull()
    expect(newlyUrgentKey(before, [{ key: 'e', urgency: 'decision' }])).toBe('e')
    // Becoming less urgent (decision → failed) is not a takeover.
    expect(newlyUrgentKey(new Map([['d', 'decision' as const]]), [{ key: 'd', urgency: 'failed' }])).toBeNull()
  })
})

describe('heldStripKey', () => {
  const live = ['a', 'b', 'c']
  it('is idle (null) when nothing is picked, open or focused', () => {
    expect(heldStripKey(live, { pick: null, open: null, focus: null })).toBeNull()
  })
  it('holds the pick first, then the open panel, then focus', () => {
    expect(heldStripKey(live, { pick: 'b', open: 'c', focus: 'a' })).toBe('b')
    expect(heldStripKey(live, { pick: null, open: 'c', focus: 'a' })).toBe('c')
    expect(heldStripKey(live, { pick: null, open: null, focus: 'a' })).toBe('a')
  })
  it('a hold on a run that left the strip no longer holds', () => {
    expect(heldStripKey(live, { pick: 'gone', open: null, focus: null })).toBeNull()
    expect(heldStripKey(live, { pick: 'gone', open: 'c', focus: null })).toBe('c')
  })
})
