// The mission routes for input delivery and the plan reminder (zero-config: defaults
// work, settings are optional overrides).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'

import { initDesktopDb, type DbInstance } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'
import { callerMark } from '../../../caller'
import { AgentChatManager } from './agent-chat-manager'
import { createAgentChatRouter } from './agent-chat-router'
import { deliverAgentInput, enqueueAgentInput, getAgentInput } from './agent-input-store'
import { personSaid, personWroteSince } from './person-messages'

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

function app(onPersonMessage?: (id: string) => void) {
  const server = express()
  server.use(express.json())
  server.use('/api/agent', createAgentChatRouter({ manager, desktopDb: db, onPersonMessage }))
  return server
}

describe('a question that they answered by another way', () => {
  it('is told with the mission: since when, and nothing when they decided nothing', async () => {
    const [asked, other] = [1, 2].map(() => createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id) as [string, string], server = express()
    server.use('/api/agent', createAgentChatRouter({ manager, desktopDb: db, answeredAt: id => id === asked ? '2026-12-22T11:00:00.000Z' : undefined }))
    expect((await request(server).get(`/api/agent/conversations/${asked}`)).body.answeredAt).toBe('2026-12-22T11:00:00.000Z')
    expect((await request(server).get(`/api/agent/conversations/${other}`)).body).not.toHaveProperty('answeredAt')
  })
})

