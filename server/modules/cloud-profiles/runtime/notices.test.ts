/** What two computers tell the phone of the person while its app is closed, against the cloud in memory and a company that delivers what it is given. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordAgentInvocation, type AgentInvocationStatus } from '../../../desktop-db'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { AUTOMATIC_TURN_REF_KIND, LIMIT_CONTINUE_PROMPT } from '../../missions/runtime/person-messages'
import type { Json, JsonObject, MissionAsk, PhoneNotices } from '../domain/contract'
import { another, build, code, finish, moveChain, roundOver, settle, spec, twoComputers, type Atlas } from '../__fixtures__/atlas'
import type { MemoryProject, TestComputer, TestLine } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { idOf as missionId } from '../__fixtures__/missions'
import { phone, type TestPhone } from '../__fixtures__/phones'
import { createNoticeLedger } from './notice-ledger'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer, onMac: MemoryProject, onPc: MemoryProject, mobile: TestPhone, logged: string[]
/** The Mac and the PC have Atlas, and both have compared the letters of the phone. It has left nothing for them yet. */
beforeEach(async () => {
  logged = []
  for (const how of ['warn', 'error', 'log', 'info'] as const) vi.spyOn(console, how).mockImplementation((...said: unknown[]) => { logged.push(said.map(String).join(' ')) })
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); ({ mac, pc, onMac, onPc } = atlas)
  mobile = await letPhoneIn(mac)
  await compare(pc, mobile)
  await settle(mac, pc)
})
afterEach(async () => { for (const { cloud } of [mac, pc]) await cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

const idOf = ({ identity }: TestComputer): string => identity.read()!.device.id
async function letPhoneIn(by: TestComputer, name?: string): Promise<TestPhone> {
  const one = await phone(server, name)
  // The person looks at it first: it shows letters for every computer that is in.
  await one.letters(idOf(by)); await by.cloud.sync()
  await by.cloud.approve(one.id, by.cloud.view().computers.find(({ id }) => id === one.id)!.letters!)
  return one
}
async function compare(on: TestComputer, one: TestPhone): Promise<void> { await soon(on); await on.cloud.compare(one.id, on.cloud.view().computers.find(({ id }) => id === one.id)!.compare!) }
/** Time goes by for everybody. */
function later(ms: number): void { server.pass(ms); mac.clock += ms; pc.clock += ms }
/** Rounds with who is in the account, which is asked once a minute, and everything that leaves in them. */
async function soon(...computers: TestComputer[]): Promise<void> { later(61_000); await now(...computers) }
async function now(...computers: TestComputer[]): Promise<void> { await settle(...(computers.length ? computers : [mac, pc])); await idle() }
const idle = async (): Promise<void> => { for (let time = 0; time < 20; time++) await new Promise(resolve => setImmediate(resolve)) }
interface Told { title: string; body: string; open: string; lang: string; tag: string }
/** What a computer has sent, as the phone reads it. */
const told = ({ pushed }: TestComputer): Told[] => pushed.map(({ text }) => { const { web_push, notification: { navigate, ...rest } } = JSON.parse(text) as { web_push: number; notification: Omit<Told, 'open'> & { navigate: string } }; expect(web_push).toBe(8030); return { ...rest, open: navigate.split('#open=')[1]! } })
const said = (computer: TestComputer): string[] => told(computer).map(({ title, body }) => `${title} | ${body}`)
/** The person puts the phone away, and it is a while since anybody saw it. */
const putAway = (): void => later(MINUTE)
/** Both computers can tell the phone things, and nobody has the app in front. */
const turnOn = async (...change: Parameters<TestPhone['leave']>[1][]): Promise<void> => { await mobile.leave([idOf(mac), idOf(pc)], change[0]); putAway(); await soon() }
const at = (computer: TestComputer): string => new Date(Date.now() + computer.clock).toISOString()
const stop = (computer: TestComputer, project: MemoryProject, number: number, rule = 'machine', when = at(computer)): void => project.edit(number, ({ record }) => { record.state = 'stopped'; record.stop = { rule, reason: 'x', at: when } })
const view = (computer: TestComputer, one = mobile) => computer.cloud.view().computers.find(({ id }) => id === one.id)?.notices
const answer = (status: number, retryAfter: string | null = null) => async () => ({ status, retryAfter })
const waits = (computer: TestComputer, one = mobile): number => createNoticeLedger(computer.db).waiting(one.id).length
const card = (name: string, seen = 's1'): MissionAsk => ({ card: name, seen, kind: 'choice', title: 'Which?', options: [] }) as unknown as MissionAsk
/** As the app writes when a mission began. */
const second = (computer: TestComputer): string => at(computer).slice(0, 19).replace('T', ' ')
/** A Spec that begins now, and has already stopped. */
function begins(computer: TestComputer, project: MemoryProject, number: number, name: string): void { project.set(`spec/${number}`, spec(number, name)); project.edit(number, ({ record }) => { record.createdAt = at(computer) }); stop(computer, project, number) }
const M = missionId('m')
/** A mission of the Mac, already known. */
async function openMission(): Promise<void> { mac.missions.open(M, 'atlas'); mac.missions.say(M, 'hello', 'Hello'); await now() }
/** What it asks now, once somebody has written something there: a card is a message, and its answer too. */
let words = 0
function asks(computer: TestComputer, ...cards: MissionAsk[]): void { computer.missions.asks = () => cards; computer.missions.say(M, `word-${++words}`, 'Something', cards.length ? { role: 'assistant' } : {}) }
/** One turn of its agent, seen by a round, that ends asking that. */
async function turn(...asks: MissionAsk[]): Promise<void> {
  mac.missions.working.set(M, at(mac)); mac.missions.asks = () => []; await now()
  mac.missions.working.delete(M); mac.missions.asks = () => asks; await now()
}
const rail = (...log: Array<[code: string, at: string, checks?: string]>): JsonObject => ({ started: true, finished: true, told: {}, harnessFailures: 0, log: log.map(([word, when, checks]) => ({ code: word, at: when, ...(checks && { checks }) })) }) as unknown as JsonObject
/** A Spec that is built alone: its rail ends like this. `checks`: what the ones of its pull request said then. */
async function ends(computer: TestComputer, project: MemoryProject, number: number, word: string, started: string, checks?: string): Promise<void> {
  project.edit(number, document => { Object.assign(document.record, { state: 'delivered', mode: 'alone' }); document.rail = rail(['started', started], [word, at(computer), checks]) })
  await now()
}
async function starts(computer: TestComputer, project: MemoryProject, projectId: string, number: number): Promise<string> {
  await computer.cloud.ownership(projectId).claim({ spec: number }); build(project, number); await now(computer)
  return at(computer)
}

describe('what a phone leaves', () => {
  it('is used by the computers that compared it, and what they tell opens where it happened', async () => {
    await turnOn()
    expect([view(mac), view(pc), said(mac)]).toEqual([{ on: true, sends: true }, { on: true, sends: true }, []])
    stop(mac, onMac, 15); await now()
    expect(told(mac)).toEqual([{ title: 'A Spec has stopped', body: 'atlas · Fifteen', open: `spec/${atlas.cloudId}/15`, lang: 'en', tag: expect.stringMatching(/^[\w-]{32}$/) }])
    expect([told(pc), view(mac)?.last]).toEqual([[], { at: expect.any(String), how: 'taken', test: false }])
  })
  it('says nothing by name, nor which question it is, when the phone wants no names, and speaks its language', async () => {
    await turnOn({ box: { names: false, lang: 'es' } }); await openMission()
    stop(mac, onMac, 15); await turn(card('c1')); later(61_000); await now()
    expect(told(mac).map(({ title, body, lang }) => [title, body, lang])).toEqual([['Una Spec se ha parado', 'Abre Companion para ver por qué.', 'es'], ['Un agente te espera', 'Abre Companion para ver qué necesita.', 'es']])
    expect(JSON.stringify(mac.pushed)).not.toMatch(/atlas|Fifteen|Checkout/)
  })
  it('goes again to the same place with the same tag, and other things with another', async () => {
    await turnOn(); stop(mac, onMac, 15); await now(); later(MINUTE); stop(mac, onMac, 15); stop(mac, onMac, 16); await now()
    const [first, again, other] = told(mac)
    expect([first!.tag === again!.tag, first!.tag === other!.tag, mac.pushed.every(({ topic }, index) => topic === told(mac)[index]!.tag)]).toEqual([true, false, true])
  })
  it('turned off, or gone, nothing more leaves for it and what waited is forgotten', async () => {
    await turnOn(); mac.delivers = answer(500); stop(mac, onMac, 15); await now()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 1])
    await mobile.leaveNothing(); await soon()
    expect([waits(mac), view(mac)]).toMatchObject([0, { on: false, sends: true }])
    later(HOUR); stop(mac, onMac, 16); await now()
    expect(mac.pushed.length).toBe(1)
  })
  it('stays as it was while the server says nothing of notices, or says something that is nothing', async () => {
    await turnOn()
    server.features = ALL_FEATURES.filter(feature => feature !== 'notices'); await soon()
    stop(mac, onMac, 15); await now()
    expect([said(mac).length, view(mac)?.on]).toEqual([1, true])
    server.features = [...ALL_FEATURES]
    const { fetch } = server
    server.fetch = (async (input: string, init?: RequestInit) => {
      const answered = await fetch(input, init)
      if (!input.endsWith('/v1/devices')) return answered
      const { devices } = await answered.json() as { devices: Array<{ notices?: unknown }> }
      return Response.json({ devices: devices.map(({ notices, ...device }) => ({ ...device, ...(notices !== undefined && { notices: { body: 7 } }) })) })
    }) as typeof fetch
    await soon(); stop(mac, onMac, 16); await now()
    expect([said(mac).length, view(mac)?.on, mac.cloud.view().computers.length]).toEqual([2, true, 3])
  })
  it('is of its last time: a box with a pass of another one waits for the next list', async () => {
    await turnOn(); await mobile.leave([idOf(mac)])
    const left = server.data.notices.get(mobile.id)!, passes = left.passes
    await mobile.leave([idOf(mac)], { box: { passKey: Buffer.alloc(32, 7).toString('base64url') } })
    const good = server.data.notices.get(mobile.id)!.passes
    server.data.notices.get(mobile.id)!.passes = passes; putAway(); await soon()
    stop(mac, onMac, 15); await now()
    expect([mac.pushed.length, waits(mac), view(mac)?.last?.how]).toEqual([0, 1, 'no_pass'])
    server.data.notices.get(mobile.id)!.passes = good; await soon()
    expect([mac.pushed.length, waits(mac), view(mac)?.last?.how]).toEqual([1, 0, 'taken'])
  })
})

