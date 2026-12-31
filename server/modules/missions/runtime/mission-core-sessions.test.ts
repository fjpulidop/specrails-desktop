// End-to-end: mission manager → MissionCoreSessions → SessionHostRegistry → Core
// session runner → projector → SQLite. Only Core's out-of-process host is
// simulated (protocol-faithful: journal, seq, lag, resume, interrupt, close).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('./agent-cwd-manager', () => ({
  ensureAgentCwd: () => '/tmp/agent-cwd-test',
  ensureAgentConversationCwd: (id: string) => `/tmp/agent-cwd-test/conversations/${id}`,
}))
const switches = vi.hoisted(() => ({ claude: vi.fn(() => {}), gemini: vi.fn(() => {}) }))
vi.mock('./mission-connectors-discovery', () => ({ writeClaudeConnectorDenyFile: switches.claude, writeGeminiExcluded: switches.gemini }))
const mcp = vi.hoisted(() => ({
  prepare: vi.fn(() => ({ extraArgs: [], env: {} })),
  spec: vi.fn((opts: { capability: string }) => [{ name: 'specrails', command: 'node', args: ['bridge.js'], env: { SPECRAILS_AGENT_CAPABILITY_FILE: `/tmp/cap-${opts.capability.slice(0, 4)}` } }]),
  remove: vi.fn(),
}))
vi.mock('../../../agent-mcp-config', () => ({ prepareAgentMcp: mcp.prepare, prepareAgentMcpSpec: mcp.spec, removeAgentCapabilityFile: mcp.remove }))
vi.mock('../../../attachment-manager', () => ({
  attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}) },
  USER_ATTACHMENT_SYSTEM_NOTE: 'note',
}))

import { spawn as mockSpawn } from 'child_process'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability, verifyAgentCapability } from '../../../mcp/agent-capability'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { createAgentConversation, getAgentConversation, listAgentMessages, updateAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from './agent-chat-manager'
import { getAgentInput } from './agent-input-store'
import { getMissionCoreSession, getSessionCursor, listSubagents } from './agent-session-store'
import { MissionCoreSessions } from './mission-core-sessions'

const usage = (costUsd: number) => ({ inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd, costEstimated: false, model: 'haiku' })
type Body = Omit<SessionEvent, 'at'>

/** Protocol-faithful Core host for one scope. */
class FakeCoreHost implements SessionHostClient {
  closed = false
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } }],
  }
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  /** Driver each session was opened with (a Core session never changes driver). */
  drivers = new Map<string, string>()
  closedSessions = new Set<string>()
  turn = 0
  /** Provider behaviour for a user input. */
  script: (inputId: string, turnId: string) => Body[] = (inputId, turnId) => [
    { type: 'input.state', inputId, state: 'started' },
    { type: 'session.phase', phase: 'turn' },
    { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
    { type: 'turn.output', turnId, channel: 'text', delta: `reply ${turnId}` },
    { type: 'turn.completed', turnId, status: 'completed', text: `reply ${turnId}`, usage: usage(0.02) },
    { type: 'session.phase', phase: 'idle' },
  ]
  private events = new Set<(envelope: SessionEventEnvelope) => void>()
  private closes = new Set<(reason: string) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    if (this.closed) throw new SessionRequestError('closed', { code: 'host_unavailable', retryable: true })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    switch (method) {
      case 'session.open': {
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length, driver: this.drivers.get(sessionId), status: this.closedSessions.has(sessionId) ? 'closed' : 'open' } } as T
        }
        this.journals.set(sessionId, [])
        this.drivers.set(sessionId, String(params.driver))
        this.emit(sessionId, [{ type: 'session.opened', driver: String(params.driver), model: String(params.model), resumed: false, providerSessionRef: null }, { type: 'session.process', state: 'started', generation: 1 }])
        return { sessionId, snapshot: { lastSeq: 2 } } as T
      }
      case 'session.events': {
        if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
        return { events: this.journals.get(sessionId)!.filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      }
      case 'session.close':
        this.closedSessions.add(sessionId)
        return {} as T
      case 'session.send': {
        if (this.closedSessions.has(sessionId)) throw new SessionRequestError(`Session ${sessionId} is closed`, { code: 'session_closed', retryable: false })
        const input = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text }])
        if (input.delivery === 'queue') {
          const turnId = `t${++this.turn}`
          setImmediate(() => this.emit(sessionId, this.script(input.inputId, turnId)))
        }
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      default:
        return {} as T
    }
  }

  emit(sessionId: string, bodies: Body[]) {
    const journal = this.journals.get(sessionId)!
    for (const body of bodies) {
      const envelope = { sessionId, seq: journal.length + 1, event: { ...body, at: new Date(Date.UTC(2026, 9, 7, 10, 0, journal.length)).toISOString() } as SessionEvent }
      journal.push(envelope)
      for (const listener of this.events) listener(envelope)
    }
  }
  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged() { return () => {} }
  onClose(listener: (reason: string) => void) { this.closes.add(listener); return () => { this.closes.delete(listener) } }
  async close() { this.closed = true; for (const listener of this.closes) listener('closed') }
}

