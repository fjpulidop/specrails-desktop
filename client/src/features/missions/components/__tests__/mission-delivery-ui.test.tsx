import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

// Input delivery as the person sees it: a turn the agent runs on its own makes
// the mission busy (Stop, queue), Intent steers by default, a repeated message
// is one message, and the quiet delivery/autonomy lines. Harness mirrors
// flow-extension-seam (same mocks).

vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({ registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' }),
}))

const projects = [{ id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' }]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }),
}))

const conversation = (id: string) => ({
  id, title: null, provider: 'claude', model: null, session_id: null,
  pinned_project_id: null, tier_level: 3 as const, created_at: '', updated_at: '',
})

vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => []),
    createAgentConversation: vi.fn(async () => conversation('c1')),
    getAgentConversation: vi.fn(async () => ({ conversation: conversation('c1'), messages: [] })),
    patchAgentConversation: vi.fn(async () => conversation('c1')),
    sendAgentMessage: vi.fn(async () => ({ queued: true })),
    listAgentAttachments: vi.fn(async () => []),
    abortAgentTurn: vi.fn(async () => {}),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAgentModels: vi.fn(async () => ({ models: [{ value: 'sonnet', label: 'Sonnet 5.5', default: true }], supportsImageInput: true, customModelAliases: false, efforts: ['low', 'medium', 'high'] })),
    getMissionAutonomy: vi.fn(),
    patchMissionAutonomy: vi.fn(),
  }
})

// The agent runs a turn of its own in mission c1 while `agentTurn` is set.
let agentTurn = false
vi.mock('../../context/MissionSessionsContext', async (orig) => {
  const actual = await orig<typeof import('../../context/MissionSessionsContext')>()
  const { emptySession } = await import('../../lib/mission-sessions')
  return {
    ...actual,
    useMissionSession: (id: string | null | undefined) => {
      const view = actual.useMissionSession(id)
      return id === 'c1' && agentTurn ? { ...(view ?? emptySession()), backgroundTurn: { turnId: 'cli-1', origin: 'subagent', triggeredBy: [], text: 'Checking the suite…' } } : view
    },
  }
})

vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: true }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }))

import * as agentApi from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { useActiveQueued } from '../../hooks/useAgentLive'
import { AgentWorkspaceProvider } from '../../context/AgentWorkspaceContext'
import { UiModeProvider } from '../../../../context/UiModeContext'
import { __clearComposerDrafts } from '../../lib/agent-composer-drafts'
import { inputEditor } from './editor-harness'
import { MissionExtensionsProvider, type MissionExtensions } from '../../context/MissionExtensionsContext'
import { AgentMissionHealthLine, parseMissionHealthRow } from '../AgentMissionHealthLine'
import { MissionAutonomyPanel } from '../MissionAutonomyPanel'

let chat: ReturnType<typeof useAgentChat> | null = null
let queued: readonly { queueId: string; deliveryMode?: string }[] = []
function Probe() { chat = useAgentChat(); queued = useActiveQueued(); return null }

const INTENT: MissionExtensions = { useConversationMode: () => ({ attributes: { 'data-flow': 'active' }, gitBranch: null, interruptWhileBusy: true }) }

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

async function openMission(extensions?: MissionExtensions) {
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([conversation('c1')] as never)
  renderPanel(extensions)
  await waitFor(() => expect(chat).not.toBeNull())
  await act(async () => { chat!.open() })
  await act(async () => { await chat!.selectConversation('c1') })
  return screen.findByRole('textbox')
}

beforeEach(() => {
  vi.clearAllMocks()
  __clearComposerDrafts()
  chat = null
  queued = []
  agentTurn = false
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conversation('c1'), messages: [] } as never)
  vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true })
  vi.mocked(agentApi.listAgentAttachments).mockResolvedValue([])
})

