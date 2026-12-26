import { useLayoutEffect, type RefObject } from 'react'

const COMPOSER = '[data-mission-composer] [role="textbox"], [data-mission-composer] textarea'

function handOver(button: HTMLElement | null): void {
  if (!button || button.ownerDocument.activeElement !== button) return
  const mission = button.closest('[data-mission-surface]')
  // One that is only read has no composer.
  const next = mission?.querySelector<HTMLElement>(COMPOSER) ?? mission?.querySelector<HTMLElement>('[role="log"]')
  next?.focus({ preventScroll: true })
}

/**
 * A button that goes away while it has the focus gives it to the composer of its mission: Chromium would leave it
 * nowhere, and what is written next would be lost. `isLeaving`: it is on its way out, and still drawn.
 */
export function useFocusToComposer(button: RefObject<HTMLElement | null>, isLeaving = false): void {
  useLayoutEffect(() => { if (isLeaving) handOver(button.current) }, [button, isLeaving])
  useLayoutEffect(() => {
    const element = button.current
    // This runs while the button is still in the page.
    return () => handOver(element)
  }, [button])
}
