/** What is asked between computers while the keys of the profiles change, somebody goes or a phone comes in: it is done once or not at all, and whoever asked knows. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { seenNow } from '../domain/asking'
import type { Json, JsonObject, OrderRequest, OrderView } from '../domain/contract'
import { another, build, code, settle, state, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import type { MemoryProject, TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone, type TestPhone } from '../__fixtures__/phones'
import { CloudUnreachable } from '../ports'
import { seenOf } from './order-asks'

const STOP = seenOf('stop')
let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer, mini: TestComputer, onPc: MemoryProject
/** The PC takes orders from the Mac. The Mini is only in the account: nobody but the Mac has compared its letters. */
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); ({ mac, pc, onPc } = atlas);
  ({ computer: mini } = await another('Mini', server, mac, atlas.cloudId))
  await settle(mac, pc)
  accept(pc, idOf(mac))
  asTheApp(pc)
})
afterEach(() => { for (const { cloud } of [mac, pc, mini]) void cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

const idOf = ({ cloud, identity }: TestComputer): string => cloud.view().computers.find(({ here }) => here)?.id ?? identity.read()!.device.id
/** A while ago: only what is sent after it counts. */
function accept(on: TestComputer, from: string): void { on.clock -= 1_000; on.cloud.orders.accept(from, true); on.clock += 1_000 }
const keyVersion = (): number => server.data.profiles.get(atlas.profile)!.keyVersion
const problem = (of: TestComputer): unknown => of.cloud.view().profiles[0]!.sync.problem?.code
const ended = ({ state: how, code: why }: OrderView): unknown => why ? [how, why] : how
/** How many the PC has, as the server knows it. */
const turns = (): number => [...server.data.profiles.get(atlas.profile)!.claims.values()].filter(({ device }) => device === idOf(pc)).length
const routes = (): string[] => pc.host.calls.map(({ route }) => route.split('/').slice(-2).join('/'))
const ask = async (request: Partial<OrderRequest> = {}): Promise<string> => (await mac.cloud.orders.send({ to: idOf(pc), projectId: 'atlas', kind: 'spec.start', item: 'spec/15', ...request } as OrderRequest)).id
const asked = (id: string): unknown => ended(mac.cloud.orders.one(id))
async function carry(...computers: TestComputer[]): Promise<void> {
  for (let time = 0; time < 3; time++) for (const computer of computers.length ? computers : [mac, pc]) { await computer.cloud.sync(); await computer.cloud.orders.idle() }
}
/** Its routes do what the ones of the app do: a build begins with the turn, or it is refused in the words of the app. */
function asTheApp(computer: TestComputer): void {
  computer.host.answer = async route => {
    const [, project, spec, what] = /^\/projects\/([^/]+)\/tickets\/(\d+)\/build\/(start|stop-by-person)$/.exec(route) ?? [], id = decodeURIComponent(project ?? '')
    try {
      if (what === 'start') { await computer.cloud.ownership(id).claim({ spec: Number(spec) }); build(computer.projects.get(id)!, Number(spec)) }
      if (what === 'stop-by-person') computer.projects.get(id)!.edit(Number(spec), document => { document.record.state = 'stopped' })
      return { status: 200 }
    } catch (error) { const { code: error_, message } = error as { code: string; message: string }; return { status: 409, body: { error: error_, detail: message } } }
  }
}
/** The app of the PC takes its time to answer. */
function slowly(): { begun: () => Promise<void>; go: () => void } {
  const done = pc.host.answer!, { promise, resolve } = Promise.withResolvers<void>(), calls = pc.host.calls.length
  pc.host.answer = async (route, body) => { await promise; return done(route, body) }
  return { begun: () => vi.waitFor(() => expect(pc.host.calls.length).toBeGreaterThan(calls)), go: resolve }
}
/** The PC builds it, and says what can be asked of it. */
async function buildingThere(spec: number): Promise<void> {
  await pc.cloud.ownership(atlas.pcProject).claim({ spec }); build(onPc, spec)
  onPc.edit(spec, document => { document.progress = { [idOf(pc)]: { workedMs: 0, spentUsd: null, turns: 0, asks: { build: STOP } as unknown as JsonObject } } as unknown as Json })
  await settle(pc, mac)
}
async function letPhoneIn(by: TestComputer): Promise<TestPhone> {
  const mobile = await phone(server)
  // The person looks at it first: it shows letters for every computer that is in.
  await mobile.letters(idOf(by)); await by.cloud.sync()
  await by.cloud.approve(mobile.id, by.cloud.view().computers.find(({ id }) => id === mobile.id)!.letters!)
  return mobile
}

describe('the keys change', () => {
  it('while an order waits: it is done, and what it does is sealed with the new ones', async () => {
    const id = await ask()
    await mac.cloud.changeKeys(); await carry()
    expect([asked(id), routes(), keyVersion(), state(atlas.onMac, 15)]).toEqual(['done', ['build/start'], 2, 'building'])
    expect([problem(mac), problem(pc)]).toEqual([undefined, undefined])
  })
  it('while an order is being done, which is not done again', async () => {
    const { begun, go } = slowly(), id = await ask()
    await pc.cloud.sync(); await begun()
    await mac.cloud.changeKeys(); await pc.cloud.sync()
    expect(asked(id)).not.toBe('done')
    go(); await carry()
    expect([asked(id), routes(), keyVersion(), state(atlas.onMac, 15)]).toEqual(['done', ['build/start'], 2, 'building'])
  })
  it('because somebody else goes, with an order under way', async () => {
    const { begun, go } = slowly(), id = await ask()
    await pc.cloud.sync(); await begun()
    await mac.cloud.removeComputer(idOf(mini)); go(); await carry()
    expect([asked(id), routes(), keyVersion()]).toEqual(['done', ['build/start'], 2])
  })
  it('and the computer that gets the order was not given them: it begins nothing that it could not tell, it stops what is asked, and goes on once it has them', async () => {
    await buildingThere(16)
    const before = turns(), start = await ask(), stop = await ask({ kind: 'spec.stop', item: 'spec/16', seen: STOP })
    await mini.cloud.sync(); await mini.cloud.changeKeys(); await carry(pc)
    expect([problem(pc), state(onPc, 15), state(onPc, 16)]).toEqual(['waiting_key', 'saved', 'stopped'])
    // What it answers does not go in the profile: whoever asked has it all the same.
    await mac.cloud.sync()
    expect([asked(start), asked(stop)]).toEqual([['refused', 'cloud-not-ready'], 'done'])
    expect(turns()).toBe(before)
    // The Mac has them and has compared the letters of the PC.
    await carry()
    const again = await ask(); await carry()
    expect([asked(again), problem(pc), state(atlas.onMac, 15), state(atlas.onMac, 16)]).toEqual(['done', undefined, 'building', 'stopped'])
  })
})

describe('somebody goes', () => {
  it('and what was asked of it does not go on waiting', async () => {
    const id = await ask()
    await mac.cloud.removeComputer(idOf(pc))
    expect(asked(id)).toBe('unknown')
    await carry()
    expect([pc.host.calls, pc.cloud.view().session, server.data.orders.size]).toEqual([[], 'out', 0])
  })
  it('taken out by another computer, and the one that had asked knows with its next round', async () => {
    const id = await ask()
    await mini.cloud.removeComputer(idOf(pc)); mac.clock += 61_000
    await carry(mac)
    expect([asked(id), await code(ask())]).toEqual(['unknown', 'not_compared'])
  })
  it('and nothing that it had asked for is done, neither what waits nor what is in hand', async () => {
    const { begun, go } = slowly(), first = await ask({ kind: 'chain.hold', item: 'chain/K1' }), second = await ask({ kind: 'spec.discard', item: 'spec/15' })
    pc.host.preflights = []
    await pc.cloud.sync(); await begun()
    expect(pc.host.calls).toHaveLength(2)
    const third = await ask({ kind: 'spec.discard', item: 'spec/16' })
    await pc.cloud.removeComputer(idOf(mac))
    expect(pc.cloud.view().orders.from).toEqual([])
    go(); await carry(pc)
    expect(routes()).toEqual(['K1/hold', 'record/discard'])
    expect([first, second, third].map(id => pc.cloud.orders.page().orders.find(order => order.id === id)?.state)).toEqual(['done', 'done', undefined])
  })
  it('and from the moment the person says so nothing of it is accepted, also when the cloud could not be told', async () => {
    server.offline = true
    await expect(pc.cloud.removeComputer(idOf(mac))).rejects.toThrow(CloudUnreachable)
    server.offline = false
    expect(pc.cloud.view().orders.from).toEqual([])
    const id = await ask(); await carry()
    expect([asked(id), pc.host.calls]).toEqual([['refused', 'not_accepted'], []])
  })
  it('and once it is back, letting it ask is another decision', async () => {
    await pc.cloud.removeComputer(idOf(mac)); await mac.cloud.sync()
    await mac.signIn(); await pc.cloud.sync()
    const waiting = pc.cloud.view().computers.find(({ state: listed }) => listed === 'pending')!
    await mac.cloud.confirmApprover(idOf(pc), waiting.letters!); await pc.cloud.approve(waiting.id, waiting.letters!); await settle(mac, pc)
    const id = await ask(); await carry()
    expect([asked(id), pc.host.calls]).toEqual([['refused', 'not_accepted'], []])
  })
})

describe('a phone', () => {
  const place = (): { profile: string; project: string } => ({ profile: atlas.profile, project: atlas.cloudId })
  it('comes in, which changes the keys, with an order under way', async () => {
    const { begun, go } = slowly(), id = await ask()
    await pc.cloud.sync(); await begun()
    const mobile = await letPhoneIn(mac); await pc.cloud.sync()
    go(); await carry()
    expect([asked(id), routes(), keyVersion()]).toEqual(['done', ['build/start'], 2])
    expect((await mobile.read(atlas.profile, idOf(mac))).find(({ name }) => name.endsWith('/spec/15'))!.content).toMatchObject({ record: { state: 'building' } })
  })
  it('asks for nothing until the person lets it on this computer, where it was let in, and then this one does it', async () => {
    const mobile = await letPhoneIn(pc)
    await buildingThere(16)
    const stop = { kind: 'spec.stop', item: 'spec/16', seen: STOP } as const, before = await mobile.ask(idOf(pc), place(), stop); await carry(pc)
    expect([await mobile.heard(before), pc.host.calls]).toMatchObject([{ state: 'refused', code: 'not_accepted' }, []])
    accept(pc, mobile.id)
    const after = await mobile.ask(idOf(pc), place(), stop); await carry(pc)
    expect([await mobile.heard(after), pc.host.calls]).toMatchObject([{ state: 'done' }, [{ from: mobile.id }]])
    // It was let in on the PC: the Mac has not compared its letters, and cannot be told to obey it.
    mac.clock += 61_000; await mac.cloud.sync()
    expect(() => mac.cloud.orders.accept(mobile.id, true)).toThrow(expect.objectContaining({ code: 'not_compared' }))
    expect([await mobile.ask(idOf(mac), place(), stop).then(() => carry(mac)), mac.host.calls]).toEqual([undefined, []])
  })
  it.each([['spec.start', 'spec/15', 15], ['chain.launch', 'chain/K1', 16]] as const)('launches what it has in front also from a page that knows less of a Spec than it says now: %s', async (kind, item, spec) => {
    const mobile = await letPhoneIn(pc); accept(pc, mobile.id)
    onPc.edit(spec, ({ record }) => Object.assign(record, {
      criteria: [{ id: 'C1', text: 'It pays', kind: 'checkable', accepted: true, proposedBy: 'agent', shown: 'A test' }], openQuestions: [{ question: 'Who pays?', answer: 'The shop', options: [{ text: 'The shop' }], settledBy: 'person' }],
      decisions: [{ id: 'D1', text: 'In cents', reason: 'No rounding', at: '2026-12-01T10:00:00.000Z', by: 'agent', defining: true }], seeing: 'Pay with a card', careful: ['Prices are cents'],
    }))
    await settle(pc)
    const ask = async (): Promise<string> => { const all = await mobile.read(atlas.profile, idOf(pc)); return mobile.ask(idOf(pc), place(), { kind, item, seen: seenOf(seenNow(kind, item, local => all.find(({ name }) => name.endsWith(`/${local}`))?.content, true)!) }) }
    const late = await ask()
    onPc.edit(spec, ({ record }) => { record.outcome = 'Another one' }); await carry(pc)
    expect([await mobile.heard(late), pc.host.calls]).toMatchObject([{ state: 'refused', code: 'changed' }, []])
    const now = await ask(); await carry(pc)
    expect([await mobile.heard(now), pc.host.calls.length]).toMatchObject([{ state: 'done' }, 1])
  })
  it('that is removed loses it at once, with what it had asked for', async () => {
    const mobile = await letPhoneIn(pc)
    await buildingThere(16); accept(pc, mobile.id)
    await mobile.ask(idOf(pc), place(), { kind: 'spec.stop', item: 'spec/16', seen: STOP })
    await pc.cloud.removeComputer(mobile.id); await carry(pc)
    expect([pc.cloud.view().orders.from, pc.host.calls, state(onPc, 16)]).toEqual([[idOf(mac)], [], 'building'])
  })
})

describe('a server that goes back to a copy', () => {
  const goBackTo = (copy: FakeCloud['data']): void => { Object.assign(server.data, structuredClone(copy)) }
  it('from when the order waited: it is not done twice, and whoever asked still knows', async () => {
    const id = await ask(), copy = structuredClone(server.data)
    await carry()
    goBackTo(copy); await carry()
    expect([asked(id), routes(), [...server.data.orders.values()].map(({ state: at }) => at)]).toEqual(['done', ['build/start'], ['answered']])
  })
  it('from when it waited, and the answer had not been heard: it is told from what the other one wrote down', async () => {
    const id = await ask(), copy = structuredClone(server.data)
    await carry(pc); goBackTo(copy); pc.restart(); asTheApp(pc)
    await carry()
    expect([asked(id), routes()]).toEqual(['done', ['build/start']])
  })
  it('from before it was asked, and with the keys of before: what is asked after it is done as ever', async () => {
    const copy = structuredClone(server.data)
    await mac.cloud.changeKeys(); const lost = await ask(); goBackTo(copy)
    mac.clock += 61_000; pc.clock += 61_000; await settle(mac, pc)
    const id = await ask({ item: 'spec/17' }); await carry()
    expect([asked(id), routes(), title(atlas.onMac, 17), problem(mac), problem(pc)]).toEqual(['done', ['build/start'], 'Seventeen', undefined, undefined])
    // Nobody took it, and in an hour it is known.
    mac.clock += 3_600_000; await mac.cloud.sync()
    expect(asked(lost)).toBe('expired')
  })
})
