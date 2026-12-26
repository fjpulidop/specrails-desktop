/**
 * Session protocol v1 wire types, as Desktop consumes them from the Core
 * session host (`specrails-core runtime host --stdio`). This is Desktop's
 * anti-corruption layer for the protocol: Core's internals never leak in.
 * Drift is checked against the resolved Core's integration contract
 * (`agentRuntime.sessions`) by `checkSessionContract` and check-core-compat.
 */

export const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = Object.freeze([1])

/** Event types this Desktop understands; newer Cores may send more (ignored). */
export const KNOWN_EVENT_TYPES = Object.freeze([
  'session.opened',
  'session.phase',
  'session.process',
  'session.provider-ref',
  'session.updated',
  'session.closed',
  'input.accepted',
  'input.state',
  'turn.started',
  'turn.output',
  'turn.tool',
  'turn.completed',
  'subagent.started',
  'subagent.phase',
  'subagent.output',
  'subagent.usage',
  'subagent.result',
  'subagents.settled',
  'output.truncated',
  'notice.interruption',
  'provider.diagnostic',
] as const)

/**
 * Event types this Desktop understands when a Core sends them, without
 * requiring them: Cores released before they existed stay compatible.
 * `turn.image` — an image the provider generated (Codex `imageGeneration`).
 * `provider.rate-limit` — the provider account's usage-limit state (contract 5.14).
 * `notice.seed` — a fresh provider session's `freshSeed` was prefixed to this input (contract 5.24).
 * `turn.tool-input` — the agent is writing a tool call, whose `turn.tool` follows when it is whole.
 */
export const OPTIONAL_EVENT_TYPES = Object.freeze(['turn.image', 'provider.rate-limit', 'notice.seed', 'turn.tool-input'] as const)

export type SessionPhase = 'idle' | 'turn' | 'background'
/**
 * How `session.send` delivers an input. `interrupt` (Core flowSessions) cuts
 * the running turn and runs the input next; on an idle session it equals
 * `queue`. Desktop never calls `session.interrupt` before it.
 */
type InputDelivery = 'queue' | 'steer' | 'interrupt'
export type TurnOrigin = 'user' | 'subagent' | 'system'
export type TurnStatus = 'completed' | 'failed' | 'stopped' | 'interrupted'
export type SubagentPhase = 'running' | 'idle' | 'failed' | 'stopped' | 'killed' | 'interrupted'

export interface Usage {
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  totalTokens: number | null
  costUsd: number | null
  costEstimated: boolean
  model: string | null
  /**
   * Every request of the provider process in the turn — main agent, native
   * sub-agents, auxiliary calls (Core 5.26; Claude only). Absent when not reported.
   */
  allAgents?: TokenCounts
}

/**
 * Tokens by kind in one meaning for every provider (Core 5.26): `inputTokens`
 * is fresh input only (never cache reads or writes); output includes
 * reasoning. `null` = not reported, never zero.
 */
export interface TokenCounts {
  inputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
}

/**
 * How full the provider's context window was after a turn (Core `ContextUsage`,
 * optional and additive): the newest main-agent request's prompt size and the
 * model's window, as the provider reported them. Absent when nothing was measured.
 */
export interface ContextUsage {
  usedTokens: number | null
  windowTokens: number | null
  model: string | null
  compacted?: boolean
}

/**
 * Why a turn failed, as far as Core can tell: `provider_unavailable` since contract 5.25 (`network`: it could not be
 * reached; else its service answered with an error), the rest since 6.1. A newer Core may send others. `said`: what the
 * provider's program wrote last, when it was the program that ended.
 */
export type TurnFailure = ({ kind: 'provider_unavailable'; network: boolean } | { kind: 'signed_out' | 'limit' | 'refused' | 'not_installed' | 'not_started' | 'exited' }) & { said?: string }

export interface ToolActivity {
  toolUseId: string
  name: string
  phase: 'started' | 'completed'
  input?: unknown
  output?: string
  isError?: boolean
}