describe('mission plan reminder routes', () => {
  it('reads the defaults with nothing configured, changes one field, resets, and reports the mission in GET', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const read = await request(app()).get(`/api/agent/conversations/${conversation.id}/plan-reminder`)
    expect(read.status).toBe(200)
    expect(read.body.planReminder).toEqual({ overrides: {}, settings: { planNudge: true, planStaleMinutes: 10 }, defaults: { planNudge: true, planStaleMinutes: 10 } })
    const patched = await request(app()).patch(`/api/agent/conversations/${conversation.id}/plan-reminder`).send({ planStaleMinutes: 30 })
    expect(patched.body.planReminder).toMatchObject({ overrides: { planStaleMinutes: 30 }, settings: { planNudge: true, planStaleMinutes: 30 } })
    expect(broadcasts.at(-1)).toMatchObject({ type: 'agent_plan_reminder', conversationId: conversation.id, planReminder: { settings: { planStaleMinutes: 30 } } })
    const mission = await request(app()).get(`/api/agent/conversations/${conversation.id}`)
    expect(mission.body.planReminder).toMatchObject({ settings: { planStaleMinutes: 30 } })
    expect(mission.body).not.toHaveProperty('autonomy')
    // A mission never continues on its own: nothing about it in the supervisor's view.
    expect(mission.body.supervisor).toEqual({ hold: null, lastHeal: null, plan: null, networkWait: null })
    const reset = await request(app()).patch(`/api/agent/conversations/${conversation.id}/plan-reminder`).send({ reset: true })
    expect(reset.body.planReminder.overrides).toEqual({})
  })

  it('refuses an empty or invalid change (the old autonomy fields included), the old route and unknown missions', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    for (const body of [{ planNudge: 'sometimes' }, { autoContinue: false }, { maxAutoContinuesPerDay: 3, backgroundMaxHours: 12 }, {}]) {
      const invalid = await request(app()).patch(`/api/agent/conversations/${conversation.id}/plan-reminder`).send(body)
      expect(invalid.status, JSON.stringify(body)).toBe(400)
      expect(invalid.body.code).toBe('plan_reminder_invalid')
    }
    expect((await request(app()).patch(`/api/agent/conversations/${conversation.id}/autonomy`).send({ autoContinue: true })).status).toBe(404)
    expect((await request(app()).get('/api/agent/conversations/nope/plan-reminder')).status).toBe(404)
  })

  it('keeps no permission level: the mission defaults route is gone and a level sent along is ignored', async () => {
    expect((await request(app()).get('/api/agent/mission-defaults')).status).toBe(404)
    expect((await request(app()).patch('/api/agent/mission-defaults').send({ tierLevel: 3 })).status).toBe(404)
    const created = await request(app()).post('/api/agent/conversations').send({ provider: 'claude', tierLevel: 3 })
    expect(created.status).toBe(201)
    expect(created.body.conversation).not.toHaveProperty('tier_level')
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

  it('takes what the person adds while the agent works to the running turn in a mission of a project, unless they leave it for the next one', async () => {
    const project = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'p1' }), free = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    const send = vi.spyOn(manager, 'sendMessage').mockResolvedValue(), busy = vi.spyOn(manager, 'isBusy').mockReturnValue(true)
    let n = 0
    const say = (id: string, body: object = {}, mark: Record<string, string> = {}) => request(app()).post(`/api/agent/conversations/${id}/send`).set(mark).send({ text: `And the prices ${++n}`, ...body })
    const delivery = () => (send.mock.calls.at(-1)![2] as { deliveryMode?: string }).deliveryMode
    expect((await say(project.id)).body).toMatchObject({ queued: true, deliveryMode: 'steer' })
    expect(delivery()).toBe('steer')
    // From a phone or another computer of theirs too.
    await say(project.id, {}, callerMark({ kind: 'order', device: 'pc' }))
    expect(delivery()).toBe('steer')
    await say(project.id, { deliveryMode: 'queue' })
    expect(delivery()).toBe('queue')
    // The agent of another mission is not them, and a mission without a project defines nothing.
    await say(project.id, { byAgent: true })
    expect(delivery()).toBeUndefined()
    await say(free.id)
    expect(delivery()).toBeUndefined()
    // Nothing runs: it opens a turn.
    busy.mockReturnValue(false)
    await say(project.id)
    expect(delivery()).toBeUndefined()
  })

  it('takes what came from a phone or another computer as said by the person, with its name, unless the agent has said something since', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), present = vi.fn(), send = vi.spyOn(manager, 'sendMessage').mockResolvedValue()
    const say = (body: object, mark: Record<string, string> = {}) => request(app(present)).post(`/api/agent/conversations/${conversation.id}/send`).set(mark).send(body)
    expect((await say({ text: 'Go on', queueId: 'q-1' }, callerMark({ kind: 'order', device: 'pc' }))).status).toBe(202)
    expect(send).toHaveBeenLastCalledWith(conversation.id, 'Go on', expect.objectContaining({ byOrder: 'pc' }))
    expect(send.mock.calls.at(-1)![2]).not.toHaveProperty('unseen')
    // A build that goes on alone is a live one from now on.
    expect(present).toHaveBeenCalledWith(conversation.id)
    // It says what they had in front of them: what the agent said since is not what they answer.
    const order = callerMark({ kind: 'order', device: 'pc' }), says = (content: string) => addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content }).id
    const seen = says('Shall I delete it?')
    await say({ text: 'Yes', queueId: 'q-seen', seen }, order)
    expect(send.mock.calls.at(-1)![2]).not.toHaveProperty('unseen')
    says('And the copies too?')
    await say({ text: 'Yes, that', queueId: 'q-late', seen }, order)
    expect(send.mock.calls.at(-1)![2]).toMatchObject({ byOrder: 'pc', unseen: true })
    // Only the mark says it: what the body says of itself counts for nothing.
    await say({ text: 'Another', queueId: 'q-2', byOrder: 'pc' })
    expect(send.mock.calls.at(-1)![2]).not.toHaveProperty('byOrder')
    // Through the queue it keeps the name, up to the message of the mission.
    const before = Date.now() - 60_000
    enqueueAgentInput(db, { conversationId: conversation.id, queueId: 'q-3', text: 'Yes, delete it', options: { byOrder: 'pc' } })
    expect(getAgentInput(db, conversation.id, 'q-3')?.options.byOrder).toBe('pc')
    expect(deliverAgentInput(db, conversation.id, 'q-3')).toMatchObject({ content: 'Yes, delete it', by_order: 'pc' })
    expect(personWroteSince(db, conversation.id, before)).toBe(true)
    // The same words said here, seconds later, are not a repeat of those: they are the person's own.
    expect((await say({ text: 'Yes, delete it', queueId: 'q-4' })).body).not.toHaveProperty('duplicate')
    enqueueAgentInput(db, { conversationId: conversation.id, queueId: 'q-4', text: 'Yes, delete it' })
    deliverAgentInput(db, conversation.id, 'q-4')
    expect(personWroteSince(db, conversation.id, before)).toBe(true)
  })

  it('takes a quick reply to the last thing said, and none to a question that the mission has left behind', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), send = vi.spyOn(manager, 'sendMessage').mockResolvedValue()
    const said = (role: 'assistant' | 'system', content: string): string => addAgentMessage(db, { conversationId: conversation.id, role, content }).id
    const answer = (questionId: string, queueId: string) => request(app()).post(`/api/agent/conversations/${conversation.id}/send`).send({ text: 'Yes', questionId, queueId })
    const first = said('assistant', 'The tests are written. Do I run them all?')
    said('system', '{"kind":"turn-work"}')
    expect((await answer(first, 'q-1')).status).toBe(202)
    enqueueAgentInput(db, { conversationId: conversation.id, queueId: 'q-1', text: 'Yes' })
    deliverAgentInput(db, conversation.id, 'q-1')
    const last = said('assistant', 'They pass. Do I publish it for everybody?')
    const late = await answer(first, 'q-2')
    expect([late.status, late.body.code, send.mock.calls.length]).toEqual([409, 'QUESTION_PASSED', 1])
    // One that had arrived, sent again because its answer was lost, is the same one.
    expect((await answer(first, 'q-1')).body).toMatchObject({ accepted: true, duplicate: true })
    // At work again, the agent may be about to ask something else.
    const isBusy = vi.spyOn(manager, 'isBusy').mockReturnValue(true)
    expect((await answer(last, 'q-3')).status).toBe(409)
    isBusy.mockReturnValue(false)
    expect((await answer(last, 'q-3')).status).toBe(202)
  })

  it('what the person wrote in the same second as the question does not answer it', () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'Yes' })
    db.prepare("UPDATE agent_messages SET created_at = '2026-12-25 10:00:00.900' WHERE conversation_id = ?").run(conversation.id)
    expect(personWroteSince(db, conversation.id, Date.parse('2026-12-25T10:00:00.100Z'))).toBe(false)
    expect(personWroteSince(db, conversation.id, Date.parse('2026-12-25T09:59:59.900Z'))).toBe(true)
  })

  it('takes what the agent of another mission sends for its own: nobody came, and nobody said anything', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), present = vi.fn(), send = vi.spyOn(manager, 'sendMessage').mockResolvedValue()
    expect((await request(app(present)).post(`/api/agent/conversations/${conversation.id}/send`).set(callerMark({ kind: 'agent', mission: 'another' })).send({ text: 'Yes, delete it', queueId: 'q-1' })).status).toBe(202)
    // A build that goes on alone stays alone, whether or not the agent says who it is.
    expect(present).not.toHaveBeenCalled()
    expect(send).toHaveBeenLastCalledWith(conversation.id, 'Yes, delete it', expect.objectContaining({ byAgent: true }))
    const before = Date.now() - 60_000
    enqueueAgentInput(db, { conversationId: conversation.id, queueId: 'q-1', text: 'Yes, delete it', options: { byAgent: true } })
    deliverAgentInput(db, conversation.id, 'q-1')
    expect([personWroteSince(db, conversation.id, before), personSaid(db, conversation.id, before, 'Yes, delete it')]).toEqual([false, null])
  })

  it('cuts only the turn when what waits behind it has to go on', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), abort = vi.spyOn(manager, 'abort').mockReturnValue(true)
    const stop = (body?: object) => request(app()).post(`/api/agent/conversations/${conversation.id}/abort`).send(body)
    expect((await stop({ keepQueue: true })).status).toBe(200)
    expect(abort).toHaveBeenLastCalledWith(conversation.id, { keepQueue: true })
    await stop()
    expect(abort).toHaveBeenLastCalledWith(conversation.id, { keepQueue: false })
  })

  it('says how the stop ended to whoever waits for it, and nothing of it to who does not', async () => {
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' }), how = vi.spyOn(manager, 'howItStops').mockResolvedValue('unconfirmed')
    const abort = vi.spyOn(manager, 'abort').mockReturnValue(true), stop = async (body?: object) => (await request(app()).post(`/api/agent/conversations/${conversation.id}/abort`).send(body)).body
    expect(await stop({ waitMs: 90_000 })).toEqual({ aborted: true, status: 'unconfirmed' })
    expect(how).toHaveBeenLastCalledWith(conversation.id, 45_000)
    expect([await stop(), await stop({ waitMs: 0 }), await stop({ waitMs: 'x' })]).toEqual(Array(3).fill({ aborted: true }))
    abort.mockReturnValue(false)
    expect(await stop({ waitMs: 1_000 })).toEqual({ aborted: false })
    expect(how).toHaveBeenCalledTimes(1)
  })
})
