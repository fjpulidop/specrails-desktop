import type { DbInstance } from '../../../db'
import { prepareAgentMcpSpec, removeAgentCapabilityFile, type AgentMcpServerSpec } from '../../../agent-mcp-config'
import type { ResolvedExternalServer } from '../../../external-mcp'
import type { ProviderAdapter } from '../../../providers/types'
import { hostSupportsFlowSessions, hostSupportsSessionEnv, hostSupportsFreshProvider, resolveSubagentRuntime, type CoreSessionsAvailability, type DriverDescriptor, type SessionPolicyInput, type SubagentRuntimeChoice } from '../../agent-sessions'
import type { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import type { AgentAuditRecorder } from '../../audit'
import { getAgentConversation, type AgentConversation } from '../../agents/runtime/agent-store'
import type { ContextUsageSnapshot } from '../../agents/runtime/conversation-context-usage'
import { conversationSessionState, ensureSessionCursor, getMissionCoreSession, getSessionContextUsage, getSessionCursor, isMissionCoreSessionId, listSessionCursors, listSubagents, missionCoreSessionId, missionSessionKey, renewMissionCoreSession, resetSessionProjection, setMissionCoreSessionProvider, setSessionContextUsage } from './agent-session-store'
import { sessionPolicyFor, type CoreSessionTurnContext, type StopFound, type TurnHandle } from './core-session-runner'
import { liveTurnsOf } from './mission-live'
import { MissionSessionProjector, type MissionSessionProjectorDeps, type ProjectedTurnEnd } from './mission-session-projector'
import { missionSessionBoundary } from './mission-tool-policy'
import { workSpanOf } from './turn-transcript'
import { readWorkCalls, type WorkCall } from './turn-work-calls'
import { useWithoutAsking, connectorsMarker, type ConnectorTurnPlan } from './mission-connectors'
import type { IntentTurn } from './flow-turn-context'

/** Why an Intent session turn cannot run on Core sessions (there is no legacy Intent path). */
export class IntentSessionUnavailableError extends Error {
  readonly code = 'flow_sessions_unavailable'
  /** `why`: what was wrong, without what the person of a mission is told to do about it. */
  constructor(message: string, readonly why = message) {
    super(message)
    this.name = 'IntentSessionUnavailableError'
  }
}

interface MissionCoreSessionsDeps {
  db: DbInstance
  registry: SessionHostRegistry
  port: number
  broadcast: (message: Record<string, unknown>) => void
  adapterFor: (providerId: string) => ProviderAdapter
  /** The folders whose files a mission can show. */
  folders?: MissionSessionProjectorDeps['folders']
  availability: () => Promise<CoreSessionsAvailability>
  /** Project key Core uses for the session scope (the project slug). */
  projectKey: (projectId: string) => string | null
  revokeCapability: (capability: string) => void
  /** Sub-agent policy for a conversation (project / app "Allow sub-agents"). */
  subagentPolicy?: (conversation: AgentConversation) => SessionPolicyInput['subagents']
  /** "Run sub-agents with" for a conversation; null = the mission agent's own provider. */
  subagentRuntime?: (conversation: AgentConversation) => SubagentRuntimeChoice | null
  /** Agent actions audit sink of a project (tool calls of its missions). */
  agentAudit?: (projectId: string) => Pick<AgentAuditRecorder, 'record'> | null
  /** A tool call the in-turn policy hook denied in a Core session (system row in the mission). */
  onPolicyDenial?: MissionSessionProjectorDeps['onPolicyDenial']
  /**
   * "Connectors in missions": which of the provider's own user-scope servers
   * and account connectors this turn loads. Absent = inherit them all.
   */
  connectors?: (providerId: string, options: { reserved: readonly string[]; deferredMcpTools: boolean; projectId: string | null }) => Promise<ConnectorTurnPlan>
  /** How long a turn's input waits for a deferred system prompt before it is sent anyway (default: the runner's). */
  promptGraceMs?: number
}

/** What the mission manager hears from its sessions' projections (after commit). */
interface MissionSessionObserver {
  onInputState?(conversationId: string, coreSessionId: string, input: { inputId: string; state: string; turnId: string | null }): void
  /** A session of the conversation reported idle with no live sub-agents. */
  onSessionIdle?(conversationId: string, coreSessionId: string): void
  /** Core settled a fresh provider session request of one of its sessions (renewal in place, contract 5.24). */
  onFreshProvider?(conversationId: string, coreSessionId: string, outcome: 'applied' | 'superseded' | 'dropped'): void
  /** Core prefixed a fresh provider session's seed to an input (`notice.seed`). */
  onSeedDelivered?(conversationId: string, coreSessionId: string, seed: { inputId: string; chars: number; at: string }): void
  /** Something the conversation's consumption view reads changed. */
  onUsageChanged?(conversationId: string): void
  /** A turn that no runner followed to its end is over. */
  onTurnEnded?(conversationId: string, end: ProjectedTurnEnd): void
}

const GLOBAL_SCOPE = 'global'
/** The longest `freshSeed` Core accepts (contract 5.24); a handoff seed is far shorter. */
const FRESH_SEED_MAX_CHARS = 1_048_576
/**
 * A build goes on in the session that defined its Spec while that one holds at most this much, and never more than a third
 * of what its model takes: resuming it writes all of it once more, and the build has to fit before it is renewed for its size.
 */
const GOES_ON_TOKENS = 120_000
const GOES_ON_ELSEWHERE = 'This conversation goes on in another of its sessions.'
type Requests = { request<T>(method: string, params?: Record<string, unknown>): Promise<T> }
const codeOf = (error: unknown): string | undefined => (error as { code?: string }).code

/** An input that no turn runner follows. */
interface DetachedInput {
  /** Of Specrails, and not the person's: nobody waits for what the agent says to it. */
  isNote?: boolean
  /** The person stopped it: a turn of its own ends as it begins, by order of this one (`asked`, then `told`) or by Core itself (`kept`). */
  stop?: 'asked' | 'told' | 'kept'
}

/** A session of the provider in which another of Core's goes on, and how full it was left. */
type HeldSession = { ref: string; held: ContextUsageSnapshot }

type SessionContext = Pick<CoreSessionTurnContext, 'policy' | 'mcpServers'> & { conversationId: string; sessionId: string; projectId: string | null; scope: string; provider: string; drivers: DriverDescriptor[]; delegation: boolean; flow: boolean }

/**
 * Missions' side of Core agent sessions: decides whether a turn runs in Core,
 * keeps each mission's session tracked and projected, and owns the lifetime of
 * the Specrails MCP capability a resident session presents (it lives until the
 * next turn rotates it or Core retires the provider process — continuation
 * turns after sub-agents finish must still reach Specrails tools).
 */
export class MissionCoreSessions {
  private readonly capabilities = new Map<string, string>()
  private readonly handles = new Map<string, TurnHandle>()
  /** Missions with a turn being prepared or running: their capability belongs to that turn. */
  private readonly activeTurns = new Set<string>()
  // The maps below are per Core session of a conversation (`missionSessionKey`).
  /** Core sessions with a projector: the mission's (its conversation id) and those it builds Specs in (`flow:<flowId>…`). */
  private readonly tracked = new Set<string>()
  /** Last turn context per Core session: the policy it runs with. */
  private readonly contexts = new Map<string, SessionContext>()
  /** The Core session the conversation's latest turn ran in (sub-agent tools act on it). */
  private readonly current = new Map<string, string>()
  /** The provider session each build session started from (null: a new one), decided once: its first turn may take more than one try. */
  private readonly startedFrom = new Map<string, HeldSession | null>()
  /** Core sessions whose provider session another one has spoken in since: what that cost would be counted again as theirs, so they take no other turn. */
  private readonly takenOver = new Set<string>()
  /** Core sessions closed (Intent pause/hand-off/renewal, mission generation renewal): never sent another turn. */
  private readonly closedSessions = new Set<string>()
  /** Every Core session projected so far (every mission generation and Intent session), and the conversation that owns it. */
  private readonly owners = new Map<string, { conversationId: string; sessionId: string }>()
  /** Inputs sent with no turn runner following them (steered into a turn the agent started itself), per Core session. */
  private readonly detached = new Map<string, Map<string, DetachedInput>>()
  private observer: MissionSessionObserver | null = null

  constructor(private readonly deps: MissionCoreSessionsDeps) {}

  scopeOf(conversation: Pick<AgentConversation, 'pinned_project_id'>): string {
    return (conversation.pinned_project_id && this.deps.projectKey(conversation.pinned_project_id)) || GLOBAL_SCOPE
  }

  handle(conversationId: string): TurnHandle | undefined {
    return this.handles.get(conversationId)
  }

  /** Composition-time: the mission manager observes input states and process retirements. */
  setObserver(observer: MissionSessionObserver | null): void {
    this.observer = observer
  }

  /** The Core session the conversation's input goes to now (its Intent's while in Intent). */
  currentSessionId(conversationId: string): string {
    return this.sessionOf(conversationId)
  }

  /** True when Desktop sent this input with no turn runner following it. */
  detachedInput(conversationId: string, coreSessionId: string, inputId: string): boolean {
    return this.detached.get(missionSessionKey(conversationId, coreSessionId))?.has(inputId) ?? false
  }

  /** From now on a turn that runs only this input is projected as a background turn (its runner let go). */
  detachInput(conversationId: string, coreSessionId: string, inputId: string, input: DetachedInput = {}): void {
    const key = missionSessionKey(conversationId, coreSessionId)
    let inputs = this.detached.get(key)
    if (!inputs) { inputs = new Map(); this.detached.set(key, inputs) }
    inputs.set(inputId, { ...inputs.get(inputId), ...input })
    // Bounded: older ids are long settled.
    if (inputs.size > 200) inputs.delete(inputs.keys().next().value as string)
  }

  /**
   * The person stops the mission: what was steered into its turns and none has read gets no turn of its own. `keepSent`: what
   * they wrote goes on, and only the notes of Specrails do not. The turn that runs is stopped by whoever calls this.
   */
  stopDetached(conversationId: string, { keepSent = false }: { keepSent?: boolean } = {}): void {
    for (const [key, inputs] of this.detached) {
      if (this.owners.get(key)?.conversationId !== conversationId) continue
      for (const input of inputs.values()) if (input.isNote || !keepSent) input.stop ??= 'asked'
    }
  }

  /** A turn begins, and all that it was given had been stopped before: Core is told now, unless it sees to that itself. */
  private async stopAsItBegins(conversationId: string, coreSessionId: string, turnId: string, inputIds: readonly string[]): Promise<void> {
    const all = this.detached.get(missionSessionKey(conversationId, coreSessionId))
    const inputs = inputIds.map((id) => all?.get(id)).filter((input) => input?.stop !== undefined)
    if (inputs.length < inputIds.length || !inputs.some((input) => input!.stop === 'asked')) return
    for (const input of inputs) input!.stop = 'told'
    const conversation = getAgentConversation(this.deps.db, conversationId)
    if (conversation) await this.tellToStop(conversation, coreSessionId, () => liveTurnsOf(conversationId).some((turn) => turn.turnId === turnId))
  }

  /**
   * Deliver user input into the turn the agent is running on its own (no
   * Desktop turn holds the mission): `steer` reaches it at the next tool
   * boundary; `interrupt` cuts it. If that turn ends first, Core runs the input
   * as a turn of its own, which the projection shows like a background turn.
   * Resolves once Core journaled the input (idempotent by `inputId`).
   */
  async sendDetached(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, input: { inputId: string; text: string; imagePaths?: string[]; interrupt?: boolean; isNote?: boolean }): Promise<{ coreSessionId: string }> {
    const coreSessionId = this.sessionOf(conversation.id)
    if (!this.isTracked(conversation.id, coreSessionId)) throw new Error('This mission has no open agent session to deliver to.')
    this.detachInput(conversation.id, coreSessionId, input.inputId, { isNote: input.isNote })
    const client = await this.deps.registry.acquire(this.scopeOf(conversation))
    await client.request('session.send', {
      sessionId: coreSessionId,
      input: { inputId: input.inputId, text: input.text, delivery: input.interrupt ? 'interrupt' : 'steer', ...(input.imagePaths?.length ? { attachments: input.imagePaths.map((path) => ({ kind: 'image', path })) } : {}) },
    })
    return { coreSessionId }
  }

  /** Stop the turn the agent runs on its own (Stop with no Desktop turn), in the session where it runs. Never throws. */
  async interruptOwnTurn(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId = this.sessionOf(conversation.id)): Promise<boolean> {
    return this.isTracked(conversation.id, coreSessionId) && this.tellToStop(conversation, coreSessionId)
  }

  private async tellToStop(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string, isStillSo = () => true): Promise<boolean> {
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      if (!isStillSo()) return false
      const found = await client.request<StopFound | null>('session.interrupt', { sessionId: coreSessionId })
      const inputs = this.detached.get(missionSessionKey(conversation.id, coreSessionId))
      for (const id of found?.inputIds ?? []) if (inputs?.has(id)) inputs.get(id)!.stop = 'kept'
      return true
    } catch (error) {
      console.warn(`[agent-chat] could not stop the agent's own turn in ${coreSessionId}: ${(error as Error).message}`)
      return false
    }
  }

  /** Conversations with a Core turn in flight (read-only, for resource metering). */
  activeConversationIds(): string[] {
    return [...this.handles.keys()]
  }

  /**
   * The Core turn context for this mission turn, or null when the turn must use
   * the legacy runners (sessions disabled, scope degraded, provider not served).
   */
  async prepareTurn(conversation: AgentConversation, adapter: ProviderAdapter, turn: { capability: string; external: ResolvedExternalServer[]; plugins?: AgentMcpServerSpec[]; flow?: IntentTurn | null }): Promise<CoreSessionTurnContext | null> {
    if (turn.flow) return this.prepareFlowTurn(conversation, adapter, { ...turn, flow: turn.flow })
    const availability = await this.deps.availability()
    if (!availability.enabled) return null
    const scope = this.scopeOf(conversation)
    if (!(await this.deps.registry.ensureAvailable(scope))) {
      this.noticeFallback(conversation.id, scope)
      return null
    }
    let client
    try {
      client = await this.deps.registry.acquire(scope)
    } catch (error) {
      console.warn(`[agent-chat] Core sessions unavailable for ${scope}; using the legacy transport: ${(error as Error).message}`)
      this.noticeFallback(conversation.id, scope)
      return null
    }
    const drivers = client.initialize?.drivers ?? []
    if (!drivers.some((driver) => driver.id === adapter.id)) return null

    const conversationId = conversation.id
    // A Core session is bound to the driver that opened it: a provider switch
    // (or a session Core closed) continues in the mission's next generation.
    const state = getMissionCoreSession(this.deps.db, conversationId)
    let sessionId = missionCoreSessionId(conversationId, state.generation)
    const openedWith = state.provider ?? this.contexts.get(missionSessionKey(conversationId, sessionId))?.provider ?? null
    let renewed = false, left: ContextUsageSnapshot | undefined
    if ((openedWith && openedWith !== adapter.id) || this.isClosed(conversationId, sessionId)) {
      sessionId = await this.renewMissionSession(conversation, adapter.id, openedWith && openedWith !== adapter.id ? 'provider_changed' : 'session_closed')
      renewed = true
    } else if (!state.provider) {
      setMissionCoreSessionProvider(this.deps.db, conversationId, adapter.id)
    }
    const ranIn = renewed ? null : getSessionCursor(this.deps.db, conversationId, sessionId)?.scope ?? null
    if (ranIn !== null && ranIn !== scope) {
      // The mission changed project. Each one has a host and a journal of its own: the session ends where it was, which lets go of
      // the provider's thread, and that thread goes on in a session of the new one.
      left = this.lastReading(conversationId, null)?.held
      sessionId = await this.renewMissionSession(conversation, adapter.id, 'project_changed', ranIn)
    } else if (!renewed && !(await this.onlyWriter(client, conversationId, sessionId))) {
      sessionId = await this.renewMissionSession(conversation, adapter.id, 'build_still_running')
      renewed = true
    } else if (!renewed && this.takenOver.has(missionSessionKey(conversationId, sessionId))) {
      // It goes on where the build left it, in a session opened there now: it knows what was counted by then.
      left = this.lastReading(conversationId, null)?.held
      sessionId = await this.renewMissionSession(conversation, adapter.id, 'build_went_on_there')
    }
    if (!this.isTracked(conversationId, sessionId)) await this.track(scope, conversationId, sessionId, this.deps.broadcast)
    // Nor is that one empty before its first turn.
    if (left) setSessionContextUsage(this.deps.db, conversationId, sessionId, left)
    this.current.set(conversationId, sessionId)

    // Rotate the capability the resident bridge presents; the previous one is revoked.
    const mcpServers = prepareAgentMcpSpec({ conversationId, port: this.deps.port, capability: turn.capability, external: turn.external })
    // App-installed plugin servers (same set a legacy spawn passes as argv); never shadow a configured name.
    for (const plugin of turn.plugins ?? []) if (!mcpServers.some((server) => server.name === plugin.name)) mcpServers.push(plugin)
    const previous = this.capabilities.get(conversationId)
    this.capabilities.set(conversationId, turn.capability)
    this.activeTurns.add(conversationId)
    if (previous && previous !== turn.capability) this.deps.revokeCapability(previous)

    // Missions are read-only (mission-read-only-policy): the adapter declares how its
    // Core driver enforces that while MCP tools stay callable. User-scope MCP stays inherited.
    const delegation = client.initialize?.capabilities?.delegation === 1
    const inheritUserScope = await this.applyConnectors(adapter.id, drivers, mcpServers, conversation.pinned_project_id ?? null)
    useWithoutAsking(adapter.id, mcpServers)
    const policy: SessionPolicyInput = {
      subagents: this.subagentPolicy(conversation),
      ...missionSessionBoundary(adapter, drivers.find((driver) => driver.id === adapter.id)),
      mcp: { inheritUserScope },
      subagentRuntime: this.subagentRuntime(conversation, adapter.id, drivers, delegation),
    }
    this.contexts.set(missionSessionKey(conversationId, sessionId), { conversationId, sessionId, policy, mcpServers, projectId: conversation.pinned_project_id ?? null, scope, provider: adapter.id, drivers, delegation, flow: false })
    return {
      sessionId,
      client,
      driver: adapter.id,
      policy,
      mcpServers,
      contextTokens: getSessionContextUsage(this.deps.db, conversationId, sessionId)?.usedTokens,
      // Sub-agents off: no delegation guidance either (the operator core never
      // mentions sub-agents, so each state has one byte-stable system prompt).
      ...(policy.subagents === 'enabled' && policy.subagentRuntime?.mode === 'delegated' ? { systemPromptAddendum: delegationGuidance(policy.subagentRuntime) } : {}),
      // A new generation starts clean: the turn seeds it with the conversation
      // history (never another provider's thread).
      legacyProviderSessionRef: renewed ? null : (getAgentConversation(this.deps.db, conversationId) ?? conversation).session_id ?? null,
      ...(hostSupportsFreshProvider(client.initialize) ? { freshProvider: true } : {}),
      ...(renewed ? { freshSession: true } : {}),
      metadata: { conversationId, surface: 'mission' },
      ...(this.deps.promptGraceMs !== undefined ? { promptGraceMs: this.deps.promptGraceMs } : {}),
      onReleased: (inputId, { isStopped }) => this.detachInput(conversationId, sessionId, inputId, isStopped ? { stop: 'asked' } : {}),
      onHandle: (handle) => {
        if (handle) { this.handles.set(conversationId, handle); return }
        this.handles.delete(conversationId)
        this.activeTurns.delete(conversationId)
      },
    }
  }

  /**
   * Can this conversation's provider run an Intent session in its scope right now?
   * Resolves the host client; throws `IntentSessionUnavailableError` otherwise.
   */
  async assertFlowSupport(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, providerId: string, isTry = false) {
    const availability = await this.deps.availability()
    if (!availability.enabled) throw new IntentSessionUnavailableError(`Intent needs Core agent sessions: ${availability.reason}`)
    const scope = this.scopeOf(conversation)
    // One more try of a build with nobody there, minutes after the last: the host is started again whatever made it give up. Another engine may be in its place by now.
    if (isTry && this.deps.registry.status(scope) === 'degraded') await this.deps.registry.retry(scope).catch(() => undefined)
    // A degraded scope whose cause may be gone (a sleep-expired lease, an exited
    // second host) is probed here, so the next turn recovers without a restart.
    if (!(await this.deps.registry.ensureAvailable(scope))) throw this.unavailable(scope)
    let client
    try {
      client = await this.deps.registry.acquire(scope)
    } catch (error) {
      throw this.unavailable(scope, (error as Error).message)
    }
    if (!hostSupportsFlowSessions(client.initialize)) throw new IntentSessionUnavailableError('The Core session host does not support Intent sessions (flowSessions); update Core')
    if (!(client.initialize?.drivers ?? []).some((driver) => driver.id === providerId)) {
      throw new IntentSessionUnavailableError(`Core has no session driver for ${providerId}; Intent cannot run with this provider`)
    }
    return { scope, client }
  }

  /**
   * An Intent session turn: its own Core session (`flow:<flowId>…`) with the worktree as
   * cwd, the rail write-role permissions (FLOW_SESSION_BOUNDARY), default tools and the same Specrails MCP
   * the mission presents. Sub-agents follow the mission's project policy
   * ("Allow sub-agents", "Run sub-agents with"); they inherit the session's cwd
   * and permissions (Core gives delegated children the parent's cwd). The Intent
   * session has its own projection (cursor, sub-agents, usage billed `flow`).
   */
  private async prepareFlowTurn(conversation: AgentConversation, adapter: ProviderAdapter, turn: { capability: string; external: ResolvedExternalServer[]; plugins?: AgentMcpServerSpec[]; flow: IntentTurn }): Promise<CoreSessionTurnContext> {
    const { scope, client } = await this.assertFlowSupport(conversation, adapter.id, turn.flow.alone)
    const conversationId = conversation.id
    const sessionId = turn.flow.coreSessionId, key = missionSessionKey(conversationId, sessionId)
    if (turn.flow.goesOn && !this.startedFrom.has(key)) this.startedFrom.set(key, await this.letGoOn(conversation, adapter.id, client))
    const goesOnIn = turn.flow.goesOn ? this.startedFrom.get(key) : null
    if (!(await this.onlyWriter(client, conversationId, sessionId))) console.warn(`[agent-chat] mission ${conversationId} still runs something in the session its build goes on in`)
    if (!this.isTracked(conversationId, sessionId)) await this.track(scope, conversationId, sessionId, this.deps.broadcast)
    // It does not start empty: what the mission left in it is part of the price of the first turn.
    if (goesOnIn && !getSessionContextUsage(this.deps.db, conversationId, sessionId)) setSessionContextUsage(this.deps.db, conversationId, sessionId, goesOnIn.held)
    this.current.set(conversationId, sessionId)
    const mcpServers = prepareAgentMcpSpec({ conversationId, port: this.deps.port, capability: turn.capability, external: turn.external })
    for (const plugin of turn.plugins ?? []) if (!mcpServers.some((server) => server.name === plugin.name)) mcpServers.push(plugin)
    const previous = this.capabilities.get(conversationId)
    this.capabilities.set(conversationId, turn.capability)
    this.activeTurns.add(conversationId)
    if (previous && previous !== turn.capability) this.deps.revokeCapability(previous)
    const drivers = client.initialize?.drivers ?? []
    const delegation = client.initialize?.capabilities?.delegation === 1
    const subagents = this.subagentPolicy(conversation)
    // The project's own MCP server choice (agentMcpServers) applies to its Intent sessions too.
    const inheritUserScope = await this.applyConnectors(adapter.id, drivers, mcpServers, conversation.pinned_project_id ?? null)
    useWithoutAsking(adapter.id, mcpServers)
    const policy: SessionPolicyInput = {
      subagents,
      ...turn.flow.policy,
      mcp: { inheritUserScope },
      ...(subagents === 'enabled' ? { subagentRuntime: this.subagentRuntime(conversation, adapter.id, drivers, delegation) } : {}),
    }
    this.contexts.set(missionSessionKey(conversationId, sessionId), { conversationId, sessionId, policy, mcpServers, projectId: conversation.pinned_project_id ?? null, scope, provider: adapter.id, drivers, delegation, flow: true })
    // The agent builds by itself and uses its provider's sub-agents as it sees fit: nothing tells it to
    // orchestrate or to hand work over. Only when Specrails launches the sub-agents (they run on another
    // provider) does it need to know how to ask for one.
    const addendum = subagents === 'enabled' && policy.subagentRuntime?.mode === 'delegated' ? delegationGuidance(policy.subagentRuntime) : null
    return {
      sessionId,
      client,
      driver: adapter.id,
      policy,
      mcpServers,
      contextTokens: getSessionContextUsage(this.deps.db, conversationId, sessionId)?.usedTokens,
      ...(addendum ? { systemPromptAddendum: addendum } : {}),
      // Mid-turn input reaches the running Intent turn at its next tool boundary;
      // only an input the person marked Interrupt cuts it.
      inputDelivery: 'steer',
      // The Spec's checkout has its own ports; a Core that takes them passes them to the agent.
      ...(hostSupportsSessionEnv(client.initialize) ? { sessionEnv: true } : {}),
      ...(hostSupportsFreshProvider(client.initialize) ? { freshProvider: true } : {}),
      ...(goesOnIn ? { legacyProviderSessionRef: goesOnIn.ref, goesOn: true } : {}),
      metadata: { conversationId, surface: 'flow', flowId: turn.flow.flowId },
      ...(this.deps.promptGraceMs !== undefined ? { promptGraceMs: this.deps.promptGraceMs } : {}),
      onReleased: (inputId, { isStopped }) => this.detachInput(conversationId, sessionId, inputId, isStopped ? { stop: 'asked' } : {}),
      onHandle: (handle) => {
        if (handle) { this.handles.set(conversationId, handle); return }
        this.handles.delete(conversationId)
        this.activeTurns.delete(conversationId)
      },
    }
  }

  /**
   * The provider session a build goes on in: the one this mission defined the Spec in, so that nothing it read is read
   * again. The process open there lets go of it first, since only one may write in it; the mission's next turn of its
   * own takes it up where the build leaves it. Null, and the build gets a session of its own, when there is none of this
   * provider, it holds too much to go on with (or nobody knows how much), or something of it still runs.
   */
  private async letGoOn(conversation: AgentConversation, provider: string, client: Requests): Promise<HeldSession | null> {
    const { id, session_id: ref, contextUsage } = getAgentConversation(this.deps.db, conversation.id) ?? conversation
    const last = this.lastReading(id, contextUsage ?? null), most = Math.min(GOES_ON_TOKENS, (last?.held.windowTokens ?? GOES_ON_TOKENS * 3) / 3)
    if (!ref || !last?.held.usedTokens || last.held.usedTokens > most || getMissionCoreSession(this.deps.db, id).provider !== provider) return null
    try {
      // The next Spec of a mission is defined in the session of the one it built, which may be another one.
      if (last.sessionId !== this.missionSessionId(id) && (await client.request<{ providerSessionRef?: string | null }>('session.snapshot', { sessionId: last.sessionId })).providerSessionRef !== ref) return null
      if (!(await this.letGo(client, last.sessionId))) return null
      this.takenOver.add(missionSessionKey(id, last.sessionId))
      return { ref, held: last.held }
    } catch (error) {
      console.warn(`[agent-chat] mission ${id} builds in a new session: ${(error as Error).message}`)
      return null
    }
  }

  /** The session a conversation was last spoken to in, its own or the one of a Spec it built, and what it held then. Null when nobody knows. */
  private lastReading(conversationId: string, own: ContextUsageSnapshot | null): { sessionId: string; held: ContextUsageSnapshot } | null {
    const mission = this.missionSessionId(conversationId), current = this.current.get(conversationId)
    const kept = listSessionCursors(this.deps.db, conversationId).filter(({ coreSessionId: id }) => id === mission || !isMissionCoreSessionId(conversationId, id))
    const [last] = [{ sessionId: mission, held: own }, ...kept.map(({ coreSessionId: id }) => ({ sessionId: id, held: getSessionContextUsage(this.deps.db, conversationId, id) }))]
      .flatMap(({ sessionId, held }) => held ? [{ sessionId, held }] : []).sort((a, b) => b.held.measuredAt.localeCompare(a.held.measuredAt))
    return last && (!current || current === last.sessionId) ? last : null
  }

  /**
   * Ends the process a session left idle, and only that: the session stays, and its next turn starts another one. False
   * when something still runs there. It is done by giving it other instructions; that next turn sends its own again.
   */
  private async letGo(client: Requests, sessionId: string): Promise<boolean> {
    try {
      return (await client.request<{ outcome?: string }>('session.update', { sessionId, systemPrompt: GOES_ON_ELSEWHERE })).outcome === 'applied'
    } catch (error) {
      if (codeOf(error) === 'session_not_found' || codeOf(error) === 'session_closed') return true
      throw error
    }
  }

  /**
   * A mission and the build that goes on in its provider session write there one at a time: what the last of the two left
   * open ends before the other takes its turn, which then reads all that was said. False when something still runs there.
   */
  private async onlyWriter(client: Requests, conversationId: string, sessionId: string): Promise<boolean> {
    const last = this.current.get(conversationId)
    if (!last || last === sessionId) return true
    try {
      const [left, next] = await Promise.all([last, sessionId].map((id) => client.request<{ providerSessionRef?: string | null; process?: { alive?: boolean } }>('session.snapshot', { sessionId: id })))
      return left?.process?.alive === false || !left?.providerSessionRef || left.providerSessionRef !== next?.providerSessionRef || await this.letGo(client, last)
    } catch (error) {
      // One that Core does not know has nothing open.
      if (codeOf(error) !== 'session_not_found') console.warn(`[agent-chat] could not tell what ${last} has open: ${(error as Error).message}`)
      return true
    }
  }

  /**
   * Whether an Intent session's Core session can take this turn: not closed, nobody has gone on in its provider
   * session since, and opened (if at all in this process) with the same provider — a Core session is bound to the
   * driver it was opened with.
   */
  flowSessionUsable(conversationId: string, coreSessionId: string, providerId: string): boolean {
    const key = missionSessionKey(conversationId, coreSessionId)
    if (this.isClosed(conversationId, coreSessionId) || this.takenOver.has(key)) return false
    const context = this.contexts.get(key)
    return !context || !context.flow || context.provider === providerId
  }

  /** The mission's own current Core session id (its latest generation). */
  missionSessionId(conversationId: string): string {
    return missionCoreSessionId(conversationId, getMissionCoreSession(this.deps.db, conversationId).generation)
  }

  /**
   * Move the mission to a new Core session opened with `provider`: the current
   * generation is closed in Core (its journal stays for the projection) and is
   * never sent another turn. Called between turns only. `scope` is where the
   * current one ran, when that is not where the mission is now. Returns the new id.
   */
  async renewMissionSession(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, provider: string, reason: string, scope = this.scopeOf(conversation)): Promise<string> {
    const previous = this.missionSessionId(conversation.id)
    const next = missionCoreSessionId(conversation.id, renewMissionCoreSession(this.deps.db, conversation.id, provider).generation)
    this.closedSessions.add(missionSessionKey(conversation.id, previous))
    if (this.current.get(conversation.id) === previous) this.current.delete(conversation.id)
    this.contexts.delete(missionSessionKey(conversation.id, previous))
    console.log(`[agent-chat] mission ${conversation.id} continues in Core session ${next} (${reason})`)
    // Nothing runs in a place that is not open, and it is not opened to say so: its project may be gone.
    if (scope !== this.scopeOf(conversation) && this.deps.registry.status(scope) !== 'ready') return next
    try {
      const client = await this.deps.registry.acquire(scope)
      await client.request('session.close', { sessionId: previous, reason })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code !== 'session_not_found' && code !== 'session_closed') console.warn(`[agent-chat] could not close Core session ${previous}: ${(error as Error).message}`)
    }
    return next
  }

  /**
   * "Start fresh with a summary": a mission that ran in Core continues in its
   * next generation (the current one is closed), so the next turn opens a new
   * Core session seeded by the caller. A mission that never opened a Core
   * session has nothing to renew (null). Called between turns only.
   */
  async renewMissionSessionIfOpened(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id' | 'provider'>, reason: string): Promise<string | null> {
    if (!getMissionCoreSession(this.deps.db, conversation.id).provider) return null
    return this.renewMissionSession(conversation, conversation.provider, reason)
  }

  /**
   * The mission goes on in another computer, or comes back from one: none of the sessions it had here (its own, and those of
   * the Specs it built) takes another turn, as what was said there is not in them. What still runs in them ends. The change of
   * session is made at once; ending them takes as long as Core takes. A mission that never ran in Core has none. Never throws.
   */
  async leaveSessions(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id' | 'provider'>, reason: string): Promise<void> {
    const own = this.missionSessionId(conversation.id)
    const sessions = listSessionCursors(this.deps.db, conversation.id).map((cursor) => cursor.coreSessionId)
      .filter((id) => (id === own || id.startsWith('flow:')) && !this.isClosed(conversation.id, id))
    this.releaseCapability(conversation.id, { force: true })
    if (!sessions.length) return
    for (const key of sessions.map((id) => missionSessionKey(conversation.id, id))) { this.closedSessions.add(key); this.contexts.delete(key) }
    if (sessions.includes(own)) renewMissionCoreSession(this.deps.db, conversation.id, conversation.provider)
    this.current.delete(conversation.id)
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      for (const sessionId of sessions) {
        try {
          await client.request('session.interrupt', { sessionId })
          await client.request('session.close', { sessionId, reason })
        } catch (error) {
          const code = (error as { code?: string }).code
          if (code !== 'session_not_found' && code !== 'session_closed') console.warn(`[agent-chat] could not close Core session ${sessionId}: ${(error as Error).message}`)
        }
      }
    } catch (error) {
      console.warn(`[agent-chat] could not close Core sessions of ${conversation.id}: ${(error as Error).message}`)
    }
  }

  /**
   * Core's own view of a session right before Desktop closes it for a renewal
   * (`session.snapshot`): live while a turn is open or the session is not idle.
   * Null when Core cannot say (older Core, unknown session): the caller relies
   * on its projection. Never throws.
   */
  async liveWork(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string): Promise<{ live: boolean; phase: string | null } | null> {
    if (!this.isTracked(conversation.id, coreSessionId)) return null
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      const snapshot = await client.request<{ status?: string; phase?: string; openTurn?: unknown } | null>('session.snapshot', { sessionId: coreSessionId })
      if (!snapshot || typeof snapshot !== 'object') return null
      if (snapshot.status === 'closed') return { live: false, phase: 'closed' }
      const phase = typeof snapshot.phase === 'string' ? snapshot.phase : null
      return { live: !!snapshot.openTurn || (phase !== null && phase !== 'idle'), phase }
    } catch {
      return null
    }
  }

  /**
   * Can this session be renewed in place (Core contract 5.24, initialize
   * `sessionFreshProvider: 1`)? Only an open session this process projects.
   * False on any doubt (an older Core keeps the close-and-reopen renewal). Never throws.
   */
  async supportsFreshProvider(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string): Promise<boolean> {
    if (this.isClosed(conversation.id, coreSessionId) || !this.isTracked(conversation.id, coreSessionId)) return false
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      return hostSupportsFreshProvider(client.initialize)
    } catch {
      return false
    }
  }

  /**
   * Session renewal in place: `session.update { providerSession: 'fresh' }` on the
   * SAME Core session (journal, cwd, policy and projection stay). Core retires the
   * provider process at its next point where nothing runs (no turn, no live native
   * sub-agent, no held input) and the next turn starts a fresh provider session, so
   * a sub-agent result that starts a turn meanwhile runs to its end first.
   *
   * `seed`: the handoff the fresh session starts from, sent as `freshSeed`: Core
   * prefixes it to the first input of the fresh provider session whatever starts
   * it (a sub-agent result's turn included; `notice.seed`) and keeps it across a
   * host restart. `seeded` is false only without a seed (the caller then seeds its
   * own next turn, which Core holds for the fresh session while it is pending).
   *
   * Returns Core's outcome (`applied` now, or `deferred`: exactly one terminal
   * `session.updated` follows, see `onFreshProvider`), or null when the host lacks
   * the capability or the request failed (the caller keeps the session). Never throws.
   */
  async freshProviderSession(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string, options: { seed?: string | null } = {}): Promise<{ outcome: 'applied' | 'deferred'; seeded: boolean } | null> {
    if (this.isClosed(conversation.id, coreSessionId) || !this.isTracked(conversation.id, coreSessionId)) return null
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      // Gate strictly on the capability: an older Core rejects both fields.
      if (!hostSupportsFreshProvider(client.initialize)) return null
      const seed = options.seed?.trim() ? options.seed.slice(0, FRESH_SEED_MAX_CHARS) : null
      const seeded = seed !== null
      const result = await client.request<{ outcome?: string } | null>('session.update', { sessionId: coreSessionId, providerSession: 'fresh', ...(seed ? { freshSeed: seed } : {}) })
      const outcome = result?.outcome === 'deferred' ? 'deferred' : 'applied'
      // The old provider session's context is not the next turn's (the projection clears it again when Core applies a deferred one).
      if (outcome === 'applied') setSessionContextUsage(this.deps.db, conversation.id, coreSessionId, null)
      console.log(`[agent-chat] ${coreSessionId}: fresh provider session ${outcome}${seeded ? ' (seeded by Core)' : ''}`)
      return { outcome, seeded }
    } catch (error) {
      console.warn(`[agent-chat] could not renew the provider session of ${coreSessionId}: ${(error as Error).message}`)
      return null
    }
  }

  /**
   * Project everything Core has journaled for a session so far (the pump catches
   * up from the journal after what it has applied). A turn that ends waits for it,
   * so that what it said is in the conversation; a renewal in place calls it
   * before it writes the seed and after Core applies the request, for the turn
   * that ended in the old provider session. Never throws.
   */
  async settleProjection(conversationId: string, coreSessionId: string): Promise<void> {
    const scope = getSessionCursor(this.deps.db, conversationId, coreSessionId)?.scope
    if (scope === undefined) return
    try { await this.deps.registry.settle(scope, coreSessionId) } catch { /* the projection catches up on its own */ }
  }

  /** Close an Intent session's Core session (renewal, another mission builds the Spec). Core keeps
   * its journal for the projection; the session never takes another turn. Never throws. */
  async closeFlowSession(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string, reason: string): Promise<void> {
    this.closedSessions.add(missionSessionKey(conversation.id, coreSessionId))
    // Later sub-agent tools act on the mission again; the projection keeps
    // following the Intent session (background sub-agents may still settle).
    if (this.current.get(conversation.id) === coreSessionId) this.current.delete(conversation.id)
    try {
      const client = await this.deps.registry.acquire(this.scopeOf(conversation))
      await client.request('session.close', { sessionId: coreSessionId, reason })
    } catch (error) {
      if ((error as { code?: string }).code === 'session_not_found' || (error as { code?: string }).code === 'session_closed') return
      console.warn(`[agent-chat] could not close Intent session ${coreSessionId}: ${(error as Error).message}`)
    }
  }

  /**
   * The "Allow sub-agents" setting of a scope changed (`projectId: null` = missions
   * without a project): send the new policy to each open session of that scope.
   * Core applies it at the next idle point; with sub-agents running it reports
   * the change as deferred, which the mission shows with "Stop agents and apply now".
   */
  async refreshSubagentPolicy(scope: { projectId: string | null }): Promise<void> {
    for (const [key, context] of [...this.contexts]) {
      if (context.projectId !== scope.projectId || !this.tracked.has(key)) continue
      const conversation = getAgentConversation(this.deps.db, context.conversationId)
      if (!conversation) continue
      const subagents = this.subagentPolicy(conversation)
      const subagentRuntime = context.flow && subagents !== 'enabled'
        ? undefined
        : this.subagentRuntime(conversation, context.provider, context.drivers, context.delegation)
      if (subagents === context.policy.subagents && JSON.stringify(subagentRuntime) === JSON.stringify(context.policy.subagentRuntime)) continue
      const { subagentRuntime: _previous, ...rest } = context.policy
      const next = { ...context, policy: { ...rest, subagents, ...(subagentRuntime ? { subagentRuntime } : {}) } }
      this.contexts.set(key, next)
      try {
        const client = await this.deps.registry.acquire(context.scope)
        await client.request('session.update', { sessionId: context.sessionId, policy: sessionPolicyFor(next) })
      } catch (error) {
        // The next turn sends the policy again; nothing is lost.
        console.warn(`[agent-chat] could not update the sub-agent policy of ${context.sessionId}: ${(error as Error).message}`)
      }
    }
  }

  /**
   * Connectors in missions: add the provider's enabled user servers the turn
   * must list (Codex: name-only specs, so Core keeps the user's definition),
   * and mark the Specrails spec when connectors are off so a resident process
   * restarts at the next turn and reads the provider-native switch (Claude's
   * deny file). Returns `policy.mcp.inheritUserScope`. Never throws.
   */
  private async applyConnectors(providerId: string, drivers: DriverDescriptor[], mcpServers: AgentMcpServerSpec[], projectId: string | null): Promise<boolean> {
    if (!this.deps.connectors) return true
    const deferredMcpTools = drivers.find((driver) => driver.id === providerId)?.capabilities?.deferredMcpTools === true
    let plan: ConnectorTurnPlan
    try {
      plan = await this.deps.connectors(providerId, { reserved: mcpServers.map((server) => server.name), deferredMcpTools, projectId })
    } catch (error) {
      console.warn(`[agent-chat] connectors in missions unavailable; inheriting the provider's own: ${(error as Error).message}`)
      return true
    }
    for (const server of plan.servers) if (!mcpServers.some((existing) => existing.name === server.name)) mcpServers.push(server)
    const marker = connectorsMarker(plan.denied)
    const specrails = mcpServers.find((server) => server.name === 'specrails')
    if (marker && specrails) specrails.env = { ...(specrails.env ?? {}), SPECRAILS_MISSION_CONNECTORS_OFF: marker }
    return plan.inheritUserScope
  }

  private unavailable(scope: string, cause?: string): IntentSessionUnavailableError {
    return new IntentSessionUnavailableError(this.unavailableMessage(scope, cause), cause ?? this.deps.registry.hosts().find((item) => item.scope === scope)?.detail ?? undefined)
  }

  /** Why Intent cannot run in this scope, in plain words, with what the person can do about it. */
  private unavailableMessage(scope: string, cause?: string): string {
    const host = this.deps.registry.hosts().find((item) => item.scope === scope)
    const detail = cause ?? host?.detail ?? null
    const why = detail ? ` (${detail})` : ''
    switch (host?.code ?? null) {
      case 'journal_locked':
        return `Another Specrails Desktop is using the agent sessions of ${scope}${why}. Close the other Specrails Desktop and send the message again; this one takes over on its own. If no other copy is open, restart Specrails Desktop.`
      case 'protocol_mismatch':
      case 'driver_unavailable':
        return `The selected Specrails Core cannot run agent sessions for ${scope}${why}. Update Specrails Core, then send the message again.`
      default:
        return `Specrails could not start the agent sessions of ${scope}${why}. Send the message again in a few seconds; Specrails retries on its own. If it keeps failing, restart Specrails Desktop.`
    }
  }

  /** The turn runs on the legacy transport because its scope is degraded: say why, once per turn. */
  private noticeFallback(conversationId: string, scope: string): void {
    if (this.deps.registry.status(scope) !== 'degraded') return
    const code = this.deps.registry.degradedCode(scope) === 'journal_locked' ? 'journal_locked' : 'host_degraded'
    const detail = this.deps.registry.hosts().find((host) => host.scope === scope)?.detail ?? null
    this.deps.broadcast({ type: 'agent_session_notice', conversationId, level: 'warning', code, scope, message: detail ?? code, timestamp: new Date().toISOString() })
  }

  /** The hybrid runtime for this mission; says so in the mission when a choice cannot be honoured. */
  private subagentRuntime(conversation: AgentConversation, provider: string, drivers: DriverDescriptor[], delegation: boolean): NonNullable<SessionPolicyInput['subagentRuntime']> {
    const choice = this.deps.subagentRuntime?.(conversation) ?? null
    const resolution = resolveSubagentRuntime({ choice, missionProvider: provider, drivers, delegation })
    if (resolution.unavailable && choice && this.subagentPolicy(conversation) === 'enabled') {
      this.deps.broadcast({ type: 'agent_session_notice', conversationId: conversation.id, level: 'warning', code: `subagents.${resolution.unavailable}`, provider: choice.provider, message: `${choice.provider} sub-agents are not available here; the mission agent runs its own.`, timestamp: new Date().toISOString() })
    }
    return resolution.runtime
  }

  /**
   * "Allow sub-agents" for this conversation: the single source for Core's
   * `policy.subagents` and for the legacy transports' `nativeSubagents`.
   */
  subagentPolicy(conversation: AgentConversation): SessionPolicyInput['subagents'] {
    return this.deps.subagentPolicy?.(conversation) ?? 'enabled'
  }

  /** True when the capability of this turn must outlive the turn (resident session). */
  retains(conversationId: string, capability: string): boolean {
    return this.capabilities.get(conversationId) === capability
  }

  /**
   * Core retired the provider process: nothing can present the capability anymore.
   * While a turn is prepared or running the capability is that turn's: a process
   * retired by its own config change (model, effort, policy) is replaced at once
   * and the new process presents the same capability, so it must stay valid.
   */
  releaseCapability(conversationId: string, options: { force?: boolean } = {}): void {
    if (!options.force && this.activeTurns.has(conversationId)) return
    const capability = this.capabilities.get(conversationId)
    if (!capability) return
    this.capabilities.delete(conversationId)
    this.deps.revokeCapability(capability)
    removeAgentCapabilityFile(conversationId)
  }

  /** The Core session the conversation's sub-agent tools act on: its Intent's while an Intent session turn ran last. */
  private sessionOf(conversationId: string): string {
    return this.current.get(conversationId) ?? this.missionSessionId(conversationId)
  }

  private isTracked(conversationId: string, sessionId: string): boolean {
    return this.tracked.has(missionSessionKey(conversationId, sessionId))
  }

  private isClosed(conversationId: string, sessionId: string): boolean {
    return this.closedSessions.has(missionSessionKey(conversationId, sessionId))
  }

  /** The context of the session the conversation's latest turn ran in. */
  private currentContext(conversationId: string): SessionContext | undefined {
    return this.contexts.get(missionSessionKey(conversationId, this.sessionOf(conversationId)))
  }

  /** Resolve only this session's provider roots, never the shared host tree.
   * Core's MCP configuration carries the mission-specific capability file path
   * in the provider command line. A host without that evidence is not attributed.
   */
  processPids(conversationId: string, table: ReadonlyArray<{ pid: number; command: string }>): number[] {
    const context = this.currentContext(conversationId)
    const marker = context?.mcpServers.find(server => server.name === 'specrails')?.env?.SPECRAILS_AGENT_CAPABILITY_FILE
    if (!marker) return []
    const normalize = (value: string) => process.platform === 'win32' ? value.replace(/\\+/g, '/').toLowerCase() : value
    const path = normalize(marker)
    return table.filter(row => {
      const command = normalize(row.command)
      const start = command.indexOf(path)
      if (start < 0) return false
      // Reject another capability whose filename merely starts with this one.
      const end = command[start + path.length]
      return end === undefined || /[\s"'\\,}]/.test(end)
    }).map(row => row.pid)
  }

  /** True when this mission's sub-agents (or its Intent's, while in Intent) are launched by Core (another provider). */
  delegates(conversationId: string): boolean {
    const policy = this.currentContext(conversationId)?.policy
    return policy?.subagents === 'enabled' && policy.subagentRuntime?.mode === 'delegated'
  }

  /** Launch a sub-agent on the configured provider (delegated runtime only), in the current session. */
  async delegate(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, params: { description: string; prompt: string; agentType?: string; contextTurns?: number }): Promise<{ subagentId: string }> {
    const sessionId = this.assertDelegates(conversation.id)
    const client = await this.deps.registry.acquire(this.scopeOf(conversation))
    return client.request<{ subagentId: string }>('session.delegate', { sessionId, ...params })
  }

  /** Results of delegated sub-agents that finished (or what still runs at the timeout). */
  async waitSubagents(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, subagentIds: string[] | undefined, timeoutMs: number): Promise<{ results: Array<{ subagentId: string; description: string; status: string; result: string }>; running: string[] }> {
    const sessionId = this.assertDelegates(conversation.id)
    const client = await this.deps.registry.acquire(this.scopeOf(conversation))
    return client.request('session.waitSubagents', { sessionId, ...(subagentIds ? { subagentIds } : {}), timeoutMs })
  }

  private assertDelegates(conversationId: string): string {
    const sessionId = this.sessionOf(conversationId)
    if (!this.isTracked(conversationId, sessionId) || !this.delegates(conversationId)) {
      throw new Error('This mission does not delegate sub-agents: its agent launches them with its own tool, or sub-agents are off.')
    }
    return sessionId
  }

  /** Stop sub-agents of a mission's Core sessions (its own and its Intent's; all when `subagentIds` is omitted). */
  async stopSubagents(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, subagentIds?: string[]): Promise<string[]> {
    const sessions = this.sessionsOf(conversation.id)
    if (sessions.length === 0) return []
    // Route each id to the session that launched it.
    const owner = new Map(listSubagents(this.deps.db, conversation.id).map((row) => [row.subagentId, row.coreSessionId]))
    const client = await this.deps.registry.acquire(this.scopeOf(conversation))
    const stopped: string[] = []
    for (const sessionId of sessions) {
      const ids = subagentIds?.filter((id) => (owner.get(id) ?? conversation.id) === sessionId)
      if (ids && ids.length === 0) continue
      const result = await client.request<{ stopped: string[] }>('session.stopSubagents', { sessionId, ...(ids ? { subagentIds: ids } : {}) })
      stopped.push(...(result.stopped ?? []))
    }
    return stopped
  }

  /** Tracked Core sessions of a conversation (its own first). */
  private sessionsOf(conversationId: string): string[] {
    const mission = this.missionSessionId(conversationId)
    const others = [...this.owners.values()].filter((owner) => owner.conversationId === conversationId && owner.sessionId !== mission).map(({ sessionId }) => sessionId)
    return [mission, ...others].filter((sessionId) => this.isTracked(conversationId, sessionId))
  }

  /**
   * Somebody is writing to the agent of this project: its host starts now, and the first message since the app was opened
   * does not wait for it. A host that cannot start is told by its scope, and by the turn that needs it.
   */
  async startHostAhead(projectId: string | null): Promise<void> {
    try {
      if ((await this.deps.availability()).enabled) await this.deps.registry.acquire(this.scopeOf({ pinned_project_id: projectId }))
    } catch { /* told where it matters */ }
  }

  /**
   * Rebuild a mission's derived session rows (sub-agents, their output, resident
   * state, cursor) by replaying Core's journal from the start. Turns already
   * recorded as messages/invocations are recognized, not duplicated. The replay
   * is silent; clients then receive the rebuilt state in one pass.
   */
  async rebuildProjection(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>): Promise<{ lastSeq: number; subagents: number } | null> {
    const conversationId = conversation.id
    // Every Core session of the mission (its own and its Flows'), each from its own journal.
    const cursors = listSessionCursors(this.deps.db, conversationId)
    if (cursors.length === 0) return null
    let lastSeq = 0
    for (const { coreSessionId, scope } of cursors) {
      this.deps.registry.untrack(scope, coreSessionId)
      this.tracked.delete(missionSessionKey(conversationId, coreSessionId))
      resetSessionProjection(this.deps.db, conversationId, coreSessionId)
      let muted = true
      try {
        await this.track(scope, conversationId, coreSessionId, (message) => { if (!muted) this.deps.broadcast(message) })
      } finally {
        muted = false
      }
      if (coreSessionId === this.missionSessionId(conversationId)) lastSeq = getSessionCursor(this.deps.db, conversationId, coreSessionId)?.lastSeq ?? 0
    }
    const state = conversationSessionState(this.deps.db, conversationId)
    const subagents = listSubagents(this.deps.db, conversationId)
    const timestamp = new Date().toISOString()
    if (state) this.deps.broadcast({ type: 'agent_resident_state', conversationId, phase: state.residentPhase, liveSubagents: state.liveSubagents, processAlive: state.processAlive, timestamp })
    for (const { conversationId: _owner, ...subagent } of subagents) this.deps.broadcast({ type: 'agent_subagent', conversationId, subagent, timestamp })
    return { lastSeq, subagents: subagents.length }
  }

  /** Project one Core session of a conversation: a generation of its own (billed `agent-chat`) or an Intent session's (billed `flow`). */
  private async track(scope: string, conversationId: string, sessionId: string, broadcast: MissionCoreSessionsDeps['broadcast']): Promise<void> {
    const transcriptSeq = getSessionCursor(this.deps.db, conversationId, sessionId) ? 0 : await this.journaled(scope, sessionId)
    ensureSessionCursor(this.deps.db, conversationId, sessionId, scope, transcriptSeq)
    const key = missionSessionKey(conversationId, sessionId)
    this.owners.set(key, { conversationId, sessionId })
    const projector = new MissionSessionProjector(conversationId, {
      db: this.deps.db,
      broadcast,
      adapterFor: this.deps.adapterFor,
      ...(this.deps.folders ? { folders: this.deps.folders } : {}),
      onProcessEnded: (id) => this.releaseCapability(id),
      ...(this.deps.agentAudit ? { agentAudit: this.deps.agentAudit } : {}),
      ...(this.deps.onPolicyDenial ? { onPolicyDenial: this.deps.onPolicyDenial } : {}),
      detachedInput: (coreSessionId, inputId) => this.detachedInput(conversationId, coreSessionId, inputId),
      onTurnBegan: (coreSessionId, turnId, inputIds) => { void this.stopAsItBegins(conversationId, coreSessionId, turnId, inputIds) },
      onInputState: (owner, coreSessionId, input) => this.observer?.onInputState?.(owner, coreSessionId, input),
      onSessionIdle: (owner, coreSessionId) => this.observer?.onSessionIdle?.(owner, coreSessionId),
      onFreshProvider: (owner, coreSessionId, outcome) => this.observer?.onFreshProvider?.(owner, coreSessionId, outcome),
      onSeedDelivered: (owner, coreSessionId, seed) => this.observer?.onSeedDelivered?.(owner, coreSessionId, seed),
      onUsageChanged: (owner) => this.observer?.onUsageChanged?.(owner),
      onTurnEnded: (owner, end) => this.observer?.onTurnEnded?.(owner, end),
    }, sessionId === conversationId ? {} : isMissionCoreSessionId(conversationId, sessionId) ? { coreSessionId: sessionId, mission: true } : { coreSessionId: sessionId, surface: 'flow' })
    // Its turns up to here have no runner in this process: the one that sends the next input opens the session after this.
    projector.isCatchingUp = true
    try {
      await this.deps.registry.track(scope, sessionId, projector, () => {})
    } catch (error) {
      // A session that does not exist yet has nothing to replay; tracking starts empty.
      if ((error as { code?: string }).code !== 'session_not_found') throw error
    } finally {
      projector.isCatchingUp = false
    }
    this.tracked.add(key)
  }

  /**
   * How far the journal of a session that is new here goes. More than nothing when the mission was deleted from this
   * computer and came back from another one: its messages came with it, and they are not written again.
   */
  private async journaled(scope: string, sessionId: string): Promise<number> {
    try {
      const client = await this.deps.registry.acquire(scope)
      return (await client.request<{ lastSeq?: number } | null>('session.snapshot', { sessionId }))?.lastSeq ?? 0
    } catch (error) {
      if ((error as { code?: string }).code !== 'session_not_found') console.warn(`[agent-chat] could not ask how far ${sessionId} goes: ${(error as Error).message}`)
      return 0
    }
  }

  /**
   * Reads what a session journaled when nobody was looking any more: Specrails was closed, or fell, with a turn running, and
   * Core closes it when its host starts again. No provider is started. Never throws.
   */
  async readSession(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>, coreSessionId: string): Promise<void> {
    if (this.isTracked(conversation.id, coreSessionId)) return
    try {
      if (!(await this.deps.availability()).enabled) return
      const scope = getSessionCursor(this.deps.db, conversation.id, coreSessionId)?.scope ?? this.scopeOf(conversation)
      if (!this.isTracked(conversation.id, coreSessionId)) await this.track(scope, conversation.id, coreSessionId, this.deps.broadcast)
    } catch (error) {
      console.warn(`[agent-chat] could not read what ${coreSessionId} was doing: ${(error as Error).message}`)
    }
  }

  /** The calls of a group, from the journal of the session that made them; null when it is not on this computer. */
  async workCalls(conversationId: string, workId: string): Promise<WorkCall[] | null> {
    const at = workSpanOf(this.deps.db, conversationId, workId)
    const cursor = at && getSessionCursor(this.deps.db, conversationId, at.coreSessionId)
    if (!cursor) return null
    const client = await this.deps.registry.acquire(cursor.scope)
    return readWorkCalls((afterSeq) => client.request('session.events', { sessionId: at.coreSessionId, afterSeq, limit: 500 }), at)
  }

  /** Conversation deleted: close its Core session and drop all local state. */
  async close(conversation: Pick<AgentConversation, 'id' | 'pinned_project_id'>): Promise<void> {
    const scope = this.scopeOf(conversation)
    this.handles.delete(conversation.id)
    this.activeTurns.delete(conversation.id)
    this.current.delete(conversation.id)
    // Every session of the conversation stops being projected; Intent sessions are
    // closed in Core by the Intent module, the mission's current generation here.
    // (The conversation row may already be gone: derive the sessions from what is tracked.)
    const toClose: string[] = []
    for (const [key, context] of [...this.contexts]) if (context.conversationId === conversation.id) this.contexts.delete(key)
    for (const [key, { conversationId, sessionId }] of [...this.owners]) {
      if (conversationId !== conversation.id) continue
      this.owners.delete(key)
      if (!this.tracked.delete(key)) continue
      this.deps.registry.untrack(scope, sessionId)
      if (isMissionCoreSessionId(conversation.id, sessionId) && !this.closedSessions.has(key)) toClose.push(sessionId)
    }
    this.releaseCapability(conversation.id, { force: true })
    if (toClose.length === 0) return
    let client
    try {
      client = await this.deps.registry.acquire(scope)
    } catch (error) {
      console.warn(`[agent-chat] could not close Core sessions of ${conversation.id}: ${(error as Error).message}`)
      return
    }
    for (const sessionId of toClose) {
      try {
        await client.request('session.close', { sessionId, reason: 'conversation_deleted' })
      } catch (error) {
        console.warn(`[agent-chat] could not close Core session ${sessionId}: ${(error as Error).message}`)
      }
    }
  }

  shutdown(): void {
    for (const conversationId of [...this.capabilities.keys()]) this.releaseCapability(conversationId, { force: true })
    this.handles.clear()
    this.activeTurns.clear()
    this.contexts.clear()
    this.current.clear()
    this.tracked.clear()
    this.owners.clear()
    this.detached.clear()
  }
}

/** What the mission agent needs to know when Core launches its sub-agents. */
function delegationGuidance(runtime: { driver: string; model: string }): string {
  return [
    '## Sub-agents',
    `In this mission, sub-agents run on ${runtime.driver} (${runtime.model}) and are launched by Specrails, not by your own sub-agent tool (it is unavailable).`,
    'To delegate a self-contained task, call `specrails_mission` with `action: "subagent_start"`, a short `description` and complete `instructions`; set `contextTurns` when it needs this conversation.',
    'Start several to work in parallel. Collect results with `subagent_wait`; results you do not wait for arrive later as a message. Use `subagent_list` to see them and `subagent_stop` to stop them.',
  ].join('\n')
}

