import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { commandHash } from '../../accepted-commands/domain/command-hash'
import type { Json, JsonObject, OrderRequest, OrderView } from '../domain/contract'
import * as atlas from '../__fixtures__/atlas'
import { another, build, code, moveChain, roundOver, settle } from '../__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { missionAsk, seenOf } from './order-asks'

/** What a computer that builds something says of it, which only it understands. */
const S = { stop: seenOf('stop'), change: seenOf('change'), deliver: seenOf('deliver') }
const M = '11111111-1111-4111-8111-111111111111'
let server: FakeCloud
beforeEach(() => { server = startFakeCloud({ features: ['orders'] }); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); bindMissionHomes(null) })

const idOf = (computer: TestComputer): string => computer.cloud.view().computers.find(({ here }) => here)!.id
const kinds = (computer: TestComputer): unknown[] => computer.cloud.view().recent.flatMap(notice => notice.code === 'order' ? [[notice.computer, notice.kind, notice.about, notice.title]] : [])
const routes = (computer: TestComputer): string[] => computer.host.calls.map(({ route }) => route)
const ended = ({ state, code: why }: OrderView): unknown => why ? [state, why] : state

interface Pair extends atlas.Atlas { ask(request: Omit<OrderRequest, 'to' | 'projectId'>): Promise<string>; carry(id?: string): Promise<OrderView> }
/** The Mac and the PC, which takes orders from the Mac. */
async function pair(accepts = true): Promise<Pair> {
  const all = await atlas.twoComputers(server), { mac, pc } = all
  // A while ago: only what is sent after it counts.
  if (accepts) { pc.clock = -1_000; pc.cloud.orders.accept(idOf(mac), true); pc.clock = 0 }
  let last = ''
  return {
    ...all,
    async ask(request) { last = (await mac.cloud.orders.send({ to: idOf(pc), projectId: 'atlas', ...request } as OrderRequest)).id; return last },
    async carry(id = last) { for (let time = 0; time < 3; time++) { await mac.cloud.sync(); await pc.cloud.sync(); await pc.cloud.orders.idle() } await mac.cloud.sync(); return mac.cloud.orders.one(id) },
  }
}
/** The PC builds the Spec, and says what can be asked of it. */
async function buildingThere({ mac, pc, onPc, pcProject }: Pair, spec = 15, asks: JsonObject = { build: S.stop }): Promise<void> {
  await pc.cloud.ownership(pcProject).claim({ spec })
  build(onPc, spec)
  onPc.edit(spec, document => { document.progress = { [idOf(pc)]: { workedMs: 0, spentUsd: null, turns: 0, asks } } as unknown as Json })
  await settle(pc, mac)
}

