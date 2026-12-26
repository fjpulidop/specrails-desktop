import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

// A conversation mode through the missions extension seam: the conversation
// surface gets the extension's data attributes, a busy send reaches the running
// turn, and the extension's runs feed the mission list's attention mark.
// Harness mirrors mission-composer-clear-on-send (same mocks).

let wsHandler: ((msg: unknown) => void) | null = null
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (_id: string, fn: (m: unknown) => void) => { wsHandler = fn },
    unregisterHandler: () => { wsHandler = null },
    connectionStatus: 'connected',
  }),
}))

const projects = [{ id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' }]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({
    available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false,
  }),
}))

const conversation = (id: string) => ({
  id, title: null, provider: 'claude', model: null, session_id: null,
  pinned_project_id: null, created_at: '', updated_at: '',
})

vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => []),
    createAgentConversation: vi.fn(async () => conversation('c-new')),
    getAgentConversation: vi.fn(async () => ({ conversation: conversation('c-new'), messages: [] })),
    patchAgentConversation: vi.fn(async () => conversation('c-new')),
    deleteAgentConversation: vi.fn(async () => {}),
    sendAgentMessage: vi.fn(async () => ({ queued: false })),
    uploadAgentAttachment: vi.fn(async () => ({ id: 'att-1', filename: 'a.png', storedName: 's', mimeType: 'image/png', size: 1, addedAt: '' })),
    listAgentAttachments: vi.fn(async () => []),
    fetchAgentAttachmentBlob: vi.fn(async () => new Blob(['x'])),
    abortAgentTurn: vi.fn(async () => {}),
    editQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    steerQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    removeQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAgentModels: vi.fn(async () => ({
      models: [{ value: 'sonnet', label: 'Sonnet 5.6', default: true }],
      supportsImageInput: true, customModelAliases: false, efforts: ['low', 'medium', 'high'],
    })),
  }
})

vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: true }),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}))

import * as agentApi from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { useActiveQueued, useIsStreaming } from '../../hooks/useAgentLive'
import { AgentWorkspaceProvider } from '../../context/AgentWorkspaceContext'
import { UiModeProvider } from '../../../../context/UiModeContext'
import { __clearComposerDrafts } from '../../lib/agent-composer-drafts'
import { turnEvents } from '../../lib/__tests__/turn-events'
import { inputEditor } from './editor-harness'
import { MissionExtensionsProvider, type MissionExtensions } from '../../context/MissionExtensionsContext'

let chat: ReturnType<typeof useAgentChat> | null = null
let streaming = false
let queued: readonly { deliveryMode?: string }[] = []
function Probe() { chat = useAgentChat(); streaming = useIsStreaming(); queued = useActiveQueued(); return null }

const BUILD_MODE: MissionExtensions = {
  useConversationMode: () => ({ attributes: { 'data-build': 'active' }, gitBranch: null, interruptWhileBusy: true }),
}

function renderPanel(extensions?: MissionExtensions) {
  const tree = (
    <UiModeProvider initialMode="kanban" persist={false}>
      <AgentWorkspaceProvider>
        <AgentChatProvider>
          <Probe />
        </AgentChatProvider>
      </AgentWorkspaceProvider>
    </UiModeProvider>
  )
  return render(extensions ? <MissionExtensionsProvider value={extensions}>{tree}</MissionExtensionsProvider> : tree)
}

async function startBusyTurn() {
  await waitFor(() => expect(chat).not.toBeNull())
  await act(async () => { chat!.open() })
  await waitFor(() => expect(chat!.active?.id).toBe('c-new'))
  const box = await screen.findByRole('textbox')
  inputEditor(box, 'build the board')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true })) })
  await waitFor(() => expect(streaming).toBe(true))
  return box
}

beforeEach(() => {
  vi.clearAllMocks()
  __clearComposerDrafts()
  chat = null
  streaming = false
  wsHandler = null
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([])
  vi.mocked(agentApi.createAgentConversation).mockResolvedValue(conversation('c-new'))
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conversation('c-new'), messages: [] })
  vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
  vi.mocked(agentApi.listAgentAttachments).mockResolvedValue([])
})

