import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import express from 'express'
import http from 'http'
import request from 'supertest'
import { initDesktopDb } from '../desktop-db'
import type { DbInstance } from '../db'
import { createDevice, hashToken, setAllowedProjects, _resetAclColumnCacheForTests } from './mobile-devices'
import { createMobileRouter, MOBILE_ALLOWLIST, matchMobileAllowlist } from './mobile-router'
import { setDesktopSetting } from '../desktop-db'
import { TIER_SETTING_KEY } from '../mcp/mcp-tiers'

// A stand-in "internal server" the gateway forwards to. Captures the last body so
// we can assert narrowing, and echoes auth so we can assert the master token is
// injected.
let internal: http.Server
let internalPort = 0
let lastPatchBody: unknown = null
let lastAuth: string | undefined
const WIP_REJECTION = {
  error: 'review_wip_limit_reached', limit: 2,
  pending: [{ deliveryId: 'd1', railIndex: 1, ticketIds: [11], since: '2026-10-21T10:00:00Z' }, { deliveryId: 'd2', railIndex: 2, ticketIds: [12], since: '2026-10-21T10:05:00Z' }],
  detail: '2 deliveries are waiting for review; this project allows 2 at a time. Nothing was launched.',
  action: 'Decide a pending delivery (Create PR, merge or discard), or raise the limit in Project settings ▸ Review limit.',
}

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  // Exact GET /api/projects is served by the desktop router (mounted at /api).
  app.get('/api/projects', (req, res) => {
    lastAuth = req.headers['x-desktop-token'] as string | undefined
    res.json({ projects: [{ id: 'p1', name: 'P', slug: 's', path: '/Users/x/secret', db_path: '/d' }] })
  })
  app.get('/api/projects/:id/tickets', (_req, res) => res.json({ tickets: [{ id: 1, title: 'T' }] }))
  app.patch('/api/projects/:id/tickets/:tid', (req, res) => { lastPatchBody = req.body; res.json({ ok: true, received: req.body }) })
  app.get('/api/projects/:id/spending', (req, res) => res.json({ query: req.query }))
  // review-wip-limit: the internal launch route refuses rail 7 at the limit.
  app.post('/api/projects/:id/rails/7/launch', (_req, res) => res.status(409).json(WIP_REJECTION))
  // Generic echo for every other forwarded route (actions, other reads): returns
  // the method/path/body so tests can assert narrowing + reachability.
  app.use((req, res) => res.json({ echoed: true, method: req.method, route: req.path, body: req.body }))
  internal = http.createServer(app)
  await new Promise<void>((r) => internal.listen(0, '127.0.0.1', r))
  internalPort = (internal.address() as { port: number }).port
})

afterAll(async () => {
  await new Promise<void>((r) => internal.close(() => r()))
})

function buildApp(db: DbInstance): express.Express {
  const app = express()
  app.use(express.json())
  app.use(createMobileRouter({ db, desktopPort: internalPort, currentFingerprint: () => 'fp' }))
  return app
}

