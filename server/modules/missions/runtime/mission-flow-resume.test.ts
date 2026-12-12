// Intent sessions that resume from a handoff, and session renewal with a fresh
// provider session (Core contract 5.24), through the real mission manager →
// MissionCoreSessions → Core session runner. Only Core's host is simulated.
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
  attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}) },
  USER_ATTACHMENT_SYSTEM_NOTE: 'note',
}))

import { spawn as mockSpawn } from 'child_process'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability } from '../../../mcp/agent-capability'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { addAgentMessage, createAgentConversation, findAgentSystemMessages } from '../../agents/runtime/agent-store'
import { SESSION_RENEWAL_DEFAULTS, type SessionRenewalSettings } from '../../../shared/session-renewal-settings'
import { AgentChatManager } from './agent-chat-manager'
import { FLOW_SYSTEM_PROMPT } from './agent-flow-prompt'
import { getSessionContextUsage } from './agent-session-store'
import { FLOW_SESSION_BOUNDARY, type IntentHandoffFacts, type IntentTurn } from './flow-turn-context'
import { MissionCoreSessions } from './mission-core-sessions'
import type { MissionPlan } from './mission-plan'
import { parseSessionHandoffRow } from './mission-session-summary'
import { SessionRenewalCoordinator } from './session-renewal'

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }
type Body = Omit<SessionEvent, 'at'>

