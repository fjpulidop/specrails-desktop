import fs from 'node:fs'
import type { DbInstance } from '../../../../db'
import type { GitRunner } from '../../../../worktree-manager'
import { toPrDeliverySnapshot, transitionDecision, type DeliverBranchRecord, type RailPrDeliveryRow } from '../rail-pr-store'
import type { PrDecision, PrDeliveryStatusCode } from '../../domain/state'
import { isExactOpenPr, observePrLifecycle } from '../pr-lifecycle'
import type { Exec } from '../pr-publisher'
import { removeWorktree } from '../../../../worktree-manager'
import { reapWorktreeLeftovers } from '../../../terminals/runtime/worktree-process-reaper'
import { getPrCiAdmission, isPrCiWorkBranch, listStartedPrCiAdmissions, releasePrCiAdmission, settlePrCiAdmission, type PrCiAdmissionRow } from './pr-ci-admission'
import { prCiTerminalState, readHostTaskOutcomes } from './pr-ci-offer'

/**
 * Settlement of a `factory:pr-ci` generation (pr-ci-loop).
 *
 * The deliverable of a CI loop is the pull request itself, never a new local
 * implementation: whether the loop ends green or stops (checks that are not the
 * code's fault, budget, blocker), the generation stays attached to its OPEN PR
 * at the exact head GitHub exposes, with the CI outcome as its status. It never
 * becomes "implementation failed". Work the loop did not verify and push is
 * kept on a delivery-owned ref and the branch returns to the PR head, so the
 * next continuation ("Fix CI" again, a review follow-up) admits it.
 *
 * Returns null when the PR cannot be proven OPEN with the same identity (closed,
 * merged, retargeted, unverifiable, or moved by someone else): the ordinary
 * continuation settlement then applies unchanged.
 */
export interface PrCiSettlementInput {
  git: GitRunner
  exec: Exec
  baseRepo: string
  deliveryId: string
  continuation: { prUrl: string; branch: string; baseBranch: string }
  /** The run's worktrees (one per run of this repository). */
  worktrees: string[]
  /** Core's completion of the run: `ok` means CI ended green (or the PR has no checks). */
  completion: { ok: boolean; reasons: string[] } | null
  branches: DeliverBranchRecord[]
  /** Freezes the gitignored paths of a worktree just proven clean at the PR
   * head (the settlement snapshot that later authorizes releasing run-created
   * caches). A CI loop that ended failed never reached the ordinary capture. */
  captureIgnoredPaths?: (worktree: string, overlayExcludes: readonly string[]) => Promise<string[] | null>
}
export interface PrCiSettlement {
  next: Extract<PrDecision, 'pr_draft' | 'pr_ready'>
  deliverySha: string
  statusCode: Extract<PrDeliveryStatusCode, 'ci_green' | 'ci_needs_attention'>
  statusDetail: string | null
  branches: DeliverBranchRecord[]
  /** Unverified local work moved off the PR branch, when there was any. */
  keptRef: string | null
}

const SHA_RE = /^[0-9a-f]{40,64}$/i
export const prCiKeptRef = (deliveryId: string): string => `refs/specrails/pr-ci/${deliveryId}`

