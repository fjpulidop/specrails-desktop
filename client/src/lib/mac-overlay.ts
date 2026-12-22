/**
 * macOS desktop windows use an overlay title bar (`titleBarStyle: Overlay`): the
 * native traffic-light controls (close/minimise/zoom) float over the page's top
 * left. A surface that covers the window from its top edge (a full-window
 * overlay, a shell with its own top bar) reserves that corner so its first
 * control is not drawn under them. The web build has no native controls; a page
 * that draws the window itself (the demo) says so with `<html data-window="mac">`.
 */
export function isMacTauriOverlay(): boolean {
  if (typeof window === 'undefined') return false
  if (document.documentElement.dataset.window === 'mac') return true
  if (!('__TAURI_INTERNALS__' in window)) return false
  return /mac/i.test(navigator.platform)
}

/** Left padding of a top bar that starts under the traffic lights. */
export const MAC_TRAFFIC_LIGHT_PAD = 'pl-[88px]'
