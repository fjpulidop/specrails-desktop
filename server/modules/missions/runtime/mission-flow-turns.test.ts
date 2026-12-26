// Intent turns through the real mission manager → MissionCoreSessions → Core
// session runner. Only Core's out-of-process host is simulated.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
// The env each Core session turn is handed (the runner itself stays real).
const runnerEnvs = vi.hoisted(() => [] as Array<NodeJS.ProcessEnv | undefined>)
vi.mock('./core-session-runner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./core-session-runner')>()
  return {
    ...actual,
    createCoreSessionRunner: (context: Parameters<typeof actual.createCoreSessionRunner>[0]) => {
      const run = actual.createCoreSessionRunner(context)
      return (hooks: Parameters<ReturnType<typeof actual.createCoreSessionRunner>>[0]) => {
        runnerEnvs.push((hooks as { env?: NodeJS.ProcessEnv }).env)
        return run(hooks)
      }
    },
  }
})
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
import { addProject, initDesktopDb, recordAgentInvocation, setDesktopSetting, setMissionAgentInstructions } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability } from '../../../mcp/agent-capability'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { addAgentMessage, createAgentConversation, findAgentSystemMessages, getAgentConversation, listAgentMessages, updateAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from './agent-chat-manager'
// The build turn's instructions (harness/runtime/build-turns.ts), the persona every build session opens with.
import { BUILD_INSTRUCTIONS as FLOW_SYSTEM_PROMPT } from '../../harness/domain/instructions'
/** The heading of the sub-agent addendum the old Intent persona carried: a build session never gets it. */
const FLOW_SUBAGENTS_ADDENDUM = '## Sub-agents in Intent'
import { ensureSessionCursor, getSessionContextUsage, listSessionCursors, listSubagents, setSessionContextUsage } from './agent-session-store'
import { setAgentChatManager } from './agent-chat-registry'
import { publishMissionPlan } from './mission-plan'
import { SessionRenewalCoordinator } from './session-renewal'
import { SESSION_RENEWAL_DEFAULTS } from '../../../shared/session-renewal-settings'
import { OPENING_NOTE, OPENING_NOTE_CODEX, STOPPED_NOTE } from './agent-operator-prompt'
import { FLOW_SESSION_BOUNDARY, type IntentTurn } from './flow-turn-context'
import { MissionCoreSessions } from './mission-core-sessions'

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }
type Body = Omit<SessionEvent, 'at'>

class FakeCoreHost implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, interrupt: 'native', usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } }],
  }
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  configs = new Map<string, Record<string, unknown>>()
  /** Sessions Core closed (pause, hand-off): open/send refuse them, like Core. */
  closed = new Set<string>()
  turn = 0
  /** Hold the first turn open so mid-turn input can be tested. */
  holdTurn = false
  /** What the provider says of the next message, which it does not begin. */
  refusal: string | null = null
  /** What `session.snapshot` reports (the renewal's last check before closing). */
  snapshotPhase: string | null = null
  /** The provider session of a Core session and its process, as `session.snapshot` tells them. `busy`: something still runs there. */
  processes = new Map<string, { providerSessionRef: string; alive: boolean; busy?: boolean }>()
  /** What each user turn spends. */
  turnUsage: Record<string, unknown> = usage
  /** Core's context measurement on each completed user turn (null: none). */
  turnContext: { usedTokens: number | null; windowTokens: number | null; model: string | null } | null = null
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    if (this.closed.has(sessionId) && (method === 'session.open' || method === 'session.send')) {
      throw new SessionRequestError(`Session ${sessionId} is closed`, { code: 'session_closed', retryable: false })
    }
    switch (method) {
      case 'session.close':
        this.closed.add(sessionId)
        return {} as T
      case 'session.open':
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length, systemPrompt: this.configs.get(sessionId)?.systemPrompt } } as T
        }
        this.journals.set(sessionId, [])
        this.configs.set(sessionId, params)
        return { sessionId, snapshot: { lastSeq: 0 } } as T
      case 'session.snapshot': {
        const own = this.processes.get(sessionId)
        return { ...(this.snapshotPhase ? { status: 'open', phase: this.snapshotPhase } : {}), ...(own ? { providerSessionRef: own.providerSessionRef, process: { generation: 1, alive: own.alive } } : {}) } as T
      }
      case 'session.list':
        return { sessions: [...this.configs].filter(([id]) => !this.closed.has(id)).map(([id, config]) => ({ sessionId: id, metadata: config.metadata })) } as T
      case 'session.update':
        this.configs.set(sessionId, { ...this.configs.get(sessionId), ...params })
        return { outcome: this.processes.get(sessionId)?.busy ? 'deferred' : 'applied' } as T
      case 'session.events':
        return { events: (this.journals.get(sessionId) ?? []).filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.send': {
        const input = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' | 'interrupt' }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text }])
        const current = `t${this.turn}`
        if (input.delivery === 'interrupt') {
          const next = `t${++this.turn}`
          setImmediate(() => this.emit(sessionId, [
            { type: 'turn.completed', turnId: current, status: 'interrupted', text: 'partial', usage },
            { type: 'turn.started', turnId: next, origin: 'user', inputIds: [input.inputId] },
            { type: 'turn.output', turnId: next, channel: 'text', delta: 'corrected' },
            { type: 'turn.completed', turnId: next, status: 'completed', text: 'corrected', usage },
          ]))
        } else if (input.delivery === 'queue' && this.refusal) {
          const failure = { kind: 'not_started' as const, said: this.refusal }
          this.refusal = null
          setImmediate(() => this.emit(sessionId, [{ type: 'input.state', inputId: input.inputId, state: 'interrupted', reason: 'crashed', failure }]))
        } else if (input.delivery === 'queue') {
          const turnId = `t${++this.turn}`
          setImmediate(() => this.emit(sessionId, [
            { type: 'input.state', inputId: input.inputId, state: 'started' },
            { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] },
            { type: 'turn.output', turnId, channel: 'text', delta: 'partial' },
            ...(this.holdTurn ? [] : [{ type: 'turn.completed', turnId, status: 'completed', text: 'partial', usage: this.turnUsage, ...(this.turnContext ? { context: this.turnContext } : {}) } as Body]),
          ]))
        }
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      default:
        return {} as T
    }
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
  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged() { return () => {} }
  private closes = new Set<(reason: string, code?: string) => void>()
  onClose(listener: (reason: string, code?: string) => void) { this.closes.add(listener); return () => { this.closes.delete(listener) } }
  async close() {}
  /** Core's `host.leaseLost`: the lease expired while the machine slept; the host exits. */
  loseLease() { for (const listener of [...this.closes]) listener('The session host lost its journal lease', 'lease_lost') }
  /** A new host process over the same durable journal. */
  restartedOver(): FakeCoreHost {
    const next = new FakeCoreHost()
    next.journals = this.journals
    next.configs = this.configs
    next.closed = this.closed
    next.turn = this.turn
    return next
  }
}