describe('a build that is asked of another computer', () => {
  it('starts there, alone, and the person at each one knows', async () => {
    const all = await pair(), { mac, pc, ask, carry } = all, id = await ask({ kind: 'spec.start', item: 'spec/15', engine: { provider: 'claude', model: 'opus' } })
    expect(mac.cloud.orders.one(id)).toMatchObject({ direction: 'out', computer: { id: idOf(pc), name: 'PC' }, kind: 'spec.start', projectId: 'atlas', item: 'spec/15', title: 'Fifteen', state: 'waiting' })
    const done = await carry()
    expect(ended(done)).toBe('done')
    expect(pc.host.calls).toEqual([{ from: idOf(mac), route: `POST /projects/${encodeURIComponent(all.pcProject)}/tickets/15/build/start`, body: { mode: 'alone', engine: { provider: 'claude', model: 'opus' } } }])
    expect(pc.host.preflights).toEqual([{ projectId: all.pcProject, item: { spec: 15 }, engine: { provider: 'claude', model: 'opus' } }])
    expect([kinds(pc), kinds(mac)]).toEqual([[['Mac', 'spec.start', 'spec/15', 'Fifteen']], []])
    expect(pc.cloud.orders.page().orders).toMatchObject([{ direction: 'in', computer: { name: 'Mac' }, state: 'done', title: 'Fifteen' }])
  })
  it('publishes first what the person has just changed here, and starts from that', async () => {
    const { onMac, onPc, pc, ask, carry } = await pair()
    onMac.edit(15, ({ record }) => { record.problem = 'Changed a moment ago' })
    onMac.set('rules', { review: true })
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), onPc.spec(15).record.problem, onPc.documents.get('rules')]).toEqual(['done', 'Changed a moment ago', { review: true }])
    expect(routes(pc)).toHaveLength(1)
  })
  it('asks for nothing when somebody else changes it while it is published', async () => {
    const { mac, onPc, pc, ask } = await pair()
    onPc.edit(15, ({ record }) => { record.problem = 'By the other one' })
    await pc.cloud.sync()
    expect(await code(ask({ kind: 'spec.start', item: 'spec/15' }))).toBe('nothing_asked')
    expect([mac.cloud.view().orders.sent, server.data.orders.size]).toEqual([[], 0])
  })
  it('does nothing when it is not what the person saw any more', async () => {
    const { onPc, pc, ask, carry } = await pair()
    await ask({ kind: 'spec.start', item: 'spec/15' })
    onPc.edit(15, ({ record }) => { record.problem = 'Another thing' })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'changed'], []])
  })
  it('says what is missing there, and nothing has begun', async () => {
    const { pc, ask, carry } = await pair()
    pc.host.wrong = { code: 'fetch', detail: 'atlas' }
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([await carry(), pc.host.calls, kinds(pc)]).toMatchObject([{ state: 'refused', code: 'fetch', detail: 'atlas' }, [], []])
  })
  it('runs there only what is accepted there or was on the computer that asks', async () => {
    const { mac, onMac, pc, ask, carry } = await pair(), check = { repositoryId: 'main', command: 'npm', args: ['test'] }, hash = commandHash(check)
    onMac.set('settings', { budgets: { day: 5 }, checks: { verification: [check] } } as unknown as Json)
    pc.host.toAccept = [{ hash, line: 'npm test' }]
    // The Mac has not accepted it either: another one wrote it.
    mac.host.toAccept = [{ hash, line: 'npm test' }]
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([await carry(), pc.host.calls, pc.host.accepted]).toMatchObject([{ state: 'refused', code: 'commands', detail: 'npm test' }, [], []])
    mac.host.toAccept = []
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), routes(pc).length, pc.host.accepted]).toEqual(['done', 1, [hash]])
  })
  it.each([['spec.start', 'spec/15'], ['chain.launch', 'chain/K1']] as const)('does not run what only a phone has seen, whatever it says of it: %s', async (kind, item) => {
    const { pc, ask, carry } = await pair(), compared = pc.session.compared
    pc.session.compared = id => { const known = compared(id); return known && { ...known, kind: 'phone' } }
    pc.host.toAccept = [{ hash: commandHash({ command: 'npm', args: ['test'] }), line: 'npm test' }]
    await ask({ kind, item })
    expect([await carry(), pc.host.calls, pc.host.accepted]).toMatchObject([{ state: 'refused', code: 'commands', detail: 'npm test' }, [], []])
    pc.host.toAccept = []
    await ask({ kind, item })
    expect(ended(await carry())).toBe('done')
    expect(pc.cloud.view().recent[0]).toMatchObject({ code: 'order', phone: true, computer: 'Mac' })
  })
  it('does not begin again what that computer is already at, nor what is over: whoever is at it there would lose it', async () => {
    const all = await pair(), { mac, pc, onPc, ask, carry, pcProject } = all
    await buildingThere(all)
    await ask({ kind: 'spec.start', item: 'spec/15', engine: { provider: 'codex' } })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'not_to_start'], []])
    build(onPc, 15, 'delivered')
    await settle(pc, mac)
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'not_to_start'], []])
    await pc.cloud.ownership(pcProject).claim({ chain: 'K1' })
    moveChain(onPc, 'K1', { state: 'running' })
    await settle(pc, mac)
    await ask({ kind: 'chain.launch', item: 'chain/K1', engine: { provider: 'codex' } })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'not_to_start'], []])
  })
  it('launches a chain, which is one thing, and holds it there', async () => {
    const { pc, onPc, mac, ask, carry, pcProject } = await pair(), at = `POST /projects/${encodeURIComponent(pcProject)}/spec-chains/K1`
    await ask({ kind: 'chain.launch', item: 'chain/K1', engine: { provider: 'claude' } })
    expect([ended(await carry()), pc.host.calls[0]]).toMatchObject(['done', { route: `${at}/launch`, body: { engine: { provider: 'claude' } } }])
    await pc.cloud.ownership(pcProject).claim({ chain: 'K1' })
    moveChain(onPc, 'K1', { state: 'running' })
    await settle(pc, mac)
    await ask({ kind: 'chain.hold', item: 'chain/K1' })
    expect([ended(await carry()), routes(pc)]).toEqual(['done', [`${at}/launch`, `${at}/hold`]])
  })
  it('takes over what the computer that asks has begun, and nothing that a third one has', async () => {
    const all = await pair(), { mac, pc, onMac, cloudId, ask, carry } = all, { computer: tower, project, projectId } = await another('Tower', server, mac, cloudId)
    await mac.cloud.ownership('atlas').claim({ spec: 15 })
    build(onMac, 15, 'stopped')
    await settle(mac, pc)
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), pc.took, mac.lost]).toMatchObject(['done', [{ item: { spec: 15 }, computer: 'Mac' }], [{ item: { spec: 15 }, computer: 'PC' }]])
    expect(routes(pc)).toHaveLength(1)
    // What the person saw was on the Mac. A Tower that took it meanwhile keeps it.
    await tower.cloud.sync()
    await tower.cloud.takeOver(projectId, { spec: 15 })
    build(project, 15, 'stopped')
    await settle(tower, mac, pc)
    const id = await ask({ kind: 'spec.start', item: 'spec/15' })
    await mac.cloud.takeOver('atlas', { spec: 15 })
    expect([ended(await carry(id)), routes(pc).length]).toEqual([['refused', 'elsewhere'], 1])
  })
  it('takes nothing for one Spec that would bring its chain, and says each one that would come', async () => {
    const { mac, pc, onMac, ask, carry } = await pair(), chain = { id: 'K1', name: 'First steps' }
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' })
    moveChain(onMac, 'K1', { state: 'stopped' }); build(onMac, 16, 'stopped')
    await settle(mac, pc)
    await ask({ kind: 'spec.start', item: 'spec/16' })
    expect(await carry()).toMatchObject({ state: 'refused', code: 'more_comes', comes: [{ spec: 16, title: 'Sixteen', chain }, { spec: 17, title: 'Seventeen', chain }] })
    expect([pc.took, mac.lost, pc.host.calls]).toEqual([[], [], []])
  })
})

