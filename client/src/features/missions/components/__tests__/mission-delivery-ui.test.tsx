import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

// Input delivery as the person sees it: a turn the agent runs on its own makes
// the mission busy (Stop, queue), a mission of a project steers by default, a repeated
// message is one message, and the quiet delivery/autonomy lines. Harness mirrors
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
  pinned_project_id: null, created_at: '', updated_at: '',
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
    getAgentModels: vi.fn(async () => ({ models: [{ value: 'sonnet', label: 'Sonnet 5.6', default: true }], supportsImageInput: true, customModelAliases: false, efforts: ['low', 'medium', 'high'] })),
    getMissionPlanReminder: vi.fn(),
    patchMissionPlanReminder: vi.fn(),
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
      return id === 'c1' && agentTurn ? { ...(view ?? emptySession()), backgroundTurn: { turnId: 'cli-1', origin: 'subagent', triggeredBy: [] } } : view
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
import { MissionPlanReminderPanel } from '../MissionPlanReminderPanel'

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

async function openMission(extensions?: MissionExtensions, pinned_project_id: string | null = null) {
  const mission = { ...conversation('c1'), pinned_project_id }
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([mission] as never)
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: mission, messages: [] } as never)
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

describe('what is added while the agent works in a mission of a project', () => {
  const sent = () => vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)![2]

  it('reaches the turn that runs, at its next step, and nothing has to be chosen', async () => {
    agentTurn = true
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'steer' })
    const box = await openMission(undefined, 'p1')
    expect(box).toHaveAttribute('data-placeholder', 'Add to what the agent is doing — it reads it at its next step')
    // What is being defined is not cut: that is of a build.
    expect(screen.queryByTestId('agent-composer-interrupt')).toBeNull()
    inputEditor(box, 'And the names in capitals')
    await act(async () => { fireEvent.click(screen.getByTestId('agent-composer-steer')) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
    expect(sent()).toMatchObject({ deliveryMode: 'steer' })
    await waitFor(() => expect(queued.map((item) => item.deliveryMode)).toEqual(['steer']))
  })

  it('waits for the next turn when they say so', async () => {
    agentTurn = true
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: true, deliveryMode: 'queue' })
    const box = await openMission(undefined, 'p1')
    inputEditor(box, '/queue then tell me what it costs')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(1))
    expect(sent()).toMatchObject({ deliveryMode: 'queue' })
    await waitFor(() => expect(queued.map((item) => item.deliveryMode)).toEqual(['queue']))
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

describe('quiet delivery lines (and automatic continuations already in a history)', () => {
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

  it('says what a Spec that is built alone waits for, in the same line until it is over, with what was said when it is opened', () => {
    const wait = (over: Record<string, unknown>) => parseMissionHealthRow(row({ kind: 'rail-wait', v: 1, since: 't', dedupeKey: 'rail-wait:t', ...over }))!
    const line = () => screen.getByTestId('agent-mission-health-line'), detail = () => screen.queryByTestId('agent-mission-health-detail')
    const { rerender } = render(<AgentMissionHealthLine row={wait({ code: 'waiting-network' })} />)
    expect(line()).toHaveTextContent(/^Waiting for the connection to come back\.$/)
    // Nothing was said: there is nothing to open.
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<AgentMissionHealthLine row={wait({ code: 'waiting-provider', said: 'It answers 529.' })} />)
    expect(line()).toHaveTextContent("Waiting for the provider’s service to work again.")
    fireEvent.click(line())
    expect(detail()).toHaveTextContent(/^It answers 529\.$/)
    rerender(<AgentMissionHealthLine row={wait({ code: 'waiting-provider', said: 'It answers 529.', isOver: true })} />)
    expect(line()).toHaveTextContent('The wait is over')
    expect(detail()).toHaveTextContent("Waiting for the provider’s service to work again.It answers 529.")
    // Its sentence says already what was said.
    rerender(<AgentMissionHealthLine row={wait({ code: 'waiting-delivery', said: 'could not read Username' })} />)
    expect(line()).toHaveTextContent('Its work is finished, but it could not be delivered: could not read Username')
    expect(detail()).toBeNull()
    expect(parseMissionHealthRow(row({ kind: 'rail-wait', code: 'waiting-moon' }))).toBeNull()
  })
})

describe('Advanced plan reminder settings', () => {
  const view = (patch: Partial<agentApi.MissionPlanReminderView> = {}): agentApi.MissionPlanReminderView => ({
    settings: { planNudge: true, planStaleMinutes: 10 },
    overrides: {}, defaults: { planNudge: true, planStaleMinutes: 10 }, ...patch,
  })

  it('shows only the plan reminder: no automatic continuation, daily cap or background hours', async () => {
    vi.mocked(agentApi.getMissionPlanReminder).mockResolvedValue(view())
    render(<MissionPlanReminderPanel conversationId="c1" onBack={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('mission-plan-reminder-nudge')).toBeChecked())
    expect(screen.getByTestId('mission-plan-reminder-panel')).toHaveTextContent('Keep the plan current')
    for (const gone of ['mission-autonomy-auto-continue', 'mission-autonomy-per-day', 'mission-autonomy-hours', 'mission-autonomy-used']) {
      expect(screen.queryByTestId(gone)).toBeNull()
    }
    expect(screen.queryByTestId('mission-plan-reminder-reset')).toBeNull()
  })

  it('turns off or tunes the stale-plan reminder, clamps the minutes and restores the defaults', async () => {
    const changed = (planNudge: boolean, planStaleMinutes = 10) => view({ settings: { planNudge, planStaleMinutes }, overrides: { ...(planNudge ? {} : { planNudge }), ...(planStaleMinutes !== 10 ? { planStaleMinutes } : {}) } })
    vi.mocked(agentApi.getMissionPlanReminder).mockResolvedValue(view())
    vi.mocked(agentApi.patchMissionPlanReminder).mockResolvedValueOnce(changed(true, 2)).mockResolvedValueOnce(changed(false, 2))
    render(<MissionPlanReminderPanel conversationId="c1" onBack={() => {}} />)
    const nudge = await screen.findByTestId('mission-plan-reminder-nudge')
    await waitFor(() => expect(nudge).not.toBeDisabled())
    const stale = screen.getByTestId('mission-plan-reminder-stale')
    await waitFor(() => expect(stale).toHaveValue(10))
    fireEvent.change(stale, { target: { value: '1' } })
    await act(async () => { fireEvent.blur(stale) })
    expect(agentApi.patchMissionPlanReminder).toHaveBeenCalledWith('c1', { planStaleMinutes: 2 })
    await act(async () => { fireEvent.click(screen.getByTestId('mission-plan-reminder-nudge')) })
    expect(agentApi.patchMissionPlanReminder).toHaveBeenLastCalledWith('c1', { planNudge: false })
    await waitFor(() => expect(screen.getByTestId('mission-plan-reminder-stale')).toBeDisabled())
    vi.mocked(agentApi.patchMissionPlanReminder).mockResolvedValue(view())
    await act(async () => { fireEvent.click(screen.getByTestId('mission-plan-reminder-reset')) })
    expect(agentApi.patchMissionPlanReminder).toHaveBeenLastCalledWith('c1', null)
    await waitFor(() => expect(screen.queryByTestId('mission-plan-reminder-reset')).toBeNull())
  })
})
