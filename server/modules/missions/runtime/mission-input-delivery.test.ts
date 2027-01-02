// Delivery of user input to a mission's Core session, end to end through the
// real mission manager → MissionCoreSessions → session runner → projector.
// Only Core's out-of-process host is simulated. Reproduces the Dec 12
// deadlock: the agent started a turn on its own (a sub-agent notification),
// background sub-agents kept running, Core deferred every update and the
// user's message waited forever behind `session.updated applied`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('./agent-cwd-manager', () => ({
  ensureAgentCwd: () => '/tmp/agent-cwd-test',
  ensureAgentConversationCwd: (id: string) => `/tmp/agent-cwd-test/conversations/${id}`,
  ensureAgentProjectCwd: (id: string) => `/tmp/agent-cwd-test/projects/${id}`,
}))
vi.mock('../../../agent-mcp-config', () => ({
  prepareAgentMcp: vi.fn(() => ({ extraArgs: [], env: {} })),
  prepareAgentMcpSpec: vi.fn(() => [{ name: 'specrails', command: 'node', args: ['bridge.js'], env: {} }]),
  removeAgentCapabilityFile: vi.fn(),
}))
vi.mock('../../../attachment-manager', () => ({
  attachmentManager: {
    getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: ['## spec.md\nthe attached file'], imagePaths: [] })),
    deleteAllAgent: vi.fn(async () => {}),
    importAgentGeneratedImage: vi.fn(() => null),
  },
  USER_ATTACHMENT_SYSTEM_NOTE: 'ATTACHMENT-NOTE',
}))

import { spawn as mockSpawn } from 'child_process'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability } from '../../../mcp/agent-capability'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { createAgentConversation, findAgentSystemMessages, listAgentMessages } from '../../agents/runtime/agent-store'
import { AgentChatManager, MISSION_HEALED_KIND } from './agent-chat-manager'
import { MISSION_NETWORK_WAIT_KIND, listNetworkWaits, writeNetworkWait } from './mission-network-wait'
import { projectMissionState } from '../../../mcp/v2/projectors/mission-state'
import { getAgentInput } from './agent-input-store'
// The build turn's instructions (harness/runtime/build-turns.ts), the persona every build session opens with.
import { BUILD_INSTRUCTIONS as FLOW_SYSTEM_PROMPT } from '../../harness/domain/instructions'
import { FLOW_SESSION_BOUNDARY, type IntentTurn } from './flow-turn-context'
import { MissionCoreSessions } from './mission-core-sessions'
import { liveTurnOf } from './mission-live'
import { STUCK_AFTER_MS } from './mission-supervisor'
import { setAgentChatManager } from './agent-chat-registry'

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }
type Body = Omit<SessionEvent, 'at'>

