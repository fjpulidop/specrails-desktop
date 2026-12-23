// What another of the person's computers has, at the door: every route of a mission, over the real router and database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
vi.mock('../../../attachment-manager', async original => ({
  ...await original<typeof import('../../../attachment-manager')>(),
  attachmentManager: { copyAgentAttachments: vi.fn(), deleteAllAgent: vi.fn(async () => {}), listAgent: vi.fn(() => []), getAgentMeta: vi.fn(() => null) },
}))
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { addAgentMessage, createAgentConversation, getAgentConversation, listAgentMessages } from '../../agents/runtime/agent-store'
import { bindMissionHomes, MISSION_ELSEWHERE, setMissionHome } from '../../agents/runtime/mission-home'
import type { AgentChatManager } from './agent-chat-manager'
import { createAgentChatRouter } from './agent-chat-router'
import { missionElsewhereGate } from './mission-elsewhere-gate'

let db: DbInstance, app: express.Express, mission: string, message: string
/** What the manager was asked to do. */
let reached: string[]
/** Whether a turn of the mission was running here when it was asked to stop. */
let runsHere: boolean
let routes: Array<{ method: string; path: string }>

const QUIET = new Set(['isBusy', 'isFlowActive', 'pendingMessages', 'conversationLive', 'supervisorState', 'sessionState', 'limitContinueAt', 'missionPlanReminder', 'sessionRenewal', 'activeTurns', 'closeCoreSession', 'notifyConversationCreated', 'notifyTitle', 'keepAwakeMissions'])
beforeEach(() => {
  db = initDesktopDb(':memory:'); reached = []; runsHere = false
  const manager = new Proxy({}, { get: (_target, name) => (id: unknown) => { if (!QUIET.has(String(name))) reached.push(`${String(name)} ${String(id)}`); return name === 'abort' ? runsHere : name === 'pendingMessages' ? [] : name === 'closeCoreSession' ? Promise.resolve() : name === 'conversationLive' ? { isStreaming: false, streamingText: '' } : false } })
  const router = createAgentChatRouter({ desktopDb: db, manager: manager as AgentChatManager })
  routes = (router.stack as unknown as Array<{ route?: { path: string; methods: Record<string, boolean> } }>).flatMap(({ route }) => route ? Object.keys(route.methods).map(method => ({ method, path: route.path })) : []).filter(({ path }) => path.startsWith('/conversations/:id'))
  app = express().use(express.json()).use('/api/agent', router)
  bindMissionHomes({ isHere: id => id === 'laptop', nameOf: id => ({ laptop: 'Laptop', tower: 'Tower' })[id] ?? '' })
  mission = createAgentConversation(db, { title: 'Checkout', provider: 'claude' }).id
  addAgentMessage(db, { conversationId: mission, role: 'user', content: 'Build the checkout.' })
  message = addAgentMessage(db, { conversationId: mission, role: 'assistant', content: 'Done.' }).id
  setMissionHome(db, mission, 'tower')
})
afterEach(() => { bindMissionHomes(null); db.close() })

const at = (path: string): string => `/api/agent${path.replace(':id', mission).replace(':messageId', message).replace(/:\w+/g, 'x')}`
const send = (method: string, path: string, body: object = {}) => (request(app) as unknown as Record<string, (url: string) => request.Test>)[method]!(at(path)).send(body)
const REFUSAL = { error: MISSION_ELSEWHERE, code: MISSION_ELSEWHERE, details: ['Tower'] }

