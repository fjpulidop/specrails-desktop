import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAttentionCenter, type AttentionEvent } from '../attention-center'
import { DEFAULT_ATTENTION_PREFS } from '../attention-policy'
import { quietHours } from '../quiet'

const NIGHT = { from: '2026-12-25T22:30:00.000Z', to: '2026-12-26T06:00:00.000Z' }, at = (time: string): number => Date.parse(time)
afterEach(() => quietHours.set(null))

describe('the quiet hours', () => {
  it('are from one hour to the other, and none when there is nothing scheduled', () => {
    expect(quietHours.until(at('2026-12-26T01:00:00Z'))).toBeNull()
    quietHours.set(NIGHT)
    expect(['2026-12-25T22:29:59Z', '2026-12-25T22:30:00Z', '2026-12-26T05:59:59Z', '2026-12-26T06:00:00Z'].map((time) => quietHours.until(at(time)))).toEqual([null, at(NIGHT.to), at(NIGHT.to), null])
  })
  it('silence what works with nobody there, and not what somebody is waiting for', async () => {
    let now = at('2026-12-26T01:00:00Z')
    quietHours.set(NIGHT)
    const notify = vi.fn(async () => true), center = createAttentionCenter({
      prefs: async () => structuredClone(DEFAULT_ATTENTION_PREFS), focus: async () => ({ appFocused: false, label: null }), notify, toast: vi.fn(), burstMs: 0, now: () => now, quietUntil: () => quietHours.until(now),
    })
    const event = (key: string, alone?: true): AttentionEvent => ({ key, category: 'review', projectId: 'p', title: 'T', body: 'B', ...(alone ? { alone } : {}) })
    expect([await center.dispatch(event('a', true)), await center.dispatch(event('b'))]).toEqual(['skip', 'notify'])
    now = at('2026-12-26T07:00:00Z')
    expect(await center.dispatch(event('c', true))).toBe('notify')
  })
})
