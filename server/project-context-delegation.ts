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
  OPEN_STEP_STATES, SPEC_SYNC_BRIEF, SPEC_SYNC_ROLE, SPEC_SYNC_STEP, createDelegationService, createSqliteDelegatedStepStore, createStepGit, isOrchestratorWaiting, onOrchestratorWait, readDelegationSettings, readStepRunStatus,
  stepView, type DelegatedStep, type DelegationService, type ParentRef, type ParentWorkspace,
} from './modules/delegation'
import { isolatedRepositoryTarget, prepareIsolatedWorktree, resolveOverlaySources } from './modules/delivery/runtime/isolated-worktree'
import { probeCoreCapabilities } from './modules/loops/runtime/builtin-loops'
import { loadConstantMap } from './modules/loops/runtime/loop-constants'
import { DELEGATED_STEP_LOOP_ID, delegatedStepGraph, supportsDelegatedSteps, type DelegatedRoleEngine } from './modules/loops/runtime/loop-delegated-step-recipe'
import { probeDefinitionRun } from './modules/loops/runtime/loop-definition-recovery'
import { SPEC_SYNC_LOOP_ID, specHealthNote, specHealthOf, specSyncGraph, supportsSpecSync, type SpecHealth } from './modules/loops/runtime/loop-spec-sync-recipe'
import { getLoopRun } from './modules/loops/runtime/loop-runs-store'
import { conversationSessionState } from './modules/missions/runtime/agent-session-store'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { delegatedStepChanged } from './modules/missions/runtime/mission-plan'
import { reapWorktreeLeftovers } from './modules/terminals/runtime/worktree-process-reaper'
import type { IntentSession } from './modules/intent'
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

/** A spec sync is not started again sooner than this after the previous one began (automatic syncs only). */
export const SPEC_SYNC_MIN_INTERVAL_MS = 3 * 60_000

/** Where the living spec of an Intent stands. */
export interface SpecSyncStatus {
  /** The scribe is on for the Intent's mission: syncs start by themselves when a turn ends. */
  enabled: boolean
  /** `never`: no sync yet; `syncing`: one is open; `current`: the last one finished and was integrated; `failed`: the last one did not. */
  state: 'never' | 'syncing' | 'current' | 'failed'
  /** The latest sync (its step ref, state and when it started). */
  step: { ref: string; state: string; at: string } | null
  /** When the last integrated sync finished. */
  syncedAt: string | null
  /** What that sync left; null when none finished or its run can no longer be read. */
  health: SpecHealth | null
}

export type SpecSyncRefusal = 'intent_not_active' | 'multi_repository' | 'core_unsupported' | 'already_syncing' | 'too_soon' | 'nothing_built' | 'unchanged' | 'scribe_off'

/** The living spec of a project's Intents: Specrails keeps their OpenSpec change current with spec syncs. */
export interface ProjectSpecSync {
  /** The scribe (an opt-in session role) is on for the Intent's mission. */
  enabled(flowId: string): boolean
  /**
   * Start a sync now. `automatic` (a turn just ended): only with the scribe on, not sooner than the
   * minimum interval, and only when the Intent built something. Without it (the person or the agent
   * asked): whenever the Intent is active and no sync is open.
   */
  sync(flowId: string, options?: { automatic?: boolean }): Promise<{ started: true; step: string } | { started: false; reason: SpecSyncRefusal; step?: string }>
  /** `announce`: also tell the Intent's surfaces (a sync just started or settled). `settled`: a sync of it settled this instant. */
  status(flowId: string, options?: { announce?: boolean; settled?: boolean }): Promise<SpecSyncStatus>
  /** What the spec still misses, for the agent's turn note (from the last status read; never blocks a turn). */
  note(conversationId: string): string | null
}

/**
 * Core keeps what a change described at its last derivation beside the runs of its state root. A project
 * whose state lives in its own checkout gives every worktree its own root: the record a spec sync wrote
 * in its step worktree is carried to the Intent's, where the hand-off reads it. A project with one shared
 * state root has nothing here to carry. Never throws: without the record the hand-off derives in full.
 */
