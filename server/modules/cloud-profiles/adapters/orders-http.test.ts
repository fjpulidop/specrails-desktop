import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callerMark, type MarkedCaller } from '../../../caller'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { twoComputers } from '../__fixtures__/atlas'
import type { TestComputer } from '../__fixtures__/computers'
import { startFakeCloud } from '../__fixtures__/fake-cloud'
import { registerCloudRoutes } from './http'
import { registerOrderRoutes } from './orders-http'

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks(); bindMissionHomes(null) })

type Method = 'get' | 'post' | 'put'
/** A computer through its routes, as whoever `caller` is; without one, the window. */
function web(computer: TestComputer | null) {
  const app = express(), router = express.Router()
  app.use(express.json())
  registerCloudRoutes(router, () => computer?.cloud ?? null); registerOrderRoutes(router, () => computer?.cloud ?? null)
  app.use('/api', router)
  return async (method: Method, path: string, body?: object, caller?: MarkedCaller) => { const { status, body: answer } = await request(app)[method](`/api/cloud${path}`).set(caller ? callerMark(caller) : {}).send(body); return { status, body: answer as Record<string, any> } }
}
async function pair(features: string[] = ['orders']) {
  const all = await twoComputers(startFakeCloud({ features })), id = (computer: TestComputer): string => computer.cloud.view().computers.find(({ here }) => here)!.id
  return { ...all, macId: id(all.mac), pcId: id(all.pc), onMacWeb: web(all.mac), onPcWeb: web(all.pc) }
}
const START = (to: string) => ({ to, projectId: 'atlas', kind: 'spec.start', item: 'spec/15' })
const NOT_THE_PERSON: MarkedCaller[] = [{ kind: 'agent', mission: 'm-1' }, { kind: 'agent', mission: null }, { kind: 'order', device: 'PC' }, { kind: 'phone', device: 'p-1' }, { kind: 'app' }]

