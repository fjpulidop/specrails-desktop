import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ZodRawShape } from 'zod'
import type { ProjectRegistry, ProjectContext } from '../../project-registry'
import type { DbInstance } from '../../db'
import type { WsMessage } from '../../types'
import type { MobileEventBus } from '../../mobile/mobile-event-bus'
import { isTierEnabled, tierRefusalMessage, type McpTier } from '../mcp-tiers'
import { createInternalApi } from '../../internal-api'
import type { MarkedCaller } from '../../caller'
import { AGENT_CAPABILITY_HEADER, type AgentTurnMode } from '../../modules/missions/runtime/agent-tier'
import { agentCallSignal, verifyAgentCapability } from '../agent-capability'
import { getProjectRepositories, resolveProjectRepository, type ProjectRepository } from '../../project-repositories'
import { acknowledgeAgentSteering, acknowledgeAgentInputsRead, onAgentSteering, runWithAgentSteering } from '../../modules/missions/runtime/agent-steering'
import { ENVELOPE_OUTPUT_SHAPE, McpToolError, errorEnvelope, isToolResponse, successEnvelope, type Envelope, type EnvelopeMeta } from './envelope'
import { wireInputObject, wireToolDescription } from './wire-schema'
import type { ActionFields } from './actions'

export type { McpTier } from '../mcp-tiers'

/**
 * The subset of the MCP SDK's per-call `RequestHandlerExtra` we read: the
 * inbound HTTP request headers (populated by StreamableHTTPServerTransport).
 * Kept structural so we don't couple to the SDK's exact type export.
 */
export interface ToolHandlerExtra {
  requestInfo?: { headers?: Record<string, string | string[] | undefined> }
  signal?: AbortSignal
}

/** Everything a tool handler needs to drive the in-process managers. */
export interface McpToolContext {
  registry: ProjectRegistry
  desktopDb: DbInstance
  broadcast: (msg: WsMessage) => void
  eventBus: MobileEventBus
  /** Port the loopback REST API listens on (for apiCall). */
  desktopPort: number
  /**
   * Per-REQUEST active project, set by `registerTieredTool` from the verified
   * in-app agent capability. Scoped to a single tool call (a fresh ctx
   * copy per dispatch) so a concurrent external client and the in-app agent can
   * never clobber each other's active project. Takes precedence over the sticky
   * session selection made via `specrails_projects(select)`.
   */
  requestProjectId?: string | null
  /**
   * Per-REQUEST launching agent-chat conversation id (safe-pr-review-flow origin
   * link), set by `registerTieredTool` from the verified in-app capability.
   * Tool handlers thread it into launch bodies so the PR decision can be posted
   * back into the authenticated conversation.
   */
  originConversationId?: string | null
  /** True only when the request presented a live server-minted capability. */
  firstPartyAgent?: boolean
  /** The verified capability's turn mode: `live` (the person is present) or `alone` (a Spec built alone on a rail). */
  agentMode?: AgentTurnMode
  /**
   * True only while a destructive call of a live in-app turn runs after the person's yes, verified by the
   * registry (a conversation-bound confirm token and a message the person wrote after it was issued).
   */
  personConfirmed?: boolean
  /** Mutable defaults shared only by requests belonging to this MCP session. */
  sessionState?: { activeProjectId: string | null; device?: string }
  /** SDK cancellation for this request; never stored in the session context. */
  signal?: AbortSignal
  /** Request-bound closure; never accepts a conversation id or exposes a bearer. */
  acknowledgeAgentUpdates?: (revision: number) => unknown
  acknowledgeAgentInputsRead?: (inputIds: string[]) => unknown
  /** Authenticated turn-scoped notification; only read-only waits may yield early. */
  onMissionInput?: (listener: () => void) => () => void
}

export class McpApiError extends Error {
  readonly code?: string
  constructor(message: string, readonly status: number, readonly data: unknown, readonly route?: { method: string; path: string }) {
    super(message)
    this.name = 'McpApiError'
    const error = (data as { error?: unknown } | null)?.error
    if (typeof error === 'string') this.code = error
  }
}

/** Who a tool call is for, told to the app's own routes: the agent of a mission, the person's phone, or an MCP client. */
export function mcpCaller(ctx: Pick<McpToolContext, 'firstPartyAgent' | 'originConversationId' | 'sessionState'>): MarkedCaller {
  if (ctx.firstPartyAgent) return { kind: 'agent', mission: ctx.originConversationId ?? null }
  return ctx.sessionState?.device ? { kind: 'phone', device: ctx.sessionState.device } : { kind: 'mcp' }
}

