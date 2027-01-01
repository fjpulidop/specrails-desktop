import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

// ── Regression: BOARD mode (floating AgentChatPanel) ref clicks ──────────────
// Spec refs in the floating panel were clickable but no modal ever appeared:
// the Spec's modal opened at z-50 BEHIND the z-[60] panel. These tests pin the
// click → modal path from the floating-panel context.

let wsHandler: ((msg: unknown) => void) | null = null
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (_id: string, fn: (m: unknown) => void) => { wsHandler = fn },
    unregisterHandler: () => { wsHandler = null },
    connectionStatus: 'connected',
  }),
}))

const projects = [
  { id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' },
]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}))

// The same function each time, as the real one gives: with a new one the chips are drawn again, and the one that was found is not on screen when it is clicked.
const webView = { openWebView: vi.fn(), canOpenWebView: false }
vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => webView,
}))

// The app-root ticket modal provider — spy on the cross-project open.
const openTicketDetailInProject = vi.fn()
vi.mock('../../../specs/context/TicketDetailModalContext', () => ({
  useTicketDetailModal: () => ({
    openTicketDetail: vi.fn(),
    openTicketDetailInProject,
    closeTicketDetail: vi.fn(),
    enterSplit: vi.fn(),
    setComparedTicket: vi.fn(),
    exitSplit: vi.fn(),
    setSplitRatio: vi.fn(),
    state: { leftId: null, rightId: null, originSide: null, splitRatio: 0.5 },
  }),
}))

// Pinned conversation: refs resolve against the mission's pinned project.
const conv = {
  id: 'c1', title: 'Ship it', provider: 'claude', model: null, session_id: null,
  pinned_project_id: 'p1', reasoning_effort: null,
  created_at: '2026-07-04T10:00:00.000Z', updated_at: '2026-07-04T10:00:00.000Z',
}

vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [conv]),
    createAgentConversation: vi.fn(async () => conv),
    getAgentConversation: vi.fn(async () => ({ conversation: conv, messages: [] })),
    patchAgentConversation: vi.fn(async () => conv),
    deleteAgentConversation: vi.fn(async () => {}),
    sendAgentMessage: vi.fn(async () => ({ queued: false })),
    abortAgentTurn: vi.fn(async () => {}),
    editQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAgentModels: vi.fn(async () => ({
      models: [{ value: 'sonnet', label: 'Sonnet 5.6', default: true }],
      supportsImageInput: true,
      efforts: ['low', 'medium', 'high'],
    })),
  }
})

import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { turnEvents } from '../../lib/__tests__/turn-events'

function Harness() {
  const a = useAgentChat()
  return <button onClick={a.open}>open</button>
}

async function openPanelWithReply(fullText: string) {
  render(<AgentChatProvider><Harness /></AgentChatProvider>)
  await act(async () => { fireEvent.click(screen.getByText('open')) })
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
  await act(async () => {
    const turn = turnEvents(wsHandler!, 'c1')
    turn.say(fullText)
    turn.close()
    turn.done()
  })
}

beforeEach(() => {
  wsHandler = null
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('floating panel (board mode) ref clicks', () => {
  it('a ticket ref chip verifies against the pinned project and opens the app-root ticket modal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) })))
    await openPanelWithReply('Moved #3 — Add dark mode to done')
    const chip = await screen.findByTestId('agent-ref-chip')
    expect(chip).toHaveAttribute('data-ref-kind', 'ticket')
    await act(async () => { fireEvent.click(chip) })
    await waitFor(() => expect(openTicketDetailInProject).toHaveBeenCalledWith('p1', 3))
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/projects/p1/tickets/3')
  })

  it('the floating panel stays BELOW the modal layer: z-[60] panel vs z-[65] modals', async () => {
    // The stacking contract this fix relies on: the panel must not outrank the
    // modal layer (TicketDetailModal/SplitView z-[68], pinned in their own
    // component tests).
    await openPanelWithReply('hola')
    const dialog = screen.getByRole('dialog')
    expect(dialog.classList.contains('z-[60]')).toBe(true)
    expect(dialog.classList.contains('z-[65]')).toBe(false)
  })
})
