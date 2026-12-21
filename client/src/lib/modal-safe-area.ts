import type { CSSProperties } from 'react'
import { isMacTauriOverlay } from './mac-overlay'

/** Matches the desktop title bar (36 px, `--titlebar-h`); browser dialogs have no native chrome. */
export function modalTitleBarInset(): number { return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || isMacTauriOverlay()) ? 36 : 0 }

/** Keep a modal's flex layout (where its panel sits) below the window controls. */
export function modalOverlayStyle(): CSSProperties { return { top: modalTitleBarInset() } }

/**
 * A modal backdrop covers the whole window, title-bar band included: the
 * sidebars run to the top edge, so a backdrop that stopped short left an
 * undimmed strip — a visible cut — above every modal.
 */
export function modalScrimStyle(): CSSProperties { return { top: 0 } }

/**
 * Center a dialog in the usable area, with proportional, bounded margins.
 * `maxDvh` caps the panel height (85 for the auto-height sizes, 92 for the
 * `fullscreen` size); `margin` is the total vertical breathing room in px.
 */
export function modalDialogStyle(maxDvh = 85, margin = 32): CSSProperties {
  const top = modalTitleBarInset()
  return {
    top: `calc(50% + ${top / 2}px)`,
    maxHeight: `min(${maxDvh}dvh, calc(100dvh - ${top}px - ${margin}px))`,
  }
}
