import { describe, it, expect, beforeEach } from 'vitest'
import { createScheduleStore } from '../modules/schedule/adapters/store'
import type { ScheduleGroup, ScheduleItem } from '../modules/schedule'
import express from 'express'
import request from 'supertest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { initDesktopDb } from '../desktop-db'
import type { DbInstance } from '../db'
import { createDevice, hashToken, setAllowedProjects, _resetAclColumnCacheForTests } from './mobile-devices'
import { createMobileRouter } from './mobile-router'
import { MOBILE_MCP_ACTIONS, answerPhoneFromAfar, relativeCodePath, type MobileMcpCall } from './mobile-mcp'
import { v2Catalog } from '../mcp/v2'

const GROUP: ScheduleGroup = { id: 'g1', startsAt: '2026-12-25T22:30:00.000Z', endsAt: '2026-12-26T06:00:00.000Z', timeZone: 'Europe/Madrid', spendUsd: null, keepFree: 20, awakeFrom: '2026-12-25T22:30:00.000Z', createdBy: 'app', createdAt: '2026-12-25T17:00:00.000Z', planSpent: [], resumedAt: null, closedAt: null, warnedAt: null, toldAt: null }
const ITEM = { id: 'a', groupId: 'g1', projectId: 'p1', projectName: 'Shop', title: 'One', what: { spec: 1 }, position: 0, engine: null, state: 'waiting', reason: null, lacks: [], lookedAt: null, tries: 0, nextTryAt: null, addedAt: '2026-12-25T17:00:00.000Z', launchingAt: null, launchedAt: null, heldAt: null, endedAt: null, specs: [] } as unknown as ScheduleItem

