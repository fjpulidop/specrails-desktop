/**
 * The app with nobody at the computer, for hours. The missions and their turns, what holds them, the supervisor of the
 * rails and its rules are the product's own, over a database in memory, wired as server/index.ts wires them. A test only
 * says three things: what time it is, whether there is a connection, and what the engine answers.
 *
 * Import this file before anything else of the product: it is what keeps a test from starting a real program.
 */
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import { vi } from 'vitest'

vi.mock('child_process', async original => ({ ...await original<typeof import('child_process')>(), spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('../../missions/runtime/agent-cwd-manager', () => ({ ensureAgentCwd: () => '/tmp/unattended', ensureAgentConversationCwd: () => '/tmp/unattended', ensureAgentProjectCwd: () => '/tmp/unattended' }))
vi.mock('../../../agent-mcp-config', () => ({ prepareAgentMcp: vi.fn(() => ({ extraArgs: [], env: {} })), prepareAgentMcpSpec: vi.fn(() => []), removeAgentCapabilityFile: vi.fn() }))
vi.mock('../../../attachment-manager', () => ({ attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}) }, USER_ATTACHMENT_SYSTEM_NOTE: 'note' }))

import { spawn } from 'child_process'
import type { DbInstance } from '../../../db'
import { addProject, initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { createAwakeLog, type AwakeLog } from '../../power/awake'
import { askedByPerson } from '../../../asked-by-person'
import { engineTurnsOf, lastSaidIn, turnsOf, workedIn } from '../../../engine-turns'
import { railCapacity } from '../../../rail-places'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { createAgentConversation, getAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from '../../missions/runtime/agent-chat-manager'
import { MissionCoreSessions } from '../../missions/runtime/mission-core-sessions'
import { bindQuotaStore, bindResumeClock, quotaResumeAt } from '../../provider-quota/runtime/quota-reports'
import { createQuotaStore, realTimers } from '../../provider-quota/runtime/quota-store'
import { createResumeClock } from '../../provider-quota/runtime/resume-clock'
import { specInboxItems } from '../../inbox/adapters/spec-source'
import { readPowerHolders } from '../../../power-wiring'
import { PERSON, SPECRAILS } from '../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, markDelivered, saveSpec, setRule, startBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { CiState } from '../domain/supervisor'
import { createBuildTurnContext, passBuildSession } from '../runtime/build-turns'
import type { BuildEnv } from '../runtime/build-service'
import type { ChainPorts } from '../runtime/chain-build'
import { setHarnessConversationFacts } from '../runtime/harness-hosts'
import { presentIntent } from '../runtime/intent-service'
import { createRailPorts, startRailSupervisor, type RailPortDeps, type RailSupervisor } from '../runtime/rail-ports'
import { noteDelivery, railLog, readRailState, resetRailState, type RailPorts, tryAgain, writeRailState } from '../runtime/rail-supervisor'
import { railRows, railWaitRow } from '../runtime/rail-view'
import { railsAtWork, railsKeepingAwake } from '../runtime/rails-at-work'
import { resolveSpec } from '../runtime/spec-merge'
import { personJoined } from '../runtime/start-build'
import { writeSpecWorkspace } from '../runtime/spec-workspace'

// Hours go by in seconds, but a busy computer takes its time.
vi.setConfig({ testTimeout: 120_000 })

type Body = Omit<SessionEvent, 'at'>
const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }

/** What an engine says when it cannot go on, in its CLI's own words, with what Core makes of them. */
export const WORDS = {
  unreachable: { text: "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", failure: { kind: 'provider_unavailable', network: true } },
  overloaded: { text: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', failure: { kind: 'provider_unavailable', network: false } },
  signedOut: { text: 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please run /login"}}' },
  limitWithoutHour: { text: "You've hit your weekly limit" },
  limitUntil: (when: string) => ({ text: `You've hit your session limit · resets ${when}` }),
  // Core does not wait for ever: five minutes without a word from the provider, an hour while a command of the agent runs.
  silent: { text: 'No provider activity before the inactivity limit', minutes: 5 },
  hungCommand: { text: 'A tool call produced no provider activity before the tool inactivity limit', minutes: 60 },
} as const

/** What the engine does with one turn. `works` changes the content of the Spec; `minutes` is how long it takes. */
export type Answer =
  /** `delivers`: it asks for the delivery at the end, which goes out if git is there. */
  | { kind: 'works'; minutes?: number; delivers?: boolean }
  | { kind: 'idles'; minutes?: number }
  | { kind: 'fails'; text: string; failure?: { kind: string; network: boolean }; minutes?: number }

export interface Turn { at: string; spec: number; conversationId: string; text: string }

/** Core's host for every project: it keeps the journals, and what each turn does is the test's to say. */
class Engine implements SessionHostClient {
  initialize: InitializeResult = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1, flowSessions: 1 },
    drivers: ['claude', 'codex'].map(id => ({ id, displayName: id, capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', subagentDisable: true, autonomousContinuation: true, steer: true, toolFiltering: true, interrupt: 'native', usage: { costUsd: 'session-cumulative', tokens: 'per-turn' } } })) as InitializeResult['drivers'],
  }
  /** What a turn does. By default it works for twenty minutes and delivers. */
  answers: (turn: Turn, count: number) => Answer = () => ({ kind: 'works', minutes: 20, delivers: true })
  /** Nothing opens: `start`, the engine itself does not start; `version`, another one was put in its place; `open`, it is there and takes no session. */
  refuses: 'start' | 'version' | 'open' | null = null
  turns: Turn[] = []
  /** The most turns that ran at once. */
  peak = 0
  journals = new Map<string, SessionEventEnvelope[]>()
  configs = new Map<string, Record<string, unknown>>()
  private live = new Map<string, { turnId: string; timer: ReturnType<typeof setTimeout> }>()
  private events = new Set<(envelope: SessionEventEnvelope) => void>()
  private closes = new Set<(reason: string, code?: string) => void>()
  private count = 0
  constructor(private readonly world: { network: () => Network; worked: (turn: Turn, delivers: boolean) => void; specOf: (sessionId: string) => { spec: number; conversationId: string } }) {}

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    if (this.refuses === 'open' && (method === 'session.open' || method === 'session.send')) throw new SessionRequestError('The session could not be opened', { code: 'driver_unavailable', retryable: true })
    switch (method) {
      case 'session.open':
        if (params.resume) {
          if (!this.journals.has(sessionId)) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          // A turn that was cut with the host before is closed when its session is opened again, as Core does.
          const open = this.openTurn(sessionId)
          if (open && !this.live.has(sessionId)) this.emit(sessionId, [{ type: 'turn.completed', turnId: open, status: 'interrupted', text: '', usage, recovered: true } as unknown as Body, { type: 'session.phase', phase: 'idle' } as Body])
          return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length, systemPrompt: this.configs.get(sessionId)?.systemPrompt } } as T
        }
        this.journals.set(sessionId, [])
        this.configs.set(sessionId, params)
        return { sessionId, snapshot: { lastSeq: 0 } } as T
      case 'session.list': return { sessions: [...this.configs].map(([id, config]) => ({ sessionId: id, metadata: config.metadata })) } as T
      case 'session.update': this.configs.set(sessionId, { ...this.configs.get(sessionId), ...params }); return { outcome: 'applied' } as T
      case 'session.events': return { events: (this.journals.get(sessionId) ?? []).filter(envelope => envelope.seq > Number(params.afterSeq)), hasMore: false } as T
      case 'session.interrupt': this.end(sessionId, { status: 'interrupted', text: '' }); return {} as T
      case 'session.send': { this.start(sessionId, params.input as { inputId: string; text: string }); return { inputId: (params.input as { inputId: string }).inputId, state: 'accepted' } as T }
      default: return {} as T
    }
  }
  private openTurn(sessionId: string): string | null {
    let open: string | null = null
    for (const { event } of this.journals.get(sessionId) ?? []) {
      if (event.type === 'turn.started') open = event.turnId
      if (event.type === 'turn.completed' && event.turnId === open) open = null
    }
    return open
  }
  private start(sessionId: string, input: { inputId: string; text: string }): void {
    const turnId = `t${++this.count}`, turn: Turn = { at: new Date().toISOString(), ...this.world.specOf(sessionId), text: input.text }
    this.turns.push(turn)
    this.emit(sessionId, [{ type: 'input.accepted', inputId: input.inputId, delivery: 'queue', text: input.text } as Body, { type: 'input.state', inputId: input.inputId, state: 'started' } as Body, { type: 'session.phase', phase: 'turn' } as Body, { type: 'turn.started', turnId, origin: 'user', inputIds: [input.inputId] } as Body])
    const answer: Answer = this.world.network() === 'up' ? this.answers(turn, this.turns.length) : { kind: 'fails', ...WORDS.unreachable }
    const minutes = answer.minutes ?? 0.05
    // An agent that works says something in its first seconds.
    if (answer.kind !== 'fails') this.emit(sessionId, [{ type: 'turn.output', turnId, channel: 'text', delta: 'On it. ' } as Body])
    const timer = setTimeout(() => {
      if (answer.kind === 'fails') { this.end(sessionId, { status: 'failed', text: answer.text, error: answer.text, ...('failure' in answer && answer.failure ? { failure: answer.failure } : {}) }); return }
      if (answer.kind === 'works') this.world.worked(turn, answer.delivers === true)
      this.end(sessionId, { status: 'completed', text: 'Done for now.' })
    }, minutes * 60_000)
    this.live.set(sessionId, { turnId, timer })
    this.peak = Math.max(this.peak, this.live.size)
  }
  private end(sessionId: string, how: Record<string, unknown>): void {
    const live = this.live.get(sessionId)
    if (!live) return
    clearTimeout(live.timer)
    this.live.delete(sessionId)
    this.emit(sessionId, [...(how.status === 'completed' ? [{ type: 'turn.output', turnId: live.turnId, channel: 'text', delta: how.text } as Body] : []), { type: 'turn.completed', turnId: live.turnId, usage, ...how } as unknown as Body, { type: 'session.phase', phase: 'idle' } as Body])
  }
  /** The connection drops under whatever runs. */
  lose(): void { for (const sessionId of [...this.live.keys()]) this.end(sessionId, { status: 'failed', ...WORDS.unreachable, error: WORDS.unreachable.text }) }
  /** The host dies with the app: nothing that ran is told how it ended. */
  die(): void { for (const { timer } of this.live.values()) clearTimeout(timer); this.live.clear() }
  private emit(sessionId: string, bodies: Body[]): void {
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
  onClose(listener: (reason: string, code?: string) => void) { this.closes.add(listener); return () => { this.closes.delete(listener) } }
  async close() {}
}

/** `portal`: whatever is asked of the network answers, and the provider is not behind it. */
export type Network = 'up' | 'down' | 'portal'
/** What a delivery may find that is not there: git, or the engine of its reviewer, in their own words. */
export const MISSING = {
  github: { of: 'git', why: 'network', said: "fatal: unable to access 'https://github.com/example/shop.git/': Could not resolve host: github.com" },
  gitSignedOut: { of: 'git', why: 'signin', said: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" },
  reviewerSignedOut: { of: 'codex', why: 'signin', said: 'Your access token could not be refreshed. Please log out and sign in again.' },
  reviewerWithoutPlan: { of: 'codex', why: 'quota', said: "You've hit your weekly limit · resets Dec 27 at 10am (UTC)" },
} as const
export interface UnattendedOptions {
  /** When it begins. */
  at?: string
  projects?: string[]
  /** How many rails may work at once. */
  places?: number
  /** How often the supervisor looks. */
  everyMs?: number
}

/** What the rails and the chains ask of the schedule, and its round. */
export interface UnattendedSchedule { tick(): Promise<void>; holds(projectId: string, id: number): 'hour' | 'limit' | 'plan' | null; mayStart(projectId: string, chain: string): boolean }
export async function unattended(options: UnattendedOptions = {}) {
  const everyMs = options.everyMs ?? 15_000
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date(options.at ?? '2026-12-24T22:00:00.000Z') })
  for (const method of ['log', 'warn', 'info', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  vi.spyOn(process, 'kill').mockImplementation(() => true)
  // Whatever would be started besides the engine (a title, for instance) ends at once and says nothing.
  vi.mocked(spawn).mockImplementation((() => {
    const child = Object.assign(new EventEmitter(), { stdout: new Readable({ read() {} }), stderr: new Readable({ read() {} }), pid: 1, kill: vi.fn() })
    setImmediate(() => { child.stdout.push(null); child.stderr.push(null); child.emit('close', 0) })
    return child
  }) as never)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unattended-')), db: DbInstance = initDesktopDb(':memory:')
  setDesktopSetting(db, 'harness_rail_capacity', String(options.places ?? 2))
  const contents = new Map<string, number>()
  const projects = new Map((options.projects ?? ['shop']).map(name => {
    const home = path.join(root, name)
    fs.mkdirSync(path.join(home, 'repo', '.specrails'), { recursive: true })
    addProject(db, { id: name, slug: name, name, path: path.join(home, 'repo') })
    const env: BuildEnv = { projectHome: path.join(home, 'home'), ticketStorePath: path.join(home, 'repo', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
      verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async (workspace: { id: string }) => `${name}:${workspace.id}:${contents.get(`${name}:${workspace.id}`) ?? 0}`) } as unknown as BuildEnv['verification'] }
    return [name, { projectId: name, path: path.join(home, 'repo'), env }] as const
  }))
  const projectOf = (conversationId: string) => projects.get(getAgentConversation(db, conversationId)?.pinned_project_id ?? '')!
  const specOf = (sessionId: string) => { const [, spec, conversationId] = /^flow:spec-(\d+):([^:]+):/.exec(sessionId) ?? []; return { spec: Number(spec), conversationId: conversationId ?? sessionId } }

  let network: Network = 'up', manager!: AgentChatManager, supervisor: RailSupervisor | null = null, ports!: RailPorts
  /**
   * What the checks of a pull request say and how long the answer takes, and why a project may spend no more for now.
   * `missing`: what a delivery needs and is not there. `probe`: what a direct connection to the provider finds, when it is not what the engine finds (it goes through a proxy).
   * `isOnlyPushed`: what is delivered goes out with no pull request.
   */
  const told = { isOnlyPushed: false, missing: null as (typeof MISSING)[keyof typeof MISSING] | null, ci: (_: SpecRecord): { state: CiState; head?: string; detail?: string } => ({ state: 'passing' }), ciTakesMs: 0, probe: null as 'down' | null, limitSpent: (_projectId: string): string | null => null, delivering: (_projectId: string, _id: number): boolean => false }
  /** What was asked to be delivered: when, and whether its agent asked or Specrails did by itself. */
  const deliveries: Array<{ at: string; spec: number; by: 'agent' | 'specrails'; went: boolean }> = []
  /** The delivery of what a Spec holds now, as the route of the app ends it. */
  function deliver(projectId: string, spec: number, by: 'agent' | 'specrails'): void {
    const { env } = projects.get(projectId)!, missing = told.missing ?? (network === 'down' ? MISSING.github : null)
    deliveries.push({ at: new Date().toISOString(), spec, by, went: !missing })
    if (missing) { noteDelivery(env, spec, missing); return }
    changeSpec(SPECRAILS, env, spec, (record, at) => record.state === 'building' || record.state === 'delivered' ? markDelivered(record, { branch: `spec/${spec}`, ...(told.isOnlyPushed ? {} : { prUrl: `https://example.test/pr/${projectId}-${spec}` }), commit: `sha-${contents.get(`${projectId}:spec-${spec}`)}` }, at) : record)
    noteDelivery(env, spec, 'delivered')
  }
  /** What Specrails delivers by itself takes a minute, and one same delivery runs once. */
  const underWay = new Set<string>()
  const engine = new Engine({
    network: () => network, specOf,
    worked: ({ spec, conversationId }, delivers) => {
      const { projectId } = projectOf(conversationId), key = `${projectId}:spec-${spec}`
      contents.set(key, (contents.get(key) ?? 0) + 1)
      if (delivers) deliver(projectId, spec, 'agent')
    },
  })
  const failures: unknown[] = []
  /** What the windows are told of the missions, and of each rail that stands somewhere else. */
  const messages: unknown[] = [], moved: Array<{ at: string; projectId: string; record: SpecRecord; asks: unknown }> = []

  let awake!: AwakeLog, host: UnattendedSchedule | null = null
  function openApp(chains?: ChainPorts, withSchedule?: (parts: { ports: RailPorts; awake: AwakeLog }) => UnattendedSchedule): void {
    awake?.stop()
    awake = createAwakeLog({ load: () => (db.prepare("SELECT value FROM desktop_settings WHERE key = 'awake_log_v1'").get() as { value: string } | undefined)?.value, save: value => setDesktopSetting(db, 'awake_log_v1', value) })
    bindQuotaStore(createQuotaStore({ timers: realTimers, persistence: { load: () => (db.prepare("SELECT value FROM desktop_settings WHERE key = 'provider_quota_refusals_v1'").get() as { value: string } | undefined)?.value, save: (value: string) => setDesktopSetting(db, 'provider_quota_refusals_v1', value) } }))
    bindResumeClock(createResumeClock(realTimers))
    manager = new AgentChatManager((message: unknown) => { messages.push(message) }, db, 4200, null)
    manager.setNetworkProbe(async () => told.probe ?? (network === 'down' ? 'down' : 'up'))
    const registry = new SessionHostRegistry({ launcher: { launch: async () => { if (engine.refuses === 'start') throw new Error('The engine did not start.'); if (engine.refuses === 'version') throw new SessionRequestError('This engine speaks another protocol.', { code: 'protocol_mismatch', retryable: false }); return engine } }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({ db, registry, port: 4200, broadcast: () => {}, adapterFor: getAdapter, availability: async () => ({ enabled: true, flag: 'auto', reason: 'a test' }), projectKey: () => null, revokeCapability: () => {}, promptGraceMs: 30 }))
    manager.setFlowTurnContext(createBuildTurnContext({ conversationProject: id => getAgentConversation(db, id)?.pinned_project_id ?? null, envFor: id => projects.get(id)?.env ?? null }))
    const totals = db.prepare("SELECT COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN 1 ELSE 0 END), 0) AS turns, COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN duration_ms ELSE 0 END), 0) AS worked, SUM(total_cost_usd) AS spent FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND finished_at IS NOT NULL")
    const deps: RailPortDeps = {
      projects: () => [...projects.values()], mission: id => getAgentConversation(db, id) ?? null,
      totals: (id, since) => { const row = totals.get(id, since) as { turns: number; worked: number; spent: number | null }; return { turns: row.turns, workedMs: workedIn(db)(id, since, awake.lost), spentUsd: row.spent } }, engineTurns: engineTurnsOf(db), turnsOf: turnsOf(db), lost: (from, to) => awake.lost(from, to), lastSaidAt: lastSaidIn(db), askedByPerson: askedByPerson(db),
      answered: id => { const { streamingText, tool, turn, background } = manager.conversationLive(id); return !!(streamingText || tool || turn?.piece || background?.turn.piece) },
      busy: id => manager.isBusy(id), turnStartedAt: id => { const { startedAt, turn, background } = manager.conversationLive(id); return turn?.startedAt ?? startedAt ?? background?.startedAt },
      networkWaiting: id => manager.networkWait(id) !== null, quotaResumeAt,
      startTurn: async (id, text, key) => manager.goOnAfterNetwork(id) ? 'started' : manager.startAutomaticTurn(id, text, { turnKey: key, label: 'Specrails' }),
      abort: (id, by) => { manager.abort(id, { by }) }, deliverAgain: (projectId, id) => { const key = `${projectId}:${id}`; if (underWay.has(key)) return; underWay.add(key); setTimeout(() => { underWay.delete(key); deliver(projectId, id, 'specrails') }, 60_000) }, isOurs: async () => true,
      readCi: async (_cwd, prUrl) => { if (told.ciTakesMs) await new Promise(resolve => { setTimeout(resolve, told.ciTakesMs) }); const said = told.ci(specAt(prUrl)); return { state: ({ passing: 'green', failing: 'red', pending: 'pending', conflict: 'conflict', none: 'none' } as const)[said.state], failing: said.detail ? [said.detail] : [], headSha: said.head ?? null } as never },
      readPullRequest: async () => 'open', capacity: () => railCapacity(db), limitSpent: id => told.limitSpent(id), holds: (id, spec) => host?.holds(id, spec) ?? null, changed: (projectId, { record }) => { showsWait(projectId, record) }, moved: (projectId, record) => { moved.push({ at: new Date().toISOString(), projectId, record, asks: readRailState(projects.get(projectId)!.env, record.id)?.asks }); showsWait(projectId, record) }, delivering: (id, spec) => underWay.has(`${id}:${spec}`) || told.delivering(id, spec),
    }
    ports = createRailPorts(deps)
    setHarnessConversationFacts(ports.conversation)
    host = withSchedule?.({ ports, awake }) ?? null
    supervisor = startRailSupervisor(ports, everyMs, error => { failures.push(error) }, 20, chains && host ? { ...chains, mayStart: host.mayStart } : chains, () => awake.isSettled(), host ?? undefined)
  }
  /** Whatever changes a Spec writes again what its mission says that it waits for, as server/index.ts does. */
  const showsWait = (projectId: string, record: SpecRecord): void => {
    const wait = railWaitRow(record, readRailState(projects.get(projectId)!.env, record.id))
    if (wait) manager.upsertSystemRow(record.conversationId!, wait.row, wait.key)
  }
  const specAt = (prUrl: string): SpecRecord => { const [, projectId, id] = /\/([^/]+)-(\d+)$/.exec(prUrl)!; return loadSpec(projects.get(projectId!)!.env, Number(id)).record }
  /** What is under way gets to where it waits for the clock, or for the network. */
  const settle = async (): Promise<void> => { for (let round = 0; round < 25; round++) await new Promise(resolve => { setImmediate(resolve) }) }

  openApp()
  let launched = 0, hasEnded = false
  const app = {
    db, engine, projects, failures, told, root, deliveries, messages, moved,
    get manager() { return manager },
    get ports() { return ports },
    get network() { return network },
    /** The connection drops under what runs, comes back, or turns into one with a door page. */
    set network(next: Network) { network = next; if (next !== 'up') engine.lose() },
    /** A Spec saved by the person and launched to be built with nobody present. `minutes`: its limit of work; null, none. */
    rail(project = 'shop', { minutes = null as number | null, spendUsd = null as number | null, provider = 'claude', model = 'haiku', launch = true } = {}): number {
      const { env } = projects.get(project)!, title = `Spec ${++launched}`
      const conversation = createAgentConversation(db, { provider, model, pinnedProjectId: project, title })
      const id = presentIntent(PERSON, env, { conversationId: conversation.id }, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
      const savedAt = new Date(Date.now() - 1000 + launched).toISOString()
      changeSpec(PERSON, env, id, (record, at) => setRule(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), savedAt), 'budget', { minutes, spendUsd }, at))
      if (launch) app.launch(project, id)
      return id
    },
    launch(project: string, id: number, mode: 'alone' | 'live' = 'alone'): void {
      const { env, path: repo } = projects.get(project)!
      const { record: { conversationId } } = loadSpec(env, id)
      changeSpec(PERSON, env, id, (record, at) => startBuilding(record, mode, at, conversationId!))
      passBuildSession(env, id, conversationId, undefined, true)
      writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: 'a'.repeat(40), branch: `spec/${id}` }], createdAt: new Date().toISOString() })
      resetRailState(env, id)
    },
    /** The person writes to the agent that builds a Spec, as server/index.ts tells it. `byOrder`: from another computer of theirs, or from their phone, and nobody is here. */
    writes(id: number, text: string, project = 'shop', byOrder?: string): void {
      const { env } = projects.get(project)!, conversationId = loadSpec(env, id).record.conversationId!, joined = byOrder ? undefined : personJoined(env, conversationId)
      if (joined) showsWait(project, joined.record)
      void manager.sendMessage(conversationId, text, byOrder ? { byOrder } : {}).catch(error => failures.push(error))
    },
    /** They press the button that has its agent put the pull request of a Spec right, as its route does. */
    async presses(id: number, project = 'shop'): Promise<void> {
      await resolveSpec(projects.get(project)!.env, project, id, {
        read: async url => { const { state, head = null } = told.ci(specAt(url)); return { url, number: id, state: ({ passing: 'ready', none: 'ready', pending: 'checks-pending', failing: 'checks-failing', conflict: 'conflict' } as const)[state], draft: true, headSha: head, base: 'main', failing: [] } },
        merge: async () => { throw new Error('Nothing is merged here.') }, busy: conversationId => manager.isBusy(conversationId),
        say: (conversationId, text, key) => { void manager.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }) },
      })
    },
    /** The hours go by with the computer awake. */
    async goesBy({ hours = 0, minutes = 0, seconds = 0 }: { hours?: number; minutes?: number; seconds?: number }): Promise<void> {
      const end = Date.now() + ((hours * 60 + minutes) * 60 + seconds) * 1000
      // It goes to the next thing that the clock has to do, which is never past the end. Between two looks there is seldom any.
      setTimeout(() => {}, end - Date.now())
      await settle()
      // A test that runs out of time leaves its night halfway, and the clock is the same for the next one.
      while (!hasEnded && Date.now() < end) {
        const least = Math.min(Date.now() + everyMs / 3, end)
        await vi.advanceTimersToNextTimerAsync()
        await vi.advanceTimersByTimeAsync(Math.max(0, least - Date.now()))
        await settle()
      }
    },
    /** The lid is closed: the clock on the wall goes on and nothing runs. */
    async sleeps({ hours = 0, minutes = 0 }: { hours?: number; minutes?: number }): Promise<void> { vi.setSystemTime(Date.now() + (hours * 60 + minutes) * 60_000); await settle() },
    /** The app is closed. What ran is cut. */
    async closesApp(): Promise<void> {
      supervisor?.stop(); supervisor = null; engine.die(); await manager.shutdown(); bindResumeClock(null); bindQuotaStore(null); await settle()
      // What it told an agent was said by another run of the app, for the one that opens next.
      for (const { env } of projects.values()) for (const { id } of listSpecRecords(env.projectHome)) { const state = readRailState(env, id); if (state?.said) writeRailState(env, id, { ...state, said: { ...state.said, run: 'the one before' } }) }
    },
    async opensApp(chains?: ChainPorts, withSchedule?: Parameters<typeof openApp>[1]): Promise<void> { supervisor?.stop(); openApp(chains, withSchedule); await settle() },
    record: (id: number, project = 'shop'): SpecRecord => loadSpec(projects.get(project)!.env, id).record,
    state: (id: number, project = 'shop') => readRailState(projects.get(project)!.env, id),
    codes: (id: number, project = 'shop'): string[] => railLog(projects.get(project)!.env, id, awake.gaps()).log.map(line => line.code),
    log: (id: number, project = 'shop') => railLog(projects.get(project)!.env, id, awake.gaps()).log,
    turnsOf: (id: number, project = 'shop'): Turn[] => engine.turns.filter(turn => turn.spec === id && projectOf(turn.conversationId).projectId === project),
    /** A Spec as the person sees it in Rails. */
    row: (id: number, project = 'shop') => railRows(projects.get(project)!.env, { facts: ports.conversation, delivering: spec => ports.delivering(project, spec), limitSpent: () => told.limitSpent(project) }).find(row => row.id === id)!,
    standing: (id: number, project = 'shop'): string => app.row(id, project).standing,
    /** What the inbox asks of the person. */
    inbox: (project = 'shop') => specInboxItems({ project: { id: project, name: project }, env: projects.get(project)!.env, facts: ports.conversation }, new Date().toISOString()),
    /** The person has put right what an item of the inbox asks for, and says so there. */
    retries(item: { engine?: { of: string } }): void { tryAgain(item.engine!.of) },
    /** What keeps the computer awake now, wired as startPowerManagement is in server/index.ts. */
    keepsAwake: (): string[] => readPowerHolders({ desktopDb: db, missionTurns: () => manager.keepAwakeMissions().working, waitingRails: () => railsKeepingAwake(ports, (_project, conversationId, waiting) => waiting === 'quota' ? quotaResumeAt(getAgentConversation(db, conversationId)!.provider) : null) }),
    /** What an update of the app or of its engine asks before it restarts: the very function of server/index.ts, which lives inside it. */
    activeWork(): { missions: number; runs?: number; scheduled?: number } {
      const [found] = /const activeWork = \(\) => \{[\s\S]*?\n {2}\}/.exec(fs.readFileSync(path.join(__dirname, '../../../index.ts'), 'utf8')) ?? []
      return new Function('agentChatManager', 'railsAtWork', 'railPorts', 'schedule', `${found}; return activeWork()`)(manager, railsAtWork, ports, { schedule: { aboutToBegin: () => 0 } }) as { missions: number; runs?: number; scheduled?: number }
    },
    async ends(): Promise<void> { hasEnded = true; if (supervisor) await app.closesApp(); setHarnessConversationFacts(null); awake.stop(); db.close(); vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) },
  }
  return app
}
export type Unattended = Awaited<ReturnType<typeof unattended>>
