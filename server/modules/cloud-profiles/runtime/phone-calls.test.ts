/** What a phone does on a computer through the cloud: once, through the door of the phones, and back with what it answered. */
import { gunzipSync } from 'zlib'
import { randomBytes } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { settle, twoComputers, type Atlas } from '../__fixtures__/atlas'
import type { TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone, type TestPhone } from '../__fixtures__/phones'
import { ORDER_LIMITS, type OrderReply, type OrderSays } from '../domain/orders'
import { answerThatFits } from './phone-calls'

let server: FakeCloud, atlas: Atlas, pc: TestComputer, mobile: TestPhone
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); pc = atlas.pc
  mobile = await phone(server)
  await mobile.letters(idOf(pc)); await pc.cloud.sync()
  await pc.cloud.approve(mobile.id, pc.cloud.view().computers.find(({ id }) => id === mobile.id)!.letters!)
  pc.clock -= 1_000; pc.cloud.orders.accept(mobile.id, true); pc.clock += 1_000
})
afterEach(() => { for (const { cloud } of [atlas.mac, atlas.pc]) void cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

const idOf = ({ cloud }: TestComputer): string => cloud.view().computers.find(({ here }) => here)!.id
const read = (reply: OrderReply | null): unknown => reply?.answer ? JSON.parse(gunzipSync(Buffer.from(reply.answer, 'base64')).toString('utf8')) : reply
const call = (more: object = {}): OrderSays => ({ kind: 'call', item: 'spec/15', tool: 'specrails_specs', slug: 'shop', args: { action: 'record', project: atlas.cloudId, ref: '15', options: { op: 'item', question: 0, answer: 'Blue' } }, ...more }) as OrderSays
async function does(says: OrderSays): Promise<OrderReply | null> {
  const id = await mobile.ask(idOf(pc), { profile: atlas.profile, project: atlas.cloudId }, says)
  await pc.cloud.sync(); await pc.cloud.orders.idle()
  return mobile.heard(id)
}

describe('a call of a phone', () => {
  it('goes through the door of the phones, with what the project is called there, and comes back with what the phone calls it', async () => {
    pc.host.onPhone = (_tool, args) => ({ v: 2, ok: true, refs: { spec: `spec:${pc.host.phoned.length && 'pc'}-${encodeURIComponent(atlas.pcProject)}/15` }, data: { project: args.project } })
    const answer = read(await does(call())) as { status: number; json: { data: unknown }; after: unknown }
    expect(pc.host.phoned.map(({ device, projectId, args }) => [device, projectId, args])).toEqual([
      [mobile.id, atlas.pcProject, { action: 'record', project: atlas.pcProject, ref: '15', options: { op: 'item', question: 0, answer: 'Blue' } }],
      // How it stands then, which only this computer knows whole.
      [mobile.id, atlas.pcProject, { action: 'record', project: atlas.pcProject, ref: '15', options: { op: 'state' } }],
    ])
    expect([answer.status, answer.json.data, !!answer.after]).toEqual([200, { project: atlas.cloudId }, true])
  })
  it('is in the cloud with all that it changed before the phone hears of it', async () => {
    pc.host.onPhone = (_tool, args) => { if ((args.options as { op: string }).op === 'item') atlas.onPc.edit(15, ({ record }) => { record.problem = 'Said from the phone' }); return { v: 2, ok: true } }
    expect((await does(call()))?.state).toBe('done')
    await atlas.mac.cloud.sync()
    expect(atlas.onMac.spec(15).record.problem).toBe('Said from the phone')
  })
  it('is not told on the computer nor listed there: it is the person who is doing it', async () => {
    await does(call())
    expect([pc.cloud.view().recent.filter(({ code }) => code === 'order'), pc.host.calls]).toEqual([[], []])
  })
  it('is of all the projects that the two have when it is about what is scheduled, each one by its id', async () => {
    pc.host.onPhone = (_tool, args) => ({ v: 2, ok: true, data: { refs: args.refs, row: { ref: `spec:${encodeURIComponent(`pc-${atlas.pcProject}`)}/15`, project: { id: atlas.pcProject } } } })
    const args = { action: 'schedule', refs: [`spec:${atlas.cloudId}/15`], options: { op: 'add', at: 'tonight' } }, ref = `spec:${atlas.cloudId}/15`
    expect(read(await does(call({ item: 'project', args })))).toEqual({ status: 200, json: { v: 2, ok: true, data: { refs: [ref], row: { ref, project: { id: atlas.cloudId } } } } })
    expect(pc.host.phoned).toMatchObject([{ projectId: atlas.pcProject, shared: [atlas.pcProject], args: { refs: [`spec:${encodeURIComponent(`pc-${atlas.pcProject}`)}/15`] } }])
  })
  it('says no as the door does', async () => {
    pc.host.onPhone = () => ({ v: 2, ok: false, error: { code: 'conflict' } })
    expect(read(await does(call()))).toEqual({ status: 200, json: { v: 2, ok: false, error: { code: 'conflict' } } })
  })
  it('does not know when nobody answers', async () => {
    pc.host.onPhone = () => { throw new Error('socket hang up') }
    expect(await does(call())).toMatchObject({ state: 'unknown' })
  })
  it('does not touch what another computer has', async () => {
    await settle(atlas.mac, pc)
    await atlas.mac.cloud.ownership('atlas').claim({ spec: 15 })
    await settle(atlas.mac, pc)
    expect([await does(call()), pc.host.phoned]).toMatchObject([{ state: 'refused', code: 'elsewhere' }, []])
  })
  it('is of the project too, and one after another is not out of order', async () => {
    for (let time = 0; time < 3; time++) expect((await does(call({ item: 'project', args: { action: 'create', project: atlas.cloudId, title: `N${time}` } })))?.state).toBe('done')
    expect(pc.host.phoned.map(({ args }) => args.title)).toEqual(['N0', 'N1', 'N2'])
  })
  it('goes on here with a mission that has just begun on another one: what is there comes first', async () => {
    let synced = false
    atlas.onMac.edit(15, ({ record }) => { record.problem = 'Written on the Mac a moment ago' }); await atlas.mac.cloud.sync()
    pc.host.onPhone = () => { synced = atlas.onPc.spec(15).record.problem === 'Written on the Mac a moment ago'; return { v: 2, ok: true } }
    expect((await does(call({ item: 'project', tool: 'specrails_projects', args: { action: 'profiles', project: atlas.cloudId, ref: 'mission:one', options: { op: 'continue_mission' } } })))?.state).toBe('done')
    expect(synced).toBe(true)
  })
  it('of a phone that is not accepted does nothing', async () => {
    pc.cloud.orders.accept(mobile.id, false)
    expect([await does(call()), pc.host.phoned]).toMatchObject([{ state: 'refused' }, []])
  })
  it('lives little: whoever makes it is waiting', () => expect(ORDER_LIMITS.callLifeMs).toBeLessThan(90_000))
})

describe('a mission that is sent to another computer', () => {
  const taken = async <Sent,>(sending: Promise<Sent>): Promise<Sent> => {
    let ended = false
    void sending.then(() => { ended = true }, () => { ended = true })
    while (!ended) { await pc.cloud.sync(); await pc.cloud.orders.idle(); await atlas.mac.cloud.sync() }
    return sending
  }
  beforeEach(async () => { pc.clock -= 1_000; pc.cloud.orders.accept(idOf(atlas.mac), true); pc.clock += 1_000; await settle(pc, atlas.mac) })
  it('begins there with what was written here', async () => {
    pc.host.onPhone = () => ({ v: 2, ok: true, data: { ref: 'mission:new-one' } })
    expect(await taken(atlas.mac.cloud.startThere({ to: idOf(pc), projectId: 'atlas', text: 'Dark theme', provider: 'codex' }))).toMatchObject({ order: { state: 'done' }, mission: 'new-one' })
    expect(pc.host.phoned).toMatchObject([{ device: idOf(atlas.mac), projectId: atlas.pcProject, tool: 'specrails_missions', args: { action: 'create', message: 'Dark theme', provider: 'codex', project: atlas.pcProject, options: { waitMs: 0 } } }])
  })
  it('tells what that computer asks or refuses, and what it did not do when it does not take orders from here', async () => {
    pc.host.onPhone = () => ({ v: 2, ok: false, error: { code: 'confirmation_required', message: 'Ask', confirmToken: 't1', preview: { effect: 'Its agent stops' } } })
    const start = (): ReturnType<TestComputer['cloud']['startThere']> => taken(atlas.mac.cloud.startThere({ to: idOf(pc), projectId: 'atlas', text: 'x' }))
    expect((await start()).asks).toEqual({ confirm: 't1', effect: 'Its agent stops' })
    pc.host.onPhone = () => ({ v: 2, ok: false, error: { code: 'conflict', message: 'That agent is not there' } })
    expect((await start()).said).toBe('That agent is not there')
    pc.cloud.orders.accept(idOf(atlas.mac), false)
    expect((await start()).order).toMatchObject({ state: 'refused', code: 'not_accepted' })
  })
})

describe('an answer that is too long', () => {
  const noise = (): string => randomBytes(90_000).toString('base64'), opened = (text: string): Record<string, unknown> => JSON.parse(gunzipSync(Buffer.from(text, 'base64')).toString('utf8')) as Record<string, unknown>
  it('goes without how it stands, and then without what it brings, but says what was done', () => {
    expect(opened(answerThatFits({ status: 200, json: { ok: true, data: { a: 1 } }, after: noise() }))).toEqual({ status: 200, json: { ok: true, data: { a: 1 } } })
    expect(opened(answerThatFits({ status: 200, json: { ok: true, summary: 'Done', data: noise() } }))).toEqual({ status: 200, json: { ok: true, summary: 'Done', warnings: [expect.stringContaining('partial')] } })
  })
})
