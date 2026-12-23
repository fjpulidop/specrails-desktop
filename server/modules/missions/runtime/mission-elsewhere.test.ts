// A mission that changes hands between the person's computers, through the real mission manager, its Core sessions and the
// app's database; only Core's own process is simulated.
import { EventEmitter } from 'events'
import { Readable } from 'stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('./agent-cwd-manager', () => ({ ensureAgentCwd: () => '/tmp/agent-cwd-test', ensureAgentConversationCwd: (id: string) => `/tmp/agent-cwd-test/conversations/${id}`, ensureAgentProjectCwd: (id: string) => `/tmp/agent-cwd-test/projects/${id}` }))
vi.mock('../../../agent-mcp-config', () => ({ prepareAgentMcp: vi.fn(() => ({ extraArgs: [], env: {} })), prepareAgentMcpSpec: vi.fn(() => []), removeAgentCapabilityFile: vi.fn() }))
vi.mock('../../../attachment-manager', () => ({ attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}), importAgentGeneratedImage: vi.fn(() => null) }, USER_ATTACHMENT_SYSTEM_NOTE: '' }))

import { spawn as mockSpawn } from 'child_process'
import '../../../providers'
import type { DbInstance } from '../../../db'
import { getDesktopSetting, initDesktopDb } from '../../../desktop-db'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability, verifyAgentCapability } from '../../../mcp/agent-capability'
import { getAdapter } from '../../../providers/registry'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { addAgentMessage, createAgentConversation, findAgentSystemMessages, getAgentConversation, listAgentMessages, updateAgentConversation } from '../../agents/runtime/agent-store'
import { runPortLeases } from '../../terminals/runtime/run-port-leases'
import { bindMissionHomes, MISSION_ELSEWHERE, MissionElsewhereError, setMissionHome, settleMissionHome } from '../../agents/runtime/mission-home'
import { AgentChatManager } from './agent-chat-manager'
import { setAgentChatManager } from './agent-chat-registry'
import { FLOW_SESSION_BOUNDARY } from './flow-turn-context'
import { decorateAgentInputMessages, getAgentInput } from './agent-input-store'
import { getMissionCoreSession, setSessionContextUsage } from './agent-session-store'
import { MissionCoreSessions } from './mission-core-sessions'
import { MISSION_NETWORK_WAIT_KIND, listNetworkWaits, writeNetworkWait } from './mission-network-wait'
import { currentMissionPlan, publishMissionPlan, type MissionPlanRow, type PlanStepStatus } from './mission-plan'
import { buildMovedMissionSeed, MOVED_SEED_CHARS, SESSION_SUMMARY_KIND } from './mission-session-summary'

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }
type Body = SessionEvent extends infer Event ? Event extends SessionEvent ? Omit<Event, 'at'> : never : never