describe('nothing leaves', () => {
  /** Something to tell, and time for it. */
  async function happens(computer = mac, project = onMac): Promise<number> { const before = computer.pushed.length; stop(computer, project, 15); await now(); await soon(); return computer.pushed.length - before }
  it('with a box that the server makes up, with the key that it lists', async () => {
    const forged = await phone(server), real = server.data.devices.get(mobile.id)!
    await forged.letters(idOf(mac)); server.data.devices.get(forged.id)!.state = 'approved'; await forged.leave([idOf(mac)])
    // Its box as if it were of the phone, and the key it was sealed with in the list too.
    server.data.notices.set(mobile.id, server.data.notices.get(forged.id)!); real.publicKey = server.data.devices.get(forged.id)!.publicKey; server.data.devices.delete(forged.id); server.data.notices.delete(forged.id)
    await soon()
    expect([await happens(), view(mac)?.on]).toEqual([0, false])
    // It was told once, and not what there was in it.
    expect(logged.filter(line => line.includes('for its notices is not used'))).toEqual([`[cloud-profiles] what phone ${mobile.id.slice(0, 8)} left for its notices is not used`])
  })
  it('with a box of before that the server brings back, also after closing Specrails', async () => {
    await turnOn(); const old = structuredClone(server.data.notices.get(mobile.id)!)
    await turnOn({ box: { endpoint: 'https://fcm.googleapis.com/fcm/send/new' } })
    server.data.notices.set(mobile.id, old); await soon()
    // What is in memory stays, without a pass for it.
    expect(await happens()).toBe(0)
    mac.restart(); await soon()
    expect([await happens(), view(mac)?.last?.how]).toEqual([0, 'no_pass'])
    // Another one: whoever opened the app to leave it has what waited there, and what comes next goes.
    await mobile.leave([idOf(mac)], { n: 3 }); putAway(); await soon()
    expect([mac.pushed.length, waits(mac)]).toEqual([0, 0])
    expect(await happens()).toBe(1)
  })
  it('for a phone that another computer let in and this one never compared', async () => {
    const other = await letPhoneIn(pc, 'Tablet'); await other.leave([idOf(mac), idOf(pc)]); await soon()
    expect([await happens(), await happens(pc, onPc), view(mac, other), view(pc, other)?.on]).toEqual([0, 1, undefined, true])
    // Compared, the next list brings what it left.
    await compare(mac, other); await soon()
    expect([view(mac, other)?.on, await happens()]).toEqual([true, 1])
  })
  it('with the box of another phone of the person, or the one that was left for another computer', async () => {
    const other = await letPhoneIn(mac, 'Tablet'); await compare(pc, other); await other.leave([idOf(mac), idOf(pc)]); await turnOn()
    const left = structuredClone(server.data.notices), swap = (one: string, two: string): void => { server.data.notices.set(one, structuredClone(left.get(two)!)) }
    mac.restart(); pc.restart(); swap(mobile.id, other.id); swap(other.id, mobile.id); await soon()
    expect([await happens(), view(mac)?.last?.how, view(mac, other)?.last?.how]).toEqual([0, 'no_pass', 'no_pass'])
    for (const id of [mobile.id, other.id]) { swap(id, id); const { boxes } = server.data.notices.get(id)!; boxes.set(idOf(mac), boxes.get(idOf(pc))!) }
    mac.restart(); await soon()
    // The PC has its own, and tells both.
    expect([await happens(), await happens(pc, onPc)]).toEqual([0, 2])
    // Each one with its own again, it goes to both places. What waited is no longer so: the Spec stopped on the PC after it.
    for (const id of [mobile.id, other.id]) swap(id, id)
    mac.restart(); await soon()
    expect([await happens(), new Set(mac.pushed.map(({ endpoint }) => endpoint)).size]).toEqual([2, 2])
  })
  it('for a computer that passes for a phone', async () => {
    const { computer: mini } = await another('Mini', server, mac, atlas.cloudId), device = server.data.devices.get(idOf(mini))!
    device.kind = 'phone'; server.data.notices.set(device.id, { boxes: new Map([[idOf(mac), 'AAAA']]), passes: [], changedAt: 1 })
    await soon()
    expect([await happens(), mac.cloud.view().computers.find(({ id }) => id === device.id)?.notices]).toEqual([0, undefined])
    await mini.cloud.stop()
  })
  it('with a pass of tomorrow or of yesterday, that the server gives with the box of today', async () => {
    await turnOn(); stop(mac, onMac, 15)
    const { passes } = server.data.notices.get(mobile.id)!, { fetch } = server
    let given = passes[1]!
    server.fetch = (async (input: string, init?: RequestInit) => {
      const answered = await fetch(input, init)
      if (!input.endsWith('/v1/devices')) return answered
      const { devices } = await answered.json() as { devices: Array<{ notices?: object }> }
      return Response.json({ devices: devices.map(device => device.notices ? { ...device, notices: { ...device.notices, pass: given } } : device) })
    }) as typeof fetch
    await soon()
    expect([mac.pushed.length, view(mac)?.last?.how]).toEqual([0, 'no_pass'])
    later(21 * HOUR + 55 * MINUTE); await soon()
    // Its hour has come. The one of yesterday is over five minutes before it ends.
    expect(await happens()).toBe(1)
    given = passes[0]!; later(HOUR + 30 * MINUTE); await soon()
    expect([await happens(), view(mac)?.last?.how]).toEqual([0, 'no_pass'])
  })
  it('once the passes that the phone left are over', async () => {
    await mobile.leave([idOf(mac)], { from: server.now() - 90 * HOUR }); await soon()
    expect([await happens(), view(mac)]).toMatchObject([0, { on: true, last: { how: 'no_pass' } }])
  })
  it('for a phone that is not in the list, or not in the account', async () => {
    await turnOn(); mac.delivers = answer(500); stop(mac, onMac, 15); await now()
    server.data.devices.get(mobile.id)!.state = 'pending'; await soon()
    expect([await happens(), waits(mac), view(mac)?.on]).toEqual([0, 0, false])
    server.data.devices.get(mobile.id)!.state = 'approved'; await soon()
    expect(view(mac)?.on).toBe(true)
    server.data.devices.delete(mobile.id); await soon()
    expect([await happens(), waits(mac)]).toEqual([0, 0])
  })
  it('for one that the person removes between one and the next', async () => {
    await turnOn(); stop(mac, onMac, 15); stop(mac, onMac, 16)
    let taken: () => void = () => undefined
    mac.delivers = () => new Promise(resolve => { taken = () => resolve({ status: 201, retryAfter: null }) })
    await now()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 2])
    await mac.cloud.removeComputer(mobile.id); taken(); await soon()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 0])
  })
  it.each(['signs out', 'is removed by another one'])('when this computer %s with something waiting', async how => {
    await turnOn(); mac.delivers = answer(500); stop(mac, onMac, 15); await now()
    if (how === 'signs out') await mac.cloud.signOut(true); else { await pc.cloud.removeComputer(idOf(mac)); await soon(mac) }
    mac.delivers = null; later(HOUR); await now(mac)
    expect(mac.pushed.length).toBe(1)
    // In again, it is another computer, and the phone has left nothing for it.
    await mac.signIn(); await soon()
    expect([mac.pushed.length, waits(mac), createNoticeLedger(mac.db).phone(mobile.id)]).toMatchObject([1, 0, { onSince: null, sends: true }])
  })
  it('of what another person had, and nothing of it is remembered', async () => {
    await turnOn(); mac.delivers = answer(500); stop(mac, onMac, 15); await now(); mac.cloud.notices.send(mobile.id, false)
    await mac.cloud.signOut(true); server.invited.add('bob'); await mac.signIn('bob'); await now(mac)
    expect([createNoticeLedger(mac.db).phones(), mac.db.prepare('SELECT COUNT(*) AS many FROM cloud_notice_looks').get()]).toEqual([[], { many: 0 }])
  })
  it('to a place that is not of a company that delivers notices', async () => {
    for (const [index, endpoint] of ['https://fcm.googleapis.com.evil.test/fcm/send/x', 'https://fcm.googleapis.com:8443/fcm/send/x', 'https://me@fcm.googleapis.com/fcm/send/x', 'http://fcm.googleapis.com/fcm/send/x', 'https://127.0.0.1/fcm/send/x'].entries()) {
      await mobile.leave([idOf(mac)], { n: index + 1, box: { endpoint } }); await soon()
      expect([await happens(), view(mac)?.on], endpoint).toEqual([0, false])
    }
    await mobile.leave([idOf(mac)], { n: 9, box: { app: 'https://evil.test/' } }); await soon()
    expect(await happens()).toBe(0)
  })
})

