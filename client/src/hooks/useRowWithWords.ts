import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useElementWidth } from './useElementWidth'

/**
 * A row of controls, its width, and whether they fit in it with their words. How much room words
 * take depends on the language, so it is measured: once they run out of the row the answer is no,
 * until the row is as wide as they needed. `words` is what changes what they say: they are
 * measured again with it.
 */
export function useRowWithWords<T extends HTMLElement>(words: string): [React.RefCallback<T>, number | null, boolean] {
  const [observe, width] = useElementWidth<T>()
  const row = useRef<T | null>(null)
  const ref = useCallback((node: T | null) => { row.current = node; observe(node) }, [observe])
  const [needed, setNeeded] = useState({ words, width: 0 })
  const fit = width === null || needed.words !== words || width >= needed.width
  useLayoutEffect(() => {
    const last = row.current?.lastElementChild
    if (!row.current || !last || width === null || !fit) return
    const over = last.getBoundingClientRect().right - row.current.getBoundingClientRect().right + parseFloat(getComputedStyle(row.current).paddingRight || '0')
    if (over > 0) setNeeded({ words, width: width + Math.ceil(over) })
  }, [width, words, fit])
  return [ref, width, fit]
}
