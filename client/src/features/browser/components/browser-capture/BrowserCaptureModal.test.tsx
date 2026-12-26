import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureResult } from '../../lib/browser-capture'

const session = vi.hoisted(() => ({
  canvasRef: { current: null as HTMLCanvasElement | null },
  viewport: { width: 1000, height: 800 }, status: 'ready', errorMsg: null as string | null, retry: vi.fn(),
  url: 'https://example.test', title: 'Example', popup: null as { count: number; active: boolean; url: string | null } | null,
  popupError: null as string | null,
  hoverRect: { x: 10, y: 10, width: 100, height: 100 }, hoverSelector: 'button', hoverPath: null,
  setViewport: vi.fn(), capture: vi.fn(), captureBreakpoints: vi.fn(), clearHover: vi.fn(),
  forwardInput: vi.fn(), navigate: vi.fn(), clipboard: vi.fn(), setPopupView: vi.fn(),
  probe: vi.fn(), navigateElement: vi.fn(),
}))
vi.mock('./useBrowserCaptureSession', () => ({ useBrowserCaptureSession: () => session }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { BrowserCaptureModal } from './BrowserCaptureModal'

const result = {
  screenshotDataUrl: 'data:image/png;base64,c25hcHNob3Q=', screenshot: { id: 'screenshot' }, domAttachment: { id: 'dom' },
} as CaptureResult

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('PointerEvent', MouseEvent)
  session.capture.mockResolvedValue(result)
  session.captureBreakpoints.mockResolvedValue(result)
  session.popup = null
  session.popupError = null
  session.status = 'ready'
  session.errorMsg = null
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 1000, height: 800 } as DOMRect)
})

afterEach(() => { vi.unstubAllGlobals() })

function props() {
  return { open: true, projectId: 'project-a', pendingSpecId: 'pending-a', onClose: vi.fn(), onCaptured: vi.fn() }
}

function selectRegion() {
  fireEvent.click(screen.getByTestId('browser-select-toggle'))
  const layer = session.canvasRef.current!.nextElementSibling!
  fireEvent.pointerDown(layer, { clientX: 20, clientY: 20, pointerId: 1 })
  fireEvent.pointerUp(layer, { clientX: 20, clientY: 20, pointerId: 1 })
}

