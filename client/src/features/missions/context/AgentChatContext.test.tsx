import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

const missionWindowsMock = vi.hoisted(() => ({
  focus: vi.fn(async () => false), isEditable: vi.fn(() => true), discard: vi.fn(async () => true),
  current: null as null | { conversationId: string },
  secondary: false,
}))
vi.mock('./MissionWindowsContext', () => ({ useMissionWindows: () => missionWindowsMock }))
vi.mock('../lib/mission-windows', async original => ({
  ...await original<typeof import('../lib/mission-windows')>(),
  isMissionWindowRoute: () => missionWindowsMock.secondary,
}))

let wsHandler: ((msg: unknown) => void) | null = null
const wsHandlers = new Map<string, (msg: unknown) => void>()
/** The server's Favorite missions (GET /api/agent/favorites). */
let serverFavorites: string[] = []
let wsConnectionStatus: 'connected' | 'connecting' | 'disconnected' = 'connected'

vi.mock('../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (m: unknown) => void) => {
      wsHandlers.set(id, fn)
      wsHandler = (msg) => { for (const handler of [...wsHandlers.values()]) handler(msg) }
    },
    unregisterHandler: (id: string) => { wsHandlers.delete(id); if (!wsHandlers.size) wsHandler = null },
    connectionStatus: wsConnectionStatus,
  }),
}))

vi.mock('../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn() }),
}))

const pushUndo = vi.hoisted(() => vi.fn(() => true))
vi.mock('../../../hooks/useUndo', async original => ({
  ...await original<typeof import('../../../hooks/useUndo')>(),
  useUndo: () => ({ pushUndo, undoLast: async () => false, peekUndo: () => null }),
}))

vi.mock('../../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: 'agent', setUiMode: vi.fn(), toggleUiMode: vi.fn() }),
}))

const api = {
  conv1: {
    id: 'c1',
    title: 'Mission one',
    provider: 'claude',
    model: null,
    session_id: null,
    pinned_project_id: null,
    archivedAt: null as string | null,
    reasoning_effort: null,
    created_at: '',
    updated_at: '',
  },
  conv2: {
    id: 'c2',
    title: 'Mission two',
    provider: 'claude',
    model: null,
    session_id: null,
    pinned_project_id: null,
    archivedAt: null as string | null,
    reasoning_effort: null,
    created_at: '',
    updated_at: '',
  },
}

vi.mock('../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [api.conv1, api.conv2]),
    createAgentConversation: vi.fn(async () => api.conv1),
    getAgentConversation: vi.fn(async (id: string) => ({
      conversation: id === 'c2' ? api.conv2 : api.conv1,
      messages: [],
    })),
    patchAgentConversation: vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ ...api.conv1, ...patch })),
    archiveAgentConversation: vi.fn(async () => ({ ...api.conv1, archivedAt: 'stamp' })),
    listFavoriteAgentConversations: vi.fn(async () => [...serverFavorites]),
    setAgentConversationFavorite: vi.fn(async (id: string, favorite: boolean) => {
      serverFavorites = favorite ? [...new Set([...serverFavorites, id])] : serverFavorites.filter((x) => x !== id)
      return { ...api.conv1, id, favorite }
    }),
    unarchiveAgentConversation: vi.fn(async () => api.conv1),
    deleteAgentConversation: vi.fn(async () => {}),
    sendAgentMessage: vi.fn(async () => ({ queued: false })),
    abortAgentTurn: vi.fn(async () => {}),
    editQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    steerQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    removeQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: [] })),
    getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
  }
})

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}))

import { toast } from 'sonner'
import * as agentApi from '../lib/agent-api'
import { AgentChatProvider, useAgentChat } from './AgentChatContext'
import { MissionTranscript } from '../components/MissionTranscript'
import { NoProviderNotice } from '../components/NoProviderNotice'
import { describeAgentErrorToast } from '../lib/agent-chat-ws'
import { useLiveTurn } from '../hooks/__tests__/live-turn'
import { turnEvents } from '../lib/__tests__/turn-events'

/** What the server sends of the turns of a mission. */
const turnOf = (conversationId: string, turnId?: string) => turnEvents((message) => wsHandler!(message), conversationId, turnId)
/** A read of a mission in the middle of a turn that is saying something. */
const saying = (text: string): agentApi.AgentLive => ({
  isStreaming: true, streamingText: text,
  turn: { id: 'turn-1', origin: 'user', startedAt: '2026-12-01T10:00:00.000Z', piece: { kind: 'said', id: 'said-now', startedAt: '2026-12-01T10:00:01.000Z' } },
})

/** A system row the server writes and updates in place (what a call to Specrails did). */
const callRow = (conversationId: string, state: 'running' | 'passed' | 'failed', id = 'call-row') => ({
  id, conversation_id: conversationId, role: 'system' as const,
  content: JSON.stringify({ kind: 'mcp-action', projectId: 'p1', conversationId, state }),
  created_at: '',
})

function setDocumentVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => value,
  })
}

