import type { DbInstance } from '../../../db'
import { attachmentManager } from '../../../attachment-manager'
import { recordAgentInvocation } from '../../../desktop-db'
import type { ProviderAdapter } from '../../../providers/types'
import { attributeSafely, sqliteCostLedger } from '../../accounting/runtime/mission-cost'
import { SessionCostProjection } from '../../accounting/runtime/session-cost'
import { finaliseNormalisedResult } from '../../accounting/runtime/result-event'
import type { ProjectionOp, ProjectionSink, ProjectionSnapshot, SessionPhase, ToolActivity, TurnOrigin, Usage } from '../../agent-sessions'
import { addAgentMessage, getAgentConversation } from '../../agents/runtime/agent-store'
import { recordPolicyDenial, recordToolCall, type AgentAuditRecorder } from '../../audit'
import { parsePolicyDenial, type PolicyDenial } from '../../agent-policy'
import { advanceSessionCursor, appendSubagentEvent, conversationSessionState, coreTurnInvocationId, getSessionContextUsage, getSessionCursor, getSessionSnapshot, isCoreTurnRecorded, putSessionSnapshot, setResidentState, setSessionContextUsage, upsertSubagent } from './agent-session-store'
import { contextSnapshotFromCore } from './mission-context-usage'
import { continuePlanIds, launchLink, type PlanStep } from './mission-plan-model'
import { afterToolCall } from './turn-text'
import { backgroundTurnEnded, backgroundTurnSaid, backgroundTurnStarted, backgroundTurnUsed } from './mission-live'
import { currentMissionPlan, isTodoTool, newTaskLists, notePlanActivity, ownMissionPlan, planFromTodoCall, planOfAction, publishMissionPlan, subagentChanged, type MissionPlan, type TaskLists } from './mission-plan'

type Broadcast = (message: Record<string, unknown>) => void

export interface MissionSessionProjectorDeps {
  db: DbInstance
  broadcast: Broadcast
  adapterFor: (providerId: string) => ProviderAdapter
  /** The provider process of the session is gone (retired, crashed, closed). */
  onProcessEnded?: (conversationId: string) => void
  /** Agent actions audit of the mission's project (null when it has none loaded). */
  agentAudit?: (projectId: string) => Pick<AgentAuditRecorder, 'record'> | null
  /** Copy a generated image into the conversation's attachments; its id, or null when unusable. */
  importGeneratedImage?: (conversationId: string, path: string) => string | null
  /** A tool call the in-turn policy hook denied (after commit): the mission shows it as a system row. */
  onPolicyDenial?: (conversationId: string, denial: ProjectedPolicyDenial) => void
  /**
   * A user input Desktop sent with no turn runner following it (steered into a
   * turn the agent started on its own). A user turn that runs only such inputs
   * is projected here like a background turn, so its reply is never lost.
   */
  detachedInput?: (coreSessionId: string, inputId: string) => boolean
  /** Core reported a user input's state (after commit); the manager keeps receipts of detached inputs. */
  onInputState?: (conversationId: string, coreSessionId: string, input: { inputId: string; state: string; turnId: string | null }) => void
  /** Core retired (or lost) the session's provider process (after commit), with its reason. */
  /** The session reported idle with no live sub-agents (after commit): a pending renewal may run now. */
  onSessionIdle?: (conversationId: string, coreSessionId: string) => void
  /**
   * Core settled a `session.update { providerSession: 'fresh' }` (session renewal in
   * place, contract 5.24; after commit): `applied` = the next turn starts a fresh
   * provider session; `superseded` / `dropped` = it never will.
   */
  onFreshProvider?: (conversationId: string, coreSessionId: string, outcome: 'applied' | 'superseded' | 'dropped') => void
  /** Core prefixed a fresh provider session's seed to an input (`notice.seed`, after commit): diagnostics only. */
  onSeedDelivered?: (conversationId: string, coreSessionId: string, seed: { inputId: string; chars: number; at: string }) => void
  /** Something the consumption view reads changed (a turn closed, a sub-agent reported or moved, after commit). */
  onUsageChanged?: (conversationId: string) => void
}

