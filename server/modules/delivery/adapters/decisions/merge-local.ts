import * as fs from 'fs'
import * as path from 'path'
import { durableBranchHeads, durableOverlayCleanupEvidence, durableSettlementIgnoredPaths, releaseRailWorktrees } from '../../runtime/rail-worktree-release'
import { formatConventionalSubject } from '../../runtime/pr-naming'
import { getPrDelivery, setPrDeliveryLocalStash, toPrDeliverySnapshot, type LocalStashRecord, type RailPrDeliveryRow } from '../../runtime/rail-pr-store'
import { baseMovedBody, readBaseDrift, recordBaseMovedMerge, recordUnverifiedMerge } from '../../runtime/base-drift'
import { changedPathsBetween, listUserDirtyPaths, pathsOverlap, recordAfterRestore, restoreLocalChanges, saveLocalChanges } from '../../runtime/local-stash'
import { handleConflictingRestore, localChangesBody } from './local-changes'
import { newId } from '../../../../ids'
import { withRepoLock } from '../../../../repo-lock'
import { isValidBranchName } from '../../../../integration-branch'
import { PrDecisionDeps, PrDecisionResult } from './contracts'
import { mergeLocalTargetBranch, batchWorktreeRoot } from './metadata'
import { safetyArchiveRecorder, casTransition, decisionInstant, finalizeTransition, casTransitionWithTicketEffect, applyTerminalTicketEffect } from './transitions'
import { COMMIT_SHA_RE, commitObjectExists } from './evidence'
import { releasableWorktreeIds, deleteOwnedBranchesIfUnchanged } from './ownership'
import { sweepMergedChainAncestors } from './chains'


export interface MergeLocalOptions {
  /** The person chose to integrate on a moved base without verifying the merged result. */
  mergeUnverified?: boolean
}

export async function runMergeLocal(deps: PrDecisionDeps, row: RailPrDeliveryRow, options: MergeLocalOptions = {}): Promise<PrDecisionResult> {
  return withRepoLock(deps.project.path, () => runMergeLocalLocked(deps, row, options))
}


export async function runMergeLocalLocked(deps: PrDecisionDeps, row: RailPrDeliveryRow, options: MergeLocalOptions = {}): Promise<PrDecisionResult> {
  // A stacked milestone delivery targets the chain integration branch, not
  // the previous feature branch recorded as its PR base. Freeze that target
  // for the whole locked operation and every pre/post-advance check.
  const integrationTarget = mergeLocalTargetBranch(deps, row)
  deps.assertAdmission?.()
  if (!isValidBranchName(integrationTarget) || integrationTarget === 'HEAD' || integrationTarget.startsWith('refs/')) {
    return {
      status: 409,
      body: { error: 'merge_local_blocked', reason: 'unresolved_head', base: integrationTarget,
        detail: 'Configure a local integration branch before accepting this delivery.' },
    }
  }
  // A repository that pushes after integrating treats origin as the shared
  // integration branch: when origin moved on (a release brought main back into
  // it) and the local branch only lags behind, catch up first, so this
  // integration builds on it and its push is not rejected.
  if (deps.pushAfterLocalMerge?.(row.repository_id ?? null)) {
    const caughtUp = await catchUpIntegrationBranch(deps, integrationTarget)
    if (caughtUp.state !== 'current') console.log(`[merge-local] ${integrationTarget}: ${caughtUp.detail}`)
  }
  const head = await deps.git.run(['symbolic-ref', '--quiet', 'HEAD'], deps.project.path)
  if (head.code !== 0 && head.code !== 1) {
    return { status: 409, body: { error: 'merge_local_blocked', reason: 'unresolved_head', base: integrationTarget } }
  }
  if (head.stdout.trim() === `refs/heads/${integrationTarget}`) return runMergeLocalIntoCheckout(deps, row, deps.project.path, integrationTarget, options)

  // Claim the designated base in an ordinary linked checkout. Git refuses if
  // another worktree already holds it; never update-ref a checked-out branch
  // behind its owner's back or switch/stash the user's current work.
  const safeId = row.id.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'delivery'
  const target = path.join(deps.assemblyRoot ?? batchWorktreeRoot(deps.project.slug), `local-base-${safeId}-${newId()}`)
  const added = await deps.git.run(['worktree', 'add', target, integrationTarget], deps.project.path)
  if (added.code !== 0) {
    return {
      status: 409,
      body: {
        error: 'merge_local_blocked', reason: 'integration_branch_busy', base: integrationTarget,
        detail: added.stderr.trim() || added.stdout.trim() || 'The integration branch could not be opened safely.',
      },
    }
  }
  let result: PrDecisionResult | undefined
  try {
    result = await runMergeLocalIntoCheckout(deps, row, target, integrationTarget, options)
    return result
  } finally {
    // Even failed assembly must release the temporary base checkout. Non-force
    // removal preserves files if an external process wrote there during merge.
    let warning: string | null = null
    try {
      const removed = await deps.git.run(['worktree', 'remove', target], deps.project.path)
      if (removed.code !== 0) warning = `integration worktree ${target}: ${removed.stderr.trim() || removed.stdout.trim() || `exit ${removed.code}`}`
    } catch (err) {
      warning = `integration worktree ${target}: ${err instanceof Error ? err.message : String(err)}`
    }
    if (warning) {
      safetyArchiveRecorder(deps, row)(target)
      const current = getPrDelivery(deps.db, row.id)
      if (current?.operation_token === row.operation_token) {
        const warnings = [...toPrDeliverySnapshot(current).cleanupWarnings, warning]
        casTransition(deps, current, current.decision, { cleanupWarnings: warnings, statusCode: 'cleanup_incomplete' })
        finalizeTransition(deps, row.id)
        if (result) result.body.cleanupWarnings = warnings
      }
    }
  }
}


