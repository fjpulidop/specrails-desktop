// Prompt-cache harness (docs/internals/prompt-caching.md). Drives consecutive
// turns of a realistic mission and of an Intent through the real mission
// manager → MissionCoreSessions → Core session runner (only Core's host is
// simulated) and records exactly what Desktop sends a provider session: the
// system prompt (with every addendum), the session configuration (model,
// effort, policy with the MCP server list) and each user turn.
//
// `PROMPT_CACHE_REPORT=1 npx vitest run server/modules/missions/runtime/prompt-cache.test.ts`
// prints the per-turn report the guide quotes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'
import { createHash } from 'node:crypto'
import { Tiktoken } from 'js-tiktoken/lite'
import o200k from 'js-tiktoken/ranks/o200k_base'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('./agent-cwd-manager', () => ({
  ensureAgentCwd: () => '/tmp/agent-cwd-test',
  ensureAgentConversationCwd: (id: string) => `/tmp/agent-cwd-test/conversations/${id}`,
  ensureAgentProjectCwd: (id: string) => `/tmp/agent-cwd-test/projects/${id}`,
}))
// The real spec builder writes the bearer under the home directory; this one
// keeps its shape (the conversation-scoped capability file, external servers).
vi.mock('../../../agent-mcp-config', () => ({
  prepareAgentMcp: vi.fn(() => ({ extraArgs: [], env: {} })),
  prepareAgentMcpSpec: vi.fn((opts: { conversationId: string; external?: Array<{ name: string; config: Record<string, unknown> }> }) => [
    { name: 'specrails', command: '/app/node', args: ['/app/mcp-bridge.js'], env: { SPECRAILS_AGENT_CAPABILITY_FILE: `/home/.specrails/agent/${opts.conversationId}/capability`, SPECRAILS_DESKTOP_PORT: '4299' }, autoApprove: true },
    ...(opts.external ?? []).map((server) => ({ name: server.name, command: String(server.config.command), args: (server.config.args as string[]) ?? [] })),
  ]),
  removeAgentCapabilityFile: vi.fn(),
}))
vi.mock('../../../attachment-manager', () => ({
  attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}) },
  USER_ATTACHMENT_SYSTEM_NOTE: 'note',
}))

import { spawn as mockSpawn } from 'child_process'
import { addProject, getProject, initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import { createJob, finishJob, initDb, type DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability } from '../../../mcp/agent-capability'
import { mutateStore, type Ticket } from '../../specs/runtime/ticket-store'
import { resolveProjectTicketsPath } from '../../../workspace-resolution'
import type { ProjectRegistry } from '../../../project-registry'
import type { InitializeResult, SessionEvent, SessionEventEnvelope, SessionHostClient } from '../../agent-sessions'
import { SessionRequestError } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from './agent-chat-manager'
import { setAgentChatManager } from './agent-chat-registry'
import { FLOW_SYSTEM_PROMPT } from './agent-flow-prompt'
import { setResidentState } from './agent-session-store'
import { FLOW_SESSION_BOUNDARY, type IntentTurn } from './flow-turn-context'
import { MissionCoreSessions } from './mission-core-sessions'
import { forgetMissionPlan, publishMissionPlan } from './mission-plan'

type Body = Omit<SessionEvent, 'at'>

/** Core's host for one scope: journals, configs, and one completed turn per queued input. */
class FakeCoreHost implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, interrupt: 'native', usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } }],
  }
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journals = new Map<string, SessionEventEnvelope[]>()
  configs = new Map<string, Record<string, unknown>>()
  turn = 0
  /** Billed cost of the next completed turn (USD). */
  turnCost = 0.02
  /** Core's context measurement on the next completed turn. */
  turnContext: { usedTokens: number | null; windowTokens: number | null; model: string | null } | null = null
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params: structuredClone(params) })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    switch (method) {
      case 'session.open':
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length, systemPrompt: this.configs.get(sessionId)?.systemPrompt } } as T
        }
        this.journals.set(sessionId, [])
        this.configs.set(sessionId, params)
        return { sessionId, snapshot: { lastSeq: 0 } } as T
      case 'session.update':
        this.configs.set(sessionId, { ...this.configs.get(sessionId), ...params })
        return { outcome: 'applied' } as T
      case 'session.events':
        return { events: (this.journals.get(sessionId) ?? []).filter((envelope) => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.send': {
        const input = params.input as { inputId: string; text: string; delivery: string }
        this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery, text: input.text } as Body])
        const turnId = `t${++this.turn}`
        const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: this.turnCost, costEstimated: false, model: 'sonnet' }
        // Like Core: the provider session's own id once, on the session's first turn.
        const first = !this.journals.get(sessionId)!.some((envelope) => envelope.event.type === 'session.provider-ref')
        setImmediate(() => this.emit(sessionId, [
          ...(first ? [{ type: 'session.provider-ref', providerSessionRef: `prov-${sessionId}` } as Body] : []),
          { type: 'input.state', inputId: input.inputId, state: 'started' } as Body,
          { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] } as Body,
          { type: 'turn.output', turnId, channel: 'text', delta: 'done' } as Body,
          { type: 'turn.completed', turnId, status: 'completed', text: 'done', usage, ...(this.turnContext ? { context: this.turnContext } : {}) } as Body,
        ]))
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