/**
 * Calls the app's own REST API over loopback using the MASTER token (held
 * server-side, never exposed to the MCP client). This reuses every router's
 * existing logic/validation rather than re-implementing it in tools — the same
 * loopback-forward pattern the Mobile Gateway uses for REST. `path` is appended
 * after `/api` (e.g. `/projects/<id>/tickets`).
 */
export async function apiCall(
  ctx: McpToolContext,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: { timeoutMs?: number } = {},
): Promise<unknown> {
  // Shared loopback client (server/internal-api.ts) — also drives the milestone
  // launch chain's chunk launches, so both stay byte-identical to a dashboard call.
  // MCP calls additionally retain their request cancellation and bounded wait;
  // those lifetimes belong to this call, not to the durable milestone chain.
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000)
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  const res = await createInternalApi({
    port: ctx.desktopPort,
    caller: mcpCaller(ctx),
    fetchImpl: (input, init) => fetch(input, { ...init, signal }),
  }).call(method, path, body)
  if (!res.ok) {
    const data = res.body
    const detail = typeof data === 'object' && data !== null ? JSON.stringify(data) : String(data)
    throw new McpApiError(`API ${method} ${path} → ${res.status}: ${detail}`, res.status, data, { method, path: path.split('?')[0] })
  }
  return res.body
}

/** Repository identity is relative to the resolved project, never a free path
 * or another project's membership. MCP requires a choice where a file/Git
 * operation could otherwise silently target the primary. */
export function requireRepository(ctx: McpToolContext, projectId?: string, repositoryId?: string): ProjectRepository {
  const { project } = requireProject(ctx, projectId)
  const repositories = getProjectRepositories(project)
  if (repositoryId === undefined && repositories.length > 1) {
    const data = { error: 'repository_required', projectId: project.id, repositories }
    throw new McpApiError(`Provide repositoryId for this multi-repository project: ${JSON.stringify(data)}`, 400, data)
  }
  return resolveProjectRepository(project, repositoryId)
}

/**
 * The first-party tool of a mission agent (`specrails_mission`): one tool with
 * an `action` enum whose tier is resolved per call. Handlers return plain data
 * or a `toolResponse`; throwing yields an `isError` result. The framework
 * enforces the tier before dispatch.
 */
export interface McpToolSpec {
  name: string
  title: string
  /** The complete description: `specrails_system(help, options.describe)` returns it to the agent. */
  description: string
  /** The compact text `tools/list` carries on every turn: the tool's own, and one per field. */
  brief?: { description?: string; fields?: Record<string, string> }
  tier: McpTier | ((args: Record<string, unknown>) => McpTier)
  inputSchema: ZodRawShape
  handler: (ctx: McpToolContext, args: Record<string, unknown>) => Promise<unknown> | unknown
  /** Summary and status of a plain result, when the action has its own words for it. */
  summarize?: (action: string | null, args: Record<string, unknown>, data: unknown) => EnvelopeMeta | undefined
  /** Read by the background-process helper only (server/mcp/tools/background.ts), which is called as a function, never registered. */
  hintTier?: McpTier
  tierException?: (ctx: McpToolContext, args: Record<string, unknown>) => boolean
  actionFields?: Record<string, ActionFields>
}

/** Resolve a per-project context or throw a clear, LLM-readable error. */
export function requireProject(ctx: McpToolContext, projectId: string | undefined): ProjectContext {
  const id = projectId ?? getActiveProject(ctx)
  if (!id) {
    throw new McpToolError('ambiguous', 'No project specified and no active project selected. Call specrails_projects(select) or pass the project.', { choices: projectChoices(ctx) })
  }
  const pc = ctx.registry.getContext(id)
  if (!pc) {
    if (ctx.registry.getProjectRow?.(id)) {
      throw new McpToolError('provider_unavailable', `Project "${id}" is registered but its database is temporarily unavailable. Retry after recovery; do not register a duplicate project.`)
    }
    throw new McpToolError('not_found', `Unknown projectId "${id}". Use specrails_projects(list) to see valid ids.`, { choices: projectChoices(ctx) })
  }
  return pc
}

/** Valid project selectors for an ambiguous/unknown project error (bounded). */
function projectChoices(ctx: McpToolContext): Array<{ projectId: string; name: string }> {
  try {
    return (ctx.registry.listProjects?.() ?? []).slice(0, 25).map((project) => ({ projectId: project.id, name: project.name }))
  } catch {
    return []
  }
}

/**
 * The project a call falls back to: an explicit project always wins at the
 * callsite; a per-request pin (`requestProjectId`, from the verified in-app
 * capability) wins over the session's own selection.
 */
