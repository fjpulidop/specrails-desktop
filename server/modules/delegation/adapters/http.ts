import type { Request, Response, Router } from 'express'
import { DelegationError, parseStrategy, type ParentRef } from '../domain'
import type { DelegationService } from '../application'

/**
 * Inbound adapter, mounted under `/api/projects/:projectId` by the project
 * router: the steps of a parent or a mission (the plan card reads them), one
 * step, and the orchestrator's actions (the in-app agent reaches the same use
 * cases through `specrails_mission`).
 */

const ID = /^[A-Za-z0-9_-]{1,64}$/

function fail(res: Response, error: unknown): void {
  if (error instanceof DelegationError) { res.status(error.status).json({ error: error.code, detail: error.message, ...(error.details ?? {}) }); return }
  console.error('[delegation] request failed:', error)
  res.status(500).json({ error: 'delegation_failed', detail: error instanceof Error ? error.message : String(error) })
}

function parentOf(query: Record<string, unknown>): ParentRef | null {
  const kind = query.parentKind, id = typeof query.parentId === 'string' ? query.parentId : ''
  if (!ID.test(id)) return null
  if (kind === 'intent') return { kind: 'intent', flowId: id }
  if (kind === 'run') return { kind: 'run', runId: id }
  return null
}

export function registerDelegationHttp(router: Router, serviceForRequest: (request: Request) => DelegationService | undefined): void {
  const withService = (handler: (service: DelegationService, req: Request, res: Response) => Promise<void> | void) =>
    async (req: Request, res: Response): Promise<void> => {
      const service = serviceForRequest(req)
      if (!service) { res.status(409).json({ error: 'feature_unavailable', detail: 'Delegated steps are not available in this project' }); return }
      try { await handler(service, req, res) } catch (error) { fail(res, error) }
    }
  const stepId = (req: Request): string => {
    const id = String(req.params.stepId ?? '')
    if (!ID.test(id)) throw new DelegationError('invalid_input', 'Invalid step id', 400)
    return id
  }

  router.get('/:projectId/delegated-steps', withService((service, req, res) => {
    const query = req.query as Record<string, unknown>
    const parent = parentOf(query)
    const conversationId = typeof query.conversationId === 'string' && ID.test(query.conversationId) ? query.conversationId : undefined
    if (!parent && !conversationId && (query.parentKind !== undefined || query.conversationId !== undefined)) throw new DelegationError('invalid_input', 'Name a parent (parentKind + parentId) or a conversationId', 400)
    const steps = service.list({ ...(parent ? { parent } : {}), ...(conversationId ? { conversationId } : {}) })
    res.json({ steps: steps.map((step) => service.view(step)) })
  }))

  router.get('/:projectId/delegated-steps/:stepId', withService((service, req, res) => {
    res.json({ step: service.view(service.get(stepId(req))) })
  }))

  router.post('/:projectId/delegated-steps/:stepId/integrate', withService(async (service, req, res) => {
    const step = await service.integrate(stepId(req), parseStrategy((req.body as Record<string, unknown> | undefined)?.strategy))
    res.json({ step: service.view(step) })
  }))

  router.post('/:projectId/delegated-steps/:stepId/retry', withService(async (service, req, res) => {
    const budget = (req.body as Record<string, unknown> | undefined)?.budgetUsd
    if (budget !== undefined && budget !== null && typeof budget !== 'number') throw new DelegationError('invalid_input', 'budgetUsd must be a number', 400)
    const step = await service.retry(stepId(req), { budgetUsd: (budget as number | null | undefined) ?? null })
    res.json({ step: service.view(step) })
  }))

  router.post('/:projectId/delegated-steps/:stepId/stop', withService(async (service, req, res) => {
    const step = await service.stop(stepId(req))
    res.json({ step: service.view(step) })
  }))
}
