/** What another computer asks of the schedule of this one, over its real routes: of the projects that the two have, and of no other. */
import express from 'express'
import { once } from 'events'
import type { Server } from 'http'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('./auth', async original => ({ ...await original<typeof import('./auth')>(), loadOrGenerateToken: () => 'schedule-from-afar-test' }))
import { callerOf } from './caller'
import { createInternalApi } from './internal-api'
import type { ScheduleAsk } from './modules/cloud-profiles/domain/schedule-there'
import type { ScheduleView } from './modules/schedule'
import { createScheduleRouter } from './modules/schedule/adapters/http'
import { at, MADRID, settle, world, type World } from './modules/schedule/__fixtures__/world'
import { answerScheduleFromAfar, viewThatFits } from './schedule-from-afar'

const servers: Server[] = [], NIGHT = { startsAt: at('23:30'), endsAt: at('7:00'), timeZone: MADRID, spendUsd: 20 }
const spec = (id: number, projectId = 'shop') => ({ projectId, what: { spec: id } })
afterEach(() => { for (const server of servers.splice(0)) server.close() })

async function there(w: World, shared = ['shop']) {
  const app = express(), others: Array<{ route: string; body: unknown; by: unknown }> = []
  app.use(express.json())
  app.use('/api/schedule', createScheduleRouter(w.schedule))
  app.use((req, res) => { others.push({ route: `${req.method} ${req.path}`, body: req.body, by: callerOf(req) }); res.json({ all: 'the settings of this computer' }) })
  const server = app.listen(0, '127.0.0.1')
  servers.push(server)
  await once(server, 'listening')
  const api = createInternalApi({ port: (server.address() as { port: number }).port, caller: { kind: 'order', device: 'mac' } })
  const ask = async (method: ScheduleAsk['method'], path: string, body?: Record<string, unknown>, query?: Record<string, string>) => {
    const said = await answerScheduleFromAfar(api, shared, { method, path, ...(body ? { body } : {}), ...(query ? { query } : {}) }, 40_000)
    await settle()
    return said as { status: number; answer: Record<string, any>; view?: ScheduleView } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  return { ask, others }
}
/** Two Specs of a project that both have, and one of a project that is only here. */
async function evening() { const w = world({ now: at('22:31') }); w.has(41); w.has(42); w.has(7, { projectId: 'booking' } as never); return { w, ...await there(w) } }

describe('the schedule of this computer, asked from another one', () => {
  it('is given an hour, moved and begun from there, and each answer brings how everything is', async () => {
    const { w, ask } = await evening(), { answer: choices } = await ask('GET', '/choices')
    expect(choices.projects.map(({ id, items }: { id: string; items: unknown[] }) => [id, items.length])).toEqual([['shop', 2]])
    const { answer: seen } = await ask('POST', '/preview', { do: 'add', ...NIGHT, items: [spec(41), spec(42)] })
    expect([seen.goes.length, w.items.length]).toEqual([2, 0])
    const added = await ask('POST', '/items', { ...NIGHT, items: [spec(41), spec(42)], seen: seen.seen })
    expect([added.status, added.answer.goes.length, added.view!.groups[0]!.counts.ready + added.view!.groups[0]!.counts.waiting]).toEqual([200, 2, 2])
    const group = String(added.answer.groupId), [first, second] = added.view!.groups[0]!.items.map(({ id }) => id) as [string, string]
    expect((await ask('PATCH', `/groups/${group}`, { order: [second, first] })).view!.groups[0]!.items.map(({ id }) => id)).toEqual([second, first])
    expect((await ask('PATCH', `/groups/${group}`, { spendUsd: null })).view!.groups[0]!.spendUsd).toBeNull()
    expect((await ask('POST', '/items/remove', { ids: [second] })).view!.groups[0]!.items.filter(({ state }) => state === 'waiting')).toHaveLength(1)
    await ask('POST', '/items/launch', { ids: [first] })
    expect(w.starts).toMatchObject([{ spec: 'shop/41' }])
  })
  it('undoes from there what was taken off, and nothing of a project that only this one has', async () => {
    const { w, ask } = await evening()
    await w.schedule.act({ do: 'add', ...NIGHT, by: 'app', items: [spec(7, 'booking'), spec(41)] } as never)
    const own = w.row(41).id, hidden = w.row(7).id
    await w.schedule.act({ do: 'remove', ids: [hidden] } as never)
    expect((await ask('POST', '/items/remove', { ids: [own] })).view!.groups.flatMap(({ items }) => items)).toEqual([])
    const back = await ask('POST', '/items/restore', { ids: [own] })
    expect([back.status, back.view!.groups[0]!.items.map(({ id }) => id)]).toEqual([200, [own]])
    expect(await ask('POST', '/items/restore', { ids: [hidden] })).toMatchObject({ status: 404, answer: { code: 'unknown-item' } })
    expect(w.row(7).state).not.toBe('waiting')
  })
  it('is never told of a project that only this one has, nor changes what is of it', async () => {
    const { w, ask } = await evening()
    await w.schedule.act({ do: 'add', ...NIGHT, by: 'app', items: [spec(7, 'booking'), spec(41), spec(42)] } as never)
    const hidden = w.row(7), { answer: view } = await ask('GET', '')
    expect([JSON.stringify(view).includes('booking'), view.groups[0].items.length, view.groups[0].others]).toEqual([false, 2, 1])
    expect(await ask('POST', '/items', { ...NIGHT, items: [spec(7, 'booking')] })).toMatchObject({ status: 403, answer: { code: 'not-shared' } })
    expect(await ask('GET', '/look', undefined, { projectId: 'booking', spec: '7' })).toMatchObject({ status: 403 })
    for (const path of ['/items/remove', '/items/launch', '/items/move']) expect(await ask('POST', path, { ids: [hidden.id], ...NIGHT }), path).toMatchObject({ status: 404, answer: { code: 'unknown-item' } })
    expect(await ask('PATCH', '/groups/other', { spendUsd: 1 })).toMatchObject({ status: 404, answer: { code: 'unknown-group' } })
    // The order of the list is changed for what is seen, and what is not seen stays in it.
    const [a, b] = view.groups[0].items.map(({ id }: { id: string }) => id)
    expect((await ask('PATCH', `/groups/${hidden.groupId}`, { order: [b, a] })).status).toBe(200)
    expect(w.items.filter(({ state }) => state === 'waiting')).toHaveLength(3)
    // Its hour is of everything in it, and what comes of it names only what is seen.
    const moved = await ask('PATCH', `/groups/${hidden.groupId}`, { startsAt: at('23:50'), endsAt: at('7:00'), timeZone: MADRID })
    expect([moved.status, JSON.stringify(moved).includes('booking')]).toEqual([200, false])
  })
  it('says no with the code of its routes', async () => {
    const { ask } = await evening()
    expect(await ask('POST', '/items', { ...NIGHT, startsAt: at('3:00'), endsAt: at('2:00'), items: [spec(41)] })).toMatchObject({ status: 400, answer: { code: expect.stringMatching(/^bad-/) } })
    expect(await ask('POST', '/told', { ids: [] } as never)).toMatchObject({ status: 404 })
  })
  it('of the settings changes the two that a night needs, and tells nothing of them', async () => {
    const { ask, others } = await evening(), by = { kind: 'order', device: 'mac' }
    expect((await ask('PUT', '/settings', { keepAwake: 'runs', railCapacity: 3, port: 1 })).answer).toEqual({})
    await ask('PUT', '/settings', { keepAwake: 'off' })
    await ask('POST', '/retry', { projectId: 'shop', spec: 41 })
    expect(others).toEqual([{ route: 'PUT /api/settings', body: { keepAwake: 'runs', railCapacity: 3 }, by }, { route: 'PUT /api/settings', body: {}, by }, { route: 'POST /api/projects/shop/tickets/41/build/retry', body: {}, by }])
  })
  it('leaves the oldest nights behind when not everything fits', () => {
    const group = (id: number, moment: string) => ({ id: `g${id}`, moment, startsAt: new Date(Date.UTC(2026, 0, id)).toISOString(), items: Array.from({ length: 40 }, (_, index) => `${id}-${index}-${Math.sin(id * 100 + index)}`) })
    const view = { groups: [...Array.from({ length: 30 }, (_, index) => group(index + 1, 'over')), group(31, 'ahead')] } as unknown as ScheduleView, { groups } = viewThatFits(view, 4_000)
    expect([groups.at(-1)!.id, groups.length > 1, groups.length < 31, groups.some(({ id }) => id === 'g30'), groups.some(({ id }) => id === 'g1')]).toEqual(['g31', true, true, true, false])
  })
})
