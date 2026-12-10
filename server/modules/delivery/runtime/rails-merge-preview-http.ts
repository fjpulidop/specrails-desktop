// Merge preview of the project's pending deliveries (runtime/merge-preview.ts):
// conflicts with the current base, how far the base moved, and siblings that
// collide. Read-only Git (merge-tree in a scratch object store); results are
// cached by commit sha, so clients simply refetch after `rail.pr_state`,
// job events or `rail.merge_preview`.
import type { Router, Request, Response } from 'express'
import { computeMergePreviews } from './merge-preview'
import { mergeTreeSupported } from './merge-preview-git'
import { defaultGitRunner } from '../../../worktree-manager'
import { readDeliveryBaseDrift } from './delivery-base-drift'
import { getPrDelivery } from './rail-pr-store'
import { projectContextOf } from './rails-http-shared'

export function registerRailMergePreviewRoutes(router: Router): void {
  // GET /rails/merge-preview[?deliveryId=<id>]
  router.get('/merge-preview', async (req: Request, res: Response) => {
    const c = projectContextOf(req)
    const deliveryId = typeof req.query.deliveryId === 'string' && req.query.deliveryId ? req.query.deliveryId : null
    try {
      const [supported, previews] = await Promise.all([
        mergeTreeSupported(),
        computeMergePreviews({ project: c.project, db: c.db }, deliveryId ? { only: new Set([deliveryId]) } : {}),
      ])
      res.json({ supported, previews })
    } catch (err) {
      res.status(500).json({ error: 'merge_preview_failed', detail: err instanceof Error ? err.message : String(err) })
    }
  })

  // GET /rails/base-drift?deliveryId=<id>: the repositories whose integration branch moved since the delivery was verified.
  router.get('/base-drift', async (req: Request, res: Response) => {
    const c = projectContextOf(req)
    const row = typeof req.query.deliveryId === 'string' ? getPrDelivery(c.db, req.query.deliveryId) : undefined
    if (!row) { res.status(404).json({ error: 'delivery_not_found' }); return }
    try {
      res.json({ repositories: await readDeliveryBaseDrift({ db: c.db, git: defaultGitRunner, projectPath: c.project.path, row }) })
    } catch (err) {
      res.status(500).json({ error: 'base_drift_failed', detail: err instanceof Error ? err.message : String(err) })
    }
  })
}
