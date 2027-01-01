import express from 'express'
import { once } from 'events'
import type { Server } from 'http'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { callerMark, type MarkedCaller } from '../../../caller'
import { createScheduleRouter } from '../adapters/http'
import { at, MADRID, settle, world, type World } from '../__fixtures__/world'

const NIGHT = { startsAt: at('23:30'), endsAt: at('7:00'), timeZone: MADRID, spendUsd: 20 }
const spec = (id: number) => ({ projectId: 'shop', what: { spec: id } })

const servers: Server[] = []
function routes(w: World) {
  const app = express()
  app.use(express.json())
  app.use('/api/schedule', createScheduleRouter(w.schedule))
  // On this address and no other: a port opened on all of them may be answered by another program that has it on this one.
  const server = app.listen(0, '127.0.0.1'), isThere = once(server, 'listening')
  servers.push(server)
  /** Without somebody, it is the window. */
  const call = async (does: 'get' | 'post' | 'patch', path: string, body?: unknown, caller?: MarkedCaller) => {
    await isThere
    const asked = request(server)[does](`/api/schedule${path}`).set(caller ? callerMark(caller) : {})
    const { status, body: answer } = await (body === undefined ? asked : asked.send(body as object))
    await settle()
    return { status, answer }
  }
  return { call }
}
function evening(ids = [41, 42, 43]) { const w = world({ now: at('22:31') }); for (const id of ids) w.has(id); return { w, ...routes(w) } }
afterEach(() => { for (const server of servers.splice(0)) server.close(); vi.restoreAllMocks() })

