import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import { addProject, initDesktopDb, setDesktopSetting } from '../desktop-db'
import type { DbInstance } from '../db'
import { createAgentConversation } from '../modules/agents/runtime/agent-store'
import { createDevice, hashToken, setAllowedProjects, _resetAclColumnCacheForTests } from './mobile-devices'
import { createMobileRouter, MOBILE_ALLOWLIST, matchMobileAllowlist } from './mobile-router'
import type { MobileMcpCall } from './mobile-mcp'
import { TIER_SETTING_KEY } from '../mcp/mcp-tiers'

const mcpOk: MobileMcpCall = async () => ({ content: [], structuredContent: { v: 2, ok: true, summary: 'ok', data: {} } })

function buildApp(db: DbInstance): express.Express {
  const app = express()
  app.use(express.json())
  app.use(createMobileRouter({ db, currentFingerprint: () => 'fp', mcpCall: () => mcpOk }))
  return app
}

describe('mobile-router', () => {
  let db: DbInstance
  let app: express.Express
  let cid: string
  beforeEach(() => {
    _resetAclColumnCacheForTests() // fresh in-memory db each test → re-run the idempotent ALTER
    db = initDesktopDb(':memory:')
    addProject(db, { id: 'p1', name: 'P1', slug: 'router-p1', path: '/tmp/router-no-p1' })
    addProject(db, { id: 'p2', name: 'P2', slug: 'router-p2', path: '/tmp/router-no-p2' })
    createDevice(db, { name: 'A', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' })
    cid = createAgentConversation(db, { pinnedProjectId: 'p2' }).id
    app = buildApp(db)
  })
  afterEach(() => { db.close() })

  it('401 without a device token', async () => {
    expect((await request(app).get('/v1/capabilities')).status).toBe(401)
    expect((await request(app).post('/v1/mcp/specrails_missions').send({ action: 'list' })).status).toBe(401)
  })

  it('403 when a browser Origin header is present', async () => {
    const res = await request(app).get('/v1/capabilities').set('Authorization', 'Bearer tok').set('Origin', 'http://evil')
    expect(res.status).toBe(403)
  })

  it('400 on a project param with a traversal/dot (regex guard)', async () => {
    const res = await request(app).get(`/v1/projects/ba..d/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer tok')
    expect(res.status).toBe(400)
  })

  it('unknown gateway path → 404 JSON (never a SPA)', async () => {
    for (const path of ['/v1/nope', '/elsewhere']) {
      const res = await request(app).get(path).set('Authorization', 'Bearer tok')
      expect(res.status, path).toBe(404)
      expect(res.body.error).toBe('Not found')
    }
  })

  it('the retired REST forwards answer 404 (the phone uses /v1/mcp/:tool)', async () => {
    for (const [method, path] of [
      ['get', '/v1/projects'], ['get', '/v1/projects/p1/tickets'], ['patch', '/v1/projects/p1/tickets/5'],
      ['post', '/v1/projects/p1/rails/0/launch'], ['get', '/v1/loops'], ['get', '/v1/inbox'],
      ['post', '/v1/projects/p1/inbox/answer'], ['post', '/v1/projects/p1/inbox/merge'],
      ['get', '/v1/projects/p1/repositories/r1/code/tree'], ['get', '/v1/projects/p1/missions'],
      ['get', `/v1/projects/p2/missions/${cid}`], ['post', `/v1/projects/p2/missions/${cid}/send`],
      ['get', '/v1/mission-models'], ['get', '/v1/projects/p1/repositories'],
    ] as const) {
      const res = await request(app)[method](path).set('Authorization', 'Bearer tok').send(method === 'get' ? undefined : {})
      expect(res.status, `${method} ${path}`).toBe(404)
      expect(res.body.error).toBe('Not found')
    }
  })

  // ── BUG-MOBILE-02: per-device project ACL on `:pid`-scoped routes ──
  describe('per-device project ACL (BUG-MOBILE-02)', () => {
    it('403 when a scoped device reads an image of a project it was NOT granted', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p1'])
      const denied = await request(app).get(`/v1/projects/p2/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer scoped')
      expect(denied.status).toBe(403)
      expect(denied.body.error).toMatch(/not allowed/i)
    })

    it('a scoped device is refused missions even on a granted project; an unrestricted one reaches them', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped2'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p2'])
      expect((await request(app).get(`/v1/projects/p2/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer scoped2')).status).toBe(403)
      // The default device has no grant: it passes the ACL and the route answers (no such attachment).
      const open = await request(app).get(`/v1/projects/p2/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer tok')
      expect(open.status).toBe(404)
      expect(open.body.error).toBe('Attachment not found')
    })

    it('clearing the grant (empty array) restores unrestricted access', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped3'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p1'])
      expect((await request(app).get(`/v1/projects/p2/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer scoped3')).status).toBe(403)
      setAllowedProjects(db, scoped.id, [])
      expect((await request(app).get(`/v1/projects/p2/missions/${cid}/attachments/a1`).set('Authorization', 'Bearer scoped3')).body.error).toBe('Attachment not found')
    })
  })

  it('serves capabilities to a paired device, scoped or not', async () => {
    const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped-token'), certFingerprint: 'fp' })
    setAllowedProjects(db, scoped.id, ['different-project'])
    expect((await request(app).get('/v1/capabilities').set('Authorization', 'Bearer tok')).body.features.missions).toBe(true)
    const limited = await request(app).get('/v1/capabilities').set('Authorization', 'Bearer scoped-token')
    expect(limited.status).toBe(200)
    expect(limited.body).toMatchObject({ protocolVersion: 3, features: { missions: false, mcp: expect.objectContaining({ specrails_specs: expect.any(Array) }) } })
    expect(limited.body.features.mcp.specrails_missions).toBeUndefined()
  })
})

// Drift guard: the allow-list is the gateway's whole surface. Every entry must
// resolve to a registered route, every write must carry a tier, and a route
// registered without an entry must stay unreachable.
describe('mobile allow-list drift', () => {
  const SAMPLE: Record<string, string> = { pid: 'p1', cid: 'c1', aid: 'a1', tool: 'specrails_missions' }
  const concrete = (path: string): string => path.replace(/:(\w+)/g, (_m, name: string) => SAMPLE[name] ?? 'x')
  let db: DbInstance
  let app: express.Express
  beforeEach(() => {
    _resetAclColumnCacheForTests()
    db = initDesktopDb(':memory:')
    createDevice(db, { name: 'A', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' })
    app = buildApp(db)
  })
  afterEach(() => { db.close() })

  it('is exactly MCP, the capability handshake and the image bytes', () => {
    expect(MOBILE_ALLOWLIST.map((e) => `${e.method} ${e.path}`).sort()).toEqual([
      'GET /v1/capabilities',
      'GET /v1/projects/:pid/missions/:cid/attachments/:aid',
      'POST /v1/mcp/:tool',
    ])
  })

  it('lists each method + path once, reads as read and writes with a write tier', () => {
    const keys = MOBILE_ALLOWLIST.map((e) => `${e.method} ${e.path}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const entry of MOBILE_ALLOWLIST) {
      if (entry.method === 'GET') expect(entry.tier, `${entry.method} ${entry.path}`).toBe('read')
      else expect(entry.tier, `${entry.method} ${entry.path}`).not.toBe('read')
      expect(matchMobileAllowlist(entry.method, concrete(entry.path).replace(/^\/v1/, ''))).toBe(entry)
    }
  })

  it('every entry reaches a registered route (never the gateway 404)', async () => {
    for (const entry of MOBILE_ALLOWLIST) {
      const res = await request(app)[entry.method.toLowerCase() as 'get'](concrete(entry.path)).set('Authorization', 'Bearer tok').send(entry.method === 'GET' ? undefined : { action: 'list' })
      expect(res.status === 404 && res.body?.error === 'Not found', `${entry.method} ${entry.path} → gateway 404`).toBe(false)
    }
  })

  it('every write is refused with tier_disabled when its MCP tier is off; MCP and reads stay reachable', async () => {
    for (const key of Object.values(TIER_SETTING_KEY)) setDesktopSetting(db, key, 'false')
    // `mcp` entries are tier-checked by the MCP v2 pipeline per action (mobile-mcp.test.ts).
    for (const entry of MOBILE_ALLOWLIST.filter((e) => e.method !== 'GET' && e.tier !== 'mcp')) {
      const res = await request(app)[entry.method.toLowerCase() as 'post'](concrete(entry.path)).set('Authorization', 'Bearer tok').send({})
      expect(res.status, `${entry.method} ${entry.path}`).toBe(403)
      expect(res.body).toMatchObject({ error: 'tier_disabled', tier: entry.tier })
    }
    expect((await request(app).get('/v1/capabilities').set('Authorization', 'Bearer tok')).status).toBe(200)
    expect((await request(app).post('/v1/mcp/specrails_missions').set('Authorization', 'Bearer tok').send({ action: 'list' })).status).toBe(200)
  })

  it('an unlisted method on a listed path is refused before any route', async () => {
    expect((await request(app).delete('/v1/capabilities').set('Authorization', 'Bearer tok')).status).toBe(404)
    expect((await request(app).get('/v1/mcp/specrails_missions').set('Authorization', 'Bearer tok')).status).toBe(404)
    expect((await request(app).delete('/v1/projects/p1/missions/c1/attachments/a1').set('Authorization', 'Bearer tok')).status).toBe(404)
  })
})