/** Core's host for one scope, with the behaviour of the Dec 12 incident switchable. */
class FakeCoreHost implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, interrupt: 'native', usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } }],
  }
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  configs = new Map<string, Record<string, unknown>>()
  /** Core defers every update and never applies it (a sub-agent keeps the session busy). */
  deferUpdates = false
  /** Queued inputs are journaled but never started (Core holds them). */
  holdInputs = false
  /** The turn that runs reads what is steered into it (else it has no pause left to do it). */
  readsSteers = true
  /** What a stop finds, as Core answers it. */
  stopFinds: unknown = { turnId: null }
  /** Every turn fails with these words (the provider CLI's last sentence) and, from a 5.25 Core, its typed failure. */
  failWith: { text: string; failure?: { kind: 'provider_unavailable'; network: boolean } } | null = null
  turn = 0
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    switch (method) {
      case 'session.open':
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length, systemPrompt: this.configs.get(sessionId)?.systemPrompt, phase: this.snapshot(sessionId).phase } } as T
        }
        this.journals.set(sessionId, [])
        this.configs.set(sessionId, params)
        return { sessionId, snapshot: { lastSeq: 0 } } as T
      case 'session.list':
        return { sessions: [...this.configs].map(([id, config]) => ({ sessionId: id, metadata: config.metadata })) } as T
      case 'session.update':
        if (this.deferUpdates) {
          this.emit(sessionId, [{ type: 'session.updated', changes: { systemPrompt: params.systemPrompt }, outcome: 'deferred' }])
          return { outcome: 'deferred' } as T
        }
        this.configs.set(sessionId, { ...this.configs.get(sessionId), ...params })
        return { outcome: 'applied' } as T
      case 'session.events':
        return { events: (this.journals.get(sessionId) ?? []).filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.snapshot':
        return this.snapshot(sessionId) as T
      case 'session.send': {
        const input = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' | 'interrupt' }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text }])
        const open = this.snapshot(sessionId).openTurn
        if (input.delivery === 'steer' && open && !this.readsSteers) {
          // It waits for a turn of its own.
        } else if (input.delivery === 'steer' && open) {
          // Claude `priority: next`: consumed inside the running turn at its next tool boundary.
          setImmediate(() => this.emit(sessionId, [{ type: 'input.state', inputId: input.inputId, state: 'started', turnId: open.turnId }]))
        } else if (!this.holdInputs && this.failWith) {
          const turnId = `t${++this.turn}`
          const failed = this.failWith
          setImmediate(() => this.emit(sessionId, [
            { type: 'input.state', inputId: input.inputId, state: 'started' },
            { type: 'session.phase', phase: 'turn' },
            { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] },
            // Claude Code says why it could not answer as if the agent said it, and then fails with it.
            ...(failed.text ? [{ type: 'turn.output', turnId, channel: 'text', delta: failed.text }] : []),
            { type: 'turn.completed', turnId, status: failed.text ? 'failed' : 'completed', text: failed.text, ...(failed.text ? { error: failed.text } : {}), ...(failed.failure ? { failure: failed.failure } : {}), usage },
            { type: 'input.state', inputId: input.inputId, state: 'completed', turnId },
            { type: 'session.phase', phase: 'idle' },
          ] as Body[]))
        } else if (!this.holdInputs) {
          const turnId = `t${++this.turn}`
          setImmediate(() => this.emit(sessionId, [
            { type: 'input.state', inputId: input.inputId, state: 'started' },
            { type: 'session.phase', phase: 'turn' },
            { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] },
            { type: 'turn.output', turnId, channel: 'text', delta: `reply ${turnId}` },
            { type: 'turn.completed', turnId, status: 'completed', text: `reply ${turnId}`, usage },
            { type: 'input.state', inputId: input.inputId, state: 'completed', turnId },
            { type: 'session.phase', phase: this.liveSubagents(sessionId) > 0 ? 'background' : 'idle' },
          ]))
        }
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      case 'session.interrupt':
        return this.stopFinds as T
      default:
        return {} as T
    }
  }

  /** What Core's snapshot says, folded from the journal. */
  snapshot(sessionId: string) {
    let phase = 'idle'
    let openTurn: { turnId: string; inputIds: string[]; origin: string } | null = null
    const inputs: Record<string, { state: string }> = {}
    for (const { event } of this.journals.get(sessionId) ?? []) {
      if (event.type === 'session.phase') phase = event.phase
      if (event.type === 'turn.started') openTurn = { turnId: event.turnId, inputIds: event.inputIds, origin: event.origin }
      if (event.type === 'turn.completed' && openTurn?.turnId === event.turnId) openTurn = null
      if (event.type === 'input.accepted') inputs[event.inputId] = { state: 'accepted' }
      if (event.type === 'input.state') inputs[event.inputId] = { state: event.state }
    }
    return { status: 'open', phase, openTurn, inputs }
  }

  liveSubagents(sessionId: string): number {
    let live = 0
    for (const { event } of this.journals.get(sessionId) ?? []) if (event.type === 'subagents.settled') live = event.live
    return live
  }

  emit(sessionId: string, bodies: Body[]) {
    const journal = this.journals.get(sessionId) ?? []
    this.journals.set(sessionId, journal)
    for (const body of bodies) {
      const envelope = { sessionId, seq: journal.length + 1, event: { ...body, at: new Date().toISOString() } as SessionEvent }
      journal.push(envelope)
      for (const listener of this.events) listener(envelope)
    }
  }

  /** The CLI starts a turn on its own (a `<task-notification>`), with a background sub-agent still running. */
  agentTurn(sessionId: string, turnId = 'cli-1') {
    this.emit(sessionId, [
      { type: 'subagent.started', subagentId: 'sa-1', parentId: null, kind: 'background', description: 'Run the e2e suite' },
      { type: 'subagents.settled', settled: false, live: 1 },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'subagent', inputIds: [], trigger: { subagentIds: ['sa-1'] } },
      { type: 'turn.output', turnId, channel: 'text', delta: 'The suite is still running…' },
    ])
  }

  endAgentTurn(sessionId: string, turnId = 'cli-1', text = 'The suite is still running… done for now.') {
    this.emit(sessionId, [
      { type: 'turn.completed', turnId, status: 'completed', text, usage },
      { type: 'session.phase', phase: 'background' },
    ])
  }

  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged() { return () => {} }
  onClose() { return () => {} }
  async close() {}
}

