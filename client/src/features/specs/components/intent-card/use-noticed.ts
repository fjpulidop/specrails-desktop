import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Foot } from './use-foot'

/** What is new on the card, and what to be careful with where the foot has no room for it. What something they did has left is not news to them. */
const NEWS = '[data-fresh]:not([data-own])', HEED = '[data-heed]'
/** In sight for this long, they have had it in front. */
const A_LOOK_MS = 1_000

interface Watched {
  said: string
  /** Since when it is in sight. Null: it is not. Undefined: nobody has looked yet. */
  since?: number | null
  /** They have had it in front. */
  noticed: boolean
  /** They were told of it when they pressed, whether they looked or not. */
  told: boolean
  stop: () => void
}
const isNoticed = (one: Watched): boolean => one.noticed || (typeof one.since === 'number' && Date.now() - one.since >= A_LOOK_MS)
/** What it says, without what they are writing in it. */
const saidBy = (element: HTMLElement): string => [...element.querySelectorAll('textarea')].reduce((text, field) => text.replace(field.textContent ?? '', ''), `${element.dataset.fresh ?? ''} ${element.textContent}`)

/** Most of it is in sight, or what is seen of it fills half of what there is to see. */
const SEEN_AT = 0.6
const isSeen = ({ isIntersecting, intersectionRatio, intersectionRect, rootBounds }: IntersectionObserverEntry): boolean => isIntersecting && (intersectionRatio >= SEEN_AT || (rootBounds !== null && intersectionRect.height >= rootBounds.height / 2))

export interface Noticed {
  /** How many things are new, or say something else, where they cannot see them. */
  news: number
  /** The first of those. */
  first: () => HTMLElement | null
  /** What a press shows them instead of going on: the first thing they have not had in front. `isNews`: it has just changed. Once it has been said, the next press goes on. */
  hold: () => { element: HTMLElement; isNews: boolean } | null
}

/** Whether the person has had in front what is new on the card. `foot`: what covers the end of what scrolls, where nothing but itself is seen. */
export function useNoticed(root: RefObject<HTMLElement | null>, foot: RefObject<HTMLElement | null>, { scroller, height }: Foot): Noticed {
  const [news, setNews] = useState(0)
  const all = useRef(new Map<HTMLElement, Watched>())
  /** In the order of the card. */
  const find = useCallback((which: (one: Watched, element: HTMLElement) => boolean): HTMLElement[] =>
    [...root.current?.querySelectorAll<HTMLElement>(`${NEWS}, ${HEED}`) ?? []].filter((element) => { const one = all.current.get(element); return one !== undefined && which(one, element) }), [root])
  const unseen = useCallback((): HTMLElement[] => find((one, element) => element.matches(NEWS) && one.since === null && !one.noticed), [find])

  useEffect(() => {
    const node = root.current, watched = all.current
    if (!node) return
    const count = (): void => setNews(unseen().length)
    const watch = (element: HTMLElement, one: Watched): void => {
      if (typeof IntersectionObserver === 'undefined') { one.since ??= Date.now(); return }
      const eye = new IntersectionObserver((entries) => {
        const last = entries[entries.length - 1], inSight = last !== undefined && isSeen(last)
        if (one.since !== undefined && inSight === (one.since !== null)) return
        if (isNoticed(one)) one.noticed = true
        one.since = inSight ? Date.now() : null
        count()
      }, { root: scroller, rootMargin: foot.current?.contains(element) ? '0px' : `0px 0px -${height}px 0px`, threshold: [0, 0.1, 0.25, SEEN_AT, 1] })
      eye.observe(element)
      one.stop = () => eye.disconnect()
    }
    const scan = (): void => {
      const there = new Set(node.querySelectorAll<HTMLElement>(`${NEWS}, ${HEED}`))
      for (const [element, one] of watched) if (!there.has(element)) { one.stop(); watched.delete(element) }
      for (const element of there) {
        const said = saidBy(element), known = watched.get(element)
        if (known?.said === said) continue
        known?.stop()
        const one: Watched = { said, noticed: false, told: false, stop: () => undefined }
        watched.set(element, one)
        watch(element, one)
      }
      count()
    }
    // Only the room has changed: what is known of each stays until it is seen to be otherwise.
    for (const [element, one] of watched) { one.stop(); watch(element, one) }
    scan()
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(scan)
    observer?.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-fresh', 'data-own', 'data-heed'] })
    return () => { observer?.disconnect(); for (const one of watched.values()) one.stop() }
  }, [root, foot, scroller, height, unseen])

  return useMemo(() => ({
    news,
    first: () => unseen()[0] ?? null,
    hold: () => {
      const [element] = find((one) => !isNoticed(one) && !one.told)
      if (!element) return null
      for (const one of all.current.values()) one.told = true
      return { element, isNews: element.matches(NEWS) }
    },
  }), [news, find, unseen])
}