describe('mobile-router', () => {
  let db: DbInstance
  let app: express.Express
  beforeEach(() => {
    _resetAclColumnCacheForTests() // fresh in-memory db each test → re-run the idempotent ALTER
    db = initDesktopDb(':memory:')
    createDevice(db, { name: 'A', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' })
    app = buildApp(db)
    lastPatchBody = null
  })

  it('supports rail creation and narrows launch configuration', async () => {
    const created = await request(app).post('/v1/projects/p1/rails').set('Authorization', 'Bearer tok').send({name:'Mobile rail',path:'/private'})
    expect(created.status).toBe(200)
    expect(created.body.body).toEqual({name:'Mobile rail'})
    const launched = await request(app).post('/v1/projects/p1/rails/0/launch').set('Authorization', 'Bearer tok').send({mode:'implement',baseBranch:'main',targetPrNumber:42,command:'bad'})
    expect(launched.body.body).toEqual({mode:'implement',baseBranch:'main',targetPrNumber:42})
    expect((await request(app).post('/v1/projects/p1/rails/0/launch').set('Authorization', 'Bearer tok').send({targetPrNumber:-1})).status).toBe(400)
    expect((await request(app).post('/v1/projects/p1/rails/0/launch').set('Authorization', 'Bearer tok').send({originConversationId:'other-mission'})).status).toBe(403)
  })

  it('GET /v1/projects returns redacted projects with the master token injected', async () => {
    const res = await request(app).get('/v1/projects').set('Authorization', 'Bearer tok')
    expect(res.status).toBe(200)
    expect(res.body.projects[0].path).toBeUndefined()
    expect(res.body.projects[0].db_path).toBeUndefined()
    expect(res.body.projects[0].id).toBe('p1')
    // Master token injected via the x-desktop-token header (matches server/auth.ts).
    expect(lastAuth).toBeTruthy()
    expect(lastAuth!.length).toBeGreaterThan(0)
  })

  it('401 without a device token', async () => {
    const res = await request(app).get('/v1/projects')
    expect(res.status).toBe(401)
  })

  it('403 when a browser Origin header is present', async () => {
    const res = await request(app).get('/v1/projects').set('Authorization', 'Bearer tok').set('Origin', 'http://evil')
    expect(res.status).toBe(403)
  })

  it('400 on a param with a traversal/dot (regex guard)', async () => {
    const res = await request(app).get('/v1/projects/ba..d/tickets').set('Authorization', 'Bearer tok')
    expect(res.status).toBe(400)
  })

  it('narrows the PATCH body to {status,priority,title}', async () => {
    const res = await request(app)
      .patch('/v1/projects/p1/tickets/5')
      .set('Authorization', 'Bearer tok')
      .send({ status: 'done', evil: 'x', assignee: 'hacker' })
    expect(res.status).toBe(200)
    expect(lastPatchBody).toEqual({ status: 'done' })
  })

  it('forwards the query string on reads', async () => {
    const res = await request(app).get('/v1/projects/p1/spending?period=30d&surface=job').set('Authorization', 'Bearer tok')
    expect(res.status).toBe(200)
    expect(res.body.query).toEqual({ period: '30d', surface: 'job' })
  })

  it('chat: create conversation narrows kind/model/contextScope', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/chat/conversations')
      .set('Authorization', 'Bearer tok')
      .send({ kind: 'explore', model: 'opus', evil: 1, contextScope: { specrails: true, full: true, bogus: 'x' } })
    expect(res.status).toBe(200)
    expect(res.body.body).toEqual({ kind: 'explore', model: 'opus', contextScope: { specrails: true, full: true } })
  })

  it('chat: send message narrows text/lightweight', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/chat/conversations/abc-123/messages')
      .set('Authorization', 'Bearer tok')
      .send({ text: 'hi', evil: 1 })
    expect(res.body.body).toEqual({ text: 'hi', lightweight: true })
    // BUG-MOBILE-06: the (test-echoed) absolute `route` path is redacted out of
    // the response before it reaches the phone. Reachability is proved by status
    // + the narrowed body above.
    expect(res.body.route).toBe('[path]')
  })

  it('chat: interrupt + spec-draft + default-spec-model reachable', async () => {
    expect((await request(app).delete('/v1/projects/p1/chat/conversations/abc-123/messages/stream').set('Authorization', 'Bearer tok')).status).toBe(200)
    expect((await request(app).get('/v1/projects/p1/chat/conversations/abc-123/spec-draft').set('Authorization', 'Bearer tok')).status).toBe(200)
    expect((await request(app).get('/v1/projects/p1/default-spec-model?provider=claude').set('Authorization', 'Bearer tok')).status).toBe(200)
  })

  it('from-draft narrows the commit body', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/tickets/from-draft')
      .set('Authorization', 'Bearer tok')
      .send({ title: 'T', conversationId: 'c1', priority: 'high', labels: ['a', 2], acceptanceCriteria: ['x'], evil: 1 })
    expect(res.body.body).toEqual({ title: 'T', conversationId: 'c1', priority: 'high', labels: ['a'], acceptanceCriteria: ['x'] })
  })

  it('unknown gateway path → 404 JSON (never a SPA)', async () => {
    const res = await request(app).get('/v1/nope').set('Authorization', 'Bearer tok')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('Not found')
  })

  it('rail launch relays the review WIP refusal unchanged (same 409 body as the desktop)', async () => {
    const res = await request(app).post('/v1/projects/p1/rails/7/launch').set('Authorization', 'Bearer tok').send({ mode: 'implement' })
    expect(res.status).toBe(409)
    expect(res.body).toEqual(WIP_REJECTION)
  })

  it('rail launch narrows the body and reaches the internal route', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/rails/0/launch')
      .set('Authorization', 'Bearer tok')
      .send({ mode: 'implement', profileName: 'default', evil: 'x' })
    expect(res.status).toBe(200)
    expect(res.body.body).toEqual({ mode: 'implement', profileName: 'default' })
    // BUG-MOBILE-06: the echoed absolute `route` is redacted before reaching the phone.
    expect(res.body.route).toBe('[path]')
  })

  it('rail launch forwards a legacy ultracode mode verbatim; the rails router normalizes it', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/rails/0/launch')
      .set('Authorization', 'Bearer tok')
      .send({ mode: 'ultracode' })
    expect(res.status).toBe(200)
    expect(res.body.body).toEqual({ mode: 'ultracode' })
  })

  it('rail launch forwards loopId + reasoning_effort + interactive (rails-as-loops), drops junk', async () => {
    const res = await request(app)
      .post('/v1/projects/p1/rails/0/launch')
      .set('Authorization', 'Bearer tok')
      .send({ loopId: 'factory:implement', reasoning_effort: 'high', interactive: true, evil: 'x', reasoning_effort_bad: 'freestyle' })
    expect(res.status).toBe(200)
    expect(res.body.body).toEqual({ loopId: 'factory:implement', reasoning_effort: 'high', interactive: true })
  })

  it('exposes the loop catalog + per-project loop-run reads for the mobile mirror', async () => {
    const loops = await request(app).get('/v1/loops').set('Authorization', 'Bearer tok')
    expect(loops.status).toBe(200)
    expect(loops.body.echoed).toBe(true)
    const factory = await request(app).get('/v1/loops/factory').set('Authorization', 'Bearer tok')
    expect(factory.status).toBe(200)
    const run = await request(app).get('/v1/projects/p1/loop-runs/abc-123').set('Authorization', 'Bearer tok')
    expect(run.status).toBe(200)
    expect(run.body.method).toBe('GET')
  })

  it('rail stop, queue pause/resume, job cancel, put rail tickets are reachable', async () => {
    expect((await request(app).post('/v1/projects/p1/rails/0/stop').set('Authorization', 'Bearer tok')).status).toBe(200)
    expect((await request(app).post('/v1/projects/p1/queue/pause').set('Authorization', 'Bearer tok')).status).toBe(200)
    expect((await request(app).post('/v1/projects/p1/queue/resume').set('Authorization', 'Bearer tok')).status).toBe(200)
    const canceled = await request(app).delete('/v1/projects/p1/jobs/job-1').set('Authorization', 'Bearer tok')
    expect(canceled.status).toBe(200)
    expect(canceled.body.method).toBe('POST')
    expect(canceled.body.route).toBe('[path]')
    const put = await request(app).put('/v1/projects/p1/rails/0/tickets').set('Authorization', 'Bearer tok').send({ ticketIds: [1, 2, 'x'] })
    expect(put.status).toBe(200)
    expect(put.body.body).toEqual({ ticketIds: [1, 2] })
  })

  it('put rail name forwards a narrowed {name} body', async () => {
    const named = await request(app).put('/v1/projects/p1/rails/0/name').set('Authorization', 'Bearer tok').send({ name: 'Backend', evil: 1 })
    expect(named.status).toBe(200)
    // BUG-MOBILE-06: the echoed absolute `route` is redacted before reaching the phone.
    expect(named.body.route).toBe('[path]')
    expect(named.body.body).toEqual({ name: 'Backend' })
    // Non-string name coerces to null (clear).
    const cleared = await request(app).put('/v1/projects/p1/rails/0/name').set('Authorization', 'Bearer tok').send({ name: 42 })
    expect(cleared.body.body).toEqual({ name: null })
  })

  it('generate-spec and from-prompt narrow their bodies', async () => {
    const gs = await request(app).post('/v1/projects/p1/tickets/generate-spec').set('Authorization', 'Bearer tok').send({ prompt: 'do x', evil: 1, contractRefine: true, contextScope: { specrails: true, full: false, bogus: 1 } })
    // prompt → idea, and the context scope is forwarded so the server injects specs + dedups.
    expect(gs.body.body).toEqual({ idea: 'do x', contractRefine: true, contextScope: { specrails: true, full: false } })
    const fp = await request(app).post('/v1/projects/p1/tickets/from-prompt').set('Authorization', 'Bearer tok').send({ prompt: 'p', title: 't', evil: 1 })
    expect(fp.body.body).toEqual({ description: 'p', title: 't' }) // prompt → description (server contract)
  })

  it('reads: jobs/:jid, tickets/:tid, spending-summary, state, activity, stats', async () => {
    for (const p of [
      '/v1/projects/p1/jobs/job-1',
      '/v1/projects/p1/tickets/5',
      '/v1/projects/p1/tickets/5/spending-summary',
      '/v1/projects/p1/state',
      '/v1/projects/p1/activity',
      '/v1/projects/p1/stats',
      '/v1/projects/p1/rails',
      '/v1/projects/p1/jobs',
      '/v1/projects/p1/queue',
    ]) {
      const res = await request(app).get(p).set('Authorization', 'Bearer tok')
      expect(res.status, p).toBe(200)
    }
  })

  // ── BUG-MOBILE-02: per-device project ACL on the /v1 :pid forward ──
  describe('per-device project ACL (BUG-MOBILE-02)', () => {
    it('403 when a scoped device operates on a project it was NOT granted', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p1'])
      // Granted project → allowed.
      const ok = await request(app).get('/v1/projects/p1/tickets').set('Authorization', 'Bearer scoped')
      expect(ok.status).toBe(200)
      // Non-granted project → blocked, never forwarded.
      const denied = await request(app).get('/v1/projects/p2/tickets').set('Authorization', 'Bearer scoped')
      expect(denied.status).toBe(403)
      expect(denied.body.error).toMatch(/not allowed/i)
      for (const endpoint of ['tree', 'find?q=main', 'file?path=main.ts']) {
        expect((await request(app).get(`/v1/projects/p2/repositories/r1/code/${endpoint}`).set('Authorization', 'Bearer scoped')).status).toBe(403)
      }
    })

    it('blocks scoped device on a non-granted project for ACTIONS too (delete/patch)', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped2'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p1'])
      const del = await request(app).delete('/v1/projects/p2/jobs/job-1').set('Authorization', 'Bearer scoped2')
      expect(del.status).toBe(403)
      const patch = await request(app).patch('/v1/projects/p2/tickets/5').set('Authorization', 'Bearer scoped2').send({ status: 'done' })
      expect(patch.status).toBe(403)
    })

    it('an UNRESTRICTED device (no grant set) reaches any project — legacy behaviour', async () => {
      // The default beforeEach device 'tok' has no allowed_projects restriction.
      const a = await request(app).get('/v1/projects/p1/tickets').set('Authorization', 'Bearer tok')
      const b = await request(app).get('/v1/projects/p2/tickets').set('Authorization', 'Bearer tok')
      expect(a.status).toBe(200)
      expect(b.status).toBe(200)
    })

    it('clearing the grant (empty array) restores unrestricted access', async () => {
      const scoped = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped3'), certFingerprint: 'fp' })
      setAllowedProjects(db, scoped.id, ['p1'])
      expect((await request(app).get('/v1/projects/p2/tickets').set('Authorization', 'Bearer scoped3')).status).toBe(403)
      setAllowedProjects(db, scoped.id, [])
      expect((await request(app).get('/v1/projects/p2/tickets').set('Authorization', 'Bearer scoped3')).status).toBe(200)
    })
  })

  it('502 when the internal server is unreachable', async () => {
    const a = express()
    a.use(express.json())
    // Point at a port nothing is listening on.
    a.use(createMobileRouter({ db, desktopPort: 9, currentFingerprint: () => 'fp' }))
    const res = await request(a).get('/v1/projects').set('Authorization', 'Bearer tok')
    expect(res.status).toBe(502)
  })
})