export async function settlePrCiGeneration(input: PrCiSettlementInput): Promise<PrCiSettlement | null> {
  const observed = await observePrLifecycle(input.exec, input.baseRepo, input.continuation.prUrl)
  if (!observed.ok || !isExactOpenPr(observed, input.continuation.branch, input.continuation.baseBranch)) return null
  const prHead = observed.headRefOid?.toLowerCase()
  if (!prHead || !SHA_RE.test(prHead)) return null
  let keptRef: string | null = null
  let keptWip: string | null = null
  for (const worktree of input.worktrees) {
    // Edits a stopped loop never committed would block the next loop's merge.
    const wip = await preservePrCiWip(input.git, worktree, input.deliveryId)
    if (wip === false) return null
    if (wip) keptWip = wip
    const head = await input.git.run(['rev-parse', '--verify', 'HEAD'], worktree)
    const local = head.stdout.trim().toLowerCase()
    if (head.code !== 0 || !SHA_RE.test(local)) return null
    if (local === prHead) continue
    // The PR may have moved meanwhile (someone pushed): the generation still
    // follows the OPEN PR at its exact head. Local commits the PR does not
    // contain are kept on the delivery ref; nothing is ever dropped.
    if ((await input.git.run(['cat-file', '-e', `${prHead}^{commit}`], worktree)).code !== 0) {
      await input.git.run(['fetch', '--quiet', 'origin', input.continuation.branch], worktree)
      if ((await input.git.run(['cat-file', '-e', `${prHead}^{commit}`], worktree)).code !== 0) return null
    }
    if ((await input.git.run(['merge-base', '--is-ancestor', 'HEAD', prHead], worktree)).code !== 0) {
      keptRef = prCiKeptRef(input.deliveryId)
      if ((await input.git.run(['update-ref', keptRef, local], worktree)).code !== 0) return null
    }
    if ((await input.git.run(['reset', '--hard', prHead], worktree)).code !== 0) return null
  }
  const green = input.completion?.ok === true
  const reason = (input.completion?.reasons ?? []).filter(Boolean).join(' ').trim()
  const detail = green ? null : [
    reason || 'The CI loop stopped before the checks turned green.',
    keptRef ? `Unverified local changes were not pushed; they are kept at ${keptRef}.` : '',
    keptWip ? `Uncommitted edits were set aside at ${keptWip}.` : '',
  ].filter(Boolean).join(' ').slice(0, 4000)
  return {
    next: observed.isDraft === false ? 'pr_ready' : 'pr_draft',
    deliverySha: prHead,
    statusCode: green ? 'ci_green' : 'ci_needs_attention',
    statusDetail: detail,
    branches: await Promise.all(input.branches.map(async (unit) => {
      const settled: DeliverBranchRecord = { ...unit, succeeded: true, implementationOutcome: 'succeeded', deliveryOutcome: 'ready', finalSha: prHead, failureCode: null }
      // Every worktree is now clean at the PR head: what Git ignores here is run
      // residue (dependency installs, build caches), exactly as at an ordinary
      // settlement. Without this, a CI loop that ended failed (rounds exhausted,
      // not fixable, a transient GitHub error) left no snapshot and the merge
      // cleanup preserved its worktree with a warning.
      if (Array.isArray(unit.settlementIgnoredPaths) || !input.captureIgnoredPaths || !unit.worktreePath || !input.worktrees.includes(unit.worktreePath)) return settled
      return { ...settled, settlementIgnoredPaths: await input.captureIgnoredPaths(unit.worktreePath, unit.overlayExcludes ?? []) }
    })),
    keptRef,
  }
}

/**
 * "Run again" on a CI loop generation that ended as an implementation or
 * delivery failure (settled before the CI settlement existed, or when its PR
 * could not be proven OPEN at the time): re-attach it to its PR so the CI loop can run on it
 * again. Each repository row is settled exactly like a finished loop: proven
 * OPEN at the head GitHub exposes, unverified local commits kept on
 * `prCiKeptRef`, status `ci_needs_attention`. All-or-nothing per row; returns
 * false (nothing changed for that row) when a PR is not provably OPEN or its
 * branch moved. The caller refreshes a multi-repository parent afterwards.
 */
export async function resettleFailedPrCiRows(input: {
  db: DbInstance
  git: GitRunner
  exec: Exec
  rows: RailPrDeliveryRow[]
  fallbackRepo: string
}): Promise<boolean> {
  for (const row of input.rows) {
    if (row.decision !== 'implementation_failed' && row.decision !== 'pr_failed') continue
    if (!row.pr_url || !row.branch) return false
    const worktrees = mountedWorktrees(input.db, row)
    const settled = await settlePrCiGeneration({
      git: input.git, exec: input.exec, baseRepo: row.repository_path ?? input.fallbackRepo, deliveryId: row.id,
      continuation: { prUrl: row.pr_url, branch: row.branch, baseBranch: row.base_branch },
      worktrees,
      completion: { ok: false, reasons: [row.status_detail ?? ''] },
      branches: toPrDeliverySnapshot(row).branches,
    })
    if (!settled) return false
    if (!transitionDecision(input.db, row.id, row.decision, settled.next, {
      implementationOutcome: 'succeeded', deliveryOutcome: 'delivered',
      statusCode: settled.statusCode, statusDetail: settled.statusDetail,
      deliverySha: settled.deliverySha, branches: settled.branches,
    })) return false
  }
  return true
}

