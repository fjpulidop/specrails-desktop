/**
 * Following the end of a conversation while it grows: the end stays in view, in the frame in which something grows, until
 * the person goes up, with whatever they do it: the wheel, the keys, the bar, what moves the focus, a search. It is that
 * they go up that counts, not how far, and neither what is scrolled from here nor what the browser makes fit is it. It
 * takes hold again when they come down to the end, or ask for it. Where a long text stops it is told by `followed.ts`.
 */
import { followed, type TextPlace } from './followed'

export interface FollowState {
  isFollowing: boolean
  /** Something at the end is out of view. */
  isAway: boolean
}

/** Something that has just come at the end. Of a text: how it comes, and whether there may be more of it. */
export interface Arrival { element: HTMLElement; text?: () => { isWhole: boolean; isComing: boolean } }

export interface FollowEnd {
  /** `content`: what grows inside. Until the function that it returns is called. */
  attach(scroller: HTMLElement, content: HTMLElement): () => void
  /** Goes to the end and follows it. `glides`: the way there is seen, if it is short. */
  follow(glides?: boolean): void
  /** This has just been put at the end, in this order. */
  arrived(what: readonly Arrival[]): void
  /** Something has just changed: if it is followed, the end is in view before it is painted. */
  settle(): void
  /** Something is about to change: what the person did until now is not undone with it. */
  look(): void
  /** What the app itself scrolls is not a gesture. */
  scrollBy(own: () => void): void
  /** Something this tall has just been put above what is seen, which stays where it was. */
  addedAbove(height: number): void
  state(): FollowState
  subscribe(listener: () => void): () => void
}

/** This close to the end, coming down to it takes hold again. */
const NEAR_PX = 60
/** What the conversation leaves blank under its last line. */
const BLANK_PX = 16
/** Closer than this to the end, it is there: heights have decimals. */
const EVEN_PX = 2
/** Further than these screens, nobody can follow a glide. */
const GLIDE_SCREENS = 3
/** What a glide takes, at most. */
const GLIDE_MS = 1_000
const UPWARDS = new Set(['ArrowUp', 'PageUp', 'Home'])
const DOWNWARDS = new Set(['ArrowDown', 'PageDown'])
const WRITES = 'input, textarea, select, [contenteditable="true"], [role="menu"]'