describe('each thing is told once', () => {
  beforeEach(() => turnOn())
  it('a question that comes back the same after each turn, and again when it is another one', async () => {
    await openMission()
    for (let time = 0; time < 4; time++) { await turn(card('c1')); later(61_000); await now() }
    expect(said(mac)).toEqual([`An agent is waiting for your choice | atlas · Mission ${M}`])
    await turn(card('c2')); later(61_000); await now()
    expect([said(mac).length, said(pc)]).toEqual([2, []])
  })
  it.each([1, 2, 3])('when the server fails %i times after writing it', async times => {
    const writes = (): number => server.requests.filter(name => /^POST .*changes$/.test(name)).length, before = writes()
    server.failNext('after', { times, path: /^POST .*changes$/ }); stop(mac, onMac, 15)
    for (let round = 0; round < 6; round++) await soon()
    expect([said(mac), said(pc), writes() - before]).toEqual([['A Spec has stopped | atlas · Fifteen'], [], expect.any(Number)])
    expect(writes() - before).toBeGreaterThanOrEqual(times)
  })
  it('once the cloud has it, and not before: opened on the phone, it is there', async () => {
    server.failNext('before', { path: /^POST .*changes$/ }); stop(mac, onMac, 15); await mac.cloud.sync(); await idle()
    expect(said(mac)).toEqual([])
    await soon()
    expect(said(mac)).toHaveLength(1)
  })
  it('also what a mission asks before anybody has looked at it, when it began after the phone turned them on', async () => {
    later(MINUTE); mac.missions.open(M, 'atlas', { created_at: second(mac) }); asks(mac, card('c1')); await now()
    expect([said(mac), waits(mac)]).toEqual([[], 1])
    await soon()
    expect([said(mac), said(pc)]).toEqual([[`An agent is waiting for your choice | atlas · Mission ${M}`], []])
  })
  it('also a Spec that began and stopped while the cloud did not answer, though Specrails was closed meanwhile', async () => {
    later(MINUTE); server.offline = true; begins(mac, onMac, 18, 'Eighteen'); await now(); mac.restart(); await now()
    server.offline = false; await soon()
    expect([said(mac), said(pc)]).toEqual([['A Spec has stopped | atlas · Eighteen'], []])
  })
  it('but not on a phone that turned them on after it began', async () => {
    const other = await letPhoneIn(mac, 'Tablet')
    later(MINUTE); mac.missions.open(M, 'atlas', { created_at: second(mac) }); asks(mac, card('c1')); await other.leave([idOf(mac)]); await soon(); await soon()
    expect([view(mac, other)?.on, said(mac).length, waits(mac, other)]).toEqual([true, 1, 0])
  })
  it('and not what was there from before a project went up', async () => {
    later(MINUTE); const old = mac.addProject('old'); begins(mac, old, 1, 'One'); stop(mac, onMac, 15)
    await mac.cloud.share('old', atlas.profile); await soon()
    expect(said(mac)).toEqual(['A Spec has stopped | atlas · Fifteen'])
    // What begins in it from now on is news.
    begins(mac, old, 2, 'Two'); await soon()
    expect(said(mac).slice(1)).toEqual(['A Spec has stopped | old · Two'])
  })
  it('also when the server goes back to a copy', async () => {
    const copy = structuredClone(server.data); stop(mac, onMac, 15); await now(); stop(mac, onMac, 16); await now()
    Object.assign(server.data, structuredClone(copy)); await soon(); await soon()
    expect([said(mac).length, said(pc).length, onPc.spec(16).record.state]).toEqual([2, 0, 'stopped'])
  })
  it('a Spec and a chain that go on in another computer: only what is new, and from there', async () => {
    await starts(mac, onMac, 'atlas', 15); stop(mac, onMac, 15); await now()
    await pc.cloud.takeOver(atlas.pcProject, { spec: 15 }); await soon()
    expect([said(mac).length, said(pc).length]).toEqual([1, 0])
    build(onPc, 15); await now(); later(MINUTE); stop(pc, onPc, 15, 'budget'); await soon()
    expect([said(mac).length, said(pc)]).toEqual([1, ['A Spec has stopped | atlas · Fifteen']])
  })
  it('a Spec that another one has, also when this one finds out at the same time that what it wrote had arrived', async () => {
    server.failNext('after', { path: /^POST .*changes$/ }); onPc.edit(15, ({ record }) => { record.problem = 'Written on the PC' }); await pc.cloud.sync()
    await starts(mac, onMac, 'atlas', 15); stop(mac, onMac, 15); await now(mac); await soon()
    expect([onMac.spec(15).record.problem, onPc.spec(15).record.state, said(mac), said(pc)]).toEqual(['Written on the PC', 'stopped', ['A Spec has stopped | atlas · Fifteen'], []])
  })
  it('a chain that goes on in another computer: that one says that it is over', async () => {
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' }); moveChain(onMac, 'K1', { state: 'running' })
    await ends(mac, onMac, 16, 'finished', await starts(mac, onMac, 'atlas', 16)); finish(onMac, 16); await now()
    await pc.cloud.takeOver(atlas.pcProject, { chain: 'K1' }); await soon()
    await ends(pc, onPc, 17, 'finished', await starts(pc, onPc, atlas.pcProject, 17)); moveChain(onPc, 'K1', { state: 'done', doneAt: at(pc) }); await soon()
    expect([said(mac), said(pc)]).toEqual([[], ['A chain is ready | atlas · First steps']])
  })
  it('a mission that goes on in another computer', async () => {
    await openMission(); await turn(card('c1')); later(61_000); await now()
    await pc.cloud.continueMission(M); await soon()
    mac.missions.asks = () => []; asks(pc, card('c1')); await soon(); await soon()
    expect([said(mac).length, said(pc).length]).toEqual([1, 0])
    asks(pc, card('c2')); await soon(); await soon()
    expect([said(mac).length, said(pc).length]).toEqual([1, 1])
  })
  it('a Spec that nobody has and two computers stop at once', async () => {
    const when = at(mac); stop(mac, onMac, 15, 'machine', when); stop(pc, onPc, 15, 'machine', when); await now(); await soon()
    expect(said(mac).length + said(pc).length).toBe(1)
  })
  it('a Spec that goes round three computers: each time that it stops, from the one that had it', async () => {
    const { computer: mini, project: onMini, projectId } = await another('Mini', server, mac, atlas.cloudId), all = [mac, pc, mini]
    const round = async (): Promise<void> => { mini.clock = mac.clock; await soon(...all); await now(...all) }, counts = (): number[] => all.map(one => said(one).length)
    mini.clock = mac.clock; await round(); await compare(mini, mobile); mobile.compared(idOf(mini), server.data.devices.get(idOf(mini))!.publicKey)
    await mobile.leave(all.map(idOf)); await round()
    expect(all.map(one => view(one)?.on)).toEqual([true, true, true])
    await starts(mac, onMac, 'atlas', 15); stop(mac, onMac, 15); await round()
    expect(counts()).toEqual([1, 0, 0])
    await pc.cloud.takeOver(atlas.pcProject, { spec: 15 }); await round(); build(onPc, 15); await round(); stop(pc, onPc, 15, 'budget'); await round()
    expect(counts()).toEqual([1, 1, 0])
    await mini.cloud.takeOver(projectId, { spec: 15 }); await round(); build(onMini, 15); await round(); stop(mini, onMini, 15, 'noProgress'); await round(); await round()
    expect(counts()).toEqual([1, 1, 1])
    await mini.cloud.stop()
  })
  it('a chain of three when all of it is over, and nothing of each of its Specs', async () => {
    onMac.set('spec/18', spec(18, 'Eighteen')); moveChain(onMac, 'K1', { specs: [16, 17, 18] }); await now()
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' }); moveChain(onMac, 'K1', { state: 'running' })
    for (const number of [16, 17, 18]) await ends(mac, onMac, number, 'finished', await starts(mac, onMac, 'atlas', number))
    expect(said(mac)).toEqual([])
    moveChain(onMac, 'K1', { state: 'done', doneAt: at(mac) }); await soon()
    expect(told(mac)).toMatchObject([{ title: 'A chain is ready', body: 'atlas · First steps', open: `chain/${atlas.cloudId}/K1` }])
  })
  it.each([['failing', 'A Spec ended without passing its checks'], ['pending', 'A Spec reached its limit after delivering'], [undefined, 'A Spec reached its limit after delivering']])('a chain with a Spec that ended badly (its checks: %s): that one says it, and the chain does not say that it is ready', async (checks, words) => {
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' }); moveChain(onMac, 'K1', { state: 'running' })
    await ends(mac, onMac, 16, 'finished', await starts(mac, onMac, 'atlas', 16)); await ends(mac, onMac, 17, 'ended-budget', await starts(mac, onMac, 'atlas', 17), checks)
    moveChain(onMac, 'K1', { state: 'done', doneAt: at(mac) }); await soon()
    expect(said(mac)).toEqual([`${words} | atlas · Seventeen`])
  })
  it.each(['A Spec is ready', 'A Spec ended without passing its checks'])('one that reached its limit while its checks were running, and how they ended, once: %s. Also when it is of a chain', async words => {
    for (const [number, name] of [[15, 'Fifteen'], [17, 'Seventeen']] as const) {
      const started = await starts(mac, onMac, 'atlas', number), limit = at(mac)
      await ends(mac, onMac, number, 'ended-budget', started, 'pending'); await soon()
      expect(said(mac).at(-1)).toBe(`A Spec reached its limit after delivering | atlas · ${name}`)
      later(20 * MINUTE)
      onMac.edit(number, document => { document.rail = words === 'A Spec is ready' ? rail(['started', started], ['ended-budget', limit, 'pending'], ['finished', at(mac)]) : rail(['started', started], ['ended-budget', at(mac), 'failing']) })
      await now(); await soon()
      expect(said(mac).at(-1)).toBe(`${words} | atlas · ${name}`)
    }
    expect(said(mac)).toHaveLength(4)
  })
  it('one whose checks fail and then pass, and what is delivered again days later is not told again', async () => {
    const started = await starts(mac, onMac, 'atlas', 15)
    onMac.edit(15, document => { Object.assign(document.record, { state: 'delivered', mode: 'alone' }); document.rail = { ...rail(['started', started], ['woken-ci', at(mac)]), finished: false } }); await now()
    expect(said(mac)).toEqual([])
    await ends(mac, onMac, 15, 'finished', started)
    expect(said(mac)).toEqual(['A Spec is ready | atlas · Fifteen'])
    later(3 * DAY); await soon()
    onMac.edit(15, document => { document.rail = { ...rail(['started', started], ['finished', started], ['woken-conflict', at(mac)]), finished: false } }); await now()
    await ends(mac, onMac, 15, 'finished', started); await soon()
    expect(said(mac)).toHaveLength(1)
  })
  it.each(['person', 'prClosed', 'missionElsewhere', 'missionArchived', 'cardDeleted'])('but not that a Spec stopped because of %s, nor a chain that is held', async rule => {
    stop(mac, onMac, 15, rule); moveChain(onMac, 'K1', { state: 'held' }); await soon()
    expect([said(mac), said(pc)]).toEqual([[], []])
  })
  it('one of each document at a time, what presses most', async () => {
    onMac.edit(15, ({ record }) => { Object.assign(record, { state: 'stopped', stop: { rule: 'personOnly', reason: 'x', at: at(mac) } }); record.amendments = [{ id: 'A1', change: 'changed', criterionId: 'C1', reason: 'x', at: at(mac), by: 'agent', state: 'pending' }] as unknown as Json[] }); await soon(); await soon()
    expect(said(mac)).toEqual(['A Spec needs something only you can do | atlas · Fifteen'])
  })
  it('one that is deleted and comes back tells only what is new', async () => {
    later(MINUTE); begins(mac, onMac, 18, 'Eighteen'); await now(); const document = onMac.documents.get('spec/18')!
    onMac.set('spec/18', null); await soon(); onMac.set('spec/18', document); await soon()
    expect(said(mac)).toHaveLength(1)
    later(MINUTE); stop(mac, onMac, 18); await soon()
    expect(said(mac)).toHaveLength(2)
  })
})