class FakeCoreHost implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, reasoning: true, images: true, structuredOutput: true } }],
  } as unknown as InitializeResult
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  closed = new Set<string>()
  /** Its turns say something and go on until they are interrupted. */
  endless = false
  failure: string | null = null
  private turn = 0
  private open: { sessionId: string; turnId: string; inputId: string } | null = null
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    if (method === 'session.open') {
      if (params.resume && (this.closed.has(sessionId) || !this.journals.has(sessionId))) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
      if (!params.resume) this.journals.set(sessionId, [])
      return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length } } as T
    }
    if (method === 'session.update') return { outcome: 'applied' } as T
    if (method === 'session.list') return { sessions: [] } as T
    if (method === 'session.events') return { events: (this.journals.get(sessionId) ?? []).filter(({ seq }) => seq > Number(params.afterSeq)), hasMore: false } as T
    if (method === 'session.snapshot') return { status: 'open', phase: 'idle', openTurn: null, inputs: {} } as T
    if (method === 'session.close') this.closed.add(sessionId)
    if (method === 'session.interrupt' && this.open?.sessionId === sessionId) {
      const { turnId, inputId } = this.open
      this.open = null
      setImmediate(() => this.emit(sessionId, [{ type: 'turn.completed', turnId, status: 'stopped', text: 'Half of the answer', usage }, { type: 'input.state', inputId, state: 'completed', turnId }, { type: 'session.phase', phase: 'idle' }] as Body[]))
    }
    if (method === 'session.send') {
      if (this.closed.has(sessionId)) throw new SessionRequestError('Closed', { code: 'session_closed', retryable: false })
      const { inputId, text, delivery } = params.input as { inputId: string; text: string; delivery: 'queue' }
      const turnId = `t${++this.turn}`, { failure, endless } = this
      this.emit(sessionId, [{ type: 'input.accepted', inputId, delivery, text }, { type: 'session.provider-ref', providerSessionRef: `thread of ${sessionId}` }] as Body[])
      if (endless) this.open = { sessionId, turnId, inputId }
      setImmediate(() => this.emit(sessionId, [
        { type: 'input.state', inputId, state: 'started' }, { type: 'session.phase', phase: 'turn' }, { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
        ...(endless ? [{ type: 'turn.output', turnId, channel: 'text', delta: 'Half of the answer' }] : [
          ...(failure ? [] : [{ type: 'turn.output', turnId, channel: 'text', delta: `reply ${turnId}` }]),
          failure ? { type: 'turn.completed', turnId, status: 'failed', text: failure, error: failure, failure: { kind: 'provider_unavailable', network: true }, usage } : { type: 'turn.completed', turnId, status: 'completed', text: `reply ${turnId}`, usage },
          { type: 'input.state', inputId, state: 'completed', turnId }, { type: 'session.phase', phase: 'idle' },
        ]),
      ] as Body[]))
      return { inputId, state: 'accepted' } as T
    }
    return {} as T
  }
  emit(sessionId: string, bodies: Body[]): void {
    const journal = this.journals.get(sessionId) ?? []
    this.journals.set(sessionId, journal)
    for (const body of bodies) { const envelope = { sessionId, seq: journal.length + 1, event: { ...body, at: '2026-12-23T10:00:00.000Z' } as SessionEvent }; journal.push(envelope); for (const listener of this.events) listener(envelope) }
  }
  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged() { return () => {} }
  onClose() { return () => {} }
  async close() {}
}
async function waitFor(condition: () => boolean): Promise<void> {
  const start = Date.now()
  while (!condition()) { if (Date.now() - start > 3000) throw new Error('waitFor timed out'); await new Promise(resolve => setTimeout(resolve, 5)) }
}

let db: DbInstance, host: FakeCoreHost, manager: AgentChatManager, told: Array<Record<string, unknown>>, mission: string
/** Core takes this long to start. */
let launching: Promise<unknown>
let cores: MissionCoreSessions
/** Whether its API answers. */
let provider: 'up' | 'down'