describe('the routes of a mission that another computer has', () => {
  it('everything but reading is refused, unless it is one of the few that say nothing in it', async () => {
    const open: string[] = [], refused: string[] = []
    for (const { method, path } of routes.filter(({ method }) => method !== 'get')) {
      const answer = await send(method, path)
      if (answer.body.code === MISSION_ELSEWHERE) { expect(answer.status).toBe(409); expect(answer.body).toMatchObject(REFUSAL); refused.push(`${method} ${path}`) } else open.push(`${method} ${path}`)
      setMissionHome(db, mission, 'tower')
      db.prepare('UPDATE agent_conversations SET deleted_at = NULL, archived_at = NULL WHERE id = ?').run(mission)
    }
    expect(open.sort()).toEqual(['delete /conversations/:id', 'post /conversations/:id/archive', 'post /conversations/:id/branch', 'post /conversations/:id/restore', 'post /conversations/:id/unarchive'])
    // The ones the person meets, by name: a route that is renamed is noticed here.
    expect(refused).toEqual(expect.arrayContaining(['send', 'side-questions', 'session/renew', 'session/renewal', 'limit-continue', 'network-wait', 'subagents/stop', 'attachments'].map(name => `post /conversations/:id/${name}`)))
    expect(refused).toEqual(expect.arrayContaining(['patch /conversations/:id', 'patch /conversations/:id/plan-reminder', 'patch /conversations/:id/messages/:messageId/intent', 'patch /conversations/:id/queue/:queueId', 'delete /conversations/:id/queue/:queueId', 'post /conversations/:id/queue/:queueId/steer']))
    // Stopping it is asked of what may still run here, and nothing else is.
    expect(refused).toContain('post /conversations/:id/abort')
    expect(reached).toEqual([`abort ${mission}`])
  })

  it('what still runs of it here is stopped; when nothing does, the answer is who has it', async () => {
    runsHere = true
    expect(await send('post', '/conversations/:id/abort')).toMatchObject({ status: 200, body: { aborted: true } })
    runsHere = false
    expect(await send('post', '/conversations/:id/abort')).toMatchObject({ status: 409, body: REFUSAL })
    expect(reached).toEqual([`abort ${mission}`, `abort ${mission}`])
  })

  it('it is read', async () => {
    const { status, body } = await send('get', '/conversations/:id')
    expect(status).toBe(200)
    expect(body.conversation.elsewhere).toEqual({ computerId: 'tower', name: 'Tower' })
    expect(body.messages).toHaveLength(2)
  })

  it('its name and its star change; its model, its effort and its project do not, not even along with them', async () => {
    expect((await send('patch', '/conversations/:id', { title: 'Payments', favorite: true })).body.conversation).toMatchObject({ title: 'Payments', favorite: true })
    for (const body of [{ model: 'opus' }, { provider: 'codex' }, { reasoningEffort: 'high' }, { pinnedProjectId: null }, { title: 'Other', model: 'opus' }, {}]) expect((await send('patch', '/conversations/:id', body)).body, JSON.stringify(body)).toMatchObject(REFUSAL)
    expect(getAgentConversation(db, mission)).toMatchObject({ title: 'Payments', provider: 'claude' })
  })

  it('it is archived, brought back, moved to the trash and restored', async () => {
    expect((await send('post', '/conversations/:id/archive')).body.conversation.archivedAt).toBeTruthy()
    expect((await send('post', '/conversations/:id/unarchive')).body.conversation.archivedAt).toBeNull()
    await send('post', '/conversations/:id/archive')
    expect((await send('delete', '/conversations/:id')).status).toBe(200)
    // From the trash it is still of the other computer.
    expect((await send('post', '/conversations/:id/restore')).body.conversation.elsewhere).toMatchObject({ name: 'Tower' })
    expect((await send('post', '/conversations/:id/send', { text: 'Hello' })).body).toMatchObject(REFUSAL)
  })

  it('a fork is a mission of this computer, from messages that brought neither files nor turns of here', async () => {
    db.prepare("UPDATE agent_messages SET remote_files = '[\"plan.pdf\"]' WHERE id = ?").run(message)
    const { status, body } = await send('post', '/conversations/:id/branch', { mode: 'fork', throughMessageId: message })
    expect(status).toBe(201)
    expect(body.conversation.elsewhere).toBeUndefined()
    expect(listAgentMessages(db, body.conversation.id).map(({ content, remote_files }) => [content, remote_files])).toEqual([['Build the checkout.', undefined], ['Done.', ['plan.pdf']]])
    expect((await request(app).patch(`/api/agent/conversations/${body.conversation.id}`).send({ reasoningEffort: null })).body.code).not.toBe(MISSION_ELSEWHERE)
  })

  it('the cards that another router decides are behind the same door', async () => {
    const other = express().use(express.json()).use('/api/agent/conversations/:id/messages/:messageId/workspace-plan', missionElsewhereGate(db)).post('/api/agent/conversations/:id/messages/:messageId/workspace-plan/apply', (_req, res) => { res.json({ applied: true }) })
    const apply = () => request(other).post(at('/conversations/:id/messages/:messageId/workspace-plan/apply')).send({ proposalIndex: 0 })
    expect((await apply()).body).toMatchObject(REFUSAL)
    db.prepare('UPDATE agent_conversations SET home_computer = NULL WHERE id = ?').run(mission)
    expect((await apply()).body).toEqual({ applied: true })
  })

  it('one on its way here is refused too, and says that it is enough to wait; one of here is not', async () => {
    setMissionHome(db, mission, 'laptop')
    expect((await send('post', '/conversations/:id/session/renew')).body).toMatchObject({ code: MISSION_ELSEWHERE, coming: true, details: ['Laptop'], detail: expect.stringContaining('is being brought to this computer') })
    db.prepare('UPDATE agent_conversations SET home_computer = NULL WHERE id = ?').run(mission)
    expect((await send('post', '/conversations/:id/abort')).status).toBe(200)
    expect(reached).toEqual([`abort ${mission}`])
  })
})