export type SessionEvent = { at: string } & (
  | { type: 'session.opened'; driver: string; model: string; effort?: string; resumed: boolean; providerSessionRef: string | null }
  | { type: 'session.phase'; phase: SessionPhase }
  | { type: 'session.process'; state: 'started' | 'retired' | 'exited'; generation: number; reason?: string; exitCode?: number | null; limit?: LimitRetirement }
  | { type: 'session.provider-ref'; providerSessionRef: string }
  | { type: 'session.updated'; changes: Record<string, unknown>; outcome: SessionUpdateOutcome; reason?: string }
  | { type: 'session.closed'; reason: string }
  | { type: 'input.accepted'; inputId: string; delivery: InputDelivery; text: string }
  | { type: 'input.state'; inputId: string; state: 'queued' | 'started' | 'completed' | 'rejected' | 'interrupted'; turnId?: string; reason?: string; failure?: TurnFailure }
  | { type: 'turn.started'; turnId: string; origin: TurnOrigin; inputIds: string[]; trigger?: { subagentIds: string[] } }
  /** `messageId`: the provider's message it belongs to (absent on older Cores). */
  | { type: 'turn.output'; turnId: string; channel: 'text' | 'thinking'; delta: string; messageId?: string }
  | { type: 'turn.tool-input'; turnId: string; toolUseId: string; name: string }
  | ({ type: 'turn.tool'; turnId: string } & ToolActivity)
  | { type: 'turn.image'; turnId: string; imageId: string; path: string; mimeType: string; prompt?: string }
  | { type: 'turn.completed'; turnId: string; status: TurnStatus; text: string; error?: string; failure?: TurnFailure; usage: Usage; context?: ContextUsage }
  | { type: 'subagent.started'; subagentId: string; parentId: string | null; kind: 'foreground' | 'background'; agentType?: string; description: string; prompt?: string; delegated?: { driver: string; model: string } }
  | { type: 'subagent.phase'; subagentId: string; phase: SubagentPhase; reason?: string }
  | { type: 'subagent.output'; subagentId: string; channel: 'text' | 'tool'; delta?: string; tool?: ToolActivity }
  /** `consumed` / `context` (Core 5.26): the sub-agent's own cumulative tokens by kind, and its own context window. */
  | { type: 'subagent.usage'; subagentId: string; usage: Usage; toolUses?: number; durationMs?: number; billing?: 'included' | 'separate'; consumed?: TokenCounts; context?: ContextUsage }
  | { type: 'subagent.result'; subagentId: string; summary: string }
  | { type: 'subagents.settled'; settled: boolean; live: number }
  | { type: 'output.truncated'; scope: { turnId: string } | { subagentId: string }; droppedEvents: number; droppedBytes: number }
  | { type: 'notice.interruption'; subagentIds: string[]; inputIds: string[] }
  | { type: 'notice.seed'; inputId: string; chars: number }
  | { type: 'provider.diagnostic'; level: 'info' | 'warning'; code: string; message: string }
  /** Core `RateLimitInfo`; validated by the provider-quota module, opaque here. */
  | { type: 'provider.rate-limit'; rateLimit: Record<string, unknown> }
)

/**
 * `deferred` waits for the session to be free; every deferral is followed by one
 * terminal outcome for the pending change (Core contract 5.23): `applied`,
 * `superseded` (`reverted` / `unchanged`: nothing left to apply) or `dropped`
 * (`session_closed`). Older Cores only send `applied`.
 */
export type SessionUpdateOutcome = 'applied' | 'deferred' | 'superseded' | 'dropped'

/**
 * Why Core retired a session for a background cap (`session.process` reason
 * `limit`, Core contract 5.23; absent on older Cores). `backgroundMaxMs` counts
 * from the end of the last user turn and a user input resets the caps.
 */
export interface LimitRetirement {
  kind: 'time' | 'budget'
  sinceLastUserTurnMs: number | null
  spentUsd: number | null
  limitMs?: number
  budgetUsd?: number
  /** A running turn was ended (the grace ran out). */
  turnCut: boolean
  /** A tool call was cut. */
  toolCut: boolean
}

export interface SessionEventEnvelope {
  sessionId: string
  seq: number
  event: SessionEvent
}

