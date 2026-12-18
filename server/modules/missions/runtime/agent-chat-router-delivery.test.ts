// The mission routes for input delivery and autonomy (zero-config: defaults
// work, settings are optional overrides).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'

import { initDesktopDb, type DbInstance } from '../../../desktop-db'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from './agent-chat-manager'
import { createAgentChatRouter } from './agent-chat-router'
import { enqueueAgentInput } from './agent-input-store'

let db: DbInstance
let manager: AgentChatManager
let broadcasts: Array<Record<string, unknown>>

beforeEach(() => {
  process.env.SPECRAILS_MISSION_SUPERVISOR_MS = '0'
  db = initDesktopDb(':memory:')
  broadcasts = []
  manager = new AgentChatManager((message) => broadcasts.push(message as unknown as Record<string, unknown>), db, 4200, null)
})
afterEach(async () => {
  await manager.shutdown()
  delete process.env.SPECRAILS_MISSION_SUPERVISOR_MS
  vi.restoreAllMocks()
  db.close()
})

function app() {
  const server = express()
  server.use(express.json())
  server.use('/api/agent', createAgentChatRouter({ manager, desktopDb: db }))
  return server
}

describe('mission autonomy routes', () => {
  it('reads the defaults with nothing configured, changes one field, resets, and reports the mission in GET', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku', tierLevel: 3 })
    const read = await request(app()).get(`/api/agent/conversations/${conversation.id}/autonomy`)
    expect(read.status).toBe(200)
    expect(read.body.autonomy).toMatchObject({ applies: true, overrides: {}, settings: { autoContinue: true, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8 }, continues: [] })
    const patched = await request(app()).patch(`/api/agent/conversations/${conversation.id}/autonomy`).send({ backgroundMaxHours: 12 })
    expect(patched.body.autonomy).toMatchObject({ overrides: { backgroundMaxHours: 12 }, settings: { backgroundMaxHours: 12 } })
    expect(broadcasts.at(-1)).toMatchObject({ type: 'agent_autonomy', conversationId: conversation.id, autonomy: { settings: { backgroundMaxHours: 12 } } })
    const mission = await request(app()).get(`/api/agent/conversations/${conversation.id}`)
    expect(mission.body.autonomy).toMatchObject({ settings: { backgroundMaxHours: 12 } })
    expect(mission.body.supervisor).toEqual({ hold: null, lastHeal: null, autoContinue: { pending: false, reason: null }, plan: null, networkWait: null })
    const reset = await request(app()).patch(`/api/agent/conversations/${conversation.id}/autonomy`).send({ reset: true })
    expect(reset.body.autonomy.overrides).toEqual({})
  })

  it('refuses an empty or invalid change and unknown missions', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const invalid = await request(app()).patch(`/api/agent/conversations/${conversation.id}/autonomy`).send({ autoContinue: 'sometimes' })
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('autonomy_invalid')
    expect((await request(app()).get('/api/agent/conversations/nope/autonomy')).status).toBe(404)
  })
})

describe('send', () => {
  it('answers a repeat of the same text within seconds with the existing queueId, admitting nothing', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    enqueueAgentInput(db, { conversationId: conversation.id, queueId: 'q-first', text: 'Option B' })
    const send = vi.spyOn(manager, 'sendMessage')
    const res = await request(app()).post(`/api/agent/conversations/${conversation.id}/send`).send({ text: 'Option B', queueId: 'q-again' })
    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ accepted: true, duplicate: true, queueId: 'q-first', duplicateOf: 'q-first' })
    expect(send).not.toHaveBeenCalled()
  })

  it('admits an explicit interrupt only in Intent, as a steer marked interrupt', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const refused = await request(app()).post(`/api/agent/conversations/${conversation.id}/send`).send({ text: 'stop that', deliveryMode: 'interrupt' })
    expect(refused.status).toBe(409)
    vi.spyOn(manager, 'isFlowActive').mockReturnValue(true)
    const send = vi.spyOn(manager, 'sendMessage').mockResolvedValue()
    const res = await request(app()).post(`/api/agent/conversations/${conversation.id}/send`).send({ text: 'stop that', deliveryMode: 'interrupt' })
    expect(res.status).toBe(202)
    expect(send).toHaveBeenCalledWith(conversation.id, 'stop that', expect.objectContaining({ deliveryMode: 'steer', interrupt: true }))
  })
})
