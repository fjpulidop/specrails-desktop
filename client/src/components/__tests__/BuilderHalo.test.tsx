import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '../../test-utils'
import { Halo } from '../Halo'

// The app's useReducedMotion (override + OS) is mocked per-test: jsdom has no matchMedia-driven updates.
const reducedMotionMock = vi.hoisted(() => ({ value: false }))
vi.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => reducedMotionMock.value }))

afterEach(() => {
  reducedMotionMock.value = false
})

describe('Halo', () => {
  it('renders nothing while inactive', () => {
    render(<Halo active={false} />)
    expect(screen.queryByTestId('builder-halo')).not.toBeInTheDocument()
  })

  it('renders the orbiting ring while active', () => {
    const { container } = render(<Halo active />)
    expect(screen.getByTestId('builder-halo')).toBeInTheDocument()
    // The spin class is present on the ring layer (CSS keyframes, no JS loop).
    expect(container.querySelector('[class*="builder-halo-spin"]')).not.toBeNull()
  })

  it('reduced motion renders a static glow (no spin animation)', () => {
    reducedMotionMock.value = true
    const { container } = render(<Halo active />)
    const halo = screen.getByTestId('builder-halo')
    expect(halo).toHaveAttribute('data-reduced-motion', 'true')
    expect(container.querySelector('[class*="builder-halo-spin"]')).toBeNull()
  })
})
