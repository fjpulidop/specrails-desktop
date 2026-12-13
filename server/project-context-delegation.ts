/**
 * Delegated plan steps wiring for one project (server/modules/delegation).
 *
 * Binds the delegation use cases to THIS project's database, Git checkouts and
 * loop engine: an Intent parent is read through the project's Intent use cases;
 * its steps run as `factory:delegated-step` loop runs in their own worktrees on
 * the mission's provider, the helper roles resolved by agent-roles; the safe
 * point reads the missions' session state (no live sub-agent; the orchestrator
 * idle or blocked in `specrails_wait`). Run transitions and the orchestrators'
 * idle/wait moments arrive on the in-process broadcast bus.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { DbInstance } from './db'
import { getProjectSettings } from './db'
import { getRoleRouting } from './desktop-db'
import { newId } from './ids'
import { getMobileEventBus } from './mobile/mobile-event-bus'
import { AGENT_ROLES, createSessionRoleResolver, type ResolvedAgentRole } from './modules/agent-roles'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import {
  OPEN_STEP_STATES, createDelegationService, createSqliteDelegatedStepStore, createStepGit, isOrchestratorWaiting, onOrchestratorWait, readDelegationSettings, readStepRunStatus,
  stepView, type DelegatedStep, type DelegationService, type ParentRef, type ParentWorkspace,
} from './modules/delegation'
import { isolatedRepositoryTarget, prepareIsolatedWorktree, resolveOverlaySources } from './modules/delivery/runtime/isolated-worktree'
import { probeCoreCapabilities } from './modules/loops/runtime/builtin-loops'
import { loadConstantMap } from './modules/loops/runtime/loop-constants'
import { DELEGATED_STEP_LOOP_ID, delegatedStepGraph, supportsDelegatedSteps, type DelegatedRoleEngine } from './modules/loops/runtime/loop-delegated-step-recipe'
import { getLoopRun } from './modules/loops/runtime/loop-runs-store'
import { conversationSessionState } from './modules/missions/runtime/agent-session-store'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { delegatedStepChanged } from './modules/missions/runtime/mission-plan'
import { reapWorktreeLeftovers } from './modules/terminals/runtime/worktree-process-reaper'
import type { ProjectContext } from './project-registry'
import { getAdapter } from './providers'
import { isReasoningEffortValidForModel } from './providers/runtime'
import type { ReasoningEffort } from './providers/types'
import { withRepoLock } from './repo-lock'
import type { WsMessage } from './types'
import { resolveProjectExecution } from './workspace-resolution'
import { applyWorktreeOverlay } from './worktree-overlay'
import { defaultGitRunner, listWorktrees, removeWorktree } from './worktree-manager'
import { linkNodeModulesIntoWorktree } from './worktree-node-modules'

const canonical = (value: string) => { try { return fs.realpathSync(value) } catch { return path.resolve(value) } }
const isInside = (child: string, root: string) => { const relative = path.relative(canonical(root), canonical(child)); return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative) }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** What a mission's sessions are doing now, as the session-renewal host reads it (current session only). */
export interface OrchestratorActivity {
  /** The conversation's renewable session (its Intent's while in Intent), or null. */
  renewalSession(conversationId: string): { coreSessionId: string } | null
  renewalLiveWork(conversationId: string, coreSessionId: string): { turn: boolean; backgroundTurn: boolean; liveSubagents: number }
}

/**
 * The integration safe point of an orchestrator: no live sub-agent, and the
 * orchestrator idle, blocked in `specrails_wait`, or itself asking (its own tool
 * call). Read on its CURRENT session: a session a renewal closed never holds a
 * step back, and the steps themselves never count as the session's work.
 */
export function orchestratorSafePoint(conversationId: string, requested: boolean, activity: OrchestratorActivity | null, fallback: () => { residentPhase: string; liveSubagents: number } | null, waiting: (id: string) => boolean): { safe: true } | { safe: false; waitingFor: 'subagents' | 'orchestrator' } {
  const current = activity?.renewalSession(conversationId) ?? null
  if (activity && current) {
    const live = activity.renewalLiveWork(conversationId, current.coreSessionId)
    if (live.liveSubagents > 0) return { safe: false, waitingFor: 'subagents' }
    return requested || waiting(conversationId) || (!live.turn && !live.backgroundTurn) ? { safe: true } : { safe: false, waitingFor: 'orchestrator' }
  }
  const state = fallback()
  if (state && state.liveSubagents > 0) return { safe: false, waitingFor: 'subagents' }
  return requested || !state || state.residentPhase === 'idle' || waiting(conversationId) ? { safe: true } : { safe: false, waitingFor: 'orchestrator' }
}

