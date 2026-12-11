import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MOBILE_FLOWS_CHANGED_EVENT } from '../lib/mobile-flows-api'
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
let wsConnectionStatus: 'connected' | 'disconnected' = 'connected'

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
    tier_level: 0 as const,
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
    tier_level: 0 as const,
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

import * as agentApi from '../lib/agent-api'
import type { AgentPrDecisionEnvelope } from '../lib/agent-api'
import { AgentChatProvider, useAgentChat } from './AgentChatContext'
import { useActiveLive } from '../hooks/useAgentLive'

const prEnvelope = (over: Partial<AgentPrDecisionEnvelope> = {}): AgentPrDecisionEnvelope => ({
  kind: 'pr_decision', prDeliveryId: 'd1', railIndex: 0, projectId: 'p1', baseBranch: 'main', ticketIds: [1],
  decision: 'on_review', prUrl: null, prNumber: null, prState: 'none', branch: null, runIds: [], ...over,
})

const prMessage = (
  conversationId: string,
  envelope: AgentPrDecisionEnvelope = prEnvelope(),
  id = `msg-${conversationId}-${envelope.prDeliveryId}`,
) => ({
  id, conversation_id: conversationId, role: 'system' as const,
  content: JSON.stringify(envelope), created_at: '',
})

function setDocumentVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => value,
  })
}