export interface DriverDescriptor {
  id: string
  displayName: string
  capabilities: {
    resident: boolean
    nativeInputQueue: boolean
    subagents: 'supported' | 'unsupported'
    subagentDisable: boolean
    /** Native sub-agents can run on another model (absent on Cores before the hybrid runtime). */
    subagentModel?: boolean
    /** Native sub-agents can run at another effort. */
    subagentEffort?: boolean
    /**
     * The provider loads MCP tool definitions on demand (Claude tool search),
     * so a connector costs ~nothing until it is used. Absent on Cores that do
     * not declare it; "Connectors in missions" only injects the user's own
     * Claude servers when it is true.
     */
    deferredMcpTools?: boolean
    autonomousContinuation: boolean
    steer: boolean
    toolFiltering: boolean
    /** How the driver honours `delivery: 'interrupt'` (absent on Cores before flowSessions). Informative only. */
    interrupt?: 'native' | 'emulated'
    usage: { costUsd: 'session-cumulative' | 'per-turn' | 'none'; tokens: 'per-turn' | 'cumulative' | 'none' }
  }
}

export interface McpServerSpec {
  name: string
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  /** The host authorizes each call itself; providers must not gate this server's tools. */
  autoApprove?: boolean
}

export interface SessionPolicyInput {
  subagents: 'enabled' | 'disabled'
  onSubagentsSettled?: 'provider-native' | 'resume-agent' | 'notify-only'
  tools?: { mode: 'default' | 'read-only' | 'none'; allow?: string[]; deny?: string[] }
  permissions?: 'bypass' | 'workspace-write' | 'read-only'
  mcp?: { servers?: McpServerSpec[]; inheritUserScope?: boolean }
  /** `limitGraceMs` and `backgroundBudgetUsd` only when the host advertises `sessionBackgroundLimits` (an older Core rejects them). */
  limits?: Partial<Record<'idleMs' | 'stallMs' | 'backgroundMaxMs' | 'limitGraceMs' | 'backgroundBudgetUsd' | 'turnInactivityMs' | 'toolInactivityMs' | 'maxSettleHandoffs' | 'settleDebounceMs', number>>
  /** Who launches sub-agents: the provider (native) or Core (delegated child sessions). */
  subagentRuntime?: SubagentRuntimeInput
}

export type SubagentRuntimeInput =
  | { mode: 'native'; model?: string; effort?: string }
  | { mode: 'delegated'; driver: string; model: string; effort?: string; maxConcurrent?: number }

export interface InitializeResult {
  protocolVersion: number
  scope: string
  runtime: Record<string, unknown>
  /** `delegation`: Core can launch sub-agents itself (session.delegate / waitSubagents). */
  capabilities: { sessions?: number; delegation?: number; flowSessions?: number; sessionBackgroundLimits?: number; sessionFreshProvider?: number; sessionEnv?: number }
  drivers: DriverDescriptor[]
}

/** `error.data` of a failed protocol request. */
export interface SessionErrorData {
  code: string
  retryable: boolean
  detail?: Record<string, unknown>
}

/** The `agentRuntime.sessions` block of Core's integration contract. */
export interface SessionContractBlock {
  version: number
  protocolVersions: number[]
  capability: string
  cliOperation: string
  eventTypes: string[]
  /** Host-level capabilities (Core contract 5.3+: `sessions`, `delegation`, `flowSessions`). */
  capabilities?: string[]
  /** `session.send` deliveries (Core contract 5.3+). Absent = `queue` and `steer` only. */
  deliveries?: string[]
}

export interface SessionContractCheck {
  compatible: boolean
  protocolVersion: number | null
  /** Event types Core may send that this Desktop ignores. */
  unknownEventTypes: string[]
  /** Event types this Desktop expects that Core no longer declares. */
  missingEventTypes: string[]
  /** Core declares the `interrupt` delivery and the `flowSessions` capability (Intent mode). Never part of `compatible`. */
  flowSessions: boolean
  /** Core declares `sessionFreshProvider` (contract 5.24: `session.update { providerSession: 'fresh' }`). Never part of `compatible`. */
  freshProvider: boolean
  reasons: string[]
}

