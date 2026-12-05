import { afterEach, describe, expect, it } from 'vitest'
import { modalDialogStyle, modalOverlayStyle, modalScrimStyle, modalTitleBarInset } from '../modal-safe-area'

const original = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__')
afterEach(() => {
  if (original) Object.defineProperty(window, '__TAURI_INTERNALS__', original)
  else Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
})

describe('modal safe area', () => {
  it('reserves desktop chrome for overlays and centers dialogs below it', () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
    expect(modalTitleBarInset()).toBe(36)
    expect(modalOverlayStyle()).toEqual({ top: 36 })
    expect(modalDialogStyle().top).toBe('calc(50% + 18px)')
    expect(modalDialogStyle().maxHeight).toContain('100dvh - 36px - 32px')
    // The backdrop itself covers the whole window, title-bar band included.
    expect(modalScrimStyle()).toEqual({ top: 0 })
  })

  it('does not reserve native chrome in the browser', () => {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
    expect(modalOverlayStyle()).toEqual({ top: 0 })
    expect(modalDialogStyle().top).toBe('calc(50% + 0px)')
  })
})