export async function runMergeLocalIntoCheckout(deps: PrDecisionDeps, row: RailPrDeliveryRow, targetRepo: string, integrationTarget: string, options: MergeLocalOptions = {}): Promise<PrDecisionResult> {
  const snap = toPrDeliverySnapshot(row)
  const cleanupWarnings: string[] = []

  // Snapshot branch/HEAD before assembly. Local edits are allowed: the final
  // non-forced fast-forward leaves unrelated work intact and Git atomically
  // refuses any overwrite, including ignored files. Uncommitted work that
  // overlaps the delivery is saved as a stash first and restored afterwards
  // (proactive-local-integration) — never discarded.
  const head = await deps.git.run(['symbolic-ref', '--quiet', 'HEAD'], targetRepo)
  const currentBranch = head.code === 0 ? head.stdout.trim().replace(/^refs\/heads\//, '') : ''
  if (currentBranch !== integrationTarget) {
    return {
      status: 409,
      body: { error: 'merge_local_blocked', reason: 'wrong_branch', current: currentBranch || null, base: integrationTarget },
    }
  }
  const status = await deps.git.run(['status', '--porcelain'], targetRepo)
  if (status.code !== 0) {
    return { status: 409, body: { error: 'merge_local_blocked', reason: 'status_unavailable', base: integrationTarget } }
  }
  const startingHead = await deps.git.run(['rev-parse', '--verify', 'HEAD'], targetRepo)
  const startingSha = startingHead.code === 0 ? startingHead.stdout.trim() : ''
  if (!/^[0-9a-f]{40,64}$/i.test(startingSha)) {
    return { status: 409, body: { error: 'merge_local_blocked', reason: 'unresolved_head', base: integrationTarget } }
  }

  // What to merge: immutable object ids only. The assembled head carries every
  // unit already; without one, merge each settled unit's exact final SHA.
  let toMerge: string[]
  let deliveryHeadSha: string | null = null
  if (row.delivery_sha) {
    if (!COMMIT_SHA_RE.test(row.delivery_sha) || !(await commitObjectExists(deps, row.delivery_sha))) {
      return { status: 502, body: { error: 'merge_failed', detail: 'The verified delivery commit is unavailable; no branch fallback was merged.' } }
    }
    deliveryHeadSha = row.delivery_sha
  }
  if (deliveryHeadSha) {
    toMerge = [deliveryHeadSha]
  } else {
    toMerge = []
    for (const unit of snap.branches.filter((b) => b.succeeded)) {
      let sourceSha = unit.finalSha && COMMIT_SHA_RE.test(unit.finalSha) ? unit.finalSha : null
      if (sourceSha) {
        if (!(await commitObjectExists(deps, sourceSha))) sourceSha = null
      }
      if (!sourceSha) {
        return {
          status: 502,
          body: { error: 'merge_failed', detail: `verified commit for '${unit.branch}' (ticket #${unit.ticketId}) is unavailable` },
        }
      }
      toMerge.push(sourceSha)
    }
  }
  if (toMerge.length === 0) {
    return { status: 502, body: { error: 'merge_failed', detail: 'no succeeded branch to merge' } }
  }

  // Assemble every merge away from the user's checkout. A conflict can only
  // dirty this disposable detached worktree, never the integration branch.
  const safeId = row.id.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'delivery'
  const assemblyPath = path.join(deps.assemblyRoot ?? batchWorktreeRoot(deps.project.slug), `local-merge-${safeId}-${newId()}`)
  const added = await deps.git.run(['worktree', 'add', '--detach', assemblyPath, startingSha], deps.project.path)
  if (added.code !== 0) {
    const detail = (added.stderr.trim() || added.stdout.trim()).split('\n')[0] || `exit ${added.code}`
    return { status: 502, body: { error: 'merge_failed', detail: `creating isolated assembly: ${detail}` } }
  }

  let assemblyRemovalAttempted = false
  const removeAssembly = async (): Promise<void> => {
    if (assemblyRemovalAttempted) return
    assemblyRemovalAttempted = true
    try {
      const removed = await deps.git.run(['worktree', 'remove', assemblyPath], deps.project.path)
      if (removed.code !== 0) {
        cleanupWarnings.push(`assembly worktree ${assemblyPath}: ${(removed.stderr.trim() || removed.stdout.trim()).split('\n')[0] || `exit ${removed.code}`}`)
        safetyArchiveRecorder(deps, row)(assemblyPath)
      }
    } catch (err) {
      cleanupWarnings.push(`assembly worktree ${assemblyPath}: ${err instanceof Error ? err.message : String(err)}`)
      safetyArchiveRecorder(deps, row)(assemblyPath)
    }
  }
  const persistAssemblyFailure = (detail: string): PrDecisionResult | null => {
    const conflict = casTransition(deps, row, row.decision, {
      deliveryOutcome: 'blocked', statusCode: 'local_integration_failed', statusDetail: detail, cleanupWarnings,
    })
    if (conflict) return conflict
    finalizeTransition(deps, row.id)
    return null
  }

  try {
    for (const branch of toMerge) {
      const ref = snap.ticketIds.length ? `${snap.ticketIds[0]}${snap.ticketIds.length > 1 ? ` +${snap.ticketIds.length - 1}` : ''}` : ''
      const subject = formatConventionalSubject({ type: 'chore', change: 'merge delivery branch', ref })
      const r = await deps.git.run(['merge', '--no-ff', '--no-edit', '-m', subject, branch], assemblyPath)
      if (r.code !== 0) {
        try {
          const aborted = await deps.git.run(['merge', '--abort'], assemblyPath)
          if (aborted.code !== 0) cleanupWarnings.push(`assembly abort ${branch}: exit ${aborted.code}`)
        } catch (err) {
          cleanupWarnings.push(`assembly abort ${branch}: ${err instanceof Error ? err.message : String(err)}`)
        }
        await removeAssembly()
        const detail = mergeFailureDetail(r)
        const conflict = persistAssemblyFailure(`merging '${branch}': ${detail}`)
        if (conflict) return conflict
        return { status: 502, body: { error: 'merge_failed', detail: `merging '${branch}': ${detail}` } }
      }
    }

    const assembled = await deps.git.run(['rev-parse', '--verify', 'HEAD'], assemblyPath)
    const assembledSha = assembled.code === 0 ? assembled.stdout.trim() : ''
    if (!/^[0-9a-f]{40,64}$/i.test(assembledSha)) {
      await removeAssembly()
      const detail = 'isolated assembly produced no verifiable HEAD'
      const conflict = persistAssemblyFailure(detail)
      if (conflict) return conflict
      return { status: 502, body: { error: 'merge_failed', detail } }
    }

    // The merge is clean. When the base moved since the verification, what would land is a tree
    // nobody verified. With files both sides changed, refresh-on-base verifies it first unless the
    // person chose to integrate it as it is; otherwise it lands with a note. A merge that lands exactly the delivery's own tree is not drift.
    let drift = await readBaseDrift({ db: deps.db, git: deps.git, repositoryPath: deps.project.path, baseBranch: integrationTarget, baseCommit: startingSha, runIds: snap.runIds, heads: toMerge })
    if (drift && toMerge.length === 1) {
      const trees = await Promise.all([assembledSha, toMerge[0]].map((sha) => deps.git.run(['rev-parse', '--verify', `${sha}^{tree}`], deps.project.path)))
      if (trees.every((tree) => tree.code === 0) && trees[0].stdout.trim() === trees[1].stdout.trim()) drift = null
    }
    if (drift?.overlap && !options.mergeUnverified) {
      await removeAssembly()
      if (cleanupWarnings.length > 0) {
        const conflict = casTransition(deps, row, row.decision, { cleanupWarnings })
        if (conflict) return conflict
        finalizeTransition(deps, row.id)
      }
      return { status: 409, body: baseMovedBody(drift) }
    }

    const [finalBranch, finalStatus, finalHead] = await Promise.all([
      deps.git.run(['symbolic-ref', '--quiet', 'HEAD'], targetRepo),
      deps.git.run(['status', '--porcelain'], targetRepo),
      deps.git.run(['rev-parse', '--verify', 'HEAD'], targetRepo),
    ])
    const changedReason = finalBranch.code !== 0 || finalBranch.stdout.trim() !== `refs/heads/${integrationTarget}`
      ? 'wrong_branch'
      : finalStatus.code !== 0
        ? 'status_unavailable'
        : finalHead.code !== 0 || finalHead.stdout.trim() !== startingSha
          ? 'head_changed'
          : null
    if (changedReason) {
      await removeAssembly()
      if (cleanupWarnings.length > 0) {
        const conflict = casTransition(deps, row, row.decision, { cleanupWarnings })
        if (conflict) return conflict
        finalizeTransition(deps, row.id)
      }
      return { status: 409, body: { error: 'merge_local_blocked', reason: changedReason, base: integrationTarget } }
    }

    // The person's uncommitted work that overlaps the delivery is saved as a
    // stash (by commit sha, recorded durably BEFORE the branch moves) so the
    // fast-forward can run; it is re-applied right after.
    let stash: LocalStashRecord | null = null
    const saveStash = async (): Promise<PrDecisionResult | null> => {
      const saved = await saveLocalChanges({ git: deps.git, repo: targetRepo, branch: integrationTarget, deliveryId: row.id, ticketIds: snap.ticketIds })
      if (!saved.ok) {
        return { status: 409, body: { error: 'merge_local_blocked', reason: 'dirty', base: integrationTarget, detail: saved.detail } }
      }
      stash = saved.record
      setPrDeliveryLocalStash(deps.db, row.id, saved.record)
      return null
    }
    const dirty = await listUserDirtyPaths(deps.git, targetRepo)
    if (dirty && dirty.length > 0) {
      const changed = await changedPathsBetween(deps.git, targetRepo, startingSha, assembledSha)
      if (!changed || pathsOverlap(dirty, changed)) {
        const blocked = await saveStash()
        if (blocked) { await removeAssembly(); return blocked }
      }
    }
    const fastForward = () => deps.git.run(['merge', '--ff-only', '--no-overwrite-ignore', assembledSha], targetRepo)
    const refusedByLocalChanges = (r: { stdout: string; stderr: string }) => /would be overwritten|local changes|untracked working tree/i.test(`${r.stderr}\n${r.stdout}`)
    let advanced = await fastForward()
    if (advanced.code !== 0 && !stash && refusedByLocalChanges(advanced) && (dirty === null || dirty.length > 0)) {
      // Git saw an overlap the path comparison did not (e.g. case folding):
      // take the same stash path, then retry once.
      const blocked = await saveStash()
      if (blocked) { await removeAssembly(); return blocked }
      advanced = await fastForward()
    }
    if (advanced.code !== 0) {
      await removeAssembly()
      // The branch did not move: put the saved work straight back.
      let localChanges: Record<string, unknown> | undefined
      const failedStash = stash as LocalStashRecord | null
      if (failedStash) {
        const current: LocalStashRecord = failedStash
        const next = recordAfterRestore(current, await restoreLocalChanges(deps.git, current))
        setPrDeliveryLocalStash(deps.db, row.id, next)
        localChanges = localChangesBody(next)
      }
      if (refusedByLocalChanges(advanced)) {
        return {
          status: 409,
          body: {
            error: 'merge_local_blocked', reason: 'dirty', base: integrationTarget,
            detail: (advanced.stderr.trim() || advanced.stdout.trim()).slice(0, 1200),
            ...(localChanges ? { localChanges } : {}),
          },
        }
      }
      const detail = (advanced.stderr.trim() || advanced.stdout.trim()).split('\n')[0] || `exit ${advanced.code}`
      const conflict = persistAssemblyFailure(`advancing '${integrationTarget}': ${detail}`)
      if (conflict) return conflict
      return { status: 502, body: { error: 'merge_failed', detail: `advancing '${integrationTarget}': ${detail}`, ...(localChanges ? { localChanges } : {}) } }
    }
    const [acceptedBranch, acceptedHead, acceptedBase] = await Promise.all([
      deps.git.run(['symbolic-ref', '--quiet', 'HEAD'], targetRepo),
      deps.git.run(['rev-parse', '--verify', 'HEAD'], targetRepo),
      deps.git.run(['rev-parse', '--verify', `refs/heads/${integrationTarget}`], deps.project.path),
    ])
    if (acceptedBranch.code !== 0 || acceptedBranch.stdout.trim() !== `refs/heads/${integrationTarget}` ||
      acceptedHead.code !== 0 || acceptedHead.stdout.trim().toLowerCase() !== assembledSha.toLowerCase() ||
      acceptedBase.code !== 0 || acceptedBase.stdout.trim().toLowerCase() !== assembledSha.toLowerCase()) {
      // An external checkout/ref edit can race the final preflight. A successful
      // Git exit is insufficient evidence that the authorized base was updated.
      // Preserve the assembled object and all source worktrees/branches for a
      // retry; never roll back the external edit or mark tickets done.
      assemblyRemovalAttempted = true
      safetyArchiveRecorder(deps, row)(assemblyPath)
      const detail = `The integration checkout changed during the final advance. The assembled result is preserved at ${assemblyPath}.`
      cleanupWarnings.push(detail)
      // Never re-apply onto a checkout someone else just moved: the saved
      // work stays recorded (`saved`) for Restore / startup recovery.
      const savedStash = stash as LocalStashRecord | null
      if (savedStash) cleanupWarnings.push(`Your local changes are saved as the stash "${savedStash.name}".`)
      const conflict = casTransition(deps, row, row.decision, { cleanupWarnings, statusCode: 'local_integration_failed', statusDetail: detail })
      if (conflict) return conflict
      finalizeTransition(deps, row.id)
      return { status: 409, body: { error: 'merge_local_blocked', reason: 'head_changed', base: integrationTarget, detail } }
    }
    await removeAssembly()

    // Re-apply the saved work onto the integrated tree. A conflict rolls back
    // only the stash's own paths and KEEPS the stash; Specrails then restores
    // it on its own branch + worktree (the mission is only informed).
    let restoredStash: LocalStashRecord | null = null
    const advancedStash = stash as LocalStashRecord | null
    if (advancedStash) {
      const restore = await restoreLocalChanges(deps.git, advancedStash)
      if (restore.state !== 'blocked') cleanupWarnings.push(...restore.warnings)
      restoredStash = recordAfterRestore(advancedStash, restore)
      setPrDeliveryLocalStash(deps.db, row.id, restoredStash)
    }
    const localChangesNeedAttention = !!restoredStash && (restoredStash.state === 'needs_attention' || restoredStash.state === 'saved')

    // Post-advance sweep: the work now lives on
    // the integration branch, so the launch's worktrees + branches are spent.
    cleanupWarnings.push(...await releaseRailWorktrees({
      db: deps.db,
      git: deps.git,
      repoDir: deps.project.path,
      worktreeIds: releasableWorktreeIds(deps, snap),
      state: 'merged',
      expectedHeadByBranch: durableBranchHeads(snap.branches),
      overlayEvidenceByBranch: durableOverlayCleanupEvidence(snap.branches),
      settlementIgnoredByBranch: durableSettlementIgnoredPaths(snap.branches),
      onSafetyArchive: safetyArchiveRecorder(deps, row),
    }))
    await deleteOwnedBranchesIfUnchanged(deps, row, snap, cleanupWarnings)
    const cleanupIncomplete = cleanupWarnings.length > 0

    // The repository asks for its integration branch to reach origin as well, so a
    // new mission or a collaborator starts from it. The local merge stands either
    // way: a failed push is reported with the command to finish it, never forced.
    const push = deps.pushAfterLocalMerge?.(row.repository_id ?? null) ? await pushIntegrationBranch(deps, integrationTarget) : null
    if (push && !push.ok) cleanupWarnings.push(`Integrated locally, but pushing ${integrationTarget} to origin failed: ${push.detail}. Run \`git push origin ${integrationTarget}\` to publish it.`)

    const conflict = casTransitionWithTicketEffect(deps, row, 'merged', {
      // Local merge is both the human decision (admitted at the lease claim)
      // and the merge itself; first write wins for each instant.
      decidedAt: decisionInstant(row),
      mergedAt: new Date().toISOString(),
      deliveryOutcome: 'delivered',
      statusCode: localChangesNeedAttention ? 'local_changes_attention' : cleanupIncomplete ? 'cleanup_incomplete' : 'merged',
      cleanupWarnings,
    }, {
      deliveryId: row.id,
      ticketIds: snap.ticketIds,
      targetStatus: 'done',
      jiraAction: 'merged',
      prUrl: null,
    })
    if (conflict) return conflict
    applyTerminalTicketEffect(deps, row, 'merged', cleanupWarnings)
    if (drift?.overlap) recordUnverifiedMerge(deps.db, snap.runIds)
    else if (drift) recordBaseMovedMerge(deps.db, snap.runIds)
    finalizeTransition(deps, row.id)
    await sweepMergedChainAncestors(deps, row)
    if (restoredStash?.state === 'needs_attention') handleConflictingRestore(deps, row, restoredStash, integrationTarget)
    return { status: 200, body: { ok: true, decision: 'merged', merged: true, local: true, ...(drift ? drift.overlap ? { unverifiedMerge: true } : { baseMovedMerge: true } : {}), ...(push ? { pushed: push.ok, ...(push.ok ? {} : { pushError: push.detail }) } : {}), ...(restoredStash ? { localChanges: localChangesBody(restoredStash) } : {}) } }
  } finally {
    // Runner exceptions (spawn failures/timeouts) must release the temporary
    // assembly as well. A failed non-force removal leaves a recorded archive.
    await removeAssembly()
  }
}

export type CatchUpResult =
  | { state: 'current' | 'fast_forwarded'; detail: string }
  | { state: 'skipped'; detail: string }

/**
 * Fast-forward the local integration branch to origin's when it only lags
 * behind (no local commits origin lacks). Never forced and never merged: a
 * branch with its own commits, one open in another worktree, or a checkout
 * whose uncommitted changes the fast-forward would overwrite is left as is
 * (`skipped`), and the push after integrating reports it. Fetches first.
 */
export async function catchUpIntegrationBranch(deps: Pick<PrDecisionDeps, 'git' | 'project'>, branch: string): Promise<CatchUpResult> {
  const repo = deps.project.path
  const fetched = await deps.git.run(['-c', 'credential.interactive=never', 'fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], repo)
  if (fetched.code !== 0) return { state: 'skipped', detail: `could not fetch origin/${branch}: ${(fetched.stderr || fetched.stdout).trim().split('\n')[0] || `exit ${fetched.code}`}` }
  const local = (await deps.git.run(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repo)).stdout.trim()
  const remote = (await deps.git.run(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], repo)).stdout.trim()
  if (!local || !remote || local === remote) return { state: 'current', detail: 'up to date with origin' }
  const behindOnly = await deps.git.run(['merge-base', '--is-ancestor', local, remote], repo)
  if (behindOnly.code !== 0) return { state: local && (await deps.git.run(['merge-base', '--is-ancestor', remote, local], repo)).code === 0 ? 'current' : 'skipped', detail: 'has commits origin lacks; integrating on the local branch' }
  // Where is the branch open? Only this project's own checkout may be moved.
  const worktrees = (await deps.git.run(['worktree', 'list', '--porcelain'], repo)).stdout.split('\n\n')
  const holder = worktrees.find((entry) => entry.split('\n').includes(`branch refs/heads/${branch}`))?.split('\n')[0]?.replace(/^worktree /, '')
  const short = remote.slice(0, 9)
  if (!holder) {
    const moved = await deps.git.run(['update-ref', `refs/heads/${branch}`, remote, local], repo)
    return moved.code === 0 ? { state: 'fast_forwarded', detail: `fast-forwarded to origin/${branch} (${short})` } : { state: 'skipped', detail: `could not fast-forward: ${moved.stderr.trim()}` }
  }
  const realpath = (p: string) => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
  if (realpath(holder) !== realpath(repo)) return { state: 'skipped', detail: `open in another worktree (${holder}); not moved` }
  const merged = await deps.git.run(['merge', '--ff-only', '--quiet', remote], repo)
  return merged.code === 0
    ? { state: 'fast_forwarded', detail: `fast-forwarded to origin/${branch} (${short})` }
    : { state: 'skipped', detail: `could not fast-forward the checkout: ${(merged.stderr || merged.stdout).trim().split('\n')[0]}` }
}

/**
 * `git push origin <branch>` after a local merge: a fast-forward of the remote
 * branch only (never forced), without credential prompts. The first line of
 * Git's own message explains a failure (rejected because the remote moved,
 * no remote, authentication).
 */
export async function pushIntegrationBranch(deps: Pick<PrDecisionDeps, 'git' | 'project'>, branch: string): Promise<{ ok: true } | { ok: false; detail: string }> {
  const result = await deps.git.run(['-c', 'credential.interactive=never', 'push', '--porcelain', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], deps.project.path)
  if (result.code === 0) return { ok: true }
  // --porcelain prints the ref's own verdict on stdout ("!\t<src>:<dst>\t[rejected] (fetch first)"),
  // which says why; stderr's "failed to push some refs" does not.
  const refLine = result.stdout.split('\n').find((line) => line.startsWith('!\t'))
  const refReason = refLine?.split('\t').slice(2).join(' ').trim()
  const lines = `${result.stderr}\n${result.stdout}`.split('\n').map((line) => line.trim()).filter((line) => line && !/^(To |Done$)/.test(line))
  const reason = refReason || (lines.find((line) => /fatal|denied|could not|rejected|error/i.test(line)) ?? lines[0] ?? `exit ${result.code}`)
  return { ok: false, detail: reason.slice(0, 300) }
}

/**
 * The reason a merge failed, for the delivery card: Git prints "Auto-merging
 * <file>" before its CONFLICT lines, so the first output line read "Auto-merging
 * src/cart.js" and hid the conflict. Conflicts are named with their files. Pure.
 */
export function mergeFailureDetail(result: { code: number; stdout: string; stderr: string }): string {
  const lines = `${result.stdout}\n${result.stderr}`.split('\n').map((line) => line.trim()).filter(Boolean)
  const files = [...new Set(lines.flatMap((line) => /^CONFLICT \([^)]*\): (?:Merge conflict in )?(.+)$/.exec(line)?.[1] ?? []))]
  if (files.length) return `CONFLICT with the base in ${files.slice(0, 10).join(', ')}${files.length > 10 ? ` +${files.length - 10}` : ''}: resolve the conflict and retry local integration`
  return lines.find((line) => !/^Auto-merging /.test(line)) ?? lines[0] ?? `exit ${result.code}`
}
