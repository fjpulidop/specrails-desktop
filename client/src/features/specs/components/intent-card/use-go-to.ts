import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { ChangedMeanwhile } from '../../lib/agreement-store'

/** What a press that came back shows them: the first thing on the card that is not as they had it in front, or its beginning when something is gone and nothing can say it. */
export const whereItChanged = ({ less }: ChangedMeanwhile): string => less ? 'header' : '[data-fresh][tabindex], button[data-fresh], [data-fresh] :is(button, textarea)'

/** Puts a part of the card in front of the person, with the focus in it. Wherever else they are writing by then, they go on writing. */
export function useGoTo(root: RefObject<HTMLElement | null>): (selector: string) => void {
  return useCallback((selector) => {
    const target = root.current?.querySelector<HTMLElement>(selector)
    target?.scrollIntoView({ block: 'center', behavior: 'instant' })
    const active = document.activeElement
    if (!active || active === document.body || root.current?.contains(active)) target?.focus({ preventScroll: true })
  }, [root])
}

/** What they press puts one `card` in the place of another in the same panel: the new one is read from its beginning, and has the focus that went away with the other. */
export function useBeginning(panel: RefObject<HTMLElement | null>, card: string): void {
  const before = useRef(card)
  useLayoutEffect(() => {
    if (before.current === card) return
    before.current = card
    const beginning = panel.current?.querySelector('header')
    beginning?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    if (!document.activeElement || document.activeElement === document.body) beginning?.focus({ preventScroll: true })
  }, [panel, card])
}

/** What opens in its place, for as long as `open` says the same: what of it is out of sight comes into view. */
export function useOpened<T extends HTMLElement>(open: boolean | string | null): RefObject<T | null> {
  const opened = useRef<T>(null)
  useLayoutEffect(() => { if (open) opened.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }) }, [open])
  return opened
}
