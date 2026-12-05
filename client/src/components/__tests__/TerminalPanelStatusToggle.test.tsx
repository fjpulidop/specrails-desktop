/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { PanelVisibility } from '../../features/terminals/context/TerminalsContext'

const setVisibility = vi.fn()
const kill = vi.fn()
let visibility: PanelVisibility = 'hidden'

vi.mock('../../features/terminals/context/TerminalsContext', () => ({
  useTerminals: () => ({ setVisibility, kill }),
  useProjectTerminals: () => ({ visibility }),
}))

import { TerminalPanelStatusToggle } from '../TerminalPanelStatusToggle'

const PROJECT_ID = 'proj-1'

function renderToggle() {
  return render(<TerminalPanelStatusToggle enabled projectId={PROJECT_ID} />)
}

describe('TerminalPanelStatusToggle', () => {
  beforeEach(() => {
    setVisibility.mockReset()
    kill.mockReset()
    visibility = 'hidden'
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('renders the closed toggle with the expand label when the panel is hidden', () => {
    renderToggle()
    const button = screen.getByRole('button', { name: 'Expand terminal panel' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-closed')
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it.each<PanelVisibility>(['restored', 'maximized'])(
    'renders the open toggle with the collapse label when the panel is %s',
    (state) => {
      visibility = state
      renderToggle()
      const button = screen.getByRole('button', { name: 'Collapse terminal panel' })
      expect(button.getAttribute('aria-expanded')).toBe('true')
      expect(button.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-open')
    },
  )

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('opens a hidden panel to restored on click', () => {
    renderToggle()
    fireEvent.click(screen.getByRole('button'))
    expect(setVisibility).toHaveBeenCalledWith(PROJECT_ID, 'restored')
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  // spec: project-terminal-panel/per-project-bottom-panel-visibility-states
  it.each<PanelVisibility>(['restored', 'maximized'])(
    'hides a %s panel on click without killing any PTY',
    (state) => {
      visibility = state
      renderToggle()
      fireEvent.click(screen.getByRole('button'))
      expect(setVisibility).toHaveBeenCalledWith(PROJECT_ID, 'hidden')
      expect(kill).not.toHaveBeenCalled()
    },
  )

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('keeps the same button element when the panel opens', () => {
    const { rerender } = renderToggle()
    const before = screen.getByRole('button')
    visibility = 'restored'
    rerender(<TerminalPanelStatusToggle enabled projectId={PROJECT_ID} />)
    expect(screen.getByRole('button')).toBe(before)
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('follows a shortcut-driven visibility change in icon and aria', () => {
    const { rerender } = renderToggle()
    visibility = 'restored'
    rerender(<TerminalPanelStatusToggle enabled projectId={PROJECT_ID} />)
    const opened = screen.getByRole('button', { name: 'Collapse terminal panel' })
    expect(opened.getAttribute('aria-expanded')).toBe('true')
    expect(opened.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-open')
    visibility = 'hidden'
    rerender(<TerminalPanelStatusToggle enabled projectId={PROJECT_ID} />)
    const closed = screen.getByRole('button', { name: 'Expand terminal panel' })
    expect(closed.getAttribute('aria-expanded')).toBe('false')
    expect(closed.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-closed')
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('renders nothing without an active project', () => {
    const { container } = render(<TerminalPanelStatusToggle enabled projectId={null} />)
    expect(container.innerHTML).toBe('')
  })

  // spec: project-terminal-panel/single-status-bar-panel-toggle
  it('renders nothing when the terminal panel feature is off', () => {
    const { container } = render(<TerminalPanelStatusToggle enabled={false} projectId={PROJECT_ID} />)
    expect(container.innerHTML).toBe('')
  })
})
