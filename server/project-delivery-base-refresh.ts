/**
 * Base refresh of a conflicted local delivery (see
 * modules/delivery/runtime/delivery-base-refresh.ts for the git contract).
 *
 * A milestone chain calls this, over loopback, when integrating a delivery
 * failed with a conflict: the base is merged into the delivery's own run
 * worktree (an agent step resolves real conflicts with the spec as context),
 * then the run forks from its final verification so the host verifies the
 * merged candidate and settles the same delivery again. A pass returns the
 * delivery to review with a commit that contains the base; the next
 * integration fast-forwards it. Anything this cannot do safely is refused with
 * a reason, and the chain pauses with its usual options.
 */
import { createHash, randomUUID } from 'node:crypto'
import { deliveryVerificationCut } from './modules/delivery/runtime/delivery-verification-cut'
import { listRepositoryDeliveries } from './modules/delivery/runtime/multi-repo-execution'
import { readExecutionManifest } from './modules/delivery/runtime/multi-repo-execution-store'
import { claimPrDeliveryOperation, getPrDelivery, releasePrDeliveryOperation, toPrDeliverySnapshot, toRailPrStateMessage, type RailPrDeliveryRow } from './modules/delivery/runtime/rail-pr-store'
import { readIsolatedSettlementRecords } from './modules/delivery/runtime/isolated-settlement-store'
import { forkDefinitionRun } from './modules/delivery/runtime/definition-fork'
import { deliveryIntegrationTarget } from './modules/delivery/adapters/decisions/metadata'
import {
  BASE_REFRESH_LIMIT, BASE_REFRESH_REQUEST_PREFIX, buildBaseRefreshResolverPrompt, mergeBaseIntoDelivery, rollbackBaseRefresh,
  type BaseRefreshSpec, type ResolverInput,
} from './modules/delivery/runtime/delivery-base-refresh'
import { recordMergeStep } from './modules/delivery/runtime/rail-merge-orchestrator'
import { getLoopRun, readDefinitionSuccessor } from './modules/loops/runtime/loop-runs-store'
import { probeDefinitionRun } from './modules/loops/runtime/loop-definition-recovery'
import { BUILTIN_CONSTANTS } from './modules/loops/runtime/loop-constants'
import { createLoopExecutors } from './modules/loops/runtime/loop-executors'
import { defaultMachineProvider } from './provider-selection'
import { getProviderDefault, isValidModelForProvider, type SpecProvider } from './modules/specs/runtime/spec-models'
import { hasAdapter } from './providers'
import { defaultGitRunner, type GitRunner } from './worktree-manager'
import { matchesOverlayCleanupEvidence, type OverlayCleanupEvidence } from './worktree-overlay'
import type { ProjectContext } from './project-registry'
import type { DeliveryBaseRefreshMessage } from './types'

export type DeliveryBaseRefreshOutcome =
  | { status: 202; body: { ok: true; deliveryId: string; loopRunId: string; mergeSha: string; conflicts: string[] } }
  | { status: 404 | 409 | 502; body: { ok: false; error: string; detail: string; conflicts?: string[] } }

export interface DeliveryBaseRefreshIo {
  git?: GitRunner
  resolve?: (input: ResolverInput) => Promise<void>
  fork?: typeof forkDefinitionRun
  probe?: typeof probeDefinitionRun
  resume?: (c: ProjectContext, runId: string) => Promise<{ ok: true } | { ok: false; error: string; detail?: string }>
}

/**
 * Base refreshes already started for this delivery lineage (fork requests by prefix). A refresh
 * replaces the delivery's run with its fork, so the runs it was forked from are counted too.
 */
export function baseRefreshCount(c: Pick<ProjectContext, 'db' | 'project'>, runIds: readonly string[]): number {
  if (!runIds.length) return 0
  const row = c.db.prepare(`WITH RECURSIVE lineage(id) AS (
      SELECT id FROM loop_runs WHERE id IN (${runIds.map(() => '?').join(',')})
      UNION SELECT run.fork_of FROM loop_runs AS run JOIN lineage ON run.id = lineage.id WHERE run.fork_of IS NOT NULL
    ) SELECT COUNT(*) AS n FROM definition_fork_operations WHERE project_id=? AND request_id LIKE ? AND source_run_id IN (SELECT id FROM lineage)`)
    .get(...runIds, c.project.id, `${BASE_REFRESH_REQUEST_PREFIX}%`) as { n: number }
  return row.n
}