describe('"your agent has answered"', () => {
  let other: TestPhone
  beforeEach(async () => { other = await letPhoneIn(mac, 'Tablet'); await other.leave([idOf(mac)]); await turnOn(); await openMission() })
  /** To how many phones they went. */
  const phones = (): number => new Set(mac.pushed.map(({ endpoint }) => endpoint)).size
  const reply = (id: string, change: Record<string, string | null> = {}): void => mac.missions.say(M, id, 'Done.', { role: 'assistant', created_at: at(mac).slice(0, 19).replace('T', ' '), ...change })
  it('goes to the phone that wrote, once, and to no other', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); mac.missions.working.set(M, at(mac)); await now()
    expect(said(mac)).toEqual([])
    mac.missions.working.delete(M); reply('a1'); await now(); await soon()
    expect([said(mac), phones(), told(mac)[0]!.open]).toEqual([[`Your agent has answered | atlas · Mission ${M}`], 1, `mission/${atlas.cloudId}/${M}`])
    // The other phone wrote now: it is told, and by another way.
    mac.missions.say(M, 'q2', 'And this?', { by_order: other.id, created_at: '2099-01-01 00:00:00' }); reply('a2', { created_at: '2099-01-01 00:00:01' }); await now()
    expect([said(mac).length, phones()]).toEqual([2, 2])
  })
  it('also when its turn was shorter than a round', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); reply('a1'); await now()
    expect(said(mac)).toHaveLength(1)
  })
  it('is not told when the last thing was written on a computer, nor while it still works', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); reply('a1'); mac.missions.say(M, 'q2', 'Wait', { created_at: '2099-01-01 00:00:00' }); await soon()
    expect(said(mac)).toEqual([])
  })
  it('nor when it was interrupted before it said anything', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); mac.missions.working.set(M, at(mac)); await now()
    mac.missions.working.delete(M); await soon()
    expect(said(mac)).toEqual([])
  })
  it('when what was written there answers a question, which is not told any more', async () => {
    await turn(card('c1')); mac.missions.asks = () => []; mac.missions.say(M, 'q1', 'The first one', { by_order: mobile.id }); reply('a1'); await soon()
    expect([said(mac), waits(mac)]).toEqual([[`Your agent has answered | atlas · Mission ${M}`], 0])
  })
  /** How a turn of its agent ended here, and what it had said by then. */
  function turnEnds(status: AgentInvocationStatus, id: string, ...change: Array<Record<string, string | null>>): void {
    reply(id, ...change)
    recordAgentInvocation(mac.db, { id: `turn-${id}`, conversation_id: M, provider: 'claude', status, started_at: at(mac), finished_at: at(mac) })
  }
  it('is not told of a turn that was stopped halfway, whatever it had said by then', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); turnEnds('aborted', 'a1'); await soon()
    expect(said(mac)).toEqual([])
  })
  it('is told once it goes on after losing the network or reaching its limit, which it does by itself, and not of what it had said by then', async () => {
    const later = (second: number): string => `2099-01-01 00:00:0${second}`
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); turnEnds('failed', 'a1'); await soon()
    expect(said(mac)).toEqual([])
    mac.missions.say(M, 'n1', 'The connection is back.', { created_at: later(1), context_refs: JSON.stringify([{ kind: AUTOMATIC_TURN_REF_KIND, id: 'network:1', label: 'Continued', token: '', metadata: { automatic: true } }]) })
    turnEnds('failed', 'a2', { created_at: later(2) }); await soon()
    expect(said(mac)).toEqual([])
    mac.missions.say(M, 'n2', LIMIT_CONTINUE_PROMPT, { created_at: later(3) }); turnEnds('success', 'a3', { created_at: later(4) }); await soon(); await soon()
    expect([said(mac), phones()]).toEqual([[`Your agent has answered | atlas · Mission ${M}`], 1])
  })
  it('gives way to what the same round says of a Spec of that mission', async () => {
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); reply('a1'); onMac.edit(15, document => { document.mission = M }); stop(mac, onMac, 15); await now(); await soon()
    expect(new Set(said(mac))).toEqual(new Set(['A Spec has stopped | atlas · Fifteen']))
  })
})

