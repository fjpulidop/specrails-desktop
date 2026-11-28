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
    // Tapflow 0.33 (measured): a scrolling box holds the padded device column; the device row holds toolbar + device.
    document.body.innerHTML = `<main><div id="scroller"><div class="min-h-full" id="w" style="padding: 24px 32px"><div id="row"><div id="device"><div><div class="cursor-default"><canvas></canvas></div></div></div></div></div></div></main>`
    vi.stubGlobal('innerHeight', 768); vi.stubGlobal('innerWidth', 1024)
    Object.defineProperty(document.getElementById('scroller')!, 'clientHeight', { value: 656 })
    Object.defineProperty(document.getElementById('scroller')!, 'clientWidth', { value: 900 })
    const rect = (top: number, bottom: number, width: number) => () => ({ top, bottom, width, height: bottom - top, left: 0, right: width, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    document.getElementById('w')!.getBoundingClientRect = rect(88, 886, 888)
    document.getElementById('row')!.getBoundingClientRect = rect(112, 862, 824)
    document.getElementById('device')!.getBoundingClientRect = rect(112, 862, 714)
    document.querySelector('canvas')!.getBoundingClientRect = rect(127, 847, 331)
    new Function(SCRIPT)()
    await vi.advanceTimersByTimeAsync(10)
    // Height: 768 / (774 content + 24 padding + 112 chrome) → 0.84, asked through the title; never CSS zoom.
    expect(document.title).toBe('specrails-fit:0.84')
    expect(sessionStorage.getItem('specrails.deviceWindow.zoom')).toBe('0.84')
    expect((document.getElementById('w') as HTMLElement).style.zoom).toBe('')
    await vi.advanceTimersByTimeAsync(500)
    expect(document.title).toBe('Tapflow')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }, 20_000)
})
