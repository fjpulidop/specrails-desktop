/** The schedule of another computer, looked at and changed from this one: sealed, by its own routes, with what each one calls the projects. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import { callerMark, type MarkedCaller } from '../../../caller'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { settle, twoComputers, type Atlas } from '../__fixtures__/atlas'
import type { TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { registerCloudRoutes } from '../adapters/http'
import { kindOf, projectsOf, readAsk, withProjects } from '../domain/schedule-there'

let server: FakeCloud, atlas: Atlas, pc: TestComputer
const idOf = ({ cloud }: TestComputer): string => cloud.view().computers.find(({ here }) => here)!.id
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); pc = atlas.pc
  pc.clock -= 1_000; pc.cloud.orders.accept(idOf(atlas.mac), true); pc.clock += 1_000; await settle(pc, atlas.mac)
})
afterEach(() => { for (const { cloud } of [atlas.mac, atlas.pc]) void cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

/** As the window of the Mac asks it, while both are at it. */
async function ask(method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object, caller?: MarkedCaller) {
  const app = express(), router = express.Router()
  app.use(express.json()); registerCloudRoutes(router, () => atlas.mac.cloud); app.use('/api', router)
  let ended = false
  const asking = request(app)[method](`/api/cloud/computers/${idOf(pc)}/schedule${path}`).set(caller ? callerMark(caller) : {}).send(body).then(answer => { ended = true; return answer })
  while (!ended) { await pc.cloud.sync(); await pc.cloud.orders.idle(); await atlas.mac.cloud.sync(); await new Promise(resolve => setTimeout(resolve, 5)) }
  const { status, body: said } = await asking
  return { status, said }
}