const startManager = (): AgentChatManager => {
  const made = new AgentChatManager(message => told.push(message as unknown as Record<string, unknown>), db, 4200, null)
  const registry = new SessionHostRegistry({ launcher: { launch: async () => { await launching; return host } }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
  cores = new MissionCoreSessions({
    db, registry, port: 4200, broadcast: message => told.push(message), adapterFor: getAdapter, availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null,
    revokeCapability: revokeAgentCapability, subagentPolicy: () => 'enabled', promptGraceMs: 30,
  })
  made.setCoreSessions(cores)
  made.setNetworkProbe(async () => provider)
  setAgentChatManager(made)
  return made
}
beforeEach(() => {
  _resetAgentCapabilitiesForTest()
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(process, 'kill').mockImplementation(() => true)
  // The title is written by a child of its own: it ends at once.
  vi.mocked(mockSpawn).mockImplementation((() => {
    const child = Object.assign(new EventEmitter(), { stdout: new Readable({ read() {} }), stderr: new Readable({ read() {} }), pid: 1, kill: vi.fn() })
    setImmediate(() => { child.stdout.push(null); child.stderr.push(null); child.emit('close', 0) })
    return child
  }) as never)
  vi.stubEnv('SPECRAILS_MISSION_SUPERVISOR_MS', '0')
  bindMissionHomes({ isHere: id => id === 'laptop', nameOf: id => ({ laptop: 'Laptop', tower: 'Tower' })[id] ?? '' })
  db = initDesktopDb(':memory:'); host = new FakeCoreHost(); told = []; launching = Promise.resolve(); provider = 'down'
  manager = startManager()
  mission = createAgentConversation(db, { title: 'Checkout', provider: 'claude', model: 'haiku' }).id
})
afterEach(async () => { await manager.shutdown(); setAgentChatManager(null); db.close(); bindMissionHomes(null); vi.unstubAllEnvs(); vi.restoreAllMocks() })

const sent = (): Array<{ session: string; text: string }> => host.requests.filter(({ method }) => method === 'session.send').map(({ params }) => ({ session: String(params.sessionId), text: (params.input as { text: string }).text }))
const said = (): Array<[string, string]> => listAgentMessages(db, mission).filter(({ role }) => role !== 'system').map(({ role, content }) => [role, content])
const say = async (text: string): Promise<void> => { const before = sent().length; await manager.sendMessage(mission, text); await waitFor(() => sent().length > before && !manager.isBusy(mission)) }
const rows = (kind: string): Array<Record<string, unknown>> => findAgentSystemMessages(db, mission, content => content.includes(`"${kind}"`)).map(({ content }) => JSON.parse(content) as Record<string, unknown>)
/** As it arrives from the cloud: the row first, and then what follows from it. */
const goesTo = (computer: string): void => { setMissionHome(db, mission, computer); manager.missionLost(mission) }
const comesBack = (): void => { settleMissionHome(db, mission); manager.missionTaken(mission) }

describe('while another computer has it', () => {
  beforeEach(() => { setMissionHome(db, mission, 'tower') })

  it('nobody says anything in it: a person is told why, and what starts by itself is skipped', async () => {
    expect(() => manager.sendMessage(mission, 'Hello')).toThrow(MissionElsewhereError)
    await expect(manager.delegateSubagent(mission, {} as never)).rejects.toThrow('here it can only be read')
    await expect(manager.renewSessionWithSummary(mission, async () => { throw new Error('nothing is summarised') })).rejects.toMatchObject({ status: 409, code: MISSION_ELSEWHERE })
    await expect(manager.startAutomaticTurn(mission, 'Go on', { turnKey: 'rail:1', label: 'Specrails' })).resolves.toBe('skipped')
    expect(manager.postSystemRow(mission, { kind: 'note' }, 'note:1')).toBeNull()
    expect(manager.upsertSystemRow(mission, { kind: 'note' }, 'note:1')).toBeNull()
    expect([listAgentMessages(db, mission), host.requests, getAgentInput(db, mission, 'rail:1')]).toEqual([[], [], undefined])
  })

  it('a continue that was set before does nothing when its time comes, and ends nothing', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-23T10:00:00Z') })
    try {
      manager.scheduleLimitContinue(mission, '2026-12-23T10:01:00.000Z')
      await vi.advanceTimersByTimeAsync(5 * 60_000)
    } finally { vi.useRealTimers() }
    expect(host.requests).toEqual([])
  })

  it('neither does one on its way here, until it is here', () => {
    setMissionHome(db, mission, 'laptop')
    expect(() => manager.sendMessage(mission, 'Hello')).toThrow('is being brought to this computer')
  })
})

describe('another computer goes on with it', () => {
  it('during a turn: what it had said is kept, what waited stays as undelivered, and its session is not used again', async () => {
    host.endless = true
    void manager.sendMessage(mission, 'Build the checkout', { queueId: 'q-1' })
    await waitFor(() => String(manager.conversationLive(mission).streamingText).includes('Half'))
    void manager.sendMessage(mission, 'And the invoices', { queueId: 'q-2' })
    goesTo('tower')
    await waitFor(() => !manager.isBusy(mission) && host.closed.size > 0)
    expect(said()).toEqual([['user', 'Build the checkout'], ['user', 'And the invoices'], ['assistant', expect.stringContaining('Half of the answer')]])
    expect(decorateAgentInputMessages(db, listAgentMessages(db, mission)).find(({ content }) => content === 'And the invoices')).toMatchObject({ delivery_status: expect.stringMatching(/cancelled|interrupted/) })
    expect(manager.pendingMessages(mission)).toEqual([])
    expect(sent()).toHaveLength(1)
    expect(getAgentConversation(db, mission)).toMatchObject({ session_id: null, elsewhere: { name: 'Tower' } })
    expect(told).toContainEqual(expect.objectContaining({ type: 'agent_conversation_changed', conversationId: mission }))
    expect(getMissionCoreSession(db, mission).generation).toBe(1)
  })

  it('nothing continues it later: not the limit that resets, nor the network that comes back', async () => {
    host.failure = 'API Error: Connection error.'
    await manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => manager.networkWait(mission) !== null)
    manager.scheduleLimitContinue(mission, new Date(Date.now() + 3_600_000).toISOString())
    goesTo('tower')
    expect(manager.networkWait(mission)).toBeNull()
    expect(listNetworkWaits(db)).toEqual([])
    expect(manager.limitContinueAt(mission)).toBeNull()
    // Its card says that nobody waits any more, also in the other computer.
    expect(rows(MISSION_NETWORK_WAIT_KIND).at(-1)).toMatchObject({ status: 'cancelled' })
    host.failure = null
    manager.setNetworkProbe(async () => 'up')
    expect(await manager.probeNetworkNow(mission)).toBe('idle')
    expect(sent()).toHaveLength(1)
  })

  it('said twice, or of one that did nothing here, changes nothing', () => {
    goesTo('tower'); manager.missionLost(mission); manager.missionLost('a mission that is not here')
    expect(host.requests).toEqual([])
    expect(getMissionCoreSession(db, mission).generation).toBe(0)
  })
})

