/**
 * `GET /api/global-plugins/tapflow` (status), `POST …/install` (opens the installer terminal and returns
 * its session id), `POST …/activate`, `POST …/deactivate`, `POST …/uninstall`. Mounted by
 * `server/global-plugins-router.ts`.
 */
import type { Request, Response, Router } from 'express'
import type { TapflowPlugin } from '../application'
import { validDeviceTarget, type createDeviceWindows } from './device-window'

export function registerTapflowRoutes(router: Router, tapflow: TapflowPlugin, deviceWindows?: () => ReturnType<typeof createDeviceWindows>): void {
  // Device windows: a single-use link the native window opens (signed in to Tapflow), and release on close.
  router.post('/tapflow/device-window', (req: Request, res: Response) => {
    const target = validDeviceTarget((req.body ?? {}).target)
    const host = req.get('host') ?? ''
    if (!target || !deviceWindows) { res.status(400).json({ error: 'A device target is required.' }); return }
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.status(400).json({ error: 'Device windows open from the local app only.' }); return }
    res.json({ url: `http://${host.replace(/^localhost/, '127.0.0.1')}/tapflow-window/${deviceWindows().issue(target)}`, title: target.name })
  })
  router.post('/tapflow/device-window/release', (req: Request, res: Response) => {
    const target = validDeviceTarget((req.body ?? {}).target)
    if (!target || !deviceWindows) { res.status(400).json({ error: 'A device target is required.' }); return }
    deviceWindows().release(target)
    res.json({ ok: true })
  })
  router.get('/tapflow', async (_req: Request, res: Response) => { res.json({ status: await tapflow.status() }) })
  const action = (name: 'install' | 'activate' | 'deactivate' | 'uninstall') => async (_req: Request, res: Response) => {
    try {
      const result = await tapflow[name]()
      res.status(result.ok ? 200 : 409).json(result)
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message, status: await tapflow.status() })
    }
  }
  router.post('/tapflow/install', action('install'))
  router.post('/tapflow/activate', action('activate'))
  router.post('/tapflow/deactivate', action('deactivate'))
  router.post('/tapflow/uninstall', action('uninstall'))
}