describe('the schedule of another computer', () => {
  it('is asked with what the project is called there, and comes back with what it is called here', async () => {
    const view = { groups: [{ id: 'g1', items: [{ id: 'i1', title: atlas.pcProject, project: { id: atlas.pcProject, name: 'Atlas' } }] }] }
    pc.host.onSchedule = () => ({ status: 200, answer: { groupId: 'g1', goes: [{ projectId: atlas.pcProject }] }, view })
    const { status, said } = await ask('post', '/items', { items: [{ projectId: 'atlas', what: { spec: 15 } }], said: { at: 'tonight' } })
    expect(status).toBe(200)
    expect(pc.host.scheduled).toEqual([{ device: idOf(atlas.mac), shared: [atlas.pcProject], ask: { method: 'POST', path: '/items', query: {}, body: { items: [{ projectId: atlas.pcProject, what: { spec: 15 } }], said: { at: 'tonight' } } } }])
    // A title that happens to be the name of something is what somebody wrote.
    expect(said).toEqual({ answer: { groupId: 'g1', goes: [{ projectId: 'atlas' }] }, view: { groups: [{ id: 'g1', items: [{ id: 'i1', title: atlas.pcProject, project: { id: 'atlas', name: 'Atlas' } }] }] } })
  })
  it('has there what was written here a moment ago before it is given an hour', async () => {
    atlas.onMac.edit(15, ({ record }) => { record.problem = 'Agreed just now' })
    let there = ''
    pc.host.onSchedule = () => { there = atlas.onPc.spec(15).record.problem!; return { status: 200, answer: {} } }
    await ask('post', '/items', { items: [{ projectId: 'atlas', what: { spec: 15 } }] })
    expect(there).toBe('Agreed just now')
  })
  it('leaves this one once it has an hour there, and only then', async () => {
    const goes = [{ projectId: atlas.pcProject, what: { spec: 15 }, title: 'x' }]
    pc.host.onSchedule = () => ({ status: 200, answer: { goes } })
    await ask('post', '/preview', { do: 'add', items: [] }); await ask('post', '/items/move', { ids: ['i1'] })
    pc.host.onSchedule = () => ({ status: 409, answer: { code: 'changed', error: 'no', goes } })
    await ask('post', '/items', { items: [{ projectId: 'atlas', what: { spec: 15 } }] })
    expect(atlas.mac.scheduledThere).toEqual([])
    pc.host.onSchedule = () => ({ status: 200, answer: { goes } })
    await ask('post', '/items', { items: [{ projectId: 'atlas', what: { spec: 15 } }] })
    expect(atlas.mac.scheduledThere).toEqual([{ projectId: 'atlas', what: { spec: 15 } }])
  })
  it('says no as its own routes do', async () => {
    pc.host.onSchedule = () => ({ status: 409, answer: { code: 'changed', error: 'Somebody changed it.' } })
    expect(await ask('post', '/items/move', { ids: ['i1'] })).toEqual({ status: 409, said: { code: 'changed', error: 'Somebody changed it.' } })
  })
  it('tells why there is no answer: an earlier version, nobody who knows whether it was done, or one that takes no orders from here', async () => {
    const no = async () => { const { status, said } = await ask('get', ''); return [status, (said as { code: string }).code] }
    pc.host.onSchedule = () => ({ json: { error: 'action_not_allowed_for_companion' }, status: 403 } as never)
    expect(await no()).toEqual([409, 'there-older'])
    pc.host.onSchedule = () => { throw new Error('closed') }
    expect(await no()).toEqual([409, 'there-silent'])
    pc.cloud.orders.accept(idOf(atlas.mac), false)
    expect(await no()).toEqual([409, 'there-refused'])
  })
  it('is known sooner not to answer when it was only to be read', async () => {
    const real = Date.now.bind(Date), later = (ms: number) => new Promise<'waits'>(resolve => setTimeout(() => resolve('waits'), ms)); let ahead = 0
    vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead)
    const asked = (method: 'GET' | 'POST', path: string, body?: Record<string, unknown>) => atlas.mac.cloud.scheduleThere(idOf(pc), { method, path, ...(body ? { body } : {}) })
    const read = asked('GET', ''), change = asked('POST', '/items/remove', { ids: ['i1'] })
    expect(await Promise.race([read, later(300)])).toBe('waits')
    ahead = 41_000
    expect(await read).toEqual({ no: 'there-off' }); expect(await Promise.race([change, later(300)])).toBe('waits')
    ahead = 121_000
    expect(await change).toEqual({ no: 'there-off' })
  })

  it('is changed by the person alone, here or on their phone, and read by the agent of a mission too', async () => {
    const agent: MarkedCaller = { kind: 'agent', mission: 'm1' }
    expect([(await ask('get', '', undefined, agent)).status, (await ask('post', '/preview', { do: 'add' }, agent)).status, (await ask('post', '/items', {}, agent)).status, (await ask('post', '/items', { items: [] }, { kind: 'phone', device: 'p1' })).status, (await ask('post', '/items', { items: [] }, { kind: 'order', device: 'x' })).status]).toEqual([200, 200, 403, 200, 403])
    expect((await ask('post', '/told', { ids: [] })).status).toBe(404)
  })
  it('is not read from a phone that says it is a window', async () => {
    const compared = pc.session.compared
    pc.session.compared = id => { const known = compared(id); return known && { ...known, kind: 'phone' } }
    await ask('get', '')
    expect([pc.host.scheduled, pc.host.phoned.map(({ tool }) => tool)]).toEqual([[], ['specrails_schedule']])
  })
})

describe('what can be asked of it', () => {
  it('is what its page has, and nothing else of the computer', () => {
    expect([kindOf({ method: 'GET', path: '' }), kindOf({ method: 'POST', path: '/items/launch' }), kindOf({ method: 'PUT', path: '/settings' }), kindOf({ method: 'GET', path: '/settings' }), kindOf({ method: 'POST', path: '/../settings' }), kindOf({ method: 'PATCH', path: '/groups/a/b' })])
      .toEqual(['read', 'begins', 'change', null, null, null])
    expect([readAsk(null), readAsk({ method: 'GET', path: '', body: [] }), readAsk({ method: 'GET', path: '/look', query: { spec: 1 } })]).toEqual([null, null, null])
  })
  it('names its projects once each, and each computer reads them by its own id', () => {
    const ask = { method: 'POST' as const, path: '/items', body: { items: [{ projectId: 'a', what: { spec: 1 } }, { projectId: 'a', what: { spec: 2 } }, { projectId: 'b', what: { chain: 'K1' } }] } }
    expect(projectsOf(ask)).toEqual(['a', 'b'])
    expect(withProjects({ ...ask, projects: [{ id: 'a', name: 'a' }], project: { id: 'b' }, id: 'a' }, new Map([['a', '1'], ['b', '2']]))).toMatchObject({ body: { items: [{ projectId: '1' }, { projectId: '1' }, { projectId: '2' }] }, projects: [{ id: '1', name: 'a' }], project: { id: '2' }, id: 'a' })
  })
})