function Harness() {
  const agentChat = useAgentChat()
  const live = useLiveTurn()
  const [applyResult, setApplyResult] = useState('')
  return (
    <div>
      <span data-testid="archive-scope">{agentChat.archiveScope}</span>
      <span data-testid="list-loading">{String(agentChat.conversationsLoading)}</span>
      <span data-testid="list-error">{agentChat.conversationsError ?? ''}</span>
      <button onClick={() => agentChat.setArchiveScope('active')}>scope-active</button>
      <button onClick={() => agentChat.setArchiveScope('archived')}>scope-archived</button>
      <button onClick={() => agentChat.setArchiveScope('all')}>scope-all</button>
      <button onClick={() => void agentChat.refreshConversations()}>refresh-list</button>
      <span data-testid="conversation-ids">{agentChat.conversations.map(c => c.id).join(',')}</span>
      <span data-testid="active-id">{agentChat.active?.id ?? ''}</span>
      <span data-testid="unread-ids">{[...agentChat.unreadConversationIds].sort().join(',')}</span>
      <span data-testid="attention-ids">{[...agentChat.attentionConversationIds].sort().join(',')}</span>
      <span data-testid="attention-kinds">{[...(agentChat.attentionKinds ?? new Map())].map(([id, kind]) => `${id}=${kind}`).sort().join(',')}</span>
      <span data-testid="system-rows">{agentChat.messages.flatMap((message) => {
        if (message.role !== 'system') return []
        const row = JSON.parse(message.content) as { kind?: string; state?: string }
        return [`${row.kind}:${row.state}`]
      }).join(',')}</span>
      <button onClick={() => agentChat.reportRunAttention?.('c2', 'run-a', 'failed')}>report-failed-c2</button>
      <button onClick={() => agentChat.reportRunAttention?.('c2', 'run-b', true)}>report-decision-c2</button>
      <button onClick={() => agentChat.reportRunAttention?.('c2', 'run-b', false)}>clear-decision-c2</button>
      <button onClick={() => agentChat.reportRunAttention?.('c2', 'run-a', false)}>clear-failed-c2</button>
      <span data-testid="apply-result">{applyResult}</span>
      <span data-testid="streaming">{String(live.isStreaming)}</span>
      <span data-testid="stream-text">{live.text}</span>
      <span data-testid="pending-inputs">{JSON.stringify(live.queued)}</span>
      <span data-testid="transcript-data">{JSON.stringify(agentChat.messages)}</span>
      <span data-testid="live-tools">{JSON.stringify(live.calls)}</span>
      <span data-testid="message-text">{agentChat.messages.map((message) => message.content).join('|')}</span>
      <span data-testid="favorites">{[...agentChat.favoriteConversationIds].sort().join(',')}</span>
      <span data-testid="draft-provider">{agentChat.draftProvider}</span>
      <button onClick={() => agentChat.startNewConversation()}>new-mission</button>
      <button onClick={() => void agentChat.setProvider('lmstudio')}>pick-local</button>
      <button onClick={agentChat.minimize}>minimize</button>
      <button onClick={() => void agentChat.selectConversation('c1', { windowRestore: true, signal: new AbortController().signal }).catch(() => setApplyResult('restore-failed'))}>restore-c1</button>
      <button onClick={() => agentChat.toggleFavoriteConversation('c1')}>favorite-c1</button>
      <button onClick={() => void agentChat.setModel('model-2')}>model</button>
      <button onClick={() => void agentChat.abort()}>abort</button>
      <span data-testid="active-archived">{String(Boolean(agentChat.active?.archivedAt))}</span>
      <button onClick={() => void agentChat.archiveConversation('c1').catch(() => setApplyResult('archive-failed'))}>archive-c1</button>
      <button onClick={() => void agentChat.archiveConversation('c2').catch(() => setApplyResult('archive-failed'))}>archive-c2</button>
      <button onClick={() => void agentChat.unarchiveConversation('c1').catch(() => setApplyResult('restore-failed'))}>unarchive-c1</button>
      <button onClick={() => void agentChat.deleteConversation('c1')}>delete-c1</button>
      <button onClick={agentChat.open}>open</button>
      <button onClick={() => agentChat.openOn(() => agentChat.selectConversation('c2'))}>open-c2</button>
      <button onClick={() => void agentChat.send('hello')}>send</button>
      <button onClick={() => void agentChat.send('deleted input', { queueId: 'removed-input' })}>retry-removed</button>
      <button onClick={() => void agentChat.steerQueuedMessage('selected-input')}>steer-selected</button>
      <button onClick={() => void agentChat.removeQueuedMessage('selected-input')}>remove-selected</button>
      <button onClick={() => void agentChat.selectConversation('c1')}>select-c1</button>
      <button onClick={() => void agentChat.selectConversation('c2')}>select-c2</button>
    </div>
  )
}

beforeEach(() => {
  wsHandlers.clear()
  wsHandler = null
  wsConnectionStatus = 'connected'
  vi.clearAllMocks()
  missionWindowsMock.focus.mockResolvedValue(false)
  missionWindowsMock.isEditable.mockReturnValue(true)
  missionWindowsMock.discard.mockResolvedValue(true)
  missionWindowsMock.secondary = false
  missionWindowsMock.current = null
  localStorage.removeItem('specrails-desktop:missionArchiveScope')
  localStorage.removeItem('specrails-desktop:favorite-agent-conversations')
  serverFavorites = []
  vi.mocked(agentApi.archiveAgentConversation).mockResolvedValue({ ...api.conv1, archivedAt: 'stamp' })
  vi.mocked(agentApi.unarchiveAgentConversation).mockResolvedValue(api.conv1)
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv1, api.conv2])
  vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => ({
    conversation: id === 'c2' ? api.conv2 : api.conv1,
    messages: [],
  }))
  vi.mocked(agentApi.getMcpStatus).mockResolvedValue({ enabled: true, running: true })
  vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: [] })
  vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })
  setDocumentVisibility('visible')
})

describe('cross-client mission synchronization', () => {
  it('refreshes remotely created missions without changing the active conversation', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'mobile-new' }, api.conv1])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'mobile-new' }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('mobile-new'))
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
  })
  it('a new mission joins the list without being opened', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'other' }, api.conv1])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'other' }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('other'))
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
  })
  it('shows a direct mobile input immediately and deduplicates its event', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    const event = { type: 'agent_input_started', conversationId: 'c1', queueId: 'mobile-q', messageId: 'mobile-row', text: 'From my phone' }
    await act(async () => { wsHandler!(event); wsHandler!(event) })
    expect(screen.getByTestId('message-text').textContent).toBe('From my phone')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
  })
})

describe('what the notice of a deleted mission promises', () => {
  it.each([['p1', 30], [null, undefined]])('of a mission of project %s, that Recently deleted keeps it %s days', async (project, days) => {
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv1, pinned_project_id: project }, api.conv2])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('refresh-list')) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('c1,c2'))
    await act(async () => { fireEvent.click(screen.getByText('delete-c1')) })
    await waitFor(() => expect(pushUndo).toHaveBeenCalledWith(expect.objectContaining({ recoverableDays: days })))
  })
})

describe('AgentChatContext draft provider follows the machine', () => {
  it('opens the panel on the mission it was opened for, and on the latest one only when that one cannot be read', async () => {
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('open-c2'))
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c2'))
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20) }) })
    expect(screen.getByTestId('active-id')).toHaveTextContent('c2')
    view.unmount()

    vi.mocked(agentApi.getAgentConversation).mockRejectedValueOnce(new Error('conversation_not_found'))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('open-c2'))
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c1'))
  })

  it('a local-only machine composes on its local engine, and a new mission starts there too', async () => {
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: ['lmstudio'] })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    // Opening lands on the newest stored mission (its own provider stays);
    // the DRAFT reconciles once the user composes a new one.
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.getAvailableProviders).toHaveBeenCalled())
    await act(async () => { fireEvent.click(screen.getByText('new-mission')) })
    await waitFor(() => expect(screen.getByTestId('draft-provider')).toHaveTextContent('lmstudio'))
    expect(screen.getByTestId('active-id')).toHaveTextContent('')
  })

  it('keeps the user\'s explicit pick even when a detection cycle drops that engine', async () => {
    // A local engine's usable set comes from a bounded HTTP probe: one slow
    // answer used to snap the draft back to the machine default, which read as
    // "the option will not click".
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: ['claude', 'lmstudio'] })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('new-mission')) })
    await waitFor(() => expect(screen.getByTestId('draft-provider')).toHaveTextContent('claude'))
    await act(async () => { fireEvent.click(screen.getByText('pick-local')) })
    expect(screen.getByTestId('draft-provider')).toHaveTextContent('lmstudio')
    // The next probe misses the endpoint; the pick survives.
    const before = vi.mocked(agentApi.getAvailableProviders).mock.calls.length
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: ['claude'] })
    await act(async () => { fireEvent.click(screen.getByText('minimize')) })
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(vi.mocked(agentApi.getAvailableProviders).mock.calls.length).toBeGreaterThan(before))
    expect(screen.getByTestId('draft-provider')).toHaveTextContent('lmstudio')
    // A brand-new mission starts from the machine default again.
    await act(async () => { fireEvent.click(screen.getByText('new-mission')) })
    expect(screen.getByTestId('draft-provider')).toHaveTextContent('claude')
  })

  it('says that there is none, until one is installed while the window is open', async () => {
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: false, installed: [] })
    render(<AgentChatProvider><Harness /><NoProviderNotice /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    expect((await screen.findAllByTestId('no-provider-notice'))[0]).toHaveTextContent('No AI provider installed')
    await act(async () => { fireEvent.click(screen.getByText('new-mission')) })
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: ['gemini'] })
    await act(async () => { wsHandler!({ type: 'providers.detected_changed', detected: ['gemini'] }) })
    await waitFor(() => expect(screen.queryByTestId('no-provider-notice')).not.toBeInTheDocument())
    expect(screen.getByTestId('draft-provider')).toHaveTextContent('gemini')
  })

  it('prefers a detected CLI over a local engine and keeps claude when it is installed', async () => {
    vi.mocked(agentApi.getAvailableProviders).mockResolvedValue({ any: true, installed: ['lmstudio', 'gemini'] })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.getAvailableProviders).toHaveBeenCalled())
    await act(async () => { fireEvent.click(screen.getByText('new-mission')) })
    await waitFor(() => expect(screen.getByTestId('draft-provider')).toHaveTextContent('gemini'))
  })
})