describe('the routes of the schedule', () => {
  it('take a person from choosing to the morning', async () => {
    const { w, call } = evening()
    const choices = await call('get', '/choices')
    expect(choices).toMatchObject({ status: 200, answer: { projects: [{ id: 'shop', items: [{ what: { spec: 41 }, minutes: 240 }, {}, {}] }], notYet: [], estimate: null, silent: [], dailyLimit: false } })

    const asked = { ...NIGHT, items: [spec(41), spec(42), spec(43)] }
    const seen = await call('post', '/preview', { do: 'add', ...asked })
    expect(seen).toMatchObject({ status: 200, answer: { groupId: null, startsAt: at('23:30'), spendUsd: 20, goes: [{ title: 'Spec 41', count: 1, lacks: [] }, {}, {}], not: [], letsMore: true } })
    expect(w.items).toEqual([])

    const added = await call('post', '/items', { ...asked, engine: { provider: 'codex', effort: 'high' }, budget: { minutes: 90, spendUsd: null }, seen: seen.answer.seen })
    expect(added).toMatchObject({ status: 200, answer: { groupId: w.groups[0]!.id, seen: seen.answer.seen } })
    expect(w.limits).toEqual([41, 42, 43].map(id => ({ projectId: 'shop', what: { spec: id }, limits: { minutes: 90, spendUsd: null } })))
    expect(w.row(41)).toMatchObject({ engine: { provider: 'codex', effort: 'high' }, lookedAt: at('22:31') })

    const [first, second, third] = [w.row(41).id, w.row(42).id, w.row(43).id], group = added.answer.groupId as string
    expect((await call('patch', `/groups/${group}`, { order: [third, first, second] })).answer.groups[0].items.map(({ title }: { title: string }) => title)).toEqual(['Spec 43', 'Spec 41', 'Spec 42'])
    expect((await call('patch', '/items', { ids: [first], engine: null })).answer.groups[0].items[1]).toMatchObject({ agent: 'Claude' })
    expect(await call('patch', `/groups/${group}`, { spendUsd: null, endsAt: at('6:00') })).toMatchObject({ status: 200, answer: { groupId: group, spendUsd: null, endsAt: at('6:00'), letsMore: true } })
    expect((await call('post', '/items/remove', { ids: [second], budget: { minutes: 5, spendUsd: null } })).answer).toMatchObject({ groupId: group, goes: [{ title: 'Spec 42' }], letsMore: false })
    expect(w.limits).toHaveLength(3)
    expect((await call('get', '/')).answer.groups[0].counts).toMatchObject({ ready: 2 })
    expect((await call('post', '/items/restore', { ids: [second] })).answer.groups[0].items).toHaveLength(3)
    expect(await call('post', '/items/move', { ids: [second], startsAt: at('3:00'), endsAt: at('7:00'), timeZone: MADRID, spendUsd: 5 })).toMatchObject({ status: 200, answer: { groupId: w.groups[1]!.id, spendUsd: 5 } })
    expect((await call('post', '/items/look', { ids: [first] })).answer.groups[0].items[1].lookedAt).toBe(at('22:31'))
    expect((await call('post', '/items/launch', { ids: [third] })).answer).toMatchObject({ startsAt: at('22:31'), goes: [{ title: 'Spec 43' }] })
    expect(w.starts).toEqual([{ spec: 'shop/43', at: at('22:31'), by: 'schedule' }])

    await w.until(at('7:05'))
    const morning = (await call('get', '/')).answer
    expect(morning).toMatchObject({ at: at('7:05'), timeZone: MADRID, places: { running: 0, most: 2 }, awake: 'plugged', last: { hour: '03:00', endHour: '07:00', spendUsd: 5 }, byHand: [], tell: [{ kind: 'night', counts: { delivered: 3 } }] })
    expect((await call('post', '/told', { ids: [morning.tell[0].id] })).answer.tell).toEqual([])
  })

  it('say why something is not done, with a code for whoever shows it, and then nothing is written', async () => {
    const { w, call } = evening([41, 42]); w.has(44, { standing: 'intent' })
    await call('post', '/items', { ...NIGHT, items: [spec(41)] })
    const { id: group } = w.groups[0]!, { id } = w.row(41), before = JSON.stringify([w.groups, w.items])
    const wrong: Array<[number, string, 'post' | 'patch', string, unknown]> = [
      [400, 'bad-hour', 'post', '/items', { ...NIGHT, startsAt: at('20:00'), items: [spec(42)] }],
      [400, 'bad-hour', 'post', '/items', { ...NIGHT, startsAt: 'half past eleven', items: [spec(42)] }],
      [400, 'bad-zone', 'post', '/items', { ...NIGHT, startsAt: at('23:45'), timeZone: 'Nowhere', items: [spec(42)] }],
      [400, 'bad-limit', 'patch', `/groups/${group}`, { spendUsd: 0 }],
      [400, 'bad-limit', 'patch', '/items', { ids: [id], budget: { minutes: -1, spendUsd: null } }],
      [400, 'nothing-chosen', 'post', '/items', { ...NIGHT, items: [] }],
      [400, 'too-many', 'post', '/items', { ...NIGHT, items: Array.from({ length: 51 }, (_, index) => spec(100 + index)) }],
      [404, 'unknown-group', 'patch', '/groups/none', { spendUsd: 5 }],
      [404, 'unknown-item', 'post', '/items/remove', { ids: ['none'] }],
      [409, 'changed', 'post', '/items', { ...NIGHT, items: [spec(42)], seen: 'something else' }],
      [409, 'changed', 'patch', `/groups/${group}`, { order: [] }],
      [409, 'changed', 'patch', `/groups/${group}`, { spendUsd: 30, seen: 'something else' }],
      [409, 'changed', 'post', '/items/restore', { ids: [id] }],
    ]
    for (const [status, code, does, path, body] of wrong) expect(await call(does, path, body), `${path} ${code}`).toMatchObject({ status, answer: { code, error: expect.any(String) } })
    expect(await call('post', '/items', { ...NIGHT, items: [spec(44)] })).toEqual({ status: 409, answer: { code: 'not-ready', error: expect.any(String), about: [{ projectId: 'shop', what: { spec: 44 }, why: 'intent' }] } })
    expect(JSON.stringify([w.groups, w.items])).toBe(before)
    await w.until(at('23:35'))
    expect(await call('post', '/items/remove', { ids: [id] })).toMatchObject({ status: 409, answer: { code: 'already-begun' } })
    await w.until(at('7:05'))
    expect(await call('patch', `/groups/${group}`, { endsAt: at('8:00') })).toMatchObject({ status: 409, answer: { code: 'over' } })
    expect(await call('post', `/groups/${group}/go-on`)).toMatchObject({ status: 409, answer: { code: 'over' } })
  })

  it('do nothing with what cannot be read', async () => {
    const { w, call } = evening([41]); await call('post', '/items', { ...NIGHT, items: [spec(41)] })
    const { id: group } = w.groups[0]!, ids = [w.row(41).id], before = JSON.stringify([w.groups, w.items])
    const wrong: Array<['post' | 'patch', string, unknown]> = [
      ['post', '/items', [spec(41)]], ['post', '/items', NIGHT], ['post', '/items', { ...NIGHT, items: spec(41) }], ['post', '/items', { ...NIGHT, items: [41] }], ['post', '/items', { ...NIGHT, items: [{ what: { spec: 41 } }] }],
      ['post', '/items', { ...NIGHT, items: [{ projectId: 'shop', what: { spec: 41.5 } }] }], ['post', '/items', { ...NIGHT, items: [{ projectId: 'shop', what: {} }] }], ['post', '/items', { ...NIGHT, items: [{ projectId: 'shop', what: { spec: 41, chain: 'K3' } }] }],
      ['post', '/items', { ...NIGHT, items: Array.from({ length: 201 }, () => spec(41)) }], ['post', '/items', { ...NIGHT, groupId: group, items: [spec(41)] }], ['post', '/items', { ...NIGHT, spendUsd: '20', items: [spec(41)] }],
      ['post', '/items', { ...NIGHT, awakeFromNow: 'yes', items: [spec(41)] }], ['post', '/items', { ...NIGHT, engine: 'codex', items: [spec(41)] }], ['post', '/items', { ...NIGHT, engine: { model: 'large' }, items: [spec(41)] }], ['post', '/items', { ...NIGHT, budget: 90, items: [spec(41)] }],
      ['post', '/items/move', { ids: 'all', ...NIGHT }], ['post', '/items/move', { ids: [''], ...NIGHT }], ['post', '/items/launch', { ids: [41] }], ['post', '/items/launch', { ids, seen: 7 }], ['patch', '/items', { ids, budget: { minutes: 90 } }],
      ['patch', `/groups/${group}`, { order: ids, spendUsd: 5 }], ['patch', `/groups/${group}`, { order: 'mine' }], ['post', '/preview', { items: [spec(41)] }], ['post', '/preview', { do: 'erase', ids }], ['post', '/told', {}],
    ]
    for (const [does, path, body] of wrong) expect(await call(does, path, body), `${path} ${JSON.stringify(body)?.slice(0, 80)}`).toEqual({ status: 400, answer: { code: 'invalid', error: expect.stringMatching(/^«\w+» cannot be read\.$/) } })
    expect(JSON.stringify([w.groups, w.items])).toBe(before)
  })

  it('say what is missing for one that is about to be launched by hand, and change nothing', async () => {
    const { w, call } = evening([41]), look = vi.spyOn(w.ports, 'look').mockResolvedValue([{ code: 'push', repository: 'shop' }])
    expect(await call('get', '/look?projectId=shop&spec=41&agent=codex')).toEqual({ status: 200, answer: { lacks: [{ code: 'push', repository: 'shop', since: at('22:31'), person: true }] } })
    expect(await call('get', '/look?projectId=shop&chain=K1')).toMatchObject({ status: 200 })
    expect(look.mock.calls.map(([{ what, engine }]) => [what, engine])).toEqual([[{ spec: 41 }, { provider: 'codex' }], [{ chain: 'K1' }, null]])
    for (const which of ['projectId=shop', 'spec=41', 'projectId=shop&spec=first', 'projectId=shop&spec=41&chain=K1']) expect(await call('get', `/look?${which}`), which).toMatchObject({ status: 400, answer: { code: 'invalid' } })
    expect(w.items).toEqual([])
  })

  it('let anybody of the app read, and only the person, wherever they are, change something', async () => {
    const { w, call } = evening([41]), add = { ...NIGHT, items: [spec(41)] }
    for (const caller of [{ kind: 'app' }, { kind: 'agent', mission: 'm1' }, { kind: 'schedule' }] as const) {
      expect((await call('get', '/', undefined, caller)).status, caller.kind).toBe(200)
      expect((await call('get', '/choices', undefined, caller)).status, caller.kind).toBe(200)
      expect((await call('get', '/look?projectId=shop&spec=41', undefined, caller)).status, caller.kind).toBe(200)
      expect((await call('post', '/preview', { do: 'add', ...add }, caller)).status, caller.kind).toBe(200)
      for (const [does, path] of [['post', '/items'], ['patch', '/items'], ['post', '/items/move'], ['post', '/items/remove'], ['post', '/items/restore'], ['post', '/items/launch'], ['post', '/items/look'], ['patch', '/groups/g1'], ['post', '/groups/g1/go-on'], ['post', '/told']] as const)
        expect(await call(does, path, add, caller), `${caller.kind} ${path}`).toMatchObject({ status: 403, answer: { error: 'person-only' } })
    }
    expect(w.items).toEqual([])
    for (const caller of [{ kind: 'phone', device: 'd1' }, { kind: 'order', device: 'k1' }] as const) expect((await call('post', '/items/look', { ids: [] }, caller)).status, caller.kind).toBe(200)
    // Their own assistant, which asks them first.
    expect((await call('post', '/items', add, { kind: 'mcp' })).status).toBe(200)
    expect((await call('get', '/')).answer.groups[0]).toMatchObject({ createdBy: 'mcp', items: [{ title: 'Spec 41' }] })
  })

  it('go on when the person says so, after two stopped for the same', async () => {
    const { w, call } = evening(); w.most = 1
    for (const id of [41, 42]) Object.assign(w.spec(id), { minutes: 30, ends: { rule: 'noProgress', reason: 'It did not get any further.' } })
    const { groupId } = (await call('post', '/items', { ...NIGHT, items: [spec(41), spec(42), spec(43)] })).answer
    await w.until(at('2:00'))
    expect((await call('get', '/')).answer.groups[0]).toMatchObject({ hold: { code: 'sameCause' }, counts: { stopped: 2, waiting: 1 } })
    expect((await call('post', `/groups/${groupId}/go-on`)).answer.groups[0].hold).toBeNull()
    expect(w.starts.map(({ spec: started }) => started)).toEqual(['shop/41', 'shop/42', 'shop/43'])
  })

  it('answer once what was asked for is done', async () => {
    const { w, call } = evening([41]); await call('post', '/items', { ...NIGHT, items: [spec(41)] })
    const { id } = w.row(41), slow = <Value,>(value: Value) => new Promise<Value>(resolve => { setTimeout(resolve, 20, value) })
    w.ports.look = () => slow([{ code: 'signin' as const, detail: 'Claude' }]); w.ports.setOwnLimits = async (_, what) => { await slow(null); w.limits.push(what) }
    expect((await call('post', '/items/look', { ids: [id] })).answer.groups[0].items[0].lacks).toMatchObject([{ code: 'signin', person: true }])
    await call('patch', '/items', { ids: [id], budget: { minutes: 90, spendUsd: 5 } })
    expect(w.limits).toEqual([{ spec: 41 }])
  })

  it('note what fails here, and say so without a word for the person', async () => {
    const { w, call } = evening([41]), noted = vi.spyOn(console, 'error').mockImplementation(() => {})
    w.ports.setOwnLimits = () => Promise.reject(new Error('the record is locked'))
    expect(await call('post', '/items', { ...NIGHT, items: [spec(41)], budget: { minutes: 90, spendUsd: null } })).toEqual({ status: 500, answer: { code: 'failed', error: 'the record is locked' } })
    expect(noted).toHaveBeenCalledOnce()
    expect(w.items).toEqual([])
  })
})