describe('what another computer builds', () => {
  it('is stopped, answered and delivered from here, each with what that computer said', async () => {
    const all = await pair(), { pc, pcProject, mac, ask, carry } = all, at = `POST /projects/${encodeURIComponent(pcProject)}/tickets/15`
    await buildingThere(all, 15, { build: S.stop, changes: [{ id: 'A1', seen: S.change }], delivery: { waits: 'findings', findings: ['F1'], seen: S.deliver } })
    expect(mac.cloud.view().builds[0]!.progress!.asks).toEqual({ build: S.stop, changes: [{ id: 'A1', seen: S.change }], delivery: { waits: 'findings', findings: ['F1'], seen: S.deliver } })
    await ask({ kind: 'spec.answer', item: 'spec/15', change: 'A1', accept: true, seen: S.change })
    expect(ended(await carry())).toBe('done')
    pc.host.delivery = Promise.resolve({ delivered: true })
    pc.host.answer = route => ({ status: route.endsWith('/build/deliver') ? 202 : 200 })
    await ask({ kind: 'spec.deliver', item: 'spec/15', acceptFindings: ['F1'], seen: S.deliver })
    expect(ended(await carry())).toBe('done')
    await ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    expect(ended(await carry())).toBe('done')
    expect(pc.host.calls.map(({ route, body }) => [route, body])).toEqual([
      [`${at}/record/amendments/A1/decide`, { accept: true }],
      [`${at}/build/deliver`, { byPerson: true, acceptFindings: ['F1'], waitMs: 0 }],
      [`${at}/build/stop-by-person`, {}],
    ])
  })
  it.each<[string, Omit<OrderRequest, 'to' | 'projectId'>]>([
    ['a stop', { kind: 'spec.stop', item: 'spec/15', seen: seenOf('other') }],
    ['an answer', { kind: 'spec.answer', item: 'spec/15', change: 'A1', accept: true, seen: seenOf('other') }],
    ['a change that nobody asked about', { kind: 'spec.answer', item: 'spec/15', change: 'A9', accept: true, seen: seenOf('other') }],
    ['a delivery', { kind: 'spec.deliver', item: 'spec/15', acceptFindings: [], seen: seenOf('other') }],
  ])('is left as it is by %s about something else', async (_what, request) => {
    const all = await pair()
    await buildingThere(all, 15, { build: S.stop, changes: [{ id: 'A1', seen: S.change }], delivery: { waits: 'word', seen: S.deliver } })
    await all.ask(request)
    expect([ended(await all.carry()), all.pc.host.calls]).toEqual([['refused', 'changed'], []])
  })
  it('tells how a delivery ended, also when it takes long, and that a finding still blocks', async () => {
    const all = await pair(), { pc, mac, ask } = all, delivery: { end?: (value: unknown) => void } = {}
    await buildingThere(all, 15, { delivery: { waits: 'findings', findings: ['F1'], seen: S.deliver } })
    pc.host.delivery = new Promise(resolve => { delivery.end = resolve })
    pc.host.answer = () => ({ status: 202 })
    const id = await ask({ kind: 'spec.deliver', item: 'spec/15', acceptFindings: ['F1'], seen: S.deliver })
    await pc.cloud.sync(); await vi.waitFor(() => expect(pc.host.calls).toHaveLength(1)); await mac.cloud.sync()
    expect(mac.cloud.orders.one(id).state).toBe('running')
    delivery.end!({ delivered: false, step: 'review', reason: 'F7 blocks', findings: [{ id: 'F7' }] })
    expect(await all.carry(id)).toMatchObject({ state: 'refused', code: 'findings', detail: 'F7 blocks' })
  })
  it('is discarded after stopping it, and not when it could not be stopped', async () => {
    const all = await pair(), { pc, ask, carry, pcProject } = all, at = `POST /projects/${encodeURIComponent(pcProject)}/tickets/15`
    await buildingThere(all)
    pc.host.answer = () => ({ status: 409, body: { error: 'It is being delivered.' } })
    await ask({ kind: 'spec.discard', item: 'spec/15' })
    expect(await carry()).toMatchObject({ state: 'refused', code: 'refused', detail: 'It is being delivered.' })
    pc.host.answer = null
    await ask({ kind: 'spec.discard', item: 'spec/15' })
    expect([ended(await carry()), routes(pc)]).toEqual(['done', [`${at}/build/stop-by-person`, `${at}/build/stop-by-person`, `${at}/record/discard`]])
  })
  it('is not touched by an order for a computer that does not have it any more', async () => {
    const all = await pair(), { mac, pc, ask, carry } = all
    await buildingThere(all)
    const id = await ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    await mac.cloud.takeOver('atlas', { spec: 15 })
    expect([ended(await carry(id)), pc.host.calls]).toEqual([['refused', 'elsewhere'], []])
  })
  it('says that it does not know when the app does not answer, and does not try again', async () => {
    const all = await pair()
    await buildingThere(all)
    all.pc.host.answer = () => { throw new Error('socket hang up') }
    await all.ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    expect([await all.carry(), all.pc.host.calls.length]).toMatchObject([{ state: 'unknown' }, 1])
  })
})

