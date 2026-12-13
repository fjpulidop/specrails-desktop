/**
 * The mission composer, terminal style: keyboard (⌘↵ / Ctrl+Enter, Esc
 * interrupt with Undo, ⌘K / Ctrl+K focus), slash commands with autocomplete
 * (each mapped to an existing capability; unknown slash text is sent as
 * typed) and `@` mentions (`@spec:`, `@run:`, `@file:` with the mission's file
 * search). Off macOS in jsdom: the chords are Ctrl-based.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'

const wsHandlers = new Map<string, (msg: unknown) => void>()
const ws = (msg: unknown) => { act(() => { for (const fn of [...wsHandlers.values()]) fn(msg) }) }
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (m: unknown) => void) => { wsHandlers.set(id, fn) },
    unregisterHandler: (id: string) => { wsHandlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
const projects = [{ id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' }]
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }) }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }),
}))
vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: true }) }))
const toastMock = vi.hoisted(() => Object.assign(vi.fn(() => 'toast-1'), { error: vi.fn(), info: vi.fn(), success: vi.fn(), dismiss: vi.fn(), loading: vi.fn(() => 'toast-2') }))
vi.mock('sonner', () => ({ toast: toastMock }))

const { CONV } = vi.hoisted(() => ({
  CONV: { id: 'c1', title: 'Limits', provider: 'claude', model: 'sonnet', session_id: null, pinned_project_id: 'p1', tier_level: 0 as const, created_at: '', updated_at: '', archivedAt: null, reasoning_effort: null },
}))
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [CONV]),
    getAgentConversation: vi.fn(async () => ({ conversation: CONV, messages: [{ id: 'u1', conversation_id: 'c1', role: 'user', content: 'hi', created_at: '2026-12-12T10:00:00.000Z' }] })),
    patchAgentConversation: vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ ...CONV, ...(patch.model ? { model: patch.model } : {}), ...(patch.reasoningEffort ? { reasoning_effort: patch.reasoningEffort } : {}) })),
    sendAgentMessage: vi.fn(async () => ({ queued: true })),
    abortAgentTurn: vi.fn(async () => {}),
    renewAgentSessionWithSummary: vi.fn(async () => ({ messageId: 'sum', summary: {} })),
    findMissionFiles: vi.fn(async () => ({ scope: 'project', truncated: false, matches: [{ repositoryId: 'r1', repositoryName: 'acme-api', path: 'client/src/AgentComposer.tsx', worktree: false }] })),
    listAgentAttachments: vi.fn(async () => []),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
    getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
    getMissionSubagents: vi.fn(async () => ({ subagents: [], session: null })),
    getAgentModels: vi.fn(async () => ({
      models: [{ value: 'sonnet', label: 'Sonnet 5', default: true }, { value: 'opus', label: 'Opus 5.5' }],
      supportsImageInput: true, customModelAliases: false, efforts: ['low', 'medium', 'high'],
    })),
  }
})

import * as agentApi from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentWorkspaceProvider } from '../../context/AgentWorkspaceContext'
import { UiModeProvider } from '../../../../context/UiModeContext'
import { AgentModeSurface } from '../AgentModeSurface'
import { __clearComposerDrafts } from '../../lib/agent-composer-drafts'
import { editorText, inputEditor } from './editor-harness'

let chat: ReturnType<typeof useAgentChat> | null = null
function Capture() { const value = useAgentChat(); useEffect(() => { chat = value }); return null }

const tickets = [{ id: 7, title: 'Login flow', status: 'todo', priority: 'medium', labels: [] }, { id: 8, title: 'Billing export', status: 'todo', priority: 'low', labels: [] }]
const jobs = [{ id: 'aaaabbbb-1111', command: 'implement', status: 'failed', started_at: '' }]

async function openMission(): Promise<HTMLElement> {
  render(
    <UiModeProvider initialMode="agent" persist={false}>
      <AgentWorkspaceProvider>
        <AgentChatProvider><AgentModeSurface /><Capture /></AgentChatProvider>
      </AgentWorkspaceProvider>
    </UiModeProvider>,
  )
  await waitFor(() => expect(chat).not.toBeNull())
  await act(async () => { await chat!.refreshConversations() })
  await act(async () => { await chat!.selectConversation('c1') })
  await screen.findByText('hi')
  const box = await screen.findByRole('textbox', { name: /message/i })
  // The provider catalog (models, efforts) has arrived.
  await waitFor(() => expect(agentApi.getAgentModels).toHaveBeenCalled())
  return box
}
const busy = () => ws({ type: 'agent_stream', conversationId: 'c1', delta: 'Working…' })
const palette = () => screen.getByTestId('agent-context-palette')
const options = () => within(palette()).getAllByRole('option').map((option) => option.textContent ?? '')

beforeEach(() => {
  vi.clearAllMocks()
  __clearComposerDrafts()
  wsHandlers.clear()
  chat = null
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/tickets')) return new Response(JSON.stringify({ tickets }), { status: 200 })
    if (url.includes('/jobs')) return new Response(JSON.stringify({ jobs }), { status: 200 })
    if (url.includes('/cost')) return new Response(JSON.stringify({ conversationId: 'c1', costUsd: 1.25, turns: 3, unpricedTurns: 0, breakdown: { attributed: { turns: 0, reportedUsd: 0, ownUsd: 0, subagentsUsd: 0, billedSubagentsUsd: 0, estimated: false }, subagents: [], planSteps: [] }, metrics: null }), { status: 200 })
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  }))
})

describe('keyboard', () => {
  it('Ctrl+Enter sends what is typed even with the palette open; unknown slash text goes out unchanged', async () => {
    const box = await openMission()
    inputEditor(box, '/review the diff')
    inputEditor(box, '/rev')
    expect(palette()).toBeInTheDocument()
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', '/rev', expect.anything())
  })

  it('Esc interrupts the running turn after an Undo window; Undo cancels it; Esc twice stops at once', async () => {
    const box = await openMission()
    busy()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(toastMock).toHaveBeenCalledWith('Interrupting the turn…', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }))
    expect(agentApi.abortAgentTurn).not.toHaveBeenCalled()
    const undo = (toastMock.mock.calls.at(-1)![1] as { action: { onClick: () => void } }).action
    act(() => undo.onClick())
    await new Promise((resolve) => setTimeout(resolve, 1700))
    expect(agentApi.abortAgentTurn).not.toHaveBeenCalled()

    fireEvent.keyDown(box, { key: 'Escape' })
    await act(async () => { fireEvent.keyDown(box, { key: 'Escape' }) })
    expect(agentApi.abortAgentTurn).toHaveBeenCalledTimes(1)
    expect(agentApi.abortAgentTurn).toHaveBeenCalledWith('c1')
  })

  it('Esc with nothing running does not interrupt', async () => {
    const box = await openMission()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(toastMock).not.toHaveBeenCalledWith('Interrupting the turn…', expect.anything())
  })

  it('Ctrl+K from the transcript focuses the composer; pressed in the composer it is left to the palette', async () => {
    const box = await openMission()
    const log = screen.getByRole('log')
    log.setAttribute('tabindex', '-1')
    log.focus()
    const first = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => { log.dispatchEvent(first) })
    expect(first.defaultPrevented).toBe(true)
    expect(box.contains(document.activeElement) || document.activeElement === box).toBe(true)
    const second = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => { box.dispatchEvent(second) })
    expect(second.defaultPrevented).toBe(false)
  })
})

describe('slash commands', () => {
  it('lists the commands first in the / palette and filters them as you type', async () => {
    const box = await openMission()
    inputEditor(box, '/')
    expect(options()[0]).toContain('/model')
    expect(within(palette()).getByText('Commands')).toBeInTheDocument()
    inputEditor(box, '/co')
    const [first, second] = options()
    expect(first.startsWith('/compact')).toBe(true)
    expect(second.startsWith('/cost')).toBe(true)
  })

  it('/model completes the mission\'s models and switches on Enter; an unknown name keeps the draft', async () => {
    const box = await openMission()
    inputEditor(box, '/model ')
    expect(options().join('|')).toContain('Opus 5.5')
    expect(options().join('|')).toContain('current')
    inputEditor(box, '/model op')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.patchAgentConversation).toHaveBeenCalledWith('c1', { model: 'opus' })
    expect(editorText(box)).toBe('')
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()

    inputEditor(box, '/model nope')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(toastMock.error).toHaveBeenCalledWith('No model called “nope” for this provider.')
    expect(editorText(box)).toBe('/model nope')
  })

  it('/effort sets a level; /plan without a plan says so', async () => {
    const box = await openMission()
    inputEditor(box, '/effort hi')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.patchAgentConversation).toHaveBeenCalledWith('c1', { reasoningEffort: 'high' })
    inputEditor(box, '/plan')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(toastMock.info).toHaveBeenCalledWith('This mission has no plan yet.')
  })

  it('/steer and /queue pick the delivery of a busy send; /interrupt stops at once', async () => {
    const box = await openMission()
    busy()
    inputEditor(box, '/steer use 30 instead')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(agentApi.sendAgentMessage).toHaveBeenLastCalledWith('c1', 'use 30 instead', expect.objectContaining({ deliveryMode: 'steer' }))
    inputEditor(box, '/queue then run the tests')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    const queued = vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)!
    expect(queued[1]).toBe('then run the tests')
    expect(queued[2]).not.toHaveProperty('deliveryMode')
    inputEditor(box, '/interrupt')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(agentApi.abortAgentTurn).toHaveBeenCalledWith('c1')
  })

  it('/help and /cost print above the composer (Esc closes); /compact renews through the renewal API', async () => {
    const box = await openMission()
    inputEditor(box, '/help')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    const help = screen.getByTestId('composer-panel-help')
    expect(help).toHaveTextContent('/compact · /fresh')
    expect(help).toHaveTextContent('Ctrl+K')
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByTestId('composer-panel-help')).not.toBeInTheDocument()

    inputEditor(box, '/cost')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(await screen.findByText('$1.25')).toBeInTheDocument()
    expect(screen.getByTestId('composer-panel-cost')).toHaveTextContent('3 billed turns')

    inputEditor(box, '/fresh')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(agentApi.renewAgentSessionWithSummary).toHaveBeenCalledWith('c1')
    expect(toastMock.success).toHaveBeenCalledWith('Fresh session ready: the next message starts it.', { id: 'toast-2' })
  })
})

describe('@ mentions', () => {
  it('@spec: narrows to specs, and matches letters in order', async () => {
    const box = await openMission()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/projects/p1/tickets')))
    inputEditor(box, '@spec:')
    await waitFor(() => expect(options().join('|')).toContain('Login flow'))
    expect(options().every((text) => /Login flow|Billing export/.test(text))).toBe(true)
    inputEditor(box, '@spec:bexp')
    await waitFor(() => expect(options()[0]).toContain('Billing export'))
    inputEditor(box, '@run:')
    await waitFor(() => expect(options()[0]).toContain('aaaabbbb'))
  })

  it('@file: searches the mission\'s files and inserts them as context references', async () => {
    const box = await openMission()
    inputEditor(box, '@file:agcomp')
    await waitFor(() => expect(agentApi.findMissionFiles).toHaveBeenCalledWith('c1', 'agcomp', 20, expect.anything()))
    await waitFor(() => expect(options()[0]).toContain('client/src/AgentComposer.tsx'))
    fireEvent.keyDown(box, { key: 'Enter' })
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    const [, , opts] = vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)!
    expect(opts).toEqual(expect.objectContaining({ contextRefs: [expect.objectContaining({ kind: 'file', id: 'client/src/AgentComposer.tsx', scope: expect.objectContaining({ repositoryId: 'r1' }) })] }))
  })
})
