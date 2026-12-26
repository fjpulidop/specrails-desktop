import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const ws = vi.hoisted(() => ({ handlers: new Map<string, (message: unknown) => void>() }))
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (message: unknown) => void) => { ws.handlers.set(id, fn) },
    unregisterHandler: (id: string) => { ws.handlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [{ id: 'p1', name: 'acme', slug: 'acme', path: '/acme', provider: 'claude' }], activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))
vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: false }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }), Toaster: () => null }))

const conv = { id: 'c1', title: null, provider: 'claude', model: null, session_id: null, pinned_project_id: 'p1', reasoning_effort: null, created_at: '', updated_at: '' }
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [conv]),
    getAgentConversation: vi.fn(async () => ({ conversation: conv, messages: [] })),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
    getAgentModels: vi.fn(async () => ({ models: [{ value: 'sonnet', label: 'Sonnet', default: true }], supportsImageInput: true, efforts: ['low'] })),
    getMissionSubagents: vi.fn(async () => ({ subagents: [], session: null })),
    stopMissionSubagents: vi.fn(async () => ({ stopped: [] })),
  }
})

import * as agentApi from '../../lib/agent-api'
import type { AgentMessage, AgentSubagent } from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentConversationView } from '../AgentConversationView'
import { composerDrafts, __clearComposerDrafts } from '../../lib/agent-composer-drafts'
import { turnEvents } from '../../lib/__tests__/turn-events'
import { MissionExtensionsProvider, type MissionExtensions } from '../../context/MissionExtensionsContext'

const node = (over: Partial<AgentSubagent> = {}): AgentSubagent => ({
  subagentId: 'sa-1', parentId: null, kind: 'background', agentType: 'Explore', description: 'Scan the repo', phase: 'running', reason: null,
  restarts: 0, startedAt: new Date().toISOString(), endedAt: null, usage: null, toolUses: null, durationMs: null, resultSummary: null,
  launchedInTurnId: 'turn-1', ...over,
})
const messages: AgentMessage[] = [
  { id: 'm1', conversation_id: 'c1', role: 'user', content: 'Investigate', created_at: '' },
  { id: 'm2', conversation_id: 'c1', role: 'assistant', content: 'Launched two agents.', created_at: '', core_turn_id: 'turn-1', turn_origin: 'user' },
  { id: 'm3', conversation_id: 'c1', role: 'assistant', content: 'Both agents reported back.', created_at: '', core_turn_id: 'turn-2', turn_origin: 'subagent' },
]

function Harness() {
  const chat = useAgentChat()
  return <div><button onClick={() => void chat.selectConversation('c1')}>select</button><AgentConversationView variant="inline" /></div>
}

/** Something said, in the conversation: it is also said apart, for whoever does not see it. */
const inConversation = (text: string) => within(screen.getByRole('log')).getByText(text)

const emit = (message: unknown) => act(() => { for (const handler of ws.handlers.values()) handler(message) })

async function mount(subagents: AgentSubagent[]) {
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conv, messages })
  vi.mocked(agentApi.getMissionSubagents).mockResolvedValue({ subagents, session: { residentPhase: 'background', processAlive: true, liveSubagents: 1, subagents: [] } })
  render(<AgentChatProvider><Harness /></AgentChatProvider>)
  await act(async () => { fireEvent.click(screen.getByText('select')) })
  await screen.findByText('Launched two agents.')
}

