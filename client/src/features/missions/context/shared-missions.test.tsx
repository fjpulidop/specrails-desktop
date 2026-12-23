// Missions of shared projects in the chat provider: what comes from another computer, and a mission that changes hands.
import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiResponseError } from '../../../lib/api-response'

const handlers = new Map<string, (message: unknown) => void>()
vi.mock('../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, handler: (message: unknown) => void) => { handlers.set(id, handler) },
    unregisterHandler: (id: string) => { handlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('./MissionWindowsContext', () => ({ useMissionWindows: () => ({ focus: vi.fn(async () => false), isEditable: () => true, discard: vi.fn(async () => true), current: null }) }))
vi.mock('../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn() }) }))
vi.mock('../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: 'agent', setUiMode: vi.fn(), toggleUiMode: vi.fn() }) }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('../lib/agent-api', async (original) => ({
  ...await original<object>(),
  listAgentConversations: vi.fn(), getAgentConversation: vi.fn(), patchAgentConversation: vi.fn(), sendAgentMessage: vi.fn(), abortAgentTurn: vi.fn(),
  listFavoriteAgentConversations: vi.fn(async () => []),
  getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
  getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
  getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
}))

import { cloudStore } from '../../cloud-profiles/lib/cloud-store'
import * as agentApi from '../lib/agent-api'
import { useActiveLive } from '../hooks/useAgentLive'
import { AgentChatProvider, useAgentChat } from './AgentChatContext'

type Row = agentApi.AgentMessage
const tower = { computerId: 'tower', name: 'Tower' }
const mission = (id: string, over: Partial<agentApi.AgentConversation> = {}) => ({
  id, title: `Mission ${id}`, provider: 'claude', model: null, session_id: null, pinned_project_id: null, archivedAt: null, reasoning_effort: null, created_at: '', updated_at: '', ...over,
}) as agentApi.AgentConversation
const row = (id: string, content: string, role: Row['role'] = 'assistant') => ({ id, conversation_id: 'c1', role, content, created_at: '2026-12-23T10:00:00Z' }) as Row
const refusal = () => new ApiResponseError('httpError', 409, 'mission-elsewhere', { error: 'mission-elsewhere', details: ['Tower'] }, true)

/** What the server has now. */
const server = { missions: [] as agentApi.AgentConversation[], messages: [] as Row[] }
let chat: ReturnType<typeof useAgentChat>
let live: ReturnType<typeof useActiveLive>
function Probe() { chat = useAgentChat(); live = useActiveLive(); return null }
const say = async (message: Record<string, unknown>) => { await act(async () => { for (const handler of [...handlers.values()]) handler(message) }) }
/** Who has the first mission, as the server knows it. */
const at = (elsewhere?: agentApi.MissionElsewhere) => { server.missions = [mission('c1', elsewhere ? { elsewhere } : {}), mission('c2')] }
const changed = (conversationId = 'c1') => say({ type: 'agent_conversation_changed', conversationId, timestamp: '' })
const texts = () => chat.messages.map(({ content }) => content)
async function open() {
  render(<AgentChatProvider><Probe /></AgentChatProvider>)
  await act(async () => { await chat.selectConversation('c1') })
  await waitFor(() => expect(chat.active?.id).toBe('c1'))
}

beforeEach(() => {
  vi.clearAllMocks()
  handlers.clear()
  localStorage.clear()
  server.missions = [mission('c1'), mission('c2')]
  server.messages = [row('u1', 'Add an export', 'user'), row('a1', 'Done')]
  vi.mocked(agentApi.listAgentConversations).mockImplementation(async () => structuredClone(server.missions))
  vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => {
    const conversation = server.missions.find((one) => one.id === id)
    if (!conversation) throw new ApiResponseError('httpError', 404)
    return structuredClone({ conversation, messages: id === 'c1' ? server.messages : [] }) as Awaited<ReturnType<typeof agentApi.getAgentConversation>>
  })
  vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
})
afterEach(() => { vi.useRealTimers() })

