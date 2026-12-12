import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { claudeAdapter } from '../../../providers/claude-adapter'
import type { MissionRoleRouting, RoleRouting } from '../../../shared/agent-role-settings'
import { createAgentRolesRouter } from '../adapters/http'
import { createSessionRoleResolver, type RoleConversation } from '../adapters/runtime'

function harness(routing: RoleRouting = 'inherit') {
  const conversations = new Map<string, RoleConversation>([['m1', { provider: 'claude', model: 'opus', reasoning_effort: 'high', pinned_project_id: 'p1' }]])
  const resolver = createSessionRoleResolver({
    conversation: (id) => conversations.get(id) ?? null,
    provider: (id) => { if (id !== 'claude') throw new Error('unknown'); return claudeAdapter },
    routing: () => routing,
    projectRoles: (projectId) => projectId === 'p1' ? { runner: { model: 'fast' } } : null,
  })
  const app = express()
  app.use(express.json())
  app.use('/api/agent', createAgentRolesRouter({
    read: (id) => { const roles = resolver(id); return roles ? { resolved: roles.resolved, override: roles.override } : null },
    save: (id, override: MissionRoleRouting | null) => {
      const conversation = conversations.get(id)
      if (!conversation) return false
      conversations.set(id, { ...conversation, ...(override ? { roleRouting: override } : { roleRouting: undefined }) })
      return true
    },
  }))
  return app
}

describe('mission helper roles over HTTP', () => {
  it('reads the effective helpers: project setting over the app routing, same provider only', async () => {
    const res = await request(harness()).get('/api/agent/conversations/m1/roles')
    expect(res.status).toBe(200)
    expect(res.body.roleRouting).toBeNull()
    const roles = Object.fromEntries(res.body.roles.roles.map((role: { id: string }) => [role.id, role]))
    expect(roles.builder).toMatchObject({ model: 'opus', inherits: true, source: 'app' })
    expect(roles.runner).toMatchObject({ model: 'haiku', inherits: false, source: 'project' })
    expect(res.body.roles.differs).toBe(true)
  })

  it('"use the mission model for everything" is the mission\'s own switch and clears with null', async () => {
    const app = harness()
    const on = await request(app).patch('/api/agent/conversations/m1/roles').send({ roleRouting: { useMissionModel: true } })
    expect(on.status).toBe(200)
    expect(on.body.roleRouting).toEqual({ useMissionModel: true })
    expect(on.body.roles.differs).toBe(false)
    const off = await request(app).patch('/api/agent/conversations/m1/roles').send({ roleRouting: null })
    expect(off.body.roleRouting).toBeNull()
    expect(off.body.roles.differs).toBe(true)
  })

  it('validates the body and the conversation', async () => {
    const app = harness()
    expect((await request(app).patch('/api/agent/conversations/m1/roles').send({})).status).toBe(400)
    expect((await request(app).patch('/api/agent/conversations/m1/roles').send({ roleRouting: { roles: { reviewer: {} } } })).status).toBe(400)
    expect((await request(app).patch('/api/agent/conversations/nope/roles').send({ roleRouting: null })).status).toBe(404)
    expect((await request(app).get('/api/agent/conversations/nope/roles')).status).toBe(404)
  })

  it('an unknown provider resolves without helper agents instead of failing', async () => {
    const resolver = createSessionRoleResolver({
      conversation: () => ({ provider: 'mystery', model: null, reasoning_effort: null, pinned_project_id: null }),
      provider: () => { throw new Error('unknown provider') },
      routing: () => 'tiered',
      projectRoles: () => null,
    })
    expect(resolver('x')).toMatchObject({ support: null, resolved: { supported: false, differs: false } })
  })
})
