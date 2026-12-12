/**
 * Tool activity in the transcript, through the real provider and WebSocket
 * events: rows stream with the turn (whole input from `detail`, duration from
 * the result's timestamp), stay above the reply once it settles (folded), and
 * a steered segment keeps the calls that led to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'

const wsHandlers = new Map<string, (msg: unknown) => void>()
const ws = (msg: unknown) => { act(() => { for (const fn of [...wsHandlers.values()]) fn(msg) }) }
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (m: unknown) => void) => { wsHandlers.set(id, fn) },
    unregisterHandler: (id: string) => { wsHandlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn() }) }))
vi.mock('../../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: 'agent', setUiMode: vi.fn(), toggleUiMode: vi.fn() }) }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }),
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn(), dismiss: vi.fn(), loading: vi.fn() }) }))

const { CONV } = vi.hoisted(() => ({
  CONV: { id: 'c1', title: 'Fix limits', provider: 'claude', model: null, session_id: null, pinned_project_id: null, tier_level: 0 as const, created_at: '', updated_at: '', archivedAt: null, reasoning_effort: null },
}))
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [CONV]),
    getAgentConversation: vi.fn(async () => ({ conversation: CONV, messages: [{ id: 'u1', conversation_id: 'c1', role: 'user', content: 'Raise the limit', created_at: '2026-12-12T10:00:00.000Z' }] })),
    listAgentAttachments: vi.fn(async () => []),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
    getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
    getMissionSubagents: vi.fn(async () => ({ subagents: [], session: null })),
    getAgentModels: vi.fn(async () => ({ models: [], supportsImageInput: true, customModelAliases: false, efforts: [] })),
  }
})

import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentConversationView } from '../AgentConversationView'

let chat: ReturnType<typeof useAgentChat> | null = null
function Capture() { const value = useAgentChat(); useEffect(() => { chat = value }); return null }
const Shell = ({ children }: { children: ReactNode }) => <AgentChatProvider><Capture />{children}</AgentChatProvider>

const edit = JSON.stringify({ file_path: '/repo/src/limits.ts', old_string: 'export const MAX = 10', new_string: 'export const MAX = 20' })

beforeEach(() => { wsHandlers.clear(); chat = null })

describe('tool activity in the transcript', () => {
  it('streams rows with the turn and keeps them folded above the reply once it settles', async () => {
    render(<Shell><AgentConversationView variant="inline" /></Shell>)
    await waitFor(() => expect(chat).not.toBeNull())
    await act(async () => { await chat!.refreshConversations() })
    await act(async () => { await chat!.selectConversation('c1') })
    await screen.findByText('Raise the limit')

    ws({ type: 'agent_tool', conversationId: 'c1', tool: 'Read', input: '{"file_path":"/repo/src/limits.ts"}', toolId: 'u-read', timestamp: '2026-12-12T10:00:01.000Z' })
    ws({ type: 'agent_tool_result', conversationId: 'c1', toolId: 'u-read', output: 'export const MAX = 10', timestamp: '2026-12-12T10:00:01.250Z' })
    // A long input: the preview is cut, `detail` carries it whole (the diff needs it).
    ws({ type: 'agent_tool', conversationId: 'c1', tool: 'Edit', input: edit.slice(0, 40), detail: edit, toolId: 'u-edit', timestamp: '2026-12-12T10:00:02.000Z' })

    const live = await screen.findByTestId('agent-tool-calls')
    const rows = within(live).getAllByTestId('agent-tool-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute('data-tool-status', 'done')
    expect(rows[0]).toHaveTextContent('250ms')
    expect(rows[1]).toHaveAttribute('data-tool-status', 'running')
    expect(within(rows[1]).getByTestId('agent-tool-diff')).toHaveTextContent('export const MAX = 20')

    ws({ type: 'agent_tool_result', conversationId: 'c1', toolId: 'u-edit', output: 'ok', timestamp: '2026-12-12T10:00:02.400Z' })
    ws({ type: 'agent_done', conversationId: 'c1', messageId: 'a1', fullText: 'Raised MAX to 20.' })

    await screen.findByText('Raised MAX to 20.')
    await waitFor(() => expect(screen.queryByTestId('agent-tool-calls')).not.toBeInTheDocument())
    const summary = screen.getByTestId('agent-turn-tools')
    expect(summary).toHaveTextContent('Used 2 tools · edited 1 file')
    expect(summary).toHaveTextContent('+1 −1')
    fireEvent.click(within(summary).getByRole('button'))
    expect(within(summary).getAllByTestId('agent-tool-row')).toHaveLength(2)
  })

  it('keeps the calls that led to a steered segment with it', async () => {
    render(<Shell><AgentConversationView variant="inline" /></Shell>)
    await waitFor(() => expect(chat).not.toBeNull())
    await act(async () => { await chat!.refreshConversations() })
    await act(async () => { await chat!.selectConversation('c1') })
    await screen.findByText('Raise the limit')

    ws({ type: 'agent_tool', conversationId: 'c1', tool: 'Grep', input: '{"pattern":"MAX"}', toolId: 'g', timestamp: '2026-12-12T10:00:01.000Z' })
    ws({ type: 'agent_steered', conversationId: 'c1', messageId: 'u2', queueId: 'q1', text: 'Use 30', assistantSegment: { id: 'seg', content: 'Found it in limits.ts.', created_at: '2026-12-12T10:00:02.000Z' }, timestamp: '2026-12-12T10:00:02.000Z' })
    ws({ type: 'agent_tool', conversationId: 'c1', tool: 'Bash', input: '{"command":"npm test"}', toolId: 'b', timestamp: '2026-12-12T10:00:03.000Z' })

    await screen.findByText('Found it in limits.ts.')
    expect(screen.getByTestId('agent-turn-tools')).toHaveTextContent('Used 1 tool')
    const live = screen.getByTestId('agent-tool-calls')
    expect(within(live).getAllByTestId('agent-tool-row')).toHaveLength(1)
    expect(live).toHaveTextContent('npm test')
  })
})