describe('a turn that is still being prepared', () => {
  /** Holds what a turn waits for before anything is sent. */
  const held = (): { until: Promise<void>; release: () => void } => { let release!: () => void; const until = new Promise<void>(resolve => { release = resolve }); return { until, release } }
  const settled = (): unknown[] => db.prepare('SELECT status, tokens_out FROM agent_invocations WHERE conversation_id = ?').all(mission) as unknown[]
  const errors = (): unknown[] => told.filter(({ type }) => type === 'agent_error')

  it('sends nothing when another computer goes on with the mission meanwhile', async () => {
    const core = held()
    launching = core.until
    const prepare = vi.spyOn(cores, 'prepareTurn')
    void manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => prepare.mock.calls.length === 1)
    goesTo('tower')
    core.release()
    await waitFor(() => !manager.isBusy(mission))
    expect([sent(), said(), errors()]).toEqual([[], [['user', 'Build the checkout']], []])
    expect(settled()).toEqual([{ status: 'aborted', tokens_out: null }])
    expect(cores.activeConversationIds()).toEqual([])
    // Nobody can use what it had been given.
    expect(verifyAgentCapability(prepare.mock.calls[0]![2].capability)).toBeNull()
    expect(getAgentConversation(db, mission)).toMatchObject({ session_id: null, elsewhere: { name: 'Tower' } })
  })

  it('nor when the person stops it, who is told that it stopped, and the next one runs', async () => {
    const core = held()
    launching = core.until
    const prepare = vi.spyOn(cores, 'prepareTurn')
    void manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => prepare.mock.calls.length === 1)
    expect(manager.abort(mission)).toBe(true)
    core.release()
    await waitFor(() => !manager.isBusy(mission))
    expect([sent(), errors()]).toEqual([[], []])
    await say('Build the invoices')
    expect(sent().map(({ text }) => text.includes('Build the invoices'))).toEqual([true])
    expect(said().at(-1)).toEqual(['assistant', 'reply t1'])
  })

  it('nor when Core fails to start after it was stopped: there is nothing to say about it', async () => {
    const core = held(), prepare = vi.spyOn(cores, 'prepareTurn').mockImplementationOnce(async () => { await core.until; throw new Error('Core did not start') })
    void manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => prepare.mock.calls.length === 1)
    manager.abort(mission)
    core.release()
    await waitFor(() => !manager.isBusy(mission))
    expect(errors()).toEqual([])
  })

  it('nor in the second try, after the session it had turned out to be closed', async () => {
    await say('Build the checkout')
    const second = held(), real = cores.prepareTurn.bind(cores)
    const { mock: { calls } } = vi.spyOn(cores, 'prepareTurn').mockImplementation(async (...args) => { if (calls.length === 2) await second.until; return real(...args) })
    const request = host.request.bind(host)
    host.request = async (method, params) => { if (method === 'session.send' && calls.length === 1) throw new SessionRequestError('Closed', { code: 'session_closed', retryable: false }); return request(method, params) }
    void manager.sendMessage(mission, 'And the invoices')
    await waitFor(() => calls.length === 2)
    goesTo('tower')
    second.release()
    await waitFor(() => !manager.isBusy(mission))
    expect(sent()).toHaveLength(1)
    expect(said().at(-1)).toEqual(['user', 'And the invoices'])
    expect(errors()).toEqual([])
  })

  it('nor in the checkout of a Spec, which waits for its ports', async () => {
    const ports = held(), ensure = vi.spyOn(runPortLeases, 'ensure').mockImplementation(async () => { await ports.until; return null as never })
    manager.setFlowTurnContext({ forConversation: () => ({ flowId: 'spec:1', coreSessionId: 'flow:spec:1:build:0', cwd: '/tmp/agent-cwd-test/spec', branch: 'spec/1', systemPrompt: 'Build it', policy: FLOW_SESSION_BOUNDARY }) })
    void manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => ensure.mock.calls.length === 1)
    goesTo('tower')
    ports.release()
    await waitFor(() => !manager.isBusy(mission))
    expect(sent()).toEqual([])
    expect(errors()).toEqual([])
  })
})