describe('mission conversation with Core sub-agents', () => {
  beforeEach(() => {
    ws.handlers.clear()
    __clearComposerDrafts()
    vi.mocked(fetch).mockImplementation(async (url) => ({ ok: true, status: 200, json: async () => String(url).endsWith('/git') ? { git: false, repositoryId: 'primary-p1' } : {} }) as Response)
  })

  it('anchors the card under the launching message and labels continuation turns', async () => {
    await mount([node(), node({ subagentId: 'sa-2', description: 'Read the docs', phase: 'idle', endedAt: new Date().toISOString() })])
    const card = await screen.findByTestId('agent-subagents-card')
    const launching = screen.getByText('Launched two agents.').closest('[data-mission-message]') as HTMLElement
    expect(launching).toContainElement(card)
    expect(within(card).getAllByTestId('agent-subagent-row')).toHaveLength(2)
    const continuation = screen.getByText('Both agents reported back.').closest('[data-mission-message]') as HTMLElement
    expect(within(continuation).getByTestId('agent-turn-origin')).toHaveTextContent('Continued after background agents')
    // The live agent stops from its own row.
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Stop Scan the repo' })) })
    expect(agentApi.stopMissionSubagents).toHaveBeenCalledWith('c1', ['sa-1'])
  })

  it('says what the agent does on its own after its sub-agents as in any other turn, and applies a deferred change at once', async () => {
    await mount([])
    emit({ type: 'agent_subagent', conversationId: 'c1', subagent: node({ subagentId: 'sa-9', description: 'Live task', launchedInTurnId: 'turn-9' }) })
    expect(await screen.findByText('Live task')).toBeInTheDocument()
    const own = turnEvents(emit, 'c1', 'bg-1', 'subagent')
    emit({ type: 'agent_turn_started', conversationId: 'c1', turnId: 'bg-1', origin: 'subagent', triggeredBy: ['sa-9'], timestamp: new Date().toISOString() })
    expect(screen.getByTestId('agent-activity-chip')).toBeInTheDocument()
    own.say('Reviewing results')
    const said = (await screen.findByText('Reviewing results')).closest('.space-y-1') as HTMLElement
    expect(within(said).getByTestId('agent-turn-origin')).toHaveTextContent('Continued after background agents')
    own.close()
    emit({ type: 'agent_turn_done', conversationId: 'c1', turnId: 'bg-1', origin: 'subagent', status: 'completed' })
    await waitFor(() => expect(screen.queryByTestId('agent-activity-chip')).not.toBeInTheDocument())
    expect(inConversation('Reviewing results').closest('.space-y-1')).toBe(said)
    emit({ type: 'agent_session_updated', conversationId: 'c1', outcome: 'deferred', changes: { model: 'opus' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop agents and apply now' })) })
    expect(agentApi.stopMissionSubagents).toHaveBeenCalledWith('c1', undefined)
  })

  it('tells a sub-agent in its card, not again in the line of what its turn did', async () => {
    await mount([])
    const turn = turnEvents(emit, 'c1', 'turn-7')
    const cards = () => screen.queryAllByTestId('agent-subagents-card')
    const lines = () => screen.queryAllByTestId(/^agent-(tool-row|turn-tools)$/).map(({ textContent }) => textContent)
    const launch = async (id: string) => {
      turn.call(id, 'Agent', { kind: 'agent', input: '{"description":"Read the prices"}', id: `work-${id}` })
      await new Promise((resolve) => setTimeout(resolve, 20))
      const agent = node({ subagentId: id, launchedInTurnId: 'turn-7' })
      emit({ type: 'agent_subagent', conversationId: 'c1', subagent: agent })
      return () => {
        emit({ type: 'agent_subagent', conversationId: 'c1', subagent: { ...agent, phase: 'idle', endedAt: new Date().toISOString() } })
        turn.result(id, 'They are right.', { kind: 'agent', id: `work-${id}` })
        turn.closeWork(`work-${id}`)
      }
    }
    turn.say('Somebody reads the prices.', 'said-1')
    turn.close('said-1')
    const endOne = await launch('one')
    // What the agent does beside it has its line, without it.
    turn.call('read', 'Read', { kind: 'read', input: '{"file_path":"/repo/cart.js"}', id: 'work-one' })
    await waitFor(() => expect(lines()).toEqual([expect.stringMatching(/^Reading[^+]*$/)]))
    turn.result('read', 'total', { kind: 'read', id: 'work-one' })
    endOne()
    turn.say('Now the discounts.', 'said-2')
    turn.close('said-2')
    const endTwo = await launch('two')
    endTwo()
    turn.say('It is the sum.', 'said-3')
    turn.close('said-3')
    turn.done()
    await waitFor(() => expect(inConversation('It is the sum.')).toBeInTheDocument())
    await waitFor(() => expect(cards()).toHaveLength(2))
    expect(lines()).toEqual(['Read 1 file'])
    // The card of the second one stands alone where its line would be.
    const order = [inConversation('Somebody reads the prices.'), screen.getByTestId('agent-turn-tools'), cards()[0], inConversation('Now the discounts.'), cards()[1], inConversation('It is the sum.')]
    order.slice(1).forEach((element, index) => expect(order[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING, String(index)).toBeTruthy())
    expect(cards()[1].closest('[data-mission-message]')).toHaveClass('pt-3')
    expect(cards()[1].parentElement).not.toHaveClass('pt-3')
  })

  it('in Intent, shows the Intent session sub-agents in the same card under the Intent turn', async () => {
    const flowMode: MissionExtensions = { useConversationMode: () => ({ attributes: { 'data-flow': 'active' }, gitBranch: null, interruptWhileBusy: true }) }
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conv, messages })
    vi.mocked(agentApi.getMissionSubagents).mockResolvedValue({ subagents: [], session: null })
    render(<MissionExtensionsProvider value={flowMode}><AgentChatProvider><Harness /></AgentChatProvider></MissionExtensionsProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select')) })
    await screen.findByText('Launched two agents.')
    // Projected from the Intent's own Core session (`flow:<flowId>`), keyed by the conversation.
    emit({ type: 'agent_subagent', conversationId: 'c1', coreSessionId: 'flow:f1', subagent: node({ subagentId: 'flow-sa', description: 'Particle trail', launchedInTurnId: 'turn-1' }) })
    emit({ type: 'agent_resident_state', conversationId: 'c1', coreSessionId: 'flow:f1', phase: 'background', liveSubagents: 1, processAlive: true })
    const card = await screen.findByTestId('agent-subagents-card')
    expect(within(card).getByText('Particle trail')).toBeInTheDocument()
    const launching = screen.getByText('Launched two agents.').closest('[data-mission-message]') as HTMLElement
    expect(launching).toContainElement(card)
  })

  it('drafts a relaunch request for an interrupted agent', async () => {
    await mount([node({ phase: 'interrupted', reason: 'restart', endedAt: new Date().toISOString() })])
    fireEvent.click(await screen.findByTestId('agent-subagents-summary'))
    fireEvent.click(await screen.findByRole('button', { name: 'Relaunch' }))
    await waitFor(() => expect(composerDrafts.get('c1')).toBe('Please relaunch the background agent for: Scan the repo'))
  })

  it('explains a sub-agent policy the provider cannot enforce in the user language', async () => {
    await mount([])
    emit({ type: 'agent_error', conversationId: 'c1', error: 'raw Core text', code: 'policy_unenforceable', provider: 'codex' })
    expect(await within(screen.getByRole('log')).findByText(/Codex can’t turn sub-agents off/)).toBeInTheDocument()
    expect(screen.getByText('raw Core text')).not.toBeVisible()
  })

  it('shows session notices in the mission and dismisses them', async () => {
    await mount([])
    emit({ type: 'agent_session_notice', conversationId: 'c1', level: 'warning', code: 'host_degraded', scope: 'global', message: 'raw', timestamp: 't' })
    expect(await screen.findByText(/Core sessions are unavailable for this project/)).toBeInTheDocument()
    emit({ type: 'agent_sessions_host', scope: 'global', status: 'ready' })
    await waitFor(() => expect(screen.queryByTestId('agent-session-notices')).not.toBeInTheDocument())
  })

  it('says in words that something of the provider was too large to read', async () => {
    await mount([])
    emit({ type: 'agent_session_notice', conversationId: 'c1', level: 'warning', code: 'provider.line_too_large', message: 'raw', timestamp: 't' })
    expect(await screen.findByText(/^The agent said something too large to read/)).toBeInTheDocument()
  })

  it('keeps the agents that work at the end while their turn runs, and then under what launched them', async () => {
    await mount([])
    const turn = turnEvents(emit, 'c1', 'turn-7')
    turn.say('Splitting the work', 'said-1')
    turn.close('said-1')
    emit({ type: 'agent_subagent', conversationId: 'c1', subagent: node({ subagentId: 'sa-7', description: 'Split task', launchedInTurnId: 'turn-7' }) })
    expect(await screen.findByText('Split task')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 5))
    turn.say('Work split across agents.', 'said-2')
    const reply = (await screen.findByText('Work split across agents.')).closest('[data-mission-message], [class]') as HTMLElement
    const card = () => screen.getByTestId('agent-subagents-card')
    expect(reply.compareDocumentPosition(card()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    turn.close('said-2')
    turn.done()
    const launching = inConversation('Splitting the work').closest('[data-mission-message]') as HTMLElement
    await waitFor(() => expect(launching).toContainElement(card()))
    expect(card()).toHaveTextContent('1 agent')
  })
})
