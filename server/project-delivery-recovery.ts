import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { appendEvent, createJob, finishJob, getJob } from './db'
import type { ProjectContext } from './project-registry'
import { getProjectRepositories } from './project-repositories'
import { defaultGitRunner, type GitRunner } from './worktree-manager'
import { deliveryIntegrationTarget } from './modules/delivery/adapters/decisions/metadata'
import { finalizeTransition } from './modules/delivery/adapters/decisions/transitions'
import { BASE_REFRESH_FORK_NODE, mergeBaseIntoDelivery, rollbackBaseRefresh, type ResolverInput } from './modules/delivery/runtime/delivery-base-refresh'
import { readIsolatedSettlementRecords } from './modules/delivery/runtime/isolated-settlement-store'
import { previewPairMerge } from './modules/delivery/runtime/merge-preview-git'
import { claimPrDeliveryOperation, getPrDelivery, readSpecSnapshot, releasePrDeliveryOperation, toPrDeliverySnapshot, toRailPrStateMessage, transitionClaimedDecision } from './modules/delivery/runtime/rail-pr-store'
import { listRepositoryDeliveries, refreshRepositoryDeliveryGroup } from './modules/delivery/runtime/multi-repo-execution'
import { readExecutionManifest } from './modules/delivery/runtime/multi-repo-execution-store'
import { matchesOverlayCleanupEvidence } from './worktree-overlay'
import { getRailWorktree } from './modules/delivery/runtime/rail-worktrees-store'
import { FLOW_SPEC_LOOP_ID } from './modules/loops/runtime/loop-factory'
import { probeDefinitionRun } from './modules/loops/runtime/loop-definition-recovery'
import { readDefinitionRun, readDefinitionSuccessor } from './modules/loops/runtime/loop-runs-store'
import { readFrozenRuntimeHost, runAgentRuntimeControl, runAgentRuntimeInvocation } from './modules/agent-runtime/runtime/agent-runtime-bridge'
import { withRunPortEnv } from './modules/terminals/runtime/run-port-leases'
import { deliveryBaseResolver } from './project-delivery-base-refresh'

const COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/
type RecoveryPhase = 'resolving' | 'verifying' | 'verified' | 'manual_intervention_required' | 'failed'

interface RecoveryTarget {
  repositoryId: string
  expectedDeliveryCommit: string
  expectedBaseCommit: string
}

interface RecoveryAttempt {
  attemptId: string
  repositoryId: string
  originalCommit: string
  baseCommit: string
  phase: RecoveryPhase
  candidateCommit: string | null
  verificationRunId: string | null
  unresolvedPaths: string
  failureReason: string | null
}

type RecoveryIo = {
  git?: GitRunner
  preview?: typeof previewPairMerge
  resolve?: (input: ResolverInput) => Promise<void>
  verify?: typeof verifyCandidate
}

function latestAttempt(c: ProjectContext, deliveryId: string) {
  const attempt = c.db.prepare(`
    SELECT attempt_id AS attemptId, repository_id AS repositoryId, original_commit AS originalCommit,
           base_commit AS baseCommit, phase, candidate_commit AS candidateCommit,
           verification_run_id AS verificationRunId, unresolved_paths AS unresolvedPaths,
           failure_reason AS failureReason
    FROM delivery_conflict_recoveries WHERE delivery_id=? ORDER BY rowid DESC LIMIT 1
  `).get(deliveryId) as RecoveryAttempt | undefined
  if (!attempt) return null
  const active = ['resolving', 'verifying'].includes(attempt.phase)
  if (active && getPrDelivery(c.db, deliveryId)?.operation_token !== attempt.attemptId) {
    attempt.phase = 'failed'
    attempt.failureReason = 'Recovery was interrupted. The original delivery is still available.'
  }
  return { ...attempt, deliveryId, unresolvedPaths: JSON.parse(attempt.unresolvedPaths) as string[] }
}

