import { useEffect, useRef, type RefObject } from 'react'
import { announce } from '../../../lib/announce'

const rowOf = (element: Element | null): string | null => element?.closest('[data-item]')?.getAttribute('data-item') ?? null

/** A row that goes away takes the focus with it: it passes to the one that has its place now, and to the page when none is left. `said`: for whoever does not see it, when it was somebody else. */
export function useKeepFocus(page: RefObject<HTMLElement | null>, actedAt: RefObject<number>, said: string): void {
  const last = useRef<{ element: Element; row: string | null } | null>(null), order = useRef<string[]>([])
  useEffect(() => {
    const element = page.current
    if (!element) return
    const remember = ({ target }: FocusEvent): void => { last.current = { element: target as Element, row: rowOf(target as Element) } }
    element.addEventListener('focusin', remember)
    return () => element.removeEventListener('focusin', remember)
  }, [page])
  // After each answer of the server: the rows there were, and the ones there are.
  useEffect(() => {
    const element = page.current, had = order.current, kept = last.current
    if (!element) return
    order.current = [...element.querySelectorAll('[data-item]')].map((row) => row.getAttribute('data-item')!)
    if (!kept || kept.element.isConnected || document.activeElement !== document.body) return
    last.current = null
    const place = kept.row ? had.indexOf(kept.row) : -1, next = order.current.find((id) => had.indexOf(id) > place) ?? order.current[order.current.length - 1]
    const target = next && kept.row ? element.querySelector<HTMLElement>(`[data-item="${CSS.escape(next)}"]`) : element
    target?.focus({ preventScroll: target === element })
    if (Date.now() - actedAt.current > 5000) announce(said, 'schedule-changed')
  })
}
