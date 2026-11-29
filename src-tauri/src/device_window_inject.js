// Injected by Specrails into a device window (src-tauri/src/device_windows.rs), on Tapflow's own pages only.
// Local adjustments to Tapflow 0.33's viewer (pinned version: review this file when Tapflow is upgraded),
// until Tapflow offers them itself (proposed upstream):
// - "Start again" after Specrails installed and launched the app: confirmed for the person, and the app is
//   launched once Tapflow has reinstalled it (Tapflow installs and then waits for the Launch button).
// - The Comments / Recordings column starts collapsed, with a button to show it again (remembered).
// - The device fits the window by page zoom, asked of the host through the title (Tapflow draws it at a fixed
//   size, cut off in a short window).
// Reviewed against this Tapflow version (a test compares it with TAPFLOW_VERSION: an upgrade must re-check
// the selectors and texts below, then bump this).
const REVIEWED_FOR_TAPFLOW = '0.33.0'
;(() => {
  if (location.hostname !== '127.0.0.1' || window.__specrailsDeviceWindow) return
  window.__specrailsReviewedForTapflow = REVIEWED_FOR_TAPFLOW
  window.__specrailsDeviceWindow = true
  const PANEL_KEY = 'specrails.deviceWindow.panel'
  const state = { startedAgain: false, launched: false, sawInstalling: false, sessionSince: 0 }

  const style = () => {
    if (document.getElementById('specrails-device-window')) return
    const css = document.createElement('style')
    css.id = 'specrails-device-window'
    css.textContent = [
      'html[data-specrails-panel="collapsed"] [data-specrails-panel-column] { display: none !important; }',
      '#specrails-panel-toggle { position: fixed; bottom: 14px; right: 14px; z-index: 50; height: 28px; padding: 0 10px;',
      '  border-radius: 8px; border: 1px solid rgba(255,255,255,0.14); background: rgba(24,24,27,0.9); color: #e4e4e7;',
      '  font: 500 12px/26px -apple-system, system-ui, sans-serif; cursor: pointer; }',
      '#specrails-panel-toggle:hover { background: rgba(39,39,42,0.95); }',
    ].join('\n')
    document.head.appendChild(css)
  }

  const collapsed = () => { try { return localStorage.getItem(PANEL_KEY) !== 'open' } catch { return true } }
  const applyPanel = () => {
    document.documentElement.setAttribute('data-specrails-panel', collapsed() ? 'collapsed' : 'open')
    const toggle = document.getElementById('specrails-panel-toggle')
    if (toggle) toggle.textContent = collapsed() ? 'Comments ◂' : 'Hide comments ▸'
  }

  const markPanel = () => {
    const tabs = [...document.querySelectorAll('[role="tablist"]')].find((list) => /Comments/.test(list.textContent || ''))
    const column = tabs && tabs.closest('.w-80')
    if (!column) return false
    if (!column.hasAttribute('data-specrails-panel-column')) column.setAttribute('data-specrails-panel-column', '')
    if (!document.getElementById('specrails-panel-toggle')) {
      const toggle = document.createElement('button')
      toggle.id = 'specrails-panel-toggle'
      toggle.type = 'button'
      toggle.addEventListener('click', () => {
        try { localStorage.setItem(PANEL_KEY, collapsed() ? 'open' : 'collapsed') } catch { /* private mode */ }
        applyPanel()
        fit()
      })
      document.body.appendChild(toggle)
    }
    applyPanel()
    return true
  }

  /**
   * The whole device fits the window by PAGE zoom (the host's, like the browser's own zoom), never CSS zoom or
   * transforms: Tapflow places its pointer marker at the pointer's offset inside the scaled device, so a scaled
   * element drew it off the pointer (lower = farther). This asks the host through the document title
   * (`specrails-fit:<zoom>`; the window has no host bridge), remembers what it asked for, and restores the title.
   */
  const ZOOM_KEY = 'specrails.deviceWindow.zoom'
  const FIT_TITLE = 'specrails-fit:'
  const currentZoom = () => { try { const z = Number(sessionStorage.getItem(ZOOM_KEY)); return z > 0 ? z : 1 } catch { return 1 } }
  let titleTimer = 0
  let titleBefore = null
  const requestZoom = (zoom) => {
    try { sessionStorage.setItem(ZOOM_KEY, String(zoom)) } catch { /* private mode */ }
    if (titleBefore === null) titleBefore = document.title
    document.title = FIT_TITLE + zoom
    clearTimeout(titleTimer)
    titleTimer = setTimeout(() => {
      if (document.title.startsWith(FIT_TITLE)) document.title = titleBefore || ''
      titleBefore = null
    }, 400)
  }
  const fit = () => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.parentElement && c.parentElement.classList.contains('cursor-default'))
    const wrapper = canvas && canvas.closest('.min-h-full')
    // Tapflow 0.33: the device column (.min-h-full, padded) sits in its own scrolling box, beside the panel.
    const scroller = wrapper && wrapper.parentElement
    if (!wrapper || !scroller || !scroller.clientHeight) return
    if (wrapper.style.zoom) wrapper.style.zoom = ''
    const style = getComputedStyle(wrapper)
    const top = wrapper.getBoundingClientRect().top
    let bottom = 0
    for (const child of wrapper.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom - top)
    if (!bottom) return
    // Height: the column's content and padding in the scroller; width: the device with its toolbar (Tapflow's
    // Focus / Steps panel beside it may scroll).
    const height = bottom + (parseFloat(style.paddingBottom) || 0)
    const device = canvas.parentElement.parentElement && canvas.parentElement.parentElement.parentElement
    const width = (device ? device.getBoundingClientRect().width : canvas.getBoundingClientRect().width) + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
    const zoom = currentZoom()
    // CSS px at the current zoom; the window in points is window.inner* × zoom, and everything scales with it.
    const chromeH = window.innerHeight - scroller.clientHeight
    const chromeW = window.innerWidth - scroller.clientWidth
    const fitH = (window.innerHeight * zoom) / (height + chromeH)
    const fitW = (window.innerWidth * zoom) / (width + chromeW)
    const next = Math.max(0.4, Math.min(1, Math.floor(Math.min(fitH, fitW) * 100) / 100))
    if (Math.abs(next - zoom) >= 0.02) requestZoom(next)
  }

  const pressButton = (predicate) => {
    const button = [...document.querySelectorAll('button')].find(predicate)
    if (button && !button.disabled) { button.click(); return true }
    return false
  }

  const handOver = () => {
    // Tapflow asks before starting a device whose last session ended (Specrails' own launch): confirm it.
    const dialog = document.querySelector('[role="alertdialog"]')
    if (!state.startedAgain && dialog && /previous session on it has ended/i.test(dialog.textContent || '')) {
      if (pressButton((b) => dialog.contains(b) && /^\s*Start again\s*$/.test(b.textContent || ''))) {
        state.startedAgain = true
        state.sessionSince = Date.now()
      }
    }
    // Once the app is reinstalled, launch it (Tapflow waits for its Launch button).
    if (state.startedAgain && !state.launched) {
      const installing = /Installing/i.test(document.body.textContent || '')
      if (installing) state.sawInstalling = true
      const settled = state.sawInstalling ? !installing : Date.now() - state.sessionSince > 15000
      if (settled && pressButton((b) => b.getAttribute('aria-label') === 'Launch app')) state.launched = true
    }
  }

  let queued = false
  const tick = () => {
    queued = false
    style()
    markPanel()
    fit()
    handOver()
  }
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(tick) } }
  const start = () => {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', schedule)
    setInterval(schedule, 1000)
    schedule()
  }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start)
})()