const refused = (status: 404 | 409 | 502, error: string, detail: string, conflicts?: string[]): DeliveryBaseRefreshOutcome =>
  ({ status, body: { ok: false, error, detail, ...(conflicts?.length ? { conflicts } : {}) } })

/** The resolver's provider and model: the delivery run's own when it recorded concrete ones, else the machine default. */
export function resolverRoute(route: { provider: string | null; model: string | null }): { provider: string; model: string } {
  const provider = route.provider && hasAdapter(route.provider) ? route.provider : defaultMachineProvider()
  const model = route.provider === provider && isValidModelForProvider(route.model, provider as SpecProvider) ? route.model : getProviderDefault(provider as SpecProvider)
  return { provider, model }
}

/** The default resolver: the delivery run's route in the delivery worktree, with cost recorded. */
export function deliveryBaseResolver(c: ProjectContext, deliveryId: string, ticketId: number | null, route: { provider: string | null; model: string | null }): (input: ResolverInput) => Promise<void> {
  return async (input) => {
    // The delivery run's own provider and model when it recorded concrete ones, else the machine default.
    const { provider, model } = resolverRoute(route)
    const startedAt = new Date().toISOString()
    const result = await createLoopExecutors().runAiStep({ prompt: buildBaseRefreshResolverPrompt(input, BUILTIN_CONSTANTS.MERGE_SAFE), provider, model, cwd: input.worktreePath, repoDir: input.worktreePath })
    recordMergeStep({ db: c.db, projectId: c.project.id, jobId: deliveryId, ticketId, broadcast: c.broadcast as never }, 'resolve-base', result, startedAt, provider, model)
    if (result.failed) throw new Error(`the conflict resolver did not finish (${provider})`)
  }
}

/** The delivery's current snapshot to every surface (its operation lease changed). */
function publishDelivery(c: ProjectContext, deliveryId: string): void {
  try {
    const row = getPrDelivery(c.db, deliveryId)
    if (row) c.broadcast(toRailPrStateMessage(c.project.id, toPrDeliverySnapshot(row)))
  } catch { /* WS delivery is advisory */ }
}

/** Tell every surface (and the milestone chain) where the refresh stands; advisory, never fails the refresh. */
function announce(c: ProjectContext, deliveryId: string, phase: DeliveryBaseRefreshMessage['phase'], extra: Pick<DeliveryBaseRefreshMessage, 'conflicts' | 'loopRunId' | 'reason'> = {}): void {
  try { c.broadcast({ type: 'delivery.base_refresh', projectId: c.project.id, deliveryId, phase, ...extra }) } catch { /* WS delivery is advisory */ }
}

export async function refreshDeliveryOnBase(c: ProjectContext, deliveryId: string, io: DeliveryBaseRefreshIo = {}): Promise<DeliveryBaseRefreshOutcome> {
  const outcome = await refreshDeliveryOnBaseSteps(c, deliveryId, io)
  if (!outcome.body.ok && outcome.status !== 404) announce(c, deliveryId, 'refused', { reason: outcome.body.error, ...(outcome.body.conflicts?.length ? { conflicts: outcome.body.conflicts } : {}) })
  return outcome
}

interface RefreshMember { row: RailPrDeliveryRow; path: string; baseBranch: string }

/**
 * What the app itself placed in the delivery worktree and never commits (the person's skills and
 * commands, helper agents, the Intent hand-off note): untracked there by design, so they are not
 * "uncommitted changes" of the delivery. Only an entry that still is exactly what the settlement
 * recorded is left out of the clean check; one that changed since counts like any other file.
 */
function overlayExclusions(worktreePath: string, evidence: readonly OverlayCleanupEvidence[]): string[] {
  const unchanged = evidence.filter((entry) => matchesOverlayCleanupEvidence(worktreePath, entry))
  return unchanged.length ? ['--', '.', ...unchanged.map((entry) => `:(top,exclude,literal)${entry.path}`)] : []
}

/** The repositories a refresh updates: the delivery's own, or every repository of a group that is still on review. */
function refreshMembers(c: ProjectContext, root: RailPrDeliveryRow): RefreshMember[] | string {
  const manifest = readExecutionManifest(root.execution_manifest)
  if (!manifest) return [{ row: root, path: c.project.path, baseBranch: deliveryIntegrationTarget(c.db, root) }]
  const children = listRepositoryDeliveries(c.db, root.id)
  // The run verifies every repository at once: one that was already accepted, or has a pull request, cannot be part of it.
  const settled = children.find((child) => !['on_review', 'no_changes'].includes(child.decision) || child.pr_url)
  if (settled) return `a ${settled.decision} repository of this delivery is not refreshed on its base`
  return children.flatMap((child) => child.decision === 'on_review' && child.repository_path ? [{ row: child, path: child.repository_path,
    baseBranch: manifest.repositories.find((repo) => repo.repositoryId === child.repository_id)?.integrationBranch ?? child.base_branch }] : [])
}

