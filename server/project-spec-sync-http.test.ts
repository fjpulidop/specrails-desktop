import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import type { ProjectSpecSync, SpecSyncStatus } from './project-context-delegation'
import { registerSpecSyncHttp } from './project-spec-sync-http'

const STATUS: SpecSyncStatus = { enabled: true, state: 'current', step: { ref: 'step:game/a', state: 'integrated', at: '2026-12-14T10:00:00.000Z' }, syncedAt: '2026-12-14T10:02:00.000Z', health: null, checking: false, checks: null, review: null, history: [], repositories: [] }

function app(sync?: Partial<ProjectSpecSync>) {
  const service = sync ? { enabled: () => true, status: vi.fn(async () => STATUS), sync: vi.fn(async () => ({ started: true as const, step: 'step:game/b' })), check: vi.fn(async () => ({ started: true as const, step: 'step:game/c' })), notes: async () => null, tellAgent: vi.fn(async () => ({ sent: true })), ...sync } as ProjectSpecSync : undefined
  const server = express()
  server.use(express.json())
  const router = express.Router()
  registerSpecSyncHttp(router, () => service)
  server.use('/api/projects', router)
  return { server, service }
}

describe('the living spec over HTTP', () => {
  it('reads where the spec of an Intent stands', async () => {
    const { server, service } = app({})
    const res = await request(server).get('/api/projects/p1/flow/f1/spec')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ spec: STATUS })
    expect(service!.status).toHaveBeenCalledWith('f1', { fresh: false })
    await request(server).get('/api/projects/p1/flow/f1/spec?fresh=1')
    expect(service!.status).toHaveBeenLastCalledWith('f1', { fresh: true })
  })

  it('starts a pre-hand-off and hands the notes to the agent', async () => {
    const { server, service } = app({})
    expect((await request(server).post('/api/projects/p1/flow/f1/pre-hand-off').send({})).body).toEqual({ started: true, step: 'step:game/c', spec: STATUS })
    expect(service!.check).toHaveBeenCalledWith('f1')
    expect(service!.sync).not.toHaveBeenCalled()
    expect((await request(server).post('/api/projects/p1/flow/f1/spec/tell-agent').send({})).body).toEqual({ sent: true })
    expect((await request(app().server).post('/api/projects/p1/flow/f1/spec/tell-agent').send({})).status).toBe(409)
  })

  it('starts a sync on request (never as an automatic one) and answers the step with the status', async () => {
    const { server, service } = app({})
    const res = await request(server).post('/api/projects/p1/flow/f1/spec-sync').send({})
    expect(res.body).toEqual({ started: true, step: 'step:game/b', spec: STATUS })
    expect(service!.sync).toHaveBeenCalledWith('f1')
    const refused = app({ sync: vi.fn(async () => ({ started: false as const, reason: 'already_running' as const, step: 'step:game/a' })) })
    expect((await request(refused.server).post('/api/projects/p1/flow/f1/spec-sync').send({})).body).toMatchObject({ started: false, reason: 'already_running', step: 'step:game/a' })
  })

  it('refuses a malformed Intent id, a project without the service, and reports a refused step as a conflict', async () => {
    expect((await request(app({}).server).get('/api/projects/p1/flow/a%20b/spec')).status).toBe(400)
    const none = await request(app().server).post('/api/projects/p1/flow/f1/spec-sync').send({})
    expect(none.status).toBe(409)
    expect(none.body).toEqual({ error: 'feature_unavailable' })
    const refused = app({ sync: vi.fn(async () => { throw Object.assign(new Error('Core could not be loaded'), { code: 'runner_unavailable' }) }) })
    const res = await request(refused.server).post('/api/projects/p1/flow/f1/spec-sync').send({})
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'runner_unavailable', detail: 'Core could not be loaded' })
    const broken = app({ status: vi.fn(async () => { throw new Error('disk') }) })
    expect((await request(broken.server).get('/api/projects/p1/flow/f1/spec')).status).toBe(500)
  })
})
