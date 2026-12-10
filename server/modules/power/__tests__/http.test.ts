import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createPowerController } from '../application'
import { registerPowerRoutes } from '../adapters/http'

describe('GET /power', () => {
  it('answers what keeps the machine awake, who asks and what the person can count on', async () => {
    const power = createPowerController({
      platform: 'darwin', serverPid: 10, mode: () => 'runs', powerSource: () => 'battery',
      spawn: () => ({ pid: 11, stop() {}, onExit() {} }),
    })
    const router = express.Router()
    registerPowerRoutes(router, { power })
    const app = express().use('/api', router)
    expect((await request(app).get('/api/power')).body).toMatchObject({ mode: 'runs', platform: 'darwin', state: 'idle', guarantee: 'none', holders: [], note: null })
    power.hold('run:demo/r1')
    const held = (await request(app).get('/api/power')).body
    expect(held).toMatchObject({ state: 'held', guarantee: 'idle-sleep-prevented', holders: ['run:demo/r1'], powerSource: 'battery' })
    expect(held.note).toContain('closing the lid')
    expect(typeof held.since).toBe('string')
  })
})