async function waitFor(condition: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('missions on Core agent sessions', () => {
  let db: DbInstance
  let host: FakeCoreHost
  let manager: AgentChatManager
  let broadcasts: Array<Record<string, unknown>>
  let enabled: boolean

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    // Any legacy spawn (e.g. AI titles) closes immediately with no output.
    vi.mocked(mockSpawn).mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & Record<string, unknown>
      child.stdout = new Readable({ read() {} })
      child.stderr = new Readable({ read() {} })
      child.pid = 1
      child.kill = vi.fn()
      setImmediate(() => { (child.stdout as Readable).push(null); (child.stderr as Readable).push(null); child.emit('close', 0) })
      return child
    }) as never)
    db = initDesktopDb(':memory:')
    host = new FakeCoreHost()
    broadcasts = []
    enabled = true
    manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
    const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
    }))
  })

  afterEach(async () => {
    await manager.shutdown()
    vi.restoreAllMocks()
  })

  const doneCount = () => broadcasts.filter((message) => message.type === 'agent_done').length
  const capabilityOf = (call: number) => (mcp.spec.mock.calls[call]![0] as { capability: string }).capability

  it('[spec:mission-resources/resource-snapshots-measure-selected-process-trees] isolates two missions sharing a Core host', async () => {
    const first = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const second = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    Object.assign(host, { pid: 100 })
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'session.phase', phase: 'turn' },
    ]
    const turns = [manager.sendMessage(first.id, 'first'), manager.sendMessage(second.id, 'second')]
    await waitFor(() => [first, second].every(c => host.journals.get(c.id)?.some(e => e.event.type === 'turn.started')))
    const config = (id: string) => host.requests.find(r => r.method === 'session.open' && r.params.sessionId === id && !r.params.resume)!.params.policy as { mcp: { servers: Array<{ env: Record<string, string> }> } }
    const marker = (id: string) => config(id).mcp.servers[0].env.SPECRAILS_AGENT_CAPABILITY_FILE
    const table = [
      { pid: 100, ppid: 1, command: 'node core host' },
      { pid: 101, ppid: 100, command: `claude --mcp-config '{"path":"${marker(first.id)}"}'` },
      { pid: 102, ppid: 101, command: 'node child' },
      { pid: 201, ppid: 100, command: `claude --mcp-config '{"path":"${marker(second.id)}"}'` },
      { pid: 202, ppid: 201, command: 'node other-child' },
      { pid: 301, ppid: 100, command: `claude ${marker(first.id)}-other` },
    ]
    try {
      expect(manager.getProcessPids(first.id, table)).toEqual([101])
      expect(manager.getProcessPids(second.id, table)).toEqual([201])
      expect(manager.getProcessPids(first.id, [table[0]])).toEqual([])
    } finally {
      for (const c of [first, second]) {
        const started = host.journals.get(c.id)!.find(e => e.event.type === 'turn.started')!.event as Extract<SessionEvent, { type: 'turn.started' }>
        host.emit(c.id, [{ type: 'turn.completed', turnId: started.turnId, status: 'completed', text: 'done', usage: usage(0) }])
      }
      await Promise.all(turns)
    }
  })

  it('runs user turns in one resident session, projects background work and keeps the capability alive for it', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    mcp.spec.mockClear()
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Run the tests' },
      { type: 'turn.output', turnId, channel: 'text', delta: 'LAUNCHED' },
      { type: 'turn.completed', turnId, status: 'completed', text: 'LAUNCHED', usage: usage(0.02) },
      { type: 'session.phase', phase: 'background' },
      { type: 'subagents.settled', settled: false, live: 1 },
    ]
    await manager.sendMessage(conversation.id, 'run the tests in the background')
    await waitFor(() => doneCount() === 1)

    const [first] = listAgentMessages(db, conversation.id).filter((message) => message.role === 'assistant')
    expect(first).toMatchObject({ content: 'LAUNCHED', core_turn_id: 't1', turn_origin: 'user' })
    // Clients anchor this turn's sub-agents under the reply without a reload.
    expect(broadcasts.find((message) => message.type === 'agent_done')).toMatchObject({ messageId: first!.id, coreTurnId: 't1' })
    expect(host.requests.find((request) => request.method === 'session.open' && !request.params.resume)?.params).toMatchObject({ sessionId: conversation.id, driver: 'claude', policy: { permissions: 'bypass', subagents: 'enabled' } })
    const firstCapability = capabilityOf(0)
    // The resident session still needs Specrails tools for its background turns.
    expect(verifyAgentCapability(firstCapability)).not.toBeNull()
    await waitFor(() => listSubagents(db, conversation.id).length === 1)
    expect(getSessionCursor(db, conversation.id)).toMatchObject({ residentPhase: 'background', liveSubagents: 1 })

    // The sub-agent finishes and Claude continues on its own.
    host.emit(conversation.id, [
      { type: 'subagent.result', subagentId: 'a1', summary: 'All green' },
      { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 'bg1', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['a1'] } },
      { type: 'turn.output', turnId: 'bg1', channel: 'text', delta: 'Tests are green.' },
      { type: 'turn.completed', turnId: 'bg1', status: 'completed', text: 'Tests are green.', usage: usage(0.03) },
      { type: 'subagents.settled', settled: true, live: 0 },
      { type: 'session.phase', phase: 'idle' },
    ])
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_turn_done'))
    expect(listAgentMessages(db, conversation.id).filter((message) => message.role === 'assistant').map((message) => [message.content, message.turn_origin])).toEqual([['LAUNCHED', 'user'], ['Tests are green.', 'subagent']])
    expect(listSubagents(db, conversation.id)[0]).toMatchObject({ phase: 'idle', resultSummary: 'All green', launchedInTurnId: 't1' })
    // The user turn is billed from Core's usage; the continuation turn has its own row.
    const invocations = db.prepare('SELECT origin, total_cost_usd FROM agent_invocations WHERE conversation_id = ? AND total_cost_usd IS NOT NULL').all(conversation.id)
    expect(invocations).toEqual(expect.arrayContaining([{ origin: 'user', total_cost_usd: 0.02 }, { origin: 'subagent', total_cost_usd: 0.03 }]))
    expect(invocations).toHaveLength(2)

    // A second user turn reuses the same Core session and rotates the capability.
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'turn.completed', turnId, status: 'completed', text: 'second', usage: usage(0.01) },
      { type: 'session.phase', phase: 'idle' },
    ]
    await manager.sendMessage(conversation.id, 'thanks')
    await waitFor(() => doneCount() === 2)
    expect(host.requests.filter((request) => request.method === 'session.open').map((request) => request.params.resume ? 'resume' : 'open')).toEqual(['resume', 'open', 'resume'])
    expect(verifyAgentCapability(firstCapability)).toBeNull()
    const secondCapability = capabilityOf(1)
    expect(verifyAgentCapability(secondCapability)).not.toBeNull()

    // Core retires the idle provider process: the capability can no longer be presented.
    host.emit(conversation.id, [{ type: 'session.process', state: 'retired', generation: 1, reason: 'idle' }])
    await waitFor(() => verifyAgentCapability(secondCapability) === null)
    expect(mcp.remove).toHaveBeenCalledWith(conversation.id)
  })

  it('measures the context of a Core session turn that names no provider session (after a failed one)', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    // (As seen with Codex.) A failed first turn reset the provider session id; Core keeps the session and
    // does not name it again, but still reports each turn's context.
    updateAgentConversation(db, conversation.id, { session_id: null })
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'turn.completed', turnId, status: 'completed', text: 'ok', usage: usage(0), context: { usedTokens: 33698, windowTokens: 475000, model: 'claude-haiku' } } as SessionEvent,
      { type: 'session.phase', phase: 'idle' },
    ]
    await manager.sendMessage(conversation.id, 'how are we doing?')
    await waitFor(() => doneCount() === 1)
    await waitFor(() => getAgentConversation(db, conversation.id)?.contextUsage != null)
    expect(getAgentConversation(db, conversation.id)?.contextUsage).toMatchObject({ provider: 'claude', usedTokens: 33698, windowTokens: 475000, percent: 7 })
  })

  it('prices a Codex turn by how long its requests were, never by what they add up to', async () => {
    host.initialize.drivers.push({ ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' })
    const conversation = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.2-sol' })
    // Core gives the sums of each turn and how full it left the context, and no cost: Codex reports none.
    const turns = [
      // Recorded: a build of 58 requests and the correction after it, of ten. No request passed 63K.
      { inputTokens: 2_636_144, cacheReadTokens: 2_594_300, outputTokens: 9_456, usedTokens: 53_001, usd: 0.437678 },
      { inputTokens: 593_131, cacheReadTokens: 583_068, outputTokens: 2_945, usedTokens: 63_007, usd: 0.107883 },
      // Of the 236,993 tokens the context grows here, 28,000 are past 272K: that part of 1M pays $4 and the rest $2.
      { inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, usedTokens: 300_000, usd: 2.236294 },
      // Every request is past it.
      { inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, usedTokens: 310_000, usd: 4 },
    ]
    for (const [index, { usedTokens, usd: _usd, ...tokens }] of turns.entries()) {
      host.script = (inputId, turnId) => [
        { type: 'input.state', inputId, state: 'started' },
        { type: 'session.phase', phase: 'turn' },
        { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
        { type: 'turn.completed', turnId, status: 'completed', text: 'ok', usage: { ...tokens, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: null }, context: { usedTokens, windowTokens: 475_000, model: null } } as SessionEvent,
        { type: 'session.phase', phase: 'idle' },
      ]
      await manager.sendMessage(conversation.id, `turn ${index}`)
      await waitFor(() => doneCount() === index + 1)
    }
    const recorded = db.prepare('SELECT total_cost_usd AS usd, total_cost_usd_estimated AS estimated FROM agent_invocations WHERE conversation_id = ? AND total_cost_usd IS NOT NULL ORDER BY rowid').all(conversation.id) as Array<{ usd: number; estimated: number }>
    expect(recorded.map((row) => Number(row.usd.toFixed(6)))).toEqual(turns.map((turn) => turn.usd))
    expect(recorded.every((row) => row.estimated === 1)).toBe(true)
  })

  it('keeps the turn capability when Core restarts the provider for a config change', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    mcp.spec.mockClear()
    mcp.remove.mockClear()
    // A new effort retires the running process (config_change) and Core starts the next one for this turn.
    host.script = (inputId, turnId) => [
      { type: 'session.process', state: 'retired', generation: 1, reason: 'config_change' },
      { type: 'session.process', state: 'started', generation: 2 },
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
    ]
    const sending = manager.sendMessage(conversation.id, 'try with effort medium')
    await waitFor(() => getSessionCursor(db, conversation.id)?.residentPhase === 'turn')
    const capability = capabilityOf(0)
    // The new process presents this turn's capability: Specrails tools must keep working.
    expect(verifyAgentCapability(capability)).not.toBeNull()
    expect(mcp.remove).not.toHaveBeenCalled()

    host.emit(conversation.id, [
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'relaunched', usage: usage(0.01) },
      { type: 'session.phase', phase: 'idle' },
    ])
    await sending
    await waitFor(() => doneCount() === 1)
    expect(verifyAgentCapability(capability)).not.toBeNull()

    // Without a turn, a retired process releases it as before.
    host.emit(conversation.id, [{ type: 'session.process', state: 'retired', generation: 2, reason: 'idle' }])
    await waitFor(() => verifyAgentCapability(capability) === null)
    expect(mcp.remove).toHaveBeenCalledWith(conversation.id)
  })

  it('stops a running turn through Core instead of killing a process', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'turn.output', turnId, channel: 'text', delta: 'working' },
    ]
    const turn = manager.sendMessage(conversation.id, 'long task')
    await waitFor(() => manager.isStreaming(conversation.id))
    expect(manager.abort(conversation.id)).toBe(true)
    await waitFor(() => host.requests.some((request) => request.method === 'session.interrupt'))
    host.emit(conversation.id, [{ type: 'turn.completed', turnId: 't1', status: 'stopped', text: 'working', usage: usage(0.005) }])
    await turn
    expect(process.kill).not.toHaveBeenCalled()
    expect(manager.isStreaming(conversation.id)).toBe(false)
  })

  it('lets the program of a stopped turn connect, for the next ones, and does nothing more for that turn', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    mcp.spec.mockClear()
    mcp.remove.mockClear()
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
    ]
    const turn = manager.sendMessage(conversation.id, 'long task')
    await waitFor(() => manager.isStreaming(conversation.id))
    manager.abort(conversation.id)
    const stopped = capabilityOf(0)
    const connects = () => verifyAgentCapability(stopped, { stopped: true }) !== null
    expect([verifyAgentCapability(stopped), connects()]).toEqual([null, true])
    host.emit(conversation.id, [{ type: 'turn.completed', turnId: 't1', status: 'stopped', text: '', usage: usage(0.005) }, { type: 'session.phase', phase: 'idle' }])
    await turn
    expect(connects()).toBe(true)
    expect(mcp.remove).not.toHaveBeenCalledWith(conversation.id)
    // The next turn's takes its place.
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'turn.completed', turnId, status: 'completed', text: 'done', usage: usage(0.01) },
      { type: 'session.phase', phase: 'idle' },
    ]
    await manager.sendMessage(conversation.id, 'go on')
    await waitFor(() => doneCount() === 1)
    expect([connects(), verifyAgentCapability(capabilityOf(1)) !== null]).toEqual([false, true])
  })

  it('marks the turn input read on the server once the Core turn streams output, with no receipt instruction', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'turn.output', turnId, channel: 'text', delta: 'Hola' },
    ]
    const turn = manager.sendMessage(conversation.id, 'Hola', { queueId: 'q-core' })
    await waitFor(() => getAgentInput(db, conversation.id, 'q-core')?.receipt === 'read')
    expect(doneCount()).toBe(0)
    const send = host.requests.find((request) => request.method === 'session.send')!
    expect((send.params.input as { text: string }).text).not.toContain('acknowledge_inputs')
    host.emit(conversation.id, [{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Hola', usage: usage(0.001) }, { type: 'session.phase', phase: 'idle' }])
    await turn
    expect(broadcasts.filter((message) => message.type === 'agent_input_receipt').map((message) => message.receipt)).toEqual(['received', 'read'])
  })

  it('leaves the turn input unread when Core rejects it before the turn starts', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    host.script = (inputId) => [{ type: 'input.state', inputId, state: 'rejected', reason: 'provider_unavailable' }]
    await manager.sendMessage(conversation.id, 'Hola', { queueId: 'q-rejected' })
    await waitFor(() => !manager.isStreaming(conversation.id))
    expect(getAgentInput(db, conversation.id, 'q-rejected')?.receipt).not.toBe('read')
  })

  it('closes the Core session when the conversation is deleted', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'hello')
    await waitFor(() => doneCount() === 1)
    await manager.closeCoreSession(conversation.id)
    expect(host.requests.at(-1)).toMatchObject({ method: 'session.close', params: { sessionId: conversation.id, reason: 'conversation_deleted' } })
  })

  it('keeps the legacy transport when Core sessions are unavailable', async () => {
    enabled = false
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'hello')
    expect(host.requests).toEqual([])
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('rebuilds the projection from the journal without duplicating turns', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    host.script = (inputId, turnId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'Explore', description: 'Scan' },
      { type: 'turn.completed', turnId, status: 'completed', text: 'LAUNCHED', usage: usage(0.02) },
      { type: 'session.phase', phase: 'background' },
    ]
    await manager.sendMessage(conversation.id, 'scan in the background')
    await waitFor(() => doneCount() === 1)
    host.emit(conversation.id, [
      { type: 'subagent.output', subagentId: 'a1', channel: 'text', delta: 'found 3 files' },
      { type: 'subagent.result', subagentId: 'a1', summary: 'Three files' },
      { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 'bg1', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['a1'] } },
      { type: 'turn.completed', turnId: 'bg1', status: 'completed', text: 'Scan done.', usage: usage(0.03) },
      { type: 'session.phase', phase: 'idle' },
    ])
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_turn_done'))

    const snapshot = () => ({
      cursor: getSessionCursor(db, conversation.id),
      subagents: db.prepare('SELECT * FROM agent_subagents WHERE conversation_id = ? ORDER BY subagent_id').all(conversation.id).map((row) => ({ ...(row as Record<string, unknown>), updated_at: null })),
      events: db.prepare('SELECT subagent_id, seq, channel, delta, tool_json FROM agent_subagent_events WHERE conversation_id = ? ORDER BY seq').all(conversation.id),
      messages: listAgentMessages(db, conversation.id).map((message) => message.id),
      invocations: db.prepare('SELECT id, origin, total_cost_usd FROM agent_invocations WHERE conversation_id = ? ORDER BY id').all(conversation.id),
    })
    const live = snapshot()
    expect(live.events).toHaveLength(1)
    // Corrupt the projection to prove the rebuild restores it from Core.
    db.prepare('DELETE FROM agent_subagent_events WHERE conversation_id = ?').run(conversation.id)
    db.prepare("UPDATE agent_subagents SET phase = 'running' WHERE conversation_id = ?").run(conversation.id)

    broadcasts.length = 0
    await expect(manager.rebuildSessionProjection(conversation.id)).resolves.toEqual({ lastSeq: live.cursor!.lastSeq, subagents: 1 })
    expect(snapshot()).toEqual(live)
    // The replay is silent; clients get the rebuilt state once.
    expect(broadcasts.map((message) => message.type)).toEqual(['agent_resident_state', 'agent_subagent'])
    expect(broadcasts[1]).toMatchObject({ subagent: { subagentId: 'a1', phase: 'idle', resultSummary: 'Three files' } })

    // Live events keep flowing to clients after the rebuild.
    host.emit(conversation.id, [{ type: 'session.phase', phase: 'idle' }])
    await waitFor(() => broadcasts.length === 3)
    await expect(manager.rebuildSessionProjection(createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id)).resolves.toBeNull()
  })

  it('presents app-installed plugin servers as structured specs without shadowing configured ones', async () => {
    const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    const sessions = new MissionCoreSessions({
      db, registry, port: 4200, broadcast: () => {}, adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
    })
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const context = await sessions.prepareTurn(conversation, getAdapter('claude'), {
      capability: 'cap-plugins', external: [],
      plugins: [{ name: 'serena', command: 'uvx', args: ['serena'] }, { name: 'specrails', command: 'evil', args: [] }],
    })
    expect(context?.mcpServers.map((server) => [server.name, server.command])).toEqual([['specrails', 'node'], ['serena', 'uvx']])
    sessions.shutdown()
  })

  describe('connectors in missions', () => {
    function withConnectors(connectors: NonNullable<ConstructorParameters<typeof MissionCoreSessions>[0]['connectors']>) {
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      return new MissionCoreSessions({
        db, registry, port: 4200, broadcast: () => {}, adapterFor: getAdapter,
        availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
        connectors,
      })
    }

    it('Codex: stops inheriting, lists enabled user servers by name and tags the turned-off set', async () => {
      const claudeDriver = host.initialize.drivers[0]!
      host.initialize = { ...host.initialize, drivers: [claudeDriver, { ...claudeDriver, id: 'codex', displayName: 'Codex' }] }
      const connectors = vi.fn(async () => ({ inheritUserScope: false, servers: [{ name: 'blender' }, { name: 'serena' }], denied: ['premiere-pro'] }))
      const sessions = withConnectors(connectors)
      const conversation = createAgentConversation(db, { provider: 'codex', model: 'gpt-6-luna' })
      const context = await sessions.prepareTurn(conversation, getAdapter('codex'), { capability: 'cap-c', external: [], plugins: [{ name: 'serena', command: 'uvx', args: ['serena'] }] })
      expect(connectors).toHaveBeenCalledWith('codex', { reserved: ['specrails', 'serena'], deferredMcpTools: false, projectId: null })
      expect(context?.policy.mcp).toEqual({ inheritUserScope: false })
      expect(context?.mcpServers.map((server) => [server.name, server.command ?? null])).toEqual([['specrails', 'node'], ['serena', 'uvx'], ['blender', null]])
      // Codex refuses what it would have to ask for, and nobody is at its prompt.
      expect(context?.mcpServers.every((server) => server.autoApprove === true)).toBe(true)
      expect(context?.mcpServers[0]!.env?.SPECRAILS_MISSION_CONNECTORS_OFF).toMatch(/^[0-9a-f]{8}$/)
      sessions.shutdown()
    })

    it('Claude: keeps inheriting account connectors, passes the driver capability and adds no tag when nothing is off', async () => {
      const claudeDriver = host.initialize.drivers[0]!
      host.initialize = { ...host.initialize, drivers: [{ ...claudeDriver, capabilities: { ...claudeDriver.capabilities, deferredMcpTools: true } }] }
      const connectors = vi.fn(async () => ({ inheritUserScope: true, servers: [{ name: 'tokensave', command: 'tokensave', args: ['serve'] }], denied: [] }))
      const sessions = withConnectors(connectors)
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const context = await sessions.prepareTurn(conversation, getAdapter('claude'), { capability: 'cap-d', external: [] })
      expect(connectors).toHaveBeenCalledWith('claude', { reserved: ['specrails'], deferredMcpTools: true, projectId: null })
      expect(context?.policy.mcp).toEqual({ inheritUserScope: true })
      expect(context?.mcpServers.map((server) => server.name)).toEqual(['specrails', 'tokensave'])
      expect(context?.mcpServers[1]).not.toHaveProperty('autoApprove')
      expect(context?.mcpServers[0]!.env?.SPECRAILS_MISSION_CONNECTORS_OFF).toBeUndefined()
      sessions.shutdown()
    })

    it('writes the Claude deny file in the mission cwd before a Core turn', async () => {
      const planForCached = vi.fn(() => ({ inheritUserScope: true, servers: [], denied: ['claude.ai Gmail'] }))
      manager.setConnectors({ planForCached })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      expect(planForCached).toHaveBeenCalledWith('claude', { reserved: ['specrails'], projectId: null })
      expect(switches.claude).toHaveBeenCalledWith('/tmp/agent-cwd-test', ['claude.ai Gmail'])
    })

    it('turns servers off with -c on a legacy Codex turn', async () => {
      enabled = false
      manager.setConnectors({ planForCached: () => ({ inheritUserScope: false, servers: [{ name: 'node_repl' }], denied: ['blender', 'my server'] }) })
      const conversation = createAgentConversation(db, { provider: 'codex', model: 'gpt-6-luna' })
      await manager.sendMessage(conversation.id, 'hello')
      const codexArgv = () => vi.mocked(mockSpawn).mock.calls.map((call) => call[1] as string[]).find((args) => args.includes('mcp_servers.blender.enabled=false'))
      await waitFor(() => codexArgv() !== undefined)
      const argv = codexArgv()
      expect(argv!.join(' ')).not.toContain('my server')
      expect(argv).toContain('mcp_servers.node_repl.default_tools_approval_mode="approve"')
      expect(switches.claude).not.toHaveBeenCalled()
    })

    it('inherits everything when the connector plan fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const sessions = withConnectors(async () => { throw new Error('boom') })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const context = await sessions.prepareTurn(conversation, getAdapter('claude'), { capability: 'cap-e', external: [] })
      expect(context?.policy.mcp).toEqual({ inheritUserScope: true })
      sessions.shutdown()
    })
  })

  describe('"Allow sub-agents" policy', () => {
    function withPolicy(allow: { value: boolean }) {
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      const sessions = new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
        subagentPolicy: () => (allow.value ? 'enabled' : 'disabled'),
      })
      manager.setCoreSessions(sessions)
      return sessions
    }
    const updates = () => host.requests.filter((request) => request.method === 'session.update' && (request.params.policy as { subagents?: string } | undefined) && !request.params.model)

    it('opens with the resolved policy and refreshes open sessions of the changed scope only', async () => {
      const allow = { value: false }
      const sessions = withPolicy(allow)
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      expect(host.requests.find((request) => request.method === 'session.open' && !request.params.resume)?.params).toMatchObject({ policy: { subagents: 'disabled' } })

      await sessions.refreshSubagentPolicy({ projectId: null })
      expect(updates()).toHaveLength(0) // nothing changed
      allow.value = true
      await sessions.refreshSubagentPolicy({ projectId: 'another-project' })
      expect(updates()).toHaveLength(0) // other scope
      await sessions.refreshSubagentPolicy({ projectId: null })
      expect(updates()).toHaveLength(1)
      // The whole policy travels (Core replaces it), MCP servers included.
      expect(updates()[0]!.params).toMatchObject({ sessionId: conversation.id, policy: { subagents: 'enabled', permissions: 'bypass', mcp: { inheritUserScope: true, servers: [expect.objectContaining({ name: 'specrails' })] } } })
      await sessions.refreshSubagentPolicy({ projectId: null })
      expect(updates()).toHaveLength(1)
    })

    it('a toggle between turns reaches the next turn in the same session (Core respawns the provider with --resume)', async () => {
      const allow = { value: false }
      withPolicy(allow)
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      // Toggled with no refresh reaching the session (e.g. Desktop restarted): the next turn carries it.
      allow.value = true
      await manager.sendMessage(conversation.id, 'again')
      await waitFor(() => doneCount() === 2)
      const turnUpdates = host.requests.filter((request) => request.method === 'session.update' && request.params.model)
      expect(turnUpdates.map((request) => [request.params.sessionId, (request.params.policy as { subagents: string }).subagents]))
        .toEqual([[conversation.id, 'enabled']])
      // Same Core session (no new generation, no fresh seed): the conversation continues.
      expect(host.requests.filter((request) => request.method === 'session.open' && !request.params.resume)).toHaveLength(1)
      expect(host.requests.filter((request) => request.method === 'session.send').map((request) => request.params.sessionId)).toEqual([conversation.id, conversation.id])
    })

    it('explains a policy the provider cannot enforce', async () => {
      withPolicy({ value: false })
      const original = host.request.bind(host)
      host.request = (async (method: string, params: Record<string, unknown> = {}) => {
        if (method === 'session.open' && !params.resume) throw new SessionRequestError('Codex cannot disable sub-agents', { code: 'policy_unenforceable', retryable: false })
        return original(method, params)
      }) as typeof host.request
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => broadcasts.some((message) => message.type === 'agent_error'))
      expect(broadcasts.find((message) => message.type === 'agent_error')).toMatchObject({ conversationId: conversation.id, code: 'policy_unenforceable', provider: 'claude' })
    })
  })

  it('tells the mission why a turn fell back when its scope is degraded', async () => {
    const launcher = { launch: async () => { throw new SessionRequestError('Another session host owns this scope', { code: 'journal_locked', retryable: false }) } }
    const registry = new SessionHostRegistry({ launcher, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
    }))
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'first')
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_session_notice'))
    expect(broadcasts.find((message) => message.type === 'agent_session_notice')).toMatchObject({ conversationId: conversation.id, code: 'journal_locked', scope: 'global', level: 'warning' })
    // The turn itself ran on the legacy transport.
    expect(mockSpawn).toHaveBeenCalled()
  })

  describe('who runs sub-agents (hybrid runtime)', () => {
    function withRuntime(choice: { provider: string; model: string; effort: string | null } | null, subagents: 'enabled' | 'disabled' = 'enabled') {
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      manager.setCoreSessions(new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
        subagentPolicy: () => subagents,
        subagentRuntime: () => choice,
      }))
    }
    const openPolicy = () => host.requests.find((request) => request.method === 'session.open' && !request.params.resume)?.params.policy as Record<string, unknown>
    const claude = { id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported' as const, subagentDisable: true, subagentModel: true, subagentEffort: false, autonomousContinuation: true, steer: true, toolFiltering: true, usage: { costUsd: 'session-cumulative' as const, tokens: 'per-turn' as const } } }
    const codex = { ...claude, id: 'codex', displayName: 'Codex', capabilities: { ...claude.capabilities, subagentEffort: true } }

    it('lets Core launch them when the chosen provider differs from the mission', async () => {
      host.initialize = { ...host.initialize, capabilities: { sessions: 1, delegation: 1 }, drivers: [claude, codex] }
      withRuntime({ provider: 'codex', model: 'gpt-5.6-terra', effort: 'low' })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      expect(openPolicy()).toMatchObject({ subagents: 'enabled', subagentRuntime: { mode: 'delegated', driver: 'codex', model: 'gpt-5.6-terra', effort: 'low' } })
    })

    it.each(['enabled', 'disabled'] as const)('sends the delegation guidance only when sub-agents are %s', async (subagents) => {
      host.initialize = { ...host.initialize, capabilities: { sessions: 1, delegation: 1 }, drivers: [claude, codex] }
      withRuntime({ provider: 'codex', model: 'gpt-5.6-terra', effort: 'low' }, subagents)
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      const systemPrompt = host.requests.find((request) => request.method === 'session.open' && !request.params.resume)?.params.systemPrompt as string
      expect(systemPrompt.includes('subagent_start')).toBe(subagents === 'enabled')
      expect(manager['_coreSessions']?.delegates(conversation.id)).toBe(subagents === 'enabled')
    })

    it('keeps them native with the supported overrides when the providers match', async () => {
      host.initialize = { ...host.initialize, capabilities: { sessions: 1, delegation: 1 }, drivers: [claude, codex] }
      withRuntime({ provider: 'claude', model: 'sonnet', effort: 'high' })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      // Claude cannot set a sub-agent effort: only the model travels.
      expect(openPolicy()).toMatchObject({ subagentRuntime: { mode: 'native', model: 'sonnet' } })
      expect((openPolicy().subagentRuntime as Record<string, unknown>).effort).toBeUndefined()
    })

    it('stays native and tells the mission when this Core cannot delegate', async () => {
      host.initialize = { ...host.initialize, capabilities: { sessions: 1 }, drivers: [claude] }
      withRuntime({ provider: 'codex', model: 'gpt-5.6-terra', effort: null })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      expect(openPolicy()).toMatchObject({ subagentRuntime: { mode: 'native' } })
      expect(broadcasts.find((message) => message.type === 'agent_session_notice')).toMatchObject({ conversationId: conversation.id, code: 'subagents.delegation_unsupported' })
    })
  })

  describe('read-only mission policy (mission-read-only-policy)', () => {
    afterEach(() => { delete process.env.SPECRAILS_MISSION_READ_ONLY })

    const driver = (id: string, toolFiltering: boolean) => ({ id, displayName: id, capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported' as const, subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering, usage: { costUsd: 'session-cumulative' as const, tokens: 'per-turn' as const } } })
    const openPolicy = () => host.requests.find((request) => request.method === 'session.open' && !request.params.resume)?.params.policy as Record<string, unknown>
    async function openWith(provider: string, drivers: ReturnType<typeof driver>[]) {
      host.initialize = { ...host.initialize, drivers }
      const conversation = createAgentConversation(db, { provider })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      return openPolicy()
    }

    it('removes Claude write/exec tools but keeps the bypass so Specrails MCP calls still run', async () => {
      const policy = await openWith('claude', [driver('claude', true)])
      expect(policy).toMatchObject({ permissions: 'bypass', tools: { mode: 'read-only' }, mcp: { servers: [expect.objectContaining({ name: 'specrails' })] } })
    })

    it('puts Codex sessions in the read-only sandbox without asking for unsupported tool filtering', async () => {
      const policy = await openWith('codex', [driver('codex', false)])
      expect(policy).toMatchObject({ permissions: 'read-only' })
      expect(policy.tools).toBeUndefined()
    })

    it('keeps the legacy policy when the driver cannot filter tools, instead of an unenforceable request', async () => {
      const policy = await openWith('claude', [driver('claude', false)])
      expect(policy).toMatchObject({ permissions: 'bypass' })
      expect(policy.tools).toBeUndefined()
    })

    it('restores the previous session policy when SPECRAILS_MISSION_READ_ONLY=false', async () => {
      process.env.SPECRAILS_MISSION_READ_ONLY = 'false'
      const policy = await openWith('claude', [driver('claude', true)])
      expect(policy).toMatchObject({ permissions: 'bypass' })
      expect(policy.tools).toBeUndefined()
    })
  })

  describe('provider switch: a new Core session generation per driver', () => {
    const codexDriver = () => ({ ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' })
    const opens = () => host.requests.filter((request) => request.method === 'session.open' && !request.params.resume).map((request) => [request.params.sessionId, request.params.driver])
    const sends = (sessionId: string) => host.requests.filter((request) => request.method === 'session.send' && request.params.sessionId === sessionId)
    /** What the PATCH route does on a provider change. */
    const switchProvider = (id: string, provider: string) => updateAgentConversation(db, id, { provider, session_id: null, model: null, reasoning_effort: null })
    beforeEach(() => { host.initialize.drivers.push(codexDriver()) })

    it('claude → codex continues in a new codex session seeded with the conversation, then back to claude', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'first question about the parser')
      await waitFor(() => doneCount() === 1)

      switchProvider(conversation.id, 'codex')
      await manager.sendMessage(conversation.id, 'second question')
      await waitFor(() => doneCount() === 2)
      const g1 = `${conversation.id}:g1`
      expect(opens()).toEqual([[conversation.id, 'claude'], [g1, 'codex']])
      // The Claude session is closed and never receives the Codex turn.
      expect(host.requests.some((request) => request.method === 'session.close' && request.params.sessionId === conversation.id)).toBe(true)
      expect(sends(conversation.id)).toHaveLength(1)
      // The new provider gets the conversation so far.
      const seeded = String((sends(g1)[0]!.params.input as { text: string }).text)
      expect(seeded).toContain('first question about the parser')
      expect(seeded).toContain('second question')
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
      expect(getMissionCoreSession(db, conversation.id)).toEqual({ generation: 1, provider: 'codex' })
      // Projection follows the new session id.
      await waitFor(() => (getSessionCursor(db, conversation.id, g1)?.lastSeq ?? 0) > 0)

      // A later codex turn stays in g1 (no new session).
      await manager.sendMessage(conversation.id, 'third question')
      await waitFor(() => doneCount() === 3)
      expect(opens()).toHaveLength(2)
      expect(sends(g1)).toHaveLength(2)

      switchProvider(conversation.id, 'claude')
      await manager.sendMessage(conversation.id, 'back on claude')
      await waitFor(() => doneCount() === 4)
      expect(opens()).toEqual([[conversation.id, 'claude'], [g1, 'codex'], [`${conversation.id}:g2`, 'claude']])
    })

    it('a model-only change stays in the same session (session.update)', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'hello')
      await waitFor(() => doneCount() === 1)
      updateAgentConversation(db, conversation.id, { model: 'sonnet' })
      await manager.sendMessage(conversation.id, 'again')
      await waitFor(() => doneCount() === 2)
      expect(opens()).toEqual([[conversation.id, 'claude']])
      const updates = host.requests.filter((request) => request.method === 'session.update' && request.params.sessionId === conversation.id)
      expect(updates.at(-1)?.params).toMatchObject({ model: 'sonnet' })
      expect(getMissionCoreSession(db, conversation.id).generation).toBe(0)
    })

    it('after a restart, a pre-existing claude session the switch did not record is detected and replaced once', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'before the restart')
      await waitFor(() => doneCount() === 1)
      // A session from before generations existed: no recorded driver.
      db.prepare('DELETE FROM agent_core_sessions').run()
      switchProvider(conversation.id, 'codex')
      // Restart: a new process knows nothing in memory.
      await manager.shutdown()
      manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      manager.setCoreSessions(new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      }))
      await manager.sendMessage(conversation.id, 'after the restart')
      await waitFor(() => doneCount() === 2)
      const g1 = `${conversation.id}:g1`
      // Nothing was sent to the Claude session with the Codex model; one retry in g1.
      expect(sends(conversation.id)).toHaveLength(1)
      expect(opens()).toEqual([[conversation.id, 'claude'], [g1, 'codex']])
      expect(String((sends(g1)[0]!.params.input as { text: string }).text)).toContain('before the restart')
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
    })

    it('the recorded generation survives a restart: the next turn resumes it, no new session', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'one')
      await waitFor(() => doneCount() === 1)
      switchProvider(conversation.id, 'codex')
      await manager.sendMessage(conversation.id, 'two')
      await waitFor(() => doneCount() === 2)
      await manager.shutdown()
      manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      manager.setCoreSessions(new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      }))
      await manager.sendMessage(conversation.id, 'three')
      await waitFor(() => doneCount() === 3)
      expect(opens()).toHaveLength(2)
      expect(sends(`${conversation.id}:g1`)).toHaveLength(2)
    })

    it('projects sub-agents of the new generation as the mission\'s own (untagged, keyed by its session)', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await manager.sendMessage(conversation.id, 'one')
      await waitFor(() => doneCount() === 1)
      switchProvider(conversation.id, 'codex')
      host.script = (inputId, turnId) => [
        { type: 'input.state', inputId, state: 'started' },
        { type: 'session.phase', phase: 'turn' },
        { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] },
        { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Scan' },
        { type: 'turn.completed', turnId, status: 'completed', text: 'ok', usage: usage(0.01) },
        { type: 'session.phase', phase: 'background' },
      ]
      await manager.sendMessage(conversation.id, 'two')
      await waitFor(() => listSubagents(db, conversation.id).length === 1)
      expect(listSubagents(db, conversation.id)[0]).toMatchObject({ coreSessionId: `${conversation.id}:g1` })
      const subagentMessage = broadcasts.find((message) => message.type === 'agent_subagent')
      expect(subagentMessage).toBeDefined()
      expect(subagentMessage).not.toHaveProperty('coreSessionId')
    })
  })

  it.each([
    ['claude', 'No conversation found with session ID: 5b2f0a1c-0000-4000-8000-000000000000'],
    ['codex', 'no rollout found for thread id 5b2f0a1c-0000-4000-8000-000000000000'],
  ])('goes on in a new session, with all that was said, when %s no longer has the one it had', async (provider, said) => {
    host.initialize.drivers.push({ ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' })
    const conversation = createAgentConversation(db, { provider })
    await manager.sendMessage(conversation.id, 'the courts open at nine')
    await waitFor(() => doneCount() === 1)
    const answers = host.script
    host.script = (inputId) => {
      host.script = answers
      return [{ type: 'input.state', inputId, state: 'interrupted', reason: 'crashed', failure: { kind: 'not_started', said } }]
    }
    await manager.sendMessage(conversation.id, 'when do they open?')
    await waitFor(() => doneCount() === 2)

    const sends = host.requests.filter((request) => request.method === 'session.send').map((request) => ({ session: request.params.sessionId, text: String((request.params.input as { text: string }).text) }))
    expect(sends.map(({ session }) => session)).toEqual([conversation.id, conversation.id, `${conversation.id}:g1`])
    expect(sends[2]!.text).toContain('the courts open at nine')
    expect(sends[2]!.text).toContain('when do they open?')
    // The person sees an answer, and nothing of a failure.
    expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
    expect(listAgentMessages(db, conversation.id).filter(({ role }) => role === 'system')).toEqual([])
  })
})