async function waitFor(condition: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('Intent turns in missions', () => {
  let db: DbInstance
  let host: FakeCoreHost
  let manager: AgentChatManager
  let broadcasts: Array<Record<string, unknown>>
  let flow: IntentTurn | null
  let allowSubagents: boolean
  let runtimeChoice: { provider: string; model: string } | null
  let coreSessions: MissionCoreSessions
  /** Whether this conversation's provider can run a build session now (MissionCoreSessions' own check). */
  const buildSupport = (conversationId: string) => {
    const conversation = getAgentConversation(db, conversationId)
    if (!conversation) throw new Error('Unknown conversation')
    return coreSessions.assertFlowSupport(conversation, conversation.provider)
  }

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
    allowSubagents = false
    runtimeChoice = null
    manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
    const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    coreSessions = new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      // The project's "Allow sub-agents" (default off) and "Run sub-agents with".
      subagentPolicy: () => allowSubagents ? 'enabled' : 'disabled',
      subagentRuntime: () => runtimeChoice,
    })
    manager.setCoreSessions(coreSessions)
    manager.setFlowTurnContext({ forConversation: () => flow })
  })

  afterEach(async () => {
    await manager.shutdown()
    vi.restoreAllMocks()
  })

  const doneCount = () => broadcasts.filter((message) => message.type === 'agent_done').length
  const flowTurn = (): IntentTurn => ({ flowId: 'f1', cwd: '/wt/f1/ticket-7', branch: 'feat/7-idea', coreSessionId: 'flow:f1', systemPrompt: FLOW_SYSTEM_PROMPT, policy: FLOW_SESSION_BOUNDARY })
  const opens = () => host.requests.filter((request) => request.method === 'session.open' && !request.params.resume)

  it('every visible message follows the app language: the line rides both surfaces (mission turn and Intent turn) and both personas', async () => {
    setDesktopSetting(db, 'ui_language', 'es')
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'hola')
    await waitFor(() => doneCount() === 1)
    const sent = () => host.requests.filter((request) => request.method === 'session.send').map((request) => String((request.params.input as { text: string }).text))
    // Mission surface: the turn note and the operator core.
    expect(sent()[0]).toContain(" | App language: Spanish (es); reply in the language of the person's message (this one only when unclear)")
    expect(String(opens()[0]!.params.systemPrompt)).toContain("- All you write, the Intent included: the user's language.")
    // Intent surface: the turn note and the persona.
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'construye el tablero')
    await waitFor(() => doneCount() === 2)
    expect(sent().at(-1)).toContain(" | App language: Spanish (es); reply in the language of the person's message (this one only when unclear)")
    // The build session opens with the port's persona, unchanged: the language rides the turn note.
    expect(String(opens().at(-1)!.params.systemPrompt)).toBe(FLOW_SYSTEM_PROMPT)
  })

  it('tells who defines what of the folder is not what a build starts from, once, and never who builds, which has its own copy', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'shop' }), asked: string[] = []
    let known: () => Promise<string> = async () => '### What a build starts from\n\n- shop: origin/main is 3 commits ahead of the folder.'
    manager.setBuildBase(projectId => { asked.push(projectId); return known() })
    const say = async (text: string): Promise<string> => {
      const done = doneCount()
      await manager.sendMessage(conversation.id, text)
      await waitFor(() => doneCount() === done + 1)
      return String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
    }
    const first = await say('hide what is out of stock')
    expect(first).toContain('origin/main is 3 commits ahead of the folder.')
    expect(first.indexOf('origin/main')).toBeLessThan(first.indexOf('hide what is out of stock'))
    // One that cannot be told never stops a message.
    known = async () => { throw new Error('no telling') }
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await say('and in the cart')).not.toContain('What a build starts from')
    flow = flowTurn()
    expect(await say('build it')).not.toContain('What a build starts from')
    expect(asked).toEqual(['shop', 'shop'])
  })

  it('asks for a first word right before what the person writes, and neither of who builds nor of what Specrails says on its own', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const last = () => String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
    await manager.sendMessage(conversation.id, 'hide what is out of stock')
    await waitFor(() => doneCount() === 1)
    expect(last().endsWith(`${OPENING_NOTE}\n\nhide what is out of stock`)).toBe(true)
    await manager.startAutomaticTurn(conversation.id, 'They chose another way.', { turnKey: 'intent:1', label: 'Specrails' })
    await waitFor(() => doneCount() === 2)
    expect(last()).not.toContain(OPENING_NOTE)
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'build it')
    await waitFor(() => doneCount() === 3)
    expect(last()).not.toContain(OPENING_NOTE)
  })

  it('asks it of Codex only for the turns that need a tool: it takes it to the letter, and announced every answer', async () => {
    host.initialize = { ...host.initialize, drivers: [{ ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' }] }
    const conversation = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.2-sol' })
    await manager.sendMessage(conversation.id, 'hello')
    await waitFor(() => doneCount() === 1)
    const sent = String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
    expect(sent.endsWith(`${OPENING_NOTE_CODEX}\n\nhello`)).toBe(true)
    expect(sent).not.toContain(OPENING_NOTE)
  })

  it('says after a stop, once, that what was asked in that turn is not pending, and nothing of it to who builds', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    /** What the agent gets with it. */
    const say = async (text: string): Promise<string> => {
      const done = doneCount()
      await manager.sendMessage(conversation.id, text)
      await waitFor(() => doneCount() > done)
      return String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
    }
    /** Begins a turn and stops it, as the person does. */
    const stop = async (sessionId: () => string, text: string) => {
      const stops = host.requests.filter((request) => request.method === 'session.interrupt').length
      host.holdTurn = true
      const seen = broadcasts.filter((message) => message.type === 'agent_stream').length
      const sending = manager.sendMessage(conversation.id, text)
      await waitFor(() => broadcasts.filter((message) => message.type === 'agent_stream').length > seen)
      manager.abort(conversation.id)
      await waitFor(() => host.requests.filter((request) => request.method === 'session.interrupt').length > stops)
      host.emit(sessionId(), [{ type: 'turn.completed', turnId: `t${host.turn}`, status: 'stopped', text: 'partial', usage }])
      await sending
      await waitFor(() => !manager.isBusy(conversation.id))
      host.holdTurn = false
    }
    await stop(() => [...host.journals.keys()].at(-1)!, 'write the guide')
    expect((await say('how much is 7 by 8?')).endsWith(`${STOPPED_NOTE}\n\n${OPENING_NOTE}\n\nhow much is 7 by 8?`)).toBe(true)
    expect(await say('and by 9?')).not.toContain(STOPPED_NOTE)
    // What a build was doing goes on being its work.
    flow = flowTurn()
    await stop(() => 'flow:f1', 'build it')
    expect(await say('with the blue one')).not.toContain(STOPPED_NOTE)
  })

  it('what Specrails says on its own, always in English, does not decide the language of the answer', async () => {
    setDesktopSetting(db, 'ui_language', 'es')
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.startAutomaticTurn(conversation.id, 'The person agreed to this Spec.', { turnKey: 'spec-live:1', label: 'Specrails' })
    await waitFor(() => doneCount() === 1)
    const sent = host.requests.filter((request) => request.method === 'session.send').map((request) => String((request.params.input as { text: string }).text))
    expect(sent.at(-1)).toContain(' | App language: Spanish (es); this message is from Specrails: write to the person in the language of their Spec or of their own messages')
    expect(sent.at(-1)).not.toContain("reply in the language of the person's message")
  })

  it('a build session in a Spec\'s checkout gets that checkout\'s port block; a defining session does not', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-build-ports-'))
    const checkout = path.join(home, '.specrails', 'projects', 'shop', 'worktrees', 'spec-7', 'shop')
    fs.mkdirSync(checkout, { recursive: true })
    vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
    vi.stubEnv('PORT', '')
    try {
      runnerEnvs.length = 0
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      // Defining: the app-owned mission cwd, no port.
      await manager.sendMessage(conversation.id, 'what should we build?')
      await waitFor(() => doneCount() === 1)
      expect(runnerEnvs[0]?.PORT || undefined).toBeUndefined()
      expect(runnerEnvs[0]?.SPECRAILS_RUN_PORT).toBeUndefined()
      // Building: the Spec's checkout leases its block.
      flow = { ...flowTurn(), cwd: checkout }
      await manager.sendMessage(conversation.id, 'build it')
      await waitFor(() => doneCount() === 2)
      const env = runnerEnvs.at(-1)!
      expect(env.PORT).toMatch(/^\d+$/)
      expect(env.SPECRAILS_RUN_PORT).toBe(env.PORT)
      expect(Number(env.SPECRAILS_RUN_PORT_RANGE_START)).toBeLessThanOrEqual(Number(env.PORT))
      expect(Number(env.SPECRAILS_RUN_PORT_RANGE_END)).toBeGreaterThanOrEqual(Number(env.PORT))
    } finally {
      vi.unstubAllEnvs()
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it('a null port leaves the mission turn exactly as before (own session, read-only boundary, agent-chat surface)', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'hello')
    await waitFor(() => doneCount() === 1)
    expect(opens()[0]!.params).toMatchObject({ sessionId: conversation.id, cwd: '/tmp/agent-cwd-test', metadata: { surface: 'mission' } })
    // The read-only mission boundary (PR #793): bypass + read-only tools, never the Intent boundary.
    expect(opens()[0]!.params.policy).toMatchObject({ permissions: 'bypass', tools: { mode: 'read-only' } })
    expect(String(opens()[0]!.params.systemPrompt)).not.toContain('Specrails Intent')
    expect(db.prepare('SELECT surface FROM agent_invocations WHERE conversation_id = ?').all(conversation.id)).toEqual([{ surface: 'agent-chat' }])
    expect(manager.isFlowActive(conversation.id)).toBe(false)
  })

  it('[spec:project-agent-instructions/intent-applies-the-effective-instructions] [spec:project-agent-instructions/contradictions-are-raised-to-the-person] an Intent session turn runs in its own Core session in the worktree with the rail write-role permissions and the Intent persona', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    updateAgentConversation(db, conversation.id, { session_id: 'mission-provider-session' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'earlier mission question' })
    flow = flowTurn()
    expect(manager.isFlowActive(conversation.id)).toBe(true)
    await manager.sendMessage(conversation.id, 'build the board')
    await waitFor(() => doneCount() === 1)
    const open = opens()[0]!.params
    expect(open).toMatchObject({
      sessionId: 'flow:f1', cwd: '/wt/f1/ticket-7', driver: 'claude',
      metadata: { conversationId: conversation.id, surface: 'flow', flowId: 'f1' },
      policy: { subagents: 'disabled', permissions: 'bypass', tools: { mode: 'default' }, mcp: { inheritUserScope: true, servers: [expect.objectContaining({ name: 'specrails' })] } },
    })
    // The build session's persona is the port's own (harness build-turns), byte for byte; with no instructions nothing is added.
    expect(String(open.systemPrompt)).toBe(FLOW_SYSTEM_PROMPT)
    expect(open.providerSessionRef).toBeUndefined()
    expect(String(open.systemPrompt)).not.toContain('Sub-agents in Intent')
    const firstPrompt = String((host.requests.find((request) => request.method === 'session.send')!.params.input as { text: string }).text)
    expect(firstPrompt).toContain('Intent: worktree="/wt/f1/ticket-7" branch=feat/7-idea')
    // The fixed pin sentence is for mission turns only; an Intent works in its worktree.
    expect(firstPrompt).not.toContain('changing the execution target requires changing the conversation pin')
    expect(firstPrompt).toContain('earlier mission question')
    // Intent usage has its own surface; the mission's provider session is untouched.
    expect(db.prepare('SELECT surface, total_cost_usd FROM agent_invocations WHERE conversation_id = ?').all(conversation.id)).toEqual([{ surface: 'flow', total_cost_usd: 0.02 }])
    expect(getAgentConversation(db, conversation.id)?.session_id).toBe('mission-provider-session')

    // The second Intent turn resumes the Intent session and no longer resends history.
    await manager.sendMessage(conversation.id, 'now add colours')
    await waitFor(() => doneCount() === 2)
    const sends = host.requests.filter((request) => request.method === 'session.send')
    expect(String((sends.at(-1)!.params.input as { text: string }).text)).not.toContain('earlier mission question')
    expect(host.requests.filter((request) => request.method === 'session.open' && request.params.resume).at(-1)!.params).toMatchObject({ resume: { sessionId: 'flow:f1' } })
  })

  describe('resident project instructions', () => {
    let home: string
    let instructionsFile: string
    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'resident-instructions-'))
      vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
      addProject(db, { id: 'p1', slug: 'project', name: 'Project', path: path.join(home, 'repository') })
      const data = path.join(home, '.specrails', 'projects', 'project')
      fs.mkdirSync(data, { recursive: true })
      instructionsFile = path.join(data, 'agent-instructions.md')
      setMissionAgentInstructions(db, 'INHERITED-RULE')
    })
    afterEach(() => {
      vi.unstubAllEnvs()
      fs.rmSync(home, { recursive: true, force: true })
    })

    const turn = async (id: string, text: string) => {
      const expected = doneCount() + 1
      await manager.sendMessage(id, text)
      await waitFor(() => doneCount() === expected)
    }
    const updates = () => host.requests.filter(({ method }) => method === 'session.update').map(({ params }) => params)
    const useDriver = (id: string) => { host.initialize.drivers = [{ ...host.initialize.drivers[0]!, id }] }

    it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] [spec:project-agent-instructions/codex-isolation-per-project] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] applies set, edit and clear to a resident Codex mission', async () => {
      useDriver('codex')
      const mission = createAgentConversation(db, { provider: 'codex', pinnedProjectId: 'p1' })
      await turn(mission.id, 'first question')
      expect(opens()[0]!.params).toMatchObject({ cwd: '/tmp/agent-cwd-test', systemPrompt: expect.stringContaining('INHERITED-RULE') })

      fs.writeFileSync(instructionsFile, 'PROJECT-FIRST')
      await turn(mission.id, 'add override')
      const projectSession = opens()[1]!.params
      expect(projectSession).toMatchObject({ sessionId: `${mission.id}:g1`, cwd: '/tmp/agent-cwd-test/projects/p1', systemPrompt: expect.stringMatching(/You are the Specrails operator[\s\S]*PROJECT-FIRST/) })
      expect(projectSession.systemPrompt).not.toContain('INHERITED-RULE')
      expect(projectSession).not.toHaveProperty('providerSessionRef')

      fs.writeFileSync(instructionsFile, 'PROJECT-EDITED')
      await turn(mission.id, 'edit override')
      expect(opens()).toHaveLength(2)
      const edited = updates().at(-1)!
      expect(edited).toMatchObject({ sessionId: projectSession.sessionId, systemPrompt: expect.stringContaining('PROJECT-EDITED') })
      expect(edited.systemPrompt).not.toContain('PROJECT-FIRST')

      fs.unlinkSync(instructionsFile)
      await turn(mission.id, 'clear override')
      expect(opens()).toHaveLength(3)
      expect(opens()[2]!.params).toMatchObject({ sessionId: `${mission.id}:g2`, cwd: '/tmp/agent-cwd-test', systemPrompt: expect.stringContaining('INHERITED-RULE') })
      expect(opens()[2]!.params.systemPrompt).not.toContain('PROJECT-EDITED')
      const sends = host.requests.filter(({ method }) => method === 'session.send').map(({ params }) => params)
      expect(sends.map(({ sessionId }) => sessionId)).toEqual([mission.id, projectSession.sessionId, projectSession.sessionId, `${mission.id}:g2`])
      expect(sends[1]!.input).toMatchObject({ text: expect.stringContaining('first question') })
      expect(sends.every(({ input }) => !/PROJECT-FIRST|PROJECT-EDITED|INHERITED-RULE/.test((input as { text: string }).text))).toBe(true)

      setMissionAgentInstructions(db, '')
      await turn(mission.id, 'clear inherited text')
      expect(opens()).toHaveLength(3)
      expect(updates().at(-1)).toMatchObject({ sessionId: `${mission.id}:g2`, systemPrompt: '' })
    })

    it.each(['claude', 'codex', 'gemini', 'kimi'])('[spec:project-agent-instructions/intent-applies-the-effective-instructions] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] sends Intent preferences through the Core system prompt for %s', async (provider) => {
      useDriver(provider)
      const mission = createAgentConversation(db, { provider, pinnedProjectId: 'p1' })
      flow = flowTurn()
      await turn(mission.id, 'build the project')
      const initial = opens()[0]!.params
      expect(initial).toMatchObject({ driver: provider, cwd: flow.cwd, systemPrompt: expect.stringMatching(/^You are building a Spec with Specrails[\s\S]*INHERITED-RULE/) })

      fs.writeFileSync(instructionsFile, 'PROJECT-RULE')
      await turn(mission.id, 'continue the work')
      expect(opens()).toHaveLength(1)
      const updated = updates().at(-1)!
      expect(updated).toMatchObject({ sessionId: 'flow:f1', systemPrompt: expect.stringMatching(/^You are building a Spec with Specrails[\s\S]*PROJECT-RULE/) })
      expect(updated.systemPrompt).not.toContain('INHERITED-RULE')

      fs.unlinkSync(instructionsFile)
      setMissionAgentInstructions(db, '')
      await turn(mission.id, 'finish the work')
      const cleared = String(updates().at(-1)?.systemPrompt)
      expect(cleared).toBe(FLOW_SYSTEM_PROMPT)
      expect(cleared).not.toMatch(/PROJECT-RULE|INHERITED-RULE|This project's instructions|The person's instructions/)
      for (const { params } of host.requests.filter(({ method }) => method === 'session.send')) {
        expect((params.input as { text: string }).text).not.toMatch(/You are building a Spec with Specrails|PROJECT-RULE|INHERITED-RULE/)
      }
    })
  })

  it.each([
    ['claude', 'haiku'],
    ['codex', 'gpt-5'],
  ])('a %s Intent turn runs without interactive approvals (Core: claude skip-permissions, codex danger-full-access); its mission turn stays read-only', async (provider, model) => {
    host.initialize = { ...host.initialize, drivers: [{ ...host.initialize.drivers[0]!, id: provider, displayName: provider }] }
    const conversation = createAgentConversation(db, { provider, model })
    await manager.sendMessage(conversation.id, 'explain the project')
    await waitFor(() => doneCount() === 1)
    const mission = opens()[0]!.params
    expect(mission).toMatchObject({ sessionId: conversation.id, driver: provider })
    expect(mission.policy).not.toMatchObject({ permissions: 'bypass', tools: { mode: 'default' } })
    expect((mission.policy as { tools?: { mode: string } }).tools?.mode === 'read-only' || (mission.policy as { permissions: string }).permissions === 'read-only').toBe(true)
    flow = flowTurn()
    await manager.sendMessage(conversation.id, 'start the app')
    await waitFor(() => doneCount() === 2)
    const open = opens().find((request) => request.params.sessionId === 'flow:f1')!.params
    expect(open).toMatchObject({ driver: provider, cwd: '/wt/f1/ticket-7', policy: { permissions: 'bypass', tools: { mode: 'default' } } })
  })

  it('mid-turn input in Intent reaches the running turn at its next tool boundary: nothing is cut', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    host.holdTurn = true
    void manager.sendMessage(conversation.id, 'start building')
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_stream'))
    await manager.sendMessage(conversation.id, 'also use blue', { deliveryMode: 'steer' })
    await waitFor(() => host.requests.some((request) => request.method === 'session.send' && (request.params.input as { delivery: string }).delivery === 'steer'))
    expect(host.requests.find((request) => (request.params.input as { delivery?: string } | undefined)?.delivery === 'steer')?.params).toMatchObject({ sessionId: 'flow:f1', input: { text: expect.stringContaining('also use blue') } })
    expect(host.requests.some((request) => request.method === 'session.interrupt' || (request.params.input as { delivery?: string } | undefined)?.delivery === 'interrupt')).toBe(false)
    expect(doneCount()).toBe(0)
    host.emit('flow:f1', [{ type: 'turn.completed', turnId: `t${host.turn}`, status: 'completed', text: 'partial and blue', usage }])
    await waitFor(() => doneCount() === 1)
    // What the agent was saying goes on: the message does not cut it in two.
    expect(broadcasts.find((message) => message.type === 'agent_steered')).toMatchObject({ deliveryStatus: 'delivered', deliveryReceipt: 'received' })
    expect(broadcasts.find((message) => message.type === 'agent_done')).toMatchObject({ fullText: 'partial and blue' })
    expect(listAgentMessages(db, conversation.id).map(({ role, content }) => [role, content])).toEqual([['user', 'start building'], ['assistant', 'partial and blue'], ['user', 'also use blue']])
  })

  it('tells a running turn what changed meanwhile at its next step, as nobody\'s message; one at rest is not woken for it', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    const notes = () => host.requests.filter((request) => request.method === 'session.send' && (request.params.input as { delivery: string }).delivery === 'steer')
    expect(await manager.tellNow(conversation.id, 'C3 is new.')).toBe(false)
    host.holdTurn = true
    void manager.sendMessage(conversation.id, 'start building')
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_stream'))
    expect(await manager.tellNow(conversation.id, 'C3 is new.')).toBe(true)
    expect(notes().map((request) => request.params)).toEqual([{ sessionId: 'flow:f1', input: { inputId: expect.any(String), text: 'C3 is new.', delivery: 'steer' } }])
    host.emit('flow:f1', [{ type: 'turn.completed', turnId: `t${host.turn}`, status: 'completed', text: 'partial and C3', usage }])
    await waitFor(() => doneCount() === 1)
    expect(await manager.tellNow(conversation.id, 'C3 is new.')).toBe(false)
    expect(notes()).toHaveLength(1)
    expect(listAgentMessages(db, conversation.id).filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['start building'])
  })

  it('mid-turn input in Intent interrupts the running turn only when the person chose Interrupt (no session.interrupt first)', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    host.holdTurn = true
    void manager.sendMessage(conversation.id, 'start building')
    await waitFor(() => host.requests.some((request) => request.method === 'session.send'))
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_stream'))
    await manager.sendMessage(conversation.id, 'actually use blue', { deliveryMode: 'steer', interrupt: true })
    await waitFor(() => doneCount() === 1)
    const interrupt = host.requests.find((request) => request.method === 'session.send' && (request.params.input as { delivery: string }).delivery === 'interrupt')
    expect(interrupt?.params).toMatchObject({ sessionId: 'flow:f1', input: { delivery: 'interrupt', text: expect.stringContaining('actually use blue') } })
    expect(host.requests.some((request) => request.method === 'session.interrupt')).toBe(false)
    expect(broadcasts.find((message) => message.type === 'agent_done')).toMatchObject({ fullText: 'corrected' })
    // One invocation for each Core turn, with its own usage.
    expect(db.prepare('SELECT surface, status, total_cost_usd, tokens_in FROM agent_invocations WHERE conversation_id = ? ORDER BY rowid').all(conversation.id)).toEqual([
      { surface: 'flow', status: 'aborted', total_cost_usd: 0.02, tokens_in: 100 }, { surface: 'flow', status: 'success', total_cost_usd: 0.02, tokens_in: 100 },
    ])
  })

  it('never falls back to a legacy transport when the host lacks flowSessions', async () => {
    host.initialize = { ...host.initialize, capabilities: { sessions: 1 } }
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    flow = flowTurn()
    await expect(buildSupport(conversation.id)).rejects.toMatchObject({ code: 'flow_sessions_unavailable' })
    await manager.sendMessage(conversation.id, 'build')
    await waitFor(() => broadcasts.some((message) => message.type === 'agent_error'))
    expect(broadcasts.find((message) => message.type === 'agent_error')?.error).toMatch(/flowSessions/)
    expect(opens()).toEqual([])
    expect(vi.mocked(mockSpawn)).not.toHaveBeenCalled()
  })

  describe('after the session host loses its journal lease', () => {
    const clock = { now: () => Date.now(), after: (ms: number, callback: () => void) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } }
    function withLauncher(launch: () => Promise<SessionHostClient>) {
      const registry = new SessionHostRegistry({ launcher: { launch }, clock, recoveryProbeMs: 0 })
      coreSessions = new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
        subagentPolicy: () => 'disabled',
      })
      manager.setCoreSessions(coreSessions)
      return registry
    }

    it('the next Intent turn succeeds on a new host without restarting Desktop', async () => {
      const hosts = [host]
      const registry = withLauncher(async () => hosts.at(-1)!)
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build the board')
      await waitFor(() => doneCount() === 1)

      // The computer slept past the lease: Core reports it lost and exits. No other host owns the journal.
      hosts.push(host.restartedOver())
      host.loseLease()
      expect(registry.status('global')).toBe('restarting')

      await expect(buildSupport(conversation.id)).resolves.toBeDefined()
      await manager.sendMessage(conversation.id, 'now add colours')
      await waitFor(() => doneCount() === 2)
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
      const next = hosts[1]!
      expect(next.requests.find((request) => request.method === 'session.open' && request.params.resume)?.params).toMatchObject({ resume: { sessionId: 'flow:f1' } })
      expect(next.requests.some((request) => request.method === 'session.send')).toBe(true)
      expect(registry.status('global')).toBe('ready')
    })

    it('says what to do while another Desktop owns the journal, and takes over once it is gone', async () => {
      let owner: 'other' | 'gone' = 'other'
      const registry = withLauncher(async () => {
        if (owner === 'other') throw new SessionRequestError('Another session host (other) owns this scope', { code: 'journal_locked', retryable: false })
        return host
      })
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await expect(buildSupport(conversation.id)).rejects.toMatchObject({ code: 'flow_sessions_unavailable', message: expect.stringMatching(/^Another Specrails Desktop is using the agent sessions of global .*Close the other Specrails Desktop and send the message again/) })
      expect(registry.degradedCode('global')).toBe('journal_locked')
      // Still owned: the probe keeps journal_locked and the same plain message.
      await expect(buildSupport(conversation.id)).rejects.toThrow(/Close the other Specrails Desktop/)
      owner = 'gone'
      await expect(buildSupport(conversation.id)).resolves.toBeDefined()
      await manager.sendMessage(conversation.id, 'build the board')
      await waitFor(() => doneCount() === 1)
      expect(registry.status('global')).toBe('ready')
    })
  })

  it('checks Intent support per provider and closes the Intent session', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await expect(buildSupport(conversation.id)).resolves.toBeDefined()
    const codex = createAgentConversation(db, { provider: 'codex' })
    await expect(buildSupport(codex.id)).rejects.toThrow(/no session driver for codex/)
    await coreSessions.closeFlowSession(conversation, 'flow:f1', 'flow_closed')
    expect(host.requests.find((request) => request.method === 'session.close')?.params).toEqual({ sessionId: 'flow:f1', reason: 'flow_closed' })
  })

  it('Back to Intent: the review rides the next USER turn once (system prompt unchanged), then the Intent clears it', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const briefingDelivered = vi.fn(async () => { flow = flowTurn() })
    flow = { ...flowTurn(), briefing: '[Back from Intent → Spec — automatic context, not typed by the user]\nIssues to address:\n1. Tag the tests' }
    manager.setFlowTurnContext({ forConversation: () => flow, briefingDelivered })
    await manager.sendMessage(conversation.id, 'ok, lets fix it')
    await waitFor(() => doneCount() === 1)
    const send = host.requests.find((request) => request.method === 'session.send')!
    const text = String((send.params.input as { text: string }).text)
    expect(text).toContain('1. Tag the tests')
    expect(text.indexOf('Back from Intent → Spec')).toBeLessThan(text.indexOf('ok, lets fix it'))
    expect(String(opens()[0]!.params.systemPrompt)).not.toContain('Back from Intent')
    await waitFor(() => briefingDelivered.mock.calls.length === 1)
    expect(briefingDelivered).toHaveBeenCalledWith(conversation.id, 'f1', undefined)
    await manager.sendMessage(conversation.id, 'next')
    await waitFor(() => doneCount() === 2)
    const last = host.requests.filter((request) => request.method === 'session.send').at(-1)!
    expect(String((last.params.input as { text: string }).text)).not.toContain('Back from Intent')
  })

  describe('Intent session renewal (closed session, provider switch)', () => {
    /** The Intent side of renewal: commits a new generation and returns its turn. */
    function renewingContext(seed: IntentTurn) {
      let generation = 0
      flow = seed
      const renewSession = vi.fn(async (_conversationId: string, flowId: string) => {
        flow = { ...flow!, flowId, coreSessionId: `flow:${flowId}:g${++generation}` }
        return flow
      })
      manager.setFlowTurnContext({ forConversation: () => flow, renewSession, briefingDelivered: async () => { if (flow) flow = { ...flow, briefing: undefined } } })
      return renewSession
    }

    it('hand-off → Back to Intent → send: a session Core closed is reopened as a new one and the turn retried once, never a user-facing error', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'make the bricks explode' })
      const renewSession = renewingContext({ ...flowTurn(), briefing: '[Back from Intent → Spec]\n1. Tag the tests' })
      // Core closed `flow:f1` at hand-off; this process never saw it (restart).
      host.journals.set('flow:f1', [])
      host.closed.add('flow:f1')
      await manager.sendMessage(conversation.id, 'arregla lo que pidió el reviewer')
      await waitFor(() => doneCount() === 1)
      expect(renewSession).toHaveBeenCalledTimes(1)
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
      const send = host.requests.filter((request) => request.method === 'session.send').at(-1)!
      expect(send.params.sessionId).toBe('flow:f1:g1')
      const text = String((send.params.input as { text: string }).text)
      // The new session is seeded: the conversation so far and the pending review.
      expect(text).toContain('make the bricks explode')
      expect(text).toContain('1. Tag the tests')
      expect(opens().map((request) => request.params.sessionId)).toContain('flow:f1:g1')
      // Accounting under the new session; exactly one invocation for the turn.
      expect(db.prepare('SELECT surface FROM agent_invocations WHERE conversation_id = ?').all(conversation.id)).toEqual(expect.arrayContaining([{ surface: 'flow' }]))
      expect(listSessionCursors(db, conversation.id).map((cursor) => cursor.coreSessionId)).toContain('flow:f1:g1')
    })

    it('a session that the provider no longer has is opened as a new one and the turn retried once', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const renewSession = renewingContext(flowTurn())
      await manager.sendMessage(conversation.id, 'build the trail')
      await waitFor(() => doneCount() === 1)
      host.refusal = 'No conversation found with session ID: 5b2f0a1c'
      await manager.sendMessage(conversation.id, 'now the shockwave')
      await waitFor(() => doneCount() === 2)
      expect(renewSession).toHaveBeenCalledTimes(1)
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
      const last = host.requests.filter((request) => request.method === 'session.send').at(-1)!
      expect(last.params.sessionId).toBe('flow:f1:g1')
      expect(String((last.params.input as { text: string }).text)).toContain('build the trail')
    })

    it('a session closed by this process (pause) is never sent to: renewal happens before the turn', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const renewSession = renewingContext(flowTurn())
      await coreSessions.closeFlowSession(conversation, 'flow:f1', 'flow_paused')
      await manager.sendMessage(conversation.id, 'continue')
      await waitFor(() => doneCount() === 1)
      expect(renewSession).toHaveBeenCalledTimes(1)
      expect(host.requests.filter((request) => request.method === 'session.send').every((request) => request.params.sessionId !== 'flow:f1')).toBe(true)
    })

    it('a provider switch mid-Intent opens a new session for the new driver, seeded with the conversation; usage lands under it', async () => {
      host.initialize = { ...host.initialize, drivers: [...host.initialize.drivers, { ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' }] }
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const renewSession = renewingContext(flowTurn())
      await manager.sendMessage(conversation.id, 'build the trail')
      await waitFor(() => doneCount() === 1)
      expect(renewSession).not.toHaveBeenCalled()
      updateAgentConversation(db, conversation.id, { provider: 'codex', model: 'gpt-5' })
      await manager.sendMessage(conversation.id, 'now the shockwave')
      await waitFor(() => doneCount() === 2)
      expect(renewSession).toHaveBeenCalledTimes(1)
      const open = opens().find((request) => request.params.sessionId === 'flow:f1:g1')!.params
      expect(open).toMatchObject({ driver: 'codex', cwd: '/wt/f1/ticket-7' })
      const text = String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
      expect(text).toContain('build the trail')
      expect(host.requests.find((request) => request.method === 'session.close')?.params).toMatchObject({ sessionId: 'flow:f1' })
      expect(listSessionCursors(db, conversation.id).map((cursor) => cursor.coreSessionId)).toEqual(expect.arrayContaining(['flow:f1', 'flow:f1:g1']))
    })

    it('without a renewal port a closed session still fails visibly (no loop)', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      host.journals.set('flow:f1', [])
      host.closed.add('flow:f1')
      await manager.sendMessage(conversation.id, 'continue')
      await waitFor(() => broadcasts.some((message) => message.type === 'agent_error'))
      expect(host.requests.filter((request) => request.method === 'session.open' && request.params.sessionId === 'flow:f1').length + host.requests.filter((request) => request.method === 'session.open' && (request.params.resume as { sessionId?: string } | undefined)?.sessionId === 'flow:f1').length).toBeLessThanOrEqual(2)
    })
  })

  describe('a build that goes on in the session in which its Spec was defined', () => {
    const REF = 'provider-session-1'
    const sent = () => host.requests.filter((request) => request.method === 'session.send').map((request) => ({ session: request.params.sessionId, text: String((request.params.input as { text: string }).text) }))
    const turn = async (id: string, text: string) => { const next = doneCount() + 1; await manager.sendMessage(id, text); await waitFor(() => doneCount() === next) }
    const goingOn = (): IntentTurn => ({ ...flowTurn(), briefing: 'THE-WHOLE-SPEC', goesOn: 'GO-ON-WITH-IT' })
    /** A mission that has defined its Spec, with that much in its context. */
    const defined = async (usedTokens: number | null, windowTokens: number | null = 1_000_000) => {
      host.turnContext = usedTokens === null ? null : { usedTokens, windowTokens, model: 'haiku' }
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      await turn(conversation.id, 'define the export')
      updateAgentConversation(db, conversation.id, { session_id: REF })
      host.processes.set(conversation.id, { providerSessionRef: REF, alive: true })
      host.requests.length = 0
      return conversation
    }

    it('takes up the provider session, once the process of the mission has let go of it, and is told only what is new', async () => {
      const conversation = await defined(48_000)
      flow = goingOn()
      await turn(conversation.id, 'build it')
      expect(opens()[0]!.params).toMatchObject({ sessionId: 'flow:f1', cwd: '/wt/f1/ticket-7', providerSessionRef: REF, policy: { permissions: 'bypass', tools: { mode: 'default' } } })
      // Two processes in one provider session lose a branch of it: the mission's ends first.
      const order = host.requests.map((request) => [request.method, request.params.sessionId])
      expect(order.findIndex(([method, session]) => method === 'session.update' && session === conversation.id)).toBeLessThan(order.findIndex(([method, session]) => method === 'session.open' && session === 'flow:f1'))
      const [first] = sent()
      expect(first!.text).toContain('GO-ON-WITH-IT')
      for (const known of ['THE-WHOLE-SPEC', 'define the export']) expect(first!.text).not.toContain(known)
    })

    it.each([
      ['it holds more than a build has room for', 130_000, 1_000_000],
      ['it holds more than a third of what the model takes', 70_000, 200_000],
      ['nobody knows how much it holds', null, null],
    ] as const)('starts one of its own, told everything, when %s', async (_why, used, window) => {
      const conversation = await defined(used, window)
      flow = goingOn()
      await turn(conversation.id, 'build it')
      expect(opens()[0]!.params.sessionId).toBe('flow:f1')
      expect(opens()[0]!.params.providerSessionRef).toBeUndefined()
      for (const line of ['THE-WHOLE-SPEC', 'define the export']) expect(sent()[0]!.text).toContain(line)
      expect(sent()[0]!.text).not.toContain('GO-ON-WITH-IT')
    })

    it('starts one of its own while something of the mission still runs in it', async () => {
      const conversation = await defined(48_000)
      host.processes.set(conversation.id, { providerSessionRef: REF, alive: true, busy: true })
      flow = goingOn()
      await turn(conversation.id, 'build it')
      expect(opens()[0]!.params.providerSessionRef).toBeUndefined()
      expect(sent()[0]!.text).toContain('THE-WHOLE-SPEC')
    })

    it('goes back to the mission with all that was built, once the process of the build has let go of it', async () => {
      const conversation = await defined(48_000)
      flow = goingOn()
      await turn(conversation.id, 'build it')
      host.processes.set('flow:f1', { providerSessionRef: REF, alive: true })
      host.requests.length = 0
      // The next turn of the same build asks nobody anything.
      flow = { ...flowTurn() }
      await turn(conversation.id, 'and the header')
      expect(host.requests.some((request) => request.method === 'session.snapshot')).toBe(false)
      host.requests.length = 0
      flow = null
      await turn(conversation.id, 'thanks')
      // It is opened there now: the one the mission had would count all that the build cost as its own.
      const back = `${conversation.id}:g1`
      const order = host.requests.map((request) => [request.method, String((request.params.resume as { sessionId?: string } | undefined)?.sessionId ?? request.params.sessionId)])
      const ended = order.findIndex(([method, session]) => method === 'session.update' && session === 'flow:f1')
      expect(ended).toBeGreaterThan(-1)
      expect(ended).toBeLessThan(order.findIndex(([method, session]) => method === 'session.open' && session === back))
      expect(host.closed).toContain(conversation.id)
      expect(opens()[0]!.params).toMatchObject({ sessionId: back, providerSessionRef: REF })
      expect(sent()).toHaveLength(1)
      expect(sent()[0]).toMatchObject({ session: back })
      for (const known of ['define the export', 'build it']) expect(sent()[0]!.text).not.toContain(known)
      // And it stays there while nobody else speaks in it.
      await turn(conversation.id, 'and now?')
      expect(sent().map(({ session }) => session)).toEqual([back, back])
      // A process that is not there any more needs no ending.
      flow = goingOn()
      await turn(conversation.id, 'once more')
      host.processes.set('flow:f1', { providerSessionRef: REF, alive: false })
      host.requests.length = 0
      flow = null
      await turn(conversation.id, 'thanks again')
      expect(host.requests.some((request) => request.method === 'session.update' && request.params.sessionId === 'flow:f1')).toBe(false)
    })

    it('prices the first turn of each from what the other left in it, not as if it were empty', async () => {
      host.initialize = { ...host.initialize, drivers: [{ ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' }] }
      // Codex says no cost: a million tokens cost $2, or $4 in a request that holds more than 272K.
      host.turnUsage = { ...usage, inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, costUsd: null, model: null }
      const conversation = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.2-sol' })
      const holding = async (usedTokens: number, text: string) => { host.turnContext = { usedTokens, windowTokens: 1_000_000, model: null }; await turn(conversation.id, text) }
      await holding(100_000, 'define the export')
      updateAgentConversation(db, conversation.id, { session_id: REF })
      host.processes.set(conversation.id, { providerSessionRef: REF, alive: true })
      flow = goingOn()
      await holding(300_000, 'build it')
      host.processes.set('flow:f1', { providerSessionRef: REF, alive: true })
      flow = null
      await holding(310_000, 'thanks')
      expect(opens().slice(1).map(({ params }) => params.providerSessionRef)).toEqual([REF, REF])
      const paid = db.prepare('SELECT total_cost_usd AS usd FROM agent_invocations WHERE conversation_id = ? AND total_cost_usd IS NOT NULL ORDER BY rowid').all(conversation.id) as Array<{ usd: number }>
      // It goes from 100K to 300K, of which 28K are past 272K: 14% of it costs double. And then it is past it from the start.
      expect(paid.map(({ usd }) => Number(usd.toFixed(6)))).toEqual([2, 2.28, 4])
    })

    describe('the next Spec of the same mission', () => {
      const next = (): IntentTurn => ({ ...goingOn(), flowId: 'f2', coreSessionId: 'flow:f2' })
      /** The first one was built there, and holds that much by now. */
      const built = async (usedTokens: number, providerSessionRef = REF) => {
        const conversation = await defined(48_000)
        flow = goingOn()
        host.turnContext = { usedTokens, windowTokens: 1_000_000, model: 'haiku' }
        await turn(conversation.id, 'build it')
        host.processes.set('flow:f1', { providerSessionRef, alive: true })
        host.requests.length = 0
        flow = next()
        await turn(conversation.id, 'build the next one')
        return conversation
      }

      it('goes on there too, and the first one is told everything in a new session when it has to go on', async () => {
        const conversation = await built(90_000)
        expect(opens()[0]!.params).toMatchObject({ sessionId: 'flow:f2', providerSessionRef: REF })
        expect(host.requests.findIndex(({ method, params }) => method === 'session.update' && params.sessionId === 'flow:f1')).toBeLessThan(host.requests.indexOf(opens()[0]!))
        flow = flowTurn()
        const renewSession = vi.fn(async () => { flow = { ...flowTurn(), coreSessionId: 'flow:f1:g1', briefing: 'THE-WHOLE-SPEC' }; return flow })
        manager.setFlowTurnContext({ forConversation: () => flow, renewSession })
        await turn(conversation.id, 'the checks fail')
        expect(renewSession).toHaveBeenCalledTimes(1)
        expect(sent().at(-1)).toMatchObject({ session: 'flow:f1:g1', text: expect.stringContaining('THE-WHOLE-SPEC') })
      })

      it.each([
        ['that one holds too much by now', 300_000, REF],
        ['it was defined in another one, which the first was built in', 90_000, 'provider-session-2'],
      ])('is built in one of its own when %s', async (_why, usedTokens, ref) => {
        await built(usedTokens, ref)
        expect(opens()[0]!.params.sessionId).toBe('flow:f2')
        expect(opens()[0]!.params.providerSessionRef).toBeUndefined()
        expect(sent()[0]!.text).toContain('THE-WHOLE-SPEC')
      })
    })

    it('leaves the mission a session of its own while something of the build still runs', async () => {
      const conversation = await defined(48_000)
      flow = goingOn()
      await turn(conversation.id, 'build it')
      host.processes.set('flow:f1', { providerSessionRef: REF, alive: true, busy: true })
      host.requests.length = 0
      flow = null
      await turn(conversation.id, 'how is it going?')
      expect(sent()[0]!.session).toBe(`${conversation.id}:g1`)
      expect(sent()[0]!.text).toContain('build it')
      expect(opens()[0]!.params.providerSessionRef).toBeUndefined()
    })

    it.each([
      ['refuses it', 'delivery_failed'],
      ['ends without a word', 'crashed'],
    ])('is told everything in a new session, without the person seeing an error, when the provider no longer has that one and %s', async (_how, reason) => {
      const conversation = await defined(48_000)
      flow = goingOn()
      const renewSession = vi.fn(async () => { flow = { ...flowTurn(), coreSessionId: 'flow:f1:g1', briefing: 'THE-WHOLE-SPEC' }; return flow })
      manager.setFlowTurnContext({ forConversation: () => flow, renewSession })
      const request = host.request.bind(host)
      host.request = (async (method: string, params: Record<string, unknown> = {}) => {
        if (method === 'session.send' && params.sessionId === 'flow:f1') {
          // As Core tells it: the input was taken and never became a turn. What the provider said is not in it.
          const { inputId, text } = params.input as { inputId: string; text: string }
          host.emit('flow:f1', [{ type: 'input.accepted', inputId, delivery: 'queue', text }, { type: 'input.state', inputId, state: 'interrupted', reason }] as Body[])
          throw new SessionRequestError('Could not deliver input', { code: 'internal', retryable: false })
        }
        return request(method, params)
      }) as typeof host.request
      await turn(conversation.id, 'build it')
      expect(renewSession).toHaveBeenCalledTimes(1)
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
      expect(sent().at(-1)).toMatchObject({ session: 'flow:f1:g1', text: expect.stringContaining('THE-WHOLE-SPEC') })
      expect(sent().at(-1)!.text).toContain('define the export')
    })
  })

  describe('turn telemetry and the project\'s MCP servers reach Intent turns', () => {
    it('the per-project MCP server choice shapes the Intent session and the telemetry line rides its user turn', async () => {
      addProject(db, { id: 'p1', slug: 'shop', name: 'Shop', path: '/repos/shop' })
      const connectors = vi.fn(async () => ({ inheritUserScope: false, servers: [{ name: 'db-tools' }], denied: ['web-search'] }))
      const registry = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      manager.setCoreSessions(new MissionCoreSessions({
        db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
        subagentPolicy: () => 'disabled', connectors,
      }))
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'p1' })
      recordAgentInvocation(db, { id: 'earlier', conversation_id: conversation.id, provider: 'claude', status: 'success', started_at: '2026-12-12T09:00:00.000Z', total_cost_usd: 41.2 })
      // The Intent session's own context (its cursor), not the mission's.
      ensureSessionCursor(db, conversation.id, 'flow:f1', 'global')
      setSessionContextUsage(db, conversation.id, 'flow:f1', { provider: 'claude', model: 'haiku', usedTokens: 126_000, windowTokens: 200_000, percent: 63, source: 'response', measuredAt: '2026-12-12T09:59:00.000Z' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build the board')
      await waitFor(() => doneCount() === 1)
      expect(connectors).toHaveBeenCalledWith('claude', expect.objectContaining({ projectId: 'p1' }))
      const open = opens()[0]!.params
      expect(open.policy).toMatchObject({ mcp: { inheritUserScope: false, servers: expect.arrayContaining([expect.objectContaining({ name: 'db-tools' })]) } })
      const text = String((host.requests.find((request) => request.method === 'session.send')!.params.input as { text: string }).text)
      // Rounded, and last before the person's message: the header keeps the same bytes every turn (prompt caching).
      expect(text).toContain('\n\nTelemetry: mission $41 | context 60% of 200k over half: delegate\n\nbuild the board')
      expect(text.slice(0, text.indexOf(']\n\n'))).not.toContain('Telemetry')
      expect(text).not.toContain('changing the execution target requires changing the conversation pin')
      // A plain mission turn of the same project carries no telemetry; the pin rule is the operator core's (its system prompt), never repeated per turn.
      flow = null
      await manager.sendMessage(conversation.id, 'and now?')
      await waitFor(() => doneCount() === 2)
      const mission = String((host.requests.filter((request) => request.method === 'session.send').at(-1)!.params.input as { text: string }).text)
      expect(mission).not.toContain('Telemetry:')
      expect(mission).not.toContain('changing the execution target requires changing the conversation pin')
      expect(String(opens().at(-1)!.params.systemPrompt)).toContain('cannot change a mission pin')
      expect(connectors).toHaveBeenLastCalledWith('claude', expect.objectContaining({ projectId: 'p1' }))
    })
  })

  describe('automatic session renewal at a plan-step boundary', () => {
    afterEach(() => setAgentChatManager(null))

    it('records the Intent session\'s context, waits for the live turn, then continues in a new session of the SAME worktree seeded with the handoff only', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'EARLIER-MISSION-TALK' })
      flow = flowTurn()
      const renewSession = vi.fn(async (_conversationId: string, flowId: string) => {
        flow = { ...flow!, flowId, coreSessionId: `flow:${flowId}:g1` }
        return flow
      })
      const handoff = vi.fn(async () => ({
        note: '# Intent handoff\n## Decisions\n- HANDOFF-DECISION: SQLite\n## Open questions\n- page size?\n',
        branch: 'feat/7-idea', baseSha: 'abc1234def', files: [{ path: 'src/board.ts', status: 'modified', additions: 12, deletions: 1 }], totals: { files: 1, additions: 12, deletions: 1 },
      }))
      manager.setFlowTurnContext({ forConversation: () => flow, renewSession, handoff })
      setAgentChatManager(manager)
      manager.setSessionRenewal(new SessionRenewalCoordinator({ db, host: manager, settings: () => ({ ...SESSION_RENEWAL_DEFAULTS }), handoff: (id, flowId) => handoff(id, flowId), broadcast: (message) => broadcasts.push(message) }))

      // 1. Measure: the Intent user turn records its own session's context (75%), never the mission's.
      host.turnContext = { usedTokens: 150_000, windowTokens: 200_000, model: 'haiku' }
      await manager.sendMessage(conversation.id, 'EARLY-TURN build the schema')
      await waitFor(() => doneCount() === 1)
      expect(getSessionContextUsage(db, conversation.id, 'flow:f1')).toMatchObject({ usedTokens: 150_000, percent: 75 })
      expect(getAgentConversation(db, conversation.id)?.contextUsage ?? null).toBeNull()

      // 2. Boundary inside a live turn: pending, and it waits for that turn.
      host.holdTurn = true
      void manager.sendMessage(conversation.id, 'now the API')
      await waitFor(() => host.requests.filter((request) => request.method === 'session.send').length === 2)
      await waitFor(() => manager.isBusy(conversation.id))
      expect(publishMissionPlan(conversation.id, { title: 'Board', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'in_progress' }] }, 'agent')).toBe(true)
      const renewal = manager.sessionRenewal()!
      expect(renewal.state(conversation.id)).toMatchObject({ surface: 'intent', coreSessionId: 'flow:f1', generation: 1, pending: { reason: 'threshold', waitsOn: ['turn'] }, context: { percent: 75 } })
      expect(renewal.pendingNote(conversation.id)).toContain('Specrails continues this build in a fresh session')
      expect(renewSession).not.toHaveBeenCalled()

      // 3. The turn settles: renew at the safe point, then the automatic turn continues in the new session.
      host.holdTurn = false
      host.turnContext = null
      host.emit('flow:f1', [{ type: 'turn.completed', turnId: `t${host.turn}`, status: 'completed', text: 'API started', usage }])
      await waitFor(() => host.requests.some((request) => request.method === 'session.send' && request.params.sessionId === 'flow:f1:g1'))
      await waitFor(() => doneCount() === 3)
      expect(renewSession).toHaveBeenCalledTimes(1)
      expect(flow).toMatchObject({ flowId: 'f1', cwd: '/wt/f1/ticket-7', branch: 'feat/7-idea', coreSessionId: 'flow:f1:g1' })
      expect(host.requests.find((request) => request.method === 'session.close')?.params).toMatchObject({ sessionId: 'flow:f1' })
      expect(opens().find((request) => request.params.sessionId === 'flow:f1:g1')!.params).toMatchObject({ cwd: '/wt/f1/ticket-7', metadata: { flowId: 'f1' } })
      const rows = findAgentSystemMessages(db, conversation.id, (content) => content.includes('"kind":"session-handoff"'))
      expect(rows).toHaveLength(1)
      const row = JSON.parse(rows[0]!.content) as Record<string, unknown>
      expect(row).toMatchObject({ kind: 'session-handoff', source: 'note', surface: 'intent', reason: 'step-boundary', fromSession: 'flow:f1', contextPercent: 75, dedupeKey: 'session-handoff:flow:f1' })
      expect(String(row.handoff)).toContain('## Next step\nAPI')
      expect(String(row.handoff)).toContain('M src/board.ts (+12 -1)')
      const seeded = String((host.requests.filter((request) => request.method === 'session.send' && request.params.sessionId === 'flow:f1:g1')[0]!.params.input as { text: string }).text)
      expect(seeded).toContain('Handoff from the previous session')
      expect(seeded).toContain('HANDOFF-DECISION: SQLite')
      expect(seeded).toContain('continue with the next step: "API"')
      // The handoff only: nothing from before it.
      expect(seeded).not.toContain('EARLIER-MISSION-TALK')
      expect(seeded).not.toContain('EARLY-TURN')
      expect(broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)).toEqual(['pending', 'renewing', 'renewed'])
      expect(renewal.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1:g1', generation: 2, pending: null })

      // Idempotent: the same boundary again in the fresh session (unmeasured) asks for nothing.
      publishMissionPlan(conversation.id, { title: 'Board', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'completed' }] }, 'agent')
      await new Promise((resolve) => setImmediate(resolve))
      expect(renewSession).toHaveBeenCalledTimes(1)
    })

    it('race: Core still busy right before the close refuses the renewal (SESSION_LIVE) and changes nothing', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      const renewSession = vi.fn(async () => flow)
      manager.setFlowTurnContext({ forConversation: () => flow, renewSession })
      await manager.sendMessage(conversation.id, 'first')
      await waitFor(() => doneCount() === 1)
      host.snapshotPhase = 'background'
      await expect(manager.renewSessionWithSummary(conversation.id, {
        target: 'intent', reason: 'forced',
        seed: async () => ({ kind: 'session-handoff', handoff: 'h', source: 'note', surface: 'intent', reason: 'forced', fromSession: 'flow:f1', toSession: null, contextPercent: null }),
      })).rejects.toMatchObject({ code: 'SESSION_LIVE' })
      expect(renewSession).not.toHaveBeenCalled()
      expect(findAgentSystemMessages(db, conversation.id, (content) => content.includes('session-handoff'))).toHaveLength(0)
      expect(manager.isBusy(conversation.id)).toBe(false)
      // A mission target is refused while in Intent (the Intent owns its session).
      await expect(manager.renewSessionWithSummary(conversation.id, { target: 'mission', reason: 'forced', seed: async () => ({ kind: 'session-summary', summary: 's', provider: 'claude', model: 'haiku', includedMessages: 1, totalMessages: 1 }) })).rejects.toMatchObject({ code: 'MISSION_IN_INTENT' })
    })
  })

  describe('Back to Intent: the review card and the automatic Intent turn', () => {
    const card = { kind: 'flow-return-briefing', flowId: 'f1', deliveryId: 'd1', reason: 'review', score: 58, issues: ['Tag the tests'], issuesOmitted: 0, failingChecks: [], summary: null, derivation: null }

    it('posts the card once per delivery, durably (a restarted manager does not duplicate it)', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      expect(manager.postSystemRow(conversation.id, card, 'flow-return-briefing:d1')).toEqual(expect.any(String))
      expect(manager.postSystemRow(conversation.id, card, 'flow-return-briefing:d1')).toBeNull()
      const restarted = new AgentChatManager(() => {}, db, 4200, null)
      expect(restarted.postSystemRow(conversation.id, card, 'flow-return-briefing:d1')).toBeNull()
      await restarted.shutdown()
      const rows = db.prepare("SELECT content FROM agent_messages WHERE conversation_id = ? AND role = 'system'").all(conversation.id) as Array<{ content: string }>
      expect(rows).toHaveLength(1)
      expect(JSON.parse(rows[0]!.content)).toMatchObject({ kind: 'flow-return-briefing', deliveryId: 'd1', issues: ['Tag the tests'] })
      expect(broadcasts.filter((message) => message.type === 'agent_system_row')).toHaveLength(1)
    })

    it('upserts the Intent delivered card in place: same row id, updated content, re-broadcast once per real change', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const pending = { kind: 'flow-delivered', flowId: 'f1', specRewrite: 'pending', settled: false, at: 't1' }
      const id = manager.upsertSystemRow(conversation.id, pending, 'flow-delivered:f1')
      expect(id).toEqual(expect.any(String))
      const rows = () => broadcasts.filter((message) => message.type === 'agent_system_row' && (message as { dedupeKey?: string }).dedupeKey === 'flow-delivered:f1')
      expect(rows()).toHaveLength(1)
      // Only the stamp changed: nothing is written or broadcast.
      expect(manager.upsertSystemRow(conversation.id, { ...pending, at: 't2' }, 'flow-delivered:f1')).toBe(id)
      expect(rows()).toHaveLength(1)
      // The settlement advanced: the SAME row carries the new content.
      expect(manager.upsertSystemRow(conversation.id, { ...pending, specRewrite: 'done', settled: true, at: 't3' }, 'flow-delivered:f1')).toBe(id)
      const updates = rows()
      expect(updates).toHaveLength(2)
      expect(updates[1]).toMatchObject({ messageId: id, specRewrite: 'done', settled: true })
      const stored = findAgentSystemMessages(db, conversation.id)
      expect(stored).toHaveLength(1)
      expect(JSON.parse(stored[0].content)).toMatchObject({ specRewrite: 'done', settled: true, dedupeKey: 'flow-delivered:f1' })
      // A restarted manager keeps updating that same row.
      const restarted = new AgentChatManager(() => {}, db, 4200, null)
      expect(restarted.upsertSystemRow(conversation.id, { ...pending, specRewrite: 'done', settled: true, jiraKey: 'SR-1', at: 't4' }, 'flow-delivered:f1')).toBe(id)
      expect(JSON.parse(findAgentSystemMessages(db, conversation.id)[0].content)).toMatchObject({ jiraKey: 'SR-1' })
    })

    it('starts ONE automatic Intent turn carrying the briefing through the normal Intent path; repeats and restarts never duplicate it', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      const briefingDelivered = vi.fn(async () => { flow = flowTurn() })
      flow = { ...flowTurn(), briefing: '[Back from Intent → Spec — automatic context, not typed by the user]\nIssues to address:\n1. Tag the tests' }
      manager.setFlowTurnContext({ forConversation: () => flow, briefingDelivered })
      await expect(manager.startAutomaticTurn(conversation.id, 'Back to Intent: say what you will fix, then fix it.', { turnKey: 'flow-return:d1', label: 'Back to Intent' })).resolves.toBe('started')
      await waitFor(() => doneCount() === 1)
      const send = host.requests.find((request) => request.method === 'session.send')!
      expect(send.params.sessionId).toBe('flow:f1')
      const text = String((send.params.input as { text: string }).text)
      expect(text).toContain('1. Tag the tests')
      expect(text).toContain('Back to Intent: say what you will fix')
      await waitFor(() => briefingDelivered.mock.calls.length === 1)
      // Accounted as an Intent session turn; rendered as an automatic briefing, not the person's speech.
      expect(db.prepare("SELECT surface FROM agent_invocations WHERE conversation_id = ? AND surface = 'flow'").all(conversation.id)).toHaveLength(1)
      const user = db.prepare("SELECT context_refs FROM agent_messages WHERE conversation_id = ? AND role = 'user'").get(conversation.id) as { context_refs: string }
      expect(JSON.parse(user.context_refs)[0]).toMatchObject({ kind: 'system-briefing', id: 'flow-return:d1', metadata: { automatic: true } })
      await expect(manager.startAutomaticTurn(conversation.id, 'again', { turnKey: 'flow-return:d1', label: 'Back to Intent' })).resolves.toBe('skipped')
      const restarted = new AgentChatManager(() => {}, db, 4200, null)
      await expect(restarted.startAutomaticTurn(conversation.id, 'again', { turnKey: 'flow-return:d1', label: 'Back to Intent' })).resolves.toBe('skipped')
      await restarted.shutdown()
      expect(host.requests.filter((request) => request.method === 'session.send')).toHaveLength(1)
    })

    it('the automatic turn can be interrupted like any turn', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      host.holdTurn = true
      await manager.startAutomaticTurn(conversation.id, 'Back to Intent: fix it.', { turnKey: 'flow-return:d2', label: 'Back to Intent' })
      await waitFor(() => broadcasts.some((message) => message.type === 'agent_stream'))
      expect(manager.abort(conversation.id)).toBe(true)
      await waitFor(() => host.requests.some((request) => request.method === 'session.interrupt'))
      // Core settles the interrupted turn.
      host.emit('flow:f1', [{ type: 'turn.completed', turnId: `t${host.turn}`, status: 'interrupted', text: 'partial', usage }])
      await waitFor(() => !manager.isBusy(conversation.id))
      expect(broadcasts.some((message) => message.type === 'agent_error')).toBe(false)
    })
  })

  it('a mission turn that builds nothing carries no Intent segment (no offer, no worktree)', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'I want to try a calmer dashboard')
    await waitFor(() => doneCount() === 1)
    const send = host.requests.find((request) => request.method === 'session.send')!
    expect(String((send.params.input as { text: string }).text)).not.toContain('| Intent:')
  })

  it('an Intent session lookup failure degrades to a normal mission turn', async () => {
    manager.setFlowTurnContext({ forConversation: () => { throw new Error('project db closed') } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    await manager.sendMessage(conversation.id, 'hello')
    await waitFor(() => doneCount() === 1)
    expect(opens()[0]!.params).toMatchObject({ sessionId: conversation.id })
  })

  describe('sub-agents in Intent', () => {
    const subagentEvents = (prefix: string): Body[] => [
      { type: 'subagent.started', subagentId: `${prefix}-a1`, parentId: null, kind: 'background', description: `${prefix} effect`, delegated: { driver: 'codex', model: 'gpt-5' } },
      { type: 'subagent.usage', subagentId: `${prefix}-a1`, usage: { ...usage, costUsd: 0.5 }, billing: 'separate' },
      { type: 'subagent.phase', subagentId: `${prefix}-a1`, phase: 'idle' },
      { type: 'turn.started', turnId: `${prefix}-bg`, origin: 'subagent', inputIds: [], trigger: { subagentIds: [`${prefix}-a1`] } } as Body,
      { type: 'turn.completed', turnId: `${prefix}-bg`, status: 'completed', text: `${prefix} integrated`, usage: { ...usage, costUsd: 0.1 } },
    ]

    it('policy off keeps Intent sub-agents disabled with no addendum', async () => {
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build')
      await waitFor(() => doneCount() === 1)
      const open = opens()[0]!.params
      expect(open.policy).toMatchObject({ subagents: 'disabled' })
      expect((open.policy as Record<string, unknown>).subagentRuntime).toBeUndefined()
      expect(open.systemPrompt).toBe(FLOW_SYSTEM_PROMPT)
    })

    it('policy on (native) enables them in the worktree session and adds nothing to the instructions: the agent uses them as it sees fit', async () => {
      allowSubagents = true
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build')
      await waitFor(() => doneCount() === 1)
      const open = opens()[0]!.params
      expect(open).toMatchObject({ sessionId: 'flow:f1', cwd: '/wt/f1/ticket-7', policy: { subagents: 'enabled', permissions: 'bypass', subagentRuntime: { mode: 'native' } } })
      // The instructions alone, byte-identical: nothing tells the agent to orchestrate or to hand work over.
      expect(open.systemPrompt).toBe(FLOW_SYSTEM_PROMPT)
      expect(String(open.systemPrompt)).not.toContain(FLOW_SUBAGENTS_ADDENDUM)
      expect(String(open.systemPrompt)).not.toContain('subagent_start')
    })

    it.each([['launches them', { provider: 'codex', model: 'gpt-5' }, true], ['does not launch them', null, false]])('says before each turn is given whether Specrails %s, the same in all the turns of a mission and of its build', async (_name, choice, delegates) => {
      allowSubagents = true
      runtimeChoice = choice
      host.initialize = {
        ...host.initialize,
        capabilities: { ...host.initialize.capabilities, delegation: 1 },
        drivers: [...host.initialize.drivers, { ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' }],
      }
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), said: Array<[string, boolean]> = [], request = host.request.bind(host)
      host.request = async <T>(method: string, params: Record<string, unknown> = {}) => {
        if (method === 'session.send') said.push([String(params.sessionId), manager.delegatesSubagents(conversation.id)])
        return request<T>(method, params)
      }
      for (const [turn, text] of ['hello', 'and more', 'build', 'go on'].entries()) {
        if (turn === 2) flow = flowTurn()
        await manager.sendMessage(conversation.id, text)
        await waitFor(() => doneCount() === turn + 1)
      }
      expect(said).toEqual([[conversation.id, delegates], [conversation.id, delegates], ['flow:f1', delegates], ['flow:f1', delegates]])
    })

    it('policy on (delegated) delegates in the Intent session; Core gives children its cwd', async () => {
      allowSubagents = true
      runtimeChoice = { provider: 'codex', model: 'gpt-5' }
      host.initialize = {
        ...host.initialize,
        capabilities: { ...host.initialize.capabilities, delegation: 1 },
        drivers: [...host.initialize.drivers, { ...host.initialize.drivers[0]!, id: 'codex', displayName: 'Codex' }],
      }
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build')
      await waitFor(() => doneCount() === 1)
      const open = opens()[0]!.params
      expect(open.policy).toMatchObject({ subagents: 'enabled', subagentRuntime: { mode: 'delegated', driver: 'codex', model: 'gpt-5' } })
      // Only how to ask Specrails for one, since it is Specrails that launches them here.
      expect(String(open.systemPrompt)).not.toContain(FLOW_SUBAGENTS_ADDENDUM)
      expect(String(open.systemPrompt)).toContain('sub-agents run on codex (gpt-5)')
      // The delegate request names the Intent session only: Core opens the child
      // with the parent session's cwd (the worktree) and permissions.
      await manager.delegateSubagent(conversation.id, { description: 'Trail', prompt: 'Add a particle trail' })
      expect(host.requests.find((request) => request.method === 'session.delegate')!.params).toEqual({ sessionId: 'flow:f1', description: 'Trail', prompt: 'Add a particle trail' })
    })

    it('projects the Intent session apart from the mission session: sub-agents and usage land in Intent cost only, exactly once', async () => {
      allowSubagents = true
      const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
      // A normal mission turn first: the mission's own session is tracked too.
      await manager.sendMessage(conversation.id, 'plan it')
      await waitFor(() => doneCount() === 1)
      flow = flowTurn()
      await manager.sendMessage(conversation.id, 'build it')
      await waitFor(() => doneCount() === 2)

      host.emit('flow:f1', subagentEvents('flow'))
      host.emit(conversation.id, subagentEvents('mission'))
      await waitFor(() => listSubagents(db, conversation.id).length === 2 && broadcasts.filter((m) => m.type === 'agent_turn_done').length === 2)

      expect(listSubagents(db, conversation.id, 'flow:f1').map((row) => row.subagentId)).toEqual(['flow-a1'])
      expect(listSubagents(db, conversation.id, conversation.id).map((row) => row.subagentId)).toEqual(['mission-a1'])
      expect(listSessionCursors(db, conversation.id).map((cursor) => cursor.coreSessionId)).toEqual([conversation.id, 'flow:f1'])
      const rows = db.prepare("SELECT id, surface, origin, total_cost_usd FROM agent_invocations WHERE conversation_id = ? AND origin != 'user' ORDER BY id").all(conversation.id)
      expect(rows).toEqual([
        { id: `core-subagent:${conversation.id}:flow:f1:flow-a1:${host.journals.get('flow:f1')!.find((e) => e.event.type === 'subagent.usage')!.seq}`, surface: 'flow', origin: 'subagent', total_cost_usd: 0.5 },
        { id: `core-subagent:${conversation.id}:mission-a1:${host.journals.get(conversation.id)!.find((e) => e.event.type === 'subagent.usage')!.seq}`, surface: 'agent-chat', origin: 'subagent', total_cost_usd: 0.5 },
        { id: `core-turn:${conversation.id}:flow:f1:flow-bg`, surface: 'flow', origin: 'subagent', total_cost_usd: 0.1 },
        { id: `core-turn:${conversation.id}:mission-bg`, surface: 'agent-chat', origin: 'subagent', total_cost_usd: 0.1 },
      ])
      // Intent cost (the cost route and flowCostUsd read this) = Intent user turn + its sub-agent + its continuation.
      // Intent broadcasts carry the session so the client can tell them apart.
      expect(broadcasts.find((m) => m.type === 'agent_subagent' && (m.subagent as { subagentId: string }).subagentId === 'flow-a1')).toMatchObject({ conversationId: conversation.id, coreSessionId: 'flow:f1' })
      expect(broadcasts.find((m) => m.type === 'agent_subagent' && (m.subagent as { subagentId: string }).subagentId === 'mission-a1')).not.toHaveProperty('coreSessionId')

      // Rebuild replays both journals without recording anything twice.
      const before = db.prepare('SELECT COUNT(*) AS n FROM agent_invocations').get()
      await manager.rebuildSessionProjection(conversation.id)
      expect(db.prepare('SELECT COUNT(*) AS n FROM agent_invocations').get()).toEqual(before)
      expect(listSubagents(db, conversation.id).map((row) => [row.coreSessionId, row.subagentId])).toEqual(expect.arrayContaining([[conversation.id, 'mission-a1'], ['flow:f1', 'flow-a1']]))
      expect(listSubagents(db, conversation.id)).toHaveLength(2)
    })
  })

  describe('a Spec that is built in one mission at a time', () => {
    let hosts: Record<string, FakeCoreHost>
    let builds: Record<string, IntentTurn | null>
    /** Ends a held turn when it is stopped, or its session closed, as Core does. */
    const answersStops = (core: FakeCoreHost): FakeCoreHost => {
      const request = core.request.bind(core)
      core.request = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        const sessionId = String(params.sessionId ?? ''), journal = core.journals.get(sessionId) ?? []
        const started = journal.filter(({ event }) => event.type === 'turn.started').at(-1)?.event as { turnId: string } | undefined
        const open = started && !journal.some(({ event }) => event.type === 'turn.completed' && event.turnId === started.turnId)
        const answer = await request<T>(method, params)
        if (open && (method === 'session.interrupt' || method === 'session.close')) core.emit(sessionId, [{ type: 'turn.completed', turnId: started.turnId, status: 'stopped', text: 'partial', usage } as Body])
        return answer
      }
      return core
    }
    /** The app over the two projects, each with its own Core; again: after a restart. */
    const open = (): void => {
      manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
      const registry = new SessionHostRegistry({ launcher: { launch: async (scope) => hosts[scope]! }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
      coreSessions = new MissionCoreSessions({ db, registry, port: 4200, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter, availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }),
        projectKey: (id) => ({ p1: 'shop', p2: 'notes' })[id] ?? null, revokeCapability: revokeAgentCapability, subagentPolicy: () => 'disabled' })
      manager.setCoreSessions(coreSessions)
      manager.setFlowTurnContext({ forConversation: (id) => builds[id] ?? null })
    }
    const mission = (projectId = 'p1') => createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: projectId })
    const building = (coreSessionId: string, spec = 1): IntentTurn => ({ ...flowTurn(), flowId: `spec-${spec}`, coreSessionId })
    const said = (conversationId: string) => (db.prepare("SELECT content FROM agent_messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY rowid").all(conversationId) as Array<{ content: string }>).map(({ content }) => content)
    const methods = (core: FakeCoreHost, sessionId: string) => core.requests.filter((request) => request.params.sessionId === sessionId && !['session.send', 'session.events'].includes(request.method)).map((request) => request.method)
    beforeEach(async () => {
      await manager.shutdown()
      addProject(db, { id: 'p1', slug: 'shop', name: 'Shop', path: '/repos/shop' })
      addProject(db, { id: 'p2', slug: 'notes', name: 'Notes', path: '/repos/notes' })
      hosts = { shop: answersStops(new FakeCoreHost()), notes: answersStops(new FakeCoreHost()) }
      builds = {}
      open()
    })

    it('follows two builds that an earlier version called the same, by the number of their Specs in two projects', async () => {
      const shop = mission('p1'), notes = mission('p2')
      addAgentMessage(db, { conversationId: notes.id, role: 'user', content: 'Notes have colours' })
      builds = { [shop.id]: building('flow:spec-1'), [notes.id]: building('flow:spec-1') }
      await manager.sendMessage(shop.id, 'build the basket')
      await manager.sendMessage(notes.id, 'build the notes')
      await waitFor(() => doneCount() === 2)
      // The second one is told what was said before, as the first one was.
      expect(String((hosts.notes!.requests.find((request) => request.method === 'session.send')!.params.input as { text: string }).text)).toContain('Notes have colours')
      // A turn its agent starts by itself: seen, and stopped, in its own mission.
      hosts.notes!.emit('flow:spec-1', [{ type: 'turn.started', turnId: 'own', origin: 'subagent', inputIds: [] } as Body, { type: 'turn.output', turnId: 'own', channel: 'text', delta: 'The colours' } as Body])
      await waitFor(() => manager.isBusy(notes.id))
      expect(manager.isBusy(shop.id)).toBe(false)
      manager.abort(notes.id)
      await waitFor(() => !manager.isBusy(notes.id))
      expect(methods(hosts.notes!, 'flow:spec-1')).toContain('session.interrupt')
      expect(methods(hosts.shop!, 'flow:spec-1')).not.toContain('session.interrupt')
      expect([said(shop.id).length, said(notes.id).length]).toEqual([1, 2])
      expect(db.prepare('SELECT COUNT(*) AS n FROM agent_invocations WHERE conversation_id = ?').get(notes.id)).toEqual({ n: 2 })
      // One of them goes on in another computer: the other keeps its session.
      manager.missionLost(shop.id)
      await waitFor(() => hosts.shop!.closed.has('flow:spec-1'))
      expect(hosts.notes!.closed.size).toBe(0)
      await manager.sendMessage(notes.id, 'and the icons')
      await waitFor(() => doneCount() === 3)
      expect(hosts.notes!.requests.filter((request) => request.method === 'session.send').map((request) => request.params.sessionId)).toEqual(['flow:spec-1', 'flow:spec-1'])
    })

    it.each([['another mission builds it', undefined, 'other_mission'], ['the person took its start back', 'person', 'stopped']] as const)('ends the turn of the mission that built it, keeps what it had said, and closes its session: %s', async (_why, by, code) => {
      const first = mission()
      builds = { [first.id]: building('flow:spec-1:a') }
      hosts.shop!.holdTurn = true
      void manager.sendMessage(first.id, 'build the basket')
      await waitFor(() => hosts.shop!.journals.get('flow:spec-1:a')?.some(({ event }) => event.type === 'turn.output') ?? false)
      builds = {}
      await manager.leaveBuild(first.id, { projectId: 'p1', flowId: 'spec-1', coreSessionId: 'flow:spec-1:a' }, by)
      // Told to stop before it is closed: Core says how the turn ended.
      expect(methods(hosts.shop!, 'flow:spec-1:a').slice(-2)).toEqual(['session.interrupt', 'session.close'])
      expect(manager.isStreaming(first.id)).toBe(false)
      await waitFor(() => !manager.isBusy(first.id))
      expect(said(first.id)).toEqual(['partial'])
      expect(JSON.parse(listAgentMessages(db, first.id).at(-1)!.content)).toMatchObject({ kind: 'turn-end', status: 'stopped', code })
      expect(broadcasts.filter((message) => message.type === 'agent_error')).toEqual([])
      // The mission goes on in its own session.
      hosts.shop!.holdTurn = false
      await manager.sendMessage(first.id, 'how did it go?')
      expect(hosts.shop!.requests.filter((request) => request.method === 'session.send').at(-1)!.params.sessionId).toBe(first.id)
    })

    it.each([['mission', 'other_mission'], ['person', 'stopped']] as const)('ends a turn its agent started by itself there too, and says who ended it: %s', async (by, code) => {
      const first = mission()
      builds = { [first.id]: building('flow:spec-1:a') }
      await manager.sendMessage(first.id, 'build the basket')
      hosts.shop!.emit('flow:spec-1:a', [{ type: 'turn.started', turnId: 'own', origin: 'subagent', inputIds: [] } as Body, { type: 'turn.output', turnId: 'own', channel: 'text', delta: 'More' } as Body])
      await waitFor(() => manager.isBusy(first.id))
      await manager.leaveBuild(first.id, { projectId: 'p1', flowId: 'spec-1', coreSessionId: 'flow:spec-1:a' }, by)
      await waitFor(() => !manager.isBusy(first.id))
      expect(hosts.shop!.closed.has('flow:spec-1:a')).toBe(true)
      expect(JSON.parse(listAgentMessages(db, first.id).at(-1)!.content)).toMatchObject({ kind: 'turn-end', status: 'stopped', code })
    })

    it.each([
      ['in its own session', null],
      ['in another Spec', 'flow:spec-2:a'],
    ])('cuts nothing that the mission does meanwhile %s', async (_where, other) => {
      const first = mission()
      builds = { [first.id]: building('flow:spec-1:a') }
      await manager.sendMessage(first.id, 'build the basket')
      builds = { [first.id]: other ? building(other, 2) : null }
      hosts.shop!.holdTurn = true
      void manager.sendMessage(first.id, 'and what about invoices?')
      const running = other ?? first.id
      await waitFor(() => hosts.shop!.journals.get(running)?.some(({ event }) => event.type === 'turn.output') ?? false)
      await manager.leaveBuild(first.id, { projectId: 'p1', flowId: 'spec-1', coreSessionId: 'flow:spec-1:a' })
      expect([...hosts.shop!.closed]).toEqual(['flow:spec-1:a'])
      expect(manager.isBusy(first.id)).toBe(true)
      expect(hosts.shop!.requests.some((request) => request.method === 'session.interrupt')).toBe(false)
      manager.abort(first.id)
      await waitFor(() => !manager.isBusy(first.id))
    })

    it('closes the session of a mission that built it before the app was restarted, also when the mission is gone', async () => {
      const first = mission()
      builds = { [first.id]: building('flow:spec-1') }
      await manager.sendMessage(first.id, 'build the basket')
      await manager.shutdown()
      db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(first.id)
      open()
      await manager.leaveBuild(first.id, { projectId: 'p1', flowId: 'spec-1', coreSessionId: 'flow:spec-1' })
      expect([[...hosts.shop!.closed], [...hosts.notes!.closed]]).toEqual([['flow:spec-1'], []])
    })
  })
})
