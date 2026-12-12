/**
 * `/api/agent/conversations/:id/roles`: a mission's effective helpers and its
 * own override ("use the mission model for everything", per-role choices).
 * Mounted next to the agent chat router; the composition binds the reads.
 */
import { Router, type Request, type Response } from 'express'
import { RoleSettingsValidationError, parseMissionRoleRouting, type MissionRoleRouting } from '../../../shared/agent-role-settings'
import type { ResolvedAgentRoles } from '../domain'

export interface AgentRolesRouterDeps {
  /** Effective helpers and the stored override of a conversation; null when it does not exist. */
  read(conversationId: string): { resolved: ResolvedAgentRoles; override: MissionRoleRouting | null } | null
  /** Store (null clears) a conversation's override; false when it does not exist. */
  save(conversationId: string, override: MissionRoleRouting | null): boolean
}

export function createAgentRolesRouter(deps: AgentRolesRouterDeps): Router {
  const router = Router()
  const payload = (id: string) => {
    const read = deps.read(id)
    return read ? { roles: read.resolved, roleRouting: read.override } : null
  }
  router.get('/conversations/:id/roles', (req: Request, res: Response) => {
    const body = payload(String(req.params.id))
    if (!body) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json(body)
  })
  router.patch('/conversations/:id/roles', (req: Request, res: Response) => {
    const id = String(req.params.id)
    const raw = (req.body ?? {}) as Record<string, unknown>
    if (!('roleRouting' in raw)) { res.status(400).json({ error: 'roleRouting is required (an object, or null to clear)' }); return }
    let override: MissionRoleRouting | null
    try {
      override = parseMissionRoleRouting(raw.roleRouting)
    } catch (error) {
      if (error instanceof RoleSettingsValidationError) { res.status(400).json({ error: error.message }); return }
      throw error
    }
    if (!deps.save(id, override)) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json(payload(id))
  })
  return router
}
