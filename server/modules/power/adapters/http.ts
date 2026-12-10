import type { Router } from 'express'
import type { PowerController } from '../application'

/**
 * App-level route (mounted under /api):
 *   GET /power   what keeps this machine awake right now, who asks for it and what the person can count on
 * The setting itself (`keepAwake`) is read and written through /api/settings.
 */
export function registerPowerRoutes(router: Router, deps: { power: PowerController }): void {
  router.get('/power', (_req, res) => {
    res.json(deps.power.status())
  })
}
