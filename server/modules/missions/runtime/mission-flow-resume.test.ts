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
import { FRESH_PROVIDER_SEED_LEVEL, SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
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
  /** Turns Core runs on its own (a sub-agent result): a fresh provider session waits for them. */
  liveTurns = new Set<string>()
  /** Fresh provider sessions Core deferred, applied when the session is free. */
  pendingFresh = new Set<string>()
  freshOutcomes: string[] = []
  failFresh = false
  /** `freshSeed` of a deferred request, then of the applied one until a turn consumes it (any origin). */
  pendingSeeds = new Map<string, string>()
  activeSeeds = new Map<string, string>()
  /** What each turn's provider received: Core prepends an active seed to the first turn of the fresh session. */
  turnInputs: Array<{ sessionId: string; origin: string; text: string }> = []
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  /** Level 1: fresh provider sessions; level 2 (FRESH_PROVIDER_SEED_LEVEL): with `freshSeed`. */
  advertiseFreshProvider(level = 1): void {
    this.initialize = { ...this.initialize, capabilities: { ...this.initialize.capabilities, sessionFreshProvider: level } }
  }

  private providerInput(sessionId: string, origin: string, text: string): void {
    const seed = this.activeSeeds.get(sessionId)
    this.activeSeeds.delete(sessionId)
    this.turnInputs.push({ sessionId, origin, text: seed ? `${seed}\n\n${text}` : text })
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
            this.pendingFresh.add(sessionId)
            if (seed) this.pendingSeeds.set(sessionId, seed)
            this.freshOutcomes.push('deferred')
            return { outcome: 'deferred' } as T
          }
          if (seed) this.activeSeeds.set(sessionId, seed)
          this.freshOutcomes.push('applied')
          this.emit(sessionId, [{ type: 'session.updated', changes: { providerSession: 'fresh' }, outcome: 'applied' }])
          return { outcome: 'applied' } as T
        }
        return { outcome: 'applied' } as T
      case 'session.events':
        return { events: (this.journals.get(sessionId) ?? []).filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.send': {
        const input = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' | 'interrupt' }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text }])
        this.providerInput(sessionId, 'user', input.text)
        const turnId = `t${++this.turn}`
        setImmediate(() => this.emit(sessionId, [
          { type: 'input.state', inputId: input.inputId, state: 'started' },
          { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] },
          { type: 'turn.output', turnId, channel: 'text', delta: 'done' },
          { type: 'turn.completed', turnId, status: 'completed', text: `reply ${turnId}`, usage, ...(this.turnContext ? { context: this.turnContext } : {}) } as Body,
        ]))
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      default:
        return {} as T
    }
  }

  /** Core starts a turn on its own: a sub-agent's result arrived. */
  startAgentTurn(sessionId: string, turnId: string): void {
    this.liveTurns.add(sessionId)
    this.providerInput(sessionId, 'subagent', `[sub-agent ${turnId} finished]`)
    this.emit(sessionId, [
      { type: 'turn.started', turnId, origin: 'subagent', inputIds: [] },
      { type: 'turn.output', turnId, channel: 'text', delta: 'sub-agent result' },
    ])
  }

  /** That turn ends; a fresh provider session Core deferred applies now (nothing runs). */
  finishAgentTurn(sessionId: string, turnId: string, text: string): void {
    this.liveTurns.delete(sessionId)
    const fresh = this.pendingFresh.delete(sessionId)
    const seed = this.pendingSeeds.get(sessionId)
    this.pendingSeeds.delete(sessionId)
    if (fresh && seed) this.activeSeeds.set(sessionId, seed)
    this.emit(sessionId, [
      { type: 'turn.completed', turnId, status: 'completed', text, usage },
      ...(fresh ? [{ type: 'session.updated', changes: { providerSession: 'fresh' }, outcome: 'applied' } as Body] : []),
    ])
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

  it('Core 5.24 without freshSeed: renews in place at Core\'s own safe point; a sub-agent result that starts a turn during the renewal runs first and seeds the next turn (nothing lost)', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    host.turnContext = { usedTokens: 150_000, windowTokens: 200_000, model: 'haiku' }
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    expect(getSessionContextUsage(db, conversation.id, 'flow:f1')).toMatchObject({ percent: 75 })
    host.turnContext = null

    // The race: while the handoff is written, a sub-agent's result makes Core start a turn of its own.
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1') }
    const renewal = manager.sessionRenewal()!
    const outcome = await renewal.force(conversation.id)
    expect(outcome).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1' })
    // Core defers the fresh provider session; the Core session stays (no close, no new session).
    expect(freshUpdates().map((request) => request.params)).toEqual([{ sessionId: 'flow:f1', providerSession: 'fresh' }])
    expect(host.freshOutcomes).toEqual(['deferred'])
    expect(host.requests.some((request) => request.method === 'session.close')).toBe(false)
    expect(renewSession).not.toHaveBeenCalled()
    const [row] = handoffRows(conversation.id)
    expect(row).toMatchObject({ reason: 'forced', providerSession: 'fresh', fromSession: 'flow:f1', toSession: 'flow:f1' })
    expect(row.coversThrough).toBeTruthy()
    // The automatic turn waits while the agent's own turn runs.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sends('flow:f1')).toHaveLength(1)

    // That turn ends: Core applies the fresh provider session, then the automatic turn runs from the handoff.
    host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: 14 tests pass')
    await waitFor(() => sends('flow:f1').length === 2)
    await waitFor(() => doneCount() === 2)
    const seeded = textOf(sends('flow:f1')[1]!)
    expect(seeded).toContain('## Handoff from the previous session')
    expect(seeded).toContain('HANDOFF-DECISION')
    expect(seeded).toContain('SUBAGENT-RESULT: 14 tests pass')
    expect(seeded).toContain('continue with the next step: "API"')
    expect(seeded.indexOf('HANDOFF-DECISION')).toBeLessThan(seeded.indexOf('SUBAGENT-RESULT'))
    // The old provider session's context is gone; the fresh one is measured by its next turn.
    expect(getSessionContextUsage(db, conversation.id, 'flow:f1')).toBeNull()
    expect(renewal.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1', generation: 2, pending: null, last: { mode: 'fresh-provider', source: 'note' } })
    expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)).toEqual(['renewing', 'renewed'])

    // Later turns of the same session are not seeded again.
    await manager.sendMessage(conversation.id, 'third')
    await waitFor(() => doneCount() === 3)
    expect(textOf(sends('flow:f1')[2]!)).not.toContain('Handoff from the previous session')

    // A second renewal in place: its own row (keyed by the conversation point), generation 3.
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', toSession: 'flow:f1' })
    expect(host.freshOutcomes).toEqual(['deferred', 'applied'])
    expect(handoffRows(conversation.id)).toHaveLength(2)
    expect(renewal.state(conversation.id)).toMatchObject({ generation: 3 })
  })

  it('Core 5.24, a result that lands while the handoff is written: applied at once, and the result still seeds the next turn', async () => {
    host.advertiseFreshProvider()
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1'); host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: landed before the handoff row') }
    expect(await manager.sessionRenewal()!.force(conversation.id)).toMatchObject({ status: 'renewed', toSession: 'flow:f1' })
    expect(host.freshOutcomes).toEqual(['applied'])
    await waitFor(() => sends('flow:f1').length === 2)
    const seeded = textOf(sends('flow:f1')[1]!)
    expect(seeded).toContain('HANDOFF-DECISION')
    expect(seeded).toContain('SUBAGENT-RESULT: landed before the handoff row')
  })

  it('Core seeds the fresh session itself (freshSeed): its first turn is a sub-agent result\'s and still starts from the handoff; Desktop\'s turns carry no seed', async () => {
    host.advertiseFreshProvider(FRESH_PROVIDER_SEED_LEVEL)
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'EARLIER-MISSION-TALK' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    const renewal = manager.sessionRenewal()!
    expect(await renewal.force(conversation.id, { continueAfter: false })).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1', mode: 'fresh-provider' })
    const [update] = freshUpdates()
    expect(update!.params).toMatchObject({ sessionId: 'flow:f1', providerSession: 'fresh' })
    const seed = String(update!.params.freshSeed)
    expect(seed).toContain('## Handoff from the previous session')
    expect(seed).toContain('HANDOFF-DECISION')
    expect(seed).not.toContain('EARLIER-MISSION-TALK')
    expect(host.freshOutcomes).toEqual(['applied'])

    // The first turn in the fresh provider session is Core's own (a sub-agent's result): it starts from the handoff.
    host.startAgentTurn('flow:f1', 'sa1')
    expect(host.turnInputs.at(-1)).toMatchObject({ sessionId: 'flow:f1', origin: 'subagent' })
    expect(host.turnInputs.at(-1)!.text).toContain('HANDOFF-DECISION')
    expect(host.turnInputs.at(-1)!.text).toContain('[sub-agent sa1 finished]')
    host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: 14 tests pass')
    await new Promise((resolve) => setTimeout(resolve, 20))

    // Desktop's next turn is not seeded again, by Desktop or by Core.
    await manager.sendMessage(conversation.id, 'NEXT-TURN')
    await waitFor(() => doneCount() === 2)
    const next = textOf(sends('flow:f1').at(-1)!)
    expect(next).toContain('NEXT-TURN')
    expect(next).not.toContain('Handoff from the previous session')
    expect(next).not.toContain('Since the handoff this session started from')
    expect(host.turnInputs.at(-1)!.text).not.toContain('HANDOFF-DECISION')
    expect(renewal.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1', generation: 2, last: { mode: 'fresh-provider' } })
  })

  it('seeded and deferred: the turn the provider was running ends in the old session, and the next Desktop turn adds what it said (not the handoff again)', async () => {
    host.advertiseFreshProvider(FRESH_PROVIDER_SEED_LEVEL)
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build the schema')
    await waitFor(() => doneCount() === 1)
    duringSeed = () => { duringSeed = null; host.startAgentTurn('flow:f1', 'sa1') }
    expect(await manager.sessionRenewal()!.force(conversation.id)).toMatchObject({ status: 'renewed', toSession: 'flow:f1' })
    expect(host.freshOutcomes).toEqual(['deferred'])
    expect(String(freshUpdates()[0]!.params.freshSeed)).toContain('HANDOFF-DECISION')
    // The automatic turn waits for the provider's turn; then Core applies the request with its seed.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sends('flow:f1')).toHaveLength(1)
    host.finishAgentTurn('flow:f1', 'sa1', 'SUBAGENT-RESULT: 14 tests pass')
    await waitFor(() => sends('flow:f1').length === 2)
    await waitFor(() => doneCount() === 2)
    const continuation = textOf(sends('flow:f1')[1]!)
    expect(continuation).toContain('## Since the handoff this session started from')
    expect(continuation).toContain('SUBAGENT-RESULT: 14 tests pass')
    expect(continuation).toContain('continue with the next step: "API"')
    expect(continuation).not.toContain('## Handoff from the previous session')
    // What the provider received: Core's seed (the handoff) first, then the catch-up and the turn.
    const received = host.turnInputs.at(-1)!.text
    expect(received.indexOf('HANDOFF-DECISION')).toBeGreaterThanOrEqual(0)
    expect(received.indexOf('HANDOFF-DECISION')).toBeLessThan(received.indexOf('SUBAGENT-RESULT'))
    // Once only.
    await manager.sendMessage(conversation.id, 'third')
    await waitFor(() => doneCount() === 3)
    const third = textOf(sends('flow:f1')[2]!)
    expect(third).not.toContain('Since the handoff this session started from')
    expect(third).not.toContain('Handoff from the previous session')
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
