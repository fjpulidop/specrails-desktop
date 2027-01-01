import express from 'express'
import { once } from 'events'
import type { Server } from 'http'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { callerMark, type MarkedCaller } from '../../../caller'
import { createSchedulePlanRouter, type SchedulePlanDeps } from '../adapters/plan-http'
import { parseSchedulePlan, schedulePlanBlocks } from '../domain/schedule-plan'
import { at, settle, world } from '../__fixtures__/world'

const PLAN = { version: 1, specs: ['spec:shop/41', 'chain:shop/K3'], at: 'tonight' }
const block = (plan: unknown): string => `Two of them.\n\n\`\`\`schedule-plan\n${typeof plan === 'string' ? plan : JSON.stringify(plan)}\n\`\`\`\n`

describe('a proposal', () => {
  it('is read with what it says, and nothing it does not', () => {
    expect(parseSchedulePlan({ ...PLAN, specs: ['spec:shop/41', 'spec:7', 'chain:shop/K3'], until: ' 07:00 ', spendUsd: null, keepFree: 30, reason: ' The two\n you saved. ', startsAt: 'x' })).toEqual({
      specs: [{ project: 'shop', what: { spec: 41 } }, { project: null, what: { spec: 7 } }, { project: 'shop', what: { chain: 'K3' } }], said: { at: 'tonight', until: '07:00' }, spendUsd: null, keepFree: 30, reason: 'The two you saved.',
    })
    expect(parseSchedulePlan(PLAN)).toEqual({ specs: [{ project: 'shop', what: { spec: 41 } }, { project: 'shop', what: { chain: 'K3' } }], said: { at: 'tonight' }, reason: null })
    expect(parseSchedulePlan({ ...PLAN, reason: 'x'.repeat(400) })!.reason).toHaveLength(280)
  })

  it.each([
    null, 'text', [], {}, { specs: [], at: 'tonight' }, { specs: ['spec:shop/41'] }, { specs: ['mission:m1'], at: 'tonight' }, { specs: ['spec:shop/x'], at: 'tonight' }, { specs: ['spec:shop/../41'], at: 'tonight' }, { specs: [41], at: 'tonight' },
    { ...PLAN, until: 7 }, { ...PLAN, spendUsd: '20' }, { ...PLAN, keepFree: 'some' }, { ...PLAN, specs: Array.from({ length: 51 }, (_, n) => `spec:shop/${n + 1}`) },
  ])('is not read when it is %j', plan => { expect(parseSchedulePlan(plan)).toBeNull() })

  it('may name another computer of the person', () => {
    expect(parseSchedulePlan({ ...PLAN, computer: ' The PC ' })).toMatchObject({ computer: 'The PC' })
    expect(parseSchedulePlan({ ...PLAN, computer: null })).not.toHaveProperty('computer'); expect(parseSchedulePlan({ ...PLAN, computer: 7 })).toBeNull()
  })

  it('is each of the blocks of a message, in order', () => { expect(schedulePlanBlocks(block(PLAN) + block('{ not json'))).toEqual([PLAN, null]) })
})

