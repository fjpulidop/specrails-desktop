import { useLayoutEffect, useState, type RefObject } from 'react'

export interface Foot {
  /** What scrolls the card, when something does. */
  scroller: HTMLElement | null
  /** How much of the end of it the foot covers. */
  height: number
  /** With all there is to be careful with in it, it would cover more than half of what they see. */
  isFull: boolean
}

/** Between what covers and what is read above it. */
const APART_PX = 8

function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let each = node.parentElement; each; each = each.parentElement) if (/auto|scroll/.test(getComputedStyle(each).overflowY)) return each
  return null
}

/** Measures the foot of a card, that stays in view over what scrolls: that much is kept free under whatever is brought into view. `warnings`: what there is to be careful with, in it or right above it. */
export function useFoot(foot: RefObject<HTMLElement | null>, warnings: RefObject<HTMLElement | null>, hasWarnings: boolean): Foot {
  const [is, setIs] = useState<Foot>({ scroller: null, height: 0, isFull: false })
  useLayoutEffect(() => {
    const node = foot.current, above = warnings.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const scroller = scrollerOf(node)
    const measure = (): void => {
      const height = node.offsetHeight, whole = height + (above && !node.contains(above) ? above.offsetHeight + APART_PX : 0)
      const isFull = scroller !== null && above !== null && whole > scroller.clientHeight / 2
      scroller?.style.setProperty('--foot', `${height + APART_PX}px`)
      setIs((was) => was.scroller === scroller && was.height === height && was.isFull === isFull ? was : { scroller, height, isFull })
    }
    const observer = new ResizeObserver(measure)
    for (const each of [node, above, scroller]) if (each) observer.observe(each)
    measure()
    return () => { observer.disconnect(); scroller?.style.removeProperty('--foot') }
  }, [foot, warnings, hasWarnings, is.isFull])
  return is
}