describe('missions extension seam (a conversation mode)', () => {
  it('applies the extension surface attributes and steers a busy send into the running turn', async () => {
    const { container } = renderPanel(BUILD_MODE)
    const box = await startBusyTurn()
    expect(container.ownerDocument.querySelector('[data-mission-surface][data-build="active"]')).not.toBeNull()
    // Steering just works: the normal Send reaches the agent at its next step (nothing is cut).
    expect(box).toHaveAttribute('data-placeholder', expect.stringContaining('next step'))
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'steer' })
    inputEditor(box, 'also make it blue')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(2))
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]).toMatchObject({ deliveryMode: 'steer' })
    // Steers are never parked as a queued chip.
    expect(queued.every((item) => item.deliveryMode === 'steer')).toBe(true)
    expect(screen.getByTestId('agent-composer-steer')).toHaveAccessibleName('Send')
  })

  it('keeps Interrupt as a secondary, explicit choice that cuts the running turn', async () => {
    renderPanel(BUILD_MODE)
    const box = await startBusyTurn()
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'interrupt' })
    inputEditor(box, 'stop, make it blue')
    const interrupt = screen.getByTestId('agent-composer-interrupt')
    expect(interrupt).toHaveAccessibleName('Interrupt now')
    await act(async () => { fireEvent.click(interrupt) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(2))
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]).toMatchObject({ deliveryMode: 'interrupt' })
    expect(queued.every((item) => item.deliveryMode === 'steer')).toBe(true)
  })

  it('without an extension the surface is plain and a busy send queues as before', async () => {
    const { container } = renderPanel()
    const box = await startBusyTurn()
    expect(container.ownerDocument.querySelector('[data-build]')).toBeNull()
    expect(screen.queryByTestId('agent-composer-interrupt')).toBeNull()
    inputEditor(box, 'one more thing')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(2))
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]).not.toHaveProperty('deliveryMode')
  })

  it('clips its columns instead of hiding their overflow, so nothing focused inside can scroll them', async () => {
    const { container } = renderPanel()
    await startBusyTurn()
    const surface = container.ownerDocument.querySelector('[data-mission-surface]') as HTMLElement
    // A hidden overflow is still a scroll container: focusing something in the Spec panel scrolled the
    // whole column up and left a blank band under the composer.
    const columns = [surface, ...surface.querySelectorAll<HTMLElement>('*')].filter(node => node.className.includes?.('flex-col') && node.className.includes?.('min-h-0')).slice(0, 2)
    expect(columns).toHaveLength(2)
    for (const element of columns) {
      expect(element.className.split(' ')).toContain('overflow-clip')
      expect(element.className.split(' ')).not.toContain('overflow-hidden')
    }
  })

  describe('extension runs and the attention mark', () => {
    const message = (id: string, role: 'user' | 'assistant' | 'system', content: string) => ({ id, conversation_id: 'c1', role, content, created_at: '2026-10-22T10:00:00.000Z' })

    async function openWith(messages: ReturnType<typeof message>[], extensions?: MissionExtensions, listed: string[] = ['c1']) {
      vi.mocked(agentApi.listAgentConversations).mockResolvedValue(listed.map(conversation) as never)
      vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conversation('c1'), messages } as never)
      renderPanel(extensions)
      await waitFor(() => expect(chat).not.toBeNull())
      await act(async () => { chat!.open() })
      await act(async () => { await chat!.selectConversation('c1') })
    }

    it('an extension run that waits for the person feeds the mission list attention dot; a calm one does not', async () => {
      let tone: 'decision' | 'info' = 'info'
      const RUNS: MissionExtensions = {
        useLiveRuns: () => [{ key: 'spec:7', label: 'Spec', tone, headline: 'Ready to review' }],
      }
      await openWith([message('m1', 'user', 'hi')], RUNS)
      await screen.findByTestId('mission-run-strip')
      expect(chat!.attentionConversationIds.has('c1')).toBe(false)
      tone = 'decision'
      // Re-render with the new tone (the slot is read on render).
      await act(async () => { await chat!.selectConversation('c1') })
      await waitFor(() => expect(chat!.attentionConversationIds.has('c1')).toBe(true))
    })

    it('an extension with an app-wide attention source feeds the dot for missions that are not open, live, and the strip leaves its runs to it', async () => {
      // A tiny external store standing in for the extension's own app-wide watch.
      let attention: ReadonlyMap<string, ReadonlySet<string>> = new Map()
      const listeners = new Set<() => void>()
      const setAttention = (next: ReadonlyMap<string, ReadonlySet<string>>) => { attention = next; for (const l of listeners) l() }
      const seen: string[][] = []
      const RUNS: MissionExtensions = {
        // The open mission's run waits for the person, but the extension owns its attention.
        useLiveRuns: () => [{ key: 'spec:7', label: 'Spec', tone: 'decision', headline: 'Waiting' }],
        useRunAttention: (conversations) => {
          seen.push(conversations.map((c) => c.id))
          return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => attention)
        },
      }
      await openWith([message('m1', 'user', 'hi')], RUNS, ['c1', 'c2'])
      await screen.findByTestId('mission-run-strip')
      // The strip does not report the extension's runs: no dot from the open mission's strip.
      expect(chat!.attentionConversationIds.has('c1')).toBe(false)
      // The hook sees every listed mission, open or not.
      await waitFor(() => expect(seen.at(-1)).toEqual(['c1', 'c2']))
      // A mission that is NOT open gets the dot live, and loses it when the run stops waiting.
      act(() => setAttention(new Map([['c2', new Set(['spec:9'])]])))
      await waitFor(() => expect(chat!.attentionConversationIds.has('c2')).toBe(true))
      expect(chat!.attentionConversationIds.has('c1')).toBe(false)
      act(() => setAttention(new Map()))
      await waitFor(() => expect(chat!.attentionConversationIds.has('c2')).toBe(false))
    })

    it('rows of the old flow (a mission from before Specs) are skipped: no line, no card, no error', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      await openWith([
        message('m1', 'assistant', 'before'),
        message('b1', 'system', JSON.stringify({ kind: 'flow-boundary', flowId: 'f1', event: 'entered', reason: 'started', branch: 'feat/7-calm', at: '' })),
        message('m2', 'assistant', 'after'),
      ])
      expect(await screen.findByText('after')).toBeInTheDocument()
      expect(screen.getByText('before')).toBeInTheDocument()
      expect(screen.queryByTestId('agent-flow-boundary')).toBeNull()
      expect(screen.queryByTestId('agent-message-mode-mark')).toBeNull()
      expect(screen.queryByText(/flow-boundary/)).toBeNull()
      warn.mockRestore()
    })
  })

  describe('option chips', () => {
    const OPTIONS_REPLY = 'Which trail should the cursor leave?\n\n```options\n["Particle trail", "Solid trail", "No trail"]\n```'
    const message = (id: string, role: 'user' | 'assistant', content: string) => ({ id, conversation_id: 'c1', role, content, created_at: '2026-10-22T10:00:00.000Z' })

    async function openWithOptions(extensions?: MissionExtensions) {
      vi.mocked(agentApi.listAgentConversations).mockResolvedValue([conversation('c1')] as never)
      vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
        conversation: conversation('c1'),
        messages: [message('m1', 'user', 'make the cursor fun'), message('m2', 'assistant', OPTIONS_REPLY)],
      } as never)
      renderPanel(extensions)
      await waitFor(() => expect(chat).not.toBeNull())
      await act(async () => { chat!.open() })
      await act(async () => { await chat!.selectConversation('c1') })
      return screen.findByRole('button', { name: 'Solid trail' })
    }

    it('renders the options of the agent as chips and sends a pick normally when the agent is idle', async () => {
      const chip = await openWithOptions(BUILD_MODE)
      expect(screen.getByRole('button', { name: 'Particle trail' })).toBeInTheDocument()
      expect(screen.queryByText(/```options/)).toBeNull()
      await act(async () => { fireEvent.click(chip) })
      await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
      expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][1]).toBe('Solid trail')
      expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]).not.toHaveProperty('deliveryMode')
    })

    it('keeps the chips while the agent is busy; a pick steers into the running turn, once', async () => {
      await openWithOptions(BUILD_MODE)
      // A busy continuation turn (no newer settled message yet): the server streams.
      act(() => { turnEvents((message) => wsHandler?.(message), 'c1').say('Working on it') })
      await waitFor(() => expect(streaming).toBe(true))
      vi.mocked(agentApi.sendAgentMessage).mockClear()
      vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'steer' })
      const chip = screen.queryByRole('button', { name: 'Solid trail' })
      expect(chip).not.toBeNull()
      await act(async () => { fireEvent.click(chip!) })
      await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
      expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][1]).toBe('Solid trail')
      expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]).toMatchObject({ deliveryMode: 'steer' })
      // A second tap on the same option within seconds is the same answer.
      const again = screen.queryByRole('button', { name: 'Solid trail' })
      if (again) await act(async () => { fireEvent.click(again) })
      expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1)
    })

    it('goes once the person has decided it by another way, and what is asked later is offered', async () => {
      let answeredAt: number | undefined
      const DECIDES: MissionExtensions = { useConversationMode: () => answeredAt === undefined ? null : { answeredAt } }
      const box = async (): Promise<HTMLElement> => screen.findByRole('textbox')
      await openWithOptions(DECIDES)
      // It is being done: from the moment they press it on the card.
      answeredAt = Infinity
      await act(async () => { await chat!.selectConversation('c1') })
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Solid trail' })).toBeNull())
      expect(screen.getByText('Which trail should the cursor leave?')).toBeInTheDocument()
      // Nor do the keys that pick one answer it.
      fireEvent.keyDown(await box(), { key: '2', code: 'Digit2', altKey: true })
      expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
      answeredAt = Date.parse('2026-10-22T09:59:00.000Z')
      await act(async () => { await chat!.selectConversation('c1') })
      expect(await screen.findByRole('button', { name: 'Solid trail' })).toBeInTheDocument()
    })

    it('without a mode that steers, a busy turn still suppresses the chips', async () => {
      await openWithOptions()
      act(() => { turnEvents((message) => wsHandler?.(message), 'c1').say('Working on it') })
      await waitFor(() => expect(streaming).toBe(true))
      expect(screen.queryByRole('button', { name: 'Solid trail' })).toBeNull()
    })
  })
})