export function carryDerivationRecords(fromWorktree: string, toWorktree: string): number {
  const relative = path.join('.specrails', 'pipeline', '_derivations')
  const from = path.join(fromWorktree, relative), to = path.join(toWorktree, relative)
  let carried = 0
  try {
    if (canonical(fromWorktree) === canonical(toWorktree)) return 0
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      fs.mkdirSync(to, { recursive: true, mode: 0o700 })
      const temp = path.join(to, `${entry.name}.${process.pid}.tmp`)
      fs.copyFileSync(path.join(from, entry.name), temp)
      fs.renameSync(temp, path.join(to, entry.name))
      carried += 1
    }
  } catch { /* no record there (a shared state root), or one that could not be read */ }
  return carried
}

/** What the living spec needs from its composition (the delegation service, the Intent, Core): injected so its rules are tested alone. */
export interface SpecSyncDeps {
  /** The project's slug (step refs). */
  slug: string
  parent(flowId: string): Pick<ParentWorkspace, 'active' | 'derivation' | 'conversationId'> | null
  /** The scribe role is on for the Intent's mission. */
  scribeOn(flowId: string): boolean
  /** The Intent's spec syncs, oldest first. */
  steps(flowId: string): DelegatedStep[]
  /** The selected Core can keep a spec in sync. */
  supported(): Promise<boolean>
  /** Files the Intent changed so far (null: unknown). */
  changedFiles(flowId: string): Promise<number | null>
  delegate(flowId: string): Promise<DelegatedStep>
  /** What a finished sync run left (kept when the run settled: its own state goes with the step worktree). */
  health(runId: string): Promise<SpecHealth | null>
  /** The open Intent of a conversation. */
  intentOf(conversationId: string): string | null
  announce?(flowId: string, conversationId: string | null, status: SpecSyncStatus): void
  /** The content identity of the Intent's working tree now (null: unknown). */
  fingerprint?(flowId: string): Promise<string | null>
  now?(): number
}

/** A probe row carries the piece output under `output`; older Cores give it bare. */
const pieceOutput = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value) && 'output' in (value as object) ? (value as { output: unknown }).output : value

