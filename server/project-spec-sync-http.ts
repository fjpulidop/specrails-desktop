/**
 * The living spec of an Intent over HTTP (the app's card and the MCP read it here):
 * where its OpenSpec change stands, and a sync on request. The rules live in
 * project-context-delegation (`createSpecSync`).
 */
import type { Request, Router } from 'express'
import type { ProjectSpecSync } from './project-context-delegation'

const FLOW_ID = /^[A-Za-z0-9_-]{1,64}$/
const detail = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2000)

export function registerSpecSyncHttp(router: Router, specSync: (req: Request) => ProjectSpecSync | undefined): void {
  const resolve = (req: Request): { sync: ProjectSpecSync; flowId: string } | { status: number; error: string } => {
    const sync = specSync(req)
    if (!sync) return { status: 409, error: 'feature_unavailable' }
    const flowId = String(req.params.flowId)
    return FLOW_ID.test(flowId) ? { sync, flowId } : { status: 400, error: 'invalid_input' }
  }
  router.get('/:projectId/flow/:flowId/spec', async (req, res) => {
    const target = resolve(req)
    if ('error' in target) { res.status(target.status).json({ error: target.error }); return }
    try { res.json({ spec: await target.sync.status(target.flowId) }) } catch (error) { res.status(500).json({ error: 'spec_status_failed', detail: detail(error) }) }
  })
  // Asked for by the person or the agent: starts with the scribe off and right after another sync.
  router.post('/:projectId/flow/:flowId/spec-sync', async (req, res) => {
    const target = resolve(req)
    if ('error' in target) { res.status(target.status).json({ error: target.error }); return }
    try {
      const started = await target.sync.sync(target.flowId)
      res.json({ ...started, spec: await target.sync.status(target.flowId) })
    } catch (error) {
      // The delegation service refused the step (no slot, Core unavailable): a conflict the caller can read.
      const code = (error as { code?: unknown } | null)?.code
      res.status(typeof code === 'string' ? 409 : 500).json({ error: typeof code === 'string' ? code : 'spec_sync_failed', detail: detail(error) })
    }
  })
}