describe('a turn the agent runs on its own', () => {
  it('makes the mission busy: Stop is offered and a message waits as a chip, never a second turn', async () => {
    agentTurn = true
    const box = await openMission()
    expect(box).toHaveAttribute('data-placeholder', 'Add a message to the queue…')
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    inputEditor(box, 'me recibes?')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]).not.toHaveProperty('deliveryMode')
    await waitFor(() => expect(queued.map((item) => item.deliveryMode)).toEqual(['queue']))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop' })) })
    expect(agentApi.abortAgentTurn).toHaveBeenCalledWith('c1')
  })

  it('in Intent, a message steers into the agent\'s own turn (nothing to choose)', async () => {
    agentTurn = true
    const box = await openMission(INTENT)
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'steer' })
    inputEditor(box, 'Hola?')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]).toMatchObject({ deliveryMode: 'steer' })
    expect(screen.getByTestId('agent-composer-interrupt')).toBeInTheDocument()
  })
})

describe('a repeated message', () => {
  it('is one message: the server answers with the earlier queueId and this send leaves no second chip', async () => {
    agentTurn = true
    const box = await openMission()
    inputEditor(box, 'Option B')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(queued).toHaveLength(1))
    const first = queued[0]!.queueId
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, duplicate: true, duplicateOf: first, deliveryMode: 'queue' })
    inputEditor(box, 'Option B')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(queued.map((item) => item.queueId)).toEqual([first]))
  })
})

describe('quiet delivery and autonomy lines', () => {
  const row = (content: Record<string, unknown>) => JSON.stringify(content)

  it('parses only real events and ignores other rows', () => {
    expect(parseMissionHealthRow(row({ kind: 'mission-healed', action: 'released-input', detail: 'x', at: 't' }))).toEqual({ kind: 'mission-healed', action: 'released-input', at: 't' })
    expect(parseMissionHealthRow(row({ kind: 'mission-healed', action: 'unknown' }))).toBeNull()
    expect(parseMissionHealthRow(row({ kind: 'mission-auto-continue', status: 'continued', reason: 'limit', attempt: 2, max: 6, at: 't' }))).toMatchObject({ status: 'continued', reason: 'limit', attempt: 2, max: 6 })
    expect(parseMissionHealthRow(row({ kind: 'flow-boundary' }))).toBeNull()
    expect(parseMissionHealthRow('not json')).toBeNull()
  })

  it('renders a heal as one line that expands to say why', () => {
    render(<AgentMissionHealthLine row={{ kind: 'mission-healed', action: 'released-input', at: null }} />)
    const line = screen.getByTestId('agent-mission-health-line')
    expect(line).toHaveTextContent('Delivered your message')
    expect(screen.queryByTestId('agent-mission-health-detail')).toBeNull()
    fireEvent.click(line)
    expect(screen.getByTestId('agent-mission-health-detail')).toHaveTextContent('busy with background work')
  })

  it('renders an automatic continuation and a reached cap', () => {
    const { rerender } = render(<AgentMissionHealthLine row={{ kind: 'mission-auto-continue', status: 'continued', reason: 'stalled', attempt: 1, max: 6, at: null }} />)
    expect(screen.getByTestId('agent-mission-health-line')).toHaveTextContent('Continued on its own (1 of 6 today)')
    fireEvent.click(screen.getByTestId('agent-mission-health-line'))
    expect(screen.getByTestId('agent-mission-health-detail')).toHaveTextContent('stopped making progress')
    rerender(<AgentMissionHealthLine row={{ kind: 'mission-auto-continue', status: 'capped', reason: 'limit', attempt: null, max: 6, at: null }} />)
    expect(screen.getByTestId('agent-mission-health-line')).toHaveTextContent('Paused: 6 automatic continuations reached today')
  })
})

