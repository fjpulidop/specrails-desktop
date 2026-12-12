/**
 * `GET /api/user-environment[?projectId=]`: what Specrails sessions honour of
 * the person's own provider setup, per provider (counts and names only).
 * `PATCH /api/user-environment` `{ carry }`: the one app setting. Mounted in
 * the desktop `/api` group (before `/api/projects`).
 */
import { Router, type Request, type Response } from 'express'
import { UserEnvironmentSettingError, type UserEnvironmentSetting, type UserEnvironmentView } from '../domain'

export interface UserEnvironmentRouterDeps {
  view(projectId: string | null): Promise<UserEnvironmentView>
  /** False for an unknown project. */
  knownProject(projectId: string): boolean
  save(patch: unknown): UserEnvironmentSetting
}

export function createUserEnvironmentRouter(deps: UserEnvironmentRouterDeps): Router {
  const router = Router()
  router.get('/user-environment', async (req: Request, res: Response) => {
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId.trim() ? req.query.projectId.trim() : null
    if (projectId && !deps.knownProject(projectId)) { res.status(404).json({ error: 'Unknown project' }); return }
    try {
      res.json(await deps.view(projectId))
    } catch (error) {
      res.status(500).json({ error: `Could not read your provider setup: ${(error as Error).message}` })
    }
  })
  router.patch('/user-environment', async (req: Request, res: Response) => {
    try {
      deps.save(req.body)
    } catch (error) {
      if (error instanceof UserEnvironmentSettingError) { res.status(400).json({ error: error.message }); return }
      throw error
    }
    res.json(await deps.view(null))
  })
  return router
}