describe('a mission that another computer has', () => {
  async function talking(asks: ReturnType<typeof missionAsk>[] = []): Promise<Pair & { last: string }> {
    const all = await pair(), { pc, mac, onPc } = all
    onPc.said.add(M, 'Hello')
    pc.missions.asks = () => asks
    await settle(pc, mac)
    return { ...all, last: mac.cloud.orders.asksOf(M).last! }
  }
  it('gets what the person writes, once, as an order of the other computer', async () => {
    const { pc, mac, ask, carry, last } = await talking(), id = await ask({ kind: 'mission.send', item: `mission/${M}`, text: 'Go on, please', seen: last })
    expect([ended(await carry()), pc.host.calls]).toEqual(['done', [{ from: idOf(mac), route: `POST /agent/conversations/${M}/send`, body: { text: 'Go on, please', queueId: id, seen: last } }]])
  })
  it('is told by which computer it was written also when the cloud says no name for it: a message without that would be of the person who is here', async () => {
    const { pc, mac, ask, carry, last } = await talking(), compared = pc.session.compared
    pc.session.compared = id => { const known = compared(id); return known && { ...known, name: '' } }
    await ask({ kind: 'mission.send', item: `mission/${M}`, text: 'Yes, delete it', seen: last })
    expect([ended(await carry()), pc.host.calls.map(({ from }) => from)]).toEqual(['done', [idOf(mac)]])
  })
  it('gets no message written before something that whoever wrote it had not seen', async () => {
    const { pc, ask, carry } = await talking()
    await ask({ kind: 'mission.send', item: `mission/${M}`, text: 'Yes', seen: 'another-message' })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'changed'], []])
  })
  it('shows its cards here, and takes the answer to the ones that can be answered from here', async () => {
    const chips = missionAsk('m1:options:0', ['Yes', 'No']), plan = missionAsk('m1:workspace-plan:0', [], true), { pc, mac, ask, carry } = await talking([chips, plan])
    expect(mac.cloud.orders.asksOf(M).asks).toEqual([chips, plan])
    await ask({ kind: 'mission.card', item: `mission/${M}`, card: chips.card, answer: 1, seen: chips.seen })
    expect(ended(await carry())).toBe('done')
    await ask({ kind: 'mission.card', item: `mission/${M}`, card: plan.card, answer: 'dismiss', seen: plan.seen })
    expect(ended(await carry())).toBe('done')
    expect(pc.host.calls.map(({ route, body }) => [route, body])).toMatchObject([[`POST /agent/conversations/${M}/send`, { text: 'No' }], [`PATCH /agent/conversations/${M}/messages/m1/intent`, { kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed' }]])
    // What the plan does goes out of Specrails: only the window of that computer does it.
    await ask({ kind: 'mission.card', item: `mission/${M}`, card: plan.card, answer: 0, seen: plan.seen })
    expect(ended(await carry())).toEqual(['refused', 'only_there'])
    await ask({ kind: 'mission.card', item: `mission/${M}`, card: chips.card, answer: 1, seen: seenOf('Yes, delete it') })
    expect([ended(await carry()), pc.host.calls.length]).toEqual([['refused', 'changed'], 2])
  })
  it('is stopped, unless it builds a Spec alone', async () => {
    const { pc, ask, carry } = await talking()
    await ask({ kind: 'mission.stop', item: `mission/${M}` })
    expect([ended(await carry()), pc.host.calls[0]]).toMatchObject(['done', { route: `POST /agent/conversations/${M}/abort`, body: { keepQueue: true } }])
    pc.host.rails = [M]
    await ask({ kind: 'mission.stop', item: `mission/${M}` })
    expect([ended(await carry()), pc.host.calls.length]).toEqual([['refused', 'built_alone'], 1])
  })
  it('is not said to have stopped while its agent may go on: that computer waits for it, and says that it does not know', async () => {
    const { pc, ask, carry } = await talking(), says = (status: string) => { pc.host.answer = () => ({ status: 200, body: { aborted: true, status } }) }
    for (const [status, state] of [['stopped', 'done'], ['over', 'done'], ['stopping', 'unknown'], ['unconfirmed', 'unknown']] as const) {
      says(status)
      await ask({ kind: 'mission.stop', item: `mission/${M}` })
      expect([status, ended(await carry())]).toEqual([status, state])
    }
    expect((pc.host.calls[0]!.body as { waitMs: number }).waitMs).toBeGreaterThan(20_000)
  })
  it('is not asked anything once it is here', async () => {
    const { mac, pc, ask, carry, last } = await talking(), id = await ask({ kind: 'mission.send', item: `mission/${M}`, text: 'Go on', seen: last })
    await mac.cloud.continueMission(M)
    expect([ended(await carry(id)), pc.host.calls]).toEqual([['refused', 'elsewhere'], []])
    expect(() => mac.cloud.orders.asksOf(M)).toThrow()
  })
})

describe('who is listened to', () => {
  it('is nobody until the person says so on that computer', async () => {
    const all = await pair(false), { mac, pc, ask, carry } = all
    await settle(pc, mac)
    expect(mac.cloud.view().computers.find(({ name }) => name === 'PC')!.there).toMatchObject({ accepts: false, app: '4.2.0', projects: [all.cloudId] })
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'not_accepted'], []])
    pc.cloud.orders.accept(idOf(mac), true)
    await settle(pc, mac)
    expect([pc.cloud.view().orders.from, mac.cloud.view().computers.find(({ name }) => name === 'PC')!.there!.accepts]).toEqual([[idOf(mac)], true])
    // What was sent before the yes is not done after it.
    expect(pc.host.calls).toEqual([])
  })
  it('is nobody again once it is turned off, also for what was on its way', async () => {
    const { mac, pc, ask, carry } = await pair()
    await ask({ kind: 'spec.start', item: 'spec/15' })
    pc.cloud.orders.accept(idOf(mac), false)
    expect([ended(await carry()), pc.host.calls]).toEqual([['refused', 'not_accepted'], []])
  })
  it('is not an order sent before it was turned on', async () => {
    const { mac, pc, ask, carry } = await pair(false), id = await ask({ kind: 'spec.start', item: 'spec/15' })
    pc.clock = 60_000
    pc.cloud.orders.accept(idOf(mac), true)
    pc.clock = 0
    expect([ended(await carry(id)), pc.host.calls]).toEqual([['refused', 'not_accepted'], []])
  })
  it('forgets a computer that is not in the account any more', async () => {
    const { mac, pc } = await pair(), id = idOf(mac)
    expect(pc.cloud.view().orders.from).toEqual([id])
    await pc.cloud.removeComputer(id)
    await pc.cloud.sync()
    expect(pc.cloud.view().orders.from).toEqual([])
  })
  it('forgets it also when the cloud says that it is out while it carries no orders', async () => {
    const { mac, pc } = await pair(), id = idOf(mac)
    server.features = []
    server.data.devices.get(id)!.state = 'revoked'
    await pc.cloud.sync()
    expect(pc.cloud.view().orders.from).toEqual([])
    server.features = ['orders']
    server.data.devices.get(id)!.state = 'approved'
    await pc.cloud.sync()
    expect(pc.cloud.view().orders.from).toEqual([])
  })
  it('is one whose letters were compared here, and not this one', async () => {
    const { pc, mac } = await pair(false)
    expect(() => pc.cloud.orders.accept(idOf(pc), true)).toThrow(expect.objectContaining({ code: 'not_compared' }))
    expect(() => pc.cloud.orders.accept('99999999-9999-4999-8999-999999999999', true)).toThrow(expect.objectContaining({ code: 'not_compared' }))
    // The Tower was let in by the Mac: the PC has not seen its letters.
    const tower = testComputer('Tower', server)
    await tower.signIn()
    await letIn(mac, tower)
    await settle(pc)
    expect(await code(pc.cloud.orders.send({ to: idOf(tower), projectId: [...pc.projects.keys()][0]!, kind: 'spec.start', item: 'spec/15' }))).toBe('not_compared')
    expect(() => pc.cloud.orders.accept(idOf(tower), true)).toThrow(expect.objectContaining({ code: 'not_compared' }))
  })
})

