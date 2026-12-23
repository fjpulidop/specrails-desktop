import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLooks, type Around } from '../looks'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function looking({ isWaiting = false, awaited = null as number | null } = {}) {
  const around = { hidden: false, heard: (_what: 'used' | 'online'): void => undefined }, state = { isWaiting, awaited }
  const page: Around = { isHidden: () => around.hidden, listen: heard => { around.heard = heard; return () => { around.heard = () => undefined } } }
  const look = vi.fn<(hurry: boolean) => Promise<void>>(async () => undefined), looks = createLooks({ look, isWaiting: () => state.isWaiting, awaited: () => state.awaited, around: page })
  const during = async (ms: number): Promise<number> => { const before = look.mock.calls.length; await vi.advanceTimersByTimeAsync(ms); return look.mock.calls.length - before }
  return { looks, look, around, state, during }
}

describe('when the server is asked', () => {
  it('is at once, every ten seconds while somebody uses the page, and then every minute', async () => {
    const { looks, during } = looking()
    looks.used()
    expect(await during(0)).toBe(1)
    expect(await during(60_000)).toBe(6)
    expect(await during(60_000)).toBe(6)
    expect(await during(10 * 60_000)).toBeLessThanOrEqual(11)
    looks.used()
    expect(await during(0)).toBe(1)
    expect(await during(30_000)).toBe(3)
  })

  it('is more often while a computer is letting this phone in', async () => {
    const { looks, during, state } = looking({ isWaiting: true })
    looks.used()
    expect(await during(20_000)).toBe(5)
    state.isWaiting = false
    await during(10_000)
    expect(await during(20_000)).toBe(2)
  })

  it('is more often while something is awaited, also when nobody touches the page, and not while nobody sees it', async () => {
    const { looks, during, state, around } = looking({ awaited: 5_000 })
    looks.used()
    expect(await during(20_000)).toBe(5)
    await during(10 * 60_000)
    expect(await during(20_000)).toBe(4)
    around.hidden = true
    await during(5_000)
    expect(await during(60_000)).toBe(0)
    around.hidden = false; state.awaited = null
    looks.used()
    await during(0)
    // What is awaited begins between two looks.
    state.awaited = 3_000; looks.plan()
    expect(await during(3_000)).toBe(1)
  })

  it('is never while nobody sees the page, and at once when it is seen again', async () => {
    const { looks, during, around } = looking()
    looks.used()
    await during(5_000)
    around.hidden = true; around.heard('used')
    expect(await during(60 * 60_000)).toBe(0)
    around.hidden = false; around.heard('used')
    expect(await during(0)).toBe(1)
  })

  it('is at once when there is a network again', async () => {
    const { looks, look, during, around } = looking()
    looks.used()
    await during(1_000)
    around.heard('online')
    expect(look).toHaveBeenCalledTimes(2)
  })

  it('is not even then while nobody sees the page, and at once when somebody does', async () => {
    const { looks, look, during, around } = looking()
    looks.used()
    await during(1_000)
    around.hidden = true; around.heard('online')
    await during(1_000)
    expect(look).toHaveBeenCalledTimes(1)
    around.hidden = false; around.heard('used')
    await during(0)
    expect(look).toHaveBeenCalledTimes(2)
  })

  it('does not wait for the hours that the clock of the phone was put back', async () => {
    const { looks, during } = looking()
    looks.used()
    await during(5_000)
    vi.setSystemTime(Date.now() - 5 * 3_600_000)
    looks.used()
    expect(await during(10_000)).toBe(1)
    expect(await during(30_000)).toBe(3)
  })

  it('is one at a time, and whoever asks meanwhile waits for the next one', async () => {
    const { looks, look, during } = looking(), finish: Array<() => void> = []
    look.mockImplementation(() => new Promise(resolve => finish.push(resolve)))
    const first = looks.look(), done = vi.fn(), second = looks.look().then(done)
    void looks.look()
    expect(look.mock.calls).toEqual([[true]])
    finish[0]!()
    await first
    await during(0)
    expect([look.mock.calls, done.mock.calls.length]).toEqual([[[true], [true]], 0])
    finish[1]!()
    await second
    expect(look).toHaveBeenCalledTimes(2)
  })

  it('is over when the door is closed', async () => {
    const { looks, look, during, around } = looking(), heard = () => around.heard('used')
    looks.used()
    await during(0)
    looks.stop(); heard()
    void looks.look()
    expect(await during(60_000)).toBe(0)
    expect(look).toHaveBeenCalledTimes(1)
  })
})