/** The run worktrees of a row that are still mounted on disk. */
function mountedWorktrees(db: DbInstance, row: RailPrDeliveryRow): string[] {
  let ids: string[] = []
  try { ids = (JSON.parse(row.worktree_ids) as unknown[]).filter((id): id is string => typeof id === 'string') } catch { return [] }
  return ids.flatMap(id => {
    const wt = db.prepare('SELECT worktree_path, merge_state FROM rail_worktrees WHERE id = ?').get(id) as { worktree_path: string; merge_state: string | null } | undefined
    return wt && wt.merge_state !== 'released' && fs.existsSync(wt.worktree_path) ? [wt.worktree_path] : []
  })
}

export const prCiWipRef = (deliveryId: string): string => `${prCiKeptRef(deliveryId)}-wip`

/**
 * Set aside uncommitted edits (tracked and untracked, never ignored files) a
 * stopped CI loop left in its worktree, on a delivery-owned ref, leaving the
 * worktree clean at HEAD. Returns the ref, null when it was already clean, or
 * false when it could not be done safely (nothing is dropped then).
 */
export async function preservePrCiWip(git: GitRunner, worktree: string, deliveryId: string): Promise<string | null | false> {
  const status = await git.run(['status', '--porcelain', '--untracked-files=all'], worktree)
  if (status.code !== 0) return false
  if (!status.stdout.trim()) return null
  const message = `specrails pr-ci wip ${deliveryId}`
  if ((await git.run(['stash', 'push', '--include-untracked', '-m', message], worktree)).code !== 0) return false
  // The stash list is shared by every worktree: drop only the entry just made.
  const top = await git.run(['stash', 'list', '-1', '--format=%H%x09%s'], worktree)
  const [sha, subject = ''] = top.stdout.trim().split('\t')
  if (top.code !== 0 || !sha || !subject.endsWith(message)) return false
  const ref = prCiWipRef(deliveryId)
  if ((await git.run(['update-ref', ref, sha], worktree)).code !== 0) return false
  await git.run(['stash', 'drop', '--quiet', 'stash@{0}'], worktree)
  return ref
}

/** Before a CI loop starts on a delivery: set aside what a stopped loop left uncommitted in its mounted worktrees. */
export async function clearPrCiWorktrees(db: DbInstance, git: GitRunner, rows: RailPrDeliveryRow[]): Promise<boolean> {
  for (const row of rows) {
    for (const worktree of mountedWorktrees(db, row)) {
      if (await preservePrCiWip(git, worktree, row.id) === false) return false
    }
  }
  return true
}

export interface PrCiAdmissionSettlementDeps {
  db: DbInstance
  git: GitRunner
  exec: Exec
  /** Core's completion of the run (`ok`: CI ended green or the PR has no checks); null when unavailable. */
  completionOf(runId: string): Promise<{ ok: boolean; reasons: string[] } | null>
  /** Re-project the card after the state changed. */
  announce(admission: PrCiAdmissionRow): void
  now?: () => number
}

const ADMISSION_STOPPED = 'The CI loop stopped before the checks turned green.'

/**
 * Settle a mission-origin CI run exactly like a delivery generation: the PR is
 * re-proven OPEN at its exact head, unverified local work is kept on a ref (never
 * dropped, never pushed), and the outcome is the card's state. Nothing here
 * merges the PR or touches a spec or ticket. Idempotent: only a `started`
 * admission settles, so a restart replay returns the stored result.
 */