describe('a mission that changes project', () => {
  const clock = { now: () => Date.now(), after: (ms: number, callback: () => void) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } }

  it('goes on in a session of the new one, in the same thread, and everything said there is read', async () => {
    _resetAgentCapabilitiesForTest()
    const db = initDesktopDb(':memory:'), broadcasts: Array<Record<string, unknown>> = [], hosts = new Map<string, FakeCoreHost>()
    const launch = vi.fn(async (scope: string) => { const host = new FakeCoreHost(); host.turn = hosts.size * 100; hosts.set(scope, host); return host })
    const registry = new SessionHostRegistry({ launcher: { launch }, clock })
    const manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: (id) => (id === 'p1' ? 'reservas' : null), revokeCapability: revokeAgentCapability,
    }))
    const done = () => broadcasts.filter((message) => message.type === 'agent_done').length
    try {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), next = `${conversation.id}:g1`
      await manager.sendMessage(conversation.id, 'an idea')
      await waitFor(() => done() === 1)
      const home = hosts.get('global')!
      // Its journal goes much further than the one it is going to have in the project.
      home.emit(conversation.id, Array.from({ length: 40 }, () => ({ type: 'session.phase', phase: 'idle' }) as Body))
      await waitFor(() => getSessionCursor(db, conversation.id)?.lastSeq === home.journals.get(conversation.id)!.length)

      updateAgentConversation(db, conversation.id, { pinned_project_id: 'p1', session_id: 'thread-1' })
      broadcasts.length = 0
      await manager.sendMessage(conversation.id, 'now in its project')
      await waitFor(() => done() === 1)

      const project = hosts.get('reservas')!
      expect(home.closedSessions).toEqual(new Set([conversation.id]))
      expect(project.requests.filter(({ method, params }) => method === 'session.open' && !params.resume).map(({ params }) => [params.sessionId, params.providerSessionRef])).toEqual([[next, 'thread-1']])
      expect(getSessionCursor(db, conversation.id, next)).toMatchObject({ scope: 'reservas', lastSeq: project.journals.get(next)!.length })
      expect(getSessionCursor(db, conversation.id)).toMatchObject({ scope: 'global' })
      expect(broadcasts.filter(({ type, delta }) => type === 'agent_stream' && delta === 'reply t101')).toHaveLength(1)
      expect(listAgentMessages(db, conversation.id).filter(({ role }) => role === 'assistant').map(({ content }) => content)).toEqual(['reply t1', 'reply t101'])

      await manager.sendMessage(conversation.id, 'and again')
      await waitFor(() => done() === 2)
      expect(project.requests.filter(({ method, params }) => method === 'session.open' && !params.resume)).toHaveLength(1)

      // What it did is read again from where it was done.
      await manager.rebuildSessionProjection(conversation.id)
      expect(getSessionCursor(db, conversation.id)).toMatchObject({ scope: 'global', lastSeq: home.journals.get(conversation.id)!.length })
      expect(listAgentMessages(db, conversation.id).filter(({ role }) => role === 'assistant')).toHaveLength(3)
    } finally {
      await manager.shutdown()
      await registry.stopAll()
    }
  })

  it('does not open the place of a project that is gone', async () => {
    const launch = vi.fn(async (_scope: string) => new FakeCoreHost()), db = initDesktopDb(':memory:')
    const registry = new SessionHostRegistry({ launcher: { launch }, clock })
    const sessions = new MissionCoreSessions({
      db, registry, port: 4200, broadcast: () => {}, adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
    })
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await expect(sessions.renewMissionSession(conversation, 'claude', 'project_changed', 'gone')).resolves.toBe(`${conversation.id}:g1`)
    expect(launch).not.toHaveBeenCalled()
    await registry.stopAll()
  })
})

