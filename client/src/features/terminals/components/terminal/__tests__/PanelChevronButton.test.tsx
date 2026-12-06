/** @vitest-environment jsdom */
import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { PanelChevronButton } from '../PanelChevronButton'

describe('PanelChevronButton', () => {
  it('renders with collapse label when open', () => {
    const { getByLabelText } = render(<PanelChevronButton isOpen onClick={() => {}} />)
    expect(getByLabelText('Collapse terminal panel')).toBeDefined()
  })

  it('renders with expand label when closed', () => {
    const { getByLabelText } = render(<PanelChevronButton isOpen={false} onClick={() => {}} />)
    expect(getByLabelText('Expand terminal panel')).toBeDefined()
  })

  it('calls onClick when clicked', () => {
    const onClick = vi.fn()
    const { getByRole } = render(<PanelChevronButton isOpen onClick={onClick} />)
    fireEvent.click(getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('aria-expanded reflects isOpen', () => {
    const { getByRole, rerender } = render(<PanelChevronButton isOpen onClick={() => {}} />)
    expect(getByRole('button').getAttribute('aria-expanded')).toBe('true')
    rerender(<PanelChevronButton isOpen={false} onClick={() => {}} />)
    expect(getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })
})

describe('PanelChevronButton icons', () => {
  // spec: project-terminal-panel/distinct-open-and-closed-toggle-icons
  it('renders the closed-panel icon with the expand label and tooltip when closed', () => {
    const { getByRole } = render(<PanelChevronButton isOpen={false} />)
    const button = getByRole('button')
    expect(button.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-closed')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('title')).toBe('Expand terminal panel')
  })

  // spec: project-terminal-panel/distinct-open-and-closed-toggle-icons
  it('renders the open-panel icon with the collapse label and tooltip when open', () => {
    const { getByRole } = render(<PanelChevronButton isOpen />)
    const button = getByRole('button')
    expect(button.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-open')
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('title')).toBe('Collapse terminal panel')
  })

  // spec: project-terminal-panel/distinct-open-and-closed-toggle-icons
  it('renders different SVG content for the open and closed states', () => {
    const closed = render(<PanelChevronButton isOpen={false} />).container.querySelector('svg')!.innerHTML
    const open = render(<PanelChevronButton isOpen />).container.querySelector('svg')!.innerHTML
    expect(open).not.toBe(closed)
  })
})
