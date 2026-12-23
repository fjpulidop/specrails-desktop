import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { paced } from './paced'

describe('paced', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('acts at once, then once per interval, and never loses the last time it was asked', () => {
    const act = vi.fn(), ask = paced(act, 4_000)
    ask('shop')
    expect(act).toHaveBeenCalledTimes(1)
    for (let time = 0; time < 10; time++) ask('shop')
    expect(act).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(4_000)
    expect(act).toHaveBeenCalledTimes(2)
    // Nobody has asked again: it rests, and the next time is at once.
    vi.advanceTimersByTime(60_000)
    expect(act).toHaveBeenCalledTimes(2)
    ask('shop')
    expect(act).toHaveBeenCalledTimes(3)
  })

  it('gives each key its own pace', () => {
    const act = vi.fn(), ask = paced(act, 4_000)
    ask('shop'); ask('notes'); ask('shop')
    expect(act.mock.calls.flat()).toEqual(['shop', 'notes'])
    vi.advanceTimersByTime(4_000)
    expect(act.mock.calls.flat()).toEqual(['shop', 'notes', 'shop'])
  })
})
