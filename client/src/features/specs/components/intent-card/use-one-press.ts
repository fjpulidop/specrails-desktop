import { useEffect, type RefObject } from 'react'

/** Pressed again this soon, it is the same press: a double click never takes back what its first half asked for. */
const SAME_PRESS_MS = 600
/** The pointer moves a little between the two halves of a double click. */
const SAME_SPOT_PX = 4

/**
 * What they press twice in a panel counts once, and nothing that has just come to the place of what they pressed takes its
 * second half. In a text it is how a word is chosen.
 */
export function useOnePress(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const node = root.current
    if (!node) return
    let last: { button: Element | null; x: number; y: number; at: number } | null = null
    const once = (event: MouseEvent): void => {
      const { target, clientX: x, clientY: y } = event
      if (!(target instanceof Element) || target.closest('textarea, input, select')) return
      const button = target.closest('button'), at = Date.now(), before = last
      last = { button, x, y, at }
      if (!before || at - before.at >= SAME_PRESS_MS) return
      // One from the keyboard is at no place.
      const isSpot = (x !== 0 || y !== 0) && Math.abs(x - before.x) <= SAME_SPOT_PX && Math.abs(y - before.y) <= SAME_SPOT_PX
      if ((button && button === before.button) || isSpot) { event.preventDefault(); event.stopPropagation() }
    }
    node.addEventListener('click', once, true)
    return () => node.removeEventListener('click', once, true)
  }, [root])
}