describe('/v1/mcp/:tool — the phone through the MCP v2 surface', () => {
  let db: DbInstance
  let calls: Array<{ deviceId: string; tool: string; args: Record<string, unknown> }>
  let reply: CallToolResult
  let deviceId: string
  const build = (call: MobileMcpCall | null) => {
    const app = express()
    app.use(express.json())
    app.use(createMobileRouter({ db, currentFingerprint: () => 'fp', mcpCall: () => call }))
    return app
  }
  const fake: MobileMcpCall = async (id, tool, args) => { calls.push({ deviceId: id, tool, args }); return reply }

  beforeEach(() => {
    _resetAclColumnCacheForTests()
    db = initDesktopDb(':memory:')
    deviceId = createDevice(db, { name: 'Phone', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' }).id
    calls = []
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'ok', data: { items: [] } } }
  })

  it('forwards a listed action with the device, the arguments and the app language', async () => {
    const res = await request(build(fake)).post('/v1/mcp/specrails_specs').set('Authorization', 'Bearer tok')
      .send({ action: 'record', ref: 'spec:shop/1', options: { op: 'deliver' }, confirm: 'tok-1', lang: 'es' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ v: 2, ok: true })
    expect(calls).toEqual([{ deviceId, tool: 'specrails_specs', args: { action: 'record', ref: 'spec:shop/1', options: { op: 'deliver' }, confirm: 'tok-1', lang: 'es' } }])
  })

  it('refuses tools and actions off the phone list', async () => {
    const app = build(fake)
    for (const [tool, action] of [['specrails_specs', 'purge'], ['specrails_deliveries', 'decide'], ['specrails_runs', 'launch'], ['specrails_blueprint', 'chain_get'], ['specrails_inbox', 'act'], ['specrails_system', 'terminals'], ['../etc', 'get']]) {
      const res = await request(app).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send({ action })
      expect(res.status, `${tool}(${action})`).toBeGreaterThanOrEqual(400)
      expect(res.status).toBeLessThan(500)
    }
    expect(calls).toEqual([])
  })

  it('keeps repository-relative file paths and drops machine paths from the envelope', async () => {
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'Worktree /Users/someone/x/y ready', untrusted: ['/data/files/0/title', '/Users/x y'], data: { files: [{ path: 'src/app.ts' }, { path: '/Users/someone/secret' }, { path: '../outside' }], worktreePath: '/tmp/a/b' } } }
    const res = await request(build(fake)).post('/v1/mcp/specrails_specs').set('Authorization', 'Bearer tok').send({ action: 'get', ref: 'spec:shop/1' })
    expect(res.body.data.files).toEqual([{ path: 'src/app.ts' }, {}, {}])
    expect(res.body.summary).not.toContain('/Users/someone')
    expect(res.body.untrusted).toEqual(['/data/files/0/title'])
  })

  it('answers 503 before the MCP manager is up', async () => {
    expect((await request(build(null)).post('/v1/mcp/specrails_specs').set('Authorization', 'Bearer tok').send({ action: 'list' })).status).toBe(503)
  })

  it('from afar it is as one that is connected directly, but only in the project that it is there for', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-shop', 't', 'claude', 'p1'), ('c-blog', 't', 'claude', 'p2')").run()
    const does = (tool: string, body: Record<string, unknown>) => answerPhoneFromAfar({ db, call: () => fake }, 'phone-1', 'p1', tool, body)
    expect(await does('specrails_specs', { action: 'record', project: 'p1', ref: '3', options: { op: 'agree', then: 'live' }, lang: 'es' })).toMatchObject({ status: 200, json: { ok: true } })
    expect((await does('specrails_missions', { action: 'send', ref: 'mission:c-shop', message: 'Hi' })).status).toBe(200)
    expect((await does('specrails_providers', { action: 'models', provider: 'claude' })).status).toBe(200)
    expect(calls.map(({ deviceId: id }) => id)).toEqual(['cloud:phone-1', 'cloud:phone-1', 'cloud:phone-1'])
    const refused = { status: 403, json: { error: 'project_not_allowed' } }
    expect(await does('specrails_specs', { action: 'record', project: 'p2', ref: '3' })).toMatchObject(refused)
    expect(await does('specrails_missions', { action: 'send', ref: 'mission:c-blog', message: 'Hi' })).toMatchObject(refused)
    expect(await does('specrails_specs', { action: 'list' })).toMatchObject(refused)
    expect((await does('specrails_specs', { action: 'purge', project: 'p1', ref: '3' })).status).toBe(403)
    expect(calls).toHaveLength(3)
  })

  it('a device limited to some projects reaches only calls inside them', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-shop', 't', 'claude', 'p1'), ('c-home', 't', 'claude', NULL), ('c-blog', 't', 'claude', 'p2')").run()
    setAllowedProjects(db, deviceId, ['p1'])
    const post = (tool: string, body: Record<string, unknown>) => request(build(fake)).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send(body)
    // Named project, project refs, a mission pinned there and an inbox item of it pass.
    expect((await post('specrails_specs', { action: 'list', project: 'shop' })).status).toBe(200)
    expect((await post('specrails_specs', { action: 'get', ref: 'spec:shop/1' })).status).toBe(200)
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-shop' })).status).toBe(200)
    expect((await post('specrails_missions', { action: 'list', filter: { project: 'p1' } })).status).toBe(200)
    expect((await post('specrails_inbox', { action: 'open', ref: 'inbox:p1:stopped:1' })).status).toBe(200)
    // App-wide reads, other projects, Home missions and unknown projects do not.
    expect((await post('specrails_specs', { action: 'list' })).body.error).toBe('project_required')
    expect((await post('specrails_specs', { action: 'record', ref: 'spec:blog/1' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_specs', { action: 'record', project: 'shop', options: { op: 'launch_chain', chain: 'K1', specs: ['spec:blog/2'] } })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-home' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-blog' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_specs', { action: 'get', project: 'nope', ref: 'spec:nope/1' })).body.error).toBe('project_not_allowed')
    expect(calls).toHaveLength(5)
  })

  it('a limited device lists only its own projects and still reads the model catalog', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    setAllowedProjects(db, deviceId, ['p1'])
    const post = (tool: string, body: Record<string, unknown>) => request(build(fake)).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send(body)
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: '2 projects, default blog', data: { items: [{ ref: 'project:shop', id: 'p1', name: 'Shop' }, { ref: 'project:blog', id: 'p2', name: 'Blog' }], total: 2, cloning: [{ ref: 'clone:1' }] }, refs: { default: 'project:blog' }, page: { cursor: null, total: 2, truncated: false } } }
    const listed = await post('specrails_projects', { action: 'list', view: 'detail', limit: 100 })
    expect(listed.status).toBe(200)
    expect(listed.body.data).toEqual({ items: [{ ref: 'project:shop', id: 'p1', name: 'Shop' }], total: 1 })
    expect(listed.body.refs).toBeUndefined()
    expect(listed.body.page.total).toBe(1)
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'ok', data: { items: [] } } }
    expect((await post('specrails_providers', { action: 'models', provider: 'claude' })).status).toBe(200)
    expect((await post('specrails_providers', { action: 'models', provider: 'claude', project: 'blog' })).body.error).toBe('project_not_allowed')
    // The code explorer belongs to a project: one must be named.
    expect((await post('specrails_integrations', { action: 'code_tree' })).body.error).toBe('project_required')
    expect((await post('specrails_projects', { action: 'get', ref: 'project:blog' })).body.error).toBe('project_not_allowed')
    // Building a Spec for a mission of another project does not pass either.
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-blog', 't', 'claude', 'p2')").run()
    expect((await post('specrails_specs', { action: 'record', ref: 'spec:shop/1', options: { op: 'start', mode: 'live', conversation: 'mission:c-blog' } })).body.error).toBe('project_not_allowed')
  })

  it('a limited device reads the inbox of its own projects only', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    setAllowedProjects(db, deviceId, ['p1', 'gone'])
    const post = (body: Record<string, unknown>) => request(build(fake)).post('/v1/mcp/specrails_inbox').set('Authorization', 'Bearer tok').send(body)
    expect((await post({ action: 'list', view: 'detail', limit: 100 })).status).toBe(200)
    // Narrowed to the projects it may see (a grant of a project that is gone is left out).
    expect(calls.at(-1)!.args).toMatchObject({ action: 'list', filter: { project: ['p1'] } })
    expect((await post({ action: 'list', filter: { kind: 'stopped' } })).status).toBe(200)
    expect(calls.at(-1)!.args.filter).toEqual({ kind: 'stopped', project: ['p1'] })
    expect((await post({ action: 'list', filter: { project: 'shop' } })).status).toBe(200)
    expect((await post({ action: 'list', filter: { project: 'blog' } })).body.error).toBe('project_not_allowed')
    expect((await post({ action: 'list', filter: { project: ['p1', 'p2'] } })).status).toBe(403)
    expect((await post({ action: 'done', ref: 'inbox:p2:stopped:1' })).body.error).toBe('project_not_allowed')
    // A device with every project reads the whole inbox, unnarrowed.
    setAllowedProjects(db, deviceId, [])
    await post({ action: 'list' })
    expect(calls.at(-1)!.args).toEqual({ action: 'list' })
  })

  it('what is scheduled is of the computer: one that does not see every project is told of its own, and a list of others is not changed', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    const post = (body: Record<string, unknown>) => request(build(fake)).post('/v1/mcp/specrails_specs').set('Authorization', 'Bearer tok').send({ action: 'schedule', ...body })
    expect([(await post({ options: { view: 'mobile' } })).status, calls.at(-1)!.args]).toEqual([200, { action: 'schedule', options: { view: 'mobile' } }])
    setAllowedProjects(db, deviceId, ['p1', 'gone'])
    await post({ options: { view: 'mobile' }, filter: { project: ['p2'] } })
    expect(calls.at(-1)!.args.filter).toEqual({ project: ['p1'] })
    expect((await post({ refs: ['spec:shop/1', 'spec:blog/2'], options: { op: 'add', at: 'tonight' } })).body.error).toBe('project_not_allowed')
    expect((await post({ refs: ['spec:shop/1'], options: { op: 'add', at: 'tonight' } })).status).toBe(200)
    const list = { ...GROUP, id: 'g1' }, item = (id: string, projectId: string): ScheduleItem => ({ ...ITEM, id, groupId: 'g1', projectId, what: { spec: id === 'a' ? 1 : 2 } })
    createScheduleStore(db).save({ groups: [list], items: [item('a', 'p1')] })
    expect((await post({ ref: 'schedule:g1', options: { op: 'set', spendUsd: 5 } })).status).toBe(200)
    createScheduleStore(db).save({ items: [item('b', 'p2')] })
    for (const op of ['set', 'go_on']) expect((await post({ ref: 'schedule:g1', options: { op } })).body.error, op).toBe('project_not_allowed')
    // What it does to a whole list reaches its own rows only: the action leaves the others out.
    expect((await post({ ref: 'schedule:g1', options: { op: 'remove' } })).status).toBe(200)
  })

  it('one that comes through the cloud is told of the projects that it has too, and may change a list that has others', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db'), ('p3', 'home', 'Home', '/tmp/home', '/tmp/home.db')").run()
    const far = (body: Record<string, unknown>) => answerPhoneFromAfar({ db, call: () => fake }, 'far', 'p1', 'specrails_specs', { action: 'schedule', ...body }, ['p1', 'p2'])
    expect((await far({ options: { view: 'mobile' } })).status).toBe(200)
    expect(calls.at(-1)).toMatchObject({ deviceId: 'cloud:far', args: { filter: { project: ['p1', 'p2'] } } })
    expect([(await far({ refs: ['spec:blog/2'], options: { op: 'now' } })).status, (await far({ refs: ['spec:home/2'], options: { op: 'now' } })).status]).toEqual([200, 403])
    createScheduleStore(db).save({ groups: [{ ...GROUP, id: 'g1' }], items: [{ ...ITEM, id: 'a', groupId: 'g1', projectId: 'p3', what: { spec: 1 } }] })
    expect((await far({ ref: 'schedule:g1', options: { op: 'set', spendUsd: 5 } })).status).toBe(200)
  })

  it('hands a code page\'s source text over verbatim and redacts the rest', async () => {
    const source = 'const root = "/Users/someone/work/app"\nimport x from "/opt/lib/y"\n'
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'src/a.ts lines 1–2 of 2', data: { path: 'src/a.ts', content: source, startLine: 1, fileHash: 'a'.repeat(64), summary: 'Reads /Users/someone/work/app' } } }
    const post = (tool: string, body: Record<string, unknown>) => request(build(fake)).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send(body)
    const read = await post('specrails_integrations', { action: 'code_read', project: 'p1', repository: 'r1', path: 'src/a.ts' })
    expect(read.body.data.content).toBe(source)
    expect(read.body.data.summary).not.toContain('/Users/someone')
    expect(read.body.data).toMatchObject({ path: 'src/a.ts', fileHash: 'a'.repeat(64) })
    // Only for the page asked for: another path, or another action, is redacted whole.
    expect((await post('specrails_integrations', { action: 'code_read', project: 'p1', repository: 'r1', path: 'src/b.ts' })).body.data.content).not.toContain('/Users/someone')
    expect((await post('specrails_specs', { action: 'get', ref: 'spec:p1/1', path: 'src/a.ts' })).body.data.content).not.toContain('/Users/someone')
  })

  it('hands over the sketch of an Intent as it was drawn, and only the sketch', async () => {
    const html = '<p>Saved in /Users/someone/orders.csv</p>'
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'How it will look.', data: { html, note: 'Drawn from /Users/someone/work/app' } } }
    const post = (options: Record<string, unknown>) => request(build(fake)).post('/v1/mcp/specrails_specs').set('Authorization', 'Bearer tok').send({ action: 'record', ref: 'spec:p1/1', options })
    const drawn = (await post({ op: 'sketch' })).body.data
    expect(drawn.html).toBe(html)
    expect(drawn.note).not.toContain('/Users/someone')
    // Any other answer with a page in it is redacted whole.
    expect((await post({ op: 'summary' })).body.data.html).not.toContain('/Users/someone')
  })

  it('requires the device token', async () => {
    expect((await request(build(fake)).post('/v1/mcp/specrails_specs').send({ action: 'list' })).status).toBe(401)
  })

  it('lists only what the phone decides; app settings, terminals and permanent deletes stay on Desktop', () => {
    expect(Object.keys(MOBILE_MCP_ACTIONS).sort()).toEqual(['specrails_inbox', 'specrails_insights', 'specrails_integrations', 'specrails_missions', 'specrails_overview', 'specrails_projects', 'specrails_providers', 'specrails_settings', 'specrails_specs', 'specrails_system'])
    // The cards and their Specs as the phone drives them (record: the Intent, building, delivering, chains); no purge.
    expect([...MOBILE_MCP_ACTIONS.specrails_specs].sort()).toEqual(['attach', 'create', 'delete', 'get', 'list', 'record', 'restore', 'schedule', 'search', 'trash', 'update'])
    // Of Git, only the first commit of a repository that has none.
    expect([...MOBILE_MCP_ACTIONS.specrails_integrations].sort()).toEqual(['code_find', 'code_read', 'code_tree', 'git_initial_commit'])
    // The inbox as the phone handles it; never `act`, which re-dispatches past this list.
    expect([...MOBILE_MCP_ACTIONS.specrails_inbox].sort()).toEqual(['done', 'list', 'open', 'snooze'])
    expect([...MOBILE_MCP_ACTIONS.specrails_overview].sort()).toEqual(['app', 'project'])
    expect([...MOBILE_MCP_ACTIONS.specrails_insights].sort()).toEqual(['limits', 'limits_set', 'quota', 'spend', 'usage'])
    expect([...MOBILE_MCP_ACTIONS.specrails_providers]).toEqual(['models'])
    // The conversation screen: start a mission, talk to it, stop it, manage its queue; a project's repositories.
    for (const action of ['create', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer']) expect(MOBILE_MCP_ACTIONS.specrails_missions.has(action)).toBe(true)
    // Branch a mission (a new one with the history so far, or empty) from the phone.
    expect(MOBILE_MCP_ACTIONS.specrails_missions.has('branch')).toBe(true)
    // A mission waiting for its provider's network: continue now, pause, wait again or stop waiting from its card.
    expect(MOBILE_MCP_ACTIONS.specrails_missions.has('network_wait')).toBe(true)
    expect([...MOBILE_MCP_ACTIONS.specrails_projects].sort()).toEqual(['get', 'list', 'profiles', 'repositories'])
    // A mission's processes only: no terminals, browser, updates or worktrees from the phone.
    expect([...MOBILE_MCP_ACTIONS.specrails_system]).toEqual(['background', 'continuity'])
    // Every listed action exists in the catalog the phone is served.
    const catalog = new Map(v2Catalog().tools.map((tool) => [tool.name, new Set(Object.keys(tool.actions))]))
    for (const [tool, actions] of Object.entries(MOBILE_MCP_ACTIONS)) for (const action of actions) expect(catalog.get(tool)?.has(action), `${tool}(${action})`).toBe(true)
    for (const [tool, actions] of Object.entries(MOBILE_MCP_ACTIONS)) {
      // Permanent removal, settings and machine control stay on Desktop (missions.delete is the reversible trash).
      // A project's own settings are the one exception: specrails_settings set, guarded to project sections.
      for (const forbidden of ['purge', 'set', 'set_many', 'terminals', 'detach', 'remove', 'act', 'code_summary']) {
        if (tool === 'specrails_settings' && forbidden === 'set') continue
        expect(actions.has(forbidden)).toBe(false)
      }
    }
  })
})