/** A delegated step settled: a pending session renewal of its mission may run now (`recheck(id, 'step-settled')`). */
export function recheckRenewalOnSettled(step: Pick<DelegatedStep, 'conversationId'>, renewal: { recheck(conversationId: string, why: 'step-settled'): void } | null | undefined): void {
  if (!step.conversationId || !renewal) return
  try { renewal.recheck(step.conversationId, 'step-settled') } catch { /* renewal is best effort */ }
}

/**
 * A delegated step changed state: its mission's plan shows it on the step it
 * names (Specrails overlay: running → in progress, integrated → review,
 * conflicts / failed / spend limit → blocked). Best effort, never throws.
 */
export function notifyPlanOfStep(step: Pick<DelegatedStep, 'id' | 'conversationId' | 'planStep' | 'state'>, projectSlug: string, at: string = new Date().toISOString()): void {
  if (!step.conversationId) return
  try { delegatedStepChanged(step.conversationId, { id: step.id, step: step.planStep, state: step.state, at, ref: `step:${projectSlug}/${step.id}` }) } catch { /* the plan is advisory */ }
}

/** An Intent's open delegated steps, for a session handoff (they outlive the session). */
export function openDelegatedSteps(ctx: Pick<ProjectContext, 'project' | 'delegation'> | undefined, flowId: string): Array<{ ref: string; step: string; state: string }> {
  const service = ctx?.delegation
  if (!service) return []
  return service.list({ parent: { kind: 'intent', flowId } })
    .filter((step) => OPEN_STEP_STATES.has(step.state))
    .map((step) => ({ ref: `step:${ctx!.project.slug}/${step.id}`, step: step.planStep, state: step.state }))
}

function engineOf(role: ResolvedAgentRole | undefined, provider: string): DelegatedRoleEngine {
  if (!role || role.inherits) return { provider: 'inherit' }
  return { provider, model: role.model, effort: role.effort }
}