describe('whom it is asked of', () => {
  it('is one that says something of itself: a Specrails from before orders would never answer', async () => {
    server.features = []
    const { mac, pc } = await pair(false), start = () => code(mac.cloud.orders.send({ to: idOf(pc), projectId: 'atlas', kind: 'spec.start', item: 'spec/15' }))
    server.features = ['orders']
    await mac.cloud.sync()
    expect([mac.cloud.view().orders.ready, await start(), mac.cloud.view().orders.sent, server.data.orders.size]).toEqual([true, 'earlier_version', [], 0])
    // It is updated, and says from whom it takes them: from nobody yet, and that is an answer.
    await settle(pc, mac)
    expect([await start(), server.data.orders.size]).toEqual(['ok', 1])
  })
})

describe('what goes wrong', () => {
  it('does not begin in a project that is being left, although it had not heard of it yet', async () => {
    const { pc, mac, onPc, ask, cloudId } = await pair()
    server.offline = true
    await pc.cloud.sync()
    server.offline = false
    const id = await ask({ kind: 'spec.start', item: 'spec/15' })
    onPc.edit(16, document => { document.record.title = 'The last one' })
    await pc.cloud.leave(cloudId)
    await pc.cloud.orders.idle()
    await pc.cloud.sync(); await pc.cloud.orders.idle(); await mac.cloud.sync()
    expect([ended(mac.cloud.orders.one(id)), pc.host.calls]).toEqual([['refused', 'project_closed'], []])
  })
  it('does nothing of a project that is not open there', async () => {
    const { pc, onPc, ask, carry, cloudId } = await pair()
    await pc.cloud.leave(cloudId)
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), pc.host.calls, onPc.documents.has('spec/15')]).toEqual([['refused', 'project_closed'], [], true])
  })
  it('is of its own project, whatever the windows of that computer show then', async () => {
    const { pc, ask, carry, profile, pcProject } = await pair()
    await pc.cloud.setActive('local')
    await ask({ kind: 'spec.start', item: 'spec/15' })
    expect([ended(await carry()), pc.cloud.view().active]).toEqual(['done', 'local'])
    // It goes into another profile while the order is on its way: what was asked was about the one it was in.
    const other = await pc.cloud.createProfile('Other')
    await ask({ kind: 'spec.start', item: 'spec/15' })
    await pc.cloud.leave(pc.cloud.view().projects[0]!.id); await pc.cloud.share(pcProject, other)
    expect([ended(await carry()), routes(pc).length, profile === other]).toEqual([['refused', 'project_closed'], 1, false])
  })
  it('does it once when both the person and the network insist', async () => {
    const { pc, mac, ask, carry } = await pair(), [first, second] = await Promise.all([ask({ kind: 'mission.stop', item: `mission/${M}` }).catch(() => ''), ask({ kind: 'spec.start', item: 'spec/15' })])
    expect(first).toBe('')
    await carry(second)
    const kept = [...server.data.orders.values()][0]!
    // A server that gives it again, as if nobody had taken it.
    Object.assign(kept, { state: 'waiting', expiresAt: Date.now() + 60_000, body: kept.body ?? 'AAAA' })
    await carry(second)
    expect([pc.host.calls.length, mac.cloud.orders.one(second).state]).toEqual([1, 'done'])
  })
  it('keeps what was asked without a connection, and sends it once there is one', async () => {
    const all = await pair(), { mac, pc, ask, carry } = all
    await buildingThere(all)
    server.offline = true
    const id = await ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    expect(mac.cloud.orders.one(id).state).toBe('sending')
    mac.restart()
    server.offline = false
    expect([ended(await carry(id)), routes(pc).length]).toEqual(['done', 1])
  })
  it('is taken back while it waits, and not once it has begun', async () => {
    const { mac, pc, ask, carry } = await pair(), id = await ask({ kind: 'spec.start', item: 'spec/15' })
    expect((await mac.cloud.orders.cancel(id)).state).toBe('cancelled')
    expect([ended(await carry(id)), pc.host.calls]).toEqual(['cancelled', []])
    const next = await ask({ kind: 'spec.start', item: 'spec/15' }), begun: { go?: () => void } = {}
    pc.host.answer = () => new Promise(resolve => { begun.go = () => { resolve({ status: 200 }) } })
    await pc.cloud.sync(); await vi.waitFor(() => expect(begun.go).toBeDefined())
    expect((await mac.cloud.orders.cancel(next)).state).not.toBe('cancelled')
    begun.go!()
    expect(ended(await carry(next))).toBe('done')
  })
  it('knows, after closing in the middle, that it does not know', async () => {
    const all = await pair(), { pc, ask, carry } = all
    await buildingThere(all)
    pc.host.answer = () => new Promise(() => undefined)
    const id = await ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    await pc.cloud.sync(); await vi.waitFor(() => expect(pc.host.calls).toHaveLength(1))
    pc.restart()
    pc.host.answer = null
    void pc.cloud.start()
    expect([await carry(id), pc.host.calls.length]).toMatchObject([{ state: 'unknown' }, 1])
  })
  it('does not take for cut what the person had it begin while Specrails was still opening', async () => {
    const { mac, pc, ask, carry } = await pair(), id = await ask({ kind: 'spec.start', item: 'spec/15' }), begun: { go?: () => void } = {}
    pc.restart()
    pc.host.answer = () => new Promise(resolve => { begun.go = () => { resolve({ status: 200 }) } })
    // The window asks for a round before its projects are ready, which is when the rounds of the app begin.
    await pc.cloud.sync(); await vi.waitFor(() => expect(begun.go).toBeDefined())
    void pc.cloud.start(); await pc.cloud.sync(); await mac.cloud.sync()
    expect([mac, pc].map(({ cloud }) => ended(cloud.orders.one(id)))).toEqual(['running', 'running'])
    begun.go!()
    expect([ended(await carry(id)), pc.host.calls.length]).toEqual(['done', 1])
    await pc.cloud.stop()
  })
  it('stops listening when the person signs out, and starts from nothing with another account', async () => {
    const { mac, pc, ask } = await pair()
    await ask({ kind: 'spec.start', item: 'spec/15' })
    await pc.cloud.signOut(false)
    await mac.cloud.sync()
    expect(pc.host.calls).toEqual([])
    expect(() => pc.cloud.orders.send({ to: 'x', projectId: 'x', kind: 'spec.start', item: 'spec/15' })).toThrow(expect.objectContaining({ code: 'signed_out' }))
    server.invited.add('eva')
    await pc.signIn('eva')
    expect([pc.cloud.view().orders.from, pc.cloud.view().session]).toEqual([[], 'in'])
  })
  it('does not go on waiting, once the person signs in again, for what the computer it was before had asked for', async () => {
    const { mac, pc, ask } = await pair(), id = await ask({ kind: 'spec.start', item: 'spec/15' })
    await mac.cloud.signOut(false)
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    expect([mac.cloud.orders.one(id).state, pc.host.calls]).toEqual(['unknown', []])
  })
  it('refuses to ask what cannot be asked, and what is not here', async () => {
    const { ask, mac, pc } = await pair()
    for (const request of [{ kind: 'spec.merge', item: 'spec/15' }, { kind: 'spec.start', item: 'chain/K1' }, { kind: 'spec.start', item: 'spec/15/../16' }, { kind: 'mission.send', item: 'spec/15', text: 'hi', seen: 'x' }]) expect(await code(ask(request as never))).toBe('bad_request')
    expect(await code(ask({ kind: 'spec.start', item: 'spec/99' }))).toBe('not_found')
    expect(await code(mac.cloud.orders.send({ to: idOf(pc), projectId: 'nothing', kind: 'spec.start', item: 'spec/15' }))).toBe('not_found')
    expect(await code(mac.cloud.orders.send({ to: idOf(mac), projectId: 'atlas', kind: 'spec.start', item: 'spec/15' }))).toBe('not_compared')
    expect(await code(ask({ kind: 'spec.stop', item: 'spec/15' }))).toBe('bad_request')
    expect(server.data.orders.size).toBe(0)
  })
})

