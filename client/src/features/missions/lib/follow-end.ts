/**
 * Following the end of a conversation while it grows: the end stays in view, in the frame in which something grows, until
 * the person makes any gesture upwards. It is the gesture that counts, not how far it went, and what is scrolled from here
 * is never one. It takes hold again when they come down to the end, or ask for it.
 */
export interface FollowState {
  isFollowing: boolean
  /** The end is out of view. */
  isAway: boolean
}

export interface FollowEnd {
  /** `content`: what grows inside. Until the function that it returns is called. */
  attach(scroller: HTMLElement, content: HTMLElement): () => void
  /** Goes to the end and follows it. `glides`: the way there is seen, if it is short. */
  follow(glides?: boolean): void
  /** Something has just changed: if it is followed, the end is in view before it is painted. */
  settle(): void
  /** What the app itself scrolls is not a gesture. */
  scrollBy(own: () => void): void
  /** Something this tall has just been put above what is seen, which stays where it was. */
  addedAbove(height: number): void
  state(): FollowState
  subscribe(listener: () => void): () => void
}

/** This close to the end, coming down to it takes hold again. */
const NEAR_PX = 60
/** Further than these screens, nobody can follow a glide. */
const GLIDE_SCREENS = 3
const UPWARDS = new Set(['ArrowUp', 'PageUp', 'Home'])
const DOWNWARDS = new Set(['ArrowDown', 'PageDown', ' '])
const WRITES = 'input, textarea, select, [contenteditable="true"], [role="menu"]'

export function createFollowEnd(isFollowing = true): FollowEnd {
  let scroller: HTMLElement | null = null
  let state: FollowState = { isFollowing, isAway: !isFollowing }
  /** Where it was left from here, until something else moves it. */
  let own: number | null = null
  let top = 0
  /** A finger or a button is down: nothing moves under it. */
  let isHeld = false
  let isGoingDown = false
  const listeners = new Set<() => void>()

  const rest = (): number => (scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : 0)
  const isNear = (): boolean => rest() <= NEAR_PX
  const set = (following: boolean): void => {
    const next = { isFollowing: following, isAway: !following && !isNear() }
    if (next.isFollowing === state.isFollowing && next.isAway === state.isAway) return
    state = next
    for (const listener of [...listeners]) listener()
  }
  const scrollBy = (move: () => void): void => {
    move()
    if (scroller) own = top = scroller.scrollTop
  }
  const settle = (): void => {
    const element = scroller
    if (!element) return
    if (state.isFollowing && !isHeld && rest() > 0) scrollBy(() => { element.scrollTop = element.scrollHeight })
    set(state.isFollowing)
  }
  /** With nothing above there is nowhere to go. */
  const goUp = (): void => {
    isGoingDown = false
    if (scroller && scroller.scrollTop > 0) set(false)
  }
  const goDown = (): void => {
    isGoingDown = true
    if (isNear()) set(true)
  }

  return {
    attach(element, content) {
      scroller = element
      const page = element.ownerDocument
      const isSelecting = (): boolean => {
        const selection = page.getSelection()
        return !!selection && !selection.isCollapsed && element.contains(selection.anchorNode)
      }
      const undo: Array<() => void> = []
      const on = <K extends keyof HTMLElementEventMap>(target: EventTarget, type: K, listener: (event: HTMLElementEventMap[K]) => void): void => {
        target.addEventListener(type, listener as EventListener, { passive: true })
        undo.push(() => target.removeEventListener(type, listener as EventListener))
      }

      on(element, 'scroll', () => {
        const now = element.scrollTop
        const isOwn = own !== null && Math.abs(now - own) < 1
        const before = top
        top = now
        if (isOwn) return
        own = null
        // The bar, or the keyboard going from one thing to another; the browser too, when what is above changes its height.
        if (now < before && !isNear()) goUp()
        // Nobody did: for a moment there was less, and the browser made it fit.
        else if (now < before) return settle()
        else if (now > before && (isGoingDown || (isHeld && !isSelecting()))) goDown()
        set(state.isFollowing)
      })
      on(element, 'wheel', (event) => {
        if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
        if (event.deltaY < 0) goUp()
        else if (event.deltaY > 0) goDown()
      })
      let finger = 0
      on(element, 'touchstart', (event) => {
        isHeld = true
        finger = event.touches[0].clientY
      })
      on(element, 'touchmove', (event) => {
        const now = event.touches[0].clientY
        if (now > finger) goUp()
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
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || (event.target as Element).closest(WRITES)) return
        if (UPWARDS.has(event.key) || (event.key === ' ' && event.shiftKey && event.target === element)) goUp()
        else if (event.key === 'End') {
          set(true)
          settle()
        } else if (DOWNWARDS.has(event.key)) goDown()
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
      top = element.scrollTop
      return () => {
        for (const one of undo) one()
        scroller = null
        isHeld = false
      }
    },
    follow(glides = false) {
      set(true)
      const element = scroller
      if (glides && element?.scrollTo && rest() < element.clientHeight * GLIDE_SCREENS) {
        own = null
        element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
      } else settle()
    },
    settle,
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