function Harness() {
  const agentChat = useAgentChat()
  const live = useActiveLive()
  const [applyResult, setApplyResult] = useState('')
  return (
    <div>
      <button onClick={() => agentChat.builderMode.enter()}>enter-builder</button>
      <span data-testid="builder-active">{String(agentChat.builderMode.active)}</span>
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
      <span data-testid="pr-deliveries">{agentChat.messages.flatMap((message) => {
        const envelope = message.role === 'system' ? agentApi.parsePrDecisionEnvelope(message.content) : null
        return envelope ? [`${envelope.prDeliveryId}:${envelope.decision}`] : []
      }).join(',')}</span>
      <span data-testid="apply-result">{applyResult}</span>
      <span data-testid="streaming">{String(live.isStreaming)}</span>
      <span data-testid="stream-text">{live.streamingText}</span>
      <span data-testid="pending-inputs">{JSON.stringify(live.queued)}</span>
      <span data-testid="transcript-data">{JSON.stringify(agentChat.messages)}</span>
      <span data-testid="live-tools">{JSON.stringify(live.liveTools)}</span>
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
      <button onClick={() => void agentChat.send('hello')}>send</button>
      <button onClick={() => void agentChat.send('deleted input', { queueId: 'removed-input' })}>retry-removed</button>
      <button onClick={() => void agentChat.steerQueuedMessage('selected-input')}>steer-selected</button>
      <button onClick={() => void agentChat.removeQueuedMessage('selected-input')}>remove-selected</button>
      <button onClick={() => void agentChat.selectConversation('c1')}>select-c1</button>
      <button onClick={() => void agentChat.selectConversation('c2')}>select-c2</button>
      <button onClick={() => setApplyResult(agentChat.applyPrDecisionSnapshot(prEnvelope({ decision: 'pr_draft' })))}>apply-d1</button>
      <button onClick={() => setApplyResult(agentChat.applyPrDecisionSnapshot(prEnvelope({
        prDeliveryId: 'generation-a', decision: 'pr_ready', prUrl: 'https://github.com/o/r/pull/7',
        prState: 'pr-created', branch: 'feat/a',
      })))}>apply-a-late</button>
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
  it('[spec:builder-mode-agent-panel/mission-arrival-preserves-active-builder] keeps the Builder visible when project creation announces its placeholder mission', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('enter-builder')) })
    expect(screen.getByTestId('builder-active')).toHaveTextContent('true')
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv1, id: 'placeholder' }])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'placeholder', openOnArrival: true }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('placeholder'))
    expect(screen.getByTestId('builder-active')).toHaveTextContent('true')
    expect(screen.getByTestId('active-id')).not.toHaveTextContent('placeholder')
    expect(agentApi.getAgentConversation).not.toHaveBeenCalledWith('placeholder')
  })

  it('refreshes remotely created missions without changing the active conversation', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'mobile-new' }, api.conv1])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'mobile-new' }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('mobile-new'))
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
  })
  it('opens a blueprint placeholder conversation on arrival (openOnArrival)', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'placeholder' }, api.conv1])
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => ({ conversation: { ...api.conv2, id }, messages: [] }))
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'placeholder', openOnArrival: true }) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('placeholder'))
  })
  it('does not open the conversation when openOnArrival is absent', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'other' }, api.conv1])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'other' }) })
    await waitFor(() => expect(screen.getByTestId('conversation-ids')).toHaveTextContent('other'))
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
  })
  it('does not open the placeholder in a secondary window', async () => {
    missionWindowsMock.secondary = true
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([{ ...api.conv2, id: 'placeholder' }, api.conv1])
    await act(async () => { wsHandler!({ type: 'agent_conversation_created', conversationId: 'placeholder', openOnArrival: true }) })
    await waitFor(() => expect(agentApi.listAgentConversations).toHaveBeenCalled())
    expect(screen.getByTestId('active-id')).not.toHaveTextContent('placeholder')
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

describe('AgentChatContext draft provider follows the machine', () => {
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
  it('updates queued receipts without changing stream, tools, order or other messages and carries early receipts into delivery', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'Working' })
      wsHandler!({ type: 'agent_tool', conversationId: 'c1', tool: 'Read', toolId: 'read-1' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'other', text: 'Other', deliveryMode: 'queue' })
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'received' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'receipt-input', text: 'Correction', deliveryMode: 'steer', attachmentIds: ['a1'] })
    })
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toMatchObject([{ queueId: 'other' }, { queueId: 'receipt-input', deliveryReceipt: 'received', attachmentIds: ['a1'] }])
    await act(async () => {
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'read' })
      wsHandler!({ type: 'agent_input_receipt', conversationId: 'c1', queueId: 'receipt-input', receipt: 'received' })
    })
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Working')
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
      wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'Continuing' })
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
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [], pendingMessages: [pending], live: { isStreaming: true, streamingText: 'Current work' } })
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

  it.each([false, true])('removed idle retries undo only their own optimistic busy state (new output=%s)', async (newOutput) => {
    let finish!: (result: agentApi.AgentSendResponse) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    fireEvent.click(screen.getByText('retry-removed'))
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    await act(async () => {
      if (newOutput) wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'Concurrent active turn' })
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
      wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'Working' })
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

  it('settles an unconfirmed native input without replay, losing metadata or clearing other pending inputs and tools', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const contextRefs = [{ kind: 'file' as const, id: 'src/api.ts', token: '@src/api.ts', scope: { projectId: 'p1', repositoryId: 'api' } }]
    const other = { queueId: 'still-pending', text: 'Also update the tests', attachmentIds: ['other-file'], deliveryMode: 'steer' as const }
    const settled = {
      type: 'agent_steered', conversationId: 'c1', queueId: 'uncertain-input', messageId: 'uncertain-user',
      text: 'Use this contract', attachmentIds: ['contract-file'], contextRefs, deliveryStatus: 'interrupted',
      timestamp: '2026-09-05T20:00:00Z',
      assistantSegment: { id: 'uncertain-segment', content: 'Inspecting the current contract', created_at: '2026-09-05T19:59:59Z' },
    }
    await act(async () => {
      wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: settled.assistantSegment.content })
      wsHandler!({ type: 'agent_tool', conversationId: 'c1', tool: 'Read', toolId: 'live-read' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: settled.queueId, text: settled.text, contextRefs, attachmentIds: settled.attachmentIds })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', ...other })
      wsHandler!(settled)
    })
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(screen.getByTestId('stream-text').textContent).toBe('')
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([other])
    let rows = JSON.parse(screen.getByTestId('transcript-data').textContent!)
    expect(rows.map((row: agentApi.AgentMessage) => row.content)).toEqual(['Inspecting the current contract', 'Use this contract'])
    expect(rows[1]).toMatchObject({ id: 'uncertain-user', delivery_status: 'interrupted', attachment_ids: ['contract-file'], context_refs: contextRefs })
    await act(async () => {
      wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'Read complete' })
      wsHandler!({ type: 'agent_tool_result', conversationId: 'c1', toolId: 'live-read', output: 'Original tool result' })
      wsHandler!(settled)
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: settled.queueId, text: 'Delayed admission echo' })
    })
    rows = JSON.parse(screen.getByTestId('transcript-data').textContent!)
    expect(rows).toHaveLength(2)
    expect(rows[1].delivery_status).toBe('interrupted')
    expect(screen.getByTestId('stream-text')).toHaveTextContent('Read complete')
    expect(screen.getByTestId('live-tools')).toHaveTextContent('Original tool result')
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual([other])
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('shows a card decision taken on the phone without reloading the mission', async () => {
    const message = { id: 'm1', conversation_id: 'c1', role: 'assistant' as const, content: 'Launch?', created_at: '' }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [message], pendingMessages: [], live: { isStreaming: false, streamingText: '' } })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const intents = [{ kind: 'rail-launch', proposalIndex: 0, status: 'launched', at: 'now', railIndex: 1 }]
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
    const segment = { id: 'persisted-segment', conversation_id: 'c1', role: 'assistant' as const, content: 'Persisted output', created_at: '' }
    const user = { id: 'persisted-uncertain', conversation_id: 'c1', role: 'user' as const, content: 'Unconfirmed correction', delivery_status: 'interrupted' as const, attachment_ids: ['saved-file'], context_refs: [{ kind: 'spec' as const, id: '12', token: '#12' }], created_at: '' }
    const pending = { queueId: 'newer-input', text: 'Next correction', attachmentIds: ['next-file'], deliveryMode: 'steer' as const }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [segment, user], pendingMessages: [pending], live: { isStreaming: true, streamingText: 'Newer streamed output' } })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: 'old-input', messageId: user.id, text: user.content, deliveryStatus: 'interrupted', assistantSegment: { id: segment.id, content: segment.content, created_at: '' } })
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
    vi.mocked(agentApi.getAgentActiveTurns).mockResolvedValue({ snapshotVersion: 20, capturedAt: new Date().toISOString(), turns: [{ conversationId: 'c1', startedAt: '', streamingText: 'Still working', pendingMessages: pending }] })
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('stream-text')).toHaveTextContent('Still working'))
    expect(JSON.parse(screen.getByTestId('pending-inputs').textContent!)).toEqual(pending)
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('refreshes persisted cards after project recovery while preserving the current live turn', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c1'))
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    const listCalls = vi.mocked(agentApi.listAgentConversations).mock.calls.length
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [prMessage('c1', prEnvelope({ decision: 'pr_draft' }))],
    })
    await act(async () => { wsHandler?.({ type: 'desktop.project_recovered', projectId: 'p1' }) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_draft'))
    expect(agentApi.listAgentConversations).toHaveBeenCalledTimes(listCalls + 1)
    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1)
  })

  it('settles an optimistic turn absent from the server snapshot without retrying it', async () => {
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
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)

    await waitFor(() => expect(screen.getByTestId('streaming')).toHaveTextContent('false'))
    expect(screen.getByTestId('message-text')).toHaveTextContent('was interrupted')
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

    await act(async () => { wsHandler!({ type: 'agent_stream', conversationId: 'c2', delta: 'working' }) })

    expect(screen.getByTestId('unread-ids').textContent).toBe('c2')
  })

  it('marks active hidden-document output unread until visibility returns', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))

    setDocumentVisibility('hidden')
    await act(async () => { wsHandler!({ type: 'agent_stream', conversationId: 'c1', delta: 'hidden work' }) })
    expect(screen.getByTestId('unread-ids').textContent).toBe('c1')

    setDocumentVisibility('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })

    expect(screen.getByTestId('unread-ids').textContent).toBe('')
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
    await act(async () => { wsHandler!({ type: 'agent_stream', conversationId: 'c2', delta: 'background' }) })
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
  it('marks a background conversation whose delivery waits for a decision, and clears it once decided', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('active-id').textContent).toBe('c1'))
    const ws = (decision: string) => ({ type: 'agent_pr_decision', conversationId: 'c2', kind: 'pr_decision', prDeliveryId: 'd9', railIndex: 0, projectId: 'p1', baseBranch: 'main', ticketIds: [3], decision, prUrl: null, prNumber: null, prState: 'none', branch: null, runIds: [] })
    await act(async () => { wsHandler!(ws('building')) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('')
    await act(async () => { wsHandler!(ws('on_review')) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('c2')
    expect(screen.getByTestId('attention-kinds').textContent).toBe('c2=decision')
    await act(async () => { wsHandler!(ws('discarded')) })
    expect(screen.getByTestId('attention-ids').textContent).toBe('')
  })

  it('the open conversation’s own rows decide its mark', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [{ id: 's1', conversation_id: 'c1', role: 'system', created_at: '', content: JSON.stringify({ kind: 'pr_decision', prDeliveryId: 'd1', railIndex: 0, projectId: 'p1', baseBranch: 'main', ticketIds: [3], decision: 'implementation_failed', prUrl: null, prNumber: null, prState: 'none', branch: null, runIds: [] }) }],
    } as never)
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('attention-ids').textContent).toBe('c1'))
    // A failed run is told apart from a waiting decision.
    expect(screen.getByTestId('attention-kinds').textContent).toBe('c1=failed')
  })
})