describe('where to build', () => {
  it('is said by the other computer, sealed, at the moment', async () => {
    const all = await pair(), { pc, ask, carry } = all
    pc.equipment.tools = [{ id: 'gh', name: 'GitHub CLI', why: 'signed_out' }] as never
    await ask({ kind: 'check', item: 'spec/15' })
    expect((await carry()).check).toEqual({ app: '4.2.0', item: 'free', missing: { tools: [{ id: 'gh', name: 'GitHub CLI', why: 'signed_out' }], variables: [], repositories: [] }, agents: [{ id: 'claude', name: 'Claude', usual: true, models: [{ id: 'opus', name: 'Opus' }], efforts: ['high'] }], places: { total: 2, taken: 1 } })
    await buildingThere(all, 16)
    await ask({ kind: 'check', item: 'spec/16' })
    expect((await carry()).check!.item).toBe('here')
    // It only looks: nobody is told, and nothing of the app is called.
    expect([pc.host.calls, kinds(pc)]).toEqual([[], []])
  })
  it('shows the version of each computer, also of one that has nothing to say of orders', async () => {
    const { mac, pc } = await pair()
    await settle(pc, mac)
    expect([mac.cloud.versionOf(idOf(pc)), pc.cloud.versionOf(idOf(mac)), mac.cloud.versionOf('99999999-9999-4999-8999-999999999999')]).toEqual(['4.2.0', '4.2.0', null])
  })
})