/** Projection operations that change what `missionUsage` reads. */
const USAGE_OPS = new Set<ProjectionOp['kind']>(['turn.closed', 'subagent.upsert', 'subagent.metered', 'subagent.billed', 'resident.phase', 'session.updated'])

/** A `session.updated` that renewed the provider session (`changes.providerSession: 'fresh'`). */
function isFreshProviderChange(changes: Record<string, unknown> | null | undefined): boolean {
  return !!changes && typeof changes === 'object' && changes.providerSession === 'fresh'
}

interface ProjectedPolicyDenial extends PolicyDenial {
  tool: string
  toolUseId: string
}

/** Tool calls remembered per projector so a denial names what was blocked. */
const MAX_REMEMBERED_CALLS = 256

/** Specrails' own plan action (`specrails_missions(plan)`, any provider) seen as the turn's tool call. */
const PLAN_ACTION_TOOL = /(^|__)specrails_missions?$/

/** The plan a tool call leaves, if any: the provider's todo list or Specrails' plan action. `open`: the plan it may only move along. */
function planOfCall(conversationId: string, tool: { phase: string; name: string; toolUseId: string; input?: unknown; output?: string | null }, open: () => MissionPlan | null, lists?: TaskLists): MissionPlan | null {
  if (isTodoTool(tool.name)) return planFromTodoCall(conversationId, { phase: tool.phase === 'started' ? 'started' : 'completed', name: tool.name, toolUseId: tool.toolUseId, input: tool.input, output: tool.output ?? null }, lists)
  if (tool.phase !== 'started' || !PLAN_ACTION_TOOL.test(tool.name)) return null
  let input = tool.input
  if (typeof input === 'string') { try { input = JSON.parse(input) as unknown } catch { return null } }
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : null
  return value?.action === 'plan' ? planOfAction(value, open()) : null
}

/** The step in progress of a plan (null: none in progress). */
function stepInProgress(plan: MissionPlan | null): { title: string | null; step: string } | null {
  const step = plan?.steps.find((entry) => entry.status === 'in_progress')
  return step ? { title: plan!.title, step: step.content } : null
}

/**
 * The plan step a sub-agent launched in one session works on, as that
 * session's own plan calls leave the plan, folded apart from the live mission
 * plan: the cost rebuild replays a session's journal through it
 * (`accounting/runtime/cost-backfill.ts`). Plan v2's rules link it, as live
 * projection does: ids continued like a published plan's, the step the
 * sub-agent's marker names, else the single step in progress (`launchLink`),
 * else the first step in progress. Before the session's first plan call there
 * is no step (live projection asks the mission's current plan instead).
 */
function sessionPlanSteps(conversationId: string): { observe(tool: ToolActivity): void; step(subagent: { description: string }): { title: string | null; step: string } | null } {
  const lists = newTaskLists()
  let plan: MissionPlan | null = null
  let ids: { steps: Array<PlanStep & { id: string }>; counter: number } = { steps: [], counter: 0 }
  // A published plan keeps its title through updates of the same work (`publishMissionPlan`).
  let title: string | null = null
  return {
    observe(tool) {
      const next = planOfCall(conversationId, tool, () => plan, lists)
      if (!next) return
      plan = next
      const continued = continuePlanIds(ids, next)
      title = next.title ?? (continued.sameWork ? title : null)
      ids = continued
    },
    step(subagent) {
      const link = launchLink(ids.steps, subagent.description)
      return link ? { title, step: link.step.content } : stepInProgress(plan)
    },
  }
}

/** What the cost rebuild takes from missions (injected: accounting does not depend on missions). */
export const missionCostRebuildHooks = { planSteps: sessionPlanSteps, turnInvocationId: coreTurnInvocationId }

/** Which Core session of the conversation this projector follows. */
interface MissionSessionProjection {
  /** Core session id (default: the conversation id, the mission's own session). */
  coreSessionId?: string
  /** Accounting surface of its invocations: the Intent session bills `flow`. */
  surface?: 'agent-chat' | 'flow'
  /** A later generation of the mission's OWN session (`<id>:g<n>`): broadcasts
   *  stay untagged and its process end releases the mission capability. */
  mission?: boolean
}