describe('AgentChatContext reconnect reconciliation', () => {
  it('updates queued receipts without changing what the agent does, the order or other messages and carries early receipts into delivery', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      turnOf('c1').call('read-1', 'Read', { kind: 'read' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'other', text: 'Other', deliveryMode: 'queue' })
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'received' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'receipt-input', text: 'Correction', deliveryMode: 'steer', attachmentIds: ['a1'] })
    })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toMatchObject([{ queueId: 'other' }, { queueId: 'receipt-input', deliveryReceipt: 'received', attachmentIds: ['a1'] }])
    await act(async () => {
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'read' })
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'received' })
    })
    expect(screen.getByTestId('live-tools')).toHaveTextContent('read-1')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)[1].deliveryReceipt).toBe('read')
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: 'receipt-input', messageId: 'receipt-row', text: 'Correction', attachmentIds: ['a1'], delivery_receipt: 'received' })
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toMatchObject([{ id: 'receipt-row', delivery_receipt: 'read', attachment_ids: ['a1'] }])
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toMatchObject([{ queueId: 'other' }])
  })

  it('updates a persisted receipt in place and preserves read over duplicate events and stale rehydration', async () => {
    const user = { id: 'persisted-user', conversation_id: 'c1', role: 'user' as const, content: 'Requested task', delivery_receipt: 'received' as const, created_at: '', attachment_ids: ['saved'] }
    const assistant = { id: 'reply', conversation_id: 'c1', role: 'assistant' as const, content: 'Response', created_at: '' }
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async id => ({ conversation: id === 'c1' ? api.conv1 : api.conv2, messages: id === 'c1' ? [user, assistant] : [] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      turnOf('c1').say('Continuing')
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'persisted-input', messageId: user.id, receipt: 'read' })
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'persisted-input', messageId: user.id, receipt: 'received' })
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([{ ...user, delivery_receipt: 'read' }, assistant])
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Continuing')
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([{ ...user, delivery_receipt: 'read' }, assistant])
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('does not resurrect a removed send retried after reload while preserving the active stream and other pending messages', async () => {
    const pending = { queueId: 'other-input', text: 'Keep this one', deliveryMode: 'queue' as const, attachmentIds: ['diagram'] }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [], pendingMessages: [pending], live: saying('Current work') })
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: false, duplicate: true, removed: true })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    // No removal event or client tombstone exists in this freshly loaded view.
    await act(async () => { fireEvent.click(screen.getByText('retry-removed')) })
    expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', 'deleted input', expect.objectContaining({ queueId: 'removed-input' }))
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([pending])
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Current work')
    await act(async () => { wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'removed-input', text: 'Delayed old echo' }) })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([pending])
  })

  it.each([
    ['begins a turn', false, false],
    ['waits for the turn that goes on', true, true],
    ['was to begin a turn, and waits', false, true],
    ['was to wait, and begins a turn', true, false],
  ])('marks a message as sent once it got there, not before: one that %s', async (_, isBusy, isQueued) => {
    let finish!: (result: agentApi.AgentSendResponse) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    if (isBusy) await act(async () => { turnOf('c1').call('read-1', 'Read', { kind: 'read' }) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const marks = () => [
      (JSON.parse(screen.getByTestId('transcript-data').textContent!) as agentApi.AgentMessage[]).filter((row) => row.role === 'user').map((row) => row.delivery_receipt),
      (JSON.parse(screen.getByTestId('pending-inputs').textContent!) as agentApi.AgentPendingMessage[]).map((item) => item.deliveryReceipt),
    ]
    expect(marks()).toEqual(isBusy ? [[], ['sending']] : [['sending'], []])
    await act(async () => { finish({ queued: isQueued }) })
    expect(marks()).toEqual(isQueued ? [[], ['sent']] : [['sent'], []])
  })

  it.each([false, true])('removed idle retries undo only their own optimistic busy state (new output=%s)', async (newOutput) => {
    let finish!: (result: agentApi.AgentSendResponse) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    fireEvent.click(screen.getByText('retry-removed'))
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    await act(async () => {
      if (newOutput) turnOf('c1').say('Concurrent active turn')
      finish({ queued: false, duplicate: true, removed: true })
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([])
    expect(screen.getByTestId('streaming')).toHaveTextContent(String(newOutput))
    expect(screen.getByTestId('stream-text').textContent).toBe(newOutput ? 'Concurrent active turn' : '')
  })

  it('preserves metadata and other messages when Steer finishes after delivery and a conversation switch', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const selected = { queueId: 'selected-input', text: 'Use #12', deliveryMode: 'queue', attachmentIds: ['diagram'], contextRefs: [{ kind: 'spec', id: '12', token: '#12' }] }
    await act(async () => {
      turnOf('c1').say('Working')
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', ...selected })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'other-input', text: 'Later', deliveryMode: 'queue' })
    })
    let finish!: (result: 'saved') => void
    vi.mocked(agentApi.steerQueuedAgentMessage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('steer-selected'))
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: selected.queueId, messageId: 'selected-user', text: selected.text, contextRefs: selected.contextRefs, attachmentIds: selected.attachmentIds })
      fireEvent.click(screen.getByText('select-c2'))
    })
    await act(async () => { finish('saved') })
    expect(agentApi.steerQueuedAgentMessage).toHaveBeenCalledWith('c1', selected.queueId)
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([])
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
    const saved = { id: 'selected-user', conversation_id: 'c1', role: 'user' as const, content: selected.text, queue_id: selected.queueId, attachment_ids: selected.attachmentIds, context_refs: selected.contextRefs as agentApi.AgentContextReference[], delivery_status: 'delivered' as const, created_at: new Date().toISOString() }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [saved], pendingMessages: [{ queueId: 'other-input', text: 'Later', deliveryMode: 'queue' }] })
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toMatchObject([{ queueId: 'other-input', deliveryMode: 'queue' }])
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toMatchObject([{ id: 'selected-user', attachment_ids: ['diagram'], context_refs: selected.contextRefs, delivery_status: 'delivered' }])
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('keeps promoted mode on delayed queue echoes and removes one message across windows without a transcript row', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'selected-input', text: 'Selected', attachmentIds: ['a1'], deliveryMode: 'queue' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'other-input', text: 'Other', deliveryMode: 'queue' })
      wsHandler!({ type: 'agent_queue_edited', conversationId: 'c1', queueId: 'selected-input', deliveryMode: 'steer' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'selected-input', text: 'Selected', deliveryMode: 'queue' })
    })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)[0]).toMatchObject({ queueId: 'selected-input', deliveryMode: 'steer', attachmentIds: ['a1'] })
    await act(async () => { fireEvent.click(screen.getByText('remove-selected')); fireEvent.click(screen.getByText('steer-selected')) })
    expect(agentApi.removeQueuedAgentMessage).not.toHaveBeenCalled()
    expect(agentApi.steerQueuedAgentMessage).not.toHaveBeenCalled()
    await act(async () => {
      wsHandler!({ type: 'agent_queue_removed', conversationId: 'c1', queueId: 'other-input' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'other-input', text: 'Late echo' })
    })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toHaveLength(1)
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
  })

  it('settles an unconfirmed native input without replay, losing metadata or clearing other pending inputs', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const contextRefs = [{ kind: 'file' as const, id: 'src/api.ts', token: '@src/api.ts', scope: { projectId: 'p1', repositoryId: 'api' } }]
    const other = { queueId: 'still-pending', text: 'Also update the tests', attachmentIds: ['other-file'], deliveryMode: 'steer' as const }
    const settled = {
      type: 'agent_steered', conversationId: 'c1', queueId: 'uncertain-input', messageId: 'uncertain-user',
      text: 'Use this contract', attachmentIds: ['contract-file'], contextRefs, deliveryStatus: 'interrupted',
      timestamp: new Date(Date.now() + 60_000).toISOString(),
    }
    const turn = turnOf('c1')
    await act(async () => {
      turn.say('Inspecting the current contract', 'uncertain-segment')
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: settled.queueId, text: settled.text, contextRefs, attachmentIds: settled.attachmentIds })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', ...other })
      turn.close('uncertain-segment')
      wsHandler!(settled)
    })
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(screen.getByTestId('stream-text').textContent).toBe('')
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([other])
    let rows = JSON.parse(screen.getByTestId('transcript-data').textContent!)
    expect(rows.map((row: agentApi.AgentMessage) => row.content)).toEqual(['Inspecting the current contract', 'Use this contract'])
    expect(rows[1]).toMatchObject({ id: 'uncertain-user', delivery_status: 'interrupted', attachment_ids: ['contract-file'], context_refs: contextRefs })
    await act(async () => {
      turn.say('Read complete', 'said-2')
      wsHandler!(settled)
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: settled.queueId, text: 'Delayed admission echo' })
    })
    rows = JSON.parse(screen.getByTestId('transcript-data').textContent!)
    expect(rows).toHaveLength(2)
    expect(rows[1].delivery_status).toBe('interrupted')
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Read complete')
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([other])
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('shows a card decision taken on the phone without reloading the mission', async () => {
    const message = { id: 'm1', conversation_id: 'c1', role: 'assistant' as const, content: 'Create this workspace?', created_at: '' }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [message], pendingMessages: [], live: { isStreaming: false, streamingText: '' } })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const intents = [{ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'now' }]
    const reads = vi.mocked(agentApi.getAgentConversation).mock.calls.length
    await act(async () => {
      wsHandler!({ type: 'agent_message_updated', conversationId: 'c1', messageId: 'm1', intents })
      wsHandler!({ type: 'agent_message_updated', conversationId: 'c1', messageId: 'unknown', intents })
      wsHandler!({ type: 'agent_live', conversationId: 'c1', live: false })
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([{ ...message, intents }])
    expect(vi.mocked(agentApi.getAgentConversation).mock.calls.length).toBe(reads)
  })

  it('hydrates unconfirmed delivery status and ignores replayed delivery checkpoints after reload', async () => {
    const segment = { id: 'persisted-segment', core_turn_id: 'turn-1', conversation_id: 'c1', role: 'assistant' as const, content: 'Persisted output', created_at: '' }
    const user = { id: 'persisted-uncertain', conversation_id: 'c1', role: 'user' as const, content: 'Unconfirmed correction', delivery_status: 'interrupted' as const, attachment_ids: ['saved-file'], context_refs: [{ kind: 'spec' as const, id: '12', token: '#12' }], created_at: '' }
    const pending = { queueId: 'newer-input', text: 'Next correction', attachmentIds: ['next-file'], deliveryMode: 'steer' as const }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [segment, user], pendingMessages: [pending], live: saying('Newer streamed output') })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: 'old-input', messageId: user.id, text: user.content, deliveryStatus: 'interrupted' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'old-input', text: user.content })
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([segment, user])
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([pending])
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Newer streamed output')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('restores pending inputs and current output from the active-turn snapshot without resending', async () => {
    wsConnectionStatus = 'disconnected'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const pending = [{ queueId: 'reconnect-input', text: 'Use the other API', attachmentIds: ['reference-image'], deliveryMode: 'steer' as const }]
    vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({ snapshotVersion: 20, capturedAt: new Date().toISOString(), turns: [{ conversationId: 'c1', startedAt: '', streamingText: 'Still working', turn: saying('').turn, pendingMessages: pending }] })
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('stream-text')).toHaveTextContent('Still working'))
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual(pending)
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('re-reads the transcript after project recovery while preserving the current live turn', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c1'))
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    const listCalls = vi.mocked(agentApi.listAgentConversations).mock.calls.length
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [callRow('c1', 'passed')],
    })
    await act(async () => { wsHandler?.({ type: 'desktop.project_recovered', projectId: 'p1' }) })
    await waitFor(() => expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:passed'))
    expect(agentApi.listAgentConversations).toHaveBeenCalledTimes(listCalls + 1)
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1)
  })

  it('says in the open mission that the connection is lost, and what the agent does when it is back', async () => {
    const view = render(<AgentChatProvider><Harness /><MissionTranscript inline elsewhere={false} answersWhileBusy={false} onPickOption={vi.fn()} onContinueWith={vi.fn()} onEditQueued={vi.fn()} /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const line = () => screen.getByTestId('agent-activity-chip')
    expect(line()).toHaveTextContent('Thinking')
    vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({ snapshotVersion: 7, capturedAt: '', turns: [{ conversationId: 'c1', startedAt: new Date().toISOString() }] })
    const connect = (status: typeof wsConnectionStatus) => {
      wsConnectionStatus = status
      view.rerender(<AgentChatProvider><Harness /><MissionTranscript inline elsewhere={false} answersWhileBusy={false} onPickOption={vi.fn()} onContinueWith={vi.fn()} onEditQueued={vi.fn()} /></AgentChatProvider>)
    }
    connect('connecting')
    expect(line()).toHaveTextContent('Connection lost. Trying again…')
    let answer!: (read: Awaited<ReturnType<typeof agentApi.getAgentConversation>>) => void
    vi.mocked(agentApi.getAgentConversation).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    await act(async () => { connect('connected') })
    expect(line()).toHaveTextContent('Connection lost. Trying again…')
    await act(async () => { answer({ conversation: api.conv1, messages: [] }) })
    // Once the word that is there could be read.
    await waitFor(() => expect(line()).toHaveTextContent('Thinking'), { timeout: 5_000 })
  })

  it('a turn that ended while the connection was down is over, as its rows say, and nothing is sent again', async () => {
    wsConnectionStatus = 'disconnected'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c1'))
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')

    vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({
      snapshotVersion: 7,
      capturedAt: new Date(Date.now() + 1000).toISOString(),
      turns: [],
    })
    const queueId = vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]!.queueId
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [
      { id: 'u1', conversation_id: 'c1', role: 'user', content: 'hello', queue_id: queueId, created_at: '2026-12-01T10:00:00.000Z' },
      { id: 'a1', conversation_id: 'c1', role: 'assistant', content: 'Answered meanwhile.', core_turn_id: 'turn-1', created_at: '2026-12-01T10:00:01.000Z' },
    ] })
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)

    await waitFor(() => expect(screen.getByTestId('streaming')).toHaveTextContent('false'))
    await waitFor(() => expect(screen.getByTestId('message-text')).toHaveTextContent('Answered meanwhile.'))
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.id)).toEqual(['u1', 'a1'])
    expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1)
  })

  it('preserves an optimistic turn that the authoritative snapshot reports active', async () => {
    wsConnectionStatus = 'disconnected'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c1'))
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({
      snapshotVersion: 8,
      capturedAt: new Date(Date.now() + 1000).toISOString(),
      turns: [{ conversationId: 'c1', startedAt: new Date().toISOString() }],
    })
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(agentApi.getAgentActiveTurns).toHaveBeenCalled())
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(screen.getByTestId('message-text')).not.toHaveTextContent('was interrupted')
  })
})