describe('something came from another computer', () => {
  it('shows it in the open mission and in the list, and it is not a reply: nothing is unread', async () => {
    await open()
    server.missions = [mission('c1', { elsewhere: tower, title: 'Renamed there' }), mission('c2')]
    server.messages = [...server.messages, row('u2', 'And a test', 'user'), row('a2', 'Added there')]
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      await changed()
      await waitFor(() => expect(texts()).toEqual(['Add an export', 'Done', 'And a test', 'Added there']))
      expect(chat.active).toMatchObject({ title: 'Renamed there', elsewhere: tower })
      await waitFor(() => expect(chat.conversations.find(({ id }) => id === 'c1')?.elsewhere).toEqual(tower))
      await changed('c2')
      expect(chat.unreadConversationIds.size).toBe(0)
    } finally { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }) }
  })

  it('keeps the rows that did not change, so nothing of them is drawn again', async () => {
    await open()
    const [first, second] = chat.messages
    const list = chat.messages
    server.messages = [...server.messages, row('a2', 'Added there')]
    await changed()
    await waitFor(() => expect(chat.messages).toHaveLength(3))
    expect(chat.messages[0]).toBe(first)
    expect(chat.messages[1]).toBe(second)
    expect(list).toHaveLength(2)
  })

  it('draws nothing again when what it reads says the same', async () => {
    await open()
    await act(async () => { await chat.refreshConversations() })
    const before = { messages: chat.messages, active: chat.active, conversations: chat.conversations }
    const reads = vi.mocked(agentApi.listAgentConversations).mock.calls.length
    await changed()
    await waitFor(() => expect(vi.mocked(agentApi.listAgentConversations).mock.calls.length).toBeGreaterThan(reads))
    await act(async () => {})
    expect(chat.messages).toBe(before.messages)
    expect(chat.active).toBe(before.active)
    expect(chat.conversations).toBe(before.conversations)
  })

  it('reads the list once for many missions that change together', async () => {
    await open()
    await act(async () => {})
    const reads = vi.mocked(agentApi.listAgentConversations).mock.calls.length
    vi.useFakeTimers()
    for (let i = 0; i < 20; i++) await changed(i % 2 ? 'c1' : 'c2')
    expect(agentApi.listAgentConversations).toHaveBeenCalledTimes(reads)
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(agentApi.listAgentConversations).toHaveBeenCalledTimes(reads + 1)
  })

  it('does not stay with a read that had already left when it changed', async () => {
    let answer!: () => void
    render(<AgentChatProvider><Probe /></AgentChatProvider>)
    const old = structuredClone({ conversation: server.missions[0], messages: server.messages }) as Awaited<ReturnType<typeof agentApi.getAgentConversation>>
    vi.mocked(agentApi.getAgentConversation).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(old) }))
    let opening!: Promise<unknown>
    await act(async () => { opening = Promise.resolve(chat.selectConversation('c1')) })
    at(tower)
    server.messages = [...server.messages, row('a2', 'Added there')]
    await changed()
    await act(async () => { answer(); await opening })
    await waitFor(() => expect(texts()).toEqual(['Add an export', 'Done', 'Added there']))
    expect(chat.active?.elsewhere).toEqual(tower)
  })

  it('a mission visited before opens with what came meanwhile, not with what it had', async () => {
    await open()
    await act(async () => { await chat.selectConversation('c2') })
    server.messages = [...server.messages, row('a2', 'Added there')]
    await changed('c1')
    await act(async () => { await chat.selectConversation('c1') })
    expect(texts()).toEqual(['Add an export', 'Done', 'Added there'])
  })

  it('closes one that was deleted there', async () => {
    await open()
    server.missions = [mission('c2')]
    await changed()
    await waitFor(() => expect(chat.active).toBeNull())
    expect(chat.messages).toEqual([])
    await waitFor(() => expect(chat.conversations.map(({ id }) => id)).toEqual(['c2']))
  })
})