export function createFollowEnd(isFollowing = true): FollowEnd {
  let scroller: HTMLElement | null = null
  let state: FollowState = { isFollowing, isAway: !isFollowing }
  /** Where it was, and how long all of it, the last time that anybody looked. */
  let top = 0
  let length = 0
  /** A finger or a button is down: nothing moves under it. */
  let isHeld = false
  let isGoingDown = false
  /** What has come since it is followed and has not been settled for good. */
  let came: Arrival[] = []
  /** It is on its way to the end, for as long as the end stays where it was. */
  let glide: { length: number; until: number } | null = null
  const listeners = new Set<() => void>()

  const rest = (): number => (scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : 0)
  const isNear = (): boolean => rest() <= NEAR_PX
  const set = (following: boolean): void => {
    if (!following) {
      came = []
      glide = null
    }
    const next = { isFollowing: following, isAway: !following && rest() > BLANK_PX }
    if (next.isFollowing === state.isFollowing && next.isAway === state.isAway) return
    state = next
    for (const listener of [...listeners]) listener()
  }
  const remember = (): void => {
    if (!scroller) return
    top = scroller.scrollTop
    length = scroller.scrollHeight
  }
  const scrollBy = (move: () => void): void => {
    move()
    remember()
  }
  const wholeTexts = (element: HTMLElement): TextPlace[] => {
    if (!came.length) return []
    const from = element.getBoundingClientRect().top - element.scrollTop
    const placeOf = (one: Arrival): number => one.element.getBoundingClientRect().top - from
    return came.flatMap((one, index) => (one.text?.().isWhole && one.element.isConnected ? [{ top: placeOf(one), bottom: came[index + 1] ? placeOf(came[index + 1]) : element.scrollHeight }] : []))
  }
  const settle = (): void => {
    const element = scroller
    if (!element) return
    const isGliding = glide !== null && glide.length === element.scrollHeight && performance.now() < glide.until
    if (!state.isFollowing || isHeld || isGliding) return set(state.isFollowing)
    glide = null
    const to = followed({ top: element.scrollTop, height: element.clientHeight, length: element.scrollHeight }, wholeTexts(element))
    if (!to.isFollowing) element.scrollTop = to.top
    else if (rest() > 0) element.scrollTop = element.scrollHeight
    remember()
    while (came.length && !came[0].text?.().isComing) came.shift()
    set(to.isFollowing)
  }
  /** `from`: where it was. With nothing above there is nowhere to go. */
  const goUp = (from: number): void => {
    isGoingDown = false
    if (from > 0) set(false)
  }
  const goDown = (): void => {
    isGoingDown = true
    if (isNear()) set(true)
  }
  const isSelecting = (): boolean => {
    const selection = scroller?.ownerDocument.getSelection()
    return !!selection && !selection.isCollapsed && scroller!.contains(selection.anchorNode)
  }
  /**
   * Somebody else has moved it. Up, and not to its end, it is the person, who may have done it with something that tells
   * nothing here: when there is less, the browser leaves it at its end. Down, the browser moves it only with a change of
   * height.
   */
  const look = (): void => {
    const element = scroller
    if (!element) return
    const before = top
    const isAsLong = element.scrollHeight === length
    if (Math.abs(element.scrollTop - before) < 1) return
    remember()
    if (top < before) {
      if (rest() >= EVEN_PX) goUp(before)
    } else if (isGoingDown || ((isHeld || (isAsLong && before >= 0)) && !isSelecting())) goDown()
    set(state.isFollowing)
  }
  const follow = (): void => {
    came = []
    set(true)
  }

  return {
    attach(element, content) {
      scroller = element
      const page = element.ownerDocument
      const undo: Array<() => void> = []
      const on = <K extends keyof HTMLElementEventMap>(target: EventTarget, type: K, listener: (event: HTMLElementEventMap[K]) => void): void => {
        target.addEventListener(type, listener as EventListener, { passive: true })
        undo.push(() => target.removeEventListener(type, listener as EventListener))
      }
      /** The gesture may be told before or after it has moved anything. */
      const from = (): number => Math.max(top, element.scrollTop)

      on(element, 'scroll', look)
      on(element, 'wheel', (event) => {
        if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
        if (event.deltaY < 0) goUp(from())
        else if (event.deltaY > 0) goDown()
      })
      let finger = 0
      on(element, 'touchstart', (event) => {
        isHeld = true
        finger = event.touches[0].clientY
      })
      on(element, 'touchmove', (event) => {
        const now = event.touches[0].clientY
        if (now > finger) goUp(from())
        else if (now < finger) goDown()
        finger = now
      })
      const release = (): void => {
        if (!isHeld) return
        isHeld = false
        settle()
      }
      on(element, 'touchend', release)
      on(element, 'touchcancel', release)
      on(element, 'pointerdown', (event) => { if (event.pointerType !== 'touch') isHeld = true })
      on(page, 'pointerup', (event) => { if (event.pointerType !== 'touch') release() })
      // The button can be let go where nobody hears it: over a bar, out of the window.
      on(page, 'pointermove', (event) => { if (event.pointerType !== 'touch' && event.buttons === 0) release() })
      on(element, 'keydown', (event) => {
        if (event.defaultPrevented || (event.target as Element).closest(WRITES)) return
        // On a button or a link the space presses it.
        const isSpace = event.key === ' ' && event.target === element
        const isDown = DOWNWARDS.has(event.key) || (isSpace && !event.shiftKey)
        if (event.altKey || event.ctrlKey || event.metaKey) {
          // A shortcut of the app, or of the system to go to the end: what is scrolled will tell.
          if (isDown || event.key === 'End') isGoingDown = true
        } else if (UPWARDS.has(event.key) || (isSpace && event.shiftKey)) goUp(from())
        else if (event.key === 'End') {
          follow()
          settle()
        } else if (isDown) goDown()
      })
      // Whoever opens or selects something is reading it.
      on(element, 'click', (event) => { if ((event.target as Element).closest('[aria-expanded="false"]:not([aria-haspopup])')) set(false) })
      on(page, 'selectionchange' as keyof HTMLElementEventMap, () => { if (isSelecting()) set(false) })
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(settle)
        observer.observe(element)
        observer.observe(content)
        undo.push(() => observer.disconnect())
      }
      // What goes and comes back in the same change, as tall, changes no height, but the browser may have made it fit in
      // between: it is put back before anybody can take that for a gesture.
      const changes = new MutationObserver(settle)
      changes.observe(element.closest('[data-mission-surface]') ?? element, { childList: true, subtree: true })
      undo.push(() => changes.disconnect())
      remember()
      return () => {
        for (const one of undo) one()
        scroller = null
        isHeld = false
      }
    },
    follow(glides = false) {
      follow()
      const element = scroller
      if (glides && element?.scrollTo && rest() < element.clientHeight * GLIDE_SCREENS) {
        glide = { length: element.scrollHeight, until: performance.now() + GLIDE_MS }
        element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
      } else settle()
    },
    arrived(what) {
      if (state.isFollowing) came.push(...what)
    },
    settle,
    look,
    scrollBy,
    addedAbove(height) {
      const element = scroller
      // From where it was: the browser may have made up for a part of it by itself.
      const target = top + height
      if (element && !state.isFollowing) scrollBy(() => { element.scrollTop = target })
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