/** Creates the project's delegation service, attaches it to `ctx` and starts listening. */
export function createProjectDelegation(deps: { ctx: ProjectContext; db: DbInstance; desktopDb: DbInstance }): DelegationService {
  const { ctx, db, desktopDb } = deps
  const project = ctx.project
  const store = createSqliteDelegatedStepStore(db)
  const rolesOf = createSessionRoleResolver({
    conversation: (conversationId) => getAgentConversation(desktopDb, conversationId),
    provider: (providerId) => getAdapter(providerId),
    routing: () => getRoleRouting(desktopDb),
    projectRoles: () => getProjectSettings(db).agentRoles,
  })
  const repository = (repositoryId: string | null | undefined) => isolatedRepositoryTarget(project, repositoryId)
  const stepRoot = (step: DelegatedStep, repositoryId: string | null | undefined) => path.join(repository(repositoryId).worktreesRoot, `step-${step.id}-${step.attempt}`)

  function resolveParent(parent: ParentRef): ParentWorkspace | null {
    if (parent.kind === 'intent') {
      let session
      try { session = ctx.flow?.getFlow(parent.flowId) } catch { return null }
      if (!session || !session.worktreePath) return null
      const conversation = getAgentConversation(desktopDb, session.conversationId)
      return {
        parent, active: session.state === 'active' && session.step === null && fs.existsSync(session.worktreePath),
        worktreePath: session.worktreePath, repositoryId: session.repositoryId ?? null, ticketId: session.ticketId ?? 0,
        conversationId: session.conversationId,
        provider: conversation?.provider ?? project.provider ?? 'claude', model: conversation?.model ?? null, effort: conversation?.reasoning_effort ?? null,
      }
    }
    const run = getLoopRun(db, parent.runId)
    if (!run) return null
    let request: { cwd?: string; isolation?: { worktreePath?: string }; repositoryId?: string } = {}
    try { request = run.run_request_json ? JSON.parse(run.run_request_json) as typeof request : {} } catch { request = {} }
    const worktreePath = request.isolation?.worktreePath ?? request.cwd
    if (!worktreePath) return null
    return {
      parent, active: run.status === 'running' && fs.existsSync(worktreePath), worktreePath, repositoryId: request.repositoryId ?? null,
      ticketId: run.ticket_id ?? 0, conversationId: ctx.railLoopRuns.get(parent.runId)?.originConversationId ?? null,
      provider: run.provider ?? project.provider ?? 'claude', model: run.model ?? null, effort: run.reasoning_effort ?? null,
    }
  }

  /** The hand-off freeze's never-commit set: the overlay and the warm dependency links. */
  function freezeExcludes(input: { worktreePath: string; provider: string; repositoryId?: string | null }): string[] {
    const target = repository(input.repositoryId)
    const sources = resolveOverlaySources({ slug: project.slug, baseRepo: target.path, provider: input.provider }, target.primary ? undefined : () => resolveProjectExecution(project))
    const overlay = applyWorktreeOverlay({ worktreePath: input.worktreePath, ...sources })
    const warm = linkNodeModulesIntoWorktree(target.path, input.worktreePath)
    return [...new Set([...overlay.createdPaths, ...(warm.authenticated ?? warm.linked ?? [])])]
  }

  let service: DelegationService
  service = createDelegationService({
    store,
    parents: { resolve: resolveParent },
    git: createStepGit({ excludes: freezeExcludes }),
    worktrees: {
      async create({ step, parent, baseSha }) {
        const prepared = await prepareIsolatedWorktree({
          ctx, ticketId: parent.ticketId, repositoryId: parent.repositoryId, provider: parent.provider,
          runId: `step-${step.id}-${step.attempt}`, baseCommit: baseSha, branch: `sr/${project.slug}/step-${step.id}${step.attempt > 1 ? `-${step.attempt}` : ''}`,
          onDegraded: (warnings) => console.warn(`[delegation] step ${step.id} worktree degraded: ${warnings.join('; ')}`),
        })
        return { worktreePath: prepared.worktreePath, branch: prepared.branch }
      },
      async release({ step, parent, deleteBranch }) {
        const repositoryId = parent?.repositoryId ?? null
        const repo = repository(repositoryId).path
        const root = stepRoot(step, repositoryId)
        const target = step.worktreePath
        // Never anything outside the step's own mount root.
        if (target && !isInside(target, root)) throw new Error(`Refusing to remove ${target}: it is not a step-owned worktree`)
        await withRepoLock(repo, async () => {
          const mounted = target ? (await listWorktrees(defaultGitRunner, repo)).some((entry) => canonical(entry) === canonical(target)) : false
          if (mounted && target) {
            await reapWorktreeLeftovers({ worktreePaths: [target], reason: 'delegated-step-worktree-removed' })
            await removeWorktree(defaultGitRunner, { repoDir: repo, worktreePath: target, branch: step.branch ?? '', deleteBranch: deleteBranch && !!step.branch, force: true })
          } else if (deleteBranch && step.branch) {
            await defaultGitRunner.run(['branch', '-D', step.branch], repo)
          }
          try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* an empty mount root */ }
        })
      },
    },
    runner: {
      async available() {
        const probe = await probeCoreCapabilities()
        if (!probe.known) return { available: false, reason: 'Specrails Core could not be loaded; delegated steps need it.' }
        return supportsDelegatedSteps(probe.capabilities) ? { available: true } : { available: false, reason: 'This Specrails Core cannot run delegated steps (workflow definitions); update Core.' }
      },
      async launch({ step, parent, worktreePath, branch, runId }) {
        const probe = await probeCoreCapabilities()
        const roles = parent.conversationId ? rolesOf(parent.conversationId)?.resolved.roles ?? [] : []
        const role = (id: string) => roles.find((candidate) => candidate.id === id)
        const workRole = step.role
        const graph = delegatedStepGraph({
          step: step.planStep, brief: step.brief, role: step.role, files: step.files, verify: step.verify,
          instructions: { work: AGENT_ROLES.find((spec) => spec.id === workRole)!.instructions, check: AGENT_ROLES.find((spec) => spec.id === 'verifier')!.instructions },
          engines: { work: engineOf(role(workRole), parent.provider), check: engineOf(role('verifier'), parent.provider) },
          capabilities: probe.capabilities,
        })
        const adapter = getAdapter(parent.provider)
        const model = parent.model ?? adapter.defaultModel()
        const effort = parent.effort && isReasoningEffortValidForModel(adapter, model, parent.effort) ? parent.effort as ReasoningEffort : undefined
        const request = {
          runId, loopId: DELEGATED_STEP_LOOP_ID, loopName: `Delegated step · ${step.planStep.slice(0, 120)}`, graph, projectId: project.id,
          ...(parent.repositoryId ? { repositoryId: parent.repositoryId } : {}),
          cwd: worktreePath, repoDir: worktreePath, railIndex: null, ticketId: null, spec: undefined,
          constants: loadConstantMap(desktopDb), provider: parent.provider, model, ...(effort ? { effort } : {}),
          ...(step.budgetUsd !== null ? { runCapUsd: step.budgetUsd } : {}),
          isolation: { branch, worktreePath },
        }
        void ctx.loopRunManager.run(request).then(
          (result) => {
            try { ctx.onLoopRunFinished(result.runId, result.outcome, result.stallReason ? { stallReason: result.stallReason } : undefined) } catch (error) { console.warn(`[delegation] run ${result.runId} settlement: ${message(error)}`) }
            void service.onRunSettled(result.runId, result.outcome)
          },
          (error) => { void service.onRunSettled(runId, 'failed', `The step's run could not start: ${message(error)}`) },
        )
      },
      stop: (runId) => { ctx.loopRunManager.cancel(runId) },
      status: (runId) => readStepRunStatus(db, runId, { budgetHeld: (id) => ctx.loopRunManager.budgetPause(id) !== null, workRole: store.findByRun(runId)?.role }),
      resumeBudget(runId, budgetUsd) {
        const resumed = ctx.loopRunManager.resumeBudgetPause(runId, { raiseTo: budgetUsd })
        return resumed.status === 'resumed' ? 'resumed' : resumed.status === 'over_budget' ? 'over_budget' : 'not_held'
      },
    },
    safePoint: {
      check({ parent, requested }) {
        if (parent.parent.kind === 'run') {
          const run = getLoopRun(db, parent.parent.runId)
          return !run || run.status !== 'running' || ctx.loopRunManager.isPaused(parent.parent.runId) ? { safe: true } : { safe: false, waitingFor: 'orchestrator' }
        }
        const conversationId = parent.conversationId
        if (!conversationId) return { safe: true }
        return orchestratorSafePoint(conversationId, requested, getAgentChatManager(), () => conversationSessionState(desktopDb, conversationId), isOrchestratorWaiting)
      },
    },
    events: {
      changed(step, siblings) {
        const view = stepView(step, siblings)
        ctx.broadcast({
          type: 'delegation.step', projectId: project.id, stepId: step.id, conversationId: step.conversationId,
          parentKind: step.parent.kind, parentId: step.parent.kind === 'intent' ? step.parent.flowId : step.parent.runId,
          step: view, timestamp: new Date().toISOString(),
        } as unknown as WsMessage)
        // The mission's plan follows the step (a separate, best-effort call).
        notifyPlanOfStep(step, project.slug)
      },
      // Live work of the session settled from the renewal's point of view: re-check a pending renewal.
      settled: (step) => recheckRenewalOnSettled(step, getAgentChatManager()?.sessionRenewal()),
    },
    settings: () => readDelegationSettings(desktopDb),
    clock: { now: () => new Date().toISOString(), ms: () => Date.now() },
    ids: newId,
  })

  const offBus = getMobileEventBus().onMessage((msg) => {
    const record = msg as unknown as Record<string, unknown>
    if (record.projectId === project.id) service.observe(record)
    // The orchestrator's turn ended with no sub-agent left: integrate what waited for it.
    if (record.type === 'agent_resident_state' && record.phase === 'idle' && !Number(record.liveSubagents) && typeof record.conversationId === 'string') {
      void service.onSafePoint(record.conversationId).catch(() => undefined)
    }
  })
  const offWaits = onOrchestratorWait((conversationId) => { void service.onSafePoint(conversationId).catch(() => undefined) })
  ctx.delegation = service
  ctx.delegationWatch = { stop() { offBus(); offWaits() } }
  return service
}