export function getActiveProject(ctx: McpToolContext): string | null {
  return ctx.requestProjectId !== undefined ? ctx.requestProjectId : ctx.sessionState?.activeProjectId ?? null
}

/**
 * Whether a call of this tier may run at all. An in-app agent turn: read, write and ai-spawn always;
 * destructive only live, and then only after the person's yes (`needsPersonYes`, enforced by the v2
 * registry), never alone. External clients keep the Settings ▸ MCP tier switches.
 */
export function toolTierAllowed(ctx: McpToolContext, tier: McpTier): boolean {
  if (ctx.firstPartyAgent && ctx.agentMode !== undefined) return tier !== 'destructive' || ctx.agentMode === 'live'
  return isTierEnabled(ctx.desktopDb, tier)
}

/** A destructive call of a live in-app turn: it runs only after the person said yes in the conversation. */
export function needsPersonYes(ctx: McpToolContext, tier: McpTier): boolean {
  return ctx.firstPartyAgent === true && ctx.agentMode === 'live' && tier === 'destructive'
}

/** The refusal of a destructive call while the Spec is built alone. */
export const ALONE_DESTRUCTIVE_REFUSAL =
  'Not available while the Spec is built alone: destructive actions on Specrails need the person, who is not here. ' +
  'Do not retry it or work around it; say in your summary what you would do and why, so the person can decide.'


function tierAnnotations(tier: McpTier): { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean } {
  switch (tier) {
    case 'read':
      return { readOnlyHint: true, openWorldHint: false }
    case 'write':
      return { readOnlyHint: false, openWorldHint: false }
    case 'ai-spawn':
      return { readOnlyHint: false, openWorldHint: true }
    case 'destructive':
      return { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }
}

/**
 * Success: the envelope as JSON text AND as structuredContent. A prose payload
 * (the guide) keeps its readable text; the structured envelope still carries it.
 */
function envelopeResult(envelope: Envelope): CallToolResult {
  const prose = envelope.ok && typeof envelope.data === 'string'
  const text = prose ? envelope.data as string : JSON.stringify(envelope, null, 2)
  return {
    content: [{ type: 'text', text }],
    structuredContent: envelope as unknown as Record<string, unknown>,
    ...(envelope.ok ? {} : { isError: true }),
  }
}

function errorResult(err: unknown, tool: string, action: string | null): CallToolResult {
  return envelopeResult(errorEnvelope(err, tool, action))
}

const actionOf = (args: Record<string, unknown>): string | null => typeof args.action === 'string' ? args.action : null

/**
 * Broadcasts an app-level `mcp.activity` event after a successful mutating
 * call so the UI can show what the agent did, whichever project is active.
 * Deliberately carries NO top-level `projectId` (the client's per-project WS
 * filter would drop it); the affected project is in `affectedProjectId`. A
 * notify failure must never break the tool.
 */
function emitMcpActivity(ctx: McpToolContext, spec: McpToolSpec, args: Record<string, unknown>, tier: McpTier): void {
  try {
    ctx.broadcast({
      type: 'mcp.activity',
      tool: spec.name,
      action: typeof args.action === 'string' ? args.action : null,
      tier,
      affectedProjectId: ctx.requestProjectId ?? getActiveProject(ctx),
      title: spec.title,
      at: new Date().toISOString(),
    } as unknown as WsMessage)
  } catch {
    /* a notification failure must never fail the tool */
  }
}

/**
 * Agent actions audit for first-party mission agents: one `mcp` row per
 * admitted tool call, in the capability's project, run id = the mission
 * conversation. Only the tool and its action are stored — never arguments.
 * Observing only: a missing project or a failing sink never affects the call.
 */
export function recordMissionMcpAction(ctx: McpToolContext, toolName: string, args: Record<string, unknown>): void {
  try {
    const projectId = ctx.requestProjectId
    const conversationId = ctx.originConversationId
    if (!projectId || !conversationId) return
    const recorder = ctx.registry.getContext(projectId)?.agentAudit?.recorder
    if (!recorder) return
    const action = typeof args.action === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(args.action) ? args.action : null
    recorder.record({
      runId: conversationId,
      role: 'mission',
      kind: 'mcp',
      target: action ? `${toolName}:${action}` : toolName,
      source: 'mcp-wrapper',
    })
  } catch { /* audit is observing only */ }
}

/** Claude Code `_meta` key that exempts a tool from tool search deferral. */
export const ALWAYS_LOAD_META_KEY = 'anthropic/alwaysLoad'

/**
 * Registers the mission agent's tool on the McpServer, wrapping the handler
 * with tier enforcement and uniform result shaping. No handler can forget the
 * tier check because it lives here.
 */
export function registerTieredTool(server: McpServer, ctx: McpToolContext, spec: McpToolSpec, options: { alwaysLoad?: boolean } = {}): void {
  // One protocol tool may read, write and launch AI: advertising its common
  // read action as readOnlyHint:true would mislead clients that approve by annotation.
  const annotations = typeof spec.tier === 'function'
    ? { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    : tierAnnotations(spec.tier)
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: wireToolDescription(spec),
      inputSchema: wireInputObject(spec),
      outputSchema: ENVELOPE_OUTPUT_SHAPE,
      annotations,
      ...(options.alwaysLoad ? { _meta: { [ALWAYS_LOAD_META_KEY]: true } } : {}),
    },
    tieredToolCallback(ctx, spec),
  )
}

