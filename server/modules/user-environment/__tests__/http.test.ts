import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createUserEnvironmentRouter } from '../adapters/http'
import { validateUserEnvironmentPatch, type UserEnvironmentSetting, type UserEnvironmentView } from '../domain'

function harness() {
  let setting: UserEnvironmentSetting = { carry: true }
  const asked: Array<string | null> = []
  const app = express()
  app.use(express.json())
  app.use('/api', createUserEnvironmentRouter({
    view: async (projectId): Promise<UserEnvironmentView> => { asked.push(projectId); return { detectedAt: '2026-12-12T10:00:00.000Z', carry: setting.carry, providers: [] } },
    knownProject: (projectId) => projectId === 'p1',
    save: (patch) => { setting = validateUserEnvironmentPatch(patch); return setting },
  }))
  return { app, asked }
}

describe('/api/user-environment', () => {
  it('reads the app-wide view, or a project\'s, and refuses an unknown project', async () => {
    const { app, asked } = harness()
    expect((await request(app).get('/api/user-environment')).body).toEqual({ detectedAt: '2026-12-12T10:00:00.000Z', carry: true, providers: [] })
    await request(app).get('/api/user-environment?projectId=p1').expect(200)
    await request(app).get('/api/user-environment?projectId=nope').expect(404)
    expect(asked).toEqual([null, 'p1'])
  })

  it('patches the one setting strictly', async () => {
    const { app } = harness()
    const off = await request(app).patch('/api/user-environment').send({ carry: false }).expect(200)
    expect(off.body.carry).toBe(false)
    expect((await request(app).patch('/api/user-environment').send({ carry: 'no' }).expect(400)).body.error).toMatch(/carry must be true or false/)
    expect((await request(app).patch('/api/user-environment').send({ carry: true, hooks: [] }).expect(400)).body.error).toMatch(/only carry/)
  })
})
