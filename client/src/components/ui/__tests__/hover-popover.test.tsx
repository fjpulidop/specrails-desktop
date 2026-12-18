import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HoverPopover } from '../hover-popover'

afterEach(() => { cleanup(); vi.useRealTimers() })

const mount = () => render(<HoverPopover label="Panel" trigger={<button type="button">Open</button>}><p>Inside</p></HoverPopover>)

describe('HoverPopover', () => {
  it('is never taller than the room above its trigger, so its top edge stays inside the window; its content scrolls as one unless it asks to lay itself out', () => {
    const { unmount } = mount()
    const trigger = screen.getByRole('button', { name: 'Open' })
    // The trigger sits 620px down a window 800px tall: the panel opens upwards from there.
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ left: 300, top: 620, right: 380, bottom: 652, width: 80, height: 32, x: 300, y: 620, toJSON: () => ({}) })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    fireEvent.focus(trigger)
    const panel = screen.getByText('Inside').closest('[data-hover-popover]') as HTMLElement
    expect(panel.style.bottom).toBe('186px')
    // Bounded by where the trigger is (the test DOM rewrites the expression; a browser lays it out as written).
    expect(panel.style.maxHeight).toMatch(/^max\(160px, .*100dvh.*186px/)
    const body = panel.querySelector('[data-hover-popover-body]')!
    expect(body.className).toContain('overflow-y-auto')
    unmount()
    render(<HoverPopover label="Panel" fill trigger={<button type="button">Open</button>}><p>Inside</p></HoverPopover>)
    fireEvent.focus(screen.getByRole('button', { name: 'Open' }))
    const filled = screen.getByText('Inside').closest('[data-hover-popover]')!.querySelector('[data-hover-popover-body]')!
    // The content owns its scrolling regions: the body only bounds them.
    expect(filled.className).toContain('overflow-hidden')
    expect(filled.className).not.toContain('overflow-y-auto')
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] opens on mouse hover and closes shortly after the pointer leaves', async () => {
    vi.useFakeTimers()
    mount()
    const trigger = screen.getByRole('button', { name: 'Open' })
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    expect(screen.getByText('Inside')).toBeTruthy()
    fireEvent.pointerLeave(trigger)
    await act(async () => { vi.advanceTimersByTime(250) })
    expect(screen.queryByText('Inside')).toBeNull()
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] stays open while the pointer moves onto the panel', async () => {
    vi.useFakeTimers()
    mount()
    const trigger = screen.getByRole('button', { name: 'Open' })
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    fireEvent.pointerLeave(trigger)
    fireEvent.pointerEnter(screen.getByText('Inside').closest('[data-hover-popover]')!)
    await act(async () => { vi.advanceTimersByTime(500) })
    expect(screen.getByText('Inside')).toBeTruthy()
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] opens on focus, permits keyboard panel access and closes when focus leaves both surfaces', async () => {
    const user = userEvent.setup()
    render(<><HoverPopover label="Panel" trigger={<button>Open</button>}><button>Scan disk</button></HoverPopover><button>Outside</button></>)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('dialog', { name: 'Panel' })).toBeTruthy()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Scan disk' }))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)) })
    expect(screen.getByRole('dialog')).toBeTruthy()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Outside' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] lets Shift+Tab leave the panel through the trigger', async () => {
    const user = userEvent.setup()
    const tierShortcut = vi.fn()
    render(<div onKeyDown={event => { if (event.shiftKey && event.key === 'Tab') { event.preventDefault(); tierShortcut() } }}><button>Before</button><HoverPopover label="Panel" trigger={<button>Open</button>}><button>Scan disk</button></HoverPopover></div>)
    await user.tab()
    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Scan disk' }))
    tierShortcut.mockClear()
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }))
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before' }))
    expect(tierShortcut).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] dismisses on Escape and outside pointer interaction', async () => {
    const user = userEvent.setup()
    render(<><HoverPopover label="Panel" trigger={<button>Open</button>}><button>Scan disk</button></HoverPopover><button>Outside</button></>)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('[spec:mission-resources/mission-chat-exposes-read-only-resource-inspection] opens on click for touch and keyboard users', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText('Inside')).toBeTruthy()
  })
})