describe('the app is opened with a mission that waits for the network', () => {
  const PROJECT = 'p-shop'
  /** Closed so long after the network was lost, with a message that waits to be sent. */
  async function closedFor(minutes: number): Promise<void> {
    updateAgentConversation(db, mission, { pinned_project_id: PROJECT })
    host.failure = 'API Error: Connection error.'
    await manager.sendMessage(mission, 'Build the checkout')
    await waitFor(() => manager.networkWait(mission) !== null)
    void manager.sendMessage(mission, 'And the invoices', { queueId: 'q-held' })
    await manager.shutdown()
    const [{ state }] = listNetworkWaits(db), past = (iso: string): string => new Date(Date.parse(iso) - minutes * 60_000).toISOString()
    writeNetworkWait(db, mission, { ...state, since: past(state.since), deadline: past(state.deadline), nextProbeAt: past(state.nextProbeAt!) })
    host.failure = null
    provider = 'up'
  }
  const later = (ms = 60): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

  it('a week later the person decides, wherever its project is: nothing is sent', async () => {
    await closedFor(7 * 24 * 60)
    manager = startManager()
    await waitFor(() => manager.networkWait(mission)?.mode === 'manual')
    await later()
    expect(sent()).toHaveLength(1)
    expect(manager.pendingMessages(mission)).toMatchObject([{ queueId: 'q-held' }])
    expect(rows(MISSION_NETWORK_WAIT_KIND).at(-1)).toMatchObject({ status: 'expired' })
    // And the person may.
    manager.controlNetworkWait(mission, 'resume')
    await waitFor(() => sent().length === 3)
  })

  it('soon after, it goes on by itself as always, in a project that is only here', async () => {
    await closedFor(5)
    manager = startManager()
    manager.holdRestoredWaits(() => false, new Promise(() => {}))
    await waitFor(() => sent().length === 3)
  })

  it('of a project of the cloud, not before it is known whether another computer went on with it', async () => {
    await closedFor(5)
    let known!: () => void
    manager = startManager()
    manager.holdRestoredWaits(id => id === PROJECT, new Promise(resolve => { known = resolve }))
    await later()
    expect(sent()).toHaveLength(1)
    goesTo('tower')
    known()
    await later()
    expect(sent()).toHaveLength(1)
    expect([manager.networkWait(mission), manager.pendingMessages(mission)]).toEqual([null, []])
  })

  it('and when nobody did, or there is no connection to ask, it goes on then', async () => {
    await closedFor(5)
    let known!: () => void
    manager = startManager()
    manager.holdRestoredWaits(id => id === PROJECT, new Promise(resolve => { known = resolve }))
    await later()
    known()
    await waitFor(() => sent().length === 3)
    expect(sent()[1]!.text).toContain('The connection is back')
    expect(sent()[2]!.text).toContain('And the invoices')
  })
})

