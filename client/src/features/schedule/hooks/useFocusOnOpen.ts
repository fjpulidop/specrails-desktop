import { useEffect, useRef, type RefObject } from 'react'

/** What a press opens comes into sight and takes the focus, because the button that was pressed is not there any more. */
export function useFocusOnOpen<Box extends HTMLElement>(isOpen: boolean): RefObject<Box | null> {
  const box = useRef<Box>(null), wasOpen = useRef(isOpen)
  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      box.current?.scrollIntoView?.({ block: 'nearest' })
      box.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true })
    }
    wasOpen.current = isOpen
  }, [isOpen])
  return box
}
