import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '../../test-utils'
import { ErrorBoundary } from '../ErrorBoundary'

// Component that throws an error, used to trigger error boundary
function BrokenComponent({ shouldThrow }: { shouldThrow?: boolean }) {
  if (shouldThrow) {
    throw new Error('Test render error')
  }
  return <div>Normal content</div>
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Suppress console.error from error boundary componentDidCatch
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('renders children when no error occurs', () => {
    render(
      <ErrorBoundary>
        <div>Child content</div>
      </ErrorBoundary>
    )
    expect(screen.getByText('Child content')).toBeInTheDocument()
  })

  it('renders "Something went wrong" when child throws', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
  })

  it('does not render children when error occurs', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.queryByText('Normal content')).not.toBeInTheDocument()
  })

  it('renders error message from thrown error', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.getByText('Test render error')).toBeInTheDocument()
    // The raw message sits behind a collapsed "Technical details" disclosure.
    expect(screen.getByText('Test render error').closest('details')).not.toBeNull()
    expect(screen.getByText('Technical details')).toBeInTheDocument()
  })

  it('renders Retry button when error occurs', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })

  it('renders projectName in error message when provided', () => {
    render(
      <ErrorBoundary projectName="My Project">
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.getByText('My Project')).toBeInTheDocument()
    expect(screen.getByText(/An error occurred in/)).toBeInTheDocument()
  })

  it('does not render "An error occurred in" when projectName is not provided', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(screen.queryByText(/An error occurred in/)).not.toBeInTheDocument()
  })

  it('resets error state when Retry is clicked', () => {
    // We need a component that can be toggled
    const { rerender } = render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )

    expect(screen.getByText('Something went wrong')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /retry/i }))

    // After retry, error state clears — children render again (but still broken in this test)
    // The boundary re-renders children, which throws again → back to error state
    // What we can verify is that the click doesn't throw and the boundary is still rendered
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })

  it('shows children again after Retry when child no longer throws', () => {
    let shouldThrow = true

    function ToggleComponent() {
      if (shouldThrow) throw new Error('toggle error')
      return <div>Recovery content</div>
    }

    render(
      <ErrorBoundary>
        <ToggleComponent />
      </ErrorBoundary>
    )

    expect(screen.getByText('Something went wrong')).toBeInTheDocument()

    // Fix the component before retry
    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))

    expect(screen.getByText('Recovery content')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
  })

  it('leaves the failure behind when the person goes somewhere else, and not before', () => {
    const at = (place: string, broken: boolean) => <ErrorBoundary place={place}><BrokenComponent shouldThrow={broken} /></ErrorBoundary>
    const { rerender } = render(at('/docs', true))
    rerender(at('/docs', false))
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    rerender(at('/', false))
    expect(screen.getByText('Normal content')).toBeInTheDocument()
  })

  it('opens the message in the place of a dialog that fails, closes it, and tries again the next time', () => {
    const onClose = vi.fn()
    const at = (open: boolean, broken: boolean) => (
      <><p>The window</p><ErrorBoundary dialog={{ open, onClose }}>{open ? <BrokenComponent shouldThrow={broken} /> : null}</ErrorBoundary></>
    )
    const { rerender } = render(at(true, true))
    expect(screen.getByRole('dialog', { name: 'Something went wrong' })).toHaveTextContent('Test render error')
    expect(screen.getByText('The window')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
    rerender(at(false, true))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(at(true, false))
    expect(screen.getByText('Normal content')).toBeInTheDocument()
  })

  it('calls console.error in componentDidCatch', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent shouldThrow={true} />
      </ErrorBoundary>
    )
    expect(console.error).toHaveBeenCalled()
  })
})
