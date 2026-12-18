import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerExecutionSlotsRoutes } from '../adapters/http'
import { bindExecutionSlots } from '../runtime/binding'
import { SlotReleaseError } from '../domain'
import type { ExecutionSlotsService } from '../runtime/service'

function app() {
  const server = express()
  server.use(express.json())
  const router = express.Router()
  registerExecutionSlotsRoutes(router)
  server.use('/api', router)
  return server
}

const snapshot = { available: true, classes: [{ key: 'machine/heavy', scope: 'machine', name: 'heavy', capacity: 1, declared: true, projects: ['p1'], holders: [], queue: [] }] }

function bind(overrides: Partial<ExecutionSlotsService> = {}) {
  const service = {
    snapshot: vi.fn((projectId?: string | null) => (projectId === 'p2' ? { available: true, classes: [] } : snapshot)),
    preview: vi.fn(() => ({ mode: 'force' as const, holder: { class: 'machine/heavy', slot: 0, pid: 7, label: 'web', since: 's' } })),
    release: vi.fn(async () => ({ mode: 'force' as const, class: 'machine/heavy', slot: 0, pid: 7, label: 'web', released: true as const })),
    dispose: vi.fn(),
    ...overrides,
  } as unknown as ExecutionSlotsService
  bindExecutionSlots(service)
  return service
}

afterEach(() => bindExecutionSlots(null))

describe('GET /api/execution-slots', () => {
  it('answers unavailable without a bound service', async () => {
    expect((await request(app()).get('/api/execution-slots')).body).toEqual({ available: false, classes: [] })
  })

  it('answers the snapshot, narrowed to a project when asked', async () => {
    const service = bind()
    expect((await request(app()).get('/api/execution-slots')).body).toEqual(snapshot)
    expect((await request(app()).get('/api/execution-slots?projectId=p2')).body.classes).toEqual([])
    expect(service.snapshot).toHaveBeenLastCalledWith('p2')
  })
})

describe('POST /api/execution-slots/release', () => {
  const force = { mode: 'force', class: 'machine/heavy', slot: 0, pid: 7 }

  it('answers 409 with a preview until confirmed, then releases', async () => {
    const service = bind()
    const first = await request(app()).post('/api/execution-slots/release').send(force)
    expect(first.status).toBe(409)
    expect(first.body).toMatchObject({ code: 'confirmation_required', preview: { holder: { pid: 7 } } })
    expect(service.release).not.toHaveBeenCalled()
    const preview = await request(app()).post('/api/execution-slots/release').send({ ...force, preview: true })
    expect(preview.status).toBe(200)
    expect(preview.body.preview.mode).toBe('force')
    const done = await request(app()).post('/api/execution-slots/release').send({ ...force, confirmed: true })
    expect(done.body).toEqual({ ok: true, result: { mode: 'force', class: 'machine/heavy', slot: 0, pid: 7, label: 'web', released: true } })
    expect(service.release).toHaveBeenCalledWith({ mode: 'force', key: 'machine/heavy', slot: 0, pid: 7, confirmed: true })
  })

  it('maps bad input, a changed holder and a missing service to their statuses', async () => {
    expect((await request(app()).post('/api/execution-slots/release').send({ mode: 'stale', confirmed: true })).status).toBe(503)
    bind({ release: vi.fn(async () => { throw new SlotReleaseError('changed hands', 'changed') }) })
    expect((await request(app()).post('/api/execution-slots/release').send({ mode: 'all' })).status).toBe(400)
    const changed = await request(app()).post('/api/execution-slots/release').send({ ...force, confirmed: true })
    expect(changed.status).toBe(409)
    expect(changed.body.code).toBe('changed')
  })
})
