/**
 * A scene shows Desktop as its window looks on a Mac: the app draws its macOS title bar, and the
 * three controls macOS itself would draw over it are painted here. They do nothing.
 */
const CONTROLS = ['#ff5f57', '#febc2e', '#28c840']

export function drawMacWindow(): void {
  document.documentElement.dataset.window = 'mac'
  const controls = document.createElement('div')
  controls.setAttribute('aria-hidden', 'true')
  controls.dataset.testid = 'demo-window-controls'
  Object.assign(controls.style, { position: 'fixed', left: '14px', top: '12px', display: 'flex', gap: '8px', zIndex: '60', pointerEvents: 'none' })
  for (const color of CONTROLS) {
    const control = document.createElement('span')
    Object.assign(control.style, { width: '12px', height: '12px', borderRadius: '50%', background: color })
    controls.append(control)
  }
  document.body.append(controls)
}
