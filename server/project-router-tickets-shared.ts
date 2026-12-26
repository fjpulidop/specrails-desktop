// Helpers shared by the ticket route registrars (project-router-tickets-*.ts):
// repository-scope validation at every authoring boundary, ticket-id path
// parameter guards with their historical 400 bodies, how a Spec that could
// not be changed, or that changed, is answered and told, and how it follows its card.
// Pure HTTP glue — no route is registered here except the repository-scope
// middleware, which registerTicketsRoutes installs first.
import type { Request, Response, NextFunction } from 'express'
import { validateTicketRepositoryIds, RepositoryValidationError } from './project-repositories'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { OwnershipError, refuseElsewhere } from './modules/specs/domain/spec-ownership'
import { SpecRecordError, type BoardStatus, type SpecRecord } from './modules/specs/domain/spec-record'
import { SpecChainError } from './modules/specs/domain/spec-chain'
import { SpecNotFoundError, followCard, type SpecChange, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import { readSpecRecord } from './modules/specs/runtime/spec-record-store'
import type { ChangeAuthor } from './modules/specs/domain/spec-history'
import { ToDecideError } from './modules/harness/runtime/agree-service'
import { summaryOf } from './modules/harness/runtime/intent-shown'
import { HarnessFailure } from './modules/harness/runtime/harness-failure'
import { stopByHand, type StopCause } from './modules/harness/runtime/stop-build'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { ProjectContext } from './project-registry'
import type { LocalTicket, SpecRecordUpdatedMessage, TicketUpdatedMessage } from './types'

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

/**
 * A card goes with its Spec: while another computer of the person builds it, here it can only be read.
 * Answers 409 with the computer, and `true`, when that is so. What is attached to a card stays on this
 * computer, so attachments do not ask.
 */
export function refusedElsewhere(projectId: string, ticketId: string, res: Response): boolean {
  try { refuseElsewhere(ownershipOf(projectId), { spec: Number(ticketId) }); return false } catch (error) {
    if (!(error instanceof OwnershipError)) throw error
    res.status(409).json({ error: error.code, detail: error.message, details: error.details })
    return true
  }
}

/**
 * A failure of Specrails itself, as every route of a Spec answers it. `away`: neither did Specrails fail, but what it needed (`of`:
 * an engine, or git) was not there, and `why`. The same can be done later, and the window says so in the person's words.
 */
export function answerHarnessFailure(res: Response, { message, needs }: HarnessFailure): void {
  res.status(502).json({ error: 'specrails_failure', detail: message, ...(needs ? { away: { of: needs.of, why: needs.why } } : {}) })
}

/** Why a Spec could not be read or changed, as every route of its record answers it. */
export function specFailure(res: Response, error: unknown, what: string): void {
  if (error instanceof SpecNotFoundError) { res.status(404).json({ error: 'spec_not_found' }); return }
  if (error instanceof HarnessFailure) { answerHarnessFailure(res, error); return }
  if (error instanceof SpecRecordError || error instanceof SpecChainError) {
    // `needs`: what the person has to decide first, for whoever shows it to ask them.
    res.status(error.code.startsWith('unknown') ? 404 : 409).json({ error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}), ...(error instanceof ToDecideError ? { needs: error.needs } : {}) })
    return
  }
  // Theirs to put right, and nothing was done.
  if (error instanceof Error && (error as { code?: unknown }).code === 'repository_has_no_commits') { res.status(409).json({ error: 'repository_has_no_commits', detail: error.message }); return }
  console.error(`[project-router] spec record ${what} error:`, error)
  res.status(500).json({ error: `Failed to ${what} the spec record` })
}

/** A Spec changed, and maybe its card with it: every window is told. */
export function announceSpec({ broadcast, ticketWatcher, project }: ProjectContext, env: Parameters<typeof summaryOf>[0], { record, ticket, revision, cardChanged }: SpecChange): void {
  const timestamp = new Date().toISOString()
  if (cardChanged) {
    ticketWatcher.notifyDesktopWrite(revision)
    broadcast({ type: 'ticket_updated', ticket: ticket as unknown as LocalTicket, projectId: project.id, timestamp } satisfies TicketUpdatedMessage)
  }
  announceStanding({ broadcast, project }, env, record)
}

/** Nothing of it was written, and it is shown in another way now: every window is told. */
export function announceStanding({ broadcast, project }: Pick<ProjectContext, 'broadcast' | 'project'>, env: Parameters<typeof summaryOf>[0], record: SpecRecord): void {
  broadcast({ type: 'spec_record_updated', projectId: project.id, ticketId: record.id, summary: summaryOf(env, record), timestamp: new Date().toISOString() } satisfies SpecRecordUpdatedMessage)
}

/**
 * A Spec is given up, by its card or in its panel: what is being built for it stops first, as when the person stops it, and
 * nobody goes on working for it. The stop, for whoever gave it up to tell: it is no news of its own when the Spec is discarded.
 */
export function stopFirst({ project }: ProjectContext, env: SpecRecordsEnv, author: ChangeAuthor, id: number, cause?: StopCause): SpecChange | undefined {
  if (readSpecRecord(env.projectHome, id)?.state !== 'building') return undefined
  return stopByHand(author, env, project.id, id, conversationId => { getAgentChatManager()?.abort(conversationId) }, cause)
}
/** What a Spec is when its card is moved there, that only the person decides: said to whoever has to ask them. */
export const ENDS: Partial<Record<BoardStatus, string>> = { done: 'close', cancelled: 'discard' }
/** A card moved by hand takes its Spec with it (`cardMoveFollows`). Whoever moved it tells of the card, with whatever else changed in it. */
export function moveItsSpec(context: ProjectContext, env: SpecRecordsEnv, author: ChangeAuthor, id: number, status: BoardStatus): SpecChange {
  if (status === 'cancelled') stopFirst(context, env, author, id)
  const moved = followCard(author, env, id, status)
  context.broadcast({ type: 'spec_record_updated', projectId: context.project.id, ticketId: id, summary: summaryOf(env, moved.record), timestamp: new Date().toISOString() } satisfies SpecRecordUpdatedMessage)
  return moved
}
