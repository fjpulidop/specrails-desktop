import { useSyncExternalStore } from 'react'

/**
 * How far the title bar's first tool icon sits from the window's right edge
 * (px), as the title bar measures it. A right sidebar is at least this wide
 * (plus its own icon inset), so its row icons line up under that first icon.
 * `null` until the title bar has measured (or where it shows no tools).
 */
let inset: number | null = null
const listeners = new Set<() => void>()

export function publishTitleBarToolsInset(next: number | null): void {
  const rounded = next === null ? null : Math.round(next)
  if (rounded === inset) return
  inset = rounded
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useTitleBarToolsInset(): number | null {
  return useSyncExternalStore(subscribe, () => inset, () => null)
}

/** Where a right sidebar's row icons sit from its left edge (row inset + icon padding). */
export const RIGHT_SIDEBAR_ICON_INSET = 15

/** The narrowest a right sidebar may be so its row icons line up under the title bar's first tool. */
export function rightSidebarMinWidth(base: number, toolsInset: number | null): number {
  return toolsInset === null ? base : Math.max(base, toolsInset + RIGHT_SIDEBAR_ICON_INSET)
}