describe('Advanced autonomy settings', () => {
  const view = (patch: Partial<agentApi.MissionAutonomyView> = {}): agentApi.MissionAutonomyView => ({
    settings: { autoContinue: true, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8 },
    overrides: {}, defaults: { autoContinue: true, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8 },
    continues: ['2026-12-12T02:00:00.000Z'], applies: true, ...patch,
  })

  it('shows the defaults, saves a change and restores the defaults', async () => {
    vi.mocked(agentApi.getMissionAutonomy).mockResolvedValue(view())
    vi.mocked(agentApi.patchMissionAutonomy).mockResolvedValue(view({ settings: { autoContinue: false, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8 }, overrides: { autoContinue: false } }))
    render(<MissionAutonomyPanel conversationId="c1" onBack={() => {}} />)
    const toggle = await screen.findByTestId('mission-autonomy-auto-continue')
    await waitFor(() => expect(toggle).toBeChecked())
    expect(screen.getByTestId('mission-autonomy-used')).toHaveTextContent('1 of 6 used in the last 24 h')
    expect(screen.queryByTestId('mission-autonomy-reset')).toBeNull()
    await act(async () => { fireEvent.click(toggle) })
    expect(agentApi.patchMissionAutonomy).toHaveBeenCalledWith('c1', { autoContinue: false })
    await waitFor(() => expect(toggle).not.toBeChecked())
    vi.mocked(agentApi.patchMissionAutonomy).mockResolvedValue(view())
    await act(async () => { fireEvent.click(screen.getByTestId('mission-autonomy-reset')) })
    expect(agentApi.patchMissionAutonomy).toHaveBeenLastCalledWith('c1', null)
  })

  it('clamps a number and says when the mission is not autonomous', async () => {
    vi.mocked(agentApi.getMissionAutonomy).mockResolvedValue(view({ applies: false }))
    vi.mocked(agentApi.patchMissionAutonomy).mockResolvedValue(view({ applies: false, settings: { autoContinue: true, maxAutoContinuesPerDay: 24, backgroundMaxHours: 8 } }))
    render(<MissionAutonomyPanel conversationId="c1" onBack={() => {}} />)
    expect(await screen.findByText(/Autonomous permission level/)).toBeInTheDocument()
    const perDay = await screen.findByTestId('mission-autonomy-per-day')
    await waitFor(() => expect(perDay).toHaveValue(6))
    fireEvent.change(perDay, { target: { value: '99' } })
    await act(async () => { fireEvent.blur(perDay) })
    expect(agentApi.patchMissionAutonomy).toHaveBeenCalledWith('c1', { maxAutoContinuesPerDay: 24 })
  })

  it('turns off or tunes the stale-plan reminder (every mission), and hides it on a server without it', async () => {
    const withPlan = (planNudge: boolean) => view({ applies: false, settings: { autoContinue: true, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8, planNudge, planStaleMinutes: 10 } })
    vi.mocked(agentApi.getMissionAutonomy).mockResolvedValue(withPlan(true))
    vi.mocked(agentApi.patchMissionAutonomy).mockResolvedValueOnce(withPlan(true)).mockResolvedValueOnce(withPlan(false))
    const { unmount } = render(<MissionAutonomyPanel conversationId="c1" onBack={() => {}} />)
    const nudge = await screen.findByTestId('mission-autonomy-plan-nudge')
    expect(nudge).toBeChecked()
    expect(screen.getByTestId('mission-autonomy-plan')).toHaveTextContent('Keep the plan current')
    const stale = screen.getByTestId('mission-autonomy-plan-stale')
    fireEvent.change(stale, { target: { value: '1' } })
    await act(async () => { fireEvent.blur(stale) })
    expect(agentApi.patchMissionAutonomy).toHaveBeenCalledWith('c1', { planStaleMinutes: 2 })
    await act(async () => { fireEvent.click(nudge) })
    expect(agentApi.patchMissionAutonomy).toHaveBeenLastCalledWith('c1', { planNudge: false })
    await waitFor(() => expect(screen.getByTestId('mission-autonomy-plan-stale')).toBeDisabled())
    unmount()
    vi.mocked(agentApi.getMissionAutonomy).mockResolvedValue(view())
    render(<MissionAutonomyPanel conversationId="c1" onBack={() => {}} />)
    await screen.findByTestId('mission-autonomy-auto-continue')
    expect(screen.queryByTestId('mission-autonomy-plan')).toBeNull()
  })
})
