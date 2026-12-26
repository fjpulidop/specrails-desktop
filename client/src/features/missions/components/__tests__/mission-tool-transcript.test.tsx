/**
 * What the agent says and does along a turn, through the real provider and
 * WebSocket events: each thing it says is its own message, the calls between
 * two of them are one line at their place, which is the same before and after
 * the turn ends and opens them.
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
  CONV: { id: 'c1', title: 'Fix limits', provider: 'claude', model: null, session_id: null, pinned_project_id: null, created_at: '', updated_at: '', archivedAt: null, reasoning_effort: null },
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
    getWorkCalls: vi.fn(async () => []),
    getAgentModels: vi.fn(async () => ({ models: [], supportsImageInput: true, customModelAliases: false, efforts: [] })),
  }
})

import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentConversationView } from '../AgentConversationView'
import { getWorkCalls } from '../../lib/agent-api'
import { turnEvents } from '../../lib/__tests__/turn-events'

let chat: ReturnType<typeof useAgentChat> | null = null
function Capture() { const value = useAgentChat(); useEffect(() => { chat = value }); return null }
const Shell = ({ children }: { children: ReactNode }) => <AgentChatProvider><Capture />{children}</AgentChatProvider>

const edit = JSON.stringify({ file_path: '/repo/src/limits.ts', old_string: 'export const MAX = 10', new_string: 'export const MAX = 20' })

beforeEach(() => { wsHandlers.clear(); chat = null; vi.mocked(getWorkCalls).mockClear() })

async function open() {
  render(<Shell><AgentConversationView variant="inline" /></Shell>)
  await waitFor(() => expect(chat).not.toBeNull())
  await act(async () => { await chat!.refreshConversations() })
  await act(async () => { await chat!.selectConversation('c1') })
  await screen.findByText('Raise the limit')
  return turnEvents(ws, 'c1')
}
/** What is drawn, from top to bottom, without the person's message. */
const drawn = () => [...document.querySelectorAll('[role="log"] article p, [role="log"] [data-testid="agent-turn-tools"], [role="log"] [data-testid="agent-tool-row"], [role="log"] [data-testid="agent-turn-end"]')]
  .map((element) => element.textContent)

describe('a turn in the transcript', () => {
  it('says, works and says again: three things in their order, during the turn and after it', async () => {
    const turn = await open()
    turn.say('I look where the limit is.', 'said-1')
    turn.close('said-1')
    turn.call('u-read', 'Read', { input: '{"file_path":"/repo/src/limits.ts"}', kind: 'read' })
    expect(await screen.findByTestId('agent-tool-row')).toHaveTextContent('Reading')
    expect(screen.getByTestId('agent-tool-row')).toHaveTextContent('limits.ts')
    turn.result('u-read', 'export const MAX = 10', { kind: 'read' })
    // A long input: the preview is cut, `detail` carries it whole (the diff needs it).
    turn.call('u-edit', 'Edit', { input: edit.slice(0, 40), detail: edit, kind: 'edit' })
    turn.result('u-edit', 'ok', { kind: 'edit' })
    turn.closeWork()
    turn.say('Raised MAX to 20.', 'said-2')
    const story = ['I look where the limit is.', 'Read 1 file · edited 1 file', 'Raised MAX to 20.']
    await waitFor(() => expect(drawn()).toEqual(story))
    const line = screen.getByTestId('agent-turn-tools')
    turn.close('said-2')
    turn.done()
    await waitFor(() => expect(screen.queryByTestId('agent-activity-chip')).not.toBeInTheDocument())
    expect(drawn()).toEqual(story)
    expect(screen.getByTestId('agent-turn-tools')).toBe(line)

    fireEvent.click(line)
    const rows = within(screen.getByTestId('agent-turn-tool-calls')).getAllByTestId('agent-tool-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute('data-tool-status', 'done')
    expect(within(rows[1]).getByTestId('agent-tool-diff')).toHaveTextContent('export const MAX = 20')
    // It has seen them all: nothing is read again.
    expect(getWorkCalls).not.toHaveBeenCalled()
  })

  it('a message of the person in the middle stands where it came, with what was said before it above and what follows below', async () => {
    const turn = await open()
    turn.call('g', 'Grep', { input: '{"pattern":"MAX"}', kind: 'search', id: 'work-1' })
    turn.result('g', 'limits.ts', { kind: 'search', id: 'work-1' })
    turn.closeWork('work-1')
    turn.say('Found it in limits.ts.', 'said-1')
    turn.close('said-1')
    ws({ type: 'agent_steered', conversationId: 'c1', messageId: 'u2', queueId: 'q1', text: 'Use 30', timestamp: new Date().toISOString() })
    turn.call('b', 'Bash', { input: '{"command":"npm test"}', kind: 'run', id: 'work-2' })

    await screen.findByText('Use 30')
    const text = document.querySelector('[role="log"]')!.textContent!
    const at = ['Searched 1 time', 'Found it in limits.ts.', 'Use 30', 'npm test'].map((part) => text.indexOf(part))
    expect(at.every((place) => place >= 0), text).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('reads from the journal the calls that this window has not seen', async () => {
    vi.mocked(getWorkCalls).mockResolvedValueOnce([
      { id: 'one', tool: 'Bash', input: '{"command":"npm ci"}', output: 'added 10 packages' },
      { id: 'two', tool: 'Bash', input: '{"command":"npm test"}', output: '12 passed' },
    ])
    await open()
    const work = { kind: 'turn-work', turnId: 'old', startedAt: '2026-12-12T10:00:01.000Z', endedAt: '2026-12-12T10:00:35.000Z', calls: 2, running: 0, failed: 0, asked: 0, did: [{ do: 'run', n: 2 }], canOpen: true }
    ws({ type: 'agent_message', conversationId: 'c1', message: { id: 'old-work', conversation_id: 'c1', role: 'system', content: JSON.stringify(work), core_turn_id: 'old', created_at: '2026-12-12T10:00:01.000Z' } })
    const line = await screen.findByTestId('agent-turn-tools')
    expect(line).toHaveTextContent('Ran 2 commands · 34s')
    fireEvent.click(line)
    expect(await screen.findByText('12 passed')).toBeInTheDocument()
    expect(getWorkCalls).toHaveBeenCalledExactlyOnceWith('c1', 'old-work')
    fireEvent.click(line)
    expect(screen.queryByText('12 passed')).not.toBeInTheDocument()
  })
})