describe('this computer goes on with it', () => {
  const HEADING = '## The mission so far (it comes from another computer)'

  it('there and back: the next turn starts a session of its own from all that was said, and the ones after it do not repeat it', async () => {
    await say('Build the checkout')
    expect(sent()[0]!.text).not.toContain(HEADING)
    const first = sent()[0]!.session
    setSessionContextUsage(db, mission, first, { usedTokens: 900, windowTokens: 1000 } as never)
    goesTo('tower')
    addAgentMessage(db, { conversationId: mission, role: 'user', content: 'Take invoices as well' })
    addAgentMessage(db, { conversationId: mission, role: 'assistant', content: 'Both are built and pushed' })
    comesBack()
    expect(getAgentConversation(db, mission)).toMatchObject({ session_id: null })
    expect(getAgentConversation(db, mission)!.contextUsage ?? null).toBeNull()
    await say('Add the receipts')
    const [, back] = sent()
    expect(back!.session).not.toBe(first)
    expect(back!.text).toContain(HEADING)
    for (const words of ['Build the checkout', 'Take invoices as well', 'Both are built and pushed', 'Add the receipts']) expect(back!.text).toContain(words)
    await say('And the refunds')
    expect(sent()[2]).toMatchObject({ session: back!.session })
    expect(sent()[2]!.text).not.toContain('The mission so far')
    expect(host.closed).toEqual(new Set([first]))
  })

  it('one that was never here, also when the app is closed before its first turn', async () => {
    setMissionHome(db, mission, 'tower')
    for (let at = 0; at < 40; at++) addAgentMessage(db, { conversationId: mission, role: at % 2 ? 'assistant' : 'user', content: `Step ${at} of the plan` })
    comesBack()
    await manager.shutdown()
    manager = startManager()
    await say('Go on')
    // All of it, and not only the last dozen as when a session is renewed.
    expect(sent()[0]!.text).toContain(HEADING)
    expect(sent()[0]!.text).toContain('Step 0 of the plan')
    await say('More')
    expect(sent()[1]!.text).not.toContain('The mission so far')
  })

  it('a turn that got nowhere does not use up what the next one has to be told', async () => {
    setMissionHome(db, mission, 'tower')
    addAgentMessage(db, { conversationId: mission, role: 'user', content: 'Use the new prices' })
    comesBack()
    const request = host.request.bind(host)
    host.request = async (method, params) => { if (method === 'session.send') throw new SessionRequestError('No room', { code: 'busy', retryable: false }); return request(method, params) }
    await Promise.resolve(manager.sendMessage(mission, 'Go on')).catch(() => {})
    await waitFor(() => !manager.isBusy(mission))
    host.request = request
    await say('Go on, please')
    expect(sent()[0]!.text).toContain('Use the new prices')
  })

  it('its plan is the one that the other computer left, and this one does not go on writing the one it had', async () => {
    const plan = (cards: PlanStepStatus): Omit<MissionPlanRow, 'at'> => ({ kind: 'mission-plan', dedupeKey: 'mission-plan:1', title: 'Checkout', source: 'agent', steps: [{ id: 's1', content: 'Cards', status: cards }, { id: 's2', content: 'Invoices', status: 'pending' }] })
    addAgentMessage(db, { conversationId: mission, role: 'system', content: JSON.stringify({ ...plan('in_progress'), at: '2026-12-23T09:00:00.000Z' }) })
    expect(currentMissionPlan(mission)!.steps[0]).toMatchObject({ status: 'in_progress' })
    goesTo('tower')
    const before = listAgentMessages(db, mission).length
    publishMissionPlan(mission, { title: 'Checkout', steps: [{ content: 'Something else', status: 'pending' }] } as never, 'agent')
    expect(listAgentMessages(db, mission)).toHaveLength(before)
    addAgentMessage(db, { conversationId: mission, role: 'system', content: JSON.stringify({ ...plan('completed'), at: '2026-12-23T09:30:00.000Z' }) })
    comesBack()
    expect(currentMissionPlan(mission)!.steps[0]).toMatchObject({ content: 'Cards', status: 'completed' })
    await say('Go on')
    expect(sent()[0]!.text).toContain('Invoices')
  })

  it('a mission that is deleted forgets that it came from another computer', () => {
    comesBack()
    const mark = `mission_from_elsewhere:${mission}`
    expect(getDesktopSetting(db, mark)).toBeDefined()
    manager.forgetMission(mission)
    expect(getDesktopSetting(db, mark)).toBeUndefined()
  })
})

