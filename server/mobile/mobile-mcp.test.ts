import { describe, it, expect, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { initDesktopDb } from '../desktop-db'
import type { DbInstance } from '../db'
import { createDevice, hashToken, setAllowedProjects, _resetAclColumnCacheForTests } from './mobile-devices'
import { createMobileRouter } from './mobile-router'
import { MOBILE_MCP_ACTIONS, relativeCodePath, type MobileMcpCall } from './mobile-mcp'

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
    const res = await request(build(fake)).post('/v1/mcp/specrails_deliveries').set('Authorization', 'Bearer tok')
      .send({ action: 'decide', ref: 'delivery:1', decision: 'create_pr', confirm: 'tok-1', lang: 'es' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ v: 2, ok: true })
    expect(calls).toEqual([{ deviceId, tool: 'specrails_deliveries', args: { action: 'decide', ref: 'delivery:1', decision: 'create_pr', confirm: 'tok-1', lang: 'es' } }])
  })

  it('refuses tools and actions off the phone list', async () => {
    const app = build(fake)
    for (const [tool, action] of [['specrails_settings', 'set'], ['specrails_deliveries', 'pr_ci_offer'], ['specrails_system', 'terminals'], ['../etc', 'get']]) {
      const res = await request(app).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send({ action })
      expect(res.status, `${tool}(${action})`).toBeGreaterThanOrEqual(400)
      expect(res.status).toBeLessThan(500)
    }
    expect(calls).toEqual([])
  })

  it('keeps repository-relative file paths and drops machine paths from the envelope', async () => {
    reply = { content: [], structuredContent: { v: 2, ok: true, summary: 'Worktree /Users/someone/x/y ready', untrusted: ['/data/files/0/title', '/Users/x y'], data: { files: [{ path: 'src/app.ts' }, { path: '/Users/someone/secret' }, { path: '../outside' }], worktreePath: '/tmp/a/b' } } }
    const res = await request(build(fake)).post('/v1/mcp/specrails_deliveries').set('Authorization', 'Bearer tok').send({ action: 'get', ref: 'delivery:1' })
    expect(res.body.data.files).toEqual([{ path: 'src/app.ts' }, {}, {}])
    expect(res.body.summary).not.toContain('/Users/someone')
    expect(res.body.untrusted).toEqual(['/data/files/0/title'])
  })

  it('answers 503 before the MCP manager is up', async () => {
    expect((await request(build(null)).post('/v1/mcp/specrails_deliveries').set('Authorization', 'Bearer tok').send({ action: 'list' })).status).toBe(503)
  })

  it('a device limited to some projects reaches only calls inside them', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-shop', 't', 'claude', 'p1'), ('c-home', 't', 'claude', NULL), ('c-blog', 't', 'claude', 'p2')").run()
    setAllowedProjects(db, deviceId, ['p1'])
    const post = (tool: string, body: Record<string, unknown>) => request(build(fake)).post(`/v1/mcp/${tool}`).set('Authorization', 'Bearer tok').send(body)
    // Named project, project refs, a mission pinned there and an inbox item of it pass.
    expect((await post('specrails_deliveries', { action: 'list', project: 'shop' })).status).toBe(200)
    expect((await post('specrails_deliveries', { action: 'get', ref: 'delivery:shop/d1' })).status).toBe(200)
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-shop' })).status).toBe(200)
    expect((await post('specrails_missions', { action: 'list', filter: { project: 'p1' } })).status).toBe(200)
    expect((await post('specrails_inbox', { action: 'open', ref: 'inbox:p1:review:d1' })).status).toBe(200)
    // App-wide reads, other projects, Home missions and unknown projects do not.
    expect((await post('specrails_deliveries', { action: 'list' })).body.error).toBe('project_required')
    expect((await post('specrails_deliveries', { action: 'get', ref: 'delivery:blog/d1' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_deliveries', { action: 'get', project: 'shop', ref: 'delivery:blog/d1' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-home' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_missions', { action: 'get', ref: 'mission:c-blog' })).body.error).toBe('project_not_allowed')
    expect((await post('specrails_specs', { action: 'get', project: 'nope', ref: 'spec:nope/1' })).body.error).toBe('project_not_allowed')
    expect(calls).toHaveLength(5)
  })

  it('a limited device lists only its own projects and still reads the model and loop catalogs', async () => {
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
    expect((await post('specrails_integrations', { action: 'loops_list', limit: 100 })).status).toBe(200)
    expect((await post('specrails_providers', { action: 'models', provider: 'claude' })).status).toBe(200)
    expect((await post('specrails_providers', { action: 'models', provider: 'claude', project: 'blog' })).body.error).toBe('project_not_allowed')
    // Profiles belong to a project: one must be named.
    expect((await post('specrails_providers', { action: 'profiles_list', provider: 'claude' })).body.error).toBe('project_required')
    expect((await post('specrails_projects', { action: 'get', ref: 'project:blog' })).body.error).toBe('project_not_allowed')
    // A launch for a mission of another project does not pass either.
    db.prepare("INSERT INTO agent_conversations (id, title, provider, pinned_project_id) VALUES ('c-blog', 't', 'claude', 'p2')").run()
    expect((await post('specrails_runs', { action: 'launch', project: 'shop', target: { rail: 0 }, options: { mission: 'mission:c-blog' } })).body.error).toBe('project_not_allowed')
  })

  it('a limited device reads the inbox of its own projects only', async () => {
    db.prepare("INSERT INTO projects (id, slug, name, path, db_path) VALUES ('p1', 'shop', 'Shop', '/tmp/shop', '/tmp/shop.db'), ('p2', 'blog', 'Blog', '/tmp/blog', '/tmp/blog.db')").run()
    setAllowedProjects(db, deviceId, ['p1', 'gone'])
    const post = (body: Record<string, unknown>) => request(build(fake)).post('/v1/mcp/specrails_inbox').set('Authorization', 'Bearer tok').send(body)
    expect((await post({ action: 'list', view: 'detail', limit: 100 })).status).toBe(200)
    // Narrowed to the projects it may see (a grant of a project that is gone is left out).
    expect(calls.at(-1)!.args).toMatchObject({ action: 'list', filter: { project: ['p1'] } })
    expect((await post({ action: 'list', filter: { kind: 'review' } })).status).toBe(200)
    expect(calls.at(-1)!.args.filter).toEqual({ kind: 'review', project: ['p1'] })
    expect((await post({ action: 'list', filter: { project: 'shop' } })).status).toBe(200)
    expect((await post({ action: 'list', filter: { project: 'blog' } })).body.error).toBe('project_not_allowed')
    expect((await post({ action: 'list', filter: { project: ['p1', 'p2'] } })).status).toBe(403)
    expect((await post({ action: 'done', ref: 'inbox:p2:review:d1' })).body.error).toBe('project_not_allowed')
    // A device with every project reads the whole inbox, unnarrowed.
    setAllowedProjects(db, deviceId, [])
    await post({ action: 'list' })
    expect(calls.at(-1)!.args).toEqual({ action: 'list' })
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
    expect((await post('specrails_deliveries', { action: 'get', ref: 'delivery:1', path: 'src/a.ts' })).body.data.content).not.toContain('/Users/someone')
  })

  it('requires the device token', async () => {
    expect((await request(build(fake)).post('/v1/mcp/specrails_deliveries').send({ action: 'list' })).status).toBe(401)
  })

  it('lists only review and decision actions; app settings, terminals and permanent deletes stay on Desktop', () => {
    expect(Object.keys(MOBILE_MCP_ACTIONS).sort()).toEqual(['specrails_blueprint', 'specrails_deliveries', 'specrails_inbox', 'specrails_insights', 'specrails_integrations', 'specrails_missions', 'specrails_overview', 'specrails_projects', 'specrails_providers', 'specrails_rails', 'specrails_runs', 'specrails_settings', 'specrails_specs', 'specrails_system'])
    expect([...MOBILE_MCP_ACTIONS.specrails_deliveries]).toEqual(['list', 'get', 'decide'])
    // A chain from the inbox: read, resume, auto-advance, cancel; never launch a milestone from the phone.
    expect([...MOBILE_MCP_ACTIONS.specrails_blueprint].sort()).toEqual(['chain_auto_advance', 'chain_cancel', 'chain_get', 'chain_resume'])
    // The backlog, the rails and the runs as the phone drives them; no purge, no rail removal, no loop editing.
    expect([...MOBILE_MCP_ACTIONS.specrails_specs].sort()).toEqual(['addendum_add', 'addendum_dismiss', 'addendum_reopen', 'addendum_update', 'attach', 'create', 'delete', 'get', 'list', 'record', 'restore', 'search', 'trash', 'update'])
    expect([...MOBILE_MCP_ACTIONS.specrails_runs].sort()).toEqual(['diagnose', 'dismiss', 'get', 'launch', 'launch_all', 'limit', 'list', 'pause', 'queue', 'remedy', 'resume', 'settle', 'steer', 'stop'])
    expect([...MOBILE_MCP_ACTIONS.specrails_rails].sort()).toEqual(['configure', 'create', 'list', 'rename'])
    expect([...MOBILE_MCP_ACTIONS.specrails_integrations].sort()).toEqual(['code_find', 'code_read', 'code_tree', 'loops_list'])
    // The inbox as the phone decides it; never `act`, which re-dispatches past this list.
    expect([...MOBILE_MCP_ACTIONS.specrails_inbox].sort()).toEqual(['answer', 'approve', 'done', 'list', 'open', 'reject', 'snooze'])
    // Explore: start a chat, talk, stop a reply; never rename or delete one.
    for (const action of ['chat_create', 'chat_send', 'chat_abort']) expect(MOBILE_MCP_ACTIONS.specrails_missions.has(action)).toBe(true)
    for (const action of ['chat_update', 'chat_delete', 'chat_list']) expect(MOBILE_MCP_ACTIONS.specrails_missions.has(action)).toBe(false)
    expect([...MOBILE_MCP_ACTIONS.specrails_providers].sort()).toEqual(['models', 'profiles_list'])
    // The conversation screen: start a mission, talk to it, stop it, manage its queue; a project's repositories.
    for (const action of ['create', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer']) expect(MOBILE_MCP_ACTIONS.specrails_missions.has(action)).toBe(true)
    // Branch a mission (a new one with the history so far, or empty) from the phone.
    expect(MOBILE_MCP_ACTIONS.specrails_missions.has('branch')).toBe(true)
    // A mission waiting for its provider's network: continue now, pause, wait again or stop waiting from its card.
    expect(MOBILE_MCP_ACTIONS.specrails_missions.has('network_wait')).toBe(true)
    expect([...MOBILE_MCP_ACTIONS.specrails_projects].sort()).toEqual(['get', 'list', 'repositories'])
    // A mission's processes only: no terminals, browser, updates or worktrees from the phone.
    expect([...MOBILE_MCP_ACTIONS.specrails_system]).toEqual(['background', 'continuity'])
    for (const [tool, actions] of Object.entries(MOBILE_MCP_ACTIONS)) {
      // Permanent removal, settings and machine control stay on Desktop (missions.delete is the reversible trash).
      // A project's own settings are the one exception: specrails_settings set, guarded to project sections.
      for (const forbidden of ['purge', 'set', 'set_many', 'terminals', 'chat_delete', 'detach', 'remove', 'cancel', 'delete_history', 'loops_delete', 'profiles_delete', 'act', 'code_summary']) {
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
      ['specrails_missions', { action: 'create', project: 'p1', provider: 'claude', options: { tierLevel: 1 } }],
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
    expect(background({ op: 'list', options: { mission: 'run:p1/r1' } })).toMatch(/mission/)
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

  it('the phone launches rails and specs, never a raw command or a template', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    expect(mobileArgumentRefusal('specrails_runs', 'launch', { project: 'p1', target: { rail: 0 } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_runs', 'launch', { project: 'p1', target: { specIds: [3] } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_runs', 'launch', { project: 'p1', target: { command: '/specrails:implement #1' } })).not.toBeNull()
    expect(mobileArgumentRefusal('specrails_runs', 'launch', { project: 'p1', target: { template: 't1' } })).not.toBeNull()
  })

  it('the phone reaches a project\'s settings, never the app\'s', async () => {
    const { mobileArgumentRefusal } = await import('./mobile-mcp')
    expect([...MOBILE_MCP_ACTIONS.specrails_settings]).toEqual(['get', 'set'])
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', options: { sections: ['general', 'budget', 'branch'] } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', section: 'subagents', values: { allowSubagents: true } })).toBeNull()
    expect(mobileArgumentRefusal('specrails_settings', 'get', { section: 'budget' })).toMatch(/project/)
    expect(mobileArgumentRefusal('specrails_settings', 'set', { project: 'p1', section: 'webhooks', values: {} })).toMatch(/Project settings only/)
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1', options: { sections: ['general', 'mobile'] } })).toMatch(/Project settings only/)
    expect(mobileArgumentRefusal('specrails_settings', 'get', { project: 'p1' })).toMatch(/Project settings only/)
  })
})

describe('relativeCodePath', () => {
  it('accepts repository-relative paths only', () => {
    for (const ok of ['main.ts', 'src/app/main.ts', '.env', 'a/.github/x.yml']) expect(relativeCodePath(ok), ok).toBe(true)
    for (const bad of ['', '../secret', '/etc/passwd', 'C:\\private', 'src/../secret', 'src//secret', 'src/./secret', 'a\u0000b', 'x'.repeat(4097), 42]) expect(relativeCodePath(bad), String(bad)).toBe(false)
  })
})
