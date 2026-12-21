import { afterEach, describe, expect, it } from 'vitest'
import { isMacTauriOverlay } from '../../lib/mac-overlay'
import { modalTitleBarInset } from '../../lib/modal-safe-area'
import { drawMacWindow } from '../mac-window'

afterEach(() => { delete document.documentElement.dataset.window; document.body.replaceChildren() })

describe('the window of the demo', () => {
  it('is a Mac one for the app: its title bar, its three controls and the room they need', () => {
    expect(isMacTauriOverlay()).toBe(false)
    drawMacWindow()
    expect(isMacTauriOverlay()).toBe(true)
    expect(modalTitleBarInset()).toBe(36)
    expect(document.querySelector('[data-testid="demo-window-controls"]')?.children).toHaveLength(3)
  })
})