describe('mobile project list grants', () => {
  it('filters the project listing and protects mission endpoints with auth and the current grant', async () => {
    _resetAclColumnCacheForTests()
    const db = initDesktopDb(':memory:')
    try {
      const device = createDevice(db, { name: 'Scoped', platform: 'ios', tokenHash: hashToken('scoped-token'), certFingerprint: 'fp' })
      setAllowedProjects(db, device.id, ['different-project'])
      const app = buildApp(db)
      expect((await request(app).get('/v1/projects').set('Authorization', 'Bearer scoped-token')).body.projects).toEqual([])
      expect((await request(app).get('/v1/capabilities')).status).toBe(401)
      expect((await request(app).get('/v1/projects/p1/missions').set('Authorization', 'Bearer scoped-token')).status).toBe(403)
      expect((await request(app).get('/v1/capabilities').set('Authorization', 'Bearer scoped-token').set('Origin', 'https://untrusted.example')).status).toBe(403)
    } finally { db.close() }
  })
})

// Drift guard: the allow-list is the gateway's whole surface. Every entry must
// resolve to a registered route, every write must carry its MCP tier, and a
// route registered without an entry must stay unreachable.
describe('mobile allow-list drift', () => {
  const SAMPLE: Record<string, string> = {
    pid: 'p1', cid: 'c1', mid: 'm1', tid: '1', i: '0', jid: 'j1', queueId: 'q1', processId: '123',
    rid: 'r1', runId: 'run1', itemId: 'item1', id: 'l1',
  }
  const concrete = (path: string): string => path.replace(/:(\w+)/g, (_m, name: string) => SAMPLE[name] ?? 'x')
  let db: DbInstance
  let app: express.Express
  beforeEach(() => {
    _resetAclColumnCacheForTests()
    db = initDesktopDb(':memory:')
    createDevice(db, { name: 'A', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' })
    app = buildApp(db)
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
      const res = await request(app)[entry.method.toLowerCase() as 'get'](concrete(entry.path)).set('Authorization', 'Bearer tok').send(entry.method === 'GET' ? undefined : {})
      expect(res.status === 404 && res.body?.error === 'Not found', `${entry.method} ${entry.path} → gateway 404`).toBe(false)
    }
  })

  it('every write is refused with tier_disabled when its MCP tier is off', async () => {
    for (const key of Object.values(TIER_SETTING_KEY)) setDesktopSetting(db, key, 'false')
    // `mcp` entries are tier-checked by the MCP v2 pipeline per action (mobile-mcp.test.ts).
    for (const entry of MOBILE_ALLOWLIST.filter((e) => e.method !== 'GET' && e.tier !== 'mcp')) {
      const res = await request(app)[entry.method.toLowerCase() as 'post'](concrete(entry.path)).set('Authorization', 'Bearer tok').send({})
      expect(res.status, `${entry.method} ${entry.path}`).toBe(403)
      expect(res.body).toMatchObject({ error: 'tier_disabled', tier: entry.tier })
    }
    // Reads stay available with every write tier off.
    expect((await request(app).get('/v1/projects/p1/tickets').set('Authorization', 'Bearer tok')).status).toBe(200)
  })

  it('an unlisted method on a listed path is refused before any route', async () => {
    expect((await request(app).delete('/v1/projects/p1/rails/0/launch').set('Authorization', 'Bearer tok')).status).toBe(404)
    expect((await request(app).put('/v1/projects').set('Authorization', 'Bearer tok')).status).toBe(404)
  })
})
