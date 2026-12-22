/**
 * The app puts the cursor in its composer when it opens. Inside another page that would take the
 * keyboard from whoever is reading it, so nothing asks for focus until the visitor touches the app.
 */
export function waitForVisitorToFocus(): void {
  const focus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = () => undefined
  const restore = (): void => {
    HTMLElement.prototype.focus = focus
    window.removeEventListener('pointerdown', restore, true)
    window.removeEventListener('keydown', restore, true)
  }
  window.addEventListener('pointerdown', restore, true)
  window.addEventListener('keydown', restore, true)
}
