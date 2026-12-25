// The history of a Spec: what changed in it, what it said each time, and bringing one of those versions
// back. Reading is for everybody who can read the Spec. Bringing back, forgetting and clearing are the
// person's: who asks is read from the request (`changeAuthor`), never from what it says.

import type { Request, Response } from 'express'
import { changeAuthor } from './caller'
import { projectHomeDir } from './install-config-path'
import { getLinkByLocalId } from './jira/jira-db'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { bringBack, bringBackPreview, type BringBackPreview } from './modules/harness/runtime/bring-back-service'
import type { DefinitionField } from './modules/specs/domain/spec-history'
import { SpecRecordError } from './modules/specs/domain/spec-record'
import type { SpecHistory } from './modules/specs/runtime/spec-history'
import { specHistoryOf } from './modules/specs/runtime/spec-history-binding'
import { SpecNotFoundError, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { buildableRepositoriesOf } from './project-router-tickets-build'
import { announceSpec, refusedElsewhere, requireTicketIdParam, specFailure } from './project-router-tickets-shared'
import { specStateEffects } from './spec-state-effects'
import type { LocalTicket, SpecHistoryChangedMessage, TicketCreatedMessage, TicketUpdatedMessage } from './types'

const MOST_LINES = 200

export function registerTicketHistoryRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, ticketPath } = deps
  const envOf = (req: Request): SpecRecordsEnv => ({ projectHome: projectHomeDir(ctx(req).project.slug), ticketStorePath: ticketPath(req), onStateMoved: specStateEffects(ctx(req)), ownership: ownershipOf(ctx(req).project.id), repositories: () => buildableRepositoriesOf(ctx(req).project) })
  const historyOf = (req: Request): SpecHistory => {
    const history = specHistoryOf(ticketPath(req))
    if (!history) throw new Error('The project has no history open')
    return history
  }
  /** What of a change is written to the Jira issue of the card, as when the person edits it: the text of an Intent never was. */
  const forJira = (way: BringBackPreview['way'], changes: readonly DefinitionField[]): DefinitionField[] => {
    const told: DefinitionField[] = way === 'card' ? ['title', 'description', 'priority', 'labels'] : way === 'intent' ? ['priority', 'labels'] : []
    return changes.filter(field => told.includes(field))
  }
  const isLinked = (req: Request, id: number): boolean => {
    const { jiraSyncManager, db } = ctx(req), link = jiraSyncManager?.isActive() ? getLinkByLocalId(db, id) : null
    return !!link && !link.tombstoned
  }
  /** Taking something out of a history cannot be undone: only the person at a computer does it. */
  const refusedToThem = (req: Request, res: Response): boolean => {
    const { actor, via } = changeAuthor(req)
    if (actor === 'person' && (via === 'app' || via === 'mcp')) return false
    specFailure(res, new SpecRecordError('person-only', 'Only the person, at the computer, takes something out of a history.'), 'forget')
    return true
  }
  const told = (req: Request, id: number): void => { ctx(req).broadcast({ type: 'spec_history_changed', projectId: ctx(req).project.id, ticketId: id, timestamp: new Date().toISOString() } satisfies SpecHistoryChangedMessage) }

  // GET /:projectId/tickets/:id/history?limit&after: what changed, newest first. `unexplained`: it was changed by something that writes no history.
  router.get('/:projectId/tickets/:id/history', (req: Request, res: Response) => {
    const id = requireTicketIdParam(req, res)
    if (id === null) return
    try {
      const limit = Number(req.query.limit), { after } = req.query
      const view = historyOf(req).view(Number(id), { limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, MOST_LINES) : 50, ...(typeof after === 'string' && after ? { after } : {}) })
      if (!view) throw new SpecNotFoundError(Number(id))
      res.json(view)
    } catch (error) { specFailure(res, error, 'read the history of') }
  })
  // GET /:projectId/tickets/:id/history/:change?asNew=1: what the Spec said then, and what would come out of bringing it back
  // (or, `asNew`, of a new Intent). Nothing is written.
  router.get('/:projectId/tickets/:id/history/:change', (req: Request, res: Response) => {
    const id = requireTicketIdParam(req, res)
    if (id === null) return
    try {
      const preview = bringBackPreview(envOf(req), historyOf(req), Number(id), String(req.params.change), req.query.asNew === '1')
      res.json({ ...preview, jira: isLinked(req, Number(id)) ? forJira(preview.way, preview.changes) : [] })
    } catch (error) { specFailure(res, error, 'read a version of') }
  })
  // POST /:projectId/tickets/:id/history/:change/bring-back { expect, asNew? }: the person has it back. `expect`: the mark of the
  // preview, so that what is brought back is what was shown.
  router.post('/:projectId/tickets/:id/history/:change/bring-back', (req: Request, res: Response) => {
    const id = requireTicketIdParam(req, res)
    if (id === null) return
    const { expect, asNew } = (req.body ?? {}) as { expect?: unknown; asNew?: unknown }
    if (typeof expect !== 'string' || !expect) { res.status(400).json({ error: 'expect is the mark of the preview' }); return }
    try {
      const context = ctx(req), linked = isLinked(req, Number(id))
      const { way, ticket, record, revision, changes } = bringBack(changeAuthor(req), envOf(req), historyOf(req), Number(id), String(req.params.change), expect, asNew === true)
      const timestamp = new Date().toISOString(), card = ticket as unknown as LocalTicket
      if (way === 'new') { context.ticketWatcher.notifyDesktopWrite(revision); context.broadcast({ type: 'ticket_created', ticket: card, projectId: context.project.id, timestamp } satisfies TicketCreatedMessage) }
      if (record) announceSpec(context, envOf(req), { record, ticket, revision, cardChanged: way !== 'new' })
      else { context.ticketWatcher.notifyDesktopWrite(revision); context.broadcast({ type: 'ticket_updated', ticket: card, projectId: context.project.id, timestamp } satisfies TicketUpdatedMessage) }
      const sent = linked ? forJira(way, changes) : []
      try {
        if (sent.length) context.jiraSyncManager?.onSpecEdited(ticket.id, Object.fromEntries(sent.map(field => [field, ticket[field as 'title' | 'description' | 'priority' | 'labels']])))
      } catch (error) { console.error('[project-router] jira write-back enqueue failed:', error) }
      res.status(way === 'new' ? 201 : 200).json({ way, id: ticket.id, changes, jira: sent })
    } catch (error) { specFailure(res, error, 'bring back a version of') }
  })
  // POST /:projectId/tickets/:id/history/:change/forget: what it said then is taken out, here and on the computers that hear of it.
  router.post('/:projectId/tickets/:id/history/:change/forget', (req: Request, res: Response) => {
    const id = requireTicketIdParam(req, res)
    if (id === null || refusedToThem(req, res) || refusedElsewhere(ctx(req).project.id, id, res)) return
    try {
      if (!historyOf(req).forget(Number(id), String(req.params.change))) throw new SpecRecordError('unknown-version', 'What the Spec said then is not kept here.')
      told(req, Number(id))
      res.json({ forgotten: true })
    } catch (error) { specFailure(res, error, 'forget a version of') }
  })
  // DELETE /:projectId/tickets/:id/history: all of it goes. The Spec stays as it is.
  router.delete('/:projectId/tickets/:id/history', (req: Request, res: Response) => {
    const id = requireTicketIdParam(req, res)
    if (id === null || refusedToThem(req, res) || refusedElsewhere(ctx(req).project.id, id, res)) return
    try {
      const history = historyOf(req)
      if (!history.now(Number(id))) throw new SpecNotFoundError(Number(id))
      history.clear(Number(id), changeAuthor(req))
      told(req, Number(id))
      res.json({ cleared: true })
    } catch (error) { specFailure(res, error, 'clear the history of') }
  })
}
