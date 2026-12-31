import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ChangedMeanwhile } from '../../lib/agreement-store'

/** What a press that came back shows them: the first thing on the card that is not as they had it in front, or its beginning when something is gone and nothing can say it. */
export const whereItChanged = ({ less }: ChangedMeanwhile): string => less ? 'header' : '[data-fresh][tabindex], button[data-fresh], [data-fresh] :is(button, textarea)'

const CONTROL = ':is(button, textarea, a[href], [tabindex]):not(:disabled)'
const isNowhere = (active: Element | null): boolean => !active || active === document.body

/** Puts a part of the card in front of the person, with the focus in it. Wherever they are writing by then, they go on writing: with something typed in a field of the card, nothing moves. */
export function useGoTo(root: RefObject<HTMLElement | null>): (where: string | HTMLElement) => void {
  return useCallback((where) => {
    const target = typeof where === 'string' ? root.current?.querySelector<HTMLElement>(where) : where, active = document.activeElement
    if (!target || (active?.matches('[data-typing]') && root.current?.contains(active))) return
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
    if (isNowhere(active) || root.current?.contains(active)) (target.matches(CONTROL) ? target : target.querySelector<HTMLElement>(CONTROL))?.focus({ preventScroll: true })
  }, [root])
}

/** Goes to what something they have just opened shows. Some of it is drawn in its place only once the rest is. */
export function useSeek(goTo: (where: string) => void): (where: string) => void {
  const [seek, setSeek] = useState<string | null>(null)
  useEffect(() => {
    if (seek === null) return
    setSeek(null)
    queueMicrotask(() => goTo(seek))
  }, [seek, goTo])
  return setSeek
}

/**
 * When what has the focus goes away, the focus goes to what is in its place, and not to the top of the window: the button
 * that opens the same field (`data-writes`), or the nearest thing that is still there.
 */
export function useKeepFocus(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const node = root.current
    if (!node || typeof MutationObserver === 'undefined') return
    let last: { control: Element; field?: string; around: Element[] } | null = null
    const into = ({ target }: FocusEvent): void => {
      if (!(target instanceof HTMLElement)) return
      const around: Element[] = []
      for (let each = target.parentElement; each && node.contains(each); each = each.parentElement) around.push(each)
      last = { control: target, field: target.closest<HTMLElement>('[data-field]')?.dataset.field, around }
    }
    // They have gone somewhere else themselves. What is taken away says the same in some engines, and is not there any more.
    const out = (): void => { const left = last; queueMicrotask(() => { if (left && last === left && left.control.isConnected && document.activeElement !== left.control) last = null }) }
    const observer = new MutationObserver(() => {
      if (!last || last.control.isConnected) return
      const { field, around } = last
      last = null
      if (!isNowhere(document.activeElement)) return
      const opens = field === undefined ? null : [...node.querySelectorAll<HTMLElement>('[data-writes]')].find((each) => each.dataset.writes === field)
      const near = opens ?? around.find((each) => each.isConnected && each.querySelector(CONTROL))?.querySelector<HTMLElement>(CONTROL)
      near?.focus({ preventScroll: true })
    })
    node.addEventListener('focusin', into)
    node.addEventListener('focusout', out)
    observer.observe(node, { childList: true, subtree: true })
    return () => { observer.disconnect(); node.removeEventListener('focusin', into); node.removeEventListener('focusout', out) }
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
    if (isNowhere(document.activeElement)) beginning?.focus({ preventScroll: true })
  }, [panel, card])
}

/** What opens in its place, for as long as `open` says the same: what of it is out of sight comes into view. */
export function useOpened<T extends HTMLElement>(open: boolean | string | null): RefObject<T | null> {
  const opened = useRef<T>(null)
  useLayoutEffect(() => { if (open) opened.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }) }, [open])
  return opened
}