/** Core's session host, with the contract 5.24 fresh provider session when `fresh` is advertised. */
class FakeCoreHost implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1, sessionBackgroundLimits: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, interrupt: 'native', usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } }],
  }
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  closed = new Set<string>()
  turn = 0
  turnContext: { usedTokens: number | null; windowTokens: number | null; model: string | null } | null = null
  /** Turns Core runs on its own (a sub-agent result, a provider continuation): a fresh provider session waits for them. */
  liveTurns = new Set<string>()
  /** Fresh provider session requests Core deferred, with their seed (the latest wins). */
  pendingFresh = new Map<string, string | null>()
  freshOutcomes: string[] = []
  failFresh = false
  /** An applied seed, armed until the fresh session's first input consumes it (any origin). */
  activeSeeds = new Map<string, string>()
  /** Sends Core holds while a fresh request is pending, delivered in order once it applies. */
  held = new Map<string, Array<{ inputId: string; text: string }>>()
  /** What each turn's provider received: Core prefixes an armed seed (then a blank line) to the fresh session's first input. */
  turnInputs: Array<{ sessionId: string; origin: string; text: string }> = []
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  /** `sessionFreshProvider: 1` (contract 5.24): fresh provider sessions with `freshSeed`. */
  advertiseFreshProvider(): void {
    this.initialize = { ...this.initialize, capabilities: { ...this.initialize.capabilities, sessionFreshProvider: 1 } }
  }

  private providerInput(sessionId: string, origin: string, inputId: string, text: string): void {
    const seed = this.activeSeeds.get(sessionId)
    this.activeSeeds.delete(sessionId)
    if (seed) this.emit(sessionId, [{ type: 'notice.seed', inputId, chars: seed.length }])
    this.turnInputs.push({ sessionId, origin, text: seed ? `${seed}\n\n${text}` : text })
  }

  /** The request applies: `session.updated` applied, the process retires (`fresh_session`), the seed is armed, held sends go to the fresh session. */
  private applyFresh(sessionId: string, seed: string | null): void {
    if (seed) this.activeSeeds.set(sessionId, seed)
    this.freshOutcomes.push('applied')
    this.emit(sessionId, [
      { type: 'session.updated', changes: { providerSession: 'fresh', ...(seed ? { freshSeed: seed } : {}) }, outcome: 'applied' },
      { type: 'session.process', state: 'retired', generation: 1, reason: 'fresh_session' },
    ])
    for (const input of this.held.get(sessionId)?.splice(0) ?? []) this.runInput(sessionId, input)
  }

  /** A deferred request ends without applying (`superseded` / `dropped`). */
  settleFresh(sessionId: string, outcome: 'superseded' | 'dropped', reason: string): void {
    this.pendingFresh.delete(sessionId)
    this.freshOutcomes.push(outcome)
    this.emit(sessionId, [{ type: 'session.updated', changes: { providerSession: 'fresh' }, outcome, reason }])
  }

  private runInput(sessionId: string, input: { inputId: string; text: string }): void {
    this.providerInput(sessionId, 'user', input.inputId, input.text)
    const turnId = `t${++this.turn}`
    setImmediate(() => this.emit(sessionId, [
      { type: 'input.state', inputId: input.inputId, state: 'started' },
      { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] },
      { type: 'turn.output', turnId, channel: 'text', delta: 'done' },
      { type: 'turn.completed', turnId, status: 'completed', text: `reply ${turnId}`, usage, ...(this.turnContext ? { context: this.turnContext } : {}) } as Body,
    ]))
  }

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    if (this.closed.has(sessionId) && (method === 'session.open' || method === 'session.send' || method === 'session.update')) {
      throw new SessionRequestError(`Session ${sessionId} is closed`, { code: 'session_closed', retryable: false })
    }
    switch (method) {
      case 'session.close':
        this.closed.add(sessionId)
        return {} as T
      case 'session.open':
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length } } as T
        }
        this.journals.set(sessionId, [])
        return { sessionId, snapshot: { lastSeq: 0 } } as T
      case 'session.snapshot':
        return {} as T
      case 'session.update':
        if (params.providerSession === 'fresh') {
          if (this.failFresh) throw new SessionRequestError('provider gone', { code: 'driver_unavailable', retryable: true })
          const seed = typeof params.freshSeed === 'string' ? params.freshSeed : null
          if (this.liveTurns.has(sessionId)) {
            this.pendingFresh.set(sessionId, seed ?? this.pendingFresh.get(sessionId) ?? null)
            this.freshOutcomes.push('deferred')
            this.emit(sessionId, [{ type: 'session.updated', changes: { providerSession: 'fresh' }, outcome: 'deferred' }])
            return { outcome: 'deferred' } as T
          }
          this.applyFresh(sessionId, seed)
          return { outcome: 'applied' } as T
        }
        return { outcome: 'applied' } as T
      case 'session.events':
        return { events: (this.journals.get(sessionId) ?? []).filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.send': {
        const input = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' | 'interrupt' }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text }])
        // Held while a fresh request is pending: it goes to the fresh session.
        if (this.pendingFresh.has(sessionId)) this.held.set(sessionId, [...(this.held.get(sessionId) ?? []), { inputId: input.inputId, text: input.text }])
        else this.runInput(sessionId, { inputId: input.inputId, text: input.text })
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      default:
        return {} as T
    }
  }

  /** Core (or the provider) starts a turn on its own: a sub-agent's result arrived. */
  startAgentTurn(sessionId: string, turnId: string): void {
    this.liveTurns.add(sessionId)
    this.providerInput(sessionId, 'subagent', `core-${turnId}`, `[sub-agent ${turnId} finished]`)
    this.emit(sessionId, [
      { type: 'turn.started', turnId, origin: 'subagent', inputIds: [] },
      { type: 'turn.output', turnId, channel: 'text', delta: 'sub-agent result' },
    ])
  }

  /** That turn ends; a fresh provider session Core deferred applies now (nothing runs), unless `settle` ends it otherwise. */
  finishAgentTurn(sessionId: string, turnId: string, text: string, options: { settle?: 'superseded' | 'dropped' } = {}): void {
    this.liveTurns.delete(sessionId)
    this.emit(sessionId, [{ type: 'turn.completed', turnId, status: 'completed', text, usage }])
    if (!this.pendingFresh.has(sessionId)) return
    if (options.settle) { this.settleFresh(sessionId, options.settle, options.settle === 'dropped' ? 'session_closed' : 'unchanged'); return }
    const seed = this.pendingFresh.get(sessionId) ?? null
    this.pendingFresh.delete(sessionId)
    this.applyFresh(sessionId, seed)
  }

  emit(sessionId: string, bodies: Body[]) {
    const journal = this.journals.get(sessionId) ?? []
    this.journals.set(sessionId, journal)
    for (const body of bodies) {
      const envelope = { sessionId, seq: journal.length + 1, event: { ...body, at: '2026-12-12T10:00:00.000Z' } as SessionEvent }
      journal.push(envelope)
      for (const listener of this.events) listener(envelope)
    }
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

const PLAN: MissionPlan = { title: 'Board', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'in_progress' }, { content: 'Drag and drop', status: 'pending' }] }
const NOTE = '# Intent handoff\n## Decisions\n- HANDOFF-DECISION: SQLite, fractional positions\n## Open questions\n- page size?\n'