describe('while the person has the app in front', () => {
  const ANSWERED = [`Your agent has answered | atlas · Mission ${M}`], OTHER = '6b0f4c1e-58a1-4c5b-9a39-6a5f0a3f7f11'
  beforeEach(async () => { await turnOn(); await openMission() })
  /** They wrote from the phone, and the agent has answered a moment ago. */
  function answers(id = '1'): void {
    mac.missions.say(M, `q${id}`, 'Go on', { by_order: mobile.id, created_at: second(mac) }); mac.missions.say(M, `a${id}`, 'Done.', { role: 'assistant', created_at: second(mac) })
    recordAgentInvocation(mac.db, { id: `turn-${id}`, conversation_id: M, provider: 'claude', status: 'success', started_at: at(mac), finished_at: at(mac) })
  }
  /** A round after so long, with what there is for the computer by then. */
  const after = async (seconds: number): Promise<void> => { later(seconds * 1_000); await now(mac) }

  describe('over its direct line', () => {
    let line: TestLine
    beforeEach(async () => {
      mac.clock -= 1_000; mac.cloud.orders.accept(mobile.id, true); mac.clock += 1_000
      await mobile.ask(idOf(mac), { profile: atlas.profile, project: atlas.cloudId }, { kind: 'connect', item: 'project', offer: 'offer' }); await now(mac); await mac.cloud.orders.idle()
      line = mac.host.lines.at(-1)!
      line.says({ t: 'hello', pass: (await mobile.pass())! })
      expect(line.told).toEqual([{ t: 'welcome' }])
    })
    /** What the page says while somebody sees it. */
    const ping = (): void => line.says({ t: 'ping', n: 1 })

    it('with that mission on the screen, its answer is not told: it has just been read', async () => {
      line.says({ t: 'watch', missions: [M] }); answers(); later(1_000); ping()
      // The page is hidden before this computer looks at it.
      await after(4); await soon(mac); await soon(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('hidden before the agent ended, it is told within seconds', async () => {
      line.says({ t: 'watch', missions: [M] }); later(3_000); answers(); await now(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 1])
      await after(4); expect(said(mac)).toEqual([])
      await after(2); expect([said(mac), waits(mac)]).toEqual([ANSWERED, 0])
    })
    it('hidden before the answer was written, that it was there when an earlier turn ended says nothing', async () => {
      recordAgentInvocation(mac.db, { id: 'turn-0', conversation_id: M, provider: 'claude', status: 'success', started_at: at(mac), finished_at: at(mac) })
      later(1_000); line.says({ t: 'watch', missions: [M] }); later(20_000)
      mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id, created_at: second(mac) }); mac.missions.say(M, 'a1', 'Done.', { role: 'assistant', created_at: second(mac) }); await now(mac)
      expect(said(mac)).toEqual(ANSWERED)
    })
    it('with another mission on the screen, it is not told either once the app has had time to say it', async () => {
      line.says({ t: 'watch', missions: [OTHER] }); answers(); await now(mac)
      for (let time = 0; time < 5; time++) { later(2_000); ping() }
      await now(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('with another one, and hidden before the app had that time, it is', async () => {
      line.says({ t: 'watch', missions: [OTHER] }); answers(); await now(mac); later(4_000); ping()
      await after(7); expect(said(mac)).toEqual([])
      await after(2); expect(said(mac)).toEqual(ANSWERED)
    })
    it('nor what waits for them, or a Spec that stops: the app says everything', async () => {
      line.says({ t: 'watch', missions: [M] }); await turn(card('c1')); stop(mac, onMac, 15); await now(mac)
      for (let time = 0; time < 31; time++) { later(2_000); ping() }
      await now(mac); await soon(mac); await soon(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('cut, the cloud still says that it is in front', async () => {
      line.says({ t: 'watch', missions: [OTHER] }); await after(1); line.cut()
      // It goes on looking at the cloud every few seconds, and this computer sees it with each list.
      const looks = async (): Promise<void> => { for (let time = 0; time < 7; time++) { later(10_000); await mobile.looks() } await now(mac) }
      await looks(); await looks(); answers(); await now(mac); await looks(); await looks(); await looks()
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('opened again with no line that holds, it is not told over it while the cloud has not seen it yet', async () => {
      line.says({ t: 'watch', missions: [M] }); await mobile.looks(); await after(20); line.cut()
      await mobile.looks(); await mobile.ask(idOf(mac), { profile: atlas.profile, project: atlas.cloudId }, { kind: 'connect', item: 'project', offer: 'offer' }); await now(mac); await mac.cloud.orders.idle()
      answers(); await now(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 1])
      for (let time = 0; time < 18; time++) { later(10_000); await mobile.looks(); await now(mac) }
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('a phone that this computer does nothing for any more says nothing', async () => {
      line.says({ t: 'watch', missions: [M] }); mac.cloud.orders.accept(mobile.id, false); answers(); ping(); await soon(mac); await soon(mac)
      expect(said(mac)).toEqual(ANSWERED)
    })
    it('a test that the person asks for rings all the same', async () => {
      line.says({ t: 'watch', missions: [M] })
      expect(await mac.cloud.notices.test(mobile.id)).toEqual({ how: 'taken' })
    })
  })

  describe('as the cloud sees it, without a line', () => {
    it('it is not told once the phone was seen after it', async () => {
      await mobile.looks(); answers(); await now(mac)
      for (let time = 0; time < 18; time++) { later(10_000); await mobile.looks(); await now(mac) }
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('it is told when the phone has not been seen for longer than it takes to look', async () => {
      await mobile.looks(); answers(); await now(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 1])
      await after(70); expect(said(mac)).toEqual([])
      await after(6); expect([said(mac), waits(mac)]).toEqual([ANSWERED, 0])
    })
    it('it asks who was seen before telling somebody who may have just come back', async () => {
      later(50_000); await mobile.looks(); answers(); await now(mac)
      expect([said(mac), waits(mac)]).toEqual([[], 1])
    })
    it('whatever the clock of this computer says, it is told', async () => {
      for (const wrong of [-90_000, 90_000]) {
        mac.clock += wrong; await soon(mac); await mobile.looks(); answers(String(wrong)); await now(mac); await after(80); await after(80)
        expect(said(mac)).toHaveLength(wrong < 0 ? 1 : 2)
        later(10 * MINUTE)
      }
    })
    it('it is told at once to somebody who left hours ago', async () => {
      later(3 * HOUR); await soon(mac); answers(); await now(mac)
      expect(said(mac)).toEqual(ANSWERED)
    })
    it('the other phone of the person is told of a Spec as ever', async () => {
      const other = await letPhoneIn(mac, 'Tablet'); await other.leave([idOf(mac)]); putAway(); await soon(mac)
      await mobile.looks(); stop(mac, onMac, 15); await now(mac)
      expect([said(mac).length, waits(mac), waits(mac, other)]).toEqual([1, 1, 0])
    })
  })
})

describe('when it leaves', () => {
  beforeEach(() => turnOn())
  it('what waits, a minute later, so that whoever answers at the computer hears nothing on the phone', async () => {
    await openMission(); await turn(card('c1')); await now()
    expect([said(mac).length, waits(mac)]).toEqual([0, 1])
    asks(mac); await soon()
    expect([said(mac).length, waits(mac)]).toEqual([0, 0])
    await turn(card('c2')); await soon()
    expect(said(mac)).toHaveLength(1)
  })
  it('waits while its agent works, and goes when it asks the same again', async () => {
    await openMission(); await turn(card('c1')); mac.missions.working.set(M, at(mac)); mac.missions.asks = () => []; await soon()
    expect([said(mac).length, waits(mac)]).toEqual([0, 1])
    mac.missions.working.delete(M); asks(mac, card('c1')); await now()
    expect([said(mac).length, waits(mac)]).toEqual([1, 0])
  })
  it('when Specrails is closed before its minute, or before it was answered, once it opens', async () => {
    await openMission(); await turn(card('c1')); expect([mac.pushed.length, waits(mac)]).toEqual([0, 1])
    mac.restart(); await soon(); expect([said(mac).length, waits(mac)]).toEqual([1, 0])
    mac.pushed.length = 0
    mac.delivers = () => new Promise(() => undefined); stop(mac, onMac, 15); await now()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 1])
    mac.restart(); mac.delivers = null; await now()
    expect([mac.pushed.length, waits(mac)]).toEqual([2, 0])
    // It takes the place of the one that may have arrived.
    expect(mac.pushed[1]!.topic).toBe(mac.pushed[0]!.topic)
    await soon(); expect(mac.pushed.length).toBe(2)
  })
  it('after hours without a network what waits is told, and what failed long ago is not', async () => {
    await openMission(); mac.delivers = async () => { throw new Error('no network') }
    stop(mac, onMac, 15); await turn(card('c1')); await soon(); expect(waits(mac)).toBe(2)
    later(7 * HOUR); mac.delivers = null; mac.pushed.length = 0; await now()
    expect(said(mac)).toEqual([`An agent is waiting for your choice | atlas · Mission ${M}`])
  })
  it('after a while without a network, not what the person has seen to meanwhile', async () => {
    await openMission(); mac.delivers = answer(503)
    mac.missions.say(M, 'q1', 'Go on', { by_order: mobile.id }); mac.missions.say(M, 'a1', 'Done.', { role: 'assistant', created_at: at(mac).slice(0, 19).replace('T', ' ') })
    stop(mac, onMac, 15); await ends(mac, onMac, 16, 'finished', await starts(mac, onMac, 'atlas', 16)); await ends(mac, onMac, 17, 'ended-budget', await starts(mac, onMac, 'atlas', 17)); await soon()
    expect(waits(mac)).toBe(3)
    // They go on with one of them, close another and write in the mission.
    build(onMac, 15); finish(onMac, 17); mac.missions.say(M, 'q2', 'And now this', { created_at: '2099-01-01 00:00:00' }); await now()
    mac.delivers = null; mac.pushed.length = 0; later(HOUR); await now()
    expect([said(mac), waits(mac)]).toEqual([[], 0])
  })
  it('of a Spec that is put in the trash before it leaves, never, nor when it is taken out of it', async () => {
    mac.delivers = answer(503); stop(mac, onMac, 16); await ends(mac, onMac, 15, 'finished', await starts(mac, onMac, 'atlas', 15))
    onMac.edit(17, ({ record }) => { record.amendments = [{ id: 'A1', change: 'changed', criterionId: 'C1', reason: 'x', at: at(mac), by: 'agent', state: 'pending' }] as unknown as Json[] }); await now()
    expect(waits(mac)).toBe(3)
    for (const number of [15, 16, 17]) onMac.edit(number, document => { document.trashedAt = at(mac) })
    mac.delivers = null; mac.pushed.length = 0; later(HOUR); await now()
    expect([said(mac), waits(mac)]).toEqual([[], 0])
    for (const number of [15, 16, 17]) onMac.edit(number, document => { delete document.trashedAt })
    await now(); await soon()
    expect([said(mac), said(pc), waits(mac)]).toEqual([[], [], 0])
  })
  it('found when it is of no use any more, it is noted and not sent', async () => {
    stop(mac, onMac, 15, 'machine', new Date(Date.now() + mac.clock - 7 * HOUR).toISOString()); await soon()
    expect([said(mac), waits(mac)]).toEqual([[], 0])
  })
  it('three of them one by one, and more than three together', async () => {
    for (const number of [18, 19, 20]) onMac.set(`spec/${number}`, spec(number, `Number ${number}`)); await now()
    for (const number of [15, 16, 17]) stop(mac, onMac, number); await now()
    expect(said(mac)).toHaveLength(3)
    mac.pushed.length = 0; later(MINUTE); for (const number of [15, 16, 18, 19]) stop(mac, onMac, number); await now()
    expect([told(mac), waits(mac)]).toEqual([[{ title: '4 updates from your agents', body: 'Open Companion to see them.', open: 'inbox', lang: 'en', tag: expect.any(String) }], 0])
  })
  it('together, it opens Needs you also when none of them waits: what happened is there too, and no other place has them all', async () => {
    for (const number of [18, 19, 20]) onMac.set(`spec/${number}`, spec(number, `Number ${number}`)); await now()
    for (const number of [15, 18, 19, 20]) onMac.edit(number, document => { Object.assign(document.record, { state: 'delivered', mode: 'alone' }); document.rail = rail(['started', at(mac)], [number === 20 ? 'ended-budget' : 'finished', at(mac)]) })
    await now()
    expect(told(mac)).toMatchObject([{ title: '4 updates from your agents', open: 'inbox' }])
  })
  it('of a project that the person wants to hear nothing of, never', async () => {
    // Nor when they want to again before the minute of a question is over.
    await openMission(); mac.muted = ['atlas']; stop(mac, onMac, 15); await turn(card('c1')); mac.muted = []; await soon()
    expect([said(mac), waits(mac)]).toEqual([[], 0])
    mac.delivers = answer(500); stop(mac, onMac, 16); await now(); mac.muted = ['atlas']; mac.delivers = null; later(HOUR); await now()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 0])
  })
  it('by itself, without waiting for a round', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      mac.delivers = answer(503); stop(mac, onMac, 15); await now(mac); expect(mac.pushed.length).toBe(1)
      mac.delivers = null; await vi.advanceTimersByTimeAsync(59_000); expect(mac.pushed.length).toBe(1)
      // It would rather have a list of now of who was seen, and nobody brings one.
      await vi.advanceTimersByTimeAsync(22_000); await idle()
      expect([mac.pushed.length, waits(mac), vi.getTimerCount()]).toEqual([2, 0, 0])
      // Signed out meanwhile, it finds nobody, and does not look again.
      mac.delivers = answer(503); stop(mac, onMac, 16); await now(mac); await mac.cloud.signOut(true); mac.delivers = null
      const { length } = mac.pushed
      await vi.advanceTimersByTimeAsync(2 * HOUR); await idle()
      expect([mac.pushed.length - length, vi.getTimerCount()]).toEqual([0, 0])
    } finally { vi.useRealTimers() }
  })
})

describe('what is answered here is not told, whatever the last round saw', () => {
  /** Nobody has a window open and it takes no orders from anybody: a round a minute. */
  beforeEach(async () => { await turnOn(); await openMission(); count(server, 'fetch'); for (const name of KEYS) count(crypto.subtle, name); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); mac.watched = false; void mac.cloud.start(); await roundOver() })
  afterEach(() => { vi.useRealTimers(); for (const undo of counted.splice(0)) undo() })
  /** The cloud and the keys take their own time, whatever the clock of the test says: on a slow machine its minutes would go by with a round half way. */
  const KEYS = ['importKey', 'deriveBits', 'encrypt', 'decrypt', 'sign', 'verify', 'digest'] as const, counted: Array<() => void> = []
  let atWork = 0
  function count<Name extends string>(of: Record<Name, unknown>, name: Name): void {
    const does = of[name] as (...sent: unknown[]) => Promise<unknown>
    Object.defineProperty(of, name, { configurable: true, writable: true, value: async (...sent: unknown[]) => { atWork++; try { return await does.apply(of, sent) } finally { atWork-- } } })
    counted.push(() => { Object.defineProperty(of, name, { configurable: true, writable: true, value: does }) })
  }
  async function pass(seconds: number): Promise<void> { for (let second = 0; second < seconds; second++) { await vi.advanceTimersByTimeAsync(1_000); do await idle(); while (atWork) } }
  const changes = (state: string) => (): void => onMac.edit(17, ({ record }) => { record.amendments = [{ id: 'A1', change: 'changed', criterionId: 'C1', reason: 'x', at: at(mac), by: 'agent', state }] as unknown as Json[] })
  const delivers = (state: string, asks: object) => (): void => onMac.edit(17, document => { document.record.state = state; document.progress = { [idOf(mac)]: { workedMs: 1, spentUsd: null, turns: 1, asks } } as unknown as Json })
  const WAYS: Array<[what: string, ask: () => void, answer: () => void]> = [
    ['a card of a mission', () => asks(mac, card('c1')), () => asks(mac)],
    ['a criterion that an agent wants to change', () => changes('pending')(), () => changes('applied')()],
    ['a delivery that waits for their word', () => delivers('building', { delivery: { waits: 'word', seen: 's1' } })(), () => delivers('delivered', {})()],
  ]
  /** The round that sees it comes ten seconds later, and the next one when its minute is over. The cloud may not answer any more. */
  async function isAsked(ask: () => void, answers: boolean): Promise<void> {
    await pass(50); ask(); await pass(10); while (!waits(mac)) await idle()
    server.offline = !answers
    await pass(5); expect([said(mac), waits(mac)]).toEqual([[], 1])
  }
  describe.each([['answers', true], ['does not answer', false]] as const)('when the cloud %s', (_how, answers) => {
    it.each(WAYS)('%s, fifteen seconds after it came', async (_what, ask, answer) => {
      await isAsked(ask, answers); answer(); await pass(70)
      expect([said(mac), waits(mac)]).toEqual([[], 0])
    })
    it('and what nobody answers is told when its minute is over', async () => {
      await isAsked(WAYS[0]![1], answers); await pass(50); expect(said(mac)).toEqual([])
      await pass(10); expect(said(mac)).toEqual([`An agent is waiting for your choice | atlas · Mission ${M}`])
    })
  })
  it('of a mission whose agent is already working on the answer, nothing: it waits until its turn ends, and is told if it asks the same again', async () => {
    await isAsked(WAYS[0]![1], true); mac.missions.working.set(M, at(mac)); asks(mac); await pass(70)
    expect([said(mac), waits(mac)]).toEqual([[], 1])
    mac.missions.working.delete(M); asks(mac, card('c1')); await pass(70)
    expect([said(mac).length, waits(mac)]).toEqual([1, 0])
  })
  it.each([['is not here any more', () => onMac.set('spec/17', null)], ['cannot be read', () => { onMac.readOne = () => { throw new Error('no') } }]])('of a Spec that %s, nothing', async (_why, change) => {
    await isAsked(WAYS[1]![1], false); change(); await pass(70)
    expect(said(mac)).toEqual([])
  })
})

describe('after this computer has slept for hours', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
  afterEach(() => { vi.useRealTimers() })
  /** Something waits its minute when it falls asleep, and its own timer is the first thing that wakes up. */
  async function sleeps(meanwhile: () => Promise<unknown>): Promise<void> {
    await turnOn(); mac.delivers = answer(503); stop(mac, onMac, 15); await now(mac); mac.delivers = null
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 1])
    await meanwhile(); later(2 * HOUR); await vi.advanceTimersByTimeAsync(61_000); await idle()
  }
  it('nothing leaves for a phone that was removed meanwhile on another one: who is in the account is read again first', async () => {
    await sleeps(() => pc.cloud.removeComputer(mobile.id))
    expect(mac.pushed.length).toBe(1)
    await now(mac)
    expect([mac.pushed.length, waits(mac), view(mac)]).toEqual([1, 0, undefined])
  })
  it('nor while nobody answers, and what waited leaves as soon as it is known that the phone is still there', async () => {
    await sleeps(async () => { server.offline = true })
    await now(mac)
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 1])
    server.offline = false; later(MINUTE); await now(mac)
    expect([mac.pushed.length, waits(mac)]).toEqual([2, 0])
  })
  it.each([['that very question', /\/v1\/devices$/], ['the next one', /\/changes/]])('nor when it fell asleep in the middle of a round, with %s on its way: the list is as old as when it was asked for', async (_which, asked) => {
    await turnOn(); mac.delivers = answer(503); stop(mac, onMac, 15); await now(mac); mac.delivers = null
    const { fetch } = server
    // The server had answered. That is read on waking up, two hours later, and the rest finds no network.
    server.fetch = (async (input: string, init?: RequestInit) => { const answered = await fetch(input, init); if (asked.test(input)) { server.fetch = fetch; server.offline = true; later(2 * HOUR) } return answered }) as typeof fetch
    later(61_000); onMac.edit(16, ({ record }) => { record.title = 'Another title' }); await mac.cloud.sync().catch(() => undefined); await idle()
    expect([mac.pushed.length, waits(mac)]).toEqual([1, 1])
    server.offline = false; later(MINUTE); await now(mac)
    expect([mac.pushed.length, waits(mac)]).toEqual([2, 0])
  })
})