describe('AgentChatContext authoritative PR snapshots', () => {
  it('updates an authoritative snapshot when its delivery still belongs to the active thread', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages: [prMessage('c1')] })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))
    await act(async () => { fireEvent.click(screen.getByText('apply-d1')) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_draft')
    expect(screen.getByTestId('apply-result')).toHaveTextContent('accepted')
  })

  it('orders same-delivery WS snapshots by updatedAt and keeps a conflicting tie fail-safe', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [prMessage('c1', prEnvelope({
        decision: 'pr_draft', updatedAt: '2026-07-10 12:00:02',
        prUrl: 'https://github.com/o/r/pull/4', prState: 'pr-created',
      }))],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_draft'))

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({ decision: 'on_review', updatedAt: '2026-07-10 12:00:01' }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_draft')

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({ decision: 'pr_failed', updatedAt: '2026-07-10 12:00:02' }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_draft')

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({ decision: 'pr_ready', updatedAt: '2026-07-10 12:00:03', prState: 'pr-created' }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_ready')
  })

  it('projects an older rail generation out when a newer createdAt generation arrives without coexistence', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [prMessage('c1', prEnvelope({
        prDeliveryId: 'generation-a', decision: 'pr_failed',
        createdAt: '2026-07-10 12:00:01', updatedAt: '2026-07-10 12:00:01',
      }), 'msg-a')],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:pr_failed'))

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-b', decision: 'building',
        createdAt: '2026-07-10 12:00:02', updatedAt: '2026-07-10 12:00:02',
      }),
    }) })

    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:superseded,generation-b:building')
    expect(screen.getByTestId('pr-deliveries')).not.toHaveTextContent('generation-a:pr_failed')

    // Even a later-arriving payload cannot revive A: generation creation time
    // is immutable and B has already made A terminal in this view.
    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'pr_ready',
        createdAt: '2026-07-10 12:00:01', updatedAt: '2026-07-10 12:00:03',
      }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:superseded,generation-b:building')
  })

  it('accepts persisted A-from-B rollback evidence, terminalizes B, and rejects stale lineage replays', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [prMessage('c1', prEnvelope({
        prDeliveryId: 'generation-a', decision: 'on_review',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:01.000Z',
      }), 'msg-a')],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:on_review'))

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-b', decision: 'building', supersedesDeliveryId: 'generation-a',
        createdAt: '2026-07-10T12:00:02.000Z', updatedAt: '2026-07-10T12:00:02.000Z',
      }),
    }) })
    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-b', decision: 'discarded', supersedesDeliveryId: 'generation-a',
        createdAt: '2026-07-10T12:00:02.000Z', updatedAt: '2026-07-10T12:00:03.000Z',
      }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:superseded,generation-b:discarded')

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'on_review', restoredFromDeliveryId: 'generation-b',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:04.000Z',
      }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('generation-a:on_review,generation-b:discarded')

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-c', decision: 'building', supersedesDeliveryId: 'generation-a',
        createdAt: '2026-07-10T12:00:06.000Z', updatedAt: '2026-07-10T12:00:06.000Z',
      }),
    }) })
    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'on_review', restoredFromDeliveryId: 'generation-b',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:07.000Z',
      }),
    }) })
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-a:superseded,generation-b:discarded,generation-c:building',
    )
  })

  it('focus hydration can restore A from persisted B rollback lineage', async () => {
    const supersededA = prMessage('c1', prEnvelope({
      prDeliveryId: 'generation-a', decision: 'superseded',
      createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:02.000Z',
    }), 'msg-a')
    const failedB = prMessage('c1', prEnvelope({
      prDeliveryId: 'generation-b', decision: 'discarded', supersedesDeliveryId: 'generation-a',
      createdAt: '2026-07-10T12:00:02.000Z', updatedAt: '2026-07-10T12:00:03.000Z',
    }), 'msg-b')
    const restoredA = prMessage('c1', prEnvelope({
      prDeliveryId: 'generation-a', decision: 'on_review', restoredFromDeliveryId: 'generation-b',
      createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:04.000Z',
    }), 'msg-a')
    vi.mocked(agentApi.getAgentConversation)
      .mockResolvedValueOnce({ conversation: api.conv1, messages: [supersededA, failedB] })
      .mockResolvedValueOnce({ conversation: api.conv1, messages: [restoredA, failedB] })

    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-a:superseded,generation-b:discarded',
    ))

    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-a:on_review,generation-b:discarded',
    ))
  })

  it('consumes an explicit A-from-B rollback only once after restored A terminalizes', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv1,
      messages: [prMessage('c1', prEnvelope({
        prDeliveryId: 'generation-a', decision: 'superseded',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:02.000Z',
      }), 'msg-a')],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-b', decision: 'discarded', supersedesDeliveryId: 'generation-a',
        createdAt: '2026-07-10T12:00:02.000Z', updatedAt: '2026-07-10T12:00:03.000Z',
      }),
    }) })
    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'on_review', restoredFromDeliveryId: 'generation-b',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:04.000Z',
      }),
    }) })
    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'completed', restoredFromDeliveryId: 'generation-b',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:05.000Z',
      }),
    }) })

    await act(async () => { wsHandler!({
      type: 'agent_pr_decision', conversationId: 'c1',
      ...prEnvelope({
        prDeliveryId: 'generation-a', decision: 'on_review', restoredFromDeliveryId: 'generation-b',
        createdAt: '2026-07-10T12:00:01.000Z', updatedAt: '2026-07-10T12:00:06.000Z',
      }),
    }) })

    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-a:completed,generation-b:discarded',
    )
  })

  it('rejects a delayed HTTP snapshot for A after B superseded it', async () => {
    const messages = [
      prMessage('c1', prEnvelope({
        prDeliveryId: 'generation-c', decision: 'building', supersedesDeliveryId: 'generation-b',
      }), 'msg-c'),
      // Deliberately out of order and still actionable in persisted history:
      // lineage, not row position or A's own decision, makes A stale.
      prMessage('c1', prEnvelope({ prDeliveryId: 'generation-a', decision: 'pr_failed' }), 'msg-a'),
      prMessage('c1', prEnvelope({
        prDeliveryId: 'generation-b', decision: 'superseded', supersedesDeliveryId: 'generation-a',
      }), 'msg-b'),
    ]
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv1, messages })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-c:building,generation-a:pr_failed,generation-b:superseded',
    ))

    await act(async () => { fireEvent.click(screen.getByText('apply-a-late')) })

    expect(screen.getByTestId('apply-result')).toHaveTextContent('stale')
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent(
      'generation-c:building,generation-a:pr_failed,generation-b:superseded',
    )
  })

  it('keeps the fresh C1 card when an older focus hydration resolves after C1→C2→C1', async () => {
    let c1Calls = 0
    let resolveStaleHydration!: (value: { conversation: typeof api.conv1; messages: ReturnType<typeof prMessage>[] }) => void
    const staleHydration = new Promise<{ conversation: typeof api.conv1; messages: ReturnType<typeof prMessage>[] }>(
      (resolve) => { resolveStaleHydration = resolve },
    )
    const initial = prMessage('c1', prEnvelope({ decision: 'on_review' }), 'initial')
    const stale = prMessage('c1', prEnvelope({ decision: 'pr_failed' }), 'stale')
    const fresh = prMessage('c1', prEnvelope({
      decision: 'pr_ready', prUrl: 'https://github.com/o/r/pull/9', prState: 'pr-created', branch: 'feat/fresh',
    }), 'fresh')
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => {
      if (id === 'c2') return { conversation: api.conv2, messages: [] }
      c1Calls++
      if (c1Calls === 1) return { conversation: api.conv1, messages: [initial] }
      if (c1Calls === 2) return staleHydration
      return { conversation: api.conv1, messages: [fresh] }
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))

    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(c1Calls).toBe(2))
    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c2'))
    await act(async () => { fireEvent.click(screen.getByText('select-c1')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_ready'))

    await act(async () => { resolveStaleHydration({ conversation: api.conv1, messages: [stale] }) })

    expect(screen.getByTestId('active-id')).toHaveTextContent('c1')
    expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:pr_ready')
    expect(screen.getByTestId('pr-deliveries')).not.toHaveTextContent('d1:pr_failed')
  })

  it('does not append conversation A delivery into B when the action resolves after a switch', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => ({
      conversation: id === 'c2' ? api.conv2 : api.conv1,
      messages: id === 'c2' ? [] : [prMessage('c1')],
    }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))

    await act(async () => { fireEvent.click(screen.getByText('select-c2')) })
    await waitFor(() => expect(screen.getByTestId('active-id')).toHaveTextContent('c2'))
    expect(screen.getByTestId('pr-deliveries').textContent).toBe('')

    await act(async () => { fireEvent.click(screen.getByText('apply-d1')) })
    expect(screen.getByTestId('active-id')).toHaveTextContent('c2')
    expect(screen.getByTestId('pr-deliveries').textContent).toBe('')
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

describe('self-healing mission cards (missed broadcasts)', () => {
  const building = prMessage('c1', prEnvelope({ decision: 'building', updatedAt: '2026-10-22T19:34:21.000Z' }), 'card')
  const settled = prMessage('c1', prEnvelope({ decision: 'on_review', updatedAt: '2026-10-22T19:42:38.429Z' }), 'card')

  it('a missed card broadcast heals on reconnect', async () => {
    let persisted = building
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: api.conv1, messages: [persisted] }))
    wsConnectionStatus = 'disconnected'
    const view = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:building'))
    persisted = settled // settled server-side while the socket was down: no broadcast reached us
    wsConnectionStatus = 'connected'
    view.rerender(<AgentChatProvider><Harness /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))
  })

  it('a missed card broadcast heals when the window becomes visible again', async () => {
    let persisted = building
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: api.conv1, messages: [persisted] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:building'))
    persisted = settled
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))
  })

  it('a rail.pr_state that disagrees with the card re-reads the cards; a matching one does not', async () => {
    let persisted = building
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => ({ conversation: api.conv1, messages: [persisted] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:building'))
    const calls = vi.mocked(agentApi.getAgentConversation).mock.calls.length
    await act(async () => { wsHandler?.({ type: 'rail.pr_state', projectId: 'p1', prDeliveryId: 'd1', decision: 'building' }) })
    await act(async () => { wsHandler?.({ type: 'rail.pr_state', projectId: 'other', prDeliveryId: 'd1', decision: 'on_review' }) })
    expect(vi.mocked(agentApi.getAgentConversation).mock.calls.length).toBe(calls)
    persisted = settled
    await act(async () => { wsHandler?.({ type: 'rail.pr_state', projectId: 'p1', prDeliveryId: 'd1', decision: 'on_review' }) })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))
  })

  it('[spec:mobile-flows/pill] re-emits mobile_flows.changed for the Flows pill', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    const seen: unknown[] = []
    const listener = (event: Event) => seen.push((event as CustomEvent).detail)
    window.addEventListener(MOBILE_FLOWS_CHANGED_EVENT, listener)
    await act(async () => { wsHandler?.({ type: 'mobile_flows.changed', projectId: 'p1', conversationId: 'c1' }) })
    await act(async () => { wsHandler?.({ type: 'mobile_flows.changed' }) })
    window.removeEventListener(MOBILE_FLOWS_CHANGED_EVENT, listener)
    expect(seen).toEqual([{ projectId: 'p1', conversationId: 'c1' }])
  })

  it('keeps a card broadcast that lands while the conversation load is in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => {
      await gate
      return { conversation: api.conv1, messages: [building] }
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    act(() => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.getAgentConversation).toHaveBeenCalled())
    await act(async () => {
      wsHandler?.({ type: 'agent_pr_decision', conversationId: 'c1', ...prEnvelope({ decision: 'on_review', updatedAt: '2026-10-22T19:42:38.429Z' }) })
    })
    await act(async () => { release() })
    await waitFor(() => expect(screen.getByTestId('pr-deliveries')).toHaveTextContent('d1:on_review'))
    expect(screen.getByTestId('pr-deliveries')).not.toHaveTextContent('building')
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
    await act(async () => { wsHandler?.({ type: 'agent_done', conversationId: 'c1', messageId: 'while-away', fullText: 'arrived while away' }) })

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

describe('describeAgentError (known Core turn failures)', () => {
  it('reads the inactivity limits in the person\'s language and keeps unknown server text', async () => {
    const { describeAgentError } = await import('./AgentChatContext')
    expect(describeAgentError({ error: 'Core session turn failed: No provider activity before the inactivity limit' }))
      .toBe('The provider stopped responding for too long, so the turn ended. Send your message again to continue.')
    expect(describeAgentError({ error: 'A tool call produced no provider activity before the tool inactivity limit' }))
      .toBe('A tool ran too long without any provider activity, so the turn ended. Send your message again to continue, or ask the agent to split the step.')
    expect(describeAgentError({ error: 'quota exceeded' })).toBe('quota exceeded')
    expect(describeAgentError({})).toBe('The agent turn failed.')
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
