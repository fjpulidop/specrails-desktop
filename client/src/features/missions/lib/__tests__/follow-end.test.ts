import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowEnd, type FollowEnd } from '../follow-end'

/** A window of 200 px over something that grows. */
describe('following the end', () => {
  let scroller: HTMLElement
  let content: HTMLElement
  let height: number
  let top: number
  let follow: FollowEnd
  let detach: () => void
  let grew: () => void
  const end = (): number => height - 200

  beforeEach(() => {
    height = 1_000
    top = 0
    scroller = document.body.appendChild(document.createElement('div'))
    content = scroller.appendChild(document.createElement('div'))
    Object.defineProperties(scroller, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => height },
      scrollTop: { get: () => top, set: (to: number) => { top = Math.max(0, Math.min(end(), to)) } },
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
    vi.unstubAllGlobals()
  })
  const open = (isFollowing?: boolean): void => {
    follow = createFollowEnd(isFollowing)
    detach = follow.attach(scroller, content)
    follow.settle()
  }
  const grow = (by: number): void => { height += by; grew() }
  /** What the browser does with a scroll: it moves, and tells. */
  const move = (to: number): void => { scroller.scrollTop = to; scroller.dispatchEvent(new Event('scroll')) }
  const wheel = (deltaY: number): void => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY })) }
  const key = (name: string, on: Element = scroller): void => { on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) }

  it('keeps the end in view while it grows', () => {
    open()
    expect(top).toBe(end())
    grow(300)
    expect(top).toBe(end())
    expect(follow.state()).toEqual({ isFollowing: true, isAway: false })
  })

  it('holds the end when the browser moves it, because for a moment there was less', () => {
    open()
    move(end() - 28)
    expect(top).toBe(end())
    wheel(-1)
    move(end() - 28)
    expect(top).toBe(end() - 28)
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

  it('glides only a short way', () => {
    open(false)
    scroller.scrollTo = vi.fn() as typeof scroller.scrollTo
    follow.follow(true)
    expect(scroller.scrollTo).not.toHaveBeenCalled()
    expect(top).toBe(end())
    wheel(-1)
    move(end() - 300)
    follow.follow(true)
    expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 1_000, behavior: 'smooth' })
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
