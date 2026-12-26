import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowEnd, type Arrival, type FollowEnd } from '../follow-end'

/** A window of 200 px over something that grows. */
describe('following the end', () => {
  let scroller: HTMLElement
  let content: HTMLElement
  let height: number
  let tall: number
  let top: number
  let follow: FollowEnd
  let detach: () => void
  let grew: () => void
  const end = (): number => height - tall

  beforeEach(() => {
    height = 1_000
    tall = 200
    top = 0
    scroller = document.body.appendChild(document.createElement('div'))
    content = scroller.appendChild(document.createElement('div'))
    Object.defineProperties(scroller, {
      clientHeight: { get: () => tall },
      scrollHeight: { get: () => height },
      scrollTop: { get: () => top, set: (to: number) => { top = Math.max(0, Math.min(end(), to)) }, configurable: true },
    })
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { grew = callback }
      observe() {}
      disconnect() {}
    })
  })
  afterEach(() => {
    detach()
    scroller.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const open = (isFollowing?: boolean): void => {
    follow = createFollowEnd(isFollowing)
    detach = follow.attach(scroller, content)
    follow.settle()
  }
  const grow = (by: number): void => { height += by; grew() }
  /** What the browser does with a scroll: it moves, and tells. */
  const told = (): void => { scroller.dispatchEvent(new Event('scroll')) }
  const move = (to: number): void => { scroller.scrollTop = to; told() }
  const wheel = (deltaY: number): void => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY })) }
  const key = (name: string, on: Element = scroller, held: KeyboardEventInit = {}): void => { on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...held })) }
  const isFollowing = (): boolean => follow.state().isFollowing

  it('keeps the end in view while it grows', () => {
    open()
    expect(top).toBe(end())
    grow(300)
    expect(top).toBe(end())
    expect(follow.state()).toEqual({ isFollowing: true, isAway: false })
  })

  it('holds the end when something goes and something as tall comes, and the browser made it fit in between', async () => {
    open()
    top = end() - 28
    content.replaceChildren(document.createElement('p'))
    await Promise.resolve()
    expect(top).toBe(end())
    told()
    expect(isFollowing()).toBe(true)
  })

  it('goes on following when there is less, or when it comes back from beyond its end', () => {
    open()
    height -= 300
    move(end())
    expect(isFollowing()).toBe(true)
    Object.defineProperty(scroller, 'scrollTop', { get: () => top, set: (to: number) => { top = to } })
    for (const beyond of [40, 90, 30, 0]) move(end() + beyond)
    expect(isFollowing()).toBe(true)
  })

  it('lets go with the smallest gesture upwards, and goes on where the person is', () => {
    open()
    wheel(-1)
    expect(follow.state()).toEqual({ isFollowing: false, isAway: false })
    move(end() - 10)
    grow(300)
    expect(top).toBe(790)
    expect(follow.state()).toEqual({ isFollowing: false, isAway: true })
  })

  it('lets go when the person goes up with something that tells nothing: a bar, the focus, a reader, a search', () => {
    open()
    move(end() - 3)
    expect(isFollowing()).toBe(false)
    grow(300)
    expect(top).toBe(797)
    follow.follow()
    move(0)
    expect(isFollowing()).toBe(false)
  })

  describe('when the answer has just outgrown the window', () => {
    beforeEach(() => {
      height = 208
      open()
      expect(top).toBe(8)
    })

    it('lets go with one push to the very top, told before or after it has moved', () => {
      wheel(-120)
      expect(isFollowing()).toBe(false)
      follow.follow()
      top = 0
      wheel(-120)
      told()
      expect(isFollowing()).toBe(false)
      grow(300)
      expect(top).toBe(0)
      expect(follow.state().isAway).toBe(true)
    })

    it.each(['ArrowUp', 'PageUp', 'Home', ' '])('lets go with one press of "%s"', (name) => {
      top = 0
      key(name, scroller, { shiftKey: name === ' ' })
      expect(isFollowing()).toBe(false)
    })

    it('lets go when only what it moved tells it', () => {
      move(0)
      expect(isFollowing()).toBe(false)
    })
  })

  it('goes on being let go of while a trackpad goes on after the fingers leave it', () => {
    open()
    for (let push = 40; push > 0.1; push /= 2) {
      wheel(-push)
      move(top - push)
      grow(30)
      expect(isFollowing()).toBe(false)
    }
    // It bounces at the top.
    Object.defineProperty(scroller, 'scrollTop', { get: () => top, set: (to: number) => { top = to } })
    height = 230
    for (const at of [0, -20, -40, -10, 0]) move(at)
    expect(isFollowing()).toBe(false)
  })

  it('does not undo what the person did right before something changes', () => {
    open()
    // It has moved, and nobody has told yet.
    top = 500
    follow.look()
    grow(100)
    expect(top).toBe(500)
    told()
    expect(isFollowing()).toBe(false)
  })

  it('takes hold again when a bar brings them down to the end, not when the browser moves what is above', () => {
    open()
    move(300)
    move(500)
    expect(isFollowing()).toBe(false)
    move(end() - 30)
    expect(isFollowing()).toBe(true)
    move(end() - 50)
    height += 20
    move(top + 20)
    expect(isFollowing()).toBe(false)
  })

  it('takes hold again when they come down to the end, not when they only go down', () => {
    open()
    wheel(-1)
    move(300)
    wheel(5)
    move(400)
    expect(follow.state().isFollowing).toBe(false)
    wheel(5)
    move(end() - 20)
    expect(follow.state()).toEqual({ isFollowing: true, isAway: false })
    grow(50)
    expect(top).toBe(end())
  })

  it('goes where it is asked to, and follows from there', () => {
    open(false)
    expect(top).toBe(0)
    expect(follow.state()).toEqual({ isFollowing: false, isAway: true })
    follow.follow()
    expect(top).toBe(end())
    expect(follow.state()).toEqual({ isFollowing: true, isAway: false })
  })

  it('glides only a short way, and what changes meanwhile does not cut it short unless something grows', () => {
    open(false)
    scroller.scrollTo = vi.fn() as typeof scroller.scrollTo
    move(100)
    follow.follow(true)
    expect(scroller.scrollTo).not.toHaveBeenCalled()
    expect(top).toBe(end())
    wheel(-1)
    move(400)
    follow.follow(true)
    expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 1_000, behavior: 'smooth' })
    follow.settle()
    expect(top).toBe(400)
    move(500)
    grow(100)
    expect(top).toBe(end())
    // Nor does it leave one half way if it never gets there.
    wheel(-1)
    move(700)
    follow.follow(true)
    const later = performance.now() + 1_001
    vi.spyOn(performance, 'now').mockReturnValue(later)
    follow.settle()
    expect(top).toBe(end())
  })

  it('lets go of the glide when the person goes up in the middle of it', () => {
    open(false)
    scroller.scrollTo = vi.fn() as typeof scroller.scrollTo
    move(400)
    follow.follow(true)
    move(500)
    wheel(-1)
    expect(isFollowing()).toBe(false)
    follow.settle()
    expect(top).toBe(500)
  })

  it('does not take for a gesture what is scrolled from here, a side scroll, a zoom, or going up with nothing above', () => {
    open()
    follow.scrollBy(() => { scroller.scrollTop = 500 })
    scroller.dispatchEvent(new Event('scroll'))
    expect(follow.state().isFollowing).toBe(true)
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaX: -30, deltaY: -2 }))
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, ctrlKey: true }))
    expect(follow.state().isFollowing).toBe(true)
    height = 200
    move(0)
    wheel(-30)
    expect(follow.state().isFollowing).toBe(true)
  })

  it('moves nothing under a finger or a button that is down', () => {
    open()
    scroller.dispatchEvent(new MouseEvent('pointerdown'))
    grow(100)
    expect(top).toBe(800)
    document.dispatchEvent(new MouseEvent('pointerup', { buttons: 0 }))
    expect(top).toBe(end())
  })

  it('answers to the keys, and not to the ones that are written in a field', () => {
    open()
    const field = scroller.appendChild(document.createElement('input'))
    key('ArrowUp', field)
    expect(follow.state().isFollowing).toBe(true)
    key('PageUp')
    expect(follow.state().isFollowing).toBe(false)
    move(100)
    key('End')
    expect(follow.state().isFollowing).toBe(true)
    expect(top).toBe(end())
  })

  it('takes hold again with the shortcut that goes to the end, and not with the space that presses a button', () => {
    open()
    move(100)
    height += 10
    key('ArrowDown', scroller, { metaKey: true })
    move(end())
    expect(isFollowing()).toBe(true)
    wheel(-1)
    key(' ', scroller.appendChild(document.createElement('button')))
    expect(isFollowing()).toBe(false)
    key(' ')
    expect(isFollowing()).toBe(true)
  })

  it('says that the end is out of view as soon as a line of it is', () => {
    open()
    wheel(-1)
    move(end() - 16)
    expect(follow.state()).toEqual({ isFollowing: false, isAway: false })
    move(end() - 20)
    expect(follow.state()).toEqual({ isFollowing: false, isAway: true })
  })

  describe('with a text that has just come', () => {
    /** Something at the end, from `at` on. */
    const row = (at: number): HTMLElement => {
      const element = content.appendChild(document.createElement('div'))
      element.getBoundingClientRect = () => ({ top: at - top }) as DOMRect
      return element
    }
    const text = (at: number, how: { isWhole: boolean; isComing: boolean }): Arrival => ({ element: row(at), text: () => how })

    it('goes on until its first line is at the top, and there lets go', () => {
      open()
      follow.arrived([text(1_000, { isWhole: true, isComing: true })])
      grow(100)
      expect(top).toBe(end())
      grow(98)
      expect(top).toBe(998)
      grow(40)
      expect(top).toBe(1_000)
      expect(follow.state()).toEqual({ isFollowing: false, isAway: true })
      grow(500)
      expect(top).toBe(1_000)
    })

    it('follows to its end the one that comes bit by bit, and the one that is shorter than the window', () => {
      open()
      follow.arrived([text(1_000, { isWhole: false, isComing: true })])
      grow(700)
      expect(top).toBe(end())
      const short = { isWhole: true, isComing: true }
      follow.arrived([text(1_700, short)])
      grow(100)
      short.isComing = false
      follow.settle()
      follow.arrived([{ element: row(1_800) }])
      grow(150)
      expect(top).toBe(end())
      expect(isFollowing()).toBe(true)
    })

    it('stops at the first long one of several that come at once', () => {
      open()
      const isOut = { isWhole: true, isComing: false }
      follow.arrived([text(1_000, isOut), text(1_050, isOut), { element: row(1_400) }, text(1_430, isOut)])
      grow(700)
      expect(top).toBe(1_050)
      expect(isFollowing()).toBe(false)
    })

    it('has seen all of a text that is there: a smaller window afterwards does not stop at it', () => {
      open()
      follow.arrived([text(1_000, { isWhole: true, isComing: false })])
      grow(150)
      expect(top).toBe(end())
      tall = 100
      grew()
      expect(top).toBe(end())
      expect(isFollowing()).toBe(true)
    })

    it('goes to the end of it when the person asks for the end', () => {
      open()
      follow.arrived([text(1_000, { isWhole: true, isComing: true })])
      grow(100)
      follow.follow()
      grow(400)
      expect(top).toBe(end())
      expect(isFollowing()).toBe(true)
    })

    it('does not move whoever has gone up', () => {
      open()
      wheel(-1)
      move(300)
      follow.arrived([text(1_000, { isWhole: true, isComing: false })])
      grow(500)
      expect(top).toBe(300)
    })
  })

  it('lets go when the person opens something to read it', () => {
    open()
    const line = scroller.appendChild(document.createElement('button'))
    line.setAttribute('aria-expanded', 'true')
    line.click()
    expect(follow.state().isFollowing).toBe(true)
    line.setAttribute('aria-expanded', 'false')
    line.click()
    expect(follow.state().isFollowing).toBe(false)
  })

  it('shows the same to whoever is reading when older rows come above, also when the browser made up for a part of it', () => {
    open()
    wheel(-1)
    move(300)
    height += 500
    follow.addedAbove(500)
    expect(top).toBe(800)
    // The browser moved it already.
    height += 200
    top = 1_000
    follow.addedAbove(200)
    expect(top).toBe(1_000)
    // Whoever follows the end sees the end.
    follow.follow()
    height += 100
    follow.addedAbove(100)
    follow.settle()
    expect(top).toBe(end())
  })

  it('tells only what changes, and nothing once it is let go of', () => {
    open()
    const heard = vi.fn()
    const quiet = follow.subscribe(heard)
    grow(10)
    expect(heard).not.toHaveBeenCalled()
    wheel(-1)
    expect(heard).toHaveBeenCalledTimes(1)
    quiet()
    follow.follow()
    expect(heard).toHaveBeenCalledTimes(1)
    detach()
    wheel(-1)
    expect(follow.state().isFollowing).toBe(true)
  })
})