describe('Intent sessions: resume from a handoff, renew with a fresh provider session', () => {
  let db: DbInstance
  let host: FakeCoreHost
  let manager: AgentChatManager
  let broadcasts: Array<Record<string, unknown>>
  let flow: IntentTurn | null
  let settings: SessionRenewalSettings
  let note: string | null
  let duringSeed: (() => void) | null
  let renewSession: ReturnType<typeof vi.fn>

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    vi.spyOn(process, 'kill').mockImplementation(() => true)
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
    flow = null
    settings = { ...SESSION_RENEWAL_DEFAULTS }
    note = NOTE
    duringSeed = null
    manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
    const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      subagentPolicy: () => 'disabled',
    }))
    // The Intent side: a provider switch or a closed session would commit a new generation.
    renewSession = vi.fn(async (_conversationId: string, flowId: string) => {
      flow = { ...flow!, flowId, coreSessionId: `${flow!.coreSessionId}:g` }
      return flow
    })
    const handoff = async (): Promise<IntentHandoffFacts> => {
      duringSeed?.()
      return { note, branch: 'feat/7-board', baseSha: 'abc1234def', files: [{ path: 'src/board.ts', status: 'modified', additions: 12, deletions: 1 }], totals: { files: 1, additions: 12, deletions: 1 } }
    }
    manager.setFlowTurnContext({ forConversation: () => flow, renewSession, handoff })
    manager.setSessionRenewal(new SessionRenewalCoordinator({ db, host: manager, settings: () => settings, plan: () => PLAN, handoff: () => handoff(), broadcast: (message) => broadcasts.push(message) }))
  })

  afterEach(async () => {
    await manager.shutdown()
    vi.restoreAllMocks()
  })

  const flowTurn = (coreSessionId = 'flow:f1'): IntentTurn => ({ flowId: 'f1', cwd: '/wt/f1/ticket-7', branch: 'feat/7-board', coreSessionId, systemPrompt: FLOW_SYSTEM_PROMPT, policy: FLOW_SESSION_BOUNDARY })
  const doneCount = () => broadcasts.filter((message) => message.type === 'agent_done').length
  const sends = (sessionId: string) => host.requests.filter((request) => request.method === 'session.send' && request.params.sessionId === sessionId)
  const textOf = (request: { params: Record<string, unknown> }) => String((request.params.input as { text: string }).text)
  const freshUpdates = () => host.requests.filter((request) => request.method === 'session.update' && request.params.providerSession === 'fresh')
  const handoffRows = (conversationId: string) => findAgentSystemMessages(db, conversationId, (content) => content.includes('"kind":"session-handoff"')).map((message) => parseSessionHandoffRow(message.content)!)

  /** An Intent with a few turns behind it, then paused: its session closed (as `IntentService.pauseFlow` does). */
  async function pausedIntent(coreSessionId = 'flow:f1'): Promise<string> {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'EARLIER-MISSION-TALK: a kanban board' })
    flow = flowTurn(coreSessionId)
    const base = doneCount()
    await manager.sendMessage(conversation.id, 'EARLY-TURN build the schema')
    await waitFor(() => doneCount() === base + 1)
    await manager.sendMessage(conversation.id, 'LAST-TURN now the API, then pause')
    await waitFor(() => doneCount() === base + 2)
    flow = null
    await manager.closeFlowSession(conversation.id, coreSessionId, 'flow_closed')
    return conversation.id
  }

  it('pause → resume: the new session of the SAME Intent (worktree, branch) starts from the handoff posted at pause, never the history', async () => {
    const id = await pausedIntent()
    expect(await manager.postResumeHandoff(id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })).toMatchObject({ status: 'posted' })
    expect(handoffRows(id)).toMatchObject([{ reason: 'pause', source: 'note', fromSession: 'flow:f1', toSession: null }])
    // Resume: a new session id, nothing more to post (the pause handoff is current).
    flow = flowTurn('flow:f1:r1')
    expect(await manager.postResumeHandoff(id, { flowId: 'f1', coreSessionId: null, when: 'resume' })).toEqual({ status: 'skipped', reason: 'current' })
    await manager.sendMessage(id, 'RESUMED continue')
    await waitFor(() => doneCount() === 3)
    const [first] = sends('flow:f1:r1')
    const text = textOf(first!)
    expect(text).toContain('## Handoff from the previous session (the Intent was paused and resumed)')
    expect(text).toContain('HANDOFF-DECISION')
    expect(text).toContain('LAST-TURN now the API')
    expect(text).toContain('RESUMED continue')
    expect(text).not.toContain('EARLIER-MISSION-TALK')
    expect(text).not.toContain('EARLY-TURN')
    const open = host.requests.find((request) => request.method === 'session.open' && request.params.sessionId === 'flow:f1:r1')!.params
    expect(open).toMatchObject({ cwd: '/wt/f1/ticket-7', metadata: { flowId: 'f1' } })
    // Only the session's first turn carries it.
    await manager.sendMessage(id, 'second')
    await waitFor(() => doneCount() === 4)
    expect(textOf(sends('flow:f1:r1')[1]!)).not.toContain('Handoff from the previous session')
  })

  it('falls back to the history: no handoff note written, or `resumeWith: history`', async () => {
    note = '# Intent handoff\n\n## Plan state\n\n<!-- kept by the agent -->\n'
    const id = await pausedIntent()
    expect(await manager.postResumeHandoff(id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })).toEqual({ status: 'skipped', reason: 'no-note' })
    flow = flowTurn('flow:f1:r1')
    await manager.sendMessage(id, 'RESUMED continue')
    await waitFor(() => doneCount() === 3)
    const text = textOf(sends('flow:f1:r1')[0]!)
    expect(text).toContain('## Persisted conversation history (fresh provider session)')
    expect(text).toContain('EARLIER-MISSION-TALK')

    // The setting: a handoff posted earlier is ignored and the history is re-read.
    note = NOTE
    const other = await pausedIntent('flow:f1:x')
    expect(await manager.postResumeHandoff(other, { flowId: 'f1', coreSessionId: 'flow:f1:x', when: 'pause' })).toMatchObject({ status: 'posted' })
    settings = { ...SESSION_RENEWAL_DEFAULTS, resumeWith: 'history' }
    flow = flowTurn('flow:f1:r2')
    await manager.sendMessage(other, 'RESUMED again')
    await waitFor(() => sends('flow:f1:r2').length === 1 && doneCount() === 6)
    const history = textOf(sends('flow:f1:r2')[0]!)
    expect(history).toContain('## Persisted conversation history (fresh provider session)')
    expect(history).not.toContain('Handoff from the previous session')
  })

  it('Core 5.24 seeds the fresh session itself (freshSeed): its first turn is a sub-agent result\'s and still starts from the handoff; Desktop\'s turns carry no seed', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'EARLIER-MISSION-TALK' })
    flow = flowTurn()
    host.turnContext = { usedTokens: 150_000, windowTokens: 200_000, model: 'haiku' }
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    expect(getSessionContextUsage(db, conversation.id, 'flow:f1')).toMatchObject({ percent: 75 })
    host.turnContext = null
    const renewal = manager.sessionRenewal()!
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1', mode: 'fresh-provider', applied: true })
    const [update] = freshUpdates()
    expect(update!.params).toMatchObject({ sessionId: 'flow:f1', providerSession: 'fresh' })
    const seed = String(update!.params.freshSeed)
    expect(seed).toContain('## Handoff from the previous session')
    expect(seed).toContain('HANDOFF-DECISION')
    expect(seed).not.toContain('EARLIER-MISSION-TALK')
    // Same Core session: no close, no new session; its measured context is gone once Core applied it.
    expect(host.requests.some((request) => request.method === 'session.close')).toBe(false)
    expect(renewSession).not.toHaveBeenCalled()
    await waitFor(() => getSessionContextUsage(db, conversation.id, 'flow:f1') === null)

    // The first turn in the fresh provider session is Core's own (a sub-agent's result): it starts from the handoff.
    host.startAgentTurn('flow:f1', 'sa1')
    expect(host.turnInputs.at(-1)).toMatchObject({ sessionId: 'flow:f1', origin: 'subagent' })
    expect(host.turnInputs.at(-1)!.text).toContain('HANDOFF-DECISION')
    expect(host.turnInputs.at(-1)!.text).toContain('[sub-agent sa1 finished]')
    host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: 14 tests pass')
    // Core said where the seed went (`notice.seed`): kept for diagnostics.
    await waitFor(() => renewal.state(conversation.id)?.last?.seed !== undefined)
    expect(renewal.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1', generation: 2, renewing: false, last: { mode: 'fresh-provider', outcome: 'applied', seed: { chars: seed.length } } })

    // Desktop's next turn is not seeded again, by Desktop or by Core; the `fresh_session` retirement continues nothing.
    await manager.sendMessage(conversation.id, 'NEXT-TURN')
    await waitFor(() => doneCount() === 2)
    const next = textOf(sends('flow:f1').at(-1)!)
    expect(next).toContain('NEXT-TURN')
    expect(next).not.toContain('Handoff from the previous session')
    expect(next).not.toContain('Since the handoff this session started from')
    expect(host.turnInputs.at(-1)!.text).not.toContain('HANDOFF-DECISION')
    expect(findAgentSystemMessages(db, conversation.id, (content) => content.includes('mission-auto-continue'))).toHaveLength(0)
  })

  it('Core 5.24, deferred: the renewal waits for Core\'s terminal outcome; the turn the provider was running ends in the old session and the next Desktop turn adds what it said, never the handoff again', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    // The race: while the handoff is written, a sub-agent's result makes the provider start a turn of its own.
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1') }
    const renewal = manager.sessionRenewal()!
    expect(await renewal.force(conversation.id)).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1', applied: false })
    expect(host.freshOutcomes).toEqual(['deferred'])
    expect(String(freshUpdates()[0]!.params.freshSeed)).toContain('HANDOFF-DECISION')
    expect(host.requests.some((request) => request.method === 'session.close')).toBe(false)
    expect(renewSession).not.toHaveBeenCalled()
    const [row] = handoffRows(conversation.id)
    expect(row).toMatchObject({ reason: 'forced', providerSession: 'fresh', fromSession: 'flow:f1', toSession: 'flow:f1' })
    expect(row.coversThrough).toBeTruthy()
    // Not renewed yet: no second renewal while Core holds the request; the automatic turn waits.
    expect(renewal.state(conversation.id)).toMatchObject({ renewing: true, last: { mode: 'fresh-provider', outcome: null } })
    expect(await renewal.force(conversation.id)).toEqual({ status: 'none', reason: 'renewal-applying' })
    expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)).toEqual(['renewing'])
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sends('flow:f1')).toHaveLength(1)

    // That turn ends: Core applies the request (terminal outcome), then the automatic turn is the fresh session's first.
    host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: 14 tests pass')
    await waitFor(() => sends('flow:f1').length === 2)
    await waitFor(() => doneCount() === 2)
    expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)).toEqual(['renewing', 'renewed'])
    expect(renewal.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1', generation: 2, renewing: false, pending: null, last: { outcome: 'applied', seed: { chars: expect.any(Number) } } })
    const continuation = textOf(sends('flow:f1')[1]!)
    expect(continuation).toContain('## Since the handoff this session started from')
    expect(continuation).toContain('SUBAGENT-RESULT: 14 tests pass')
    expect(continuation).toContain('continue with the next step: "API"')
    expect(continuation).not.toContain('## Handoff from the previous session')
    // What the provider received: Core's seed (the handoff) first, then the catch-up and the turn.
    const received = host.turnInputs.at(-1)!.text
    expect(received.indexOf('HANDOFF-DECISION')).toBeGreaterThanOrEqual(0)
    expect(received.indexOf('HANDOFF-DECISION')).toBeLessThan(received.indexOf('SUBAGENT-RESULT'))
    expect(getSessionContextUsage(db, conversation.id, 'flow:f1')).toBeNull()
    // Once only.
    await manager.sendMessage(conversation.id, 'third')
    await waitFor(() => doneCount() === 3)
    const third = textOf(sends('flow:f1')[2]!)
    expect(third).not.toContain('Since the handoff this session started from')
    expect(third).not.toContain('Handoff from the previous session')

    // A second renewal in place: its own row (keyed by the conversation point), generation 3.
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', toSession: 'flow:f1', applied: true })
    expect(handoffRows(conversation.id)).toHaveLength(2)
    expect(renewal.state(conversation.id)).toMatchObject({ generation: 3 })
  })

  it('Core 5.24, a result that lands while the handoff is written: applied at once, and the seed Core delivers carries it', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1'); host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: landed before the handoff row') }
    expect(await manager.sessionRenewal()!.force(conversation.id)).toMatchObject({ status: 'renewed', toSession: 'flow:f1', applied: true })
    expect(host.freshOutcomes).toEqual(['applied'])
    const seed = String(freshUpdates()[0]!.params.freshSeed)
    expect(seed).toContain('HANDOFF-DECISION')
    expect(seed).toContain('SUBAGENT-RESULT: landed before the handoff row')
    await waitFor(() => sends('flow:f1').length === 2)
    expect(textOf(sends('flow:f1')[1]!)).not.toContain('Handoff from the previous session')
    expect(host.turnInputs.at(-1)!.text).toContain('SUBAGENT-RESULT: landed before the handoff row')
  })

  it('Core 5.24, a deferred request that never applies: dropped fails the renewal; superseded renews and Desktop seeds its next turn itself', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    const renewal = manager.sessionRenewal()!
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1') }
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', applied: false })
    host.finishAgentTurn('flow:f1', 'sa1', 'one', { settle: 'superseded' })
    await waitFor(() => renewal.state(conversation.id)?.renewing === false)
    expect(renewal.state(conversation.id)).toMatchObject({ last: { outcome: 'superseded' } })
    expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)).toEqual(['renewing', 'renewed'])
    await manager.sendMessage(conversation.id, 'after superseded')
    await waitFor(() => doneCount() === 2)
    expect(textOf(sends('flow:f1').at(-1)!)).toContain('## Handoff from the previous session')

    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa2') }
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', applied: false })
    host.finishAgentTurn('flow:f1', 'sa2', 'two', { settle: 'dropped' })
    await waitFor(() => renewal.state(conversation.id)?.renewing === false)
    expect(renewal.state(conversation.id)).toMatchObject({ last: { outcome: 'dropped' } })
    expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').at(-1)).toMatchObject({ phase: 'failed', code: 'FRESH_SESSION_DROPPED' })
  })

  it('without the capability (Core 5.23) the renewal closes the session and opens a new one, as before; a failed update changes nothing', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    expect(await manager.sessionRenewal()!.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1:g' })
    expect(freshUpdates()).toHaveLength(0)
    expect(host.requests.find((request) => request.method === 'session.close')?.params).toMatchObject({ sessionId: 'flow:f1' })
    expect(handoffRows(conversation.id)[0]).not.toHaveProperty('providerSession')

    // Advertised, but Core fails the request: nothing is renewed and no marker is left behind.
    host.advertiseFreshProvider()
    host.failFresh = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await manager.sendMessage(conversation.id, 'next')
    await waitFor(() => doneCount() === 2)
    expect(await manager.sessionRenewal()!.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'failed', code: 'RENEWAL_FAILED' })
    expect(handoffRows(conversation.id)).toHaveLength(1)
    expect(flow).toMatchObject({ coreSessionId: 'flow:f1:g' })
  })
})