describe('a mission that changes hands', () => {
  it('a send that arrives late is given back, with who has it and without another notice', async () => {
    await open()
    vi.mocked(agentApi.sendAgentMessage).mockRejectedValue(refusal())
    at({ ...tower, workingSince: '2026-12-23T10:00:00Z' })
    let result: Awaited<ReturnType<typeof chat.send>> | undefined
    await act(async () => { result = await chat.send('One more thing') })
    expect(result).toMatchObject({ accepted: false })
    expect(texts()).toEqual(['Add an export', 'Done'])
    expect(live.isStreaming).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
    // Known at once by its name; the reading that follows brings the rest.
    expect(chat.active?.elsewhere?.name).toBe('Tower')
    await waitFor(() => expect(chat.active?.elsewhere).toEqual({ ...tower, workingSince: '2026-12-23T10:00:00Z' }))
  })

  it('is given back too when the queue was emptied by the same change of hands', async () => {
    await open()
    vi.mocked(agentApi.sendAgentMessage).mockImplementation(async () => {
      for (const handler of [...handlers.values()]) handler({ type: 'agent_queue_cleared', conversationId: 'c1' })
      throw refusal()
    })
    let result: Awaited<ReturnType<typeof chat.send>> | undefined
    await act(async () => { result = await chat.send('One more thing') })
    expect(result).toMatchObject({ accepted: false })
  })

  it('writes nothing in one that is already there', async () => {
    at(tower)
    await open()
    await act(async () => { expect(await chat.send('hello')).toEqual({ accepted: false }); await chat.setModel('model-2') })
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    expect(agentApi.patchAgentConversation).not.toHaveBeenCalled()
  })

  it('a refused setting or stop says who has it, in the place of the composer', async () => {
    await open()
    at(tower)
    vi.mocked(agentApi.patchAgentConversation).mockRejectedValue(refusal())
    await act(async () => { await chat.setModel('model-2') })
    expect(chat.active?.elsewhere?.name).toBe('Tower')
    at()
    await act(async () => { chat.setMissionPlace!('c1', null) })
    expect(chat.active?.elsewhere).toBeUndefined()
    at(tower)
    vi.mocked(agentApi.abortAgentTurn).mockRejectedValue(refusal())
    await act(async () => { await chat.abort() })
    expect(chat.active?.elsewhere?.name).toBe('Tower')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a read that left before it was continued here does not send it back there', async () => {
    at(tower)
    await open()
    let answer!: () => void
    const old = structuredClone({ conversation: server.missions[0], messages: server.messages }) as Awaited<ReturnType<typeof agentApi.getAgentConversation>>
    vi.mocked(agentApi.getAgentConversation).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(old) }))
    await changed()
    at()
    await act(async () => { chat.setMissionPlace!('c1', null) })
    await act(async () => { answer() })
    expect(chat.active?.elsewhere).toBeUndefined()
    expect(chat.conversations.find(({ id }) => id === 'c1')?.elsewhere).toBeUndefined()
  })

  it('does not wait for the person here while it is there', async () => {
    await open()
    await act(async () => { chat.reportRunAttention!('c1', 'run', true) })
    expect([...chat.attentionConversationIds]).toEqual(['c1'])
    at(tower)
    await act(async () => { chat.setMissionPlace!('c1', tower) })
    expect(chat.attentionConversationIds.size).toBe(0)
    // That computer is not in the account any more: nobody answers there.
    const computers = (...ids: string[]) => ({ enabled: true, session: 'in', computers: ids.map((id) => ({ id })) })
    await act(async () => { cloudStore.apply(computers('here')) })
    expect([...chat.attentionConversationIds]).toEqual(['c1'])
    await act(async () => { cloudStore.apply(computers('here', 'tower')) })
    expect(chat.attentionConversationIds.size).toBe(0)
    act(() => cloudStore.reset())
    at()
    await act(async () => { chat.setMissionPlace!('c1', null) })
    expect([...chat.attentionConversationIds]).toEqual(['c1'])
  })
})
