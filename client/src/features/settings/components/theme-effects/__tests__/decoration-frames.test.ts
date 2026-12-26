import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { decorationFrames } from '../decoration-frames'

const FRAME = 1000 / 60

/** A window whose frames and clock go on by hand. */
let now = 0
let asked: FrameRequestCallback | null = null
function pass(ms: number): number {
  let drawn = 0
  for (const until = now + ms; now < until;) {
    now += FRAME
    const next = asked
    asked = null
    if (next) { next(now); drawn++ }
  }
  return drawn
}
function hide(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('decorationFrames', () => {
  beforeEach(() => {
    now = 1_000
    asked = null
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { asked = callback; return 1 })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { asked = null })
  })
  afterEach(() => {
    hide(false)
    vi.restoreAllMocks()
  })

  it('moves while somebody is at the window, slows down, and then asks for nothing', () => {
    const moved: number[] = []
    const frames = decorationFrames((seconds) => { moved.push(seconds); return true })

    pass(4_000)
    expect(moved.at(-1)).toBeCloseTo(1 / 60, 3)
    pass(2_000)
    expect(moved.at(-1)).toBeGreaterThan(0)
    expect(moved.at(-1)).toBeLessThan(1 / 80)
    pass(2_000)
    // The last one is drawn where it rests.
    expect(moved.at(-1)).toBe(0)
    expect(pass(60_000)).toBe(0)
    frames.stop()
  })

  it.each(['pointermove', 'pointerdown', 'wheel', 'keydown', 'focus'])('moves again on %s', (touch) => {
    const frames = decorationFrames(() => true)
    pass(20_000)

    window.dispatchEvent(new Event(touch))

    expect(pass(1_000)).toBeGreaterThan(50)
    frames.stop()
  })

  it('goes on as long as it is touched', () => {
    const frames = decorationFrames(() => true)
    for (let i = 0; i < 10; i++) {
      window.dispatchEvent(new Event('wheel'))
      expect(pass(4_000)).toBeGreaterThan(230)
    }
    frames.stop()
  })

  it('stops at once when there is nothing left to move, and is drawn again when that changes', () => {
    const draw = vi.fn(() => false)
    const frames = decorationFrames(draw)
    expect(pass(1_000)).toBe(1)

    frames.wake()

    expect(pass(1_000)).toBe(1)
    frames.stop()
  })

  it('is drawn once more at rest when its size has changed, without moving', () => {
    const draw = vi.fn((_seconds: number) => true)
    const frames = decorationFrames(draw)
    pass(20_000)
    draw.mockClear()

    frames.wake()
    pass(1_000)

    expect(draw.mock.calls.map(([seconds]) => seconds)).toEqual([0])
    frames.stop()
  })

  it('asks for no frame while the window is hidden, and moves when it is back', () => {
    const frames = decorationFrames(() => true)
    pass(100)

    hide(true)
    window.dispatchEvent(new Event('focus'))
    expect(pass(1_000)).toBe(0)
    hide(false)

    expect(pass(1_000)).toBeGreaterThan(50)
    frames.stop()
  })

  it('leaves nothing behind when it is stopped', () => {
    const frames = decorationFrames(() => true)
    frames.stop()

    window.dispatchEvent(new Event('pointermove'))
    hide(false)

    expect(asked).toBeNull()
  })
})
