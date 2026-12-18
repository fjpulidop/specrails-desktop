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
import { getProjectRepositories } from './project-repositories'
import { repositoryLockKey } from './repo-lock'
import type { RunExecutionManifest } from './modules/delivery/runtime/multi-repo-execution'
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
  HOST_STEP_ROLES, OPEN_STEP_STATES, PRE_HAND_OFF_ROLE, SPEC_SYNC_ROLE, createDelegationService, createSqliteDelegatedStepStore, createStepGit, isOrchestratorWaiting, onOrchestratorWait, readDelegationSettings, readStepRunStatus,
  stepView, type DelegatedStep, type DelegationService, type ParentRef, type ParentWorkspace, type StepGit,
} from './modules/delegation'
import { isolatedRepositoryTarget, prepareIsolatedWorktree, resolveOverlaySources } from './modules/delivery/runtime/isolated-worktree'
import { probeCoreCapabilities } from './modules/loops/runtime/builtin-loops'
import { loadConstantMap } from './modules/loops/runtime/loop-constants'
import { DELEGATED_STEP_LOOP_ID, delegatedStepGraph, supportsDelegatedSteps, type DelegatedRoleEngine } from './modules/loops/runtime/loop-delegated-step-recipe'
import { probeDefinitionRun } from './modules/loops/runtime/loop-definition-recovery'
import {
  PRE_HAND_OFF_LOOP_ID, PRE_REVIEW_LIMIT, SPEC_SYNC_LOOP_ID, preHandOffChecksOf, preHandOffGraph, preHandOffNote, preHandOffReviewNote, preHandOffReviewOf, specHealthNote, specHealthOf, specSyncGraph, supportsPreHandOff, supportsSpecSync,
  type PreHandOffChecks, type PreHandOffReview, type SpecHealth,
} from './modules/loops/runtime/loop-spec-sync-recipe'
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
/** A run's title may hold this many characters (the engine refuses a definition with a longer one). */
export const RUN_TITLE_MAX = 120
/**
 * The name of the run of a delegated step, within what a run's title may hold. An agent may name its
 * plan step with a whole sentence; the run that carries it out must still start.
 */
export function delegatedStepRunName(planStep: string): string {
  const name = `Delegated step · ${planStep.replace(/\s+/g, ' ').trim()}`
  return name.length <= RUN_TITLE_MAX ? name : `${name.slice(0, RUN_TITLE_MAX - 1).trimEnd()}…`
}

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
/** One spec sync or pre-hand-off of an Intent, for its history. */
export interface SpecSyncEntry {
  ref: string
  kind: 'sync' | 'pre-hand-off'
  state: string
  at: string
  seconds: number | null
  costUsd: number | null
  /** What its checks said (a pre-hand-off that finished). */
  checks: PreHandOffChecks['verdict'] | null
  /** Specrails started it by itself (a checkpoint), nobody asked for it. */
  automatic: boolean
}

/** Where the living spec of an Intent and its pre-hand-off checks stand. */
export interface SpecSyncStatus {
  /** The scribe is on for the Intent's mission: a pre-hand-off also brings the OpenSpec change up to date. */
  enabled: boolean
  /** `never`: no sync yet; `syncing`: one is open; `current`: the last one finished and was integrated; `failed`: the last one did not. */
  state: 'never' | 'syncing' | 'current' | 'failed'
  /** The latest sync or pre-hand-off (its step ref, state and when it started). */
  step: { ref: string; state: string; at: string } | null
  /** When the change was last brought up to date. */
  syncedAt: string | null
  /** What that left; null when none finished or its run can no longer be read. */
  health: SpecHealth | null
  /** A pre-hand-off is running now. */
  checking: boolean
  /**
   * What the last finished pre-hand-off said. `current`: the working tree is still exactly the one it
   * checked (null: not compared in this read, or unknown since the app restarted).
   */
  checks: (PreHandOffChecks & { step: string; at: string | null; current: boolean | null }) | null
  /**
   * What the review of the last finished pre-hand-off said, when it had one (a pre-hand-off somebody asked
   * for, on a change with every requirement tested and the checks passing). Null: it had none.
   */
  review: (PreHandOffReview & { step: string; at: string | null }) | null
  /** The latest syncs and pre-hand-offs, newest first. */
  history: SpecSyncEntry[]
  /** The Intent's repositories, its own first (one entry, or none, for a single-repository Intent): what commands and files are grouped by. */
  repositories: Array<{ id: string; name: string }>
}

export type SpecSyncRefusal = 'intent_not_active' | 'not_an_intent' | 'core_unsupported' | 'already_running' | 'checkpoints_off' | 'too_soon' | 'not_enough_change'

/** A checkpoint never starts sooner than this after the last pre-hand-off or sync of the Intent. */
export const CHECKPOINT_MIN_INTERVAL_MS = 10 * 60_000
/** How much the Intent's work must have moved since that one: changed lines (added plus deleted) or changed files. */
export const CHECKPOINT_MIN_LINES = 200
export const CHECKPOINT_MIN_FILES = 6
/** The plan-step name of a pre-hand-off Specrails started by itself: how one is told from a requested one. */
export const CHECKPOINT_STEP = 'Checkpoint'
export type SpecSyncStart = { started: true; step: string } | { started: false; reason: SpecSyncRefusal; step?: string }

