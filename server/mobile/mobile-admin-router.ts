import { Router } from 'express'
import type { Request, Response } from 'express'
import type { DbInstance } from '../db'
import type { WsMessage } from '../types'
import type { MobileGateway } from './mobile-gateway'
import { listDevices, revokeDevice, setAllowedProjects } from './mobile-devices'

// Loopback-only control plane for the desktop UI, mounted on the MAIN server
// at /api/mobile (behind requireAuth + requireLoopback). The phone never
// touches these routes — they manage the gateway, devices, and the serverless
// WebRTC pairing signaling from the desktop.

export interface MobileAdminDeps {
  gateway: MobileGateway
  desktopDb: DbInstance
  broadcast: (msg: WsMessage) => void
}

const DEVICE_ID_RE = /^[A-Za-z0-9-]{1,64}$/

export function createMobileAdminRouter(deps: MobileAdminDeps): Router {
  const router = Router()
  const { gateway, desktopDb } = deps

  router.get('/status', (_req: Request, res: Response) => {
    res.json(gateway.status())
  })

  router.post('/enable', async (_req: Request, res: Response) => {
    try {
      const status = await gateway.setEnabled(true)
      res.json(status)
    } catch (err) {
      // EADDRINUSE etc — keep the flag off and report, never crash.
      res.status(409).json({ error: err instanceof Error ? err.message : 'Failed to start gateway' })
    }
  })

  router.post('/disable', async (_req: Request, res: Response) => {
    await gateway.setEnabled(false)
    res.json(gateway.status())
  })

  // —— Devices ——
  router.get('/devices', (_req: Request, res: Response) => {
    res.json({ devices: listDevices(desktopDb) })
  })

  // Limit a device to some projects (`allowedProjects`: project ids), or give it every project (null / []).
  router.patch('/devices/:id', (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id : ''
    if (!DEVICE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid device id' })
      return
    }
    const raw = (req.body ?? {}).allowedProjects as unknown
    if (raw !== null && (!Array.isArray(raw) || raw.length > 500 || raw.some((x) => typeof x !== 'string'))) {
      res.status(400).json({ error: 'allowedProjects must be a list of project ids, or null for every project' })
      return
    }
    const device = listDevices(desktopDb).find((d) => d.id === id && !d.revoked)
    if (!device) {
      res.status(404).json({ error: 'Unknown device' })
      return
    }
    const known = new Set((desktopDb.prepare('SELECT id FROM projects').all() as Array<{ id: string }>).map((p) => p.id))
    const unknown = (raw ?? []).filter((p: string) => !known.has(p))
    if (unknown.length) {
      res.status(400).json({ error: 'Unknown project', projects: unknown })
      return
    }
    setAllowedProjects(desktopDb, id, raw ?? [])
    deps.broadcast({ type: 'mobile.device_updated', deviceId: id, timestamp: new Date().toISOString() })
    res.json({ device: listDevices(desktopDb).find((d) => d.id === id) })
  })

  router.delete('/devices/:id', (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id : ''
    if (!DEVICE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid device id' })
      return
    }
    const changed = revokeDevice(desktopDb, id)
    if (changed) {
      gateway.bridge?.closeForDevice(id)
      deps.broadcast({ type: 'mobile.device_revoked', deviceId: id, timestamp: new Date().toISOString() })
    }
    res.json({ ok: changed })
  })

  router.post('/cert/rotate', async (_req: Request, res: Response) => {
    const status = await gateway.rotateCert()
    res.json(status)
  })

  // —— Serverless WebRTC pairing signaling (webview ↔ local peer) ——
  // The webview asks for an offer (→ first QR), then posts the companion's
  // scanned answer SDP. No SDP ever leaves the desktop except as a QR.
  router.post('/webrtc/offer', async (_req: Request, res: Response) => {
    if (!gateway.running || !gateway.webrtc) {
      res.status(409).json({ error: 'Enable mobile access first' })
      return
    }
    try {
      const offer = await gateway.webrtcOffer()
      if (!offer) {
        res.status(409).json({ error: 'WebRTC unavailable' })
        return
      }
      res.json(offer)
    } catch {
      res.status(500).json({ error: 'Failed to create offer' })
    }
  })

  // —— Pairing with a 6-digit code ——
  // Desktop shows the code, the person types it in Companion, then confirms
  // here that the phone asking is theirs (it shows the same 4-digit number).
  router.get('/pair-code', (_req: Request, res: Response) => {
    res.json(gateway.pairCodeState())
  })

  router.post('/pair-code/start', async (_req: Request, res: Response) => {
    if (!gateway.running || !gateway.webrtc) {
      res.status(409).json({ error: 'Enable mobile access first' })
      return
    }
    try {
      const state = await gateway.startPairCode()
      if (!state || state.status === 'failed') {
        res.status(409).json({ error: 'WebRTC unavailable' })
        return
      }
      res.json(state)
    } catch {
      res.status(500).json({ error: 'Failed to start pairing' })
    }
  })

  router.post('/pair-code/approve', (_req: Request, res: Response) => {
    if (!gateway.approvePairCode()) {
      res.status(409).json({ error: 'No phone is waiting to be confirmed' })
      return
    }
    res.json(gateway.pairCodeState())
  })

  router.post('/pair-code/cancel', (_req: Request, res: Response) => {
    res.json(gateway.cancelPairCode())
  })

  router.post('/webrtc/answer', async (req: Request, res: Response) => {
    const sdp = typeof (req.body as { sdp?: unknown })?.sdp === 'string' ? (req.body as { sdp: string }).sdp : ''
    if (!sdp) {
      res.status(400).json({ error: 'sdp required' })
      return
    }
    res.json({ ok: await gateway.webrtcAnswer(sdp) })
  })

  return router
}