describe('AgentChatContext unread conversations', () => {
  it('exposes unreadConversationIds and marks inactive assistant output unread', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))

    await act(async () => { turnOf('c2').say('working') })

    expect(screen.getByTestId('unread-ids').textContent).toBe('c2')
  })

  it('marks active hidden-document output unread until visibility returns', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))

    setDocumentVisibility('hidden')
    await act(async () => { turnOf('c1').say('hidden work') })
    expect(screen.getByTestId('unread-ids').textContent).toBe('c1')

    setDocumentVisibility('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })

    expect(screen.getByTestId('unread-ids').textContent).toBe('')
  })

  it('calls nobody for what a rail waits for: not when a try of it fails, nor when a line says that it waits', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    const failed = { type: 'agent_error', conversationId: 'c2', error: 'Unable to connect', stored: true }

    await act(async () => {
      wsHandler!({ type: 'agent_system_row', conversationId: 'c2', messageId: 'wait-1', timestamp: '2026-12-01T10:00:00.000Z', kind: 'rail-wait', v: 1, code: 'waiting-network', since: '2026-12-01T10:00:00.000Z' })
      wsHandler!({ ...failed, waits: 'network' })
    })
    expect(screen.getByTestId('unread-ids').textContent).toBe('')
    expect(toast.error).not.toHaveBeenCalled()

    await act(async () => { wsHandler!(failed) })
    expect(screen.getByTestId('unread-ids').textContent).toBe('c2')
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  })

  it('adds nothing to the open conversation of a rail for a try that fails: its line says what it waits for', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    const before = screen.getByTestId('message-text').textContent, failed = { type: 'agent_error', conversationId: 'c1', error: 'Failed to authenticate' }

    await act(async () => { wsHandler!({ ...failed, waits: 'signin' }) })
    expect(screen.getByTestId('message-text').textContent).toBe(before)
    // One that nobody tries again is said there, when it left no row of its own.
    await act(async () => { wsHandler!(failed) })
    expect(screen.getByTestId('message-text')).toHaveTextContent('Failed to authenticate')
  })

  it('clears unread only after selecting the conversation loads successfully', async () => {
    let resolveC2!: (value: { conversation: typeof api.conv2; messages: [] }) => void
    const c2Load = new Promise<{ conversation: typeof api.conv2; messages: [] }>((resolve) => { resolveC2 = resolve })
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => {
      if (id === 'c2') return c2Load
      return { conversation: api.conv1, messages: [] }
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    await act(async () => { turnOf('c2').say('background') })
    expect(screen.getByTestId('unread-ids').textContent).toBe('c2')

    fireEvent.click(screen.getByText('select-c2'))
    await waitFor(() => expect(agentApi.getAgentConversation).toHaveBeenCalledWith('c2'))
    expect(screen.getByTestId('unread-ids').textContent).toBe('c2')

    await act(async () => { resolveC2({ conversation: api.conv2, messages: [] }) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c2'))

    expect(screen.getByTestId('unread-ids').textContent).toBe('')
  })
})

describe('AgentChatContext attention (waiting for the person)', () => {
  it('marks a mission whose run waits for the person; a waiting decision outranks a failure; cleared once nothing waits', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    expect(screen.getByTestId('attention-ids').textContent).toBe('')
    await act(async () => { fireEvent.click(screen.getByText('report-failed-c2')) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('c2')
    // A failed run is told apart from a waiting decision.
    expect(screen.getByTestId('attention-kinds').textContent).toBe('c2=failed')
    await act(async () => { fireEvent.click(screen.getByText('report-decision-c2')) })
    expect(screen.getByTestId('attention-kinds').textContent).toBe('c2=decision')
    await act(async () => { fireEvent.click(screen.getByText('clear-decision-c2')) })
    expect(screen.getByTestId('attention-kinds').textContent).toBe('c2=failed')
    await act(async () => { fireEvent.click(screen.getByText('clear-failed-c2')) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('')
  })

  it('rows of a run from before Specs no longer mark a mission', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [{ id: 's1', conversation_id: 'c1', role: 'system', created_at: '', content: JSON.stringify({ kind: 'pr_decision', prDeliveryId: 'd1', railIndex: 0, projectId: 'p1', baseBranch: 'main', ticketIds: [3], decision: 'implementation_failed', prUrl: null, prNumber: null, prState: 'none', branch: null, runIds: [] }) }],
    } as never)
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    await act(async () => { wsHandler!({ type: 'agent_pr_decision', conversationId: 'c2', kind: 'pr_decision', prDeliveryId: 'd9', decision: 'on_review' }) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('')
  })
})

describe('AgentChatContext native window ownership', () => {
  it('focuses an external mission without loading another editable copy', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    missionWindowsMock.focus.mockResolvedValue(true)
    vi.mocked(agentApi.getAgentConversation).mockClear()
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    expect(missionWindowsMock.focus).toHaveBeenLastCalledWith('c2')
    expect(agentApi.getAgentConversation).not.toHaveBeenCalled()
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
  })

  it('blocks backend mutations in the frozen source and preserves execution', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    missionWindowsMock.isEditable.mockReturnValue(false)
    await act(async () => {
      for (const label of ['send', 'abort', 'model', 'delete-c1']) fireEvent.click(screen.getByText(label))
    })
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    expect(agentApi.abortAgentTurn).not.toHaveBeenCalled()
    expect(agentApi.patchAgentConversation).not.toHaveBeenCalled()
    expect(agentApi.deleteAgentConversation).not.toHaveBeenCalled()
  })

  it('hydrates the native-authorized mission before current has reached React', async () => {
    missionWindowsMock.secondary = true
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('restore-c1')) })
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
    expect(agentApi.createAgentConversation).not.toHaveBeenCalled()
    expect(missionWindowsMock.focus).not.toHaveBeenCalled()
  })

  it('rejects a superseded restoration instead of acknowledging the wrong mission', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof agentApi.getAgentConversation>>) => void
    vi.mocked(agentApi.getAgentConversation).mockImplementation(id => id === 'c1' ? new Promise(done => { resolve = done }) : Promise.resolve({ conversation: api.conv2, messages: [] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('restore-c1')) })
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await act(async () => { resolve({ conversation: api.conv1, messages: [] }) })
    expect(screen.getByTestId('active-id')).toHaveTextContent('c2')
    expect(screen.getByTestId('apply-result')).toHaveTextContent('restore-failed')
  })

  it('reads favorites from the server, saves a toggle there and follows other windows', async () => {
    serverFavorites = ['c2']
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('favorites').textContent).toBe('c2'))
    fireEvent.click(screen.getByText('favorite-c1'))
    expect(screen.getByTestId('favorites').textContent).toBe('c1,c2')
    expect(agentApi.setAgentConversationFavorite).toHaveBeenCalledWith('c1', true)
    // Another window (or the companion, or the MCP) takes it out again.
    act(() => { wsHandler?.({ type: 'agent_favorite', conversationId: 'c1', favorite: false }) })
    expect(screen.getByTestId('favorites').textContent).toBe('c2')
  })

  it('moves this machine\'s local favorites to the server once', async () => {
    localStorage.setItem('specrails-desktop:favorite-agent-conversations', '["c1"]')
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('favorites').textContent).toBe('c1'))
    expect(agentApi.setAgentConversationFavorite).toHaveBeenCalledWith('c1', true)
    expect(serverFavorites).toEqual(['c1'])
    expect(localStorage.getItem('specrails-desktop:favorite-agent-conversations')).toBeNull()
  })

  it('puts a favorite back when the server refuses the toggle', async () => {
    vi.mocked(agentApi.setAgentConversationFavorite).mockRejectedValueOnce(new Error('offline'))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(agentApi.listFavoriteAgentConversations).toHaveBeenCalled())
    await act(async () => { fireEvent.click(screen.getByText('favorite-c1')) })
    await waitFor(() => expect(screen.getByTestId('favorites').textContent).toBe(''))
  })
})