describe('what the other computer had said and arrives once it goes on here', () => {
  const LATE = '## Said in another computer (it has just arrived)', SEED = 'The mission so far'
  /** As it enters: in its place by date, and then its agent is told which ones are new. */
  function arrives(...messages: Array<['user' | 'assistant', string]>): string[] {
    const ids = messages.map(([role, content]) => addAgentMessage(db, { conversationId: mission, role, content }).id)
    for (const id of ids) db.prepare("UPDATE agent_messages SET created_at = '2026-12-01 10:00:00', remote_files = '[]' WHERE id = ?").run(id)
    manager.missionCaughtUp(mission, ids)
    return ids
  }
  const texts = (): string[] => sent().map(({ text }) => text)
  beforeEach(async () => { setMissionHome(db, mission, 'tower'); addAgentMessage(db, { conversationId: mission, role: 'user', content: 'Build the checkout' }); comesBack(); await say('Go on here') })

  it('is told after the next start when it arrives while the app is closing', async () => {
    const closing = manager.shutdown()
    arrives(['user', 'Take only cards'])
    await closing
    manager = startManager()
    await say('Go on')
    expect(texts()[1]).toContain(LATE)
    expect(texts()[1]).toContain('Take only cards')
    await say('And the receipts')
    expect(texts()[2]).not.toContain(LATE)
  })

  it('is told once, at the head of the next turn, in the same session, and starts none by itself', async () => {
    arrives(['user', 'Take only cards'], ['assistant', 'I propose two payment steps'])
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(texts()).toHaveLength(1)
    await say('Do what you just proposed')
    await say('And the receipts')
    expect(texts()[1]!.startsWith(LATE)).toBe(true)
    for (const words of ['Take only cards', 'I propose two payment steps']) expect(texts()[1]).toContain(words)
    expect(texts()[1]!.indexOf('I propose two payment steps')).toBeLessThan(texts()[1]!.indexOf('Do what you just proposed'))
    expect(texts()[1]).not.toContain(SEED)
    expect(texts()[2]).not.toContain('two payment steps')
    expect(new Set(sent().map(({ session }) => session)).size).toBe(1)
  })

  it('also when the app is closed before that turn; a message that was completed since is told as it is now, and not again', async () => {
    const [, last] = arrives(['user', 'Take only cards'], ['assistant', 'I propose'])
    await manager.shutdown()
    manager = startManager()
    db.prepare("UPDATE agent_messages SET content = 'I propose two payment steps' WHERE id = ?").run(last)
    await say('Do it')
    expect(texts()[1]).toContain('I propose two payment steps')
    db.prepare("UPDATE agent_messages SET content = 'I propose three payment steps' WHERE id = ?").run(last)
    await say('And now?')
    expect(texts()[2]).not.toContain(LATE)
    expect(db.prepare("SELECT key FROM desktop_settings WHERE key LIKE '%' || ? || '%'").all(mission)).toEqual([])
  })

  it('while a turn is running, the one after it is told; what the first turn here carried already is not told again', async () => {
    goesTo('tower'); comesBack()
    arrives(['assistant', 'The cards are done'])
    host.endless = true
    void manager.sendMessage(mission, 'Go on')
    await waitFor(() => String(manager.conversationLive(mission).streamingText).includes('Half'))
    arrives(['assistant', 'The invoices too'])
    host.endless = false
    manager.abort(mission)
    await waitFor(() => !manager.isBusy(mission))
    await say('What is left?')
    const [, first, second] = texts()
    expect(first).toContain(SEED)
    expect([first!.split('The cards are done').length, first!.includes('The invoices too')]).toEqual([2, false])
    expect([second!.includes(LATE), second!.includes('The invoices too')]).toEqual([true, true])
  })

  it('a turn that got nowhere does not use it up, and one that goes to another computer and back is told all of it at once', async () => {
    arrives(['user', 'Take only cards'])
    const request = host.request.bind(host)
    host.request = async (method, params) => { if (method === 'session.send') throw new SessionRequestError('No room', { code: 'busy', retryable: false }); return request(method, params) }
    await Promise.resolve(manager.sendMessage(mission, 'Go on')).catch(() => {})
    await waitFor(() => !manager.isBusy(mission))
    host.request = request
    await say('Go on, please')
    expect(texts()[1]!.split('Take only cards')).toHaveLength(2)
    arrives(['user', 'And transfers'])
    goesTo('tower'); comesBack()
    await say('And now the rest')
    expect(texts()[2]).toContain(SEED)
    expect([texts()[2]!.includes(LATE), texts()[2]!.split('And transfers').length]).toEqual([false, 2])
  })

  it('a mission that is deleted forgets it', () => {
    arrives(['user', 'Take only cards'])
    manager.forgetMission(mission)
    expect(db.prepare("SELECT key FROM desktop_settings WHERE key LIKE '%' || ? || '%'").all(mission)).toEqual([])
  })
})