describe('the card of a proposal', () => {
  const servers: Server[] = []
  afterEach(() => { for (const server of servers.splice(0)) server.close() })
  function card(content: string, { role = 'assistant', now = at('22:00'), computerOf = () => undefined }: { role?: string; now?: string; computerOf?: SchedulePlanDeps['computerOf'] } = {}) {
    const w = world({ now }), kept: unknown[] = [], intents: Array<{ kind: string; proposalIndex: number }> = [], app = express()
    for (const id of [41, 47, 52]) w.has(id)
    w.hasChain('K3', [47, 52])
    app.use(express.json())
    app.use('/api/agent', createSchedulePlanRouter({
      schedule: { preview: act => w.schedule.preview(act), act: (...said) => w.schedule.act(...said) }, now: () => Date.parse(w.clock()),
      message: (conversation, id) => conversation === 'm1' && id === 'a1' ? { role, content, intents } : null, projectOf: name => name === null || name === 'shop' ? 'shop' : null, computerOf,
      recordAccepted: (messageId, proposalIndex, config) => { kept.push({ messageId, proposalIndex, config }); intents.push({ kind: 'schedule-plan', proposalIndex }) },
    }))
    const server = app.listen(0, '127.0.0.1'), isThere = once(server, 'listening')
    servers.push(server)
    const call = async (act: 'preview' | 'apply', body: object = { proposalIndex: 0 }, caller?: MarkedCaller, message = 'a1') => {
      await isThere
      const { status, body: answer } = await request(server).post(`/api/agent/conversations/m1/messages/${message}/schedule-plan/${act}`).set(caller ? callerMark(caller) : {}).send(body)
      await settle()
      return { status, answer }
    }
    return { w, kept, call }
  }

  it('shows what it comes to, does what it showed, and is decided for good', async () => {
    const { w, kept, call } = card(block({ ...PLAN, reason: 'The ones of today.' })), seen = await call('preview')
    expect(seen).toMatchObject({ status: 200, answer: { reason: 'The ones of today.', decided: false, outcome: { startsAt: at('23:30'), goes: [{ title: 'Spec 41', count: 1 }, { title: 'Chain K3', count: 2 }] } } })
    expect(w.groups).toEqual([])
    const done = await call('apply', { proposalIndex: 0, seen: seen.answer.outcome.seen })
    expect(done).toEqual({ status: 200, answer: { groupId: w.groups[0]!.id, startsAt: at('23:30') } })
    expect(kept).toEqual([{ messageId: 'a1', proposalIndex: 0, config: done.answer }])
    expect(w.items).toHaveLength(2)
    expect(await call('apply')).toMatchObject({ status: 409, answer: { code: 'already-decided' } })
    expect((await call('preview')).answer.decided).toBe(true)
  })

  it('is asked of the computer that it names, which is the one that has it then', async () => {
    const asked: unknown[] = [], outcome = { startsAt: at('23:30'), seen: 's1', goes: [] }
    let no: string | null = null
    const { w, kept, call } = card(block({ ...PLAN, computer: 'The PC', keepFree: 30 }), {
      computerOf: name => name === 'The PC' ? { id: 'c2', name: 'PC', ask: async (path, body) => { asked.push([path, body]); return no ? { status: 409, answer: { code: no, error: no } } : { status: 200, answer: { ...outcome, groupId: 'there' } } } } : undefined,
    })
    expect(await call('preview')).toMatchObject({ status: 200, answer: { outcome: { seen: 's1' }, computer: { id: 'c2', name: 'PC' } } })
    no = 'there-off'; expect(await call('apply', { proposalIndex: 0, seen: 's1' })).toEqual({ status: 409, answer: { code: 'there-off', error: 'there-off', computer: { id: 'c2', name: 'PC' } } }); expect(kept).toEqual([])
    no = null; expect(await call('apply', { proposalIndex: 0, seen: 's1' })).toEqual({ status: 200, answer: { groupId: 'there', startsAt: at('23:30'), computer: { id: 'c2', name: 'PC' } } })
    const items = [{ projectId: 'shop', what: { spec: 41 } }, { projectId: 'shop', what: { chain: 'K3' } }], said = { at: 'tonight' }
    expect(asked).toEqual([['/preview', { do: 'add', items, said, keepFree: 30 }], ['/items', { items, said, keepFree: 30, seen: 's1' }], ['/items', { items, said, keepFree: 30, seen: 's1' }]])
    expect(kept).toMatchObject([{ config: { groupId: 'there', computer: { id: 'c2', name: 'PC' } } }]); expect(w.items).toEqual([])
    expect(await call('apply')).toMatchObject({ status: 409, answer: { code: 'already-decided' } })
  })

  it('does nothing when it comes to something else by then', async () => {
    const { w, kept, call } = card(block(PLAN)), seen = (await call('preview')).answer.outcome.seen
    w.deletes(41)
    expect(await call('apply', { proposalIndex: 0, seen })).toMatchObject({ status: 409, answer: { code: 'changed' } })
    expect([w.items, kept]).toEqual([[], []])
  })

  it('reads «tonight» when it is looked at, and what joins a list at work begins then', async () => {
    const { w, kept, call } = card(block(PLAN))
    w.has(53)
    await w.leave([53])
    await w.until(at('23:45'))
    expect((await call('preview')).answer.outcome).toMatchObject({ groupId: w.groups[0]!.id, startsAt: at('23:30') })
    expect((await call('apply')).answer.startsAt).toBe(at('23:45'))
    expect(kept).toMatchObject([{ config: { startsAt: at('23:45') } }])
  })

  it('is the person\'s: here, on their phone or with their assistant, and never of its own agent', async () => {
    for (const caller of [{ kind: 'agent', missionId: 'm1' }, { kind: 'app' }] as MarkedCaller[]) {
      const { w, call } = card(block(PLAN))
      expect([(await call('preview', undefined, caller)).status, (await call('apply', undefined, caller)).status, w.items.length]).toEqual([403, 403, 0])
    }
    const { w, call } = card(block(PLAN))
    expect((await call('apply', undefined, { kind: 'mcp' } as MarkedCaller)).status).toBe(200)
    expect(w.groups).toMatchObject([{ createdBy: 'mcp' }])
  })

  it.each([
    ['another message', block(PLAN), { proposalIndex: 0 }, 'zz', 404], ['one that is not there', block(PLAN), { proposalIndex: 3 }, 'a1', 404], ['no number', block(PLAN), {}, 'a1', 400],
    ['a computer that is not theirs', block({ ...PLAN, computer: 'Nobody' }), { proposalIndex: 0 }, 'a1', 422],
    ['what cannot be read', block({ specs: [] }), { proposalIndex: 0 }, 'a1', 422], ['a project that is not here', block({ ...PLAN, specs: ['spec:other/1'] }), { proposalIndex: 0 }, 'a1', 422],
  ])('refuses %s', async (_, content, body, message, status) => { expect((await card(content).call('apply', body, undefined, message)).status).toBe(status) })

  it('does not take what a person wrote for a proposal', async () => { expect((await card(block(PLAN), { role: 'user' }).call('preview')).status).toBe(404) })
})
