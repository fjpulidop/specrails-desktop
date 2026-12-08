import { Router } from 'express'
import type { Request, Response } from 'express'
import { createMobileAuthMiddleware, type MobileAuthedRequest } from './mobile-auth'
import { getAllowedProjects, isProjectAllowed } from './mobile-devices'
import type { DbInstance } from '../db'
import { createMobileMissionsRouter } from './mobile-missions'
import { createMobileMcpRouter, type MobileMcpCall } from './mobile-mcp'
import { isTierEnabled, type McpTier } from '../mcp/mcp-tiers'

// The gateway's authenticated HTTP surface: the `/v1/*` allow-list. The phone
// drives Specrails through MCP v2 (`POST /v1/mcp/:tool`, in process, see
// mobile-mcp.ts); besides it, only the capability handshake and a mission
// image's bytes stay as plain routes (mobile-missions.ts). Pairing, admin,
// WebRTC signalling and the event bridge live outside `/v1`.

const PID_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface MobileRouterDeps {
  db: DbInstance
  currentFingerprint: () => string
  /** In-process MCP v2 calls for `/v1/mcp/:tool` (null until the MCP manager is up). */
  mcpCall?: () => MobileMcpCall | null
}

export function createMobileRouter(deps: MobileRouterDeps): Router {
  const router = Router()
  // Express 5 types a route param as `string | string[]`; coerce to a single
  // segment (an array — which path-to-regexp never produces here — collapses to
  // '' and fails the validator below).
  const seg = (v: unknown): string => (typeof v === 'string' ? v : '')

  // ─── Authenticated allow-list (/v1) ─────────────────────────────────────────
  const v1 = Router()
  v1.use(createMobileAuthMiddleware({ db: deps.db, currentFingerprint: deps.currentFingerprint }))

  // The allow-list is the gate: an unlisted method/path never reaches a route,
  // and a listed write needs its MCP tier on.
  v1.use(createMobileTierGate(deps.db))

  // BUG-MOBILE-02: per-device project ACL. After auth resolves `req.mobileDevice`,
  // any `:pid`-scoped route is gated against the device's granted project set.
  // An unrestricted device (null grant ⇒ all projects, legacy default) passes
  // through; a scoped device gets 403 for any project it wasn't granted.
  v1.use('/projects/:pid', (req, res, next) => {
    const pid = seg(req.params.pid)
    if (!PID_RE.test(pid)) {
      res.status(400).json({ error: 'Invalid parameter' })
      return
    }
    const device = (req as MobileAuthedRequest).mobileDevice
    if (!device) {
      // Auth middleware should have set this; defensive 401.
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const allowed = getAllowedProjects(deps.db, device.id)
    if (!isProjectAllowed(allowed, pid)) {
      res.status(403).json({ error: 'Forbidden: project not allowed' })
      return
    }
    next()
  })

  v1.use(createMobileMissionsRouter({ db: deps.db }))
  v1.use(createMobileMcpRouter({ db: deps.db, call: deps.mcpCall ?? (() => null) }))
  router.use('/v1', v1)

  // Any unmatched gateway path → 404 JSON (NEVER falls through to a SPA handler;
  // the gateway serves JSON/WS only, no static client).
  router.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' })
  })

  return router
}

/**
 * The allow-list: every route a paired device can reach, with its MCP
 * permission tier. It is authoritative: `createMobileTierGate` answers 404 for
 * anything not listed (even a registered route), and refuses a listed write
 * whose tier is off in Settings ▸ MCP. Today every write goes through
 * `/v1/mcp/:tool` (tier `mcp`: the MCP v2 pipeline checks the tier of the
 * called action), so the plain routes left are reads. The drift test in
 * `mobile-router.test.ts` walks every entry.
 */
/** `mcp`: the MCP v2 pipeline itself checks the tier of the called action. */
export type MobileTier = McpTier | 'mcp'
export interface MobileAllowlistEntry { method: string; path: string; tier: MobileTier }

export const MOBILE_ALLOWLIST: MobileAllowlistEntry[] = [
  { method: 'POST', path: '/v1/mcp/:tool', tier: 'mcp' },
  { method: 'GET', path: '/v1/capabilities', tier: 'read' },
  { method: 'GET', path: '/v1/projects/:pid/missions/:cid/attachments/:aid', tier: 'read' },
]

interface CompiledEntry { entry: MobileAllowlistEntry; re: RegExp }
let compiled: CompiledEntry[] | null = null

/** Each `:param` matches exactly one non-empty URL segment. */
function compileAllowlist(): CompiledEntry[] {
  compiled ??= MOBILE_ALLOWLIST.map((entry) => ({
    entry,
    re: new RegExp('^' + entry.path.replace(/^\/v1/, '').split('/').map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/') + '/?$'),
  }))
  return compiled
}

/** The allow-list entry a request resolves to (path relative to `/v1`), or null. */
export function matchMobileAllowlist(method: string, path: string): MobileAllowlistEntry | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase()
  return compileAllowlist().find(({ entry, re }) => entry.method === m && re.test(path))?.entry ?? null
}

/**
 * Fail-closed gate in front of every `/v1` route: 404 for anything off the
 * allow-list, 403 `tier_disabled` for a listed write whose MCP tier the person
 * turned off.
 */
export function createMobileTierGate(db: DbInstance) {
  return (req: Request, res: Response, next: () => void): void => {
    const entry = matchMobileAllowlist(req.method, req.path)
    if (!entry) {
      res.status(404).json({ error: 'Not found' })
      return
    }
    if (entry.tier !== 'read' && entry.tier !== 'mcp' && !isTierEnabled(db, entry.tier)) {
      res.status(403).json({ error: 'tier_disabled', tier: entry.tier, detail: `Turned off in Specrails Settings ▸ MCP (${entry.tier}).` })
      return
    }
    next()
  }
}
