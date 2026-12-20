import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import { initDesktopDb } from './desktop-db'
import type { DbInstance } from './db'
import { addAgentMessage, createAgentConversation, listAgentMessages, setAgentMessageIntent } from './modules/agents/runtime/agent-store'
import { createAgentChatRouter } from './modules/missions/runtime/agent-chat-router'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'

let db: DbInstance
beforeEach(() => { db = initDesktopDb(':memory:') })
afterEach(() => { db.close() })

function app() {
  const a = express()
  a.use(express.json())
  a.use('/api/agent', createAgentChatRouter({ manager: { notifyConversationCreated: () => {}, pendingMessages: () => [], conversationLive: () => null, sessionState: () => null } as unknown as AgentChatManager, desktopDb: db }))
  return a
}

function seed() {
  const conv = createAgentConversation(db, { provider: 'claude', model: 'sonnet' })
  const msg = addAgentMessage(db, { conversationId: conv.id, role: 'assistant', content: 'plan ```workspace-plan\n{"project":{"name":"Shop"},"repositories":[]}\n```' })
  return { conv, msg }
}

describe('agent_messages.intent (card decisions)', () => {
  it('is empty by default and round-trips through the store', () => {
    const { conv, msg } = seed()
    expect(listAgentMessages(db, conv.id)[0].intents).toEqual([])
    const r = setAgentMessageIntent(db, msg.id, { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'now', config: { project: 'Shop' } })
    expect(r.ok).toBe(true)
    expect(listAgentMessages(db, conv.id)[0].intents).toEqual([{ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'now', config: { project: 'Shop' } }])
  })

  it('refuses a second decision on the same proposal but allows another proposal index', () => {
    const { msg } = seed()
    setAgentMessageIntent(db, msg.id, { kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed', at: 'now' })
    expect(setAgentMessageIntent(db, msg.id, { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'now' })).toEqual({ ok: false, reason: 'already_decided' })
    expect(setAgentMessageIntent(db, 'nope', { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'now' })).toEqual({ ok: false, reason: 'not_found' })
    expect(setAgentMessageIntent(db, msg.id, { kind: 'workspace-plan', proposalIndex: 1, status: 'accepted', at: 'now' }).ok).toBe(true)
  })

  it('PATCH route validates, persists and 409s on a repeat', async () => {
    const { conv, msg } = seed()
    const url = `/api/agent/conversations/${conv.id}/messages/${msg.id}/intent`
    expect((await request(app()).patch(url).send({ kind: 'nope' })).status).toBe(400)
    expect((await request(app()).patch(url).send({ kind: 'workspace-plan', proposalIndex: -1, status: 'accepted' })).status).toBe(400)
    expect((await request(app()).patch(url).send({ kind: 'workspace-plan', proposalIndex: 0, status: 'launched' })).status).toBe(400)
    const ok = await request(app()).patch(url).send({ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', config: { project: 'Shop' }, railIndex: 1, runIds: ['a'] })
    expect(ok.status).toBe(200)
    // Only the decision's own fields are stored: nothing of a rail launch rides along.
    expect(ok.body.message.intents).toEqual([{ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: expect.any(String), config: { project: 'Shop' } }])
    expect((await request(app()).patch(url).send({ kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed' })).status).toBe(409)
    expect((await request(app()).patch(`/api/agent/conversations/${conv.id}/messages/missing/intent`).send({ kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed' })).status).toBe(404)
    expect((await request(app()).patch(`/api/agent/conversations/missing/messages/${msg.id}/intent`).send({ kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed' })).status).toBe(404)
  })

  it('refuses the decisions of cards that no longer exist', async () => {
    const { conv, msg } = seed()
    const url = `/api/agent/conversations/${conv.id}/messages/${msg.id}/intent`
    for (const kind of ['rail-launch', 'flow-offer', 'flow-hand-off', 'spec-draft-created', 'spec-created-followup']) {
      expect((await request(app()).patch(url).send({ kind, proposalIndex: 0, status: 'launched' })).status, kind).toBe(400)
    }
  })
})

describe('stored decisions of an older version', () => {
  it('reads a pre-array value as one decision, and does not read back a decision of a kind that no longer exists', () => {
    const { conv, msg } = seed()
    db.prepare('UPDATE agent_messages SET intent = ? WHERE id = ?').run(JSON.stringify({ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'x' }), msg.id)
    expect(listAgentMessages(db, conv.id)[0].intents).toHaveLength(1)
    expect(setAgentMessageIntent(db, msg.id, { kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed', at: 'y' })).toEqual({ ok: false, reason: 'already_decided' })
    db.prepare('UPDATE agent_messages SET intent = ? WHERE id = ?').run(JSON.stringify([{ kind: 'rail-launch', proposalIndex: 0, status: 'launched', at: 'x', runIds: ['r1'] }]), msg.id)
    expect(listAgentMessages(db, conv.id)[0].intents).toEqual([])
  })
})