/** Compare a Core contract block with what this Desktop speaks. Pure. */
export function checkSessionContract(block: SessionContractBlock | undefined | null): SessionContractCheck {
  if (!block) return { compatible: false, protocolVersion: null, unknownEventTypes: [], missingEventTypes: [], flowSessions: false, freshProvider: false, reasons: ['Core does not declare agentRuntime.sessions'] }
  const common = block.protocolVersions.filter((version) => SUPPORTED_PROTOCOL_VERSIONS.includes(version))
  const declared = new Set(block.eventTypes)
  const known = new Set<string>([...KNOWN_EVENT_TYPES, ...OPTIONAL_EVENT_TYPES])
  const missingEventTypes = KNOWN_EVENT_TYPES.filter((type) => !declared.has(type))
  const reasons: string[] = []
  if (common.length === 0) reasons.push(`No common protocol version (Core ${block.protocolVersions.join(', ')}; Desktop ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')})`)
  if (block.cliOperation !== 'host') reasons.push(`Unexpected session CLI operation "${block.cliOperation}"`)
  if (missingEventTypes.length) reasons.push(`Core no longer declares: ${missingEventTypes.join(', ')}`)
  return {
    compatible: reasons.length === 0,
    protocolVersion: common.length ? Math.max(...common) : null,
    unknownEventTypes: block.eventTypes.filter((type) => !known.has(type)),
    missingEventTypes,
    // Additive and tolerant: older contracts omit both fields and stay compatible.
    flowSessions: (block.capabilities ?? []).includes('flowSessions') && (block.deliveries ?? []).includes('interrupt'),
    freshProvider: (block.capabilities ?? []).includes('sessionFreshProvider'),
    reasons,
  }
}

/**
 * True when this session host accepts `session.update { providerSession: 'fresh',
 * freshSeed? }` (initialize `sessionFreshProvider: 1`, Core contract 5.24): Core
 * retires the provider process at the first point where nothing would be cut and
 * the next turn starts a fresh provider session in the SAME Core session
 * (`session.updated` applied, or deferred then one terminal outcome; the process
 * retires with `fresh_session`; a new `session.provider-ref`). `freshSeed` is
 * prefixed to the first input of the fresh session whatever starts it (`notice.seed`)
 * and survives a host restart; sends wait for the fresh session while it is
 * pending. An older Core rejects both fields: never send them there.
 */
export function hostSupportsFreshProvider(initialize: Pick<InitializeResult, 'capabilities'> | null | undefined): boolean {
  return (initialize?.capabilities?.sessionFreshProvider ?? 0) >= 1
}


/**
 * What a session host takes as the provider process's own environment (`session.open { env }`,
 * initialize `sessionEnv: 1`, Core 7): the block of ports a Spec's checkout leases and where its
 * browser evidence goes. Core refuses any other name; the session keeps them across renewals.
 */
const SESSION_ENV_KEYS = ['PORT', 'SPECRAILS_RUN_PORT', 'SPECRAILS_RUN_PORT_RANGE_START', 'SPECRAILS_RUN_PORT_RANGE_END', 'SPECRAILS_BROWSE', 'SPECRAILS_BROWSE_EVIDENCE'] as const

/** True when this session host accepts `env` on `session.open` (initialize `sessionEnv: 1`). */
export function hostSupportsSessionEnv(initialize: Pick<InitializeResult, 'capabilities'> | null | undefined): boolean {
  return (initialize?.capabilities?.sessionEnv ?? 0) >= 1
}

/** The part of an environment a session host takes: the names it accepts, with values it accepts. Undefined when none. */
export function sessionEnvOf(env: NodeJS.ProcessEnv | Record<string, string | undefined> | null | undefined): Record<string, string> | undefined {
  if (!env) return undefined
  const out: Record<string, string> = {}
  for (const key of SESSION_ENV_KEYS) {
    const value = env[key]
    if (typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\0\r\n]/.test(value)) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** True when this session host accepts `delivery: 'interrupt'` (initialize `flowSessions: 1`). */
export function hostSupportsFlowSessions(initialize: Pick<InitializeResult, 'capabilities'> | null | undefined): boolean {
  return (initialize?.capabilities?.flowSessions ?? 0) >= 1
}
