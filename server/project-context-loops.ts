/**
 * Loop engine wiring for one project (the Loops feature).
 *
 * Owns constructing the project's LoopRunManager with its executors (lazy
 * per-step env, profiles, plugin scope), the Core host-task dispatcher and the
 * architect-clarifications publisher. Terminal loop effects live in
 * `project-context-loop-outcome.ts`.
 */
import { createLoopProviderSwitch } from './modules/loops/runtime/loop-provider-switch'
import path from 'path'
import type { DbInstance } from './db'
import { getProjectSettings } from './db'
import type { ProjectRow } from './desktop-db'
import { getAutoContinueRuns, getResumeOnDailyReset } from './desktop-db'
import { isPrCiLoopEnabled } from './feature-flags'
import type { JiraSyncManager } from './jira/jira-sync-manager'
import { createLoopProfilePathResolver } from './modules/agents/runtime/agent-defaults'
import { createHostTaskDispatcher } from './modules/agent-runtime/runtime/host-task-dispatcher'
import { loadCoreAgentRuntime } from './modules/agent-runtime/runtime/agent-runtime-loader'
import type { ProjectAgentAudit } from './modules/audit/adapters/runtime'
import { createPrCiHandlers } from './modules/delivery/runtime/pr-ci/pr-ci-handlers'
import { createMobileTestHandlersFor, mobileOfferEnv } from './modules/tapflow'
import { refreshMissionRunCard, refreshMobileTestOffer } from './modules/tapflow/adapters/mobile-offer'
import { createMobileRunsStore } from './modules/tapflow/adapters/mobile-runs-store'
import { resolvePrCiTargets } from './modules/delivery/runtime/pr-ci/pr-ci-target'
import { defaultExec } from './modules/delivery/runtime/pr-publisher'
import { nodeRunRecordFs, readClarifications } from './modules/delivery/runtime/run-records'
import type { DailyBudgetRejection } from './modules/execution'
import { createLoopExecutors } from './modules/loops/runtime/loop-executors'
import { LoopRunManager } from './modules/loops/runtime/loop-run-manager'
import { runAdmission } from './modules/capacity/runtime/composition'
import { createMachineInstalls } from './modules/machine-installs'
import { createProcessInstallRunner } from './modules/machine-installs/adapters/process'
import { createSqliteApprovalStore } from './modules/machine-installs/adapters/sqlite'
import { applyWorktreeEnvPassthrough, resolveProjectAgentEnv, worktreeEnvPassthroughWarning } from './project-env'
import { executionSlots } from './modules/execution-slots/runtime/binding'
import { projectSupportsProfiles } from './project-profile-support'
import { resolveProjectRepository } from './project-repositories'
import type { ProjectContext } from './project-registry'
import { cancelDefinitionRun } from './project-router-loop-runs'
import { withRepoLock } from './repo-lock'
import type { WsMessage } from './types'
import { resolveLoopBaseEnv, resolveProjectExecution } from './workspace-resolution'
import { defaultGitRunner } from './worktree-manager'

export type RunClarificationsPublisher = (runId: string, ticketIds: readonly number[]) => void

/**
 * Architect clarifications (feedback-2026-10 task 3.2): after a Core
 * invocation pauses or ends, post the run's clarifications record to the
 * linked Jira issues when the project opted in. Core writes no record
 * without `architectClarifications: 1`, so older Cores never post.
 */
export function createRunClarificationsPublisher(deps: {
  project: ProjectRow
  db: DbInstance
  jiraSyncManager: JiraSyncManager
}): RunClarificationsPublisher {
  const { project, db, jiraSyncManager } = deps
  return (runId: string, ticketIds: readonly number[]): void => {
    if (ticketIds.length === 0 || !getProjectSettings(db).jiraPostClarifications || !jiraSyncManager.isActive()) return
    try {
      const runtimeDir = path.join(resolveProjectExecution(project).specrailsDir, 'pipeline', runId)
      const record = readClarifications(runtimeDir, nodeRunRecordFs)
      if (record) jiraSyncManager.onRunClarifications(runId, ticketIds, record)
    } catch (err) {
      console.error(`[jira-sync] clarifications for ${runId} failed:`, err)
    }
  }
}

/**
 * Loop executors resolve their base env LAZILY per step: a RELOCATED project
 * injects core's env-first artifact indirection (tickets/backlog/profiles/
 * state → the workspace) so an ISOLATED worktree run — whose cwd-relative
 * `${ENV:-legacy}` defaults resolve inside the worktree, where only tracked
 * files exist — still reads the real project state. SPECRAILS_REPO_DIR stays
 * per-run (the worktree for isolated runs). Legacy projects keep process.env
 * byte-identical except for the explicit per-project passthrough overlay.
 * See resolveLoopBaseEnv.
 */
