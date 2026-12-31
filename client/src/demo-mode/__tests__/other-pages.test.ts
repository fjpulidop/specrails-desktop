import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openExternalUrl } from '../../lib/tauri-shell'
import { openPluginWindow } from '../../features/plugins/lib/plugin-windows'
import { stayOnThisPage } from '../other-pages'
import { notInTheDemo } from '../world/not-in-the-demo'

describe('a link to another page', () => {
  const say = vi.fn(), open = window.open
  // Its listener stays in the document: one is enough for every test.
  stayOnThisPage(say)
  const inDemo = window.open
  beforeEach(() => { say.mockClear(); window.open = inDemo })
  afterEach(() => { window.open = open; document.body.replaceChildren() })
  const press = (html: string): MouseEvent => {
    document.body.innerHTML = html
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.querySelector('b')!.dispatchEvent(event)
    return event
  }

  it('says that the demo does not open it', async () => {
    expect(press('<a href="https://github.com/example/shop/pull/7" target="_blank"><b>#7</b></a>').defaultPrevented).toBe(true)
    expect(say).toHaveBeenCalledTimes(1)
    expect(await openExternalUrl('https://github.com/example/shop/pull/7')).toBe(false)
    expect(say).toHaveBeenCalledTimes(2)
  })

  it('leaves alone the links of the app, its downloads and what the app follows itself', () => {
    expect(press('<a href="/analytics"><b>Analytics</b></a>').defaultPrevented).toBe(false)
    expect(press('<a href="blob:https://elsewhere/1" download="spend.csv"><b>Export</b></a>').defaultPrevented).toBe(false)
    document.body.addEventListener('click', event => { event.preventDefault() }, { once: true })
    press('<a href="https://example.com"><b>Handled</b></a>')
    expect(say).not.toHaveBeenCalled()
  })

  it('tells the screen that wants a window of the app why there is none', async () => {
    await expect(openPluginWindow()).rejects.toThrow(notInTheDemo())
    expect(say).not.toHaveBeenCalled()
  })
})