describe('a round with nothing new', () => {
  it('reads nothing of the documents that are as they were, however many and long they are', async () => {
    await turnOn(); await openMission()
    const { id } = mac.db.prepare('SELECT id FROM cloud_profiles').get() as { id: string }, ledger = createNoticeLedger(mac.db)
    // Whoever read this of them could not go on.
    mac.db.prepare("UPDATE cloud_documents SET writes = 'not read'").run()
    expect(ledger.changed(id, [idOf(mac)])).toEqual([])
  })
})

describe('what the company answers', () => {
  beforeEach(() => turnOn())
  const last = (): unknown => view(mac)?.last?.how
  /** How many leave in each of those times, one after the other. */
  async function leaves(...times: number[]): Promise<number[]> { const counts: number[] = []; for (const ms of times) { const before = mac.pushed.length; later(ms); await now(mac); counts.push(mac.pushed.length - before) } return counts }
  it('that it is not there (404, 410): three more times, and nothing more until the phone gives another place', async () => {
    mac.delivers = answer(410); stop(mac, onMac, 15); await now()
    expect([await leaves(30_000, 31_000, 9 * MINUTE, 61_000, 59 * MINUTE), last()]).toEqual([[0, 1, 0, 1, 0], undefined])
    expect([await leaves(61_000, HOUR), last(), waits(mac)]).toEqual([[1, 0], 'gone', 1])
    stop(mac, onMac, 16); expect(await leaves(MINUTE, HOUR)).toEqual([0, 0])
    mac.restart(); expect(await leaves(MINUTE)).toEqual([0])
    mac.delivers = null; await mobile.leave([idOf(mac)]); putAway(); await soon()
    // It was left with the app open, which says what waited.
    const { length } = mac.pushed
    expect(waits(mac)).toBe(0)
    stop(mac, onMac, 16); await now()
    expect([said(mac).slice(length), last(), waits(mac)]).toEqual([['A Spec has stopped | atlas · Sixteen'], 'taken', 0])
  })
  it('that this pass is not good (401, 403): nothing more with it, also what comes later, and once more after opening Specrails', async () => {
    // The next pass is good from an hour on.
    await mobile.leave([idOf(mac)], { from: server.now() - 21 * HOUR }); putAway(); await soon()
    mac.delivers = answer(403); stop(mac, onMac, 15); await now()
    expect([await leaves(MINUTE, 20 * MINUTE), last(), waits(mac)]).toEqual([[0, 0], 'refused', 1])
    mac.restart(); expect(await leaves(MINUTE, MINUTE)).toEqual([1, 0])
    mac.delivers = null; stop(mac, onMac, 16); expect(await leaves(MINUTE)).toEqual([0])
    // With the pass that comes after it, everything goes.
    expect([await leaves(40 * MINUTE), last(), waits(mac)]).toEqual([[2], 'taken', 0])
    expect(new Set(mac.pushed.map(({ pass }) => pass)).size).toBe(2)
  })
  it.each([['600', 10], ['1', 1], [null, 1], ['soon', 1], ['999999', 60]] as const)('that it wants to be left alone (429, %s): %i minutes, for everything, and nobody is told', async (asked, minutes) => {
    mac.delivers = answer(429, asked); stop(mac, onMac, 15); await now(); stop(mac, onMac, 16)
    expect([await leaves(minutes * MINUTE - 5_000), last(), waits(mac)]).toEqual([[0], undefined, 2])
    mac.delivers = null
    expect([await leaves(10_000), last(), waits(mac)]).toEqual([[2], 'taken', 0])
  })
  it('nothing, or that it fails (5xx): after 1, 5, 15 and 60 minutes, and then each hour until it is of no use', async () => {
    mac.delivers = answer(503); stop(mac, onMac, 15); await now()
    expect(await leaves(61_000, 4 * MINUTE, 61_000, 14 * MINUTE, 61_000)).toEqual([1, 0, 1, 0, 1])
    mac.delivers = async () => { throw new Error('no answer') }
    expect([last(), await leaves(59 * MINUTE, 61_000), last()]).toEqual(['unreachable', [0, 1], 'unreachable'])
    expect(await leaves(61 * MINUTE, 61 * MINUTE)).toEqual([1, 1])
    expect([await leaves(3 * HOUR, HOUR), waits(mac)]).toEqual([[0, 0], 0])
  })
  it.each([300, 307, 400, 413, 422])('%i: that one is not sent again, and the next one is', async status => {
    mac.delivers = answer(status); stop(mac, onMac, 15); await now()
    expect([waits(mac), last(), await leaves(HOUR)]).toEqual([0, 'refused', [0]])
    mac.delivers = null; stop(mac, onMac, 16); await now()
    expect([mac.pushed.length, last()]).toEqual([2, 'taken'])
  })
  it('in the log by its name and its number, with enough of the id of the phone to tell it from another one, and nothing of what was in the box', async () => {
    mac.delivers = answer(410); stop(mac, onMac, 15); await now()
    expect(logged.filter(line => line.includes('was not taken'))).toEqual([`[cloud-profiles] a notice for phone ${mobile.id.slice(0, 8)} was not taken: fcm.googleapis.com 410`])
  })
  it('that never comes: one request at a time for each phone, and everything else goes on', async () => {
    mac.delivers = () => new Promise(() => undefined); stop(mac, onMac, 15); await now(); later(MINUTE); stop(mac, onMac, 16); onMac.edit(17, ({ record }) => { record.title = 'Another title' }); await soon()
    expect([mac.pushed.length, onPc.spec(16).record.state, onPc.spec(17).record.title, mac.cloud.view().profiles[0]!.sync.state]).toEqual([1, 'stopped', 'Another title', 'synced'])
  })
  it('of the place of before, when the phone has given another one: what waited is in the app, which was open then, and what was on its way goes there at once', async () => {
    mac.delivers = answer(503); stop(mac, onMac, 15); await now(); await leaves(61_000, 5 * MINUTE + 1_000)
    mac.delivers = null; await mobile.leave([idOf(mac)]); putAway(); await soon()
    expect([mac.pushed.length, last(), waits(mac)]).toEqual([3, undefined, 0])
    let gone: () => void = () => undefined
    mac.delivers = () => new Promise(resolve => { gone = () => resolve({ status: 410, retryAfter: null }) })
    stop(mac, onMac, 16); await now(); await mobile.leave([idOf(mac)]); putAway(); await soon(); expect(mac.pushed.length).toBe(4)
    mac.delivers = null; gone(); await idle()
    expect([mac.pushed.length, last(), waits(mac)]).toEqual([5, 'taken', 0])
  })
  it('nothing, because Specrails has just been opened and has no network: it does not say that the phone left no pass', async () => {
    mac.delivers = answer(503); stop(mac, onMac, 15); await now(); mac.delivers = null
    server.offline = true; mac.restart(); later(HOUR); await now(mac)
    expect([mac.pushed.length, createNoticeLedger(mac.db).phone(mobile.id).last]).toEqual([1, null])
    server.offline = false; await soon(); await soon()
    expect([mac.pushed.length, last()]).toEqual([2, 'taken'])
  })
  it('after the clock was put back: it does not wait for days', async () => {
    later(3 * DAY); await soon(); mac.delivers = answer(503); stop(mac, onMac, 15); await now(); mac.delivers = null; mac.clock -= 2 * DAY; await now(mac)
    expect(mac.pushed.length).toBe(2)
  })
})