function eligibleDelivery(c: ProjectContext, deliveryId: string) {
  const root = getPrDelivery(c.db, deliveryId)
  if (!root || root.decision !== 'on_review' || root.pr_url || root.parent_delivery_id || root.is_continuation) return null
  const manifest = readExecutionManifest(root.execution_manifest)
  if (root.execution_manifest && manifest?.repositories.length !== 1) return null
  const member = manifest?.repositories[0]
  const row = member ? listRepositoryDeliveries(c.db, root.id).find((child) =>
    child.repository_id === member.repositoryId && child.repository_path === member.sourcePath) : root
  if (!row || row.decision !== 'on_review' || row.pr_url || row.is_continuation) return null
  const snapshot = toPrDeliverySnapshot(row)
  if (snapshot.runIds.length !== 1 || snapshot.branches.length !== 1) return null
  const [record, ...others] = readIsolatedSettlementRecords(c.db, c.project.id, row.id)
  if (!record?.result || others.length) return null
  const { run } = record.snapshot
  const [unit] = snapshot.branches
  const deliveryCommit = row.delivery_sha ?? unit.finalSha
  if (!unit.succeeded || !deliveryCommit || !COMMIT.test(deliveryCommit) || unit.branch !== run.handle.branch || snapshot.runIds[0] !== run.runId) return null
  const ledger = getRailWorktree(c.db, run.ledgerId)
  if (!ledger || ledger.run_id !== run.runId || ledger.worktree_path !== run.handle.worktreePath || ledger.branch !== run.handle.branch) return null
  if (!['built', 'needs-review'].includes(ledger.merge_state) || !existsSync(ledger.worktree_path)) return null
  const frozen = readDefinitionRun(c.db, run.runId)
  const contextPath = frozen?.metadata.contextPath
  if (!frozen || !contextPath || frozen.row.status !== 'completed' || readDefinitionSuccessor(c.db, run.runId)) return null
  const repositories = getProjectRepositories(c.project)
  const repository = repositories.find((repo) => member
    ? repo.id === member.repositoryId && repo.path === member.sourcePath
    : repo.isPrimary)
  if (!repository) return null
  try {
    if (realpathSync(ledger.worktree_path) === realpathSync(repository.path)) return null
  } catch { return null }
  if (row.loop_id !== FLOW_SPEC_LOOP_ID && row.loop_id !== 'factory:implement') return null
  const verificationNode = row.loop_id === FLOW_SPEC_LOOP_ID ? 'verify' : BASE_REFRESH_FORK_NODE
  const baseBranch = member?.integrationBranch ?? deliveryIntegrationTarget(c.db, row)
  return { root, row, snapshot, run, repository, deliveryCommit, contextPath, frozen, verificationNode, baseBranch,
    grouped: row.id !== root.id, overlayEvidence: unit.overlayCleanupEvidence ?? [] }
}