interface BackgroundTurn {
  /** `user`: a turn that runs only inputs Desktop steered in without a turn of its own. */
  origin: TurnOrigin
  triggeredBy: string[]
  startedAt: string
  /** Generated images of the turn (Core `turn.image`), by image id. */
  images: Map<string, string>
  /** The text as Core streamed it. */
  raw: string
  /** The same text as the person reads it, a paragraph per message. */
  said: string
  toolSinceText: boolean
}

/**
 * Missions' ProjectionSink: persists what happens in a mission's Core session
 * OUTSIDE user turns (which the mission manager settles itself): turns Core or
 * policy started after sub-agents finished, the sub-agent tree and its output,
 * and the resident phase. Every apply writes its rows and the cursor in one
 * transaction; WebSocket messages are sent only after the commit.
 */
export class MissionSessionProjector implements ProjectionSink {
  private readonly background = new Map<string, BackgroundTurn>()
  private readonly coreSessionId: string
  private readonly surface: 'agent-chat' | 'flow'
  /** Extra fields on every broadcast of a non-mission session (the client tells them apart). */
  private readonly tag: Record<string, unknown>
  private readonly missionSession: boolean

  private readonly calls = new Map<string, { name: string; input: unknown }>()
  /** What each turn cost and who spent it (accounting; the journal rebuild runs the same). */
  private readonly cost: SessionCostProjection
  /** The plan as this session's own tool calls left it (undefined: none seen since this projector started). */
  private plan: MissionPlan | null | undefined
  /** User turns a runner follows (by turn id): if the runner lets go before Core completes one, it is recorded here. */
  private readonly userTurns = new Map<string, { inputIds: string[]; startedAt: string }>()

  constructor(private readonly conversationId: string, private readonly deps: MissionSessionProjectorDeps, projection: MissionSessionProjection = {}) {
    this.coreSessionId = projection.coreSessionId ?? conversationId
    this.surface = projection.surface ?? 'agent-chat'
    this.missionSession = this.coreSessionId === conversationId || projection.mission === true
    this.tag = this.missionSession ? {} : { coreSessionId: this.coreSessionId }
    this.cost = new SessionCostProjection(sqliteCostLedger(deps.db, this.sessionRef()), (label, write) => attributeSafely(deps.db, label, write))
  }

  cursor(_sessionId: string): number {
    return getSessionCursor(this.deps.db, this.conversationId, this.coreSessionId)?.lastSeq ?? 0
  }

  /** The saved projected state (the pump checks its version and sequence). */
  loadSnapshot(_sessionId: string): unknown {
    const row = getSessionSnapshot(this.deps.db, this.conversationId, this.coreSessionId)
    if (!row) return null
    try {
      return { version: row.version, state: JSON.parse(row.stateJson) as unknown }
    } catch {
      return null
    }
  }

  saveSnapshot(_sessionId: string, snapshot: ProjectionSnapshot): void {
    putSessionSnapshot(this.deps.db, this.conversationId, this.coreSessionId, { version: snapshot.version, lastSeq: snapshot.state.lastSeq, stateJson: JSON.stringify(snapshot.state) })
  }

  /** Persist this session's resident state and queue the conversation-wide state; true when its process just ended. */
  private applyResident(phase: SessionPhase, processAlive: boolean, liveSubagents: number, outbox: Array<Record<string, unknown>>, timestamp: string): boolean {
    const conversationId = this.conversationId
    const before = getSessionCursor(this.deps.db, conversationId, this.coreSessionId)
    setResidentState(this.deps.db, conversationId, phase, processAlive, liveSubagents, this.coreSessionId)
    // The conversation's state across its sessions: an Intent session's sub-agents are the mission's while in Intent.
    const state = conversationSessionState(this.deps.db, conversationId)
    outbox.push({ type: 'agent_resident_state', conversationId, phase: state?.residentPhase ?? phase, liveSubagents: state?.liveSubagents ?? liveSubagents, processAlive: state?.processAlive ?? processAlive, ...this.tag, timestamp })
    return !!before?.processAlive && !processAlive
  }

