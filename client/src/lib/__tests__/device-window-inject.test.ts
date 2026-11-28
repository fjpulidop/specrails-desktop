// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://127.0.0.1:4310/app-center/build?id=25"}
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// The script Specrails injects into a device window (src-tauri/src/device_window_inject.js), run against a
// page shaped like Tapflow 0.33's viewer.
const SCRIPT = fs.readFileSync(path.resolve(__dirname, '../../../../src-tauri/src/device_window_inject.js'), 'utf8')

describe('device window adjustments (Tapflow viewer)', () => {
  it('[spec:mobile-device-testing/device-window] confirms Start again, launches the app once installed, and collapses the side panel', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
    document.body.innerHTML = `
      <main><div class="min-h-full"><div class="cursor-default"><canvas></canvas></div></div>
        <div class="w-80"><div role="tablist">Comments Recordings</div></div></main>
      <div role="alertdialog">Start iPhone 17 Pro again? Your previous session on it has ended. <button>Pick another device</button><button id="again">Start again</button></div>
      <button aria-label="Launch app" id="launch"></button>`
    const again = vi.fn(); document.getElementById('again')!.addEventListener('click', again)
    const launch = vi.fn(); document.getElementById('launch')!.addEventListener('click', launch)
    new Function(SCRIPT)()
    await vi.advanceTimersByTimeAsync(50)
    expect(again).toHaveBeenCalledTimes(1)
    // Tapflow reinstalls: no launch while it says Installing.
    document.getElementById('again')!.parentElement!.remove()
    const installing = document.createElement('p'); installing.textContent = 'Installing app…'; document.body.appendChild(installing)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(launch).not.toHaveBeenCalled()
    installing.remove()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(launch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(launch).toHaveBeenCalledTimes(1)
    // The Comments column is collapsed by default, with a button to bring it back (remembered).
    expect(document.documentElement.getAttribute('data-specrails-panel')).toBe('collapsed')
    expect(document.querySelector('.w-80')!.hasAttribute('data-specrails-panel-column')).toBe(true)
    document.getElementById('specrails-panel-toggle')!.click()
    expect(document.documentElement.getAttribute('data-specrails-panel')).toBe('open')
    expect(localStorage.getItem('specrails.deviceWindow.panel')).toBe('open')
    vi.useRealTimers()
  }, 20_000)

  it('[spec:mobile-device-testing/device-window] fits the device by asking the host for page zoom, never by scaling the page itself', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
    sessionStorage.clear()
    delete (window as unknown as { __specrailsDeviceWindow?: boolean }).__specrailsDeviceWindow
    document.title = 'Tapflow'
    document.body.innerHTML = `<main id="m"><div class="min-h-full" id="w"><div id="bar"></div><div class="cursor-default"><canvas></canvas></div></div></main>`
    // A short window: 800 px tall, a 100 px header above the main area, the device column 1100 px tall.
    vi.stubGlobal('innerHeight', 800); vi.stubGlobal('innerWidth', 1200)
    Object.defineProperty(document.getElementById('m')!, 'clientHeight', { value: 700 })
    Object.defineProperty(document.getElementById('m')!, 'clientWidth', { value: 1200 })
    const rect = (top: number, bottom: number, width: number) => () => ({ top, bottom, width, height: bottom - top, left: 0, right: width, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    document.getElementById('w')!.getBoundingClientRect = rect(100, 800, 1200)
    document.getElementById('bar')!.getBoundingClientRect = rect(100, 150, 400)
    document.querySelector('.cursor-default')!.getBoundingClientRect = rect(150, 1200, 400)
    new Function(SCRIPT)()
    await vi.advanceTimersByTimeAsync(10)
    // 800 / (1100 + 100 header + 16) → 0.65, asked through the title; the page itself is never scaled.
    expect(document.title).toBe('specrails-fit:0.65')
    expect(sessionStorage.getItem('specrails.deviceWindow.zoom')).toBe('0.65')
    expect((document.getElementById('w') as HTMLElement).style.zoom).toBe('')
    await vi.advanceTimersByTimeAsync(500)
    expect(document.title).toBe('Tapflow')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }, 20_000)
})