/** The living spec and the pre-hand-off of a project's Intents. */
export interface ProjectSpecSync {
  /** The scribe (an opt-in session role) is on for the Intent's mission. */
  enabled(flowId: string): boolean
  /** Bring the OpenSpec change up to date now (a spec sync). One host-run step at a time. */
  sync(flowId: string): Promise<SpecSyncStart>
  /** Run the checks the hand-off runs, on the work as it is (a pre-hand-off); with the scribe on it syncs the spec first. */
  check(flowId: string): Promise<SpecSyncStart>
  /**
   * A turn of the Intent just ended: start a pre-hand-off by itself when its work moved enough since the
   * last one and enough time passed. This is what keeps a long session checked without the agent having
   * to call its work finished; nothing of it reaches the agent.
   */
  checkpoint(flowId: string): Promise<SpecSyncStart>
  /** `announce`: also tell the Intent's surfaces. `settled`: a step of it settled this instant. `fresh`: compare the tree with the one last checked. */
  status(flowId: string, options?: { announce?: boolean; settled?: boolean; fresh?: boolean }): Promise<SpecSyncStatus>
  /** What the checks said and what the spec still misses, as the agent reads it (null: nothing to say). */
  notes(flowId: string): Promise<string | null>
  /** Hand those notes to the Intent's agent as a message of its conversation. */
  tellAgent(flowId: string): Promise<{ sent: boolean; reason?: 'nothing_to_tell' | 'intent_not_active' }>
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

/**
 * One more repository of a host-run step of a multi-repository Intent: the snapshot it started from, its
 * step worktree and branch, and its committed result.
 */
export interface StepCompanion { repositoryId: string; parentWorktree: string; intentBaseSha: string | null; baseSha: string; anchorBaseSha: string; branch: string; worktreePath: string | null; resultSha?: string }

/**
 * The run of a host-run step across every repository of a multi-repository Intent: each in its own step
 * worktree, measured against the Intent's own base there, one OpenSpec change per repository, exactly as
 * the Intent's hand-off launches. Null when the Intent has one repository, or its repositories cannot
 * be named in the project.
 */
export function stepExecutionManifest(input: {
  runId: string; projectId: string; projectPath: string; stepId: string; branch: string
  members: ReadonlyArray<{ id: string; name: string; path: string; isPrimary?: boolean; integrationBranch?: string | null }>
  anchor: { repositoryId: string | null; intentBaseSha: string | null; worktreePath: string }
  companions: readonly StepCompanion[]
}): RunExecutionManifest | null {
  const mounted = input.companions.filter((companion) => companion.worktreePath)
  const primaryId = input.members.find((member) => member.isPrimary)?.id ?? null
  const anchorId = input.anchor.repositoryId ?? primaryId
  if (!mounted.length || !anchorId || !primaryId) return null
  const snapshot = (repositoryId: string, base: string | null, worktreePath: string): RunExecutionManifest['repositories'][number] => {
    const member = input.members.find((candidate) => candidate.id === repositoryId)
    const sourcePath = member?.path ?? input.projectPath
    return { repositoryId, name: member?.name ?? path.basename(sourcePath), sourcePath, gitCommonDir: repositoryLockKey(sourcePath), baseBranch: member?.integrationBranch ?? '', baseSha: base ?? '', worktreePath, branch: input.branch, worktreeId: `step-${input.stepId}-${repositoryId}` }
  }
  const selected = [anchorId, ...mounted.map((companion) => companion.repositoryId)]
  return {
    version: 1, groupId: input.runId, projectId: input.projectId, primaryRepositoryId: primaryId,
    // The artifacts live where the hand-off keeps them: the primary repository when the Intent works in it.
    artifactRepositoryId: selected.includes(primaryId) ? primaryId : anchorId,
    selectedRepositoryIds: selected,
    repositories: [snapshot(anchorId, input.anchor.intentBaseSha, input.anchor.worktreePath), ...mounted.map((companion) => snapshot(companion.repositoryId, companion.intentBaseSha, companion.worktreePath!))],
    openSpecPerRepository: true,
  }
}

type StepIntegration = Awaited<ReturnType<StepGit['integrate']>>
/**
 * Integrates a step's result into the parent's working tree and then each other repository's result into
 * its own. A conflict in the step's own repository stops there (nothing else is applied); one in another
 * repository is reported with its repository, so the whole step shows as conflicting.
 */
export async function integrateAcrossRepositories(git: Pick<StepGit, 'integrate'>, companions: readonly StepCompanion[], input: Parameters<StepGit['integrate']>[0]): Promise<StepIntegration> {
  const own = await git.integrate(input)
  if (own.outcome === 'conflicts') return own
  const files = [...(own.files ?? [])], conflicts: string[] = []
  for (const companion of companions) {
    if (!companion.resultSha) continue
    const out = await git.integrate({ parentWorktree: companion.parentWorktree, provider: input.provider, repositoryId: companion.repositoryId, baseSha: companion.baseSha, resultSha: companion.resultSha, strategy: input.strategy })
    files.push(...(out.files ?? []).map((file) => `${companion.repositoryId}:${file}`))
    if (out.outcome === 'conflicts') conflicts.push(...(out.conflicts ?? []).map((file) => `${companion.repositoryId}:${file}`))
  }
  return conflicts.length ? { ...own, outcome: 'conflicts' as const, files, conflicts } : { ...own, files }
}

/** What the living spec needs from its composition (the delegation service, the Intent, Core): injected so its rules are tested alone. */
export interface SpecSyncDeps {
  /** The project's slug (step refs). */
  slug: string
  parent(flowId: string): Pick<ParentWorkspace, 'active' | 'derivation' | 'conversationId'> | null
  /** The scribe role is on for the Intent's mission. */
  scribeOn(flowId: string): boolean
  /** The Intent's spec syncs and pre-hand-offs, oldest first. */
  steps(flowId: string): DelegatedStep[]
  /** The selected Core can keep a spec in sync / run a pre-hand-off. */
  supported(kind: 'sync' | 'pre-hand-off'): Promise<boolean>
  delegate(flowId: string, role: typeof SPEC_SYNC_ROLE | typeof PRE_HAND_OFF_ROLE, step?: string): Promise<DelegatedStep>
  /** Stops an open step (a checkpoint a request supersedes). */
  stop?(stepId: string): Promise<void>
  /** What a finished run left (kept when the run settled: its own state goes with the step worktree). */
  health(runId: string): Promise<SpecHealth | null>
  checks(runId: string): Promise<PreHandOffChecks | null>
  review?(runId: string): Promise<PreHandOffReview | null>
  /** The content identity of the Intent's working tree now (null: unknown). */
  fingerprint?(flowId: string): Promise<string | null>
  /** The Intent's repositories, its own first. */
  repositories?(flowId: string): Array<{ id: string; name: string }>
  /** Checkpoints are on (the app setting). */
  checkpointsOn?(): boolean
  /** How much the Intent changed against its base so far (null: unknown). */
  changed?(flowId: string): Promise<{ files: number; lines: number } | null>
  now?(): number
  /** Posts a message to the Intent's agent. */
  send?(conversationId: string, text: string): Promise<void>
  announce?(flowId: string, conversationId: string | null, status: SpecSyncStatus): void
}

const HISTORY_LIMIT = 12

export function createSpecSync(deps: SpecSyncDeps): ProjectSpecSync {
  const stepRef = (id: string) => `step:${deps.slug}/${id}`
  /** What each finished step left (a settled run does not change), and how often an unreadable one was asked. */
  const healthByStep = new Map<string, SpecHealth>()
  const checksByStep = new Map<string, PreHandOffChecks>()
  const reviewByStep = new Map<string, PreHandOffReview>()
  const tries = new Map<string, number>()
  /** The working tree each Intent had right after a step of it was integrated (this process only). */
  const treeAfter = new Map<string, string>()
  /** How much each Intent had changed when its last step started (this process only): what a checkpoint measures from. */
  const sizeAt = new Map<string, { files: number; lines: number }>()
  const now = deps.now ?? Date.now
  const once = async <T>(cache: Map<string, T>, step: DelegatedStep, kind: string, read: (runId: string) => Promise<T | null>): Promise<T | null> => {
    const known = cache.get(step.id)
    if (known || !step.runId) return known ?? null
    // A run that cannot be read is tried again a few times (the server just started), not on every read.
    const key = `${kind}:${step.id}`
    if ((tries.get(key) ?? 0) >= 3) return null
    tries.set(key, (tries.get(key) ?? 0) + 1)
    let value: T | null = null
    try { value = await read(step.runId) } catch { value = null }
    if (value) cache.set(step.id, value)
    return value
  }
  const start = async (flowId: string, role: typeof SPEC_SYNC_ROLE | typeof PRE_HAND_OFF_ROLE, automatic = false): Promise<SpecSyncStart> => {
    const parent = deps.parent(flowId)
    if (!parent || !parent.active) return { started: false, reason: 'intent_not_active' }
    // Only an Intent session has work to check against a base and a change to keep.
    if (!parent.derivation) return { started: false, reason: 'not_an_intent' }
    const open = deps.steps(flowId).find((step) => OPEN_STEP_STATES.has(step.state))
    // A request supersedes a checkpoint still running: that one checks an older state of the work, and whoever
    // asks (the agent calling its work finished, the person) must get the answer for the work as it is now.
    if (open && !automatic && open.planStep === CHECKPOINT_STEP && deps.stop) await deps.stop(open.id).catch(() => undefined)
    else if (open) return { started: false, reason: 'already_running', step: stepRef(open.id) }
    if (!await deps.supported(role === SPEC_SYNC_ROLE ? 'sync' : 'pre-hand-off')) return { started: false, reason: 'core_unsupported' }
    const step = await deps.delegate(flowId, role, automatic ? CHECKPOINT_STEP : undefined)
    const size = await deps.changed?.(flowId).catch(() => null)
    if (size) sizeAt.set(flowId, size)
    void specSync.status(flowId, { announce: true }).catch(() => undefined)
    return { started: true, step: stepRef(step.id) }
  }
  const specSync: ProjectSpecSync = {
    enabled: (flowId) => deps.scribeOn(flowId),
    sync: (flowId) => start(flowId, SPEC_SYNC_ROLE),
    check: (flowId) => start(flowId, PRE_HAND_OFF_ROLE),
    async checkpoint(flowId) {
      if (deps.checkpointsOn?.() !== true) return { started: false, reason: 'checkpoints_off' }
      const parent = deps.parent(flowId)
      if (!parent || !parent.active) return { started: false, reason: 'intent_not_active' }
      if (!parent.derivation) return { started: false, reason: 'not_an_intent' }
      const steps = deps.steps(flowId)
      const open = steps.find((step) => OPEN_STEP_STATES.has(step.state))
      if (open) return { started: false, reason: 'already_running', step: stepRef(open.id) }
      const latest = steps.at(-1)
      if (latest && now() - Date.parse(latest.createdAt) < CHECKPOINT_MIN_INTERVAL_MS) return { started: false, reason: 'too_soon', step: stepRef(latest.id) }
      // Unknown size (no diff yet, or it cannot be read): nothing is started on a guess.
      const size = await deps.changed?.(flowId).catch(() => null)
      if (!size) return { started: false, reason: 'not_enough_change' }
      // Measured from the last step this process saw start; none (a fresh session, or the app restarted): from nothing.
      const before = sizeAt.get(flowId) ?? { files: 0, lines: 0 }
      if (Math.abs(size.lines - before.lines) < CHECKPOINT_MIN_LINES && Math.abs(size.files - before.files) < CHECKPOINT_MIN_FILES) return { started: false, reason: 'not_enough_change' }
      return start(flowId, PRE_HAND_OFF_ROLE, true)
    },
    async status(flowId, options = {}) {
      const steps = deps.steps(flowId)
      const newest = [...steps].reverse()
      const latest = newest[0] ?? null
      const finished = newest.filter((step) => step.state === 'integrated')
      // Integrated at a safe point (the agent is not writing): the tree now is the one that step saw, plus what it wrote.
      if (options.settled && latest?.state === 'integrated' && !treeAfter.has(latest.id)) {
        const tree = await deps.fingerprint?.(flowId).catch(() => null)
        if (tree) treeAfter.set(latest.id, tree)
      }
      // The spec: what the newest finished step that derived the change left (a pre-hand-off derives only with the scribe on).
      let health: SpecHealth | null = null
      let derived: DelegatedStep | null = null
      for (const step of finished.slice(0, 4)) {
        health = await once(healthByStep, step, 'health', deps.health)
        if (health) { derived = step; break }
      }
      // The checks: the newest finished pre-hand-off.
      const checked = finished.find((step) => step.role === PRE_HAND_OFF_ROLE) ?? null
      const verdict = checked ? await once(checksByStep, checked, 'checks', deps.checks) : null
      // Its review, when that pre-hand-off had one (the same run: never an older one's, which judged other code).
      const reviewed = checked && deps.review ? await once(reviewByStep, checked, 'review', deps.review) : null
      let current: boolean | null = null
      if (verdict && checked && options.fresh) {
        const then = treeAfter.get(checked.id)
        const now = then ? await deps.fingerprint?.(flowId).catch(() => null) : null
        current = then && now ? then === now : null
      }
      const openStep = steps.find((step) => OPEN_STEP_STATES.has(step.state)) ?? null
      const scribeOn = deps.scribeOn(flowId)
      const syncing = !!openStep && (openStep.role === SPEC_SYNC_ROLE || scribeOn)
      const lastSync = newest.find((step) => step.role === SPEC_SYNC_ROLE) ?? null
      const status: SpecSyncStatus = {
        enabled: scribeOn,
        // A step given up for a hand-off (cancelled) leaves the spec as the last finished one left it.
        state: syncing ? 'syncing' : derived ? 'current' : lastSync && !OPEN_STEP_STATES.has(lastSync.state) && lastSync.state !== 'integrated' ? 'failed' : 'never',
        step: latest ? { ref: stepRef(latest.id), state: latest.state, at: latest.createdAt } : null,
        syncedAt: derived ? derived.finishedAt ?? derived.updatedAt : null,
        health,
        checking: openStep?.role === PRE_HAND_OFF_ROLE,
        checks: verdict && checked ? { ...verdict, step: stepRef(checked.id), at: checked.finishedAt ?? checked.updatedAt, current } : null,
        review: reviewed && checked ? { ...reviewed, step: stepRef(checked.id), at: checked.finishedAt ?? checked.updatedAt } : null,
        history: newest.slice(0, HISTORY_LIMIT).map((step) => ({
          ref: stepRef(step.id), kind: step.role === PRE_HAND_OFF_ROLE ? 'pre-hand-off' as const : 'sync' as const, state: step.state, at: step.createdAt,
          seconds: step.finishedAt ? Math.max(0, Math.round((Date.parse(step.finishedAt) - Date.parse(step.createdAt)) / 1000)) : null,
          costUsd: step.costUsd,
          automatic: step.planStep === CHECKPOINT_STEP,
          checks: step.role === PRE_HAND_OFF_ROLE ? checksByStep.get(step.id)?.verdict ?? (step.result?.verification === 'passed' ? 'passed' : step.result?.verification === 'failed' ? 'failed' : step.result?.verification === 'blocked' ? 'blocked' : null) : null,
        })),
        repositories: (() => { try { return deps.repositories?.(flowId) ?? [] } catch { return [] } })(),
      }
      if (options.announce) deps.announce?.(flowId, deps.parent(flowId)?.conversationId ?? null, status)
      return status
    },
    async notes(flowId) {
      const status = await specSync.status(flowId, { fresh: true })
      const parts: string[] = []
      if (status.checks) parts.push(`${preHandOffNote(status.checks)}${status.checks.current === false ? ' (The files changed since those checks ran.)' : ''}`)
      const misses = status.health ? specHealthNote(status.health) : null
      if (misses) parts.push(`The spec still misses: ${misses}.`)
      const reviewed = status.review ? preHandOffReviewNote(status.review) : null
      if (reviewed) parts.push(reviewed)
      return parts.length ? parts.join(' ') : null
    },
    async tellAgent(flowId) {
      const parent = deps.parent(flowId)
      if (!parent?.active || !parent.conversationId || !deps.send) return { sent: false, reason: 'intent_not_active' }
      const notes = await specSync.notes(flowId)
      if (!notes) return { sent: false, reason: 'nothing_to_tell' }
      await deps.send(parent.conversationId, `Notes from Specrails on this Intent before the hand-off. ${notes} Fix what fails and close what is missing, then say when it is ready.`)
      return { sent: true }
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
        derivation: { baseSha: session.baseSha, changeId: session.derivedChanges?.at(-1) ?? null, since: session.createdAt },
        // A multi-repository Intent: its other working trees, which a pre-hand-off and a spec sync cover too.
        ...(session.companions?.length ? { companions: session.companions.map((companion) => ({ repositoryId: companion.repositoryId, worktreePath: companion.worktreePath, baseSha: companion.baseSha })) } : {}),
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
  // What each spec sync or pre-hand-off left, by run: read from the run while its worktree exists, kept in the project database.
  const kept = <T>(prefix: string) => ({
    read(runId: string): T | null {
      try {
        const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(`${prefix}:${runId}`) as { value?: string } | undefined
        return row?.value ? JSON.parse(row.value) as T : null
      } catch { return null }
    },
    write(runId: string, value: T): void { db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(`${prefix}:${runId}`, JSON.stringify(value)) },
  })
  const keptHealth = kept<SpecHealth>('spec_sync_health'), keptChecks = kept<PreHandOffChecks>('pre_hand_off_checks'), keptReview = kept<PreHandOffReview>('pre_hand_off_review')
  /** Removes one step-owned worktree mount of a repository (never anything outside its mount root) and, when asked, its branch. */
  const removeMount = async (repositoryId: string | null, root: string, target: string | null, branch: string | null, deleteBranch: boolean): Promise<void> => {
    const repo = repository(repositoryId).path
    if (target && !isInside(target, root)) throw new Error(`Refusing to remove ${target}: it is not a step-owned worktree`)
    await withRepoLock(repo, async () => {
      const mounted = target ? (await listWorktrees(defaultGitRunner, repo)).some((entry) => canonical(entry) === canonical(target)) : false
      if (mounted && target) {
        await reapWorktreeLeftovers({ worktreePaths: [target], reason: 'delegated-step-worktree-removed' })
        await removeWorktree(defaultGitRunner, { repoDir: repo, worktreePath: target, branch: branch ?? '', deleteBranch: deleteBranch && !!branch, force: true })
      } else if (deleteBranch && branch) {
        await defaultGitRunner.run(['branch', '-D', branch], repo)
      }
      try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* an empty mount root */ }
    })
  }
  /**
   * The other repositories of a host-run step of a multi-repository Intent: the snapshot each started
   * from, its step worktree and branch, and its committed result. Kept in the project database, by step.
   */
  const companionsOf = {
    read(stepId: string): StepCompanion[] | null {
      try {
        const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(`step_companions:${stepId}`) as { value?: string } | undefined
        return row?.value ? JSON.parse(row.value) as StepCompanion[] : null
      } catch { return null }
    },
    write(stepId: string, companions: StepCompanion[]): void {
      if (companions.length) db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(`step_companions:${stepId}`, JSON.stringify(companions))
      else db.prepare('DELETE FROM queue_state WHERE key = ?').run(`step_companions:${stepId}`)
    },
    /** The companions of the step whose own snapshot is `anchorBaseSha` (the integration is told only that). */
    ofSnapshot(anchorBaseSha: string): { stepId: string; companions: StepCompanion[] } | null {
      try {
        for (const row of db.prepare("SELECT key, value FROM queue_state WHERE key LIKE 'step_companions:%'").all() as Array<{ key: string; value: string }>) {
          const companions = JSON.parse(row.value) as StepCompanion[]
          if (companions.some((companion) => companion.anchorBaseSha === anchorBaseSha)) return { stepId: row.key.slice('step_companions:'.length), companions }
        }
      } catch { /* unreadable: no companions */ }
      return null
    },
  }
  /** A probe row carries the piece result (`outcome`, `output`); older Cores give the output bare. */
  const piece = (value: unknown): { outcome: string | null; output: unknown } => {
    const wrapper = value && typeof value === 'object' && !Array.isArray(value) && 'output' in (value as object) ? value as { outcome?: unknown; output: unknown } : null
    return wrapper ? { outcome: typeof wrapper.outcome === 'string' ? wrapper.outcome : null, output: wrapper.output } : { outcome: null, output: value }
  }
  /** The repositories an Intent works in, its own first, with the names the project gives them. */
  const repositoriesOfIntent = (flowId: string): Array<{ id: string; name: string }> => {
    const parent = resolveParent({ kind: 'intent', flowId })
    if (!parent) return []
    const members = getProjectRepositories(project)
    const anchorId = parent.repositoryId ?? members.find((member) => member.isPrimary)?.id ?? null
    return [anchorId, ...(parent.companions ?? []).map((companion) => companion.repositoryId)].flatMap((id) => {
      const member = id ? members.find((candidate) => candidate.id === id) : undefined
      return id ? [{ id, name: member?.name ?? id }] : []
    })
  }
  const keepRunResults = async (runId: string): Promise<{ health: SpecHealth | null; checks: PreHandOffChecks | null; review: PreHandOffReview | null }> => {
    const probe = await probeDefinitionRun({ db, cwd: project.path, env: process.env }, runId, true)
    const output = (nodePath: string) => piece([...(probe.scopes ?? [])].reverse().find((scope) => scope.nodePath === nodePath && scope.output !== undefined)?.output)
    // A run that did not finish left a change nobody integrated: it says nothing.
    if (probe.status !== 'succeeded') {
      if (probe.status !== 'failed' && probe.status !== 'cancelled') console.warn(`[delegation] run ${runId}: results not read (run ${probe.status}${probe.error ? `, ${probe.error.code}: ${probe.error.message}` : ''})`)
      return { health: null, checks: null, review: null }
    }
    const health = specHealthOf({ derive: output('derive').output, trace: output('trace').output })
    const check = output('check')
    const valid = (check.output as { valid?: unknown } | null | undefined)?.valid
    // A command names the worktree it ran in: which repository that was, while the step's mounts are still known.
    const owner = store.findByRun(runId)
    const mounts = owner ? [{ repositoryId: owner.parent.kind === 'intent' ? repositoriesOfIntent(owner.parent.flowId)[0]?.id ?? null : null, worktreePath: owner.worktreePath }, ...(companionsOf.read(owner.id) ?? [])] : []
    const repositoryOf = (cwd: string): string | null => mounts.find((mount) => mount.worktreePath && (canonical(cwd) === canonical(mount.worktreePath) || isInside(cwd, mount.worktreePath)))?.repositoryId ?? null
    const checks = check.output === undefined ? null : preHandOffChecksOf(check.outcome ?? (valid === true ? 'pass' : 'fail'), check.output, repositoryOf, output('environment-repair').output)
    if (health) keptHealth.write(runId, health)
    if (checks) keptChecks.write(runId, checks)
    const review = preHandOffReviewOf(output('review').output)
    if (review) keptReview.write(runId, review)
    return { health, checks, review }
  }
  service = createDelegationService({
    store,
    parents: { resolve: resolveParent },
    git: {
      snapshot: (input) => stepGit.snapshot(input),
      commitResult: (input) => stepGit.commitResult(input),
      // The other repositories of a multi-repository Intent are integrated with the step's own, each into its own working tree.
      integrate: (input) => integrateAcrossRepositories(stepGit, companionsOf.ofSnapshot(input.baseSha)?.companions ?? [], input),
    },
    worktrees: {
      async create({ step, parent, baseSha }) {
        const prepared = await prepareIsolatedWorktree({
          ctx, ticketId: parent.ticketId, repositoryId: parent.repositoryId, provider: parent.provider,
          runId: `step-${step.id}-${step.attempt}`, baseCommit: baseSha, branch: `sr/${project.slug}/step-${step.id}${step.attempt > 1 ? `-${step.attempt}` : ''}`,
          onDegraded: (warnings) => console.warn(`[delegation] step ${step.id} worktree degraded: ${warnings.join('; ')}`),
        })
        // A step Specrails runs itself covers every repository of a multi-repository Intent: each of the
        // others is snapshotted now and gets its own step worktree on the same branch name.
        if (HOST_STEP_ROLES.has(step.role) && parent.companions?.length) {
          const companions: StepCompanion[] = []
          try {
            for (const companion of parent.companions) {
              const snapshot = await stepGit.snapshot({ worktreePath: companion.worktreePath, provider: parent.provider, repositoryId: companion.repositoryId })
              const mounted = await prepareIsolatedWorktree({
                ctx, ticketId: parent.ticketId, repositoryId: companion.repositoryId, provider: parent.provider,
                runId: `step-${step.id}-${step.attempt}`, baseCommit: snapshot.sha, branch: prepared.branch,
                onDegraded: (warnings) => console.warn(`[delegation] step ${step.id} worktree degraded (${companion.repositoryId}): ${warnings.join('; ')}`),
              })
              companions.push({ repositoryId: companion.repositoryId, parentWorktree: companion.worktreePath, intentBaseSha: companion.baseSha, baseSha: snapshot.sha, anchorBaseSha: baseSha, branch: mounted.branch, worktreePath: mounted.worktreePath })
              companionsOf.write(step.id, companions)
            }
          } catch (error) {
            // A repository that cannot be mounted: nothing half-covered runs. What was mounted goes with the step.
            for (const companion of companions) await removeMount(companion.repositoryId, path.join(repository(companion.repositoryId).worktreesRoot, `step-${step.id}-${step.attempt}`), companion.worktreePath, companion.branch, true).catch(() => undefined)
            companionsOf.write(step.id, [])
            await removeMount(parent.repositoryId, stepRoot(step, parent.repositoryId), prepared.worktreePath, prepared.branch, true).catch(() => undefined)
            throw error
          }
        }
        return { worktreePath: prepared.worktreePath, branch: prepared.branch }
      },
      async release({ step, parent, deleteBranch }) {
        const repositoryId = parent?.repositoryId ?? null
        const root = stepRoot(step, repositoryId)
        const target = step.worktreePath
        // A spec sync's run keeps its state in this worktree: what it left (Core's record of the change, the
        // health it reported) is taken out before the worktree goes. Releasing it ends every process in it.
        if (HOST_STEP_ROLES.has(step.role) && target && fs.existsSync(target)) {
          if (parent) carryDerivationRecords(target, parent.worktreePath)
          if (step.runId && !keptHealth.read(step.runId) && !keptChecks.read(step.runId)) await keepRunResults(step.runId).catch((error) => console.warn(`[delegation] run ${step.runId} results: ${message(error)}`))
        }
        // The other repositories of a multi-repository Intent: each keeps its result on its own branch before its
        // worktree goes (a run that finished), and loses the branch with the step's own.
        const others = companionsOf.read(step.id)
        if (others?.length) {
          const kept: StepCompanion[] = []
          for (const companion of others) {
            let next = companion
            try {
              if (!deleteBranch && step.resultSha && companion.worktreePath && !companion.resultSha && fs.existsSync(companion.worktreePath)) {
                const committed = await stepGit.commitResult({ worktreePath: companion.worktreePath, branch: companion.branch, baseSha: companion.baseSha, provider: parent?.provider ?? 'claude', repositoryId: companion.repositoryId, message: `Specrails ${step.planStep}` })
                next = { ...companion, resultSha: committed.sha }
              }
              await removeMount(companion.repositoryId, path.join(repository(companion.repositoryId).worktreesRoot, `step-${step.id}-${step.attempt}`), companion.worktreePath, companion.branch, deleteBranch)
              next = { ...next, worktreePath: null }
            } catch (error) { console.warn(`[delegation] step ${step.id} repository ${companion.repositoryId}: ${message(error)}`) }
            if (!deleteBranch) kept.push(next)
          }
          companionsOf.write(step.id, kept)
        }
        await removeMount(repositoryId, root, target, step.branch, deleteBranch)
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
        if (step.role === SPEC_SYNC_ROLE || step.role === PRE_HAND_OFF_ROLE) {
          const preflight = step.role === PRE_HAND_OFF_ROLE
          if (!parent.derivation || parent.parent.kind !== 'intent') throw new Error('A spec sync or a pre-hand-off needs an Intent session in one repository.')
          const scribe = role(SPEC_SYNC_ROLE)
          // A pre-hand-off also brings the spec up to date when Specrails keeps it (the scribe is on) and Core can.
          const derive = preflight ? scribe?.enabled === true && supportsSpecSync(probe.capabilities) : true
          if (!preflight && !supportsSpecSync(probe.capabilities)) throw new Error('This Specrails Core cannot keep a spec in sync (it needs deriveAdopt); update Core.')
          if (preflight && !supportsPreHandOff(probe.capabilities)) throw new Error('This Specrails Core cannot run a pre-hand-off (workflow definitions); update Core.')
          // What the last sync described comes along (a snapshot never carries Specrails' own state), so only what moved since is read.
          if (derive) carryDerivationRecords(parent.worktreePath, worktreePath)
          let session: IntentSession | null = null
          try { session = ctx.flow?.getFlow(parent.parent.flowId) ?? null } catch { session = null }
          const input = session && ctx.flowDerivationInput ? ctx.flowDerivationInput(session) : { summary: '', acceptedScope: '' }
          const ticket = parent.ticketId ? ctx.getTicketSpec(parent.ticketId) : undefined
          const engine = engineOf(scribe, parent.provider)
          // The reviews earlier pre-hand-offs of this Intent already ran, oldest first.
          const earlierReviews = service.list({ parent: parent.parent }).filter((earlier) => earlier.id !== step.id && earlier.role === PRE_HAND_OFF_ROLE && earlier.runId)
            .sort((left, right) => left.createdAt.localeCompare(right.createdAt)).flatMap((earlier) => { const kept = keptReview.read(earlier.runId!); return kept ? [kept] : [] })
          // A multi-repository Intent: the run covers every repository, each in its own step worktree, and
          // keeps one OpenSpec change per repository, exactly as its hand-off will.
          const others = companionsOf.read(step.id) ?? []
          const executionManifest = stepExecutionManifest({
            runId, projectId: project.id, projectPath: project.path, stepId: step.id, branch, members: getProjectRepositories(project),
            anchor: { repositoryId: parent.repositoryId, intentBaseSha: parent.derivation.baseSha, worktreePath }, companions: others,
          })
          if (others.length && !executionManifest) throw new Error('The repositories of this Intent could not be resolved in the project.')
          settled(ctx.loopRunManager.run({
            runId, loopId: preflight ? PRE_HAND_OFF_LOOP_ID : SPEC_SYNC_LOOP_ID, loopName: preflight ? 'Pre-hand-off check' : 'Spec sync', projectId: project.id,
            // With the scribe's review turned on (off by default), a pre-hand-off somebody asked for ends with one; a checkpoint never does.
            // One complete review and one re-review of what it found per Intent, then none: it must converge.
            graph: preflight ? preHandOffGraph({ engine, derive, review: scribe?.review === true && step.planStep !== CHECKPOINT_STEP && earlierReviews.length < PRE_REVIEW_LIMIT, ...(earlierReviews.length ? { previousIssues: earlierReviews.at(-1)!.issues } : {}), capabilities: probe.capabilities }) : specSyncGraph({ engine, capabilities: probe.capabilities }),
            ...(executionManifest ? { repositoryId: executionManifest.selectedRepositoryIds[0]!, executionManifest } : parent.repositoryId ? { repositoryId: parent.repositoryId } : {}),
            cwd: worktreePath, repoDir: worktreePath, railIndex: null, ticketId: null,
            // The title names the change exactly as the hand-off will; no ticket id travels: neither settles a spec.
            spec: ticket ? { title: ticket.title, description: ticket.description } : undefined,
            constants: loadConstantMap(desktopDb), provider: parent.provider, model, ...(effort ? { effort } : {}),
            ...(step.budgetUsd !== null ? { runCapUsd: step.budgetUsd } : {}),
            isolation: { branch, worktreePath },
            ...(derive ? { flowDerivation: { baseSha: parent.derivation.baseSha, summary: input.summary, ...(input.acceptedScope ? { acceptedScope: input.acceptedScope } : {}), ...(parent.derivation.changeId ? { changeId: parent.derivation.changeId } : {}) } } : {}),
          }))
          return
        }
        const workRole = step.role as Exclude<typeof step.role, typeof SPEC_SYNC_ROLE | typeof PRE_HAND_OFF_ROLE>
        const graph = delegatedStepGraph({
          step: step.planStep, brief: step.brief, role: workRole, files: step.files, verify: step.verify,
          repositoryId: parent.repositoryId ?? null,
          instructions: { work: AGENT_ROLES.find((spec) => spec.id === workRole)!.instructions, check: AGENT_ROLES.find((spec) => spec.id === 'verifier')!.instructions },
          engines: { work: engineOf(role(workRole), parent.provider), check: engineOf(role('verifier'), parent.provider) },
          capabilities: probe.capabilities,
        })
        const request = {
          runId, loopId: DELEGATED_STEP_LOOP_ID, loopName: delegatedStepRunName(step.planStep), graph, projectId: project.id,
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
        // The mission's plan follows the step (a separate, best-effort call). A spec sync or a pre-hand-off is no step of the plan.
        if (!HOST_STEP_ROLES.has(step.role)) notifyPlanOfStep(step, project.slug)
      },
      // Live work of the session settled from the renewal's point of view: re-check a pending renewal.
      settled: (step) => {
        recheckRenewalOnSettled(step, getAgentChatManager()?.sessionRenewal())
        // A sync or a pre-hand-off settled: read what it left, so the Intent's surfaces have it.
        if (HOST_STEP_ROLES.has(step.role) && step.parent.kind === 'intent') void specSync.status(step.parent.flowId, { announce: true, settled: true }).catch(() => undefined)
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
    steps: (flowId) => service.list({ parent: { kind: 'intent', flowId } }).filter((step) => HOST_STEP_ROLES.has(step.role)).sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    async supported(kind) {
      const probe = await probeCoreCapabilities()
      return probe.known && (kind === 'sync' ? supportsSpecSync(probe.capabilities) : supportsPreHandOff(probe.capabilities))
    },
    delegate: (flowId, role, step) => service.delegate({ kind: 'intent', flowId }, { step, brief: undefined, role, integrate: 'auto' }),
    stop: async (stepId) => { await service.stop(stepId) },
    health: async (runId) => keptHealth.read(runId) ?? (await keepRunResults(runId)).health,
    checks: async (runId) => keptChecks.read(runId) ?? (await keepRunResults(runId)).checks,
    // A run with no review has none to read: only what was kept when it settled.
    review: async (runId) => keptReview.read(runId),
    async send(conversationId, text) {
      const manager = getAgentChatManager()
      if (!manager) throw new Error('The mission manager is not available')
      await manager.sendMessage(conversationId, text, {} as never)
    },
    repositories: (flowId) => repositoriesOfIntent(flowId),
    checkpointsOn: () => readDelegationSettings(desktopDb).preHandOffCheck,
    async changed(flowId) {
      const built = await ctx.flow?.diffSummary?.(flowId).catch(() => null)
      return built ? { files: built.totals.files, lines: built.totals.additions + built.totals.deletions } : null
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
      // A long session is checked along the way: when the Intent's work moved enough since the last
      // pre-hand-off, Specrails runs one by itself. The agent is not told; the notes go to the Scribe pill.
      let session: IntentSession | null = null
      try { session = ctx.flow?.getByConversation(record.conversationId) ?? null } catch { session = null }
      if (session?.state === 'active') void specSync.checkpoint(session.id).catch(() => undefined)
    }
  })
  const offWaits = onOrchestratorWait((conversationId) => { void service.onSafePoint(conversationId).catch(() => undefined) })
  ctx.delegation = service
  ctx.delegationWatch = { stop() { offBus(); offWaits() } }
  return service
}