describe('BrowserCaptureModal capture destination', () => {
  it('shows the popup address, keeps navigation on the visible page and restores the opener after close', () => {
    const callbacks = props()
    session.popup = { count: 1, active: true, url: 'https://login.test/authorize' }
    const { rerender } = render(<BrowserCaptureModal {...callbacks} />)
    const address = screen.getByRole('textbox', { name: 'Address bar' })
    expect(address).toHaveValue('https://login.test/authorize')
    expect(screen.getByTestId('browser-select-toggle')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(session.navigate).toHaveBeenCalledWith('reload')
    fireEvent.change(address, { target: { value: 'https://login.test/retry' } })
    fireEvent.click(screen.getByRole('button', { name: 'Go' }))
    expect(session.navigate).toHaveBeenCalledWith('goto', 'https://login.test/retry')
    session.popup = null
    rerender(<BrowserCaptureModal {...callbacks} />)
    expect(address).toHaveValue('https://example.test')
    expect(screen.getByTestId('browser-select-toggle')).toBeEnabled()
  })

  it('resets address drafts on view switches even when the two pages have the same URL', () => {
    const callbacks = props()
    session.popup = { count: 1, active: true, url: 'https://example.test' }
    const { rerender } = render(<BrowserCaptureModal {...callbacks} />)
    const address = screen.getByRole('textbox', { name: 'Address bar' })
    fireEvent.change(address, { target: { value: 'https://unsent.test' } })
    session.popup = { ...session.popup, active: false }
    rerender(<BrowserCaptureModal {...callbacks} />)
    expect(address).toHaveValue('https://example.test')
  })

  it('shows a recoverable switch error without enabling capture or hiding the login', () => {
    session.popup = { count: 1, active: true, url: 'https://login.test' }
    session.popupError = 'Connection error'
    render(<BrowserCaptureModal {...props()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Connection error')
    expect(session.canvasRef.current).toBeInTheDocument()
    expect(screen.getByTestId('browser-select-toggle')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Back to page' }))
    expect(session.setPopupView).toHaveBeenCalledWith('root')
  })

  it('says what to do when its browser cannot be used, and opens it again from there', async () => {
    session.status = 'error'
    session.errorMsg = 'The browser did not start.'
    render(<BrowserCaptureModal {...props()} />)
    expect(screen.getByText('Try again. If it keeps happening, close Specrails and open it again.')).toBeInTheDocument()
    // With the keyboard: its keys are the button's while there is no page to send them to.
    const retry = screen.getByRole('button', { name: 'Retry' })
    retry.focus()
    await userEvent.keyboard('{Enter}')
    expect(session.retry).toHaveBeenCalledTimes(1)
    expect(session.forwardInput).not.toHaveBeenCalled()
    // The button goes away with the error: the focus waits where the page will be.
    expect(retry.closest('[tabindex="0"]')).toHaveFocus()
  })

  it('keeps the annotation editor when the destination rejects and only closes after a successful retry', async () => {
    const callbacks = props()
    callbacks.onCaptured.mockRejectedValueOnce(new Error('upload offline')).mockResolvedValueOnce(undefined)
    render(<BrowserCaptureModal {...callbacks} />)
    selectRegion()
    fireEvent.click(await screen.findByTestId('annotation-confirm'))
    await screen.findByRole('alert')
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('img')).toHaveAttribute('src', result.screenshotDataUrl)
    expect(callbacks.onCaptured).toHaveBeenCalledExactlyOnceWith(result)
    fireEvent.click(screen.getByTestId('annotation-confirm'))
    await waitFor(() => expect(callbacks.onClose).toHaveBeenCalledTimes(1))
    expect(callbacks.onCaptured).toHaveBeenCalledTimes(2)
    expect(session.capture).toHaveBeenCalledTimes(1)
  })

  it('opens annotation for all-breakpoint captures and waits for explicit confirmation before uploading', async () => {
    const callbacks = props()
    let reject!: (cause: Error) => void
    callbacks.onCaptured.mockReturnValue(new Promise<void>((_, fail) => { reject = fail }))
    render(<BrowserCaptureModal {...callbacks} />)
    fireEvent.click(screen.getByRole('button', { name: 'Capture at all screen sizes' }))
    selectRegion()
    fireEvent.click(await screen.findByTestId('annotation-confirm'))
    await waitFor(() => expect(callbacks.onCaptured).toHaveBeenCalledExactlyOnceWith(result))
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('annotation-confirm')).toBeDisabled()
    await act(async () => { reject(new Error('upload offline')) })
    expect(screen.getByRole('alert')).toHaveTextContent('Capture failed')
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('annotation-confirm')).toBeEnabled()
    expect(session.captureBreakpoints).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('does not deliver a drag capture before annotation confirmation (all sizes: %s)', async (allSizes) => {
    const callbacks = props()
    render(<BrowserCaptureModal {...callbacks} />)
    if (allSizes) fireEvent.click(screen.getByRole('button', { name: 'Capture at all screen sizes' }))
    fireEvent.click(screen.getByTestId('browser-select-toggle'))
    const layer = session.canvasRef.current!.nextElementSibling!
    fireEvent.pointerDown(layer, { clientX: 30, clientY: 40, pointerId: 1 })
    fireEvent.pointerMove(layer, { clientX: 330, clientY: 240, pointerId: 1 })
    fireEvent.pointerUp(layer, { clientX: 330, clientY: 240, pointerId: 1 })
    await screen.findByTestId('annotation-confirm')
    expect(callbacks.onCaptured).not.toHaveBeenCalled()
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect((allSizes ? session.captureBreakpoints : session.capture).mock.calls[0][0]).toEqual({ x: 30, y: 40, width: 300, height: 200 })
    fireEvent.click(screen.getByTestId('annotation-confirm'))
    await waitFor(() => expect(callbacks.onCaptured).toHaveBeenCalledExactlyOnceWith(result))
  })

  it('lets the dirty editor decide Escape and ignores backdrop clicks instead of discarding markup', async () => {
    const callbacks = props()
    render(<BrowserCaptureModal {...callbacks} />)
    selectRegion()
    await screen.findByTestId('annotation-confirm')
    // Step badges do not require canvas flattening to create a dirty annotation.
    fireEvent.click(screen.getByRole('button', { name: /Step number/ }))
    fireEvent.pointerDown(screen.getByRole('img').parentElement!.querySelector('svg')!, { clientX: 50, clientY: 60, pointerId: 1 })
    // Escape reaches both Radix (document) and the editor (window): only the
    // editor decides, the surface stays open.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    // The discard question is an in-app dialog (never a native confirm).
    expect(await screen.findByTestId('annotation-discard-confirm')).toBeInTheDocument()
    fireEvent.pointerDown(document.querySelector('[data-capture-scrim]')!)
    fireEvent.click(document.querySelector('[data-capture-scrim]')!)
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect(callbacks.onCaptured).not.toHaveBeenCalled()
    expect(screen.getByTestId('annotation-confirm')).toBeInTheDocument()
  })

  it('does not close the parent on Escape while an attachment is being saved', async () => {
    const callbacks = props()
    let finish!: () => void
    callbacks.onCaptured.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    render(<BrowserCaptureModal {...callbacks} />)
    selectRegion()
    fireEvent.click(await screen.findByTestId('annotation-confirm'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(callbacks.onClose).not.toHaveBeenCalled()
    await act(async () => { finish() })
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })

  it('captures one selection only once under StrictMode', async () => {
    render(<StrictMode><BrowserCaptureModal {...props()} /></StrictMode>)
    selectRegion()
    await screen.findByTestId('annotation-confirm')
    expect(session.capture).toHaveBeenCalledTimes(1)
  })
})

describe('BrowserCaptureModal dialog standard (capture layer)', () => {
  it('traps focus, forwards Tab and arrows to the page, and returns focus to the opener', async () => {
    const opener = document.createElement('button')
    opener.textContent = 'Open browser'
    document.body.appendChild(opener)
    opener.focus()
    const callbacks = props()
    const { rerender } = render(<BrowserCaptureModal {...callbacks} />)
    const dialog = screen.getByRole('dialog', { name: 'Browser capture' })
    expect(dialog).toHaveClass('z-[80]')
    // The surface is measured once the portal has mounted it.
    await waitFor(() => expect(session.setViewport).toHaveBeenCalledWith(1000, 800, 1))
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    const user = userEvent.setup()
    for (let i = 0; i < 16; i++) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }

    // The viewport forwards Tab/arrows to the remote page; FocusScope must not
    // move focus (no wrap-around to the first toolbar button).
    const viewport = session.canvasRef.current!.parentElement!
    viewport.focus()
    session.forwardInput.mockClear()
    await user.keyboard('{Tab}')
    expect(session.forwardInput).toHaveBeenCalledWith(expect.objectContaining({ type: 'key', action: 'down', key: 'Tab' }))
    expect(document.activeElement).toBe(viewport)
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(document.activeElement).toBe(viewport)
    await user.keyboard('{ArrowDown}')
    expect(session.forwardInput).toHaveBeenCalledWith(expect.objectContaining({ key: 'ArrowDown' }))
    expect(document.activeElement).toBe(viewport)

    // Escape closes (Radix), then focus returns to the opener.
    await user.keyboard('{Escape}')
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
    rerender(<BrowserCaptureModal {...callbacks} open={false} />)
    await waitFor(() => expect(document.activeElement).toBe(opener))
    opener.remove()
  })

  it('leaves select mode on Escape before closing the surface', async () => {
    const callbacks = props()
    render(<BrowserCaptureModal {...callbacks} />)
    fireEvent.click(screen.getByTestId('browser-select-toggle'))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(callbacks.onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on a scrim press but not on a press elsewhere outside the panel', async () => {
    const callbacks = props()
    const toast = document.createElement('div')
    document.body.appendChild(toast)
    render(<BrowserCaptureModal {...callbacks} />)
    // Radix arms its outside-press listener on the next tick.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    fireEvent.pointerDown(toast)
    expect(callbacks.onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(document.querySelector('[data-capture-scrim]')!)
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
    toast.remove()
  })
})