export function createSpecSync(deps: SpecSyncDeps): ProjectSpecSync {
  const now = deps.now ?? Date.now
  const stepRef = (id: string) => `step:${deps.slug}/${id}`
  /** Health by sync step (a settled run does not change) and the last status of each Intent (for the turn note). */
  const healthByStep = new Map<string, SpecHealth>()
  const lastStatus = new Map<string, SpecSyncStatus>()
  const healthTries = new Map<string, number>()
  /** The working tree each Intent had right after its last sync was integrated (this process only: unknown after a restart). */
  const syncedTree = new Map<string, { step: string; tree: string }>()
  const specSync: ProjectSpecSync = {
    enabled: (flowId) => deps.scribeOn(flowId),
    async sync(flowId, options = {}) {
      const parent = deps.parent(flowId)
      if (!parent || !parent.active) return { started: false, reason: 'intent_not_active' }
      if (!parent.derivation) return { started: false, reason: 'multi_repository' }
      if (options.automatic && !deps.scribeOn(flowId)) return { started: false, reason: 'scribe_off' }
      const steps = deps.steps(flowId)
      const open = steps.find((step) => OPEN_STEP_STATES.has(step.state))
      if (open) return { started: false, reason: 'already_syncing', step: stepRef(open.id) }
      if (!await deps.supported()) return { started: false, reason: 'core_unsupported' }
      if (options.automatic) {
        const latest = steps.at(-1)
        if (latest && now() - Date.parse(latest.createdAt) < SPEC_SYNC_MIN_INTERVAL_MS) return { started: false, reason: 'too_soon', step: stepRef(latest.id) }
        // Nothing differs from the base yet: there is no change to describe.
        if (await deps.changedFiles(flowId) === 0) return { started: false, reason: 'nothing_built' }
        // The tree is exactly as the last sync left it: there is nothing new to describe.
        const synced = syncedTree.get(flowId)
        if (synced && latest && synced.step === latest.id && await deps.fingerprint?.(flowId).catch(() => null) === synced.tree) return { started: false, reason: 'unchanged', step: stepRef(latest.id) }
      }
      const step = await deps.delegate(flowId)
      void specSync.status(flowId, { announce: true }).catch(() => undefined)
      return { started: true, step: stepRef(step.id) }
    },
    async status(flowId, options = {}) {
      const steps = deps.steps(flowId)
      const latest = steps.at(-1) ?? null
      const done = [...steps].reverse().find((step) => step.state === 'integrated') ?? null
      // Integrated at a safe point (the agent is not writing): what the tree is now is what the sync described.
      if (options.settled && latest?.state === 'integrated' && syncedTree.get(flowId)?.step !== latest.id) {
        const tree = await deps.fingerprint?.(flowId).catch(() => null)
        if (tree) syncedTree.set(flowId, { step: latest.id, tree })
      }
      let health: SpecHealth | null = null
      if (done?.runId) {
        health = healthByStep.get(done.id) ?? null
        // A run that cannot be read is tried again a few times (the server just started), not on every read.
        if (!health && (healthTries.get(done.id) ?? 0) < 3) {
          healthTries.set(done.id, (healthTries.get(done.id) ?? 0) + 1)
          try {
            health = await deps.health(done.runId)
          } catch { health = null }
          // A run that cannot be read now may be readable later (the server just started): only a read is kept.
          if (health) healthByStep.set(done.id, health)
        }
      }
      const status: SpecSyncStatus = {
        enabled: deps.scribeOn(flowId),
        // A sync given up for a hand-off (cancelled) leaves the spec as the last finished one left it.
        state: !latest ? 'never' : OPEN_STEP_STATES.has(latest.state) ? 'syncing' : latest.state === 'integrated' || (done && latest.state === 'cancelled') ? 'current' : 'failed',
        step: latest ? { ref: stepRef(latest.id), state: latest.state, at: latest.createdAt } : null,
        syncedAt: done ? done.finishedAt ?? done.updatedAt : null,
        health,
      }
      lastStatus.set(flowId, status)
      if (options.announce) deps.announce?.(flowId, deps.parent(flowId)?.conversationId ?? null, status)
      return status
    },
    note(conversationId) {
      const flowId = deps.intentOf(conversationId)
      const status = flowId ? lastStatus.get(flowId) : undefined
      // Not read yet (the server just started): read it for the next turn, never for this one.
      if (flowId && !status) void specSync.status(flowId).catch(() => undefined)
      return status?.health ? specHealthNote(status.health) : null
    },
  }
  return specSync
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
        // A spec sync keeps one change in one repository: an Intent across several repositories has none to keep here.
        ...(session.companions?.length ? {} : { derivation: { baseSha: session.baseSha, changeId: session.derivedChanges?.at(-1) ?? null, since: session.createdAt } }),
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
  const stepGit = createStepGit({ excludes: freezeExcludes })
  // What each spec sync left, by run: read from the run while its worktree exists, kept in the project database.
  const healthKey = (runId: string) => `spec_sync_health:${runId}`
  const readSpecHealth = (runId: string): SpecHealth | null => {
    try {
      const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(healthKey(runId)) as { value?: string } | undefined
      return row?.value ? JSON.parse(row.value) as SpecHealth : null
    } catch { return null }
  }
  const keepSpecHealth = async (runId: string): Promise<SpecHealth | null> => {
    const probe = await probeDefinitionRun({ db, cwd: project.path, env: process.env }, runId, true)
    const output = (nodePath: string) => [...(probe.scopes ?? [])].reverse().find((scope) => scope.nodePath === nodePath && scope.output !== undefined)?.output
    // A run that did not finish left a change nobody integrated: it says nothing about the spec.
    const health = probe.status === 'succeeded' ? specHealthOf({ derive: pieceOutput(output('derive')), trace: pieceOutput(output('trace')) }) : null
    if (!health && probe.status !== 'failed' && probe.status !== 'cancelled') console.warn(`[delegation] spec sync ${runId}: no health read (run ${probe.status}${probe.error ? `, ${probe.error.code}: ${probe.error.message}` : ''}; ${(probe.scopes ?? []).length} scope(s): ${(probe.scopes ?? []).map((scope) => `${scope.nodePath}${scope.output === undefined ? '' : '+'}`).join(' ')})`)
    if (health) db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(healthKey(runId), JSON.stringify(health))
    return health
  }
  service = createDelegationService({
    store,
    parents: { resolve: resolveParent },
    git: stepGit,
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
        // A spec sync's run keeps its state in this worktree: what it left (Core's record of the change, the
        // health it reported) is taken out before the worktree goes. Releasing it ends every process in it.
        if (step.role === SPEC_SYNC_ROLE && target && fs.existsSync(target)) {
          if (parent) carryDerivationRecords(target, parent.worktreePath)
          if (step.runId && !readSpecHealth(step.runId)) await keepSpecHealth(step.runId).catch((error) => console.warn(`[delegation] spec sync ${step.runId} health: ${message(error)}`))
        }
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
        const adapter = getAdapter(parent.provider)
        const model = parent.model ?? adapter.defaultModel()
        const effort = parent.effort && isReasoningEffortValidForModel(adapter, model, parent.effort) ? parent.effort as ReasoningEffort : undefined
        const settled = (run: Promise<{ runId: string; outcome: string; stallReason?: string }>) => void run.then(
          (result) => {
            try { ctx.onLoopRunFinished(result.runId, result.outcome as never, result.stallReason ? { stallReason: result.stallReason } : undefined) } catch (error) { console.warn(`[delegation] run ${result.runId} settlement: ${message(error)}`) }
            void service.onRunSettled(result.runId, result.outcome)
          },
          (error) => { void service.onRunSettled(runId, 'failed', `The step's run could not start: ${message(error)}`) },
        )
        if (step.role === SPEC_SYNC_ROLE) {
          // The living spec: Core's own derivation of the parent's work, on this snapshot of it.
          // What the last sync described comes along (a snapshot never carries Specrails' own state), so only what moved since is read.
          carryDerivationRecords(parent.worktreePath, worktreePath)
          if (!supportsSpecSync(probe.capabilities)) throw new Error('This Specrails Core cannot keep a spec in sync (it needs deriveAdopt); update Core.')
          if (!parent.derivation || parent.parent.kind !== 'intent') throw new Error('A spec sync needs an Intent session in one repository.')
          let session: IntentSession | null = null
          try { session = ctx.flow?.getFlow(parent.parent.flowId) ?? null } catch { session = null }
          const input = session && ctx.flowDerivationInput ? ctx.flowDerivationInput(session) : { summary: '', acceptedScope: '' }
          const ticket = parent.ticketId ? ctx.getTicketSpec(parent.ticketId) : undefined
          settled(ctx.loopRunManager.run({
            runId, loopId: SPEC_SYNC_LOOP_ID, loopName: 'Spec sync', projectId: project.id,
            graph: specSyncGraph({ engine: engineOf(role(SPEC_SYNC_ROLE), parent.provider), capabilities: probe.capabilities }),
            ...(parent.repositoryId ? { repositoryId: parent.repositoryId } : {}),
            cwd: worktreePath, repoDir: worktreePath, railIndex: null, ticketId: null,
            // The title names the change exactly as the hand-off will; no ticket id travels: a sync never settles a spec.
            spec: ticket ? { title: ticket.title, description: ticket.description } : undefined,
            constants: loadConstantMap(desktopDb), provider: parent.provider, model, ...(effort ? { effort } : {}),
            ...(step.budgetUsd !== null ? { runCapUsd: step.budgetUsd } : {}),
            isolation: { branch, worktreePath },
            flowDerivation: { baseSha: parent.derivation.baseSha, summary: input.summary, ...(input.acceptedScope ? { acceptedScope: input.acceptedScope } : {}), ...(parent.derivation.changeId ? { changeId: parent.derivation.changeId } : {}) },
          }))
          return
        }
        const workRole = step.role as Exclude<typeof step.role, typeof SPEC_SYNC_ROLE>
        const graph = delegatedStepGraph({
          step: step.planStep, brief: step.brief, role: workRole, files: step.files, verify: step.verify,
          instructions: { work: AGENT_ROLES.find((spec) => spec.id === workRole)!.instructions, check: AGENT_ROLES.find((spec) => spec.id === 'verifier')!.instructions },
          engines: { work: engineOf(role(workRole), parent.provider), check: engineOf(role('verifier'), parent.provider) },
          capabilities: probe.capabilities,
        })
        const request = {
          runId, loopId: DELEGATED_STEP_LOOP_ID, loopName: `Delegated step · ${step.planStep.slice(0, 120)}`, graph, projectId: project.id,
          ...(parent.repositoryId ? { repositoryId: parent.repositoryId } : {}),
          cwd: worktreePath, repoDir: worktreePath, railIndex: null, ticketId: null, spec: undefined,
          constants: loadConstantMap(desktopDb), provider: parent.provider, model, ...(effort ? { effort } : {}),
          ...(step.budgetUsd !== null ? { runCapUsd: step.budgetUsd } : {}),
          isolation: { branch, worktreePath },
        }
        settled(ctx.loopRunManager.run(request))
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
        // The mission's plan follows the step (a separate, best-effort call). A spec sync is no step of the plan.
        if (step.role !== SPEC_SYNC_ROLE) notifyPlanOfStep(step, project.slug)
      },
      // Live work of the session settled from the renewal's point of view: re-check a pending renewal.
      settled: (step) => {
        recheckRenewalOnSettled(step, getAgentChatManager()?.sessionRenewal())
        // A sync settled: read what it left, so the next turn note and the Intent card have it.
        if (step.role === SPEC_SYNC_ROLE && step.parent.kind === 'intent') void specSync.status(step.parent.flowId, { announce: true, settled: true }).catch(() => undefined)
      },
    },
    settings: () => readDelegationSettings(desktopDb),
    clock: { now: () => new Date().toISOString(), ms: () => Date.now() },
    ids: newId,
  })

  const specSync = createSpecSync({
    slug: project.slug,
    parent: (flowId) => resolveParent({ kind: 'intent', flowId }),
    scribeOn(flowId) {
      try {
        const session = ctx.flow?.getFlow(flowId)
        return !!session && rolesOf(session.conversationId)?.resolved.roles.some((role) => role.id === SPEC_SYNC_ROLE && role.enabled) === true
      } catch { return false }
    },
    steps: (flowId) => service.list({ parent: { kind: 'intent', flowId } }).filter((step) => step.role === SPEC_SYNC_ROLE).sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    async supported() {
      const probe = await probeCoreCapabilities()
      return probe.known && supportsSpecSync(probe.capabilities)
    },
    async changedFiles(flowId) {
      const built = await ctx.flow?.diffSummary?.(flowId).catch(() => null)
      return built ? built.totals.files : null
    },
    delegate: (flowId) => service.delegate({ kind: 'intent', flowId }, { step: SPEC_SYNC_STEP, brief: SPEC_SYNC_BRIEF, role: SPEC_SYNC_ROLE, integrate: 'auto' }),
    async health(runId) {
      return readSpecHealth(runId) ?? await keepSpecHealth(runId)
    },
    intentOf(conversationId) {
      try { return ctx.flow?.getByConversation(conversationId)?.id ?? null } catch { return null }
    },
    async fingerprint(flowId) {
      const parent = resolveParent({ kind: 'intent', flowId })
      if (!parent) return null
      const snapshot = await stepGit.snapshot({ worktreePath: parent.worktreePath, provider: parent.provider, repositoryId: parent.repositoryId })
      const tree = await defaultGitRunner.run(['rev-parse', '--verify', '--quiet', `${snapshot.sha}^{tree}`], parent.worktreePath)
      return tree.code === 0 && tree.stdout.trim() ? tree.stdout.trim() : null
    },
    announce(flowId, conversationId, status) {
      try { ctx.broadcast({ type: 'flow.spec', projectId: project.id, flowId, conversationId, spec: status, timestamp: new Date().toISOString() } as unknown as WsMessage) } catch { /* advisory */ }
    },
  })
  ctx.specSync = specSync

  const offBus = getMobileEventBus().onMessage((msg) => {
    const record = msg as unknown as Record<string, unknown>
    if (record.projectId === project.id) service.observe(record)
    // The orchestrator's turn ended with no sub-agent left: integrate what waited for it.
    if (record.type === 'agent_resident_state' && record.phase === 'idle' && !Number(record.liveSubagents) && typeof record.conversationId === 'string') {
      void service.onSafePoint(record.conversationId).catch(() => undefined)
      // The living spec: with the scribe on, the Intent's change is brought up to date while the person reads.
      let session: IntentSession | null = null
      try { session = ctx.flow?.getByConversation(record.conversationId) ?? null } catch { session = null }
      if (session?.state === 'active') void specSync.sync(session.id, { automatic: true }).catch(() => undefined)
    }
  })
  const offWaits = onOrchestratorWait((conversationId) => { void service.onSafePoint(conversationId).catch(() => undefined) })
  ctx.delegation = service
  ctx.delegationWatch = { stop() { offBus(); offWaits() } }
  return service
}