describe('self-healing mission rows (missed broadcasts)', () => {
  it('a missed row update heals on reconnect', async () => {
    let persisted = callRow('c1', 'running')
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: api.conv1, messages: [persisted] }))
    wsConnectionStatus = 'disconnected'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:running'))
    persisted = callRow('c1', 'passed') // settled server-side while the socket was down: no broadcast reached us
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:passed'))
  })

  it('a missed row update heals when the window becomes visible again', async () => {
    let persisted = callRow('c1', 'running')
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: api.conv1, messages: [persisted] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:running'))
    persisted = callRow('c1', 'passed')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:passed'))
  })

  it('a row broadcast for the open mission shows at once, without a read', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    const reads = vi.mocked(agentApi.getAgentConversation).mock.calls.length
    await act(async () => {
      wsHandler?.({ type: 'agent_system_row', conversationId: 'c1', messageId: 'call-row', timestamp: '2026-12-19T10:00:00.000Z', ...JSON.parse(callRow('c1', 'running').content) })
    })
    expect(screen.getByTestId('system-rows')).toHaveTextContent('mcp-action:running')
    expect(vi.mocked(agentApi.getAgentConversation).mock.calls.length).toBe(reads)
  })
})

describe('revisiting a mission (stale-while-revalidate)', () => {
  const row = (id: string, content: string) => ({ id, conversation_id: 'c1', role: 'assistant' as const, content, created_at: '' })

  it('paints the snapshot of a mission already opened before the fresh read lands, then reconciles', async () => {
    let c1Reads = 0
    let releaseSecondRead!: () => void
    const gate = new Promise<void>((resolve) => { releaseSecondRead = resolve })
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => {
      if (id === 'c2') return { conversation: api.conv2, messages: [] }
      c1Reads++
      if (c1Reads === 2) await gate
      return { conversation: api.conv1, messages: c1Reads === 1 ? [row('a', 'first')] : [row('a', 'first'), row('b', 'fresh')] }
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    await waitFor(() => expect(screen.getByTestId('message-text')).toHaveTextContent('first'))
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c2'))
    // A reply lands while the person is away: it must survive the cached snapshot.
    await act(async () => {
      const turn = turnOf('c1')
      turn.say('arrived while away')
      turn.close()
      turn.done()
    })

    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    // The second read is still in flight and the mission is already on screen.
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
    expect(screen.getByTestId('message-text')).toHaveTextContent('first')
    expect(screen.getByTestId('message-text')).toHaveTextContent('arrived while away')
    await act(async () => { releaseSecondRead() })
    await waitFor(() => expect(screen.getByTestId('message-text')).toHaveTextContent('fresh'))
    expect(c1Reads).toBe(2)
  })

  it('shares one read between concurrent opens of the same mission', async () => {
    let reads = 0
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => {
      reads++
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { conversation: api.conv1, messages: [row('a', 'one')] }
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => {
      fireEvent.click(screen.getByText('select-c1'))
      fireEvent.click(screen.getByText('select-c1'))
    })
    await waitFor(() => expect(screen.getByTestId('message-text')).toHaveTextContent('one'))
    expect(reads).toBe(1)
  })
})

describe('opening a mission whose agent is at work', () => {
  type Read = Awaited<ReturnType<typeof agentApi.getAgentConversation>>
  /** The answer reaches the window, which has not drawn it yet. */
  const answers = async (opening: ReturnType<typeof deferred<Read>>, read: Read): Promise<void> => {
    opening.resolve(read)
    await new Promise((resolve) => { setTimeout(resolve) })
  }

  it('puts what is heard before the mission is drawn in it, and nothing of the one that they leave', async () => {
    const opening = deferred<Read>()
    vi.mocked(agentApi.getAgentConversation).mockImplementation((id) => id === 'c2' ? opening.promise : Promise.resolve({ conversation: api.conv1, messages: [] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await act(async () => {
      await answers(opening, { conversation: api.conv2, messages: [] })
      const left = turnOf('c1', 'turn-1'), open = turnOf('c2', 'turn-2')
      left.say('I look at the cart first.')
      left.close()
      open.say('The letter is written.')
      open.close()
      wsHandler!({ type: 'agent_steered', conversationId: 'c2', queueId: 'phone-q', messageId: 'phone-row', text: 'And send it' })
    })
    expect(screen.getByTestId('message-text').textContent).toBe('The letter is written.|And send it')
  })

  it('leaves nothing of a mission in the new one that takes its place', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    await act(async () => {
      fireEvent.click(screen.getByText('new-mission'))
      const left = turnOf('c1')
      left.say('I look at the cart first.')
      left.close()
    })
    expect(screen.getByTestId('active-id').textContent).toBe('')
    expect(screen.getByTestId('message-text').textContent).toBe('')
  })

  it('reads it again when the connection came up while it was opening', async () => {
    const opening = deferred<Read>()
    const ended: Read = { conversation: api.conv1, messages: [{ id: 'said-now', conversation_id: 'c1', role: 'assistant', content: 'The total is right now.', core_turn_id: 'turn-1', created_at: '2026-12-01T10:00:01.000Z' }], live: { isStreaming: false, streamingText: '', turn: null, background: null } }
    vi.mocked(agentApi.getAgentConversation).mockReturnValueOnce(opening.promise).mockResolvedValue(ended)
    wsConnectionStatus = 'connecting'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    wsConnectionStatus = 'connected'
    await act(async () => { view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>) })
    // The turn ended after this was asked for and before there was a connection to hear it.
    await act(async () => { await answers(opening, { conversation: api.conv1, messages: [], live: saying('The total ') }) })
    expect(screen.getByTestId('message-text').textContent).toBe('The total is right now.')
    expect(screen.getByTestId('streaming')).toHaveTextContent('false')
  })
})

describe('a turn that fails', () => {
  const open = async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
  }
  const shown = () => screen.getByTestId('message-text').textContent
  const failure = (more: Record<string, unknown>) => ({ type: 'agent_error', conversationId: 'c1', error: 'Not logged in · Please run /login', code: 'signed_out', provider: 'claude', timestamp: new Date(Date.now() + 1_000).toISOString(), ...more })

  it('leaves nothing of what was being written when it was the error of the provider, and says no more than its row or its card', async () => {
    await open()
    const turn = turnOf('c1')
    act(() => { turn.say('API Error: 529 Overloaded.') })
    expect(screen.getByTestId('stream-text').textContent).toBe('API Error: 529 Overloaded.')
    act(() => { turn.withdraw() })
    expect(screen.getByTestId('stream-text').textContent).toBe('')
    act(() => { wsHandler!(failure({ stored: true })) })
    act(() => { wsHandler!(failure({ code: 'limit', card: true })) })
    expect(shown()).toBe('')
    expect(screen.getByTestId('streaming')).toHaveTextContent('false')
  })

  it('that left no row is told here as its row would, and never by the agent', async () => {
    await open()
    act(() => { wsHandler!(failure({})) })
    expect(JSON.parse(shown()!)).toEqual({ kind: 'turn-end', turnId: '', status: 'failed', code: 'signed_out', provider: 'claude', detail: 'Not logged in · Please run /login' })
    expect(screen.queryByText(/⚠️/)).toBeNull()
  })

  it('is told in a notice by its reason, and by the words of the provider only when nothing more is known', () => {
    expect(describeAgentErrorToast(failure({}))).toEqual({ title: 'Claude asks you to sign in' })
    expect(describeAgentErrorToast({ error: 'It broke', code: 'other', provider: 'claude' })).toEqual({ title: 'The agent turn failed.', detail: 'It broke' })
    expect(describeAgentErrorToast({ error: 'It broke' })).toEqual({ title: 'The agent turn failed.', detail: 'It broke' })
    expect(describeAgentErrorToast({})).toEqual({ title: 'The agent turn failed.' })
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('mission archive scope state', () => {
  it.each(['active', 'archived', 'all', 'corrupt'])('validates persisted %s scope', async (stored) => {
    localStorage.setItem('specrails-desktop:missionArchiveScope', stored)
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    const expected = stored === 'corrupt' ? 'active' : stored
    expect(screen.getByTestId('archive-scope').textContent).toBe(expected)
    await waitFor(() => expect(agentApi.listAgentConversations).toHaveBeenCalledWith({ archiveScope: expected }))
  })

  it('defaults to Active and persists scope switches', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    expect(screen.getByTestId('archive-scope').textContent).toBe('active')
    fireEvent.click(screen.getByText('scope-archived'))
    await waitFor(() => expect(agentApi.listAgentConversations).toHaveBeenCalledWith({ archiveScope: 'archived' }))
    expect(localStorage.getItem('specrails-desktop:missionArchiveScope')).toBe('archived')
    fireEvent.click(screen.getByText('scope-all'))
    expect(localStorage.getItem('specrails-desktop:missionArchiveScope')).toBe('all')
  })

  it('survives storage read and write failures', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    try {
      render(<AgentChatProvider><Harness /></AgentChatProvider>)
      expect(screen.getByTestId('archive-scope').textContent).toBe('active')
      fireEvent.click(screen.getByText('scope-all'))
      await waitFor(() => expect(screen.getByTestId('archive-scope').textContent).toBe('all'))
    } finally { get.mockRestore(); set.mockRestore() }
  })

  it('distinguishes an uncached loading scope from a successful empty scope', async () => {
    const request = deferred<agentApi.AgentConversation[]>()
    vi.mocked(agentApi.listAgentConversations).mockReturnValue(request.promise)
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('list-loading').textContent).toBe('true'))
    await act(async () => { request.resolve([]) })
    expect(screen.getByTestId('list-loading').textContent).toBe('false')
    expect(screen.getByTestId('conversation-ids').textContent).toBe('')
  })

  it('reuses cached scopes immediately and ignores out-of-order responses', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    const archived = deferred<agentApi.AgentConversation[]>()
    const active = deferred<agentApi.AgentConversation[]>()
    vi.mocked(agentApi.listAgentConversations).mockImplementation(({ archiveScope } = {}) => archiveScope === 'archived' ? archived.promise : active.promise)
    fireEvent.click(screen.getByText('scope-archived'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('')
    fireEvent.click(screen.getByText('scope-active'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2')
    await act(async () => { active.resolve([api.conv2]); archived.resolve([{ ...api.conv1, archivedAt: 'stamp' }]) })
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c2')
  })

  it('retains useful cached rows and exposes a failed refresh', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    vi.mocked(agentApi.listAgentConversations).mockRejectedValue(new Error('offline'))
    fireEvent.click(screen.getByText('refresh-list'))
    await waitFor(() => expect(screen.getByTestId('list-error').textContent).toBe('offline'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2')
  })

  it('preserves favorites absent from scoped or limited lists', async () => {
    serverFavorites = ['c1', 'omitted']
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv2])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c2'))
    fireEvent.click(screen.getByText('scope-archived'))
    await waitFor(() => expect(screen.getByTestId('list-loading').textContent).toBe('false'))
    expect(screen.getByTestId('favorites').textContent).toBe('c1,omitted')
  })
})

describe('mission archive mutations', () => {
  it('commits only after success and ignores pre-mutation list responses', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    const mutation = deferred<agentApi.AgentConversation>()
    const oldList = deferred<agentApi.AgentConversation[]>()
    vi.mocked(agentApi.archiveAgentConversation).mockReturnValue(mutation.promise)
    vi.mocked(agentApi.listAgentConversations).mockReturnValueOnce(oldList.promise).mockResolvedValue([api.conv2])
    fireEvent.click(screen.getByText('refresh-list'))
    fireEvent.click(screen.getByText('archive-c1'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2')
    await act(async () => { mutation.resolve({ ...api.conv1, archivedAt: 'stamp' }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c2'))
    await act(async () => { oldList.resolve([api.conv1, api.conv2]) })
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c2')
  })

  it('preserves selection, history and favorites when archive is refused', async () => {
    serverFavorites = ['c1']
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [{ id: 'm', conversation_id: 'c1', role: 'user', content: 'keep me', created_at: '' }] })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('message-text').textContent).toBe('keep me'))
    vi.mocked(agentApi.archiveAgentConversation).mockRejectedValue(new Error('MISSION_LIVE'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(screen.getByTestId('apply-result').textContent).toBe('archive-failed'))
    expect(screen.getByTestId('active-id').textContent).toBe('c1')
    expect(screen.getByTestId('message-text').textContent).toBe('keep me')
    expect(screen.getByTestId('favorites').textContent).toBe('c1')
    expect(missionWindowsMock.discard).not.toHaveBeenCalled()
  })

  it.each([
    ['next', [api.conv1, api.conv2], 'c2'],
    ['previous', [api.conv2, api.conv1], 'c2'],
    ['empty', [api.conv1], ''],
  ] as const)('selects the %s active neighbor after archiving the open mission', async (_case, list, expected) => {
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([...list])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue(list.filter((c) => c.id !== 'c1'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe(expected))
  })

  it.each([false, true])('[spec:mission-archive/mission-archive-row-actions] skips a concurrently archived neighbor (another active: %s)', async (anotherActive) => {
    const third = { ...api.conv2, id: 'c3' }
    let rows = [api.conv1, api.conv2, ...(anotherActive ? [third] : [])]
    vi.mocked(agentApi.listAgentConversations).mockImplementation(async () => [...rows])
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({
      conversation: id === 'c3' ? third : id === 'c2' ? api.conv2 : api.conv1, messages: [],
    }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    const first = deferred<agentApi.AgentConversation>()
    const second = deferred<agentApi.AgentConversation>()
    vi.mocked(agentApi.archiveAgentConversation).mockImplementation((id) => id === 'c1' ? first.promise : second.promise)
    fireEvent.click(screen.getByText('archive-c1'))
    fireEvent.click(screen.getByText('archive-c2'))
    rows = rows.filter((row) => row.id !== 'c2')
    await act(async () => { second.resolve({ ...api.conv2, archivedAt: 'stamp' }) })
    rows = rows.filter((row) => row.id !== 'c1')
    await act(async () => { first.resolve({ ...api.conv1, archivedAt: 'stamp' }) })
    expect(screen.getByTestId('active-id').textContent).toBe(anotherActive ? 'c3' : '')
    expect(agentApi.getAgentConversation).not.toHaveBeenCalledWith('c2')
    expect(screen.getByTestId('apply-result').textContent).toBe('')
  })

  it('[spec:mission-archive/mission-archive-row-actions] retains archive success and refreshes when the neighbor snapshot fails', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    vi.mocked(agentApi.getAgentConversation).mockRejectedValue(new Error('neighbor offline'))
    vi.mocked(agentApi.listAgentConversations).mockClear().mockResolvedValue([api.conv2])
    await act(async () => { fireEvent.click(screen.getByText('archive-c1')) })
    expect(screen.getByTestId('active-id').textContent).toBe('')
    expect(screen.getByTestId('apply-result').textContent).toBe('')
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c2')
    expect(agentApi.listAgentConversations).toHaveBeenCalledWith({ archiveScope: 'active' })
  })

  it('loads Active to find a neighbor when archiving from Archived or All', async () => {
    localStorage.setItem('specrails-desktop:missionArchiveScope', 'all')
    vi.mocked(agentApi.listAgentConversations).mockImplementation(async ({ archiveScope } = {}) => archiveScope === 'active' ? [api.conv2] : [api.conv1])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c2'))
  })

  it('does not reopen a stale active snapshot after archive and restore', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    const oldSnapshot = deferred<agentApi.AgentConversationSnapshot>()
    vi.mocked(agentApi.getAgentConversation).mockReturnValueOnce(oldSnapshot.promise)
    fireEvent.click(screen.getByText('select-c1'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(agentApi.archiveAgentConversation).toHaveBeenCalledOnce())
    await act(async () => { oldSnapshot.resolve({ conversation: api.conv1, messages: [] }) })
    expect(screen.getByTestId('active-id').textContent).toBe('')
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: { ...api.conv1, archivedAt: 'stamp' }, messages: [] })
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-archived').textContent).toBe('true'))
    const restore = deferred<agentApi.AgentConversation>()
    vi.mocked(agentApi.unarchiveAgentConversation).mockReturnValue(restore.promise)
    fireEvent.click(screen.getByText('unarchive-c1'))
    expect(screen.getByTestId('active-archived').textContent).toBe('true')
    await act(async () => { restore.resolve(api.conv1) })
    expect(screen.getByTestId('active-archived').textContent).toBe('false')
  })

  it('archives, switches scope, reads history, refuses send and restores through the real provider', async () => {
    let mission = { ...api.conv1 }
    serverFavorites = ['c1']
    const history = [{ id: 'm', conversation_id: 'c1', role: 'user' as const, content: 'preserved history', created_at: '' }]
    vi.mocked(agentApi.listAgentConversations).mockImplementation(async ({ archiveScope = 'active' } = {}) => archiveScope === 'all' || (archiveScope === 'archived') === Boolean(mission.archivedAt) ? [mission] : [])
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: mission, messages: history }))
    vi.mocked(agentApi.archiveAgentConversation).mockImplementation(async () => { mission = { ...mission, archivedAt: 'stamp' }; return mission })
    vi.mocked(agentApi.unarchiveAgentConversation).mockImplementation(async () => { mission = { ...mission, archivedAt: null }; return mission })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('message-text').textContent).toBe('preserved history'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe(''))
    fireEvent.click(screen.getByText('scope-archived'))
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1'))
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-archived').textContent).toBe('true'))
    expect(screen.getByTestId('message-text').textContent).toBe('preserved history')
    fireEvent.click(screen.getByText('send'))
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('unarchive-c1'))
    await waitFor(() => expect(screen.getByTestId('active-archived').textContent).toBe('false'))
    fireEvent.click(screen.getByText('send'))
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledOnce())
    expect(screen.getByTestId('favorites').textContent).toBe('c1')
    fireEvent.click(screen.getByText('scope-active'))
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1'))
  })
})

