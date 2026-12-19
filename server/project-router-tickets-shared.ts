// Helpers shared by the ticket route registrars (project-router-tickets-*.ts):
// repository-scope validation at every authoring boundary and ticket-id path
// parameter guards with their historical 400 bodies. Pure HTTP glue — no route
// is registered here except the repository-scope middleware, which
// registerTicketsRoutes installs first.
import type { Request, Response, NextFunction } from 'express'
import { validateTicketRepositoryIds, RepositoryValidationError } from './project-repositories'
import type { ProjectRoutesDeps } from './project-router-helpers'


/** Paths whose request body may carry `repositoryIds` (validated before any write). */
const REPOSITORY_SCOPED_POSTS = ['/:projectId/tickets']

/**
 * Install the repository-scope middleware. Must run before any ticket handler
 * so an invalid scope is rejected before writes, uploads or AI start; the
 * validated ids are left in `res.locals.repositoryIds`.
 */
export function registerRepositoryScopeValidation(deps: ProjectRoutesDeps): void {
  const { router, ctx } = deps
  // Validate scope at every authoring boundary before writes, uploads or AI.
  const validateRepositoryScope = (req: Request, res: Response, next: NextFunction): void => {
    try {
      res.locals.repositoryIds = validateTicketRepositoryIds(ctx(req).project, req.body?.repositoryIds)
      next()
    } catch (err) {
      if (err instanceof RepositoryValidationError) res.status(err.status).json({ error: err.message, code: err.code })
      else next(err)
    }
  }
  router.post(REPOSITORY_SCOPED_POSTS, validateRepositoryScope)
  router.patch('/:projectId/tickets/:id', validateRepositoryScope)
}

/**
 * Bind the save-time repository scope resolver. Returns the fields to spread
 * into a persisted ticket (`{}` when the request carried no scope).
 */
export function createRepositoryScope(ctx: ProjectRoutesDeps['ctx']): (req: Request, res: Response) => { repositoryIds?: string[] } {
  return (req: Request, res: Response): { repositoryIds?: string[] } => {
    // Generation can outlive a membership change; validate again when saving.
    const ids = validateTicketRepositoryIds(ctx(req).project, res.locals.repositoryIds)
    return ids === undefined ? {} : { repositoryIds: ids }
  }
}

/**
 * Strict `:id` guard: digits only. Responds 400 `Invalid ticket ID` and
 * returns null when the parameter is not a numeric ticket id.
 */
export function requireTicketIdParam(req: Request, res: Response): string | null {
  const ticketId = req.params.id as string
  if (!/^\d+$/.test(ticketId)) { res.status(400).json({ error: 'Invalid ticket ID' }); return null }
  return ticketId
}

/**
 * Lenient `:id` guard used by the structured AI actions (parseInt semantics,
 * lowercase `invalid ticket id` body — both are part of the wire contract).
 */
export function requireParsedTicketIdParam(req: Request, res: Response): number | null {
  const ticketId = Number.parseInt(String(req.params.id ?? ''), 10)
  if (!Number.isFinite(ticketId)) {
    res.status(400).json({ error: 'invalid ticket id' }); return null
  }
  return ticketId
}