async function baseCommit(git: GitRunner, repositoryPath: string, branch: string) {
  const result = await git.run(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`], repositoryPath)
  return result.code === 0 && COMMIT.test(result.stdout.trim()) ? result.stdout.trim() : null
}

export async function readDeliveryRecovery(c: ProjectContext, deliveryId: string, io: RecoveryIo = {}) {
  const attempt = latestAttempt(c, deliveryId)
  const delivery = eligibleDelivery(c, deliveryId)
  // During recovery, the status only needs the durable phase and its evidence.
  if (!delivery || delivery.root.operation || delivery.row.operation) return { attempt, target: null }
  const { repository, baseBranch, deliveryCommit } = delivery
  const base = await baseCommit(io.git ?? defaultGitRunner, repository.path, baseBranch)
  if (!base) return { attempt, target: null }
  const preview = await (io.preview ?? previewPairMerge)(repository.path, base, deliveryCommit)
  const target: RecoveryTarget | null = preview.status === 'conflicts' && await isCurrentWorktree(io.git ?? defaultGitRunner, delivery)
    ? { repositoryId: repository.id, expectedDeliveryCommit: deliveryCommit, expectedBaseCommit: base }
    : null
  return { attempt, target, conflictFiles: preview.files, baseCommit: base }
}

type EligibleDelivery = NonNullable<ReturnType<typeof eligibleDelivery>>

function overlayPathspec(delivery: EligibleDelivery): string[] {
  return ['--', '.', ...delivery.overlayEvidence
    .filter((entry) => matchesOverlayCleanupEvidence(delivery.run.handle.worktreePath, entry))
    .map((entry) => `:(top,exclude,literal)${entry.path}`)]
}

async function isCurrentWorktree(git: GitRunner, delivery: EligibleDelivery): Promise<boolean> {
  const { worktreePath, branch } = delivery.run.handle
  let canonicalWorktree: string
  try { canonicalWorktree = realpathSync(worktreePath) } catch { return false }
  const [registered, ref, head, status] = await Promise.all([
    git.run(['worktree', 'list', '--porcelain', '-z'], delivery.repository.path),
    git.run(['symbolic-ref', '--quiet', 'HEAD'], worktreePath),
    git.run(['rev-parse', '--verify', 'HEAD'], worktreePath),
    git.run(['status', '--porcelain', '--untracked-files=all', ...overlayPathspec(delivery)], worktreePath),
  ])
  return registered.code === 0 && registered.stdout.split('\0').some((entry) =>
    entry.startsWith('worktree ') && entry.slice(9) === canonicalWorktree) &&
    ref.code === 0 && ref.stdout.trim() === `refs/heads/${branch}` &&
    head.code === 0 && head.stdout.trim() === delivery.deliveryCommit && status.code === 0 && status.stdout.trim() === ''
}

async function verifyCandidate(c: ProjectContext, delivery: EligibleDelivery, verificationRunId: string) {
  const { run, contextPath, verificationNode } = delivery
  const probe = await probeDefinitionRun({ db: c.db, cwd: c.project.path, env: process.env }, run.runId, true)
  const visits = (probe.scopes ?? [])
    .filter((scope) => scope.scopeId === 'root' && scope.nodePath === verificationNode)
    .map((scope) => scope.visits ?? 0)
  const visit = Math.max(0, ...visits)
  if (probe.status !== 'succeeded' || !visit) throw new Error('The previous run has no final verification to repeat.')
  const frozenHost = readFrozenRuntimeHost(contextPath, process.env, run.runId)
  const env = withRunPortEnv(frozenHost.env, run.handle.worktreePath)
  // Fork Core directly. Desktop's normal fork transfers delivery ownership
  // immediately, which would replace the original before verification passes.
  const child = await runAgentRuntimeControl({ kind: 'fork', runId: run.runId, childRunId: verificationRunId,
    contextPath, cwd: frozenHost.cwd, env, fromNodePath: verificationNode, scopeId: 'root', visit })
  const host = readFrozenRuntimeHost(child.contextPath, env, verificationRunId)
  let sequence = 0
  const result = await runAgentRuntimeInvocation({ ...host, contextPath: child.contextPath, engineVersion: 2, resume: true, timeoutMs: 15 * 60_000,
    onLine: (line) => appendEvent(c.db, verificationRunId, sequence++, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line }) }) })
  if (result.failed || result.runtimeStatus !== 'succeeded' || result.completion?.verified !== true) {
    throw new Error('The updated changes did not pass verification. Open the verification log for details.')
  }
}

export async function startDeliveryRecovery(c: ProjectContext, deliveryId: string, expected: RecoveryTarget, assertAdmission: () => void, io: RecoveryIo = {}) {
  const git = io.git ?? defaultGitRunner
  const delivery = eligibleDelivery(c, deliveryId)
  if (!delivery) throw new Error('This delivery has no eligible local worktree and verification run.')
  const { root, row, snapshot, run, repository, deliveryCommit, baseBranch, frozen, grouped } = delivery
  if (root.operation || row.operation) throw new Error('Another action on this delivery is in progress.')
  if (repository.id !== expected.repositoryId || deliveryCommit !== expected.expectedDeliveryCommit) throw new Error('The delivery changed. Refresh the review and try again.')
  const base = await baseCommit(git, repository.path, baseBranch)
  if (!base || base !== expected.expectedBaseCommit) throw new Error('The integration branch changed. Refresh the review and try again.')
  if ((await (io.preview ?? previewPairMerge)(repository.path, base, deliveryCommit)).status !== 'conflicts') {
    throw new Error('The current delivery and integration branch have no confirmed conflict.')
  }

  const assertSnapshot = (attemptId: string | null) => {
    assertAdmission()
    const current = getPrDelivery(c.db, row.id)
    const currentRoot = grouped ? getPrDelivery(c.db, root.id) : current
    if (!currentRoot || currentRoot.decision !== 'on_review' || currentRoot.operation_token !== attemptId
      || currentRoot.execution_manifest !== root.execution_manifest || !current || current.decision !== 'on_review' || current.pr_url !== null ||
        (!grouped && deliveryIntegrationTarget(c.db, current) !== baseBranch) ||
        current.delivery_sha !== row.delivery_sha || current.branches !== row.branches ||
        current.operation_token !== attemptId) {
      throw new Error('The delivery or integration branch changed. Refresh the review and try again.')
    }
  }

  const assertCurrent = async (attemptId: string | null) => {
    if (await baseCommit(git, repository.path, baseBranch) !== base) {
      throw new Error('The integration branch changed. Refresh the review and try again.')
    }
    assertSnapshot(attemptId)
  }

  if (!await isCurrentWorktree(git, delivery)) throw new Error('The isolated worktree is unavailable, has changed, or has uncommitted changes.')
  await assertCurrent(null)
  const attemptId = randomUUID()
  c.db.transaction(() => {
    assertSnapshot(null)
    for (const id of new Set([root.id, row.id])) {
      if (!claimPrDeliveryOperation(c.db, id, 'on_review', 'refresh-on-base', attemptId)) {
        throw new Error('Another action on this delivery is in progress.')
      }
    }
    c.db.prepare(`
      INSERT INTO delivery_conflict_recoveries(attempt_id,delivery_id,repository_id,original_commit,base_commit,phase)
      VALUES (?,?,?,?,?,'resolving')
    `).run(attemptId, deliveryId, repository.id, deliveryCommit, base)
  })()
  const publish = () => {
    try { finalizeTransition(c, deliveryId) } catch { /* The persisted delivery is authoritative. */ }
  }
  const fail = (reason: string, paths: string[] = []) => c.db.prepare(`
    UPDATE delivery_conflict_recoveries SET phase=?,failure_reason=?,unresolved_paths=? WHERE attempt_id=?
  `).run(paths.length ? 'manual_intervention_required' : 'failed', reason.slice(0, 4000), JSON.stringify(paths), attemptId)

  const recovery = async () => {
    let candidate: string | null = null
    let verificationPassed = false
    const verificationRunId = `delivery-verify-${attemptId}`
    const resolver = io.resolve ?? deliveryBaseResolver(c, deliveryId, snapshot.ticketIds[0] ?? null, {
      provider: frozen.row.provider ?? null, model: frozen.row.model ?? null,
    })
    try {
      await assertCurrent(attemptId)
      const preservedPaths = overlayPathspec(delivery)
      const merged = await mergeBaseIntoDelivery({
        git,
        resolve: resolver,
        verifyCandidate: async (commit) => {
          await assertCurrent(attemptId)
          candidate = commit
          c.db.transaction(() => {
            createJob(c.db, { id: verificationRunId, command: 'Verify resolved delivery', owner: 'loop', started_at: new Date().toISOString() })
            c.db.prepare(`UPDATE delivery_conflict_recoveries SET phase='verifying',candidate_commit=?,verification_run_id=? WHERE attempt_id=?`)
              .run(commit, verificationRunId, attemptId)
          })()
          await (io.verify ?? verifyCandidate)(c, delivery, verificationRunId)
          verificationPassed = true
          await assertCurrent(attemptId)
        },
      }, {
        worktreePath: run.handle.worktreePath, branch: run.handle.branch, deliverySha: deliveryCommit,
        baseBranch, baseSha: base, protectedBranches: [baseBranch, row.base_branch, 'main', 'master'],
        specs: readSpecSnapshot(row.spec_snapshot ?? root.spec_snapshot) ?? [],
        ticketRef: snapshot.ticketIds.join(' +'),
        worktreePathspec: preservedPaths,
        revalidateWorktree: () => overlayPathspec(delivery).length === preservedPaths.length,
      })
      if (!merged.ok) {
        if (merged.reason === 'conflict_unresolved' || merged.reason === 'resolver_failed') {
          fail(merged.detail, merged.conflicts)
          return
        }
        throw new Error(merged.detail)
      }
      candidate = merged.mergeSha
      if (!await isCurrentWorktree(git, { ...delivery, deliveryCommit: candidate })) {
        throw new Error('The isolated worktree changed after verification.')
      }
      await assertCurrent(attemptId)
      c.db.transaction(() => {
        assertSnapshot(attemptId)
        if (!transitionClaimedDecision(c.db, row.id, 'on_review', 'on_review', attemptId, {
          deliverySha: candidate, branches: snapshot.branches.map((unit) => ({ ...unit, finalSha: candidate })),
          deliveryOutcome: 'ready', statusCode: 'ready_for_review', statusDetail: null,
        })) throw new Error('The delivery changed before the verified candidate could be published.')
        if (grouped) refreshRepositoryDeliveryGroup(c.db, root.id)
        c.db.prepare("UPDATE delivery_conflict_recoveries SET phase='verified' WHERE attempt_id=?").run(attemptId)
      })()
    } catch (error) {
      let detail = error instanceof Error ? error.message : String(error)
      if (candidate && await baseCommit(git, repository.path, run.handle.branch).catch(() => null) === candidate) {
        const cleanCandidate = await isCurrentWorktree(git, { ...delivery, deliveryCommit: candidate }).catch(() => false)
        const restored = cleanCandidate && await rollbackBaseRefresh(git, { worktreePath: run.handle.worktreePath,
          branch: run.handle.branch, deliverySha: deliveryCommit, mergeSha: candidate }).catch(() => false)
        if (!restored) detail += ' The feature worktree could not be restored automatically.'
      }
      fail(detail)
    } finally {
      try {
        if (getJob(c.db, verificationRunId)) finishJob(c.db, verificationRunId, { status: verificationPassed ? 'completed' : 'failed', exit_code: verificationPassed ? 0 : 1 })
      } finally {
        if (grouped) releasePrDeliveryOperation(c.db, row.id, attemptId)
        if (releasePrDeliveryOperation(c.db, root.id, attemptId)) publish()
      }
    }
  }
  try {
    const current = getPrDelivery(c.db, deliveryId)
    if (current) c.broadcast(toRailPrStateMessage(c.project.id, toPrDeliverySnapshot(current)))
  } catch { /* The persisted attempt is authoritative. */ }
  // The attempt belongs to the project. Its status survives navigation and
  // remains readable if the client drops the POST response.
  void recovery().catch((error) => console.error(`[delivery-recovery] ${deliveryId}:`, error))
  return { attemptId }
}