describe('what its agent is told', () => {
  it('as many of the newest messages as fit, how many do not, and the last summary only when they do not reach it', () => {
    const at = (index: number, content: string, role: 'user' | 'assistant' | 'system' = 'user') => addAgentMessage(db, { conversationId: mission, role, content: role === 'system' ? content : `${index} ${content}` })
    at(0, 'The first goal'); at(1, JSON.stringify({ kind: SESSION_SUMMARY_KIND, summary: 'Prices are in cents.', at: '2026-12-22T10:00:00.000Z' }), 'system')
    // A summary that is reached stands in for all that came before it.
    const short = buildMovedMissionSeed(listAgentMessages(db, mission))
    expect(short).toContain('{"role":"earlier-summary","content":"Prices are in cents."}')
    expect(short).not.toContain('The first goal')
    for (let index = 2; index < 40; index++) at(index, 'x'.repeat(3_000))
    const long = buildMovedMissionSeed(listAgentMessages(db, mission))
    expect(long).toContain('Prices are in cents.')
    expect(long).toContain('olderMessagesNotIncluded')
    expect(long).toContain('39 xxx')
    expect(long.length).toBeLessThan(MOVED_SEED_CHARS.usual * 1.5)
    expect(buildMovedMissionSeed(listAgentMessages(db, mission), MOVED_SEED_CHARS.local).length).toBeLessThan(long.length / 2)
  })

  it('that its files may not be here, and which ones were attached there', () => {
    const { id } = addAgentMessage(db, { conversationId: mission, role: 'user', content: 'Follow the plan' })
    db.prepare("UPDATE agent_messages SET remote_files = '[\"plan.pdf\"]' WHERE id = ?").run(id)
    const seed = buildMovedMissionSeed(listAgentMessages(db, mission))
    expect(seed).toContain('attachmentsOnTheOtherComputer')
    expect(seed).toContain('plan.pdf')
    expect(seed).toContain('changes that were not pushed')
    expect(buildMovedMissionSeed([])).toBe('')
  })
})
