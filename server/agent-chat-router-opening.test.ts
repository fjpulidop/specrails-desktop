import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import { initDesktopDb, type DbInstance } from './desktop-db'
import { listAgentMessages } from './modules/agents/runtime/agent-store'
import { createAgentChatRouter } from './modules/missions/runtime/agent-chat-router'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'

let db: DbInstance
beforeEach(() => { db = initDesktopDb(':memory:') })
afterEach(() => { db.close() })

function app() {
  const server = express()
  server.use(express.json())
  server.use('/api/agent', createAgentChatRouter({ manager: { notifyConversationCreated: vi.fn() } as unknown as AgentChatManager, desktopDb: db }))
  return server
}

it('[spec:mission-workspace-plan] opens a Home mission with the agent\'s invitation', async () => {
  const res = await request(app()).post('/api/agent/conversations').send({ pinnedProjectId: null, opening: { kind: 'workspace', text: '  What do you want to achieve?  ' } })
  expect(res.status).toBe(201)
  expect(res.body.conversation.pinned_project_id).toBeNull()
  const messages = listAgentMessages(db, res.body.conversation.id)
  expect(messages.map((message) => [message.role, message.content])).toEqual([['assistant', 'What do you want to achieve?']])
  expect(messages[0].context_refs).toEqual([{ kind: 'mission-opening', id: 'workspace', label: '', token: '' }])
})

it.each([
  [{ kind: 'other', text: 'hi' }],
  [{ kind: 'workspace', text: '' }],
  [{ kind: 'workspace', text: 'x'.repeat(1001) }],
  ['just text'],
])('ignores any other opening (%j)', async (opening) => {
  const res = await request(app()).post('/api/agent/conversations').send({ opening })
  expect(res.status).toBe(201)
  expect(listAgentMessages(db, res.body.conversation.id)).toEqual([])
})