async function refreshDeliveryOnBaseSteps(c: ProjectContext, deliveryId: string, io: DeliveryBaseRefreshIo): Promise<DeliveryBaseRefreshOutcome> {
  const git = io.git ?? defaultGitRunner
  const row = getPrDelivery(c.db, deliveryId)
  if (!row) return refused(404, 'delivery_not_found', 'No such delivery in this project')
  const snap = toPrDeliverySnapshot(row)
  // Only a delivery awaiting local review: a pull request keeps its own CI and merge flow.
  if (snap.decision !== 'on_review') return refused(409, 'refresh_not_applicable', `a ${snap.decision} delivery is not refreshed on its base`)
  if (baseRefreshCount(c, snap.runIds) >= BASE_REFRESH_LIMIT) return refused(409, 'refresh_limit_reached', `this delivery was already updated on its base ${BASE_REFRESH_LIMIT} times`)
  const members = refreshMembers(c, row)
  if (typeof members === 'string') return refused(409, 'refresh_not_applicable', members)
  const targets: Array<RefreshMember & { worktreePath: string; branch: string; deliverySha: string; baseSha: string; overlay: readonly OverlayCleanupEvidence[] }> = []
  let runId: string | null = null
  for (const member of members) {
    const records = readIsolatedSettlementRecords(c.db, c.project.id, member.row.id)
    if (records.length !== 1 || !records[0].result) return refused(409, 'refresh_not_applicable', 'the delivery has no single settled run to refresh')
    const { run } = records[0].snapshot
    if (run.continuationTarget) return refused(409, 'refresh_not_applicable', 'a pull request continuation is refreshed by its CI loop')
    if (runId !== null && run.runId !== runId) return refused(409, 'refresh_not_applicable', 'the repositories of this delivery come from different runs')
    runId = run.runId
    const unit = toPrDeliverySnapshot(member.row).branches.find((branch) => branch.succeeded && branch.branch === run.handle.branch)
    const deliverySha = member.row.delivery_sha ?? unit?.finalSha ?? null
    if (!deliverySha) return refused(409, 'refresh_not_applicable', 'the verified delivery commit is unknown')
    const baseHead = await git.run(['rev-parse', '--verify', `refs/heads/${member.baseBranch}^{commit}`], member.path)
    const baseSha = baseHead.code === 0 ? baseHead.stdout.trim() : ''
    if (!baseSha) return refused(409, 'refresh_not_applicable', `the integration branch \`${member.baseBranch}\` cannot be resolved`)
    // A group updates only the repositories whose base moved; a delivery of one says it is up to date.
    if (members.length > 1 && (await git.run(['merge-base', '--is-ancestor', baseSha, deliverySha], member.path)).code === 0) continue
    targets.push({ ...member, worktreePath: run.handle.worktreePath, branch: run.handle.branch, deliverySha, baseSha, overlay: unit?.overlayCleanupEvidence ?? [] })
  }
  if (!runId) return refused(409, 'refresh_not_applicable', 'the delivery has no single settled run to refresh')
  if (!targets.length) return refused(409, 'refresh_up_to_date', 'every repository of this delivery already contains its base')
  const loopRun = getLoopRun(c.db, runId)
  if (!loopRun || loopRun.engine_version !== 2 || readDefinitionSuccessor(c.db, runId)) return refused(409, 'refresh_not_applicable', 'the delivery run cannot be continued')
  const probe = await (io.probe ?? probeDefinitionRun)({ db: c.db, cwd: c.project.path, env: process.env }, runId, true)
  const cut = probe.status === 'succeeded' ? deliveryVerificationCut(loopRun.loop_id, probe.scopes) : null
  if (!cut) return refused(409, 'refresh_not_applicable', 'the delivery run has no final verification to repeat')

  const specs: BaseRefreshSpec[] = snap.ticketIds.map((ticketId) => {
    let spec: { title?: string; description?: string } | undefined
    try { spec = c.getTicketSpec(ticketId) } catch { spec = undefined }
    return { ticketId, title: spec?.title ?? null, description: spec?.description ?? null }
  })
  // The delivery is busy while its worktree is merged: no decision (accept, discard...) races the merge,
  // and every delivery surface says what is happening (its `operation`).
  const lease = randomUUID()
  const leased = [...new Set([deliveryId, ...targets.map((target) => target.row.id)])]
  const claimed = leased.filter((id) => claimPrDeliveryOperation(c.db, id, 'on_review', 'refresh-on-base', lease))
  if (claimed.length !== leased.length) {
    for (const id of claimed) releasePrDeliveryOperation(c.db, id, lease)
    return refused(409, 'refresh_busy', 'another action on this delivery is in progress')
  }
  publishDelivery(c, deliveryId)
  announce(c, deliveryId, 'merging')
  const resolver = io.resolve ?? deliveryBaseResolver(c, deliveryId, snap.ticketIds[0] ?? null, { provider: loopRun.provider ?? null, model: loopRun.model ?? null })
  const resolve = async (input: ResolverInput) => {
    announce(c, deliveryId, 'resolving', { conflicts: [...input.conflictPaths] })
    await resolver(input)
  }
  const done: Array<(typeof targets)[number] & { mergeSha: string }> = []
  const conflicts: string[] = []
  /** Put every repository already merged back on its delivery commit. */
  const restore = async (): Promise<boolean> => {
    let clean = true
    for (const target of done) {
      const back = await rollbackBaseRefresh(git, { worktreePath: target.worktreePath, branch: target.branch, deliverySha: target.deliverySha, mergeSha: target.mergeSha }).catch(() => false)
      clean &&= back
    }
    return clean
  }
  const LEFT_MERGED = ' (the merge commit stays on the branch)'
  let failure: DeliveryBaseRefreshOutcome | null = null
  try {
    for (const target of targets) {
      const preserved = overlayExclusions(target.worktreePath, target.overlay)
      const merged = await mergeBaseIntoDelivery({ git, resolve }, {
        worktreePath: target.worktreePath, branch: target.branch, deliverySha: target.deliverySha, baseBranch: target.baseBranch, baseSha: target.baseSha,
        protectedBranches: [...new Set([target.baseBranch, target.row.base_branch, 'main', 'master'])], specs,
        ticketRef: snap.ticketIds.length ? `${snap.ticketIds[0]}${snap.ticketIds.length > 1 ? ` +${snap.ticketIds.length - 1}` : ''}` : '',
        // As in the conflict recovery: the overlay the settlement recorded is not the delivery's work.
        worktreePathspec: preserved,
        revalidateWorktree: () => overlayExclusions(target.worktreePath, target.overlay).length === preserved.length,
      })
      if (!merged.ok) {
        const restored = await restore()
        failure = refused(merged.reason === 'git_failed' ? 502 : 409, `refresh_${merged.reason}`, `${merged.detail}${restored ? '' : LEFT_MERGED}`, merged.conflicts)
        break
      }
      done.push({ ...target, mergeSha: merged.mergeSha })
      conflicts.push(...merged.conflicts)
    }
  } catch (error) {
    await restore()
    throw error
  } finally {
    // Released before the re-verification forks the run: the fork takes the delivery's lease itself.
    for (const id of leased) if (releasePrDeliveryOperation(c.db, id, lease) && id === deliveryId) publishDelivery(c, deliveryId)
  }
  if (failure) return failure

  // Re-verify the merged candidate: the run forks from its final verification, in the same worktrees.
  const requestId = `${BASE_REFRESH_REQUEST_PREFIX}${createHash('sha256').update(`${runId}:${targets.map((target) => target.baseSha).join(':')}`).digest('hex').slice(0, 24)}`
  let loopRunId: string
  try {
    loopRunId = (await (io.fork ?? forkDefinitionRun)(c, runId, { requestId, ...cut })).loopRunId
  } catch (error) {
    const restored = await restore()
    return refused(409, 'refresh_verification_unavailable', `${error instanceof Error ? error.message : String(error)}${restored ? '' : LEFT_MERGED}`, conflicts)
  }
  const resume = io.resume ?? (await import('./project-router-loop-runs')).resumeDefinitionRunFromStop
  const resumed = await resume(c, loopRunId)
  if (!resumed.ok) console.warn(`[base-refresh] ${deliveryId}: the re-verification ${loopRunId} did not start (${resumed.error}); resume it from its run page`)
  announce(c, deliveryId, 'verifying', { loopRunId, ...(conflicts.length ? { conflicts } : {}) })
  return { status: 202, body: { ok: true, deliveryId, loopRunId, mergeSha: done[0]!.mergeSha, conflicts } }
}
