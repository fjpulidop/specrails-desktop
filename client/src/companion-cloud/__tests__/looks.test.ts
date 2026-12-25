import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLooks, thisPage, type Around } from '../looks'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function looking({ isWaiting = false, awaited = null as number | null } = {}) {
  const around = { hidden: false, heard: (_what: 'used' | 'online'): void => undefined }, state = { isWaiting, awaited }
  const page: Around = { isHidden: () => around.hidden, listen: heard => { around.heard = heard; return () => { around.heard = () => undefined } } }
  const look = vi.fn<(hurry: boolean) => Promise<void>>(async () => undefined), shown = vi.fn(), looks = createLooks({ look, shown, isWaiting: () => state.isWaiting, awaited: () => state.awaited, around: page })
  const during = async (ms: number): Promise<number> => { const before = look.mock.calls.length; await vi.advanceTimersByTimeAsync(ms); return look.mock.calls.length - before }
  return { looks, look, shown, around, state, during }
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
    const { looks, look, during, around } = looking()
    looks.used()
    await during(5_000)
    around.hidden = true; around.heard('used')
    expect(await during(60 * 60_000)).toBe(0)
    around.hidden = false; around.heard('used')
    expect(look).toHaveBeenCalledTimes(2)
  })

  it('is at once when the page is seen again, also if it was hidden for a moment, and not at each touch after that', async () => {
    const { looks, look, during, around } = looking()
    looks.used()
    await during(1_000)
    around.hidden = true; around.heard('used')
    await during(2_000)
    around.hidden = false; around.heard('used')
    expect(look).toHaveBeenCalledTimes(2)
    around.heard('used')
    expect(await during(9_000)).toBe(0)
  })

  it('is once more when the page is seen again with one under way: the phone may have stopped it halfway', async () => {
    const { looks, look, during, around } = looking(), finish: Array<() => void> = []
    look.mockImplementation(() => new Promise(resolve => finish.push(resolve)))
    looks.used()
    await during(0)
    around.hidden = true; around.heard('used')
    await during(60_000)
    around.hidden = false; around.heard('used')
    expect(finish).toHaveLength(1)
    finish[0]!()
    expect(await during(0)).toBe(1)
    finish[1]!()
    expect(await during(9_000)).toBe(0)
  })

  it('tells when the page is seen again, and nothing when it is hidden or touched', async () => {
    const { shown, around } = looking()
    for (const [hidden, times] of [[false, 0], [true, 0], [true, 0], [false, 1], [false, 1], [true, 1], [false, 2]] as const) { around.hidden = hidden; around.heard('used'); expect(shown).toHaveBeenCalledTimes(times) }
  })

  it('is at once in a browser that only says that the page is seen, as an iPhone does when a notice is tapped', async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' }), look = vi.fn(async () => undefined), shown = vi.fn()
    vi.stubGlobal('document', page); vi.stubGlobal('window', new EventTarget())
    const looks = createLooks({ look, shown, isWaiting: () => false, around: thisPage }), become = (state: 'hidden' | 'visible'): void => { page.visibilityState = state; page.dispatchEvent(new Event('visibilitychange')) }
    become('hidden')
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect([look, shown].map(({ mock }) => mock.calls.length)).toEqual([0, 0])
    become('visible')
    expect([look, shown].map(({ mock }) => mock.calls.length)).toEqual([1, 1])
    looks.stop()
    become('hidden'); become('visible')
    expect([look, shown].map(({ mock }) => mock.calls.length)).toEqual([1, 1])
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