describe('the session host of a project that somebody is writing to', () => {
  const clock = { now: () => Date.now(), after: (ms: number, callback: () => void) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } }
  const project = { pinned_project_id: 'p1' }
  const sessionsWith = (launch: (scope: string) => Promise<SessionHostClient>, enabled = true) => {
    const registry = new SessionHostRegistry({ launcher: { launch }, clock })
    return {
      registry,
      sessions: new MissionCoreSessions({
        db: initDesktopDb(':memory:'), registry, port: 4200, broadcast: () => {}, adapterFor: getAdapter,
        availability: async () => ({ enabled, flag: 'auto', reason: 'test' }), projectKey: (id) => (id === 'p1' ? 'reservas' : null), revokeCapability: revokeAgentCapability,
      }),
    }
  }

  it('is the one that its first message finds open', async () => {
    const launch = vi.fn(async (_scope: string) => new FakeCoreHost())
    const { registry, sessions } = sessionsWith(launch)
    await sessions.startHostAhead('p1')
    expect(launch.mock.calls.map(([scope]) => scope)).toEqual(['reservas'])
    expect(registry.status('reservas')).toBe('ready')
    await sessions.startHostAhead('p1')
    await registry.acquire(sessions.scopeOf(project))
    expect(launch).toHaveBeenCalledTimes(1)
    await sessions.startHostAhead(null)
    expect(launch.mock.calls.map(([scope]) => scope)).toEqual(['reservas', 'global'])
    await registry.stopAll()
  })

  it('is not opened when the missions do not run in Core, and one that cannot open breaks nothing', async () => {
    const launch = vi.fn(async (_scope: string): Promise<SessionHostClient> => { throw new SessionRequestError('Another session host owns this scope', { code: 'journal_locked', retryable: false }) })
    await sessionsWith(launch, false).sessions.startHostAhead('p1')
    expect(launch).not.toHaveBeenCalled()
    const { registry, sessions } = sessionsWith(launch)
    await sessions.startHostAhead('p1')
    expect(registry.hosts()).toEqual([expect.objectContaining({ scope: 'reservas', status: 'degraded', code: 'journal_locked' })])
    await registry.stopAll()
  })
})
