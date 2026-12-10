/** Base drift of a whole delivery: one entry per repository it would be integrated into (see base-drift.ts). */
import type { DbInstance } from '../../../db'
import type { GitRunner } from '../../../worktree-manager'
import { deliveryIntegrationTarget } from '../adapters/decisions/metadata'
import { readBaseDrift, type BaseDrift } from './base-drift'
import { listRepositoryDeliveries } from './multi-repo-execution'
import { readExecutionManifest } from './multi-repo-execution-store'
import { toPrDeliverySnapshot, type RailPrDeliveryRow } from './rail-pr-store'

export interface RepositoryBaseDrift { repositoryId: string | null; drift: BaseDrift }

/** Decisions that can still be integrated locally (a pull request merges on GitHub). */
const INTEGRABLE = new Set(['on_review', 'pr_failed', 'pr_draft'])

export async function readDeliveryBaseDrift(input: { db: DbInstance; git: GitRunner; projectPath: string; row: RailPrDeliveryRow; repositoryId?: string }): Promise<RepositoryBaseDrift[]> {
  const { db, git, row } = input
  const manifest = readExecutionManifest(row.execution_manifest)
  const children = row.parent_delivery_id ? [] : listRepositoryDeliveries(db, row.id)
  const targets = children.length
    ? children.filter((child) => !input.repositoryId || child.repository_id === input.repositoryId).map((child) => ({
      row: child, path: child.repository_path,
      base: manifest?.repositories.find((repo) => repo.repositoryId === child.repository_id)?.integrationBranch ?? child.base_branch,
    }))
    : [{ row, path: input.projectPath, base: deliveryIntegrationTarget(db, row) }]
  const found: RepositoryBaseDrift[] = []
  for (const target of targets) {
    if (!target.path || !INTEGRABLE.has(target.row.decision) || target.row.pr_url) continue
    const snap = toPrDeliverySnapshot(target.row)
    const heads = target.row.delivery_sha ? [target.row.delivery_sha] : snap.branches.flatMap((unit) => unit.succeeded && unit.finalSha ? [unit.finalSha] : [])
    const drift = await readBaseDrift({ db, git, repositoryPath: target.path, baseBranch: target.base, runIds: snap.runIds, heads })
    if (drift) found.push({ repositoryId: target.row.repository_id ?? null, drift })
  }
  return found
}
