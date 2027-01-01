import { Router } from 'express'
import { createScheduleRouter } from '../../../../modules/schedule/adapters/http'
import type { World } from '../../../../modules/schedule/__fixtures__/world'

/** The schedule of another computer as Cloud brings it: its own routes, and after a change how everything is there. */
export interface OtherComputer { world: World; /** What was asked of it. */ asked: string[]; /** Why it does not answer. */ no: { code: string; error: string } | null; router: Router }
export const PC = { id: 'c-pc', name: 'PC' }
export function otherComputer(world: World): OtherComputer {
  const router = Router(), own = Router().use(createScheduleRouter(world.schedule)), at = `/cloud/computers/${PC.id}/schedule`, self: OtherComputer = { world, asked: [], no: null, router }
  router.get('/cloud', (_req, res) => { res.json({ cloud: { enabled: true, session: 'in', computers: [{ id: 'c-mac', name: 'Mac', here: true, state: 'approved' }, { ...PC, state: 'approved' }, { id: 'c-ph', name: 'Phone', phone: true, state: 'approved' }] } }) })
  for (const [method, path] of [['put', '/settings'], ['post', '/retry']] as const) router[method](`${at}${path}`, (req, res) => { self.asked.push(`${method.toUpperCase()} ${path} ${JSON.stringify(req.body)}`); res.json({ answer: {}, view: world.schedule.view() }) })
  router.use(at, (req, res, next) => {
    self.asked.push(`${req.method} ${req.path}`)
    if (self.no) { res.status(409).json(self.no); return }
    const isChange = req.method !== 'GET' && req.path !== '/preview', json = res.json.bind(res)
    res.json = body => json(res.statusCode >= 400 ? body : { answer: body, ...(isChange ? { view: world.schedule.view() } : {}) })
    next()
  }, own)
  return self
}