describe('orders through the routes', () => {
  it('go from the window or the person\'s own assistant to a computer that accepted them, and are read on both', async () => {
    const { mac, pc, macId, pcId, onMacWeb, onPcWeb } = await pair()
    pc.clock = -1_000
    expect(await onPcWeb('put', `/computers/${macId}/orders`, { accept: true })).toMatchObject({ status: 200, body: { cloud: { orders: { ready: true, from: [macId] } } } })
    pc.clock = 0
    const sent = await onMacWeb('post', '/orders', { ...START(pcId), engine: { provider: 'claude' }, anything: 'else' }, { kind: 'mcp' })
    expect(sent).toMatchObject({ status: 200, body: { order: { direction: 'out', kind: 'spec.start', state: 'waiting' }, cloud: { orders: { sent: [{ item: 'spec/15' }] } } } })
    for (let time = 0; time < 2; time++) { await mac.cloud.sync(); await pc.cloud.sync(); await pc.cloud.orders.idle() }
    await mac.cloud.sync()
    expect((await onMacWeb('get', `/orders/${sent.body.order.id}`)).body.order).toMatchObject({ state: 'done' })
    expect((await onPcWeb('get', '/orders')).body).toMatchObject({ next: null, orders: [{ direction: 'in', computer: { name: 'Mac' }, state: 'done' }] })
    expect((await onPcWeb('put', `/computers/${macId}/orders`, { accept: false })).body.cloud.orders.from).toEqual([])
  })

  it('are taken back while they wait', async () => {
    const { pcId, onMacWeb } = await pair(), { body } = await onMacWeb('post', '/orders', START(pcId))
    expect(await onMacWeb('post', `/orders/${body.order.id}/cancel`)).toMatchObject({ status: 200, body: { order: { state: 'cancelled' } } })
  })

  it('are read by pages of the size that is asked for, without leaving any out', async () => {
    const { pcId, onMacWeb } = await pair(), sent: string[] = []
    for (const kind of ['spec.start', 'check', 'check']) sent.unshift((await onMacWeb('post', '/orders', { ...START(pcId), kind })).body.order.id as string)
    const first = (await onMacWeb('get', '/orders?size=2')).body, rest = (await onMacWeb('get', `/orders?size=2&before=${encodeURIComponent(first.next as string)}`)).body
    expect([...first.orders, ...rest.orders].map(({ id }: { id: string }) => id).sort()).toEqual(sent.sort())
    expect([first.orders.length, rest.next]).toEqual([2, null])
    for (const size of ['0', '101', 'all']) expect(await onMacWeb('get', `/orders?size=${size}`), size).toMatchObject({ status: 400 })
  })

  it('are refused when they say nothing that can be done, in the words of the app', async () => {
    const { pcId, onMacWeb, onPcWeb } = await pair()
    for (const body of [{}, { ...START(pcId), to: '' }, { ...START(pcId), item: '../projects' }, { ...START(pcId), kind: 'trust' }, { ...START(pcId), engine: 'claude' }, { ...START(pcId), kind: 'mission.send', item: 'mission/x', text: 5 }]) expect((await onMacWeb('post', '/orders', body)).status, JSON.stringify(body)).toBeGreaterThanOrEqual(400)
    expect(await onMacWeb('post', '/orders', { ...START(pcId), to: 'nobody' })).toMatchObject({ status: 409, body: { error: 'not_compared' } })
    expect(await onMacWeb('post', '/orders', { ...START(pcId), projectId: 'gone' })).toMatchObject({ status: 404, body: { error: 'not_found' } })
    expect(await onMacWeb('get', '/orders/gone')).toMatchObject({ status: 404 })
    expect(await onMacWeb('get', '/orders?before=yesterday')).toMatchObject({ status: 400 })
    expect(await onMacWeb('get', '/missions/gone/asks')).toMatchObject({ status: 404 })
    for (const accept of [undefined, 'yes', 1]) expect(await onPcWeb('put', '/computers/x/orders', { accept })).toMatchObject({ status: 400 })
    expect(await onPcWeb('put', '/computers/x/orders', { accept: true })).toMatchObject({ status: 409, body: { error: 'not_compared' } })
  })

  it('do not exist with a cloud that does not carry them, nor with none', async () => {
    const { macId, pcId, onMacWeb, onPcWeb } = await pair([])
    expect(await onMacWeb('post', '/orders', START(pcId))).toMatchObject({ status: 409, body: { error: 'not_yet' } })
    expect(await onPcWeb('put', `/computers/${macId}/orders`, { accept: true })).toMatchObject({ status: 409, body: { error: 'not_yet' } })
    expect((await onMacWeb('get', '')).body.cloud.orders).toEqual({ ready: false, from: [], sent: [] })
    expect(await web(null)('post', '/orders', START(pcId))).toMatchObject({ status: 404, body: { error: 'disabled' } })
  })
})

describe('who decides', () => {
  it.each(NOT_THE_PERSON)('is never $kind: it sends nothing, takes nothing back and compares nothing', async caller => {
    const { mac, pcId, onMacWeb } = await pair(), { body: { order } } = await onMacWeb('post', '/orders', START(pcId)), sent = mac.cloud.orders.page().orders.length
    const compare = vi.spyOn(mac.cloud, 'compare')
    for (const [path, body] of [['/orders', START(pcId)], [`/orders/${order.id}/cancel`, {}], [`/computers/${pcId}/compare`, { letters: 'x' }]] as const) expect(await onMacWeb('post', path, body, caller), path).toMatchObject({ status: 403, body: { error: 'person-only' } })
    expect([mac.cloud.orders.page().orders.length, mac.cloud.orders.one(order.id).state, compare.mock.calls.length]).toEqual([sent, 'waiting', 0])
  })
  it.each<MarkedCaller>([...NOT_THE_PERSON, { kind: 'mcp' }])('of who sends orders here is only the window, not $kind', async caller => {
    const { pc, macId, onPcWeb } = await pair()
    for (const accept of [true, false]) expect(await onPcWeb('put', `/computers/${macId}/orders`, { accept }, caller)).toMatchObject({ status: 403, body: { error: 'person-only' } })
    expect(pc.cloud.view().orders.from).toEqual([])
  })
})