export async function settleAdmissionRun(deps: PrCiAdmissionSettlementDeps, admission: PrCiAdmissionRow): Promise<PrCiAdmissionRow> {
  if (admission.state !== 'started' || !admission.run_id) return admission
  const runId = admission.run_id
  const completion = await deps.completionOf(runId).catch(() => null)
  const settlement = await settlePrCiGeneration({
    git: deps.git, exec: deps.exec, baseRepo: admission.repository_path, deliveryId: `mission-${admission.id}`,
    continuation: { prUrl: admission.pr_url, branch: admission.head_branch, baseBranch: admission.base_branch },
    worktrees: admission.worktree_path ? [admission.worktree_path] : [], completion, branches: [],
  }).catch(() => null)
  const green = completion?.ok === true
  const unverified = settlement ? null : `${(completion?.reasons ?? []).filter(Boolean).join(' ').trim() || ADMISSION_STOPPED} The pull request could not be proven open at its head when the run ended; its worktree was kept for inspection.`
  const terminal = prCiTerminalState({
    decision: 'pr_draft', implementation_outcome: 'succeeded',
    status_code: settlement?.statusCode ?? (green ? 'ci_green' : 'ci_needs_attention'),
    status_detail: settlement ? settlement.statusDetail : green ? null : unverified,
  }, readHostTaskOutcomes(deps.db, runId))
  settlePrCiAdmission(deps.db, admission.id, { state: terminal.state as 'green' | 'no-ci' | 'needs-attention', ...(terminal.reason ? { reason: terminal.reason } : {}), pushes: terminal.pushes ?? 0, rounds: terminal.rounds ?? 0 }, deps.now)
  const settled = getPrCiAdmission(deps.db, admission.project_id, admission.id)!
  deps.announce(settled)
  // Test servers the run's tools started in their own process group outlive the CLI.
  if (admission.worktree_path) await reapWorktreeLeftovers({ worktreePaths: [admission.worktree_path], reason: 'pr-ci-run-settled', projectId: admission.project_id, runId: admission.run_id })
  if (settlement && admission.worktree_path) {
    // Clean at the PR head by now; refuse (not force) so nothing unexpected is lost. A private
    // work branch (the PR's own was busy) is at the PR head too, and unverified commits are on
    // the kept ref, so it goes with its worktree; the PR's own branch is never deleted.
    const mounted = await deps.git.run(['rev-parse', '--abbrev-ref', 'HEAD'], admission.worktree_path).catch(() => null)
    const workBranch = mounted?.code === 0 ? mounted.stdout.trim() : ''
    const owned = isPrCiWorkBranch(workBranch)
    await removeWorktree(deps.git, { repoDir: admission.repository_path, worktreePath: admission.worktree_path, branch: owned ? workBranch : admission.head_branch, deleteBranch: owned, force: false })
      .catch(error => console.warn(`[pr-ci] kept the worktree of ${admission.id}: ${error instanceof Error ? error.message : String(error)}`))
  }
  return settled
}

/**
 * Startup pass: an admission left `started` whose run finished is settled; one
 * whose run never existed (a restart between claim and launch) goes back to
 * `offered` with the reason. A run still in flight is left to its own settlement.
 */
export async function replayPrCiAdmissions(deps: PrCiAdmissionSettlementDeps, projectId: string): Promise<void> {
  for (const admission of listStartedPrCiAdmissions(deps.db, projectId)) {
    const run = admission.run_id ? deps.db.prepare('SELECT final_outcome FROM loop_runs WHERE id = ?').get(admission.run_id) as { final_outcome: string | null } | undefined : undefined
    if (!run) {
      releasePrCiAdmission(deps.db, admission.id, 'The CI repair did not start before the app restarted; start it again.', deps.now)
      deps.announce(getPrCiAdmission(deps.db, projectId, admission.id)!)
    } else if (run.final_outcome !== null) {
      await settleAdmissionRun(deps, admission)
    }
  }
}
