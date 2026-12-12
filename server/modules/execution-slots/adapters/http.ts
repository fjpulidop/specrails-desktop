/**
 * GET  /api/execution-slots          the declared classes with their live holders and queue
 *                                    (`?projectId=` narrows to the classes that project declares)
 * POST /api/execution-slots/release  `{ mode: 'stale' }` or `{ mode: 'force', class, slot, pid }`,
 *                                    with `confirmed: true`; without it the answer is 409 and a preview
 *                                    (`preview: true` answers the preview alone, 200)
 */
import type { Router } from 'express'
import { SlotReleaseError, parseSlotReleaseRequest } from '../domain'
import { executionSlots } from '../runtime/binding'

const STATUS: Record<SlotReleaseError['code'], number> = {
  invalid_input: 400,
  not_found: 404,
  changed: 409,
  confirmation_required: 409,
  unavailable: 503,
}

export function registerExecutionSlotsRoutes(router: Router): void {
  router.get('/execution-slots', (req, res) => {
    const service = executionSlots()
    if (!service) { res.json({ available: false, classes: [] }); return }
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null
    try {
      res.json(service.snapshot(projectId))
    } catch (error) {
      console.error('[execution-slots] status error:', error)
      res.status(500).json({ error: 'Failed to read execution slots' })
    }
  })

  router.post('/execution-slots/release', async (req, res) => {
    const service = executionSlots()
    if (!service) { res.status(503).json({ error: 'Execution slots are not available', code: 'unavailable' }); return }
    try {
      const request = parseSlotReleaseRequest(req.body)
      if ((req.body as { preview?: unknown } | undefined)?.preview === true) { res.json({ preview: service.preview(request) }); return }
      if (!request.confirmed) {
        res.status(409).json({ error: 'Confirm the release first (confirmed: true)', code: 'confirmation_required', preview: service.preview(request) })
        return
      }
      res.json({ ok: true, result: await service.release(request) })
    } catch (error) {
      if (error instanceof SlotReleaseError) { res.status(STATUS[error.code]).json({ error: error.message, code: error.code }); return }
      console.error('[execution-slots] release error:', error)
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to release execution slots' })
    }
  })
}