async function waitFor(condition: () => boolean, timeout = 3000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('mission input delivery', () => {
  let db: DbInstance
  let host: FakeCoreHost
  let manager: AgentChatManager
  let broadcasts: Array<Record<string, unknown>>
  let flow: IntentTurn | null
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    // The AI title is a one-shot child: it ends at once.
    vi.mocked(mockSpawn).mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & Record<string, unknown>
      child.stdout = new Readable({ read() {} })
      child.stderr = new Readable({ read() {} })
      child.pid = 1
      child.kill = vi.fn()
      setImmediate(() => { (child.stdout as Readable).push(null); (child.stderr as Readable).push(null); child.emit('close', 0) })
      return child
    }) as never)
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    process.env.SPECRAILS_MISSION_SUPERVISOR_MS = '0'
    db = initDesktopDb(':memory:')
    host = new FakeCoreHost()
    broadcasts = []
    flow = null
    manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
    setAgentChatManager(manager)
    const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    const coreSessions = new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      subagentPolicy: () => 'enabled',
      promptGraceMs: 30,
    })
    manager.setCoreSessions(coreSessions)
    manager.setFlowTurnContext({ forConversation: () => flow })
  })

  afterEach(async () => {
    await manager.shutdown()
    setAgentChatManager(null)
    delete process.env.SPECRAILS_MISSION_SUPERVISOR_MS
    vi.restoreAllMocks()
  })

  const done = () => broadcasts.filter((message) => message.type === 'agent_done')
  const sends = (delivery?: string) => host.requests.filter((request) => request.method === 'session.send' && (!delivery || (request.params.input as { delivery: string }).delivery === delivery))
  const receipts = (queueId: string) => broadcasts.filter((message) => message.type === 'agent_input_receipt' && message.queueId === queueId).map((message) => message.receipt)
  async function firstTurn(conversationId: string) {
    await manager.sendMessage(conversationId, 'run the e2e suite in the background', { queueId: 'q-first' })
    await waitFor(() => done().length === 1)
    await waitFor(() => !manager.isBusy(conversationId))
  }

  it('reproduces the Dec 12 deadlock and proves delivery: agent-started turn + live sub-agents + deferred update', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    // 11:51:27 the CLI starts its own turn from a task notification; a background sub-agent keeps running.
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    host.deferUpdates = true
    // 11:52:59 the person writes. It is queued behind the agent's turn: never a parallel Desktop turn.
    await manager.sendMessage(conversation.id, 'me recibes?', { queueId: 'q-hello' })
    expect(manager.isBusy(conversation.id)).toBe(true)
    expect(broadcasts.some((message) => message.type === 'agent_queued' && message.queueId === 'q-hello')).toBe(true)
    expect(sends()).toHaveLength(1)
    expect(manager.supervisorState(conversation.id).hold).toMatchObject({ kind: 'behind_agent_turn', queued: 1 })
    // The agent's turn ends while the sub-agent still runs: Core defers every update and never applies it.
    host.endAgentTurn(conversation.id)
    await waitFor(() => sends().length === 2)
    const send = sends()[1]!.params as { sessionId: string; input: { text: string; delivery: string } }
    expect(send).toMatchObject({ sessionId: conversation.id, input: { delivery: 'queue', text: expect.stringContaining('me recibes?') } })
    expect(host.requests.filter((request) => request.method === 'session.update').at(-1)).toBeDefined()
    await waitFor(() => done().length === 2)
    // sent → received → read, and the mission is free again.
    expect(receipts('q-hello')).toEqual(['received', 'read'])
    expect(getAgentInput(db, conversation.id, 'q-hello')).toMatchObject({ status: 'delivered', receipt: 'read' })
    await waitFor(() => !manager.isBusy(conversation.id))
    expect(warn.mock.calls.flat().join('\n')).toMatch(/deferred the system prompt[\s\S]*sending the input anyway/)
  })

  it('keeps the system prompt byte-stable: the attachment note rides the user turn', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    await manager.sendMessage(conversation.id, 'read this', { attachmentIds: ['a1'] })
    await waitFor(() => done().length === 2)
    const prompts = [
      host.requests.find((request) => request.method === 'session.open' && !request.params.resume)!.params.systemPrompt,
      ...host.requests.filter((request) => request.method === 'session.update').map((request) => request.params.systemPrompt),
    ]
    expect(new Set(prompts).size).toBe(1)
    expect(String(prompts[0])).not.toContain('ATTACHMENT-NOTE')
    expect(String((sends().at(-1)!.params.input as { text: string }).text)).toContain('ATTACHMENT-NOTE')
  })

  it('steers into the turn the agent runs on its own and marks it read once Core reports it consumed', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    await manager.sendMessage(conversation.id, 'Hola?', { queueId: 'q-steer', deliveryMode: 'steer', byOrder: 'pc' })
    await waitFor(() => sends('steer').length === 1)
    expect(sends('steer')[0]!.params).toMatchObject({ sessionId: conversation.id, input: { text: expect.stringContaining('Hola?') } })
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_steered' && message.queueId === 'q-steer'))
    expect(broadcasts.find((message) => message.type === 'agent_steered' && message.queueId === 'q-steer')).toMatchObject({ byOrder: 'pc' })
    expect(manager.pendingMessages(conversation.id)).toEqual([])
    // Core reports the input consumed inside the agent's turn.
    const inputId = (sends('steer')[0]!.params.input as { inputId: string }).inputId
    host.emit(conversation.id, [{ type: 'input.state', inputId, state: 'completed', turnId: 'cli-1' }])
    await waitFor(() => receipts('q-steer').includes('read'))
    host.endAgentTurn(conversation.id)
    // The agent's own reply lands once (projected), and no Desktop turn ran for the steer.
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_turn_done' && message.turnId === 'cli-1'))
    expect(sends('queue')).toHaveLength(1)
  })

  it('projects a turn Core runs for a steer that missed the agent\'s turn, so its reply is never lost', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    await manager.sendMessage(conversation.id, 'Hola?', { queueId: 'q-late', deliveryMode: 'steer' })
    await waitFor(() => sends('steer').length === 1)
    const inputId = (sends('steer')[0]!.params.input as { inputId: string }).inputId
    host.emit(conversation.id, [
      { type: 'turn.completed', turnId: 'cli-1', status: 'completed', text: 'done', usage },
      { type: 'turn.started', turnId: 'u-9', origin: 'user', inputIds: [inputId] },
      { type: 'turn.output', turnId: 'u-9', channel: 'text', delta: 'Sí, te recibo.' },
      { type: 'turn.completed', turnId: 'u-9', status: 'completed', text: 'Sí, te recibo.', usage },
    ])
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_turn_done' && message.turnId === 'u-9'))
    expect(broadcasts.find((message) => message.type === 'agent_turn_done' && message.turnId === 'u-9')).toMatchObject({ origin: 'user', fullText: 'Sí, te recibo.' })
  })

  it('Stop with no Desktop turn stops the agent\'s own turn and drops the queue', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    await manager.sendMessage(conversation.id, 'later', { queueId: 'q-later' })
    expect(manager.abort(conversation.id)).toBe(true)
    await waitFor(() => host.requests.some((request) => request.method === 'session.interrupt'))
    expect(manager.pendingMessages(conversation.id)).toEqual([])
  })

  it('goes on with what waits behind the turn when only the turn is stopped', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    await manager.sendMessage(conversation.id, 'later', { queueId: 'q-later', byOrder: 'pc' })
    expect(manager.pendingMessages(conversation.id)).toEqual([expect.objectContaining({ queueId: 'q-later' })])
    expect(manager.abort(conversation.id, { keepQueue: true })).toBe(true)
    await waitFor(() => host.requests.some((request) => request.method === 'session.interrupt'))
    expect(getAgentInput(db, conversation.id, 'q-later')?.status).not.toBe('cancelled')
  })

  describe('Stop, with something in the turn that it had not read', () => {
    const stops = () => host.requests.filter((request) => request.method === 'session.interrupt')
    const ends = (conversationId: string) => findAgentSystemMessages(db, conversationId, (content) => content.includes('"turn-end"')).map((row) => { const { status, code, turnId } = JSON.parse(row.content) as Record<string, string>; return `${turnId} ${status} ${code}` })
    const inputOf = (send: { params: Record<string, unknown> } | undefined) => (send!.params.input as { inputId: string }).inputId
    /** The agent works on its own, and `put` leaves something in its turn; the person stops it. */
    async function stopped(put: (conversationId: string) => Promise<unknown>, options?: { keepQueue?: boolean }) {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await firstTurn(conversation.id)
      host.agentTurn(conversation.id)
      await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
      host.readsSteers = false
      await put(conversation.id)
      await waitFor(() => sends('steer').length === 1)
      expect(manager.abort(conversation.id, options)).toBe(true)
      await waitFor(() => stops().length === 1)
      return { id: conversation.id, inputId: inputOf(sends('steer')[0]) }
    }
    /** The turn that ran ends stopped, and what it had not read begins one of its own. */
    const beginsNext = (id: string, inputId: string) => host.emit(id, [
      { type: 'turn.completed', turnId: 'cli-1', status: 'stopped', text: '', usage },
      { type: 'input.state', inputId, state: 'started', turnId: 'u-9' },
      { type: 'turn.started', turnId: 'u-9', origin: 'user', inputIds: [inputId] },
    ] as Body[])
    const write = (conversationId: string) => manager.sendMessage(conversationId, 'and the folders', { queueId: 'q-steer', deliveryMode: 'steer' })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

    it('that gets no turn of its own: it is stopped as it begins, and the conversation says once that it was stopped', async () => {
      const { id, inputId } = await stopped(write)
      beginsNext(id, inputId)
      await waitFor(() => stops().length === 2)
      host.emit(id, [{ type: 'turn.completed', turnId: 'u-9', status: 'stopped', text: '', usage }])
      await waitFor(() => !manager.isBusy(id))
      expect(ends(id)).toEqual(['cli-1 stopped stopped'])
      await settle()
      expect(stops()).toHaveLength(2)
    })

    it('that Core stops by itself is not asked for again', async () => {
      host.stopFinds = null
      const request = host.request.bind(host)
      vi.spyOn(host, 'request').mockImplementation(async (method, params) => method === 'session.interrupt' ? (host.requests.push({ method, params: params ?? {} }), { turnId: 'cli-1', inputIds: [inputOf(sends('steer')[0])] }) as never : request(method, params))
      const { id, inputId } = await stopped(write)
      beginsNext(id, inputId)
      host.emit(id, [{ type: 'turn.completed', turnId: 'u-9', status: 'stopped', text: '', usage }])
      await waitFor(() => !manager.isBusy(id))
      await settle()
      expect(stops()).toHaveLength(1)
      expect(ends(id)).toEqual(['cli-1 stopped stopped'])
    })

    it('goes on when it is the person\'s and only the turn was to be stopped', async () => {
      const { id, inputId } = await stopped(write, { keepQueue: true })
      beginsNext(id, inputId)
      host.emit(id, [{ type: 'turn.output', turnId: 'u-9', channel: 'text', delta: 'Four folders.' }, { type: 'turn.completed', turnId: 'u-9', status: 'completed', text: 'Four folders.', usage }] as Body[])
      await waitFor(() => broadcasts.some((message) => message.type === 'agent_turn_done' && message.turnId === 'u-9'))
      expect(stops()).toHaveLength(1)
    })

    it.each([[false], [true]])('begins nothing when it is a note of Specrails, whatever goes on (%s)', async (keepQueue) => {
      const { id, inputId } = await stopped((conversationId) => manager.tellNow(conversationId, 'The plan is old.'), { keepQueue })
      beginsNext(id, inputId)
      await waitFor(() => stops().length === 2)
    })
  })

  it("stops the agent's own turn in the session where it runs, and not in the one that its messages go to now", async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    flow = { projectId: 'p1', flowId: 'f1', coreSessionId: 'flow:f1', cwd: '/tmp/agent-cwd-test/build', systemPromptAddendum: FLOW_SESSION_BOUNDARY, briefing: null } as unknown as IntentTurn
    await manager.sendMessage(conversation.id, 'build it')
    await waitFor(() => done().length === 2 && !manager.isBusy(conversation.id))
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    expect(manager.abort(conversation.id)).toBe(true)
    await waitFor(() => host.requests.some((request) => request.method === 'session.interrupt'))
    expect(host.requests.filter((request) => request.method === 'session.interrupt').map((request) => request.params.sessionId)).toEqual([conversation.id])
  })

  it('makes identical text within seconds idempotent: the existing queueId, never a second input', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await firstTurn(conversation.id)
    host.agentTurn(conversation.id)
    await waitFor(() => liveTurnOf(conversation.id, 'background') !== null)
    await manager.sendMessage(conversation.id, 'Option B', { queueId: 'q-b1' })
    expect(manager.recentDuplicate(conversation.id, 'Option B', { queueId: 'q-b2' })).toBe('q-b1')
    await manager.sendMessage(conversation.id, 'Option B', { queueId: 'q-b2' })
    await manager.sendMessage(conversation.id, 'Option B', { queueId: 'q-b3' })
    expect(manager.pendingMessages(conversation.id).map((item) => item.queueId)).toEqual(['q-b1'])
    expect(getAgentInput(db, conversation.id, 'q-b2')).toBeUndefined()
    // Different resources are a different message; a retry of the same id is not a repeat.
    expect(manager.recentDuplicate(conversation.id, 'Option B', { attachmentIds: ['a1'] })).toBeNull()
    expect(manager.recentDuplicate(conversation.id, 'Option B', { queueId: 'q-b1' })).toBeNull()
  })

  describe('supervisor', () => {
    let now: number
    beforeEach(() => { now = Date.now(); manager.setSupervisorClock(() => now) })

    it('releases a Desktop turn Core holds without running any turn, with one quiet row, and drains the queue', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await firstTurn(conversation.id)
      host.holdInputs = true
      void manager.sendMessage(conversation.id, 'are you there?', { queueId: 'q-held' })
      await waitFor(() => sends().length === 2)
      await waitFor(() => receipts('q-held').includes('received'))
      await manager.sendMessage(conversation.id, 'second', { queueId: 'q-next' })
      expect(manager.supervisorState(conversation.id).hold).toMatchObject({ kind: 'input_waiting', stage: 'accepted', queued: 1 })
      await manager.superviseNow()
      expect(manager.supervisorState(conversation.id).hold).toMatchObject({ kind: 'stuck' })
      now += STUCK_AFTER_MS + 1
      host.holdInputs = false
      await manager.superviseNow()
      await waitFor(() => sends().length === 3)
      expect((sends()[2]!.params.input as { text: string }).text).toContain('second')
      expect(broadcasts.some((message) => message.type === 'agent_error' && String(message.error).includes('without starting it'))).toBe(true)
      const rows = findAgentSystemMessages(db, conversation.id, (content) => content.includes(MISSION_HEALED_KIND))
      expect(rows).toHaveLength(1)
      expect(JSON.parse(rows[0]!.content)).toMatchObject({ kind: MISSION_HEALED_KIND, action: 'released-stranded' })
      expect(manager.supervisorState(conversation.id).lastHeal).toMatchObject({ action: 'released-stranded' })
    })

    it('leaves a turn alone while Core runs it', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await firstTurn(conversation.id)
      host.holdInputs = true
      void manager.sendMessage(conversation.id, 'long work', { queueId: 'q-long' })
      await waitFor(() => sends().length === 2)
      const inputId = (sends()[1]!.params.input as { inputId: string }).inputId
      host.emit(conversation.id, [{ type: 'input.state', inputId, state: 'started' }, { type: 'session.phase', phase: 'turn' }, { type: 'turn.started', turnId: 'long', origin: 'user', inputIds: [inputId] }])
      await waitFor(() => manager.supervisorState(conversation.id).hold === null)
      await manager.superviseNow()
      now += 10 * STUCK_AFTER_MS
      await manager.superviseNow()
      expect(manager.isBusy(conversation.id)).toBe(true)
      expect(findAgentSystemMessages(db, conversation.id, (content) => content.includes(MISSION_HEALED_KIND))).toHaveLength(0)
      host.emit(conversation.id, [{ type: 'turn.completed', turnId: 'long', status: 'completed', text: 'done', usage }])
      await waitFor(() => !manager.isBusy(conversation.id))
    })
  })

  describe('a mission never continues on its own (only a rail does)', () => {
    const plan = (conversationId: string) => manager.upsertSystemRow(conversationId, {
      kind: 'mission-plan', title: 'Overnight', source: 'specrails', at: '2026-12-12T22:00:00.000Z',
      steps: [{ content: 'Build the importer', status: 'completed' }, { content: 'Run the e2e suite', status: 'in_progress' }, { content: 'Open the PR', status: 'pending' }],
    }, `mission-plan:${conversationId}:1`)
    const flowTurn = (): IntentTurn => ({ flowId: 'f1', cwd: '/wt/f1', branch: 'feat/x', coreSessionId: 'flow:f1', systemPrompt: FLOW_SYSTEM_PROMPT, policy: FLOW_SESSION_BOUNDARY })

    it('starts no turn when Core retires a session for its limit, even with plan work left, and asks Core for no longer window', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'finish the plan overnight')
      await waitFor(() => done().length === 1)
      // Core's own background limit applies to the Intent session.
      expect(host.requests.find((request) => request.method === 'session.open' && request.params.sessionId === 'flow:f1')!.params.policy).not.toHaveProperty('limits')
      plan(conversation.id)
      for (const [generation, reason] of [[1, 'limit'], [2, 'stalled']] as const) host.emit('flow:f1', [{ type: 'session.process', state: 'retired', generation, reason }])
      flow = null
      host.emit(conversation.id, [{ type: 'session.process', state: 'retired', generation: 1, reason: 'limit' }])
      await new Promise((resolve) => setTimeout(resolve, 30))
      await manager.superviseNow()
      expect(sends()).toHaveLength(1)
      expect(findAgentSystemMessages(db, conversation.id, (content) => content.includes('mission-auto-continue'))).toEqual([])
      expect(manager.supervisorState(conversation.id)).not.toHaveProperty('autoContinue')
    })

    it('keeps the machine awake only while work runs, never for plan work left', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await firstTurn(conversation.id)
      // The projection settles to idle once Core's last events are applied.
      await waitFor(() => !manager.keepAwakeMissions().working.includes(conversation.id))
      host.agentTurn(conversation.id)
      await waitFor(() => manager.keepAwakeMissions().working.includes(conversation.id))
      host.endAgentTurn(conversation.id)
      host.emit(conversation.id, [{ type: 'subagents.settled', settled: true, live: 0 }, { type: 'session.phase', phase: 'idle' }])
      await waitFor(() => !manager.keepAwakeMissions().working.includes(conversation.id))
      plan(conversation.id)
      expect(manager.keepAwakeMissions()).toEqual({ working: [] })
    })
  })
  describe('a turn that failed', () => {
    const SIGNED_OUT = 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please run /login"}}'
    const LIMIT = "You've hit your weekly limit"
    const ended = async (conversationId: string) => {
      await waitFor(() => (db.prepare('SELECT COUNT(*) AS n FROM agent_invocations WHERE failed_with IS NOT NULL').get() as { n: number }).n === 1)
      await waitFor(() => !manager.isBusy(conversationId))
      return db.prepare('SELECT status, failed_why AS why, failed_with AS said FROM agent_invocations').get()
    }
    const heard = (...types: string[]) => broadcasts.filter((message) => types.includes(String(message.type)))
    const kinds = (conversationId: string) => findAgentSystemMessages(db, conversationId, () => true).map((message) => (JSON.parse(message.content) as { kind: string }).kind)

    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

    it('says why once: what its engine says as if the agent said it is no message of the agent', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: SIGNED_OUT }
      await manager.sendMessage(conversation.id, 'build it')
      expect(await ended(conversation.id)).toEqual({ status: 'failed', why: 'signin', said: SIGNED_OUT })
      expect(listAgentMessages(db, conversation.id).filter(({ role }) => role === 'assistant')).toEqual([])
      expect(heard('agent_stream', 'agent_message')).toEqual([])
      expect(kinds(conversation.id)).toEqual(['turn-end'])
      expect(heard('agent_error')).toEqual([expect.objectContaining({ error: 'Failed to authenticate. API Error: 401 OAuth token has expired. Please run /login', stored: true })])
    })

    describe('of a Spec that is built with nobody there', () => {
      let conversationId: string
      const ask = () => manager.startAutomaticTurn(conversationId, 'Go on.', { turnKey: 'rail:shop:7:continue:1:', label: 'Specrails' })
      beforeEach(() => {
        conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
        flow = { flowId: 'f1', cwd: '/wt/f1', branch: 'feat/x', coreSessionId: 'flow:f1', systemPrompt: FLOW_SYSTEM_PROMPT, policy: FLOW_SESSION_BOUNDARY, alone: true }
        manager.setFlowTurnContext({ forConversation: () => flow, isAlone: () => true })
      })

      it.each([
        ['its engine without a session', SIGNED_OUT, 'signin'],
        ['a usage limit', LIMIT, 'quota'],
        ['a service that cannot be reached', "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", 'network'],
      ])('for %s is counted with its cause, and leaves nothing in the conversation: it is tried again', async (_what, text, why) => {
        host.failWith = { text }
        await ask()
        expect(await ended(conversationId)).toEqual({ status: 'failed', why, said: text })
        expect(listAgentMessages(db, conversationId).map(({ role }) => role)).toEqual(['user'])
        expect(heard('agent_stream', 'agent_message', 'agent_system_row')).toEqual([])
        expect(heard('agent_error')).toEqual([expect.objectContaining({ waits: why })])
      })

      it('for words that nobody knows is told, with them, and nobody is told to wait', async () => {
        host.failWith = { text: 'The model is gone' }
        await ask()
        expect(await ended(conversationId)).toEqual({ status: 'failed', why: null, said: 'The model is gone' })
        expect(listAgentMessages(db, conversationId).filter(({ role }) => role === 'assistant')).toEqual([])
        expect(kinds(conversationId)).toEqual(['turn-end'])
        expect(heard('agent_error')[0]).not.toHaveProperty('waits')
      })

      it('because it said nothing is counted as a failure without a cause that passes', async () => {
        host.failWith = { text: '' }
        await ask()
        expect(await ended(conversationId)).toEqual({ status: 'failed', why: null, said: 'The agent returned no output.' })
        expect(kinds(conversationId)).toEqual(['turn-end'])
      })

      it('of the ones that the agent begins by itself is counted with its cause too', async () => {
        await ask()
        await waitFor(() => done().length === 1 && !manager.isBusy(conversationId))
        host.emit('flow:f1', [
          { type: 'turn.started', turnId: 'cli-1', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['sa-1'] } },
          { type: 'turn.output', turnId: 'cli-1', channel: 'text', delta: 'I look at what came back.' },
          { type: 'turn.completed', turnId: 'cli-1', status: 'failed', text: LIMIT, error: LIMIT, usage },
        ] as Body[])
        await waitFor(() => heard('agent_turn_done').length === 1)
        expect(db.prepare("SELECT status, failed_why AS why, failed_with AS said FROM agent_invocations WHERE origin = 'subagent'").get()).toEqual({ status: 'failed', why: 'quota', said: LIMIT })
        // What it had said before is kept, and is all that it said.
        expect(listAgentMessages(db, conversationId).filter(({ role }) => role === 'assistant').map(({ content }) => content)).toEqual(['reply t1', 'I look at what came back.'])
      })
    })
  })

  describe('waiting for the provider\'s network', () => {
    // 2026-12-13: the Mac lost its network for 8 minutes; Claude Code gave up with these words.
    const UNREACHABLE = "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"
    const network = { kind: 'provider_unavailable' as const, network: true }
    const rows = (conversationId: string, status: string) => findAgentSystemMessages(db, conversationId, (content) => content.includes(MISSION_NETWORK_WAIT_KIND) && content.includes(`"status":"${status}"`))
    const text = (index: number) => (sends()[index]!.params.input as { text: string }).text
    let reachable: 'up' | 'down' | 'unknown'
    beforeEach(() => {
      reachable = 'down'
      manager.setNetworkProbe(async () => reachable)
    })

    it('waits instead of failing, holds the queue, and retries the interrupted turn once when the API answers', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: UNREACHABLE, failure: network }
      await manager.sendMessage(conversation.id, 'build the importer', { queueId: 'q-build' })
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      expect(manager.networkWait(conversation.id)).toMatchObject({ mode: 'retry_once', paused: false, provider: 'claude', reason: UNREACHABLE, queued: 0 })
      expect(rows(conversation.id, 'lost')).toHaveLength(1)
      expect(broadcasts.some((message) => message.type === 'agent_network_wait' && message.conversationId === conversation.id)).toBe(true)
      expect(listNetworkWaits(db).map((wait) => wait.conversationId)).toEqual([conversation.id])

      // The person writes meanwhile: held, never spent on a turn that would fail the same way.
      await manager.sendMessage(conversation.id, 'me recibes?', { queueId: 'q-hello' })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(sends()).toHaveLength(1)
      expect(broadcasts.some((message) => message.type === 'agent_queued' && message.queueId === 'q-hello')).toBe(true)
      expect(manager.networkWait(conversation.id)!.queued).toBe(1)

      // MCP: the mission waits (hold network) and offers continue now, pause and stop waiting.
      const supervisor = manager.supervisorState(conversation.id)
      expect(supervisor.networkWait).toMatchObject({ mode: 'retry_once', queued: 1 })
      const state = projectMissionState({
        ref: { kind: 'mission', id: conversation.id } as never, conversationId: conversation.id, updatedAt: '', archived: false, busy: false, queued: 1, cards: [], limitContinueAt: null, limit: null, projectSlug: null,
        networkWait: { ...supervisor.networkWait!, nextProbeAt: supervisor.networkWait!.nextProbeAt },
      })
      expect(state.status).toBe('waiting')
      expect(state.hold).toMatchObject({ kind: 'network', reasonKey: 'missions.hold.network_wait' })
      expect(state.offers.map((offer) => offer.id)).toEqual(expect.arrayContaining(['network.resume', 'network.pause', 'network.cancel']))

      // Still unreachable: it keeps waiting with a backoff.
      expect(await manager.probeNetworkNow(conversation.id)).toBe('waiting')
      expect(manager.networkWait(conversation.id)!.probes).toBe(1)

      // The network is back: the interrupted turn continues with a note, then the held message.
      host.failWith = null
      reachable = 'up'
      expect(await manager.probeNetworkNow(conversation.id)).toBe('resumed')
      await waitFor(() => sends().length === 3)
      expect(text(1)).toMatch(/could not be reached[\s\S]*The connection is back[\s\S]*build the importer[\s\S]*Before repeating anything, check what you already did/)
      expect(text(2)).toContain('me recibes?')
      expect(manager.networkWait(conversation.id)).toBeNull()
      expect(rows(conversation.id, 'resumed')).toHaveLength(1)
      expect(listNetworkWaits(db)).toEqual([])
    })

    it('counts as a message that waits only what the person wrote, not what Specrails has to tell the agent', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: UNREACHABLE, failure: network }
      await manager.sendMessage(conversation.id, 'build the importer', { queueId: 'q-build' })
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      await manager.startAutomaticTurn(conversation.id, 'The checks of the pull request failed.', { turnKey: 'rail:shop:7:ci:1', label: 'The checks failed' })
      await waitFor(() => manager.pendingMessages(conversation.id).length === 1)
      expect(manager.networkWait(conversation.id)!.queued).toBe(0)
      await manager.sendMessage(conversation.id, 'Are you there?', { queueId: 'q-hello' })
      expect(manager.pendingMessages(conversation.id)).toHaveLength(2)
      expect(manager.networkWait(conversation.id)!.queued).toBe(1)
    })

    it('when only the turn is stopped, the one that waits does not come back, and what was written after it goes on', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      manager.setNetworkProbe(async () => 'down')
      host.failWith = { text: UNREACHABLE, failure: network }
      await manager.sendMessage(conversation.id, 'count the files', { queueId: 'q-first' })
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      await manager.sendMessage(conversation.id, 'and the folders', { queueId: 'q-second' })
      host.failWith = null
      manager.abort(conversation.id, { keepQueue: true })
      expect(manager.networkWait(conversation.id)).toBeNull()
      await waitFor(() => getAgentInput(db, conversation.id, 'q-second')?.status !== 'pending' && !manager.isBusy(conversation.id))
      expect(getAgentInput(db, conversation.id, 'q-second')?.status).toBe('delivered')
    })

    it('every mission retries once when the network is back; a second loss is the person\'s', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: UNREACHABLE, failure: network }
      await manager.sendMessage(conversation.id, 'refactor the parser')
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      expect(manager.networkWait(conversation.id)!.mode).toBe('retry_once')
      // The probe says the API answers, but the turn fails again on the network.
      reachable = 'up'
      expect(await manager.probeNetworkNow(conversation.id)).toBe('resumed')
      await waitFor(() => sends().length === 2 && manager.networkWait(conversation.id) !== null)
      expect(manager.networkWait(conversation.id)).toMatchObject({ mode: 'manual', nextProbeAt: null, resumes: 1 })
      // The same outage, lost again after the resumed turn: a second "lost" row there (the
      // card moves to it in every client), and no second when nothing was resumed.
      const lost = rows(conversation.id, 'lost').map((row) => JSON.parse(row.content) as { key: string; attempt?: number })
      expect(lost).toHaveLength(2)
      expect(lost.map((row) => row.key)).toEqual([lost[0]!.key, lost[0]!.key])
      expect(lost[1]!.attempt).toBe(1)
      const order = findAgentSystemMessages(db, conversation.id, (content) => content.includes('"mission-network-wait"')).map((row) => (JSON.parse(row.content) as { status: string }).status)
      expect(order).toEqual(['lost', 'resumed', 'lost'])
      expect(await manager.probeNetworkNow(conversation.id)).toBe('idle')
      const state = projectMissionState({ ref: { kind: 'mission', id: conversation.id } as never, conversationId: conversation.id, updatedAt: '', archived: false, busy: false, queued: 0, cards: [], limitContinueAt: null, limit: null, projectSlug: null, networkWait: manager.supervisorState(conversation.id).networkWait })
      expect(state).toMatchObject({ status: 'blocked', recommended: 'network.resume', hold: { kind: 'network', reasonKey: 'missions.hold.network_lost' } })
      // The person stops waiting.
      expect(manager.controlNetworkWait(conversation.id, 'cancel')).toEqual({ ok: true, wait: null })
      expect(rows(conversation.id, 'cancelled')).toHaveLength(1)
    })

    it('reads an older Core\'s untyped failure by the CLI\'s words, and pauses or waits again on request', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: 'API Error: Connection error.' }
      await manager.sendMessage(conversation.id, 'continue')
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      expect(manager.controlNetworkWait(conversation.id, 'pause').wait).toMatchObject({ paused: true, nextProbeAt: null })
      expect(await manager.probeNetworkNow(conversation.id)).toBe('idle')
      expect(manager.controlNetworkWait(conversation.id, 'wait').wait).toMatchObject({ paused: false, nextProbeAt: expect.any(String) })
      // Stop ends the wait too.
      manager.abort(conversation.id)
      expect(manager.networkWait(conversation.id)).toBeNull()
      expect(rows(conversation.id, 'cancelled')).toHaveLength(1)
    })

    it('never waits for a failure that is not the provider\'s network: the queue moves as before', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: 'Error: connect ECONNREFUSED 127.0.0.1:4173' }
      await manager.sendMessage(conversation.id, 'run the e2e suite', { queueId: 'q-e2e' })
      await manager.sendMessage(conversation.id, 'and then report', { queueId: 'q-report' })
      await waitFor(() => sends().length === 2)
      expect(manager.networkWait(conversation.id)).toBeNull()
      expect(rows(conversation.id, 'lost')).toHaveLength(0)
    })

    it('a wait outlives the app: a new manager restores it and continues when the API answers', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      host.failWith = { text: UNREACHABLE, failure: network }
      await manager.sendMessage(conversation.id, 'ship it')
      await waitFor(() => manager.networkWait(conversation.id) !== null)
      await manager.sendMessage(conversation.id, 'and add a test', { queueId: 'q-held' })
      // A restart (the app quits, then starts) marks unsent input as interrupted, except input
      // a network wait holds: it never reached the provider. Quitting keeps it too.
      await manager.shutdown()
      expect(getAgentInput(db, conversation.id, 'q-held')).toMatchObject({ status: 'pending' })
      // A wait an older version stored in `auto` comes back with the one retry every mission has.
      const stored = listNetworkWaits(db).find((wait) => wait.conversationId === conversation.id)!.state
      expect(stored.mode).toBe('retry_once')
      writeNetworkWait(db, conversation.id, { ...stored, mode: 'auto' })
      const restarted = new AgentChatManager(() => {}, db, 4200, null)
      try {
        expect(restarted.networkWait(conversation.id)).toMatchObject({ mode: 'retry_once', provider: 'claude', queued: 1 })
        expect(restarted.pendingMessages(conversation.id)).toMatchObject([{ queueId: 'q-held', text: 'and add a test' }])
        expect(getAgentInput(db, conversation.id, 'q-held')).toMatchObject({ status: 'pending' })
      } finally { await restarted.shutdown() }
    })
  })
})
