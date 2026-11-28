// Injected by Specrails into a device window (src-tauri/src/device_windows.rs), on Tapflow's own pages only.
// Local adjustments to Tapflow 0.33's viewer (pinned version: review this file when Tapflow is upgraded),
// until Tapflow offers them itself (proposed upstream):
// - "Start again" after Specrails installed and launched the app: confirmed for the person, and the app is
//   launched once Tapflow has reinstalled it (Tapflow installs and then waits for the Launch button).
// - The Comments / Recordings column starts collapsed, with a button to show it again (remembered).
// - The device fits the window (Tapflow draws it at a fixed size, cut off in a short window).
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

  /** The device column (toolbar, device, its controls) scaled so the whole device shows. */
  const fit = () => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.parentElement && c.parentElement.classList.contains('cursor-default'))
    const wrapper = canvas && canvas.closest('.min-h-full')
    const main = wrapper && wrapper.closest('main')
    if (!wrapper || !main) return
    wrapper.style.zoom = '1'
    const natural = wrapper.getBoundingClientRect()
    const room = { width: main.clientWidth, height: main.clientHeight }
    const scale = Math.min(1, (room.height - 8) / natural.height, (room.width - 8) / natural.width)
    wrapper.style.zoom = String(Math.max(0.4, Math.round(scale * 1000) / 1000))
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
    if (markPanel()) fit()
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
