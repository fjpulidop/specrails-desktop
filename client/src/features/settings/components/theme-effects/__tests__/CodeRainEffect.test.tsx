import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { CodeRainEffect } from '../CodeRainEffect'

function stubMatchMedia(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList
  )
}

let now = 0
let asked: FrameRequestCallback | null = null
function pass(ms: number): number {
  let drawn = 0
  for (const until = now + ms; now < until;) {
    now += 1000 / 60
    const next = asked
    asked = null
    if (next) { next(now); drawn++ }
  }
  return drawn
}

function mockCanvasContext() {
  const ctx = { setTransform: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(), font: '', textBaseline: '', fillStyle: '' }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return ctx
}
const point = () => window.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, clientY: 300 }))

describe('CodeRainEffect', () => {
  beforeEach(() => {
    stubMatchMedia(false)
    now = 1_000
    asked = null
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { asked = callback; return 1 })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { asked = null })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('draws nothing until there is a pointer to show the rain around', () => {
    const ctx = mockCanvasContext()
    render(<CodeRainEffect />)

    expect(pass(10_000)).toBe(1)
    expect(ctx.fillText).not.toHaveBeenCalled()

    point()
    pass(50)

    // The rain was already falling there.
    expect(ctx.fillText).toHaveBeenCalled()
  })

  it('hangs where it is once nobody touches the window, and falls again when somebody does', () => {
    const ctx = mockCanvasContext()
    render(<CodeRainEffect />)
    point()
    pass(20_000)
    ctx.clearRect.mockClear()

    expect(pass(60_000)).toBe(0)
    // What was drawn stays: nothing wipes it.
    expect(ctx.clearRect).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('keydown'))
    expect(pass(1_000)).toBeGreaterThan(50)
  })

  it('fades and asks for no more frames when the pointer leaves the window', () => {
    const ctx = mockCanvasContext()
    render(<CodeRainEffect />)
    point()
    pass(500)

    document.dispatchEvent(new Event('mouseleave'))
    pass(1_000)
    ctx.fillText.mockClear()

    expect(pass(10_000)).toBe(0)
    expect(ctx.fillText).not.toHaveBeenCalled()
  })

  it('does not start with reduced motion', () => {
    mockCanvasContext()
    stubMatchMedia(true)
    render(<CodeRainEffect />)
    point()

    expect(asked).toBeNull()
  })
})