describe('the person', () => {
  it('turns off what this computer tells that phone: what waited is forgotten, and the other computer goes on', async () => {
    await turnOn(); mac.delivers = answer(500); stop(mac, onMac, 15); await now()
    mac.cloud.notices.send(mobile.id, false); mac.delivers = null
    expect([view(mac), waits(mac)]).toMatchObject([{ on: true, sends: false }, 0])
    stop(mac, onMac, 16); stop(pc, onPc, 17); later(HOUR); await now()
    expect([mac.pushed.length, pc.pushed.length, view(pc)?.sends]).toEqual([1, 1, true])
    mac.cloud.notices.send(mobile.id, true); await soon(); later(MINUTE); stop(mac, onMac, 16); await now()
    expect(mac.pushed.length).toBe(2)
  })
  it('tries it from the computer: at once, one attempt, and what waited goes on when it arrives', async () => {
    await turnOn(); mac.delivers = answer(503); stop(mac, onMac, 15); await now()
    expect([await mac.cloud.notices.test(mobile.id), mac.pushed.length, view(mac)?.last]).toEqual([{ how: 'unreachable' }, 2, { at: expect.any(String), how: 'unreachable', test: true }])
    await now(); expect(mac.pushed.length).toBe(2)
    mac.delivers = null; later(10_000)
    expect(await mac.cloud.notices.test(mobile.id)).toEqual({ how: 'taken' }); await idle()
    expect(told(mac).slice(2).map(({ title, open }) => [title, open])).toEqual([['Notices work', 'notices'], ['A Spec has stopped', `spec/${atlas.cloudId}/15`]])
    for (const [status, how] of [[410, 'gone'], [403, 'refused'], [400, 'refused'], [429, 'unreachable']] as const) { mac.delivers = answer(status); later(10_000); expect(await mac.cloud.notices.test(mobile.id), String(status)).toEqual({ how }) }
  })
  it('may try each phone once every ten seconds, whoever asks for it here, and nothing leaves before', async () => {
    const other = await letPhoneIn(mac, 'Tablet'); await other.leave([idOf(mac)]); await turnOn()
    const tries = (id: string): Promise<unknown> => mac.cloud.notices.test(id).catch((error: { code: string }) => error.code)
    // Both at once, as from the window and from another program.
    expect(await Promise.all([tries(mobile.id), tries(mobile.id), tries(other.id)])).toEqual([{ how: 'taken' }, 'slow_down', { how: 'taken' }])
    later(9_000); expect(await tries(mobile.id)).toBe('slow_down')
    later(1_000); expect([await tries(mobile.id), mac.pushed.length]).toEqual([{ how: 'taken' }, 3])
  })
  it('is told why it cannot be tried', async () => {
    const other = await letPhoneIn(pc, 'Tablet'); await soon()
    const refusal = (id: string): Promise<string> => code(mac.cloud.notices.test(id))
    expect([await refusal('nobody'), await refusal(idOf(pc)), await refusal(other.id), await refusal(mobile.id)]).toEqual(['not_found', 'not_found', 'not_compared', 'notices_off'])
    expect(() => mac.cloud.notices.send(other.id, true)).toThrow(expect.objectContaining({ code: 'not_compared' }))
    await turnOn(); mac.cloud.notices.send(mobile.id, false); expect(await refusal(mobile.id)).toBe('notices_off')
    mac.cloud.notices.send(mobile.id, true); server.data.notices.get(mobile.id)!.passes = []; await soon()
    expect(await mac.cloud.notices.test(mobile.id)).toEqual({ how: 'no_pass' })
    await mac.cloud.signOut(true); expect(await refusal(mobile.id)).toBe('signed_out')
  })
  it('tries it from the phone: only the computer that is asked, once, and it says so in what it writes', async () => {
    const test = (id: number): object => ({ test: { id: Buffer.alloc(16, id).toString('base64url'), at: server.now() } }), written = async (): Promise<PhoneNotices | undefined> => (await says(mac)).notices?.[mobile.id]
    await turnOn({ only: { [idOf(mac)]: test(1) } }); await now()
    expect([said(mac), said(pc), await written()]).toEqual([['Notices work | This is the test you asked for.'], [], { n: 1, sends: true, last: { n: 1, ...sentAt(at(mac)), how: 'taken', test: Buffer.alloc(16, 1).toString('base64url') } }])
    // The same box after opening Specrails, or in another one, is not another test.
    mac.restart(); await soon(); await mobile.leave([idOf(mac)], { only: { [idOf(mac)]: test(1) } }); await soon()
    expect(mac.pushed.length).toBe(1)
    // It is tried twice, and an old one not at all.
    mac.delivers = answer(503); await mobile.leave([idOf(mac)], { only: { [idOf(mac)]: test(2) } }); await soon(); await soon(); await soon(); await soon()
    expect([mac.pushed.length, (await written())?.last]).toMatchObject([3, { how: 'unreachable', test: Buffer.alloc(16, 2).toString('base64url') }])
    await mobile.leave([idOf(mac)], { only: { [idOf(mac)]: { test: { id: Buffer.alloc(16, 3).toString('base64url'), at: server.now() - 16 * MINUTE } } } }); await soon()
    mac.cloud.notices.send(mobile.id, false); await mobile.leave([idOf(mac)], { only: { [idOf(mac)]: test(4) } }); await soon()
    expect(mac.pushed.length).toBe(3)
  })
  it('removes another computer, and the phones are told to finish it; a phone, and nobody is', async () => {
    await turnOn(); const other = await letPhoneIn(mac, 'Tablet'); await other.leave([idOf(mac)]); await soon()
    await mac.cloud.removeComputer(other.id); await soon()
    expect(said(mac)).toEqual([])
    mac.delivers = answer(503); await mac.cloud.removeComputer(idOf(pc)); await idle(); expect(told(mac)).toMatchObject([{ title: 'A computer was removed', open: 'notices' }])
    for (let time = 0; time < 3; time++) { later(HOUR); await now(mac) }
    expect(mac.pushed.length).toBe(3)
  })
  it('and nobody else can put another notice in the place of that one: its tag comes from nothing that the one that was removed knows', async () => {
    // Two phones with the same key for the tags: with something that the PC knows too, both would have the same one.
    const other = await letPhoneIn(mac, 'Tablet'), topicKey = Buffer.alloc(32, 5).toString('base64url')
    const [{ box: one }, { box: two }] = await Promise.all([mobile, other].map(each => each.leave([idOf(mac)], { box: { topicKey } }))) as [Left, Left]; await soon()
    mac.delivers = answer(503); await mac.cloud.removeComputer(idOf(pc)); await idle(); later(HOUR); await now(mac)
    const tags = [one, two].map(({ endpoint }) => mac.pushed.filter(sent => sent.endpoint === endpoint).map(({ topic }) => topic))
    // Tried again, it takes its own place.
    expect(tags.map(each => [each.length, new Set(each).size])).toEqual([[2, 1], [2, 1]])
    expect(tags[0]![0]).not.toBe(tags[1]![0])
  })
})
type Left = Awaited<ReturnType<TestPhone['leave']>>