export function createProjectLoopRuntime(deps: {
  project: ProjectRow
  db: DbInstance
  broadcast: (msg: WsMessage) => void
  desktopDb: DbInstance
  agentAudit: ProjectAgentAudit
  dailyBudgetRejection: () => DailyBudgetRejection | null
  runCapDefault: () => number | null
  publishRunClarifications: RunClarificationsPublisher
  /** The project context exists only after its managers; late-bound for callbacks. */
  getProjectContext: () => ProjectContext | null
}): LoopRunManager {
  const { project, db, publishRunClarifications } = deps
  const machineInstalls = createMachineInstalls({ store: createSqliteApprovalStore(deps.desktopDb), runner: createProcessInstallRunner() })
  const providerSwitch = createLoopProviderSwitch(project)
  const loopRunManager = new LoopRunManager(db, deps.broadcast, createLoopExecutors({
    pluginScope: () => ({ stateRoot: resolveProjectExecution(project).cwd, legacyProviderId: project.provider }),
    // A project registered as a package of a larger checkout scopes Core to that package in isolated worktrees.
    sourcePath: () => resolveProjectRepository(project).path,
    workspacePaths: () => { const primary = resolveProjectRepository(project); return primary.workspacePaths ?? (primary.workspacePath ? [primary.workspacePath] : undefined) },
    // `minimal` agent environment: the step's provider names ride along.
    env: (providerAllowlist) => resolveLoopBaseEnv(
      { slug: project.slug, path: project.path },
      undefined,
      resolveProjectAgentEnv(db, { providerAllowlist }),
    ),
    // One value-free run-log line when configured names are unresolved.
    environmentNotice: () => worktreeEnvPassthroughWarning(db, applyWorktreeEnvPassthrough(db, process.env)),
    // Phase-3 project switches Core reads from its config (capability-gated in the bridge).
    // Execution slots: the line every role of a new run reads (null unless the Core advertises slots and the project declares classes).
    projectRuntime: () => ({ baselineOnTouch: getProjectSettings(db).baselineOnTouch, slotNote: executionSlots()?.roleNote(db) ?? null }),
    // Named rail profiles and global per-agent defaults ride the same
    // SPECRAILS_PROFILE_PATH snapshot in both AI transports. An explicit null
    // rail selection opts out; omitted selections keep Core's default rules.
    profilePathFor: createLoopProfilePathResolver({
      desktopDb: deps.desktopDb,
      profileRoot: () => resolveProjectExecution({ slug: project.slug, path: project.path }).cwd,
      supportsProfiles: projectSupportsProfiles,
    }),
  }), undefined, { dailyBudget: deps.dailyBudgetRejection, resumeOnDailyReset: () => getResumeOnDailyReset(deps.desktopDb), runCapDefault: deps.runCapDefault, agentAudit: deps.agentAudit.recorder, onDefinitionInvocationEnd: (runId, ticketIds) => publishRunClarifications(runId, ticketIds),
    // A step that was cut off or went silent runs once more in the same run, under the person's
    // "continue runs automatically" setting (the same switch the automatic continuation obeys).
    inPlaceContinuation: () => ({ enabled: () => getAutoContinueRuns(deps.desktopDb) }),
    // Runs are sent `resilience.structuredReemit` when the active Core announces it: their settlement
    // then reads the role outputs back, where a re-emitted reply is flagged.
    evidenceOutputs: async () => (await loadCoreAgentRuntime().catch(() => null))?.api?.capabilities?.structuredReemit === 1,
    // Core machine interrupts (pr-ci-loop): one dispatcher per project, with the PR handlers bound to this project's records.
    hostTasks: () => hostTaskDispatcher,
    // Machine-wide installs a run asks for: approvals live in the app database (machine-wide, like the tool).
    machineInstalls: () => machineInstalls,
    // Machine-wide run admission (capacity): runs over capacity start queued.
    admission: () => runAdmission(),
    // A run paused at a provider's usage limit may continue on another installed provider (Core routeOverrides).
    providerSwitch: () => providerSwitch,
    // Stop on a paused/recovered Core run: Core records it, Desktop settles it.
    cancelRetained: runId => {
      const projectContext = deps.getProjectContext()
      if (!projectContext) return
      void cancelDefinitionRun(projectContext, runId).catch(error => console.error(`[loop-run] cancellation of ${runId} was rejected:`, error instanceof Error ? error.message : String(error)))
    } })
  // Order: created after the manager; the `hostTasks` getter above reads it lazily.
  // Test in Mobile Device (tapflow): its card follows the run when a handler ends it.
  const mobileTestHandlers = createMobileTestHandlersFor(db, (runId) => {
    const deliveryId = createMobileRunsStore(db).get(runId)?.deliveryId
    const projectContext = deps.getProjectContext()
    if (deliveryId && projectContext) void refreshMobileTestOffer(projectContext, deliveryId, mobileOfferEnv)
    else if (projectContext) refreshMissionRunCard(projectContext, runId)
  }, { id: project.id, broadcast: deps.broadcast })
  const hostTaskDispatcher = createHostTaskDispatcher({ db, projectId: project.id, handlers: {
    ...(isPrCiLoopEnabled() ? createPrCiHandlers({
      exec: defaultExec, git: defaultGitRunner,
      resolveTargets: (runId) => resolvePrCiTargets(db, project.id, runId),
      withRepositoryLock: (repoDir, fn) => withRepoLock(repoDir, fn),
    }) : {}),
    ...mobileTestHandlers,
  }, inline: Object.keys(mobileTestHandlers) })
  return loopRunManager
}