/** The call handler `registerTieredTool` registers: admission (capability, tier), dispatch and envelope shaping. */
function tieredToolCallback(ctx: McpToolContext, spec: McpToolSpec): (args: Record<string, unknown>, extra?: ToolHandlerExtra) => Promise<CallToolResult> {
  return async (args: Record<string, unknown>, extra?: ToolHandlerExtra): Promise<CallToolResult> => {
    const action = actionOf(args ?? {})
    const fail = (message: string, code: 'unauthorized' | 'provider_unavailable' = 'unauthorized') =>
      errorResult(new McpToolError(code, message), spec.name, action)
    if (extra?.signal?.aborted) return fail('MCP request was cancelled before execution.', 'provider_unavailable')
    // Loopback identifies a machine, not a trusted caller. All first-party
    // authority and context come from this unguessable, server-minted bearer.
    const suppliedCapability = extra?.requestInfo?.headers?.[AGENT_CAPABILITY_HEADER]
    const capability = verifyAgentCapability(suppliedCapability)
    if (suppliedCapability !== undefined && !capability) {
      return fail('Agent capability expired or was revoked. Start a new mission turn to reconnect.')
    }
    const callCtx: McpToolContext = capability
      ? {
          ...ctx,
          requestProjectId: capability.projectId,
          originConversationId: capability.conversationId,
          firstPartyAgent: true,
          agentMode: capability.mode,
        }
      : { ...ctx }
    const signal = agentCallSignal(suppliedCapability, extra?.signal)
    callCtx.signal = signal
    const handlerArgs = args ?? {}
    const tier: McpTier = typeof spec.tier === 'function' ? spec.tier(handlerArgs) : spec.tier
    if (capability && tier === 'destructive') {
      // This path has no confirmation protocol: an in-app agent's destructive actions go through the v2 registry,
      // where the person's yes is enforced (live) or the action is not available (alone).
      return fail(capability.mode === 'alone' ? ALONE_DESTRUCTIVE_REFUSAL : `${spec.name} cannot run a destructive action for an in-app agent.`)
    }
    if (!toolTierAllowed(callCtx, tier)) return fail(tierRefusalMessage(tier))
    if (capability) recordMissionMcpAction(callCtx, spec.name, handlerArgs)
    const operation = async (): Promise<CallToolResult> => {
      try {
        const data = await spec.handler(callCtx, handlerArgs)
        if (tier !== 'read') emitMcpActivity(callCtx, spec, handlerArgs, tier)
        let meta
        if (!isToolResponse(data)) {
          try { meta = spec.summarize?.(action, handlerArgs, data) } catch { meta = undefined }
        }
        return envelopeResult(successEnvelope(data, { tool: spec.name, action, meta }))
      } catch (err) {
        return errorResult(err, spec.name, action)
      }
    }
    if (capability && typeof suppliedCapability === 'string') {
      callCtx.acknowledgeAgentUpdates = revision => acknowledgeAgentSteering(ctx.desktopDb, suppliedCapability, revision)
      callCtx.acknowledgeAgentInputsRead = inputIds => acknowledgeAgentInputsRead(ctx.desktopDb, suppliedCapability, inputIds)
      callCtx.onMissionInput = listener => onAgentSteering(ctx.desktopDb, suppliedCapability, listener)
      return runWithAgentSteering(ctx.desktopDb, suppliedCapability, signal, operation, {
        acknowledgement: args?.action === 'acknowledge_updates',
      })
    }
    callCtx.acknowledgeAgentUpdates = undefined
    callCtx.acknowledgeAgentInputsRead = undefined
    callCtx.onMissionInput = undefined
    return operation()
  }
}