/** What a computer says of itself, as the phone reads it. */
const says = async (computer: TestComputer): Promise<{ app: string; accepts: string[]; projects: string[]; notices?: Record<string, PhoneNotices> }> => (await mobile.read(atlas.profile, idOf(mac))).find(({ name }) => name === `computer/${idOf(computer)}`)!.content as never
/** What it says of when one was sent, at about that moment. */
const sentAt = (moment: string): { day: string; at: unknown } => ({ day: moment.slice(0, 10), at: expect.toSatisfy((said: string) => Math.abs(Date.parse(said) - Date.parse(moment)) < MINUTE) })
describe('what is written for the phone', () => {
  it('is each phone that was compared, with or without a box, and how the last one went', async () => {
    await letPhoneIn(pc, 'Tablet'); await soon()
    expect((await says(mac)).notices).toEqual({ [mobile.id]: { n: 0, sends: true } })
    await turnOn(); stop(mac, onMac, 15); await now(); await now()
    expect((await says(mac)).notices).toEqual({ [mobile.id]: { n: 1, sends: true, last: { n: 1, ...sentAt(at(mac)), how: 'taken' } } })
    mac.cloud.notices.send(mobile.id, false); await now()
    expect((await says(mac)).notices).toMatchObject({ [mobile.id]: { sends: false } })
  })
  it('says when the first one of the day was sent, and nothing is written again until it is another day, in UTC or on the clock of this computer', async () => {
    const zone = process.env.TZ, sends = async (hours: number): Promise<{ said: unknown; rev: number; sent: string }> => {
      later(hours * HOUR); stop(mac, onMac, 15); await now(); await now()
      return { said: (await says(mac)).notices![mobile.id]!.last, rev: record().rev, sent: at(mac) }
    }
    try {
      // Seven hours less than in UTC, the whole year.
      process.env.TZ = 'America/Phoenix'
      later(DAY - Date.now() % DAY + 2 * HOUR); await turnOn()
      const evening = await sends(0), night = await sends(2), morning = await sends(11), afternoon = await sends(9)
      expect(evening.said).toEqual({ n: 1, ...sentAt(evening.sent), how: 'taken' })
      expect([night.said, night.rev]).toEqual([evening.said, evening.rev])
      // Eight in the morning is another day there. Five in the afternoon is one in UTC.
      expect([morning.said, afternoon.said]).toEqual([morning, afternoon].map(({ sent }) => ({ n: 1, ...sentAt(sent), how: 'taken' })))
      expect([evening, morning, afternoon].map(({ sent }) => sent.slice(0, 10)).map((day, index, days) => day === days[0])).toEqual([true, true, false])
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone }
  })
  it('is the same whether the server carries notices or not', async () => {
    await turnOn(); await now(); const { rev } = record()
    for (let time = 0; time < 3; time++) { server.features = time % 2 ? [...ALL_FEATURES] : ALL_FEATURES.filter(feature => feature !== 'notices'); await soon() }
    expect([record().rev, (await says(mac)).notices]).toEqual([rev, { [mobile.id]: { n: 1, sends: true } }])
  })
  it('is there for whoever has no phone too', async () => {
    const alone = startFakeCloud({ features: ALL_FEATURES.filter(feature => feature !== 'notices') }), here = await twoComputers(alone)
    expect([createNoticeLedger(here.mac.db).phones(), here.mac.cloud.view().computers.some(({ notices }) => notices)]).toEqual([[], false])
    const stored = here.mac.db.prepare("SELECT content FROM cloud_documents WHERE name = ?").get(`computer/${idOf(here.mac)}`) as { content: string }
    expect(JSON.parse(stored.content)).toMatchObject({ notices: {} })
    for (const { cloud } of [here.mac, here.pc]) await cloud.stop()
  })
  /** The one that the Mac writes of itself, as the server has it. */
  function record(): { rev: number } { const { record_id: id } = mac.db.prepare('SELECT record_id FROM cloud_documents WHERE name = ?').get(`computer/${idOf(mac)}`) as { record_id: string }; return server.data.profiles.get(atlas.profile)!.records.get(id)! }
})

describe('the notices are only notices', () => {
  it('nothing of what a phone left is written, shown or logged', async () => {
    const { box } = await mobile.leave([idOf(mac), idOf(pc)], { only: { [idOf(mac)]: { test: { id: Buffer.alloc(16, 9).toString('base64url'), at: server.now() } } } }); putAway(); await soon()
    mac.delivers = answer(410); stop(mac, onMac, 15); await now(); mac.delivers = answer(403); later(HOUR); await now(); mac.cloud.notices.send(mobile.id, true); await mac.cloud.notices.test(mobile.id)
    mac.delivers = async () => { throw new Error(`${box.endpoint} ${box.auth}`) }; await mobile.leave([idOf(mac)], { box }); putAway(); await soon(); mac.restart(); await soon()
    const tables = (mac.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(({ name }) => JSON.stringify(mac.db.prepare(`SELECT * FROM "${name}"`).all()))
    const everywhere = [...logged, ...tables, JSON.stringify(mac.shown), JSON.stringify(mac.cloud.view()), JSON.stringify(await mobile.read(atlas.profile, idOf(mac)))].join('\n')
    expect(mac.pushed.length).toBeGreaterThan(3)
    expect(logged.some(line => line.includes(mobile.id))).toBe(false)
    for (const secret of [box.endpoint, box.endpoint.split('/').at(-1)!, box.auth, box.p256dh, box.publicKey, box.passKey, box.topicKey, ...mac.pushed.map(({ pass }) => pass)]) expect(everywhere.includes(secret)).toBe(false)
  })
  it('what goes wrong with them stops nothing else', async () => {
    await turnOn(); pc.cloud.orders.accept(idOf(mac), true); mac.cloud.orders.accept(idOf(pc), true)
    mac.delivers = () => { throw new Error('it went wrong') }
    Object.defineProperty(mac, 'muted', { get: () => { throw new Error('it went wrong') } })
    mac.db.exec('DROP TABLE cloud_notice_queue; DROP TABLE cloud_notice_facts; DROP TABLE cloud_notice_looks; DROP TABLE cloud_notice_phones')
    stop(mac, onMac, 15); onPc.edit(16, ({ record }) => { record.title = 'Changed there' }); await soon()
    expect([onPc.spec(15).record.state, onMac.spec(16).record.title, mac.cloud.view().profiles[0]!.sync]).toMatchObject(['stopped', 'Changed there', { state: 'synced', pending: 0 }])
    later(1_000); const { id } = await pc.cloud.orders.send({ to: idOf(mac), projectId: atlas.pcProject, kind: 'spec.start', item: 'spec/17' })
    for (let time = 0; time < 3; time++) { await now(); await mac.cloud.orders.idle() }
    expect(pc.cloud.orders.one(id).state).toBe('done')
    await mac.cloud.removeComputer(mobile.id); await mac.cloud.signOut(false); await mac.signIn()
    expect(mac.cloud.view().session).toBe('waiting')
    expect(logged.some(line => line.includes('no such table'))).toBe(true)
  })
})

describe('the night of something scheduled', () => {
  const clock = (): number => Date.now() + mac.clock
  const alone = (number: number): void => onMac.edit(number, ({ record }) => { record.mode = 'alone' })
  it('says nothing of what is built alone until it is over, and then all at once, however long it was', async () => {
    await turnOn(); alone(15); alone(16); await now()
    mac.quiet = clock() + 8 * HOUR
    stop(mac, onMac, 15); await now(); later(HOUR); stop(mac, onMac, 16); await soon()
    expect([said(mac), waits(mac)]).toEqual([[], 2])
    later(7 * HOUR); await soon()
    expect(said(mac).sort()).toEqual(['A Spec has stopped | atlas · Fifteen', 'A Spec has stopped | atlas · Sixteen'])
  })
  it('still tells what somebody waits for: an answer of a mission, a live Spec', async () => {
    await turnOn(); await openMission()
    mac.quiet = clock() + 8 * HOUR
    stop(mac, onMac, 15); await turn(card('c1')); later(61_000); await now()
    expect(said(mac)).toHaveLength(2)
  })
  it('does not tell in the morning what was put right in the night', async () => {
    await turnOn(); alone(15); await now()
    mac.quiet = clock() + 8 * HOUR
    stop(mac, onMac, 15); await soon()
    onMac.edit(15, ({ record }) => { record.state = 'building'; delete record.stop }); await now()
    later(9 * HOUR); await soon()
    expect([said(mac), waits(mac)]).toEqual([[], 0])
  })
})