describe('mission conversations need every project granted', () => {
  it('refuses a limited device the conversation actions and the mission processes, before any call', async () => {
    _resetAclColumnCacheForTests()
    const db = initDesktopDb(':memory:')
    const deviceId = createDevice(db, { name: 'Phone', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' }).id
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db')").run()
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-shop', 't', 'claude', 'p1')").run()
    const calls: string[] = []
    const app = express()
    app.use(express.json())
    app.use(createMobileRouter({ db, currentFingerprint: () => 'fp', mcpCall: () => async (_id, tool, args) => { calls.push(`${tool}.${String(args.action)}`); return { content: [], structuredContent: { v: 2, ok: true, summary: '', data: {} } } } }))
    const post = (tool: string, body: Record<string, unknown>) => request(app).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send(body)
    const mission = { ref: 'mission:c-shop', project: 'p1' }
    // Full access: every one goes through.
    for (const [tool, body] of [
      ['specrails_missions', { action: 'get', ...mission, options: { view: 'mobile' } }],
      ['specrails_missions', { action: 'list', filter: { project: 'p1' }, options: { view: 'mobile' } }],
      ['specrails_missions', { action: 'create', project: 'p1', provider: 'claude' }],
      ['specrails_missions', { action: 'send', ...mission, message: 'hi', options: { queueId: 'q1', waitMs: 0 } }],
      ['specrails_missions', { action: 'queue_steer', ...mission, options: { queueId: 'q1' } }],
      ['specrails_system', { action: 'background', project: 'p1', op: 'list', options: { mission: 'mission:c-shop' } }],
    ] as const) expect((await post(tool, body)).status, `${tool} ${body.action}`).toBe(200)
    expect(calls).toHaveLength(6)
    // Limited to its own project: still refused (a mission's agent reaches past its pin).
    setAllowedProjects(db, deviceId, ['p1'])
    for (const body of [{ action: 'get', ...mission, options: { view: 'mobile' } }, { action: 'send', ...mission, message: 'hi' }, { action: 'abort', ...mission }, { action: 'create', project: 'p1' }]) {
      const res = await post('specrails_missions', body)
      expect(res.status).toBe(403)
      expect(res.body.error).toBe('missions_unavailable')
    }
    expect((await post('specrails_system', { action: 'background', project: 'p1', op: 'list', options: { mission: 'mission:c-shop' } })).body.error).toBe('missions_unavailable')
    // The project-scoped reads stay available to it.
    expect((await post('specrails_missions', { action: 'get', ...mission })).status).toBe(200)
    expect(calls).toHaveLength(7)
  })
})

describe('phone-only argument guards', () => {
  it('a mission\'s processes only: named mission, list, logs and kill; never start', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    const background = (args: Record<string, unknown>) => mobileArgumentRefusal('specrails_system', 'background', { action: 'background', project: 'p1', options: { mission: 'mission:c1' }, ...args })
    for (const op of ['list', 'logs', 'kill', undefined]) expect(background({ op })).toBeNull()
    expect(background({ op: 'start' })).not.toBeNull()
    expect(background({ op: 'list', options: {} })).toMatch(/mission/)
    expect(background({ op: 'list', options: { mission: 'spec:p1/1' } })).toMatch(/mission/)
    expect(background({ op: 'list', project: undefined })).toMatch(/project/)
  })

  it('attach needs the bytes inline and a plain file name, never a Desktop path', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    const attach = (options: Record<string, unknown>) => mobileArgumentRefusal('specrails_missions', 'attach', { action: 'attach', ref: 'mission:x', options })
    expect(attach({ file: '/Users/someone/.ssh/id_rsa' })).not.toBeNull()
    expect(attach({ file: '~/secrets.txt', base64: 'aGk=' })).not.toBeNull()
    expect(attach({ file: '../x.png', base64: 'aGk=' })).not.toBeNull()
    expect(attach({ file: 'photo.jpg', base64: 'aGk=' })).toBeNull()
    expect(mobileArgumentRefusal('specrails_missions', 'update', { title: 'x' })).toBeNull()
    // Every attach, whatever the tool (a spec photo too).
    expect(mobileArgumentRefusal('specrails_specs', 'attach', { options: { file: '/etc/hosts' } })).not.toBeNull()
  })

  it('the phone reaches a project\'s settings, never the app\'s', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    expect([...MOBILE_MCP_ACTIONS.specrails_settings]).toEqual(['get', 'set'])
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', options: { sections: ['agent_instructions', 'budget', 'branch'] } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', section: 'subagents', values: { allowSubagents: true } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_settings', 'get', { section: 'budget' })).toMatch(/project/)
    expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', section: 'webhooks', values: {} })).toMatch(/Project settings only/)
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', options: { sections: ['general', 'mobile'] } })).toMatch(/Project settings only/)
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', options: { sections: ['guardrails'] } })).toMatch(/Project settings only/)
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1' })).toMatch(/Project settings only/)
    // What a write changes is its section: a list for reading beside it opens no other.
    for (const section of ['external_mcp', 'mobile', 'webhooks', 'mcp']) {
      expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', section, values: {}, options: { sections: ['rules'] } }), section).toMatch(/Project settings only/)
      expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', section, options: { sections: ['rules'] } }), section).toMatch(/Project settings only/)
    }
    expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', values: {}, options: { sections: ['rules'] } })).toMatch(/Project settings only/)
  })
})