  /** Generated images of a background turn → conversation attachment ids (unusable files are skipped). */
  private importImages(paths: string[]): string[] {
    const importImage = this.deps.importGeneratedImage ?? ((conversationId: string, path: string) => attachmentManager.importAgentGeneratedImage(conversationId, path)?.id ?? null)
    const ids: string[] = []
    for (const path of paths) {
      try {
        const id = importImage(this.conversationId, path)
        if (id) ids.push(id)
      } catch (error) {
        console.warn(`[agent-chat] generated image not attached (${this.conversationId}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return ids
  }

  apply(_sessionId: string, seq: number, ops: ProjectionOp[]): void {
    const conversationId = this.conversationId
    const outbox: Array<Record<string, unknown>> = []
    const timestamp = new Date().toISOString()
    let processEnded = false
    let idle = false
    const audited: Array<{ name: string; input: unknown; role: string }> = []
    const denials: Array<ProjectedPolicyDenial & { role: string }> = []
    const inputStates: Array<{ inputId: string; state: string; turnId: string | null }> = []
    let freshProvider: 'applied' | 'superseded' | 'dropped' | null = null
    const seeds: Array<{ inputId: string; chars: number; at: string }> = []
    const usageChanged = ops.some((op) => USAGE_OPS.has(op.kind))
    const noteTool = (tool: { phase: string; name: string; toolUseId: string; input?: unknown; output?: string | null; isError?: boolean }, role: string) => {
      if (tool.phase === 'started') {
        this.calls.set(tool.toolUseId, { name: tool.name, input: tool.input })
        if (this.calls.size > MAX_REMEMBERED_CALLS) this.calls.delete(this.calls.keys().next().value as string)
        return
      }
      if (!tool.isError) return
      const denial = parsePolicyDenial(tool.output ?? '')
      if (denial) denials.push({ ...denial, tool: tool.name, toolUseId: tool.toolUseId, role })
    }
    this.deps.db.transaction(() => {
      for (const op of ops) {
        switch (op.kind) {
          case 'resident.phase':
            if (this.applyResident(op.phase, op.processAlive, op.liveSubagents, outbox, timestamp)) processEnded = true
            idle = op.phase === 'idle' && op.liveSubagents === 0
            break
          case 'turn.opened':
            this.cost.turnOpened(op.turnId)
            // A user turn belongs to the mission manager's runner, unless it runs only inputs no runner follows.
            if (op.origin === 'user' && !this.detached(op.inputIds)) {
              this.userTurns.set(op.turnId, { inputIds: [...op.inputIds], startedAt: op.at })
              if (this.userTurns.size > 64) this.userTurns.delete(this.userTurns.keys().next().value as string)
              break
            }
            this.background.set(op.turnId, { origin: op.origin, triggeredBy: op.triggeredBy, startedAt: op.at, images: new Map(), raw: '', said: '', toolSinceText: false })
            backgroundTurnStarted(conversationId, op.turnId, op.at)
            outbox.push({ type: 'agent_turn_started', conversationId, turnId: op.turnId, origin: op.origin, triggeredBy: op.triggeredBy, ...this.tag, timestamp })
            break
          case 'turn.delta':
            {
              const turn = op.channel === 'text' ? this.background.get(op.turnId) : undefined
              if (!turn) break
              const delta = turn.toolSinceText ? afterToolCall(turn.said, op.delta) : op.delta
              if (op.delta) turn.toolSinceText = false
              turn.raw += op.delta
              turn.said += delta
              backgroundTurnSaid(conversationId, op.turnId, delta)
              outbox.push({ type: 'agent_stream', conversationId, turnId: op.turnId, delta, timestamp })
            }
            break
          case 'turn.tool':
            if (op.tool.phase === 'started') audited.push({ name: op.tool.name, input: op.tool.input, role: 'mission' })
            // The agent's own todo list is the mission's plan (Plan pill, MCP), live, call by call.
            {
              const plan = planOfCall(conversationId, op.tool, () => this.plan ?? ownMissionPlan(conversationId))
              if (plan) this.plan = plan
              if (plan && isTodoTool(op.tool.name)) publishMissionPlan(conversationId, plan, 'todo-tool')
              // Any other call is activity the stale-plan nudge weighs.
              else if (op.tool.phase === 'started' && !isTodoTool(op.tool.name) && !PLAN_ACTION_TOOL.test(op.tool.name)) notePlanActivity(conversationId)
            }
            this.cost.toolSeen(op.turnId, op.tool.phase)
            noteTool(op.tool, 'mission')
            if (!this.background.has(op.turnId)) break
            if (op.tool.phase === 'started') {
              this.background.get(op.turnId)!.toolSinceText = true
              backgroundTurnUsed(conversationId, op.turnId, op.tool.name)
            }
            outbox.push(op.tool.phase === 'started'
              ? { type: 'agent_tool', conversationId, turnId: op.turnId, tool: op.tool.name, toolId: op.tool.toolUseId, timestamp }
              : { type: 'agent_tool_result', conversationId, turnId: op.turnId, toolId: op.tool.toolUseId, output: (op.tool.output ?? '').slice(0, 4000), ...(op.tool.isError ? { isError: true } : {}), timestamp })
            break
          case 'turn.image':
            // A user turn's images are attached by the mission manager with its reply.
            this.background.get(op.turnId)?.images.set(op.imageId, op.path)
            break
          case 'turn.closed': {
            this.recordTurnCost(op, seq)
            this.recordContext(op)
            const followed = this.userTurns.get(op.turnId)
            if (followed) {
              this.userTurns.delete(op.turnId)
              // Its runner let go before Core completed it (healed, stop timed out): record what the runner could not.
              if (this.detached(followed.inputIds)) this.recordReleasedTurn(op, followed.startedAt, outbox, timestamp)
              break
            }
            const turn = this.background.get(op.turnId)
            if (!turn) break
            this.background.delete(op.turnId)
            backgroundTurnEnded(conversationId, op.turnId, { status: op.status, error: op.error, failure: op.failure })
            const conversation = getAgentConversation(this.deps.db, conversationId)
            if (!conversation) break
            // A journal replay (projection rebuild) must not record a turn twice.
            if (isCoreTurnRecorded(this.deps.db, conversationId, op.turnId, this.coreSessionId)) {
              outbox.push({ type: 'agent_turn_done', conversationId, turnId: op.turnId, origin: turn.origin, status: op.status, triggeredBy: turn.triggeredBy, ...this.tag, timestamp })
              break
            }
            // Core's text is authoritative: what was streamed stands in only when it is the same words.
            const text = turn.raw.trim() === op.text.trim() ? turn.said.trim() : op.text
            const attachmentIds = this.importImages([...turn.images.values()])
            const message = text.trim() || attachmentIds.length
              ? addAgentMessage(this.deps.db, { conversationId, role: 'assistant', content: text, attachmentIds, turnOrigin: turn.origin, coreTurnId: op.turnId })
              : null
            this.recordInvocation(conversation, { id: coreTurnInvocationId(conversation.id, op.turnId, this.coreSessionId), providerId: conversation.provider, model: null, usage: op.usage, status: op.status, origin: turn.origin, startedAt: turn.startedAt, finishedAt: op.at })
            outbox.push({ type: 'agent_turn_done', conversationId, turnId: op.turnId, origin: turn.origin, status: op.status, triggeredBy: turn.triggeredBy, fullText: text, ...(message ? { messageId: message.id } : {}), ...(attachmentIds.length ? { attachmentIds } : {}), ...this.tag, timestamp })
            if (conversation.pinned_project_id) outbox.push({ type: 'spending.invalidated', projectId: conversation.pinned_project_id })
            break
          }
          case 'subagent.upsert': {
            upsertSubagent(this.deps.db, conversationId, op.subagent, this.coreSessionId)
            // The plan links the helper to the step its description names (Specrails overlay). A command of the agent's own
            // shell comes the same way and is nobody's help: its end does not leave the step to be looked at.
            const linked = op.subagent.agentType === 'shell' ? null : subagentChanged(conversationId, { id: op.subagent.subagentId, description: op.subagent.description, phase: op.subagent.phase, startedAt: op.subagent.startedAt, endedAt: op.subagent.endedAt })
            if (op.launched) {
              this.cost.subagentLaunched(op.subagent.subagentId, linked ?? stepInProgress(this.plan === undefined ? currentMissionPlan(conversationId) : this.plan))
            }
            outbox.push({ type: 'agent_subagent', conversationId, subagent: op.subagent, ...this.tag, timestamp })
            break
          }
          case 'subagent.output':
            if (!this.subagentKnown(op.subagentId)) break
            if (op.tool?.phase === 'started') audited.push({ name: op.tool.name, input: op.tool.input, role: 'subagent' })
            if (op.tool) noteTool(op.tool, 'subagent')
            appendSubagentEvent(this.deps.db, conversationId, op.subagentId, op.seq, op.channel, op.delta, op.tool)
            outbox.push({ type: 'agent_subagent_event', conversationId, subagentId: op.subagentId, seq: op.seq, channel: op.channel, ...(op.delta !== null ? { delta: op.delta } : {}), ...(op.tool ? { tool: op.tool } : {}), ...this.tag, timestamp })
            break
          case 'subagent.metered':
            this.cost.subagentMetered(op)
            break
          case 'subagent.billed': {
            // A delegated sub-agent's own spend: recorded once (deterministic id), on top of the parent's.
            const conversation = getAgentConversation(this.deps.db, conversationId)
            if (!conversation) break
            this.cost.subagentBilled(op)
            const invocationId = this.coreSessionId === conversationId
              ? `core-subagent:${conversationId}:${op.subagentId}:${op.seq}`
              : `core-subagent:${conversationId}:${this.coreSessionId}:${op.subagentId}:${op.seq}`
            if (this.deps.db.prepare('SELECT 1 FROM agent_invocations WHERE id = ?').get(invocationId)) break
            const startedAt = this.subagentStartedAt(op.subagentId) ?? op.at
            this.recordInvocation(conversation, { id: invocationId, providerId: op.driver, model: op.model, usage: op.usage, status: 'completed', origin: 'subagent', startedAt, finishedAt: op.at })
            if (conversation.pinned_project_id) outbox.push({ type: 'spending.invalidated', projectId: conversation.pinned_project_id })
            break
          }
          case 'session.updated':
            outbox.push({ type: 'agent_session_updated', conversationId, outcome: op.outcome, changes: op.changes, ...this.tag, timestamp })
            if (op.outcome !== 'deferred' && isFreshProviderChange(op.changes)) {
              freshProvider = op.outcome
              // Renewed in place: the old provider session's context is gone; the next turn measures the fresh one.
              if (op.outcome === 'applied') setSessionContextUsage(this.deps.db, conversationId, this.coreSessionId, null)
            }
            break
          case 'notice':
            outbox.push({ type: 'agent_session_notice', conversationId, level: op.level, code: op.code, message: op.message, ...this.tag, timestamp })
            break
          case 'session.closed':
            // A closed session runs nothing: whatever phase its last events left
            // projected must not keep the mission live (and block archiving it).
            // The capability is left alone: a closed old generation must not
            // revoke the one the mission's current generation presents.
            this.applyResident('idle', false, 0, outbox, timestamp)
            for (const turnId of this.background.keys()) backgroundTurnEnded(conversationId, turnId)
            this.cost.sessionClosed()
            break
          case 'input.state':
            // User inputs are settled by the mission manager (after commit).
            inputStates.push({ inputId: op.inputId, state: op.state, turnId: op.turnId })
            break
          case 'process.ended':
            // The process is gone; what it ran was settled by the ops above.
            break
          case 'provider.ref':
            // Provider refs are settled by the mission manager.
            break
          case 'seed.delivered':
            seeds.push({ inputId: op.inputId, chars: op.chars, at: op.at })
            break
        }
      }
      advanceSessionCursor(this.deps.db, conversationId, seq, this.coreSessionId)
    })()
    for (const message of outbox) this.deps.broadcast(message)
    if (audited.length > 0) this.recordAudit(audited)
    if (denials.length > 0) this.recordDenials(denials)
    // The mission's capability belongs to its own resident process only.
    if (processEnded) for (const turnId of this.background.keys()) backgroundTurnEnded(conversationId, turnId)
    if (processEnded && this.missionSession) this.deps.onProcessEnded?.(conversationId)
    for (const input of inputStates) {
      try { this.deps.onInputState?.(conversationId, this.coreSessionId, input) } catch { /* receipts are best-effort */ }
    }
    if (freshProvider) {
      try { this.deps.onFreshProvider?.(conversationId, this.coreSessionId, freshProvider) } catch { /* observers never break the projection */ }
    }
    for (const seed of seeds) {
      try { this.deps.onSeedDelivered?.(conversationId, this.coreSessionId, seed) } catch { /* observers never break the projection */ }
    }
    if (idle) {
      try { this.deps.onSessionIdle?.(conversationId, this.coreSessionId) } catch { /* observers never break the projection */ }
    }
    if (usageChanged) {
      try { this.deps.onUsageChanged?.(conversationId) } catch { /* observers never break the projection */ }
    }
  }

  /** After commit: the audit observes; it never joins the projection transaction. */
  private recordAudit(tools: Array<{ name: string; input: unknown; role: string }>): void {
    try {
      if (!this.deps.agentAudit) return
      const projectId = getAgentConversation(this.deps.db, this.conversationId)?.pinned_project_id
      const recorder = projectId ? this.deps.agentAudit(projectId) : null
      if (!recorder) return
      for (const tool of tools) recordToolCall(recorder, { runId: this.conversationId, role: tool.role, source: 'core-session' }, tool.name, tool.input)
    } catch { /* audit is observing only */ }
  }

  /** After commit: audit each denial and hand it to the mission transcript. */
  private recordDenials(denials: Array<ProjectedPolicyDenial & { role: string }>): void {
    for (const { role, ...denial } of denials) {
      try {
        const projectId = this.deps.agentAudit ? getAgentConversation(this.deps.db, this.conversationId)?.pinned_project_id : null
        const recorder = projectId ? this.deps.agentAudit!(projectId) : null
        if (recorder) recordPolicyDenial(recorder, { runId: this.conversationId, role }, denial, this.calls.get(denial.toolUseId) ?? { name: denial.tool, input: null })
      } catch { /* audit is observing only */ }
      try { this.deps.onPolicyDenial?.(this.conversationId, denial) } catch { /* the transcript row is best-effort */ }
    }
  }

  private sessionRef(): { conversationId: string; coreSessionId: string } {
    return { conversationId: this.conversationId, coreSessionId: this.coreSessionId }
  }

  /** Every Core turn (user or background): its reported cost and the sub-agents' shares of it. */
  private recordTurnCost(op: Extract<ProjectionOp, { kind: 'turn.closed' }>, seq: number): void {
    const conversation = getAgentConversation(this.deps.db, this.conversationId)
    this.cost.turnClosed(op, seq, conversation ? { provider: conversation.provider, model: conversation.model } : null,
      conversation && this.background.has(op.turnId) ? coreTurnInvocationId(conversation.id, op.turnId, this.coreSessionId) : null)
  }

  /**
   * How full this session's context is after the turn (any origin): kept per Core session, so an
   * Intent session's measurement never mixes with the mission's and automatic renewal reads it.
   */
  private recordContext(op: Extract<ProjectionOp, { kind: 'turn.closed' }>): void {
    if (!op.context) return
    try {
      const conversation = getAgentConversation(this.deps.db, this.conversationId)
      const provider = op.driver ?? conversation?.provider ?? ''
      const previous = getSessionContextUsage(this.deps.db, this.conversationId, this.coreSessionId)
      const snapshot = contextSnapshotFromCore(op.context, {
        provider,
        configuredModel: provider === conversation?.provider ? conversation.model : null,
        knownWindow: previous?.provider === provider ? previous.windowTokens : null,
        ...(Number.isFinite(Date.parse(op.at)) ? { now: new Date(op.at) } : {}),
      })
      if (snapshot) setSessionContextUsage(this.deps.db, this.conversationId, this.coreSessionId, snapshot)
    } catch (error) {
      console.warn(`[agent-chat] session context not recorded (${this.coreSessionId}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private detached(inputIds: readonly string[]): boolean {
    return inputIds.length > 0 && inputIds.every((id) => this.deps.detachedInput?.(this.coreSessionId, id) === true)
  }

  /** A user turn its runner released: its spend (once), and its reply when the runner stored none. */
  private recordReleasedTurn(op: Extract<ProjectionOp, { kind: 'turn.closed' }>, startedAt: string, outbox: Array<Record<string, unknown>>, timestamp: string): void {
    const conversationId = this.conversationId
    const conversation = getAgentConversation(this.deps.db, conversationId)
    if (!conversation) return
    const invocationId = coreTurnInvocationId(conversation.id, op.turnId, this.coreSessionId)
    if (!this.deps.db.prepare('SELECT 1 FROM agent_invocations WHERE id = ?').get(invocationId)) {
      this.recordInvocation(conversation, { id: invocationId, providerId: conversation.provider, model: null, usage: op.usage, status: op.status, origin: 'user', startedAt, finishedAt: op.at })
      if (conversation.pinned_project_id) outbox.push({ type: 'spending.invalidated', projectId: conversation.pinned_project_id })
    }
    const stored = this.deps.db.prepare('SELECT 1 FROM agent_messages WHERE conversation_id = ? AND core_turn_id = ?').get(conversationId, op.turnId)
    if (stored || !op.text.trim()) return
    const message = addAgentMessage(this.deps.db, { conversationId, role: 'assistant', content: op.text, turnOrigin: 'user', coreTurnId: op.turnId })
    outbox.push({ type: 'agent_turn_done', conversationId, turnId: op.turnId, origin: 'user', status: op.status, triggeredBy: [], fullText: op.text, messageId: message.id, ...this.tag, timestamp })
  }

  private subagentKnown(subagentId: string): boolean {
    return !!this.deps.db.prepare('SELECT 1 FROM agent_subagents WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ?').get(this.conversationId, subagentId, this.coreSessionId)
  }

  private subagentStartedAt(subagentId: string): string | null {
    const row = this.deps.db.prepare('SELECT started_at FROM agent_subagents WHERE conversation_id = ? AND subagent_id = ?').get(this.conversationId, subagentId) as { started_at: string } | undefined
    return row?.started_at ?? null
  }

  private recordInvocation(conversation: NonNullable<ReturnType<typeof getAgentConversation>>, invocation: {
    id: string
    providerId: string
    model: string | null
    usage: Usage
    status: string
    origin: TurnOrigin
    startedAt: string
    finishedAt: string
  }): void {
    let adapter: ProviderAdapter
    try { adapter = this.deps.adapterFor(invocation.providerId) } catch { return }
    const usage = invocation.usage
    const normalised = {
      ...(usage.inputTokens !== null ? { tokens_in: usage.inputTokens } : {}),
      ...(usage.outputTokens !== null ? { tokens_out: usage.outputTokens } : {}),
      ...(usage.cacheReadTokens !== null ? { tokens_cache_read: usage.cacheReadTokens } : {}),
      ...(usage.cacheWriteTokens !== null ? { tokens_cache_create: usage.cacheWriteTokens } : {}),
      ...(usage.costUsd !== null && !usage.costEstimated ? { total_cost_usd: usage.costUsd } : {}),
      ...(usage.model ?? invocation.model ? { model: usage.model ?? invocation.model! } : {}),
    }
    const fallbackModel = invocation.model ?? (invocation.providerId === conversation.provider ? conversation.model : null)
    const { result, estimated } = finaliseNormalisedResult(adapter, normalised, {
      ...(fallbackModel ? { fallbackModel } : {}),
      durationMs: Math.max(0, Date.parse(invocation.finishedAt) - Date.parse(invocation.startedAt)),
    })
    recordAgentInvocation(this.deps.db, {
      id: invocation.id,
      conversation_id: conversation.id,
      project_id: conversation.pinned_project_id ?? null,
      provider: adapter.id,
      status: invocation.status === 'completed' ? 'success' : invocation.status === 'stopped' || invocation.status === 'interrupted' ? 'aborted' : 'failed',
      started_at: invocation.startedAt,
      finished_at: invocation.finishedAt,
      total_cost_usd_estimated: estimated,
      origin: invocation.origin,
      surface: this.surface,
      ...result,
    })
  }
}
