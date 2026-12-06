import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SidebarPinProvider, useSidebarPin } from '../SidebarPinContext'

function Harness() {
  const { leftMode, rightMode, cycleLeftMode, cycleRightMode, setLeftMode } = useSidebarPin()
  return (
    <div>
      <span data-testid="left">{leftMode}</span>
      <span data-testid="right">{rightMode}</span>
      <button onClick={cycleLeftMode}>cycle-left</button>
      <button onClick={cycleRightMode}>cycle-right</button>
      <button onClick={() => setLeftMode('pinned-collapsed')}>force-hidden</button>
    </div>
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('SidebarPinContext', () => {
  it('defaults a new user to a shown left sidebar and a hidden right one', () => {
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    expect(screen.getByTestId('left').textContent).toBe('pinned-open')
    expect(screen.getByTestId('right').textContent).toBe('pinned-collapsed')
  })

  it('only shows and hides: the toggle alternates between the two states', () => {
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    const btn = screen.getByText('cycle-left')
    fireEvent.click(btn)
    expect(screen.getByTestId('left').textContent).toBe('pinned-collapsed')
    fireEvent.click(btn)
    expect(screen.getByTestId('left').textContent).toBe('pinned-open')
  })

  it('toggles right independently of left', () => {
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    fireEvent.click(screen.getByText('cycle-right'))
    expect(screen.getByTestId('right').textContent).toBe('pinned-open')
    expect(screen.getByTestId('left').textContent).toBe('pinned-open')
  })

  it('persists each side to localStorage', () => {
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    fireEvent.click(screen.getByText('cycle-left'))
    fireEvent.click(screen.getByText('cycle-right'))
    expect(window.localStorage.getItem('specrails-desktop:sidebar-mode:left')).toBe('pinned-collapsed')
    expect(window.localStorage.getItem('specrails-desktop:sidebar-mode:right')).toBe('pinned-open')
  })

  it('reads the floating mode of earlier versions as hidden', () => {
    window.localStorage.setItem('specrails-desktop:sidebar-mode:left', 'unpinned')
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    expect(screen.getByTestId('left').textContent).toBe('pinned-collapsed')
  })

  it('falls back to the side default on an invalid persisted value', () => {
    window.localStorage.setItem('specrails-desktop:sidebar-mode:left', 'bogus')
    window.localStorage.setItem('specrails-desktop:sidebar-mode:right', 'bogus')
    render(<SidebarPinProvider><Harness /></SidebarPinProvider>)
    expect(screen.getByTestId('left').textContent).toBe('pinned-open')
    expect(screen.getByTestId('right').textContent).toBe('pinned-collapsed')
  })
})