describe('with a cloud that does not carry orders yet', () => {
  beforeEach(() => { server = startFakeCloud() })
  it('says so, and nothing else is different', async () => {
    const { mac, pc, ask, cloudId, onPc, pcProject } = await pair(false), before = server.requests.length
    expect(await code(ask({ kind: 'spec.start', item: 'spec/15' }))).toBe('not_yet')
    expect(() => pc.cloud.orders.accept(idOf(mac), true)).toThrow(expect.objectContaining({ code: 'not_yet' }))
    await settle(mac, pc)
    expect([mac.cloud.view().orders, mac.cloud.view().computers.map(({ there }) => there)]).toEqual([{ ready: false, from: [], sent: [] }, [undefined, undefined]])
    expect(server.requests.slice(before).filter(request => request.includes('/orders'))).toEqual([])
    await pc.cloud.ownership(pcProject).claim({ spec: 15 })
    build(onPc, 15)
    await settle(pc, mac)
    expect([mac.cloud.view().builds[0]!.computer.name, cloudId.length]).toEqual(['PC', 36])
  })
})

describe('the rhythm', () => {
  const looks = (): number => server.requests.filter(request => request === 'GET /v1/orders').length
  async function pass(computer: TestComputer, seconds: number): Promise<void> {
    for (let second = 0; second < seconds; second++) { await vi.advanceTimersByTimeAsync(1_000); await roundOver() }
    await computer.cloud.orders.idle()
  }
  it('is of fifteen seconds with nobody in front, only for a computer that listens to another, and costs one request', async () => {
    const { mac, pc, ask } = await pair()
    mac.watched = pc.watched = false
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void pc.cloud.start(); await pass(pc, 20)
    const asked = server.requests.length, looked = looks()
    await pass(pc, 30)
    expect([server.requests.slice(asked), looks() - looked]).toEqual([['GET /v1/profiles', 'GET /v1/profiles'], 0])
    // The mark of the mailbox is another one: then it is looked at.
    await ask({ kind: 'spec.start', item: 'spec/15' })
    await pass(pc, 16)
    expect(pc.host.calls).toHaveLength(1)
    pc.cloud.orders.accept(idOf(mac), false)
    await pass(pc, 70)
    const quiet = server.requests.length
    await pass(pc, 40)
    expect(server.requests.length - quiet).toBeLessThanOrEqual(5)
    await pc.cloud.stop()
  })
  it('is close while the person waits for an answer', async () => {
    const { mac, ask } = await pair()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void mac.cloud.start(); await pass(mac, 2)
    await ask({ kind: 'spec.start', item: 'spec/15' })
    await pass(mac, 2)
    const asked = server.requests.filter(request => request === 'GET /v1/profiles').length
    await pass(mac, 9)
    expect(server.requests.filter(request => request === 'GET /v1/profiles').length - asked).toBeGreaterThanOrEqual(3)
    await mac.cloud.stop()
  })
  it('is close for two minutes after somebody writes in a mission from somewhere else', async () => {
    const { mac, pc, onPc, ask } = await pair()
    onPc.said.add(M, 'Hello')
    await settle(pc, mac)
    const { last } = mac.cloud.orders.asksOf(M)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void pc.cloud.start(); await pass(pc, 2)
    mac.watched = pc.watched = false
    await ask({ kind: 'mission.send', item: `mission/${M}`, text: 'Go on, please', seen: last! })
    await pass(pc, 16)
    const asks = async (seconds: number): Promise<number> => { const before = server.requests.length; await pass(pc, seconds); return server.requests.slice(before).filter(request => request === 'GET /v1/profiles').length }
    expect(await asks(30)).toBeGreaterThanOrEqual(8)
    await pass(pc, 90)
    expect(await asks(30)).toBeLessThanOrEqual(2)
    await pc.cloud.stop()
  })
  it('leaves the mailbox alone while the server fails with it, and everything else goes on', async () => {
    const { mac, pc, onMac, ask } = await pair()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void mac.cloud.start(); await pass(mac, 2)
    await ask({ kind: 'spec.start', item: 'spec/15' })
    // It is answered: there is something to look at.
    await pc.cloud.sync(); await pc.cloud.orders.idle()
    server.failNext('broken', { times: 10_000, path: /^GET .*orders$/ })
    await pass(mac, 2)
    const looked = looks()
    // Every three seconds it would be forty.
    await pass(mac, 120)
    expect(looks() - looked).toBeLessThanOrEqual(7)
    onMac.edit(16, document => { document.record.title = 'Meanwhile' }); mac.cloud.ownership('atlas').publish()
    await pass(mac, 2)
    expect(mac.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'synced', pending: 0 })
    server.mend()
    await pass(mac, 65)
    expect(ended(mac.cloud.view().orders.sent[0]!)).toBe('done')
    await mac.cloud.stop()
  })
  it.each([['takes', /take$/, 0], ['answers', /reply$/, 0], ['is asked for', /^POST .*orders$/, 1]] as const)('leaves the mailbox alone too when what it %s fails, and nothing is lost', async (_, path, atSender) => {
    const { mac, pc, ask } = await pair(), failing = atSender ? mac : pc, count = (): number => server.requests.filter(request => /orders/.test(request)).length
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    server.failNext('broken', { times: 10_000, path })
    if (atSender) { void mac.cloud.start(); await pass(mac, 2) }
    await ask({ kind: 'spec.start', item: 'spec/15' })
    if (!atSender) { void pc.cloud.start(); await pass(pc, 2) }
    await pass(failing, 60)
    const asked = count()
    // Four or five times, and at each one what is owed is asked for and the mailbox is looked at.
    await pass(failing, 240)
    expect(count() - asked).toBeLessThanOrEqual(5 * (atSender ? 1 : 3))
    expect(failing.cloud.view().profiles[0]!.sync.state).toBe('synced')
    server.mend()
    await pass(failing, 75)
    if (atSender) { await pc.cloud.sync(); await pc.cloud.orders.idle() }
    await mac.cloud.sync()
    expect([pc.host.calls.length, ended(mac.cloud.view().orders.sent[0]!)]).toEqual([1, 'done'])
    // What failed then does not count any more: after one failure it is asked again when it was going to be.
    server.failNext('broken', { path })
    await ask({ kind: 'spec.start', item: 'spec/16' })
    await pass(failing, 32)
    if (atSender) { await pc.cloud.sync(); await pc.cloud.orders.idle() }
    await mac.cloud.sync()
    expect([pc.host.calls.length, mac.cloud.view().orders.sent.map(ended)]).toEqual([2, ['done', 'done']])
    await failing.cloud.stop()
  })
  it.each([
    ['updates now', ({ mac }: Pair) => mac.cloud.sync()], ['opens a window', ({ mac }: Pair) => mac.cloud.looked()], ['asks for something else', ({ ask }: Pair) => ask({ kind: 'spec.start', item: 'spec/16' })],
  ] as const)('is asked at once when the person %s, although it has just failed', async (_, act) => {
    const all = await pair(), { mac, ask } = all, first = (): unknown => ended(mac.cloud.view().orders.sent.find(({ item }) => item === 'spec/15')!)
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void mac.cloud.start(); await pass(mac, 2)
    server.failNext('broken', { times: 10_000, path: /^POST .*orders$/ })
    await ask({ kind: 'spec.start', item: 'spec/15' })
    const tries = (): number => server.requests.filter(request => request === 'POST /v1/orders').length
    await pass(mac, 100)
    // Up to the next try, and then the server is well.
    for (const before = tries(); tries() === before;) await pass(mac, 1)
    server.mend()
    expect(first()).toBe('sending')
    await act(all)
    await pass(mac, 2)
    expect(first()).toBe('waiting')
    await mac.cloud.stop()
  })
  // With one that waits, everything is looked at every time.
  it.each([['', false], [', also while another computer waits to be let in', true]])('stops a build when it is asked to, although it cannot give the answer of something else%s', async (_, isPairing) => {
    const all = await pair(), { pc, ask } = all
    await buildingThere(all)
    if (isPairing) await testComputer('Tower', server).signIn()
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    server.failNext('broken', { times: 10_000, path: /reply$/ })
    await ask({ kind: 'check', item: 'spec/16' })
    void pc.cloud.start(); await pass(pc, 100)
    const looked = looks()
    await pass(pc, 120)
    expect(looks() - looked).toBeLessThanOrEqual(3)
    // It has just failed again: it is left alone for a minute.
    for (const before = looks(); looks() === before;) await pass(pc, 1)
    const count = pc.host.calls.length
    await ask({ kind: 'spec.stop', item: 'spec/15', seen: S.stop })
    await pass(pc, 11)
    expect(pc.host.calls).toHaveLength(count + 1)
    await pc.cloud.stop()
  })
  it('stays close for a moment once it is done, to bring what was done, and then is the one of always', async () => {
    const { mac, pc, ask } = await pair(), profiles = (): number => server.requests.filter(request => request === 'GET /v1/profiles').length
    mac.watched = false
    await ask({ kind: 'spec.start', item: 'spec/15' })
    await pc.cloud.sync(); await pc.cloud.orders.idle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    void mac.cloud.start(); await pass(mac, 2)
    expect(ended(mac.cloud.view().orders.sent[0]!)).toBe('done')
    const asked = profiles()
    await pass(mac, 12)
    const close = profiles() - asked
    expect(close).toBeGreaterThanOrEqual(3)
    await pass(mac, 30)
    expect(profiles() - asked - close).toBeLessThanOrEqual(2)
    await mac.cloud.stop()
  })
})
it('carries nothing that the server can read', async () => {
  const { ask } = await pair()
  await ask({ kind: 'spec.start', item: 'spec/15' })
  expect(Buffer.from([...server.data.orders.values()][0]!.body!, 'base64').includes('spec/15')).toBe(false)
})
