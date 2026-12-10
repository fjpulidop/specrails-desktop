/**
 * Base drift of a delivery about to be integrated locally: the integration branch holds work the
 * delivery's verification never saw, so the merged tree is not the tree that was verified.
 *
 * What it costs depends on the files. When the base changed files this delivery changes too (or
 * that cannot be told), `merge-local` refuses. When it changed only others, the merge goes ahead
 * and the run keeps the note `baseMovedMerge`: visible, and still a clean delivery. A base that moved without any content
 * of its own (the merge commit of the delivery this one is stacked on) is not drift, and neither
 * is one under a delivery whose run recorded no passing verification: nothing verified is lost.
 *
 * The refusal's reason is `base_moved`; the answer is `refresh-on-base` (the
 * merged candidate is verified in the run's own worktree) or the person's explicit
 * `mergeUnverified`, recorded on the run as `unverified_merge`.
 */
import type { DbInstance } from '../../../db'
import type { GitRunner } from '../../../worktree-manager'
import { readRunEvidence, recordRunEvidence } from '../../loops/runtime/loop-run-evidence'
import { addLoopRunEvidenceFlags } from '../../loops/runtime/loop-runs-store'
import { changedPathsBetween, pathsOverlap } from './local-stash'

const SHA = /^[0-9a-f]{40,64}$/i
const FILE_CAP = 20

export interface BaseDrift {
  baseBranch: string
  baseCommit: string
  deliveryCommit: string
  /** Commits of the base the delivery does not contain; null when Git could not count them. */
  commits: number | null
  baseFileCount: number
  /** The delivery's own files the base changed too (at most 20), and how many there are. */
  overlappingFiles: string[]
  overlapCount: number
  /** False: the base moved only in files this delivery does not touch, so the merge goes ahead with a note. */
  overlap: boolean
}

const verifiedRuns = (db: DbInstance, runIds: readonly string[]): string[] => runIds.filter((runId) => {
  const evidence = readRunEvidence(db, runId)
  return evidence?.success === true && evidence.verified === true
})

export async function readBaseDrift(input: {
  db: DbInstance
  git: GitRunner
  repositoryPath: string
  baseBranch: string
  /** The exact base commit the merge starts from; default: the local branch. */
  baseCommit?: string
  runIds: readonly string[]
  /** The commits the merge brings in. */
  heads: readonly string[]
}): Promise<BaseDrift | null> {
  if (!verifiedRuns(input.db, input.runIds).length) return null
  const run = (args: string[]) => input.git.run(args, input.repositoryPath)
  const commit = async (ref: string): Promise<string | null> => {
    const result = await run(['rev-parse', '--verify', '--quiet', ref])
    const sha = result.code === 0 ? result.stdout.trim() : ''
    return SHA.test(sha) ? sha : null
  }
  const base = input.baseCommit ?? await commit(`refs/heads/${input.baseBranch}^{commit}`)
  if (!base) return null
  let found: BaseDrift | null = null
  for (const head of input.heads) {
    const [current, integrated, common] = await Promise.all([
      run(['merge-base', '--is-ancestor', base, head]), run(['merge-base', '--is-ancestor', head, base]), run(['merge-base', base, head]),
    ])
    const fork = common.code === 0 ? common.stdout.trim().split('\n')[0]! : ''
    if (current.code === 0 || integrated.code === 0 || !SHA.test(fork)) continue
    const [baseTree, forkTree] = await Promise.all([commit(`${base}^{tree}`), commit(`${fork}^{tree}`)])
    if (baseTree && baseTree === forkTree) continue
    const [baseFiles, files, ahead] = await Promise.all([
      changedPathsBetween(input.git, input.repositoryPath, fork, base), changedPathsBetween(input.git, input.repositoryPath, fork, head),
      run(['rev-list', '--count', `${head}..${base}`]),
    ])
    const overlapping = (baseFiles ?? []).filter((file) => pathsOverlap([file], files ?? []))
    const commits = ahead.code === 0 ? Number(ahead.stdout.trim()) : Number.NaN
    const drift: BaseDrift = {
      baseBranch: input.baseBranch, baseCommit: base, deliveryCommit: head, commits: Number.isSafeInteger(commits) ? commits : null,
      baseFileCount: baseFiles?.length ?? 0, overlappingFiles: overlapping.slice(0, FILE_CAP), overlapCount: overlapping.length,
      // Unreadable file lists never read as "no overlap".
      overlap: overlapping.length > 0 || baseFiles === null || files === null,
    }
    // Several branches: the one that overlaps decides.
    if (drift.overlap) return drift
    found ??= drift
  }
  return found
}

/** Why an overlapping drift refuses the merge. */
export function baseDriftDetail(drift: BaseDrift): string {
  const moved = `${drift.baseBranch} moved since this change was verified${drift.commits ? ` (${drift.commits} ${drift.commits === 1 ? 'commit' : 'commits'})` : ''}. `
  const where = drift.overlapCount
    ? `It also changes ${drift.overlapCount} of this change's files (${drift.overlappingFiles.slice(0, 5).join(', ')}${drift.overlapCount > 5 ? ', …' : ''}). `
    : 'Whether it changes this change\'s files could not be read. '
  return `${moved}${where}Update the delivery from its base to verify the combined result, or integrate it as it is: that is recorded as an unverified merge.`
}

/** The 409 body of a merge refused on drift, with the two ways on. */
export function baseMovedBody(drift: BaseDrift, repositories?: ReadonlyArray<{ repositoryId: string; drift: BaseDrift }>): Record<string, unknown> {
  return {
    error: 'merge_local_blocked', reason: 'base_moved', base: drift.baseBranch,
    detail: (repositories ?? []).length > 1 ? repositories!.map((entry) => baseDriftDetail(entry.drift)).join(' ') : baseDriftDetail(drift),
    drift, ...(repositories ? { repositories } : {}),
    options: [{ action: 'refresh-on-base', recommended: true }, { action: 'merge-local', mergeUnverified: true }],
  }
}

/** The person integrated on a moved base without verifying the result: the delivery is never counted clean. */
export function recordUnverifiedMerge(db: DbInstance, runIds: readonly string[]): void {
  for (const runId of verifiedRuns(db, runIds)) addLoopRunEvidenceFlags(db, runId, ['unverified_merge'])
}

/** Integrated on a base that moved only in files the delivery does not touch: a note on the run, not a relaxation. */
export function recordBaseMovedMerge(db: DbInstance, runIds: readonly string[]): void {
  for (const runId of verifiedRuns(db, runIds)) {
    const evidence = readRunEvidence(db, runId)
    if (evidence) recordRunEvidence(db, runId, { ...evidence, baseMovedMerge: true })
  }
}
