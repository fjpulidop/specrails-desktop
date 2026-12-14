/**
 * The living spec of an Intent over HTTP (the app's card and the MCP read it here):
 * where its OpenSpec change and its pre-hand-off checks stand, a sync or a pre-hand-off on
 * request, and the notes handed to the agent. The rules live in
 * project-context-delegation (`createSpecSync`).
 */
import type { Request, Response, Router } from 'express'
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
    // `fresh=1`: also compare the working tree with the one the last pre-hand-off checked.
    try { res.json({ spec: await target.sync.status(target.flowId, { fresh: req.query.fresh === '1' }) }) } catch (error) { res.status(500).json({ error: 'spec_status_failed', detail: detail(error) }) }
  })
  const starter = (run: (sync: ProjectSpecSync, flowId: string) => ReturnType<ProjectSpecSync['sync']>, failure: string) => async (req: Request, res: Response) => {
    const target = resolve(req)
    if ('error' in target) { res.status(target.status).json({ error: target.error }); return }
    try {
      const started = await run(target.sync, target.flowId)
      res.json({ ...started, spec: await target.sync.status(target.flowId) })
    } catch (error) {
      // The delegation service refused the step (no slot, Core unavailable): a conflict the caller can read.
      const code = (error as { code?: unknown } | null)?.code
      res.status(typeof code === 'string' ? 409 : 500).json({ error: typeof code === 'string' ? code : failure, detail: detail(error) })
    }
  }
  // Bring the OpenSpec change up to date now.
  router.post('/:projectId/flow/:flowId/spec-sync', starter((sync, flowId) => sync.sync(flowId), 'spec_sync_failed'))
  // Run the checks the hand-off runs, on the work as it is (and sync the spec first when Specrails keeps it).
  router.post('/:projectId/flow/:flowId/pre-hand-off', starter((sync, flowId) => sync.check(flowId), 'pre_hand_off_failed'))
  // Hand the notes (what the checks said, what the spec still misses) to the Intent's agent.
  router.post('/:projectId/flow/:flowId/spec/tell-agent', async (req, res) => {
    const target = resolve(req)
    if ('error' in target) { res.status(target.status).json({ error: target.error }); return }
    try { res.json(await target.sync.tellAgent(target.flowId)) } catch (error) { res.status(500).json({ error: 'tell_agent_failed', detail: detail(error) }) }
  })
}
