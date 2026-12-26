import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

// ── Mocks ─────────────────────────────────────────────────────────────────────

const openWebView = vi.hoisted(() => vi.fn())
vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => ({ openWebView, canOpenWebView: false }),
}))

const projects = [
  { id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' },
]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }),
  Toaster: () => null,
}))

import { AgentMessage } from '../AgentMessage'

const UUID = '85d6ab14-1111-4222-8333-444455556666'

beforeEach(() => {
  vi.clearAllMocks()
})

// ── AgentMessage ref chips ────────────────────────────────────────────────────

describe('AgentMessage ref chips (settled, pinned project)', () => {
  const onOpenRef = vi.fn()
  const renderMsg = (content: string, over: Partial<Parameters<typeof AgentMessage>[0]> = {}) =>
    render(
      <AgentMessage
        role="assistant"
        content={content}
        refsProjectId="p1"
        onOpenRef={onOpenRef}
        {...over}
      />,
    )

  it('renders a ticket ref as a clickable chip and reports the right target', () => {
    renderMsg('Moved #3 — Add dark mode to done')
    const chip = screen.getByTestId('agent-ref-chip')
    expect(chip).toHaveAttribute('data-ref-kind', 'ticket')
    expect(chip.textContent).toContain('#3 — Add dark mode')
    fireEvent.click(chip)
    expect(onOpenRef).toHaveBeenCalledWith({ kind: 'ticket', ticketId: 3 })
  })

  it('renders PR #N as a pull-request chip, not a ticket chip', () => {
    renderMsg('Review follow-ups from PR #2147')
    const chip = screen.getByTestId('agent-ref-chip')
    expect(chip).toHaveAttribute('data-ref-kind', 'pull-request')
    expect(chip.textContent).toContain('PR #2147')
    fireEvent.click(chip)
    expect(onOpenRef).toHaveBeenCalledWith({ kind: 'pull-request', prNumber: 2147 })
  })

  it('renders GitHub pull URLs as pull-request chips carrying the URL', () => {
    renderMsg('Opened https://github.com/org/repo/pull/2147')
    const chip = screen.getByTestId('agent-ref-chip')
    expect(chip).toHaveAttribute('data-ref-kind', 'pull-request')
    fireEvent.click(chip)
    expect(onOpenRef).toHaveBeenCalledWith({
      kind: 'pull-request',
      prNumber: 2147,
      prUrl: 'https://github.com/org/repo/pull/2147',
    })
  })

  it('never linkifies an id that is neither a Spec nor a pull request', () => {
    renderMsg(`conversation id: ${UUID}, run ${UUID}, factory:implement`)
    expect(screen.queryByTestId('agent-ref-chip')).toBeNull()
  })

  it('skips refs inside fenced code blocks and inline code', () => {
    renderMsg('```\n#3\n```\n\nUse `#4` here')
    expect(screen.queryByTestId('agent-ref-chip')).toBeNull()
  })

  it('keeps refs plain when no project is pinned (Home conversations)', () => {
    render(<AgentMessage role="assistant" content="see #3" refsProjectId={null} onOpenRef={onOpenRef} />)
    expect(screen.queryByTestId('agent-ref-chip')).toBeNull()
    expect(screen.getByText(/see #3/)).toBeInTheDocument()
  })

  it('links a ref while the message is being written, so that nothing changes when it ends', () => {
    const message = (content: string, streaming: boolean) => <AgentMessage role="assistant" content={content} streaming={streaming} refsProjectId="p1" onOpenRef={onOpenRef} />
    const { rerender } = render(message('It is in #31 and', true))
    const chip = screen.getByTestId('agent-ref-chip')
    expect(chip).toHaveTextContent('#31')
    rerender(message(`It is in #31 and run ${UUID}`, true))
    rerender(message(`It is in #31 and run ${UUID}`, false))
    expect(screen.getByTestId('agent-ref-chip')).toBe(chip)
  })

  it('leaves normal markdown links as anchors', () => {
    renderMsg('see [docs](https://example.com) and #3')
    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute('href', 'https://example.com')
    expect(screen.getByTestId('agent-ref-chip')).toHaveAttribute('data-ref-kind', 'ticket')
  })
})

// ── Per-bubble timestamp (elegant, always-recorded, subtle) ───────────────────

describe('AgentMessage per-bubble timestamp', () => {
  const ISO = '2026-07-05T09:08:07Z'

  it('renders a compact, readable <time> (MMM d, HH:mm for older days) with the ISO datetime + a full-datetime tooltip', () => {
    render(<AgentMessage role="assistant" content="hi" createdAt={ISO} />)
    const time = document.querySelector('time')
    expect(time).not.toBeNull()
    expect(Date.parse(time!.getAttribute('datetime')!)).toBe(Date.parse(ISO))
    expect(time!.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}$/) // MMM d, HH:mm
    expect(time!.getAttribute('title')).toBeTruthy() // consultable full date+time
    // Quiet but above the type/contrast floor (12px, 60%).
    expect(time!.className).toContain('text-xs')
    expect(time!.className).toContain('text-muted-foreground')
  })

  it('shows only HH:mm for a message sent today', () => {
    const now = new Date()
    render(<AgentMessage role="assistant" content="hi" createdAt={now.toISOString()} />)
    expect(document.querySelector('time')!.textContent).toMatch(/^\d{2}:\d{2}$/)
  })

  it('renders the timestamp on a user bubble too', () => {
    render(<AgentMessage role="user" content="hola" createdAt={ISO} />)
    expect(Date.parse(document.querySelector('time')!.getAttribute('datetime')!)).toBe(Date.parse(ISO))
  })

  it('renders NO timestamp while streaming (no createdAt on the live buffer)', () => {
    render(<AgentMessage role="assistant" content="typing…" streaming />)
    expect(document.querySelector('time')).toBeNull()
  })

  it('renders NO timestamp for an invalid date (never a flickering NaN)', () => {
    render(<AgentMessage role="assistant" content="x" createdAt="not-a-date" />)
    expect(document.querySelector('time')).toBeNull()
  })
})