describe('archive cache failure boundaries', () => {
  it('keeps a successful archive successful when the Active fallback cannot load', async () => {
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv1])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    fireEvent.click(screen.getByText('select-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    vi.mocked(agentApi.listAgentConversations).mockRejectedValue(new Error('offline'))
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe(''))
    expect(screen.getByTestId('apply-result').textContent).toBe('')
  })

  it('preserves equal-activity ordering in All while an archive refresh is pending', async () => {
    localStorage.setItem('specrails-desktop:missionArchiveScope', 'all')
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    const refresh = deferred<agentApi.AgentConversation[]>()
    vi.mocked(agentApi.listAgentConversations).mockReturnValue(refresh.promise)
    fireEvent.click(screen.getByText('archive-c1'))
    await waitFor(() => expect(agentApi.archiveAgentConversation).toHaveBeenCalledOnce())
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2')
    await act(async () => { refresh.resolve([{ ...api.conv1, archivedAt: 'stamp' }, api.conv2]) })
  })

  it('does not revive a deleted archived mission from a cached scope', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c1,c2'))
    fireEvent.click(screen.getByText('scope-all'))
    await waitFor(() => expect(screen.getByTestId('list-loading').textContent).toBe('false'))
    fireEvent.click(screen.getByText('delete-c1'))
    await waitFor(() => expect(screen.getByTestId('conversation-ids').textContent).toBe('c2'))
    const refresh = deferred<agentApi.AgentConversation[]>()
    vi.mocked(agentApi.listAgentConversations).mockReturnValue(refresh.promise)
    fireEvent.click(screen.getByText('scope-active'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c2')
    fireEvent.click(screen.getByText('scope-all'))
    expect(screen.getByTestId('conversation-ids').textContent).toBe('c2')
    await act(async () => { refresh.resolve([api.conv2]) })
  })
})