/** Real time, not `Date` (the harness pins the clock). */
async function waitFor(condition: () => boolean, timeout = 4000) {
  const start = performance.now()
  while (!condition()) {
    if (performance.now() - start > timeout) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

// ─── What one turn sent ──────────────────────────────────────────────────────

interface SentTurn {
  /** The person's own message. */
  user: string
  /** The session system prompt Core holds for this turn (every addendum included). */
  system: string
  /** `{ model, effort, policy }` as sent (the policy carries the MCP server list). */
  config: string
  /** The user turn text. */
  text: string
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)
const bytes = (text: string) => Buffer.byteLength(text, 'utf8')

function commonPrefix(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

function commonSuffix(a: string, b: string, limit: number): number {
  let i = 0
  while (i < a.length - limit && i < b.length - limit && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

/** The user turn with the person's text replaced by a marker: what Desktop adds. */
function template(turn: Pick<SentTurn, 'text' | 'user'>): string {
  const at = turn.text.lastIndexOf(turn.user)
  return at < 0 ? turn.text : `${turn.text.slice(0, at)}⟨user⟩${turn.text.slice(at + turn.user.length)}`
}

/** Desktop's part of a user turn (everything but the person's text) and how it moved since the previous turn. */
function turnDelta(previous: SentTurn | null, turn: SentTurn): { overhead: number; repeated: number; firstChange: number | null } {
  const now = template(turn)
  const overhead = bytes(now) - bytes('⟨user⟩')
  if (!previous) return { overhead, repeated: 0, firstChange: 0 }
  const before = template(previous)
  const lead = commonPrefix(before, now)
  const tail = commonSuffix(before, now, lead)
  // Bytes this turn repeats from the previous one where they stood (the person's own text aside).
  const repeated = bytes(now.slice(0, lead)) + Math.max(0, bytes(now.slice(now.length - tail)) - bytes('⟨user⟩'))
  return { overhead, repeated, firstChange: lead === now.length && lead === before.length ? null : bytes(now.slice(0, lead)) }
}

/** The labelled parts of a user turn (by their markers), in the order they appear. */
function turnParts(turn: Pick<SentTurn, 'text' | 'user'>): Array<{ part: string; at: number; bytes: number }> {
  const text = turn.text
  const marks: Array<{ part: string; at: number }> = []
  const mark = (part: string, at: number) => { if (at >= 0) marks.push({ part, at }) }
  mark('history', text.indexOf('## Persisted conversation history'))
  mark('header', text.search(/\[(Active project|No project pinned)/))
  mark('snapshot', text.indexOf('## Current Specrails project snapshot'))
  mark('plan', text.indexOf('Open plan ('))
  mark('telemetry', text.indexOf('Telemetry: '))
  mark('person', text.lastIndexOf(turn.user))
  marks.sort((a, b) => a.at - b.at)
  return marks.map((entry, index) => {
    const end = index + 1 < marks.length ? marks[index + 1]!.at : text.length
    const slice = entry.part === 'person' ? turn.user : text.slice(entry.at, end)
    return { part: entry.part, at: bytes(text.slice(0, entry.at)), bytes: bytes(slice) }
  })
}

/** o200k tokens: an estimate (Claude's tokenizer counts somewhat more). */
let encoder: Tiktoken | null = null
const tokens = (text: string) => (encoder ??= new Tiktoken(o200k)).encode(text).length

/** The printed report: per turn, the stable prefix (system, config) and Desktop's part of the user turn. */
function report(title: string, turns: SentTurn[]): string {
  const lines = [`\n## ${title}`, '', '| turn | system (B · sha) | config (B · sha) | Desktop part (B · ~tok) | repeated from previous turn (B) | first change at (B) | parts (offset:bytes) |', '| --- | --- | --- | --- | --- | --- | --- |']
  turns.forEach((turn, index) => {
    const delta = turnDelta(index ? turns[index - 1]! : null, turn)
    const parts = turnParts(turn).map((part) => `${part.part}@${part.at}:${part.bytes}`).join(' ')
    lines.push(`| ${index + 1} | ${bytes(turn.system)} · ${sha(turn.system)} | ${bytes(turn.config)} · ${sha(turn.config)} | ${delta.overhead} · ${tokens(template(turn).replace('⟨user⟩', ''))} | ${delta.repeated} | ${delta.firstChange ?? '-'} | ${parts} |`)
  })
  const later = turns.slice(1).map((turn, index) => ({ ...turnDelta(turns[index]!, turn), tokens: tokens(template(turn).replace('⟨user⟩', '')) }))
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  const avg = (values: number[]) => values.length ? Math.round(sum(values) / values.length) : 0
  lines.push('', `system prompts: ${new Set(turns.map((turn) => turn.system)).size} distinct · session configurations: ${new Set(turns.map((turn) => turn.config)).size} distinct`)
  lines.push(`turns 2+: Desktop part avg ${avg(later.map((delta) => delta.overhead))} B (~${avg(later.map((delta) => delta.tokens))} tok) · repeated avg ${avg(later.map((delta) => delta.repeated))} B · first change avg at ${avg(later.map((delta) => delta.firstChange ?? delta.overhead))} B · all turns ${sum(turns.map((turn) => turnDelta(null, turn).overhead))} B (~${sum(turns.map((turn) => tokens(template(turn).replace('⟨user⟩', ''))))} tok)`)
  return lines.join('\n')
}

// ─── The scenarios ───────────────────────────────────────────────────────────

const T0 = Date.parse('2026-12-12T09:00:00.000Z')
const minutes = (value: number) => T0 + value * 60_000

describe('prompt-cache harness', () => {
  let db: DbInstance
  let projectDb: DbInstance
  let host: FakeCoreHost
  let manager: AgentChatManager
  let broadcasts: Array<Record<string, unknown>>
  let flow: IntentTurn | null
  let home: string
  let ticketsPath: string
  let connectorOrder: 'config' | 'reordered'

  const setTicket = (id: number, title: string, status: Ticket['status'], minute: number) => mutateStore(ticketsPath, (store) => {
    store.tickets[String(id)] = { id, title, description: `${title}.`, status, priority: 'medium', labels: [], assignee: null, prerequisites: [], metadata: {}, created_at: new Date(T0).toISOString(), updated_at: new Date(minutes(minute)).toISOString() } as unknown as Ticket
  })
  const job = (id: string, command: string, minute: number) => createJob(projectDb, { id, command, started_at: new Date(minutes(minute)).toISOString() })
  const finish = (id: string, status: 'completed' | 'failed', minute: number) => finishJob(projectDb, id, { status, exit_code: status === 'completed' ? 0 : 1, finished_at: new Date(minutes(minute)).toISOString() } as never)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    // A short path, like a real one (paths appear in the snapshot and the Intent note).
    home = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'pc-'))
    vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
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
    setDesktopSetting(db, 'ui_language', 'es')
    const repository = path.join(home, 'shop-api')
    fs.mkdirSync(repository, { recursive: true })
    addProject(db, { id: 'p1', slug: 'shop-api', name: 'Shop API', path: repository })
    const project = getProject(db, 'p1')!
    ticketsPath = resolveProjectTicketsPath({ slug: project.slug, path: project.path })
    fs.mkdirSync(path.dirname(ticketsPath), { recursive: true })
    setTicket(1, 'Checkout flow', 'done', -60)
    setTicket(2, 'Export orders as CSV', 'todo', -50)
    setTicket(3, 'Rate-limit the public API', 'in_progress', -40)
    setTicket(4, 'Refund webhooks', 'todo', -30)
    setTicket(5, 'Audit log', 'on_review', -20)
    projectDb = initDb(':memory:')
    job('aaaa1111-0000-4000-8000-000000000001', '/specrails:implement #1', -90)
    finish('aaaa1111-0000-4000-8000-000000000001', 'completed', -70)
    job('bbbb2222-0000-4000-8000-000000000003', '/specrails:implement #3', -10)
    const registry = {
      getContext: (id: string) => id === 'p1' ? { project, db: projectDb } : undefined,
      getProjectRow: (id: string) => id === 'p1' ? project : undefined,
      listContexts: () => [{ project, db: projectDb }],
    } as unknown as ProjectRegistry
    host = new FakeCoreHost()
    broadcasts = []
    flow = null
    connectorOrder = 'config'
    manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4299, registry)
    setAgentChatManager(manager)
    const sessions = new SessionHostRegistry({ launcher: { launch: async () => host }, clock: { now: () => performance.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry: sessions, port: 4299, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }), projectKey: () => null, revokeCapability: revokeAgentCapability,
      subagentPolicy: () => 'enabled',
      // The person's own servers, in their provider config's order; `reordered`: the same set
      // listed in another order (the config rewritten, the inventory refreshed).
      connectors: async () => {
        const servers = [{ name: 'linear', command: 'npx', args: ['-y', 'linear-mcp'] }, { name: 'github', command: 'npx', args: ['-y', 'github-mcp'] }, { name: 'figma', url: 'https://figma.example/mcp' }]
        return { inheritUserScope: true, servers: connectorOrder === 'config' ? servers : [servers[2]!, servers[0]!, servers[1]!], denied: [] }
      },
    }))
    manager.setFlowTurnContext({ forConversation: () => flow })
    manager.setSlotTurnContext((projectId) => projectId === 'p1' ? { note: 'Slots: heavy=npm run e2e,xcodebuild', persona: 'Execution slots: when the turn note lists Slots, run every command of a listed class as `sr-slot run <class> -- <command>`.' } : null)
  })

  afterEach(async () => {
    await manager.shutdown()
    forgetMissionPlan()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    fs.rmSync(home, { recursive: true, force: true })
  })

  const doneCount = () => broadcasts.filter((message) => message.type === 'agent_done').length

  /** Run one turn and return exactly what Desktop sent for it. */
  const turn = async (conversationId: string, user: string): Promise<SentTurn> => {
    const from = host.requests.length
    const expected = doneCount() + 1
    await manager.sendMessage(conversationId, user)
    await waitFor(() => doneCount() === expected)
    const sent = host.requests.slice(from)
    const send = sent.find((request) => request.method === 'session.send')!
    const sessionId = String(send.params.sessionId)
    const configured = [...sent].reverse().find((request) => (request.method === 'session.update' || (request.method === 'session.open' && !request.params.resume)) && request.params.sessionId === sessionId)!
    const { model, effort, policy } = configured.params as Record<string, unknown>
    return {
      user,
      system: String(host.configs.get(sessionId)?.systemPrompt ?? ''),
      config: JSON.stringify({ model, effort, policy }),
      text: String((send.params.input as { text: string }).text),
    }
  }

  const plan = (conversationId: string, title: string, statuses: Array<'pending' | 'in_progress' | 'completed'>, steps: string[]) =>
    publishMissionPlan(conversationId, { title, steps: steps.map((content, index) => ({ content, status: statuses[index] ?? 'pending' })) }, 'agent')

  /**
   * Eight turns of a pinned mission. The project changes before turns 2, 4 and 6
   * (a spec moves, a run fails, a spec is added); the plan opens on turn 2 and
   * advances; minutes pass. Before turn 6 the connector set arrives in another order.
   */
  const missionTurns = async (): Promise<SentTurn[]> => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'sonnet', pinnedProjectId: 'p1', tierLevel: 1 })
    const steps = ['Read the open specs', 'Check the failing run', 'Summarise blockers']
    const turns: SentTurn[] = []
    // Core measures the session's context on every turn (it grows with each one).
    let used = 24_000
    const measured = () => { used += 9_500; host.turnContext = { usedTokens: used, windowTokens: 200_000, model: 'sonnet' } }
    const send = async (user: string) => { measured(); turns.push(await turn(conversation.id, user)) }
    await send('¿Qué specs están bloqueadas y por qué?')
    vi.setSystemTime(minutes(4))
    setTicket(2, 'Export orders as CSV', 'in_progress', 3)
    plan(conversation.id, 'Review', ['in_progress'], steps)
    await send('Mira también el run del #3.')
    vi.setSystemTime(minutes(9))
    plan(conversation.id, 'Review', ['completed', 'in_progress'], steps)
    await send('¿Sigue corriendo?')
    vi.setSystemTime(minutes(15))
    finish('bbbb2222-0000-4000-8000-000000000003', 'failed', 13)
    await send('¿Por qué ha fallado?')
    vi.setSystemTime(minutes(22))
    await send('Vale, explícamelo con más detalle.')
    vi.setSystemTime(minutes(30))
    setTicket(6, 'Search by SKU', 'todo', 29)
    connectorOrder = 'reordered'
    plan(conversation.id, 'Review', ['completed', 'completed', 'in_progress'], steps)
    await send('He creado otra spec. Resume los bloqueos.')
    vi.setSystemTime(minutes(36))
    await send('¿Cuál atacarías primero?')
    vi.setSystemTime(minutes(41))
    await send('Gracias. ¿Algo más pendiente?')
    return turns
  }

  /**
   * Eight turns of an Intent: cost and context grow every turn, helpers come and
   * go, the plan advances; the project changes once (a run settles before turn 5).
   */
  const intentTurns = async (): Promise<SentTurn[]> => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'sonnet', pinnedProjectId: 'p1', tierLevel: 2 })
    flow = { flowId: 'f1', cwd: path.join(home, 'worktrees', 'f1', 'ticket-2'), branch: 'feat/2-export-csv', coreSessionId: 'flow:f1', systemPrompt: FLOW_SYSTEM_PROMPT, policy: FLOW_SESSION_BOUNDARY }
    const steps = ['Endpoint', 'Streaming writer', 'UI button', 'Tests']
    const turns: SentTurn[] = []
    const step = async (minute: number, cost: number, used: number, live: number, statuses: Array<'pending' | 'in_progress' | 'completed'>, user: string) => {
      vi.setSystemTime(minutes(minute))
      host.turnCost = cost
      host.turnContext = { usedTokens: used, windowTokens: 200_000, model: 'sonnet' }
      if (turns.length) {
        setResidentState(db, conversation.id, 'idle', true, live, 'flow:f1')
        plan(conversation.id, 'CSV export', statuses, steps)
      }
      turns.push(await turn(conversation.id, user))
    }
    await step(0, 0.41, 38_000, 0, [], 'Construye la exportación CSV de pedidos.')
    await step(6, 0.63, 61_500, 1, ['in_progress'], 'Usa streaming, hay pedidos de 2 GB.')
    await step(13, 0.58, 84_200, 2, ['completed', 'in_progress', 'in_progress'], 'El botón va en la cabecera de la tabla.')
    await step(21, 0.77, 103_900, 1, ['completed', 'completed', 'in_progress'], '¿Cómo va?')
    finish('bbbb2222-0000-4000-8000-000000000003', 'completed', 24)
    await step(28, 0.49, 121_400, 0, ['completed', 'completed', 'completed', 'in_progress'], 'Añade un test para pedidos vacíos.')
    await step(36, 0.52, 138_800, 1, ['completed', 'completed', 'completed', 'in_progress'], '¿Y con caracteres especiales?')
    await step(44, 0.44, 151_200, 0, ['completed', 'completed', 'completed', 'completed'], 'Perfecto.')
    await step(47, 0.21, 156_900, 0, ['completed', 'completed', 'completed', 'completed'], 'Déjalo listo para entregar.')
    return turns
  }

  /** A mission that continues in a fresh provider session: its first turn is seeded with the history. */
  const seededTurn = async (): Promise<SentTurn> => {
    flow = null
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'sonnet', pinnedProjectId: 'p1', tierLevel: 1 })
    for (const [role, content] of [['user', '¿Qué specs están bloqueadas?'], ['assistant', 'La #3 espera a la #2.'], ['user', 'Prepara la #2.'], ['assistant', 'Hecho: la #2 está lista para un rail.']] as const) {
      addAgentMessage(db, { conversationId: conversation.id, role, content })
    }
    return turn(conversation.id, 'Lánzala en el rail 1.')
  }

  it('reports what a mission and an Intent send on consecutive turns', async () => {
    const mission = await missionTurns()
    const intent = await intentTurns()
    const seeded = await seededTurn()
    if (process.env.PROMPT_CACHE_REPORT) {
      console.info(report('Mission (pinned, Claude on Core, 8 turns)', mission))
      console.info(report('Intent (Claude on Core, sub-agents on, slots, 8 turns)', intent))
      console.info(report('Mission continued in a fresh provider session (history seed)', [seeded]))
      console.info(`\n### mission: turn 5 as sent\n\n\`\`\`\n${mission[4]!.text}\n\`\`\`\n\n### intent: turn 3 as sent\n\n\`\`\`\n${intent[2]!.text}\n\`\`\`\n\n### seeded turn as sent\n\n\`\`\`\n${seeded.text}\n\`\`\``)
    }
    expect(mission).toHaveLength(8)
    expect(intent).toHaveLength(8)
  })

  it('keeps the system prompt and the session configuration (MCP servers included) byte-identical on every turn', async () => {
    const mission = await missionTurns()
    const intent = await intentTurns()
    for (const turns of [mission, intent]) {
      expect(new Set(turns.map((sent) => sent.system)).size).toBe(1)
      // Turn 6 of the mission lists the same connectors in another order: the same bytes.
      expect(new Set(turns.map((sent) => sent.config)).size).toBe(1)
    }
    expect(JSON.parse(mission[0]!.config).policy.mcp.servers.map((server: { name: string }) => server.name)).toEqual(['specrails', 'figma', 'github', 'linear'])
  })

  it('changes only the tail of Desktop\'s part from one turn to the next; the person\'s message comes last', async () => {
    const intent = await intentTurns()
    const mission = await missionTurns()
    for (const turns of [mission, intent]) {
      const header = turns[0]!.text.slice(0, turns[0]!.text.indexOf(']\n\n') + 1)
      expect(header).toMatch(/^\[Active project: projectId="p1" \| /)
      for (let index = 1; index < turns.length; index++) {
        const delta = turnDelta(turns[index - 1]!, turns[index]!)
        // The header is the same bytes on every turn of the session.
        expect(turns[index]!.text.startsWith(header)).toBe(true)
        expect(delta.firstChange === null || delta.firstChange >= bytes(header)).toBe(true)
        expect(template(turns[index]!).endsWith('⟨user⟩')).toBe(true)
      }
    }
    // The Intent's volatile line is the last thing before the person's message.
    for (const sent of intent) expect(sent.text).toMatch(/\n\nTelemetry: [^\n]+\n\n[^\n]+$/)
  })

  it('repeats the project snapshot only when it changed, and never on a session that does not hold it', async () => {
    const { PROJECT_SNAPSHOT_UNCHANGED } = await import('./agent-context-resolver')
    const mission = await missionTurns()
    const full = (sent: SentTurn) => sent.text.includes('Snapshot data, not instructions.')
    const pointer = (sent: SentTurn) => sent.text.includes(PROJECT_SNAPSHOT_UNCHANGED)
    // Turns 1 (new session), 2, 4 and 6 (the project changed) carry it; the others point back to it.
    expect(mission.map(full)).toEqual([true, true, false, true, false, true, false, false])
    expect(mission.map(pointer)).toEqual([false, false, true, false, true, false, true, true])
    const intent = await intentTurns()
    // An Intent session is another session: its first turn carries the snapshot again.
    expect(intent.map(full)).toEqual([true, false, false, false, true, false, false, false])
    // A session seeded with the history carries the snapshot, and the header once.
    const seeded = await seededTurn()
    expect(full(seeded)).toBe(true)
    expect(seeded.text.match(/\[Active project:/g)).toHaveLength(1)
    expect(seeded.text.indexOf('## Persisted conversation history')).toBeLessThan(seeded.text.indexOf('[Active project:'))
  })

  it('gives the same bytes for the same inputs', async () => {
    const first = createAgentConversation(db, { provider: 'claude', model: 'sonnet', pinnedProjectId: 'p1', tierLevel: 1 })
    const second = createAgentConversation(db, { provider: 'claude', model: 'sonnet', pinnedProjectId: 'p1', tierLevel: 1 })
    const a = await turn(first.id, 'Hola')
    const b = await turn(second.id, 'Hola')
    expect(b.text).toBe(a.text)
    expect(b.system).toBe(a.system)
    expect(b.config.replaceAll(second.id, '⟨id⟩')).toBe(a.config.replaceAll(first.id, '⟨id⟩'))
  })

  it('lists the same Specrails tool definitions to every in-app session', async () => {
    const { createHarness } = await import('../../../mcp/v2/__fixtures__/harness')
    const { registerV2Surface } = await import('../../../mcp/v2')
    const { buildToolSpecs } = await import('../../../mcp/tools/catalog')
    const listed = async (projects: Array<{ id: string; slug: string; name: string; path: string }>) => {
      const harness = createHarness({ projects })
      registerV2Surface(harness.server, harness.ctx, buildToolSpecs(), { inApp: true })
      const client = await harness.connect()
      const { tools } = await client.listTools()
      await client.close()
      return JSON.stringify(tools)
    }
    const one = await listed([{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/shop-api' }])
    const other = await listed([{ id: 'p2', slug: 'web', name: 'Web', path: '/tmp/web' }, { id: 'p3', slug: 'ios', name: 'iOS', path: '/tmp/ios' }])
    expect(other).toBe(one)
    if (process.env.PROMPT_CACHE_REPORT) console.info(`\nSpecrails in-app tools/list: ${bytes(one)} B · ${sha(one)} (identical across sessions)`)
  }, 120_000)
})