describe('the history of a Spec from a phone', () => {
  it('is read and a version brought back; taking something out of it is done at a computer', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    const record = (options?: unknown) => mobileArgumentRefusal('specrails_specs', 'record', { action: 'record', ref: 'spec:shop/7', ...(options === undefined ? {} : { options }) })
    for (const options of [undefined, {}, { op: 'history' }, { op: 'history', version: 'c1' }, { op: 'bring_back', version: 'c1' }, { op: 'save' }]) expect(record(options), JSON.stringify(options)).toBeNull()
    for (const op of ['forget_version', 'clear_history', ' clear_history ']) expect(record({ op, version: 'c1' }), op).toMatch(/cannot be undone/)
  })
})

describe('cloud profiles from a phone', () => {
  it('reads them, syncs and takes a Spec over; who gets in, the code and what goes in or out stay on Desktop', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    const profiles = (options?: unknown) => mobileArgumentRefusal('specrails_projects', 'profiles', { action: 'profiles', ...(options === undefined ? {} : { options }) })
    for (const options of [undefined, {}, { op: 'list' }, { op: 'sync' }, { op: 'take_over' }, { op: 'continue_mission' }]) expect(profiles(options), JSON.stringify(options)).toBeNull()
    for (const op of ['use', 'create', 'rename', 'delete', 'share', 'open', 'leave', 'remove', 'resolve', 'sign_in', 'sign_out', 'confirm', 'approve', 'rename_computer', 'remove_computer', 'phone_notices', 'test_notice', 'recovery_create', 'recovery_use', '', 7, ['sync'], null]) expect(profiles({ op }), String(op)).toMatch(/decided on Desktop/)
    expect(mobileArgumentRefusal('specrails_projects', 'list', {})).toBeNull()
  })

  it('a limited device takes over in its own projects, and is not shown the others', async () => {
    _resetAclColumnCacheForTests()
    const db = initDesktopDb(':memory:')
    const deviceId = createDevice(db, { name: 'Phone', platform: 'ios', tokenHash: hashToken('tok'), certFingerprint: 'fp' }).id
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    const calls: Array<Record<string, unknown>> = []
    const app = express()
    app.use(express.json())
    app.use(createMobileRouter({ db, currentFingerprint: () => 'fp', mcpCall: () => async (_id, _tool, args) => { calls.push(args); return { content: [], structuredContent: { v: 2, ok: true, summary: '', data: {} } } } }))
    const post = (body: Record<string, unknown>) => request(app).post('/v1/mcp/specrails_projects').set('Authorization', 'Bearer tok').send({ action: 'profiles', ...body })
    expect((await post({})).status).toBe(200)
    setAllowedProjects(db, deviceId, ['p1'])
    for (const body of [{}, { project: 'shop' }, { project: 'shop', options: { op: 'sync' } }]) expect((await post(body)).body.error).toBe('project_not_allowed')
    expect((await post({ ref: 'spec:shop/7', options: { op: 'take_over' } })).status).toBe(200)
    expect((await post({ ref: 'spec:blog/7', options: { op: 'take_over' } })).body.error).toBe('project_not_allowed')
    expect((await post({ options: { op: 'take_over' } })).body.error).toBe('project_required')
    // Missions are only for a device that has every project, also those of one of its own.
    db.prepare("INSERT INTO agent_conversations (id, provider, pinned_project_id) VALUES ('c-shop', 'claude', 'p1')").run()
    const goOn = { ref: 'mission:c-shop', options: { op: 'continue_mission' } }
    expect((await post(goOn)).body.error).toBe('project_not_allowed')
    expect(calls).toHaveLength(2)
    setAllowedProjects(db, deviceId, [])
    expect((await post(goOn)).status).toBe(200)
    expect(calls[2]).toMatchObject(goOn)
  })
})

describe('relativeCodePath', () => {
  it('accepts repository-relative paths only', () => {
    for (const ok of ['main.ts', 'src/app/main.ts', '.env', 'a/.github/x.yml']) expect(relativeCodePath(ok), ok).toBe(true)
    for (const bad of ['', '../secret', '/etc/passwd', 'C:\\private', 'src/../secret', 'src//secret', 'src/./secret', 'a\u0000b', 'x'.repeat(4097), 42]) expect(relativeCodePath(bad), String(bad)).toBe(false)
  })
})
