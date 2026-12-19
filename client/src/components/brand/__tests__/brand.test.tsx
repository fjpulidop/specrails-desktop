import { describe, it, expect } from 'vitest'
import { render, screen } from '../../../test-utils'
import { RailMark } from '../RailMark'
import { RailTrack } from '../RailTrack'

describe('RailMark', () => {
  it('is decorative by default and exposes state', () => {
    render(<RailMark state="travel" />)
    const m = screen.getByTestId('rail-mark')
    expect(m).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('rail-mark-arrow').getAttribute('class')).toContain('animate-mark-travel')
  })
  it('cuts the arrow out of the pill and rests it when idle', () => {
    render(<RailMark />)
    const pill = screen.getByTestId('rail-mark-pill')
    const mask = pill.getAttribute('mask')
    expect(mask).toMatch(/^url\(#railmark-cut-/)
    expect(document.getElementById(mask!.slice(5, -1))).toContainElement(screen.getByTestId('rail-mark-arrow'))
    expect(screen.getByTestId('rail-mark-arrow').getAttribute('class') ?? '').toBe('')
  })
  it('switches to the heavier geometry at small sizes', () => {
    render(<RailMark size={20} />)
    expect(screen.getByTestId('rail-mark')).toHaveAttribute('data-geometry', 'small')
  })
  it('gets an accessible name when not decorative', () => {
    render(<RailMark decorative={false} />)
    expect(screen.getByRole('img', { name: 'Specrails' })).toBeInTheDocument()
  })
})

describe('RailTrack', () => {
  it('reports determinate progress', () => {
    render(<RailTrack progress={0.4} aria-label="p" />)
    expect(screen.getByRole('progressbar', { name: 'p' })).toHaveAttribute('aria-valuenow', '40')
  })
  it('travels when running without progress and lists stations', () => {
    render(<RailTrack running stations={[{ id: 'a', label: 'Spec', state: 'done' }, { id: 'b', label: 'PR', state: 'active' }]} />)
    expect(screen.getByTestId('rail-track-pill').getAttribute('class')).toContain('animate-rail-travel')
    expect(screen.getByText('PR: active')).toBeInTheDocument()
  })
})

