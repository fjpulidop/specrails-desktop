/**
 * The engine, the files and the harness together: what each of them believes of the others in its own tests is true here.
 * Two computers with a real project folder each, the real passes of a chain, and what the app does when something changes
 * hands. Only git, the agents and the server are doubles.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BuildEnv } from '../../harness/runtime/build-service'
import { sharedDelivery, startChainMember, superviseChains, type ChainPorts, type ChainStartDeps } from '../../harness/runtime/chain-build'
import { launchChainByPerson, updateChain } from '../../harness/runtime/chain-service'
import { lostTo, takenOver, type HandoverPorts } from '../../harness/runtime/ownership-handover'
import { superviseRails, writeRailState, type ConversationFacts } from '../../harness/runtime/rail-supervisor'
import { railRows, specProgress } from '../../harness/runtime/rail-view'
import { intentHere, noteUnderWay, shownIntent, summaryOf } from '../../harness/runtime/intent-shown'
import { readSpecWorkspace } from '../../harness/runtime/spec-workspace'
import { startBuild, withTurn } from '../../harness/runtime/start-build'
import { undoAgreement, type UndoPorts } from '../../harness/runtime/undo-service'
import { specInboxItems } from '../../inbox/adapters/spec-source'
import { beginReading, intentView, noteReading } from '../../specs/domain/intent-card'
import { closeSpec, markDelivered, newIntent, proposeIntent, stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { readSpecChain, writeSpecChain, writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, specHash } from '../../specs/runtime/spec-records'
import { code, settle } from '../__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { chain, disk, putIn, record, type Disk } from '../__fixtures__/disk'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

const PR = 'https://github.com/acme/shop/pull/7'
interface Builder {
  on: TestComputer; disk: Disk; env: BuildEnv; deps: ChainStartDeps
  /** The conversations whose turn was cut. */
  cut: string[]
  /** What its agents are doing, as the supervisor reads it, and whether something is being delivered. */
  facts: ConversationFacts; delivering: boolean
  ports: HandoverPorts
  /** One look of the app at its chains: the Specs it started. */
  pass(): Promise<number[]>
  launch(): Promise<string>
  start(spec: number): Promise<string>
}
let scratch: string, server: FakeCloud, ana: Builder, bea: Builder, others: Builder[]
const realHome = process.env.SPECRAILS_REGISTRY_HOME

function builder(name: string): Builder {
  const real = disk(scratch, name), cut: string[] = []
  let made = 0
  const env = (): BuildEnv => self.env
  const ports: HandoverPorts = { projects: () => [{ projectId: 'shop', env: env() }], interrupt: async conversation => { cut.push(conversation) }, changed: () => undefined, chainMoved: () => undefined }
  const on = testComputer(name, server, { lost: (_, item, computer) => lostTo(env(), item, computer, ports), taken: (_, item, computer) => takenOver(env(), item, computer, ports) })
  putIn(on, 'shop', real)
  const cutOut = (branch: string) => ({ worktreePath: path.join(real.home, 'worktrees', String(++made)), branch, baseSha: 'base', initialSha: 'base', integrationBranch: 'main' })
  const self: Builder = {
    on, disk: real, cut, ports, facts: { turnLive: false, held: 'no', workedMs: 0, endedMs: 0, spentUsd: null, turnsEnded: 0 }, delivering: false,
    env: {
      projectHome: real.projectHome, ticketStorePath: real.tickets, projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
      verification: { verify: vi.fn(), baseline: vi.fn(async () => { throw new Error('none') }), identify: vi.fn(async () => 'c1') },
      // Asked each time: closing Specrails makes another service.
      ownership: { builds: item => on.cloud.ownership('shop').builds(item), elsewhere: item => on.cloud.ownership('shop').elsewhere(item), abandoned: item => on.cloud.ownership('shop').abandoned!(item), claim: item => on.cloud.ownership('shop').claim(item), confirm: item => on.cloud.ownership('shop').confirm(item), publish: () => undefined, told: spec => on.cloud.ownership('shop').told!(spec), isAtIt: spec => on.cloud.ownership('shop').isAtIt!(spec) },
    },
    deps: {
      repositories: () => [{ id: real.repositories[0]!.id, name: 'shop', isPrimary: true }],
      prepare: vi.fn(async input => cutOut(input.branch ?? `own/${made}`)), remount: vi.fn(async input => cutOut(input.branch)), bringDelivered: vi.fn(async () => ({ baseSha: 'fork' })),
      head: vi.fn(async () => 'head'), setAside: vi.fn(async () => undefined), branchFor: vi.fn(async (_chain, used) => ['chain', 'chain-2', 'chain-3', 'chain-4'].find(branch => !used.has(branch))!), openConversation: vi.fn(({ id }) => `${name}-builds-${id}`),
    },
    async pass() {
      const started: number[] = []
      const chainPorts: ChainPorts = { projects: () => [{ projectId: 'shop', env: self.env }], start: async (_, env, chain, spec) => { const { change } = await startChainMember(env, chain, spec, self.deps); started.push(spec.id); return change }, changed: () => undefined, moved: () => undefined, now: () => new Date() }
      await superviseChains(chainPorts)
      return started
    },
    launch: () => code(withTurn(self.env, { chain: 'K1' }, () => launchChainByPerson(PERSON, self.env, 'K1'))),
    start: spec => code(startBuild(PERSON, self.env, spec, 'alone', self.deps, `${name}-alone-${spec}`)),
  }
  real.progress = spec => specProgress(spec, () => self.facts, { delivering: self.delivering, limitSpent: () => false })
  return self
}
/** Its rail ends: delivered, and then merged. */
function deliver({ env }: Builder, id: number, prUrl = PR): void { changeSpec(PERSON, env, id, (spec, at) => markDelivered(spec, { branch: readSpecWorkspace(env.projectHome, id)!.repositories[0]!.branch, prUrl, commit: `c0de${id}` }, at)); writeRailState(env, id, { started: true, finished: true, turnsSeen: 1, idleTurns: 0, told: {}, harnessFailures: 0, log: [] } as unknown as Parameters<typeof writeRailState>[2]) }
const merge = ({ env }: Builder, id: number): void => { changeSpec(PERSON, env, id, (spec, at) => closeSpec(spec, at)) }
const states = ({ env }: Builder): string[] => [1, 2, 3].map(id => loadSpec(env, id).record.state)
const chainOn = ({ disk: { projectHome } }: Builder) => readSpecChain(projectHome, 'K1')!
const inboxOf = ({ env }: Builder) => specInboxItems({ project: { id: 'shop', name: 'Shop' }, env, facts: null }, '2026-12-23T10:00:00.000Z')
const both = (): Promise<void> => settle(ana.on, bea.on)
/** The person's third computer, with the same project. */
async function third(): Promise<Builder> {
  const eva = builder('eva'), cloudId = ana.on.cloud.view().projects[0]!.id
  others.push(eva)
  await eva.on.signIn(); await letIn(ana.on, eva.on); await eva.on.cloud.open(cloudId, { projectId: 'shop' }); await settle(eva.on)
  return eva
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'building-')); server = startFakeCloud(); ana = builder('ana'); bea = builder('bea'); others = []
  for (const id of [1, 2, 3]) { ana.disk.ticket(id); writeSpecRecord(ana.disk.projectHome, record(id)) }
  writeSpecChain(ana.disk.projectHome, chain('K1', [1, 2]))
  await ana.on.signIn()
  const cloudId = await ana.on.cloud.share('shop', await ana.on.cloud.createProfile('Work'))
  await bea.on.signIn(); await letIn(ana.on, bea.on); await bea.on.cloud.open(cloudId, { projectId: 'shop' }); await both()
})
afterEach(() => { for (const { on } of [ana, bea, ...others]) on.cloud.stop(); vi.restoreAllMocks(); if (realHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = realHome; fs.rmSync(scratch, { recursive: true, force: true }) })

describe('a chain that one of the computers builds', () => {
  it('goes on there, one Spec after another, and the other only sees it', async () => {
    expect(await ana.launch()).toBe('ok'); await both()
    expect([await bea.pass(), await ana.pass()]).toEqual([[], [1]]); await both()
    expect([states(bea), chainOn(bea).state, readSpecWorkspace(bea.disk.projectHome, 1)]).toEqual([['building', 'saved', 'saved'], 'running', undefined])
    expect([await bea.launch(), await bea.start(1), await bea.start(2), await bea.pass()]).toEqual(['built-elsewhere', 'built-elsewhere', 'built-elsewhere', []])
    expect(() => changeSpec(PERSON, bea.env, 1, spec => spec)).toThrow('ana')
    // Its next one needs no connection.
    deliver(ana, 1); merge(ana, 1); server.offline = true
    expect(await ana.pass()).toEqual([2])
    server.offline = false; await both()
    deliver(ana, 2); merge(ana, 2); await ana.pass(); await both()
    expect([states(bea), chainOn(bea).state, await bea.start(3)]).toEqual([['closed', 'closed', 'saved'], 'done', 'ok'])
  })
  it('is launched by one of the two, when both want to', async () => {
    const answers = await Promise.all([ana.launch(), bea.launch()]); await both()
    expect(answers.sort()).toEqual(['built-elsewhere', 'ok'])
    expect([...await ana.pass(), ...await bea.pass()]).toEqual([1]); await both()
    expect([states(ana), states(bea)]).toEqual([['building', 'saved', 'saved'], ['building', 'saved', 'saved']])
  })
  it('waits while the server asks to be left alone, and goes on by itself once that is over', async () => {
    await ana.launch(); await ana.pass(); await both()
    // Added just now: its turn has to be asked for.
    updateChain(ana.env, 'K1', { specs: [1, 3, 2] }); deliver(ana, 1); merge(ana, 1)
    server.failNext('slow', { retryInMs: 60_000 })
    expect([await ana.pass(), await ana.pass(), await code(ana.env.ownership!.claim({ spec: 3 }))]).toEqual([[], [], 'cloud-slow-down'])
    expect([chainOn(ana).state, chainOn(ana).heldReason, states(ana)]).toEqual(['running', undefined, ['closed', 'saved', 'saved']])
    ana.on.clock += 61_000
    expect([await ana.pass(), states(ana)]).toEqual([[3], ['closed', 'saved', 'building']])
  })
  it('does not start a Spec that has just been added to it and the other started by itself', async () => {
    await ana.launch(); await ana.pass(); await both()
    expect(await bea.start(3)).toBe('ok'); updateChain(ana.env, 'K1', { specs: [1, 3, 2] }); await both()
    deliver(ana, 1); merge(ana, 1)
    expect(await ana.pass()).toEqual([]); await both()
    expect([states(ana), states(bea), bea.cut, bea.env.ownership!.builds({ spec: 3 })]).toEqual([['closed', 'saved', 'building'], ['closed', 'saved', 'building'], [], true])
  })
})

it('a Spec whose start was taken back is of nobody, and the other computer goes on with it', async () => {
  // They have just agreed to it, here.
  changeSpec(PERSON, ana.env, 3, (spec, at) => ({ ...spec, agreed: { at, via: 'app', then: 'alone' } }))
  expect(await ana.start(3)).toBe('ok'); await both()
  expect([states(bea)[2], bea.env.ownership!.elsewhere({ spec: 3 })]).toEqual(['building', 'ana'])
  const ports = {
    projectId: 'shop', commits: async () => ({ made: false, loose: false }), leftovers: async () => [], did: () => [], setAside: async () => undefined, stopProcesses: async () => undefined, standing: async () => 'checkout', remove: async () => undefined,
    unqueue: () => undefined, leave: async () => undefined, idle: async () => undefined, missionOf: () => undefined, putAway: () => undefined, goOn: () => undefined, changed: () => undefined, chainMoved: () => undefined,
  } satisfies UndoPorts
  await undoAgreement(PERSON, ana.env, 3, ports); await both()
  expect([states(ana)[2], states(bea)[2], bea.env.ownership!.elsewhere({ spec: 3 })]).toEqual(['intent', 'intent', null])
  expect(() => changeSpec(PERSON, bea.env, 3, spec => ({ ...spec, outcome: 'Another one.' }))).not.toThrow()
})

describe('a chain that the other computer takes', () => {
  beforeEach(async () => { await ana.launch(); await ana.pass(); await both() })

  it('stops there with its checkout kept, and is built here from a new one once the person launches it', async () => {
    const before = readSpecWorkspace(ana.disk.projectHome, 1)
    await expect(bea.on.cloud.takeOver('shop', { spec: 1 })).rejects.toMatchObject({ code: 'more_comes', details: ['ana'], comes: [{ spec: 1, title: 'Spec 1', chain: { id: 'K1', name: chainOn(ana).name } }] }); await both()
    expect([ana.cut, states(ana), chainOn(bea).state]).toEqual([[], ['building', 'saved', 'saved'], 'running'])
    await bea.on.cloud.takeOver('shop', { chain: 'K1' }); await both()
    expect([ana.cut, readSpecWorkspace(ana.disk.projectHome, 1), await ana.pass(), await ana.start(1)]).toEqual([['ana-builds-1'], { ...before, left: true }, [], 'built-elsewhere'])
    for (const { state, heldReason } of [chainOn(ana), chainOn(bea)]) expect([state, heldReason]).toEqual(['held', 'Taken over from ana. What it had not delivered stays on that computer.'])
    expect([states(ana), states(bea), await bea.pass()]).toEqual([['stopped', 'saved', 'saved'], ['stopped', 'saved', 'saved'], []])
    expect([await bea.launch(), await bea.start(1)]).toEqual(['ok', 'ok']); await both()
    expect([states(ana), chainOn(ana).state, bea.cut]).toEqual([['building', 'saved', 'saved'], 'running', []])
    // And back again: its old checkout is brought to what was delivered meanwhile.
    deliver(bea, 1); await both(); await ana.on.cloud.takeOver('shop', { chain: 'K1' }); await both()
    expect([bea.cut, await ana.start(1), vi.mocked(ana.deps.bringDelivered!).mock.calls.length]).toEqual([['bea-alone-1'], 'ok', 1])
  })
  it('stops there also when it was closed meanwhile, and what is taken half-way is finished', async () => {
    server.failNext('after', { path: /takeover/ })
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
    bea.on.restart(); await bea.on.cloud.sync(); ana.on.restart(); ana.disk.restart(); await both()
    expect([ana.cut, states(bea), chainOn(bea).state, bea.env.ownership!.builds({ spec: 2 }), ana.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual([['ana-builds-1'], ['stopped', 'saved', 'saved'], 'held', true, 'bea'])
  })
  it('does not disturb there what it has taken back, while only the chain is lost', async () => {
    await bea.on.cloud.takeOver('shop', { chain: 'K1' }); await both(); await ana.on.cloud.takeOver('shop', { chain: 'K1' }); await both()
    ana.cut.length = 0; server.failNext('after', { path: /takeover/ })
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline'); await ana.on.cloud.sync()
    expect([ana.env.ownership!.elsewhere({ chain: 'K1' }), ana.env.ownership!.builds({ spec: 1 }), ana.cut]).toEqual(['bea', true, []])
  })
  it('does not go on after an earlier Spec that is not merged yet', async () => {
    deliver(ana, 1); await both(); await bea.on.cloud.takeOver('shop', { chain: 'K1' }); await both()
    expect(await bea.launch()).toBe('earlier-work-elsewhere')
    merge(bea, 1); await both()
    expect([await bea.launch(), await bea.pass()]).toEqual(['ok', [2]])
  })
})

describe('a chain that comes back to the computer that began it', () => {
  it('never adds to a part that is merged already: each part has its own checkout, branch and pull request', async () => {
    updateChain(ana.env, 'K1', { specs: [1, 2, 3] }); await ana.launch(); await ana.pass(); deliver(ana, 1); merge(ana, 1); await ana.pass(); await both()
    const begun = readSpecWorkspace(ana.disk.projectHome, 2)!
    // Bea takes it with the second one half-way, and starts that one again.
    await bea.on.cloud.takeOver('shop', { chain: 'K1' }); await both()
    expect([await bea.launch(), await bea.start(2)]).toEqual(['ok', 'ok'])
    const branchOf = ({ disk: { projectHome } }: Builder, id: number): string => readSpecWorkspace(projectHome, id)!.repositories[0]!.branch
    const opens = ({ env }: Builder, id: number): unknown => sharedDelivery(env, loadSpec(env, id).record)!.pullRequests
    expect([branchOf(ana, 1), opens(bea, 2)]).toEqual(['chain', []])
    deliver(bea, 2, 'https://github.com/acme/shop/pull/8'); merge(bea, 2); await both()
    // Ana takes it back: the checkout it had is from before the second one.
    await ana.on.cloud.takeOver('shop', { chain: 'K1' }); await both(); vi.mocked(ana.deps.prepare).mockClear()
    expect([await ana.launch(), await ana.pass()]).toEqual(['ok', [3]])
    expect([branchOf(ana, 3), opens(ana, 3), vi.mocked(ana.deps.prepare).mock.calls.length]).toEqual(['chain-2', [], 1])
    expect(readSpecWorkspace(ana.disk.projectHome, 2)).toEqual({ ...begun, left: true })
  })
})

describe('a chain that is taken with a Spec that somebody builds by itself', () => {
  const problems = (...builders: Builder[]) => builders.flatMap(({ on }) => on.cloud.view().profiles.flatMap(({ sync }) => sync.problem ?? []))
  const why = 'Taken over from ana. What it had not delivered stays on that computer.'
  // Ana builds the chain, and #3, that bea had started, is in it.
  beforeEach(async () => { await ana.launch(); await ana.pass(); await both(); await bea.start(3); updateChain(ana.env, 'K1', { specs: [1, 3, 2] }); await both() })

  it('leaves alone the one of a third computer, and is finished at once', async () => {
    const eva = await third(), all = () => settle(eva.on, ana.on, bea.on)
    expect(await code(eva.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('ok'); await all()
    expect([problems(ana, bea, eva), chainOn(eva).state, chainOn(eva).heldReason, eva.env.ownership!.builds({ chain: 'K1' })]).toEqual([[], 'held', why, true])
    expect([ana, bea, eva].map(states)).toEqual(Array(3).fill(['stopped', 'saved', 'building']))
    expect([ana.cut, bea.cut, eva.env.ownership!.elsewhere({ spec: 3 }), bea.env.ownership!.builds({ spec: 3 })]).toEqual([['ana-builds-1'], [], 'bea', true])
    // It cannot be launched until that one is over.
    expect(await eva.launch()).toBe('built-elsewhere')
    deliver(bea, 3); merge(bea, 3); await all()
    expect(await eva.launch()).toBe('ok')
  })
  it('goes on with the one that the computer that takes it was building', async () => {
    const own = readSpecWorkspace(bea.disk.projectHome, 3)
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('ok'); await both()
    expect([problems(ana, bea), states(ana), states(bea), chainOn(bea).state, chainOn(bea).heldReason]).toEqual([[], ['stopped', 'saved', 'building'], ['stopped', 'saved', 'building'], 'held', why])
    expect([bea.cut, readSpecWorkspace(bea.disk.projectHome, 3), ana.cut]).toEqual([[], own, ['ana-builds-1']])
  })
  it.each([1, 2, 3])('goes on with it too when the taking is cut at its request %i and finished at the next start', async cut => {
    let asked = 0
    bea.on.before = request => { if (/takeover/.test(request) && ++asked === cut) server.failNext('after', { path: /takeover/ }) }
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
    // What is taken and not in order yet goes on nowhere; its own does.
    expect([asked, bea.env.ownership!.builds({ chain: 'K1' }), bea.env.ownership!.builds({ spec: 1 }), bea.env.ownership!.builds({ spec: 3 }), await bea.pass()]).toEqual([cut, false, false, true, []])
    bea.on.before = null; bea.on.restart(); bea.disk.restart(); await both()
    expect([problems(ana, bea), states(ana), states(bea), chainOn(bea).state, chainOn(bea).heldReason, bea.cut, ana.cut]).toEqual([[], ['stopped', 'saved', 'building'], ['stopped', 'saved', 'building'], 'held', why, [], ['ana-builds-1']])
    expect([1, 2, 3].map(spec => bea.env.ownership!.builds({ spec }))).toEqual([true, true, true])
  })
  it('does not stop again what the person started here before it was finished', async () => {
    const { chainMoved } = bea.ports
    bea.ports.chainMoved = () => { throw new Error('nobody could be told') }
    expect([await code(bea.on.cloud.takeOver('shop', { chain: 'K1' })), states(bea)]).toEqual(['cloud-not-ready', ['stopped', 'saved', 'building']])
    bea.ports.chainMoved = chainMoved
    expect(await bea.start(1)).toBe('ok'); bea.on.clock += 61_000; await both()
    expect([problems(bea), states(bea), chainOn(bea).state, readSpecWorkspace(bea.disk.projectHome, 1)?.left, bea.env.ownership!.builds({ chain: 'K1' })]).toEqual([[], ['building', 'saved', 'building'], 'held', undefined, true])
  })
  it('waits to be put in order when this computer is no longer signed in by then', async () => {
    let taken = 0
    bea.on.before = async request => {
      if (/takeover/.test(request)) taken++
      if (taken < 3 || !/changes/.test(request)) return
      // All of it is taken, and just then the server says that it does not know this computer.
      bea.on.before = null
      const device = server.data.devices.get(bea.on.identity.read()!.device.id)!, { token } = device
      device.token = null; await bea.on.cloud.sync(); device.token = token
    }
    expect([await code(bea.on.cloud.takeOver('shop', { chain: 'K1' })), taken, chainOn(bea).state]).toEqual(['signed_out', 3, 'running'])
    await bea.on.signIn(); bea.on.clock += 61_000; await both()
    expect([problems(bea), states(bea), chainOn(bea).state, bea.env.ownership!.builds({ spec: 1 })]).toEqual([[], ['stopped', 'saved', 'building'], 'held', true])
  })
})

describe('a Spec that the person was taking when they signed out', () => {
  it('waits, alone or with its chain: nothing of it starts here by itself', async () => {
    expect(await ana.launch()).toBe('ok'); await ana.pass(); deliver(ana, 1); merge(ana, 1); await both()
    // It is this computer's already, and what is left is to put it in order.
    bea.on.before = async request => { if (/takeover/.test(request)) bea.on.before = async () => { server.offline = true } }
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
    bea.on.before = null; await bea.on.cloud.signOut(true)
    expect([await bea.pass(), chainOn(bea).state, bea.env.ownership!.builds({ chain: 'K1' }), bea.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual([[], 'running', false, null])
    // Until they start it here themselves.
    expect([await bea.start(2), bea.env.ownership!.builds({ spec: 2 })]).toEqual(['ok', true])
  })
  it('is built here from the moment they start it, and signing in again does not stop it', async () => {
    await ana.start(3); await both()
    server.failNext('after', { path: /takeover/ })
    expect(await code(bea.on.cloud.takeOver('shop', { spec: 3 }))).toBe('cloud-offline')
    server.offline = true; await bea.on.cloud.signOut(true)
    expect(await bea.start(3)).toBe('ok')
    server.offline = false; await bea.on.signIn(); await letIn(ana.on, bea.on); await both()
    expect([states(ana), states(bea), bea.cut, readSpecWorkspace(bea.disk.projectHome, 3)?.left, bea.env.ownership!.builds({ spec: 3 }), ana.cut]).toEqual([['saved', 'saved', 'building'], ['saved', 'saved', 'building'], [], undefined, true, ['ana-alone-3']])
  })
})

it('a chain launched while signed out leaves nothing being built that nobody builds, when the person was taking it', async () => {
  await ana.launch(); await ana.pass(); await both()
  let asked = 0
  bea.on.before = request => { if (/takeover/.test(request)) asked++; else if (asked === 3) server.offline = true }
  expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
  bea.on.before = null; await bea.on.cloud.signOut(true)
  expect([await bea.launch(), await bea.pass(), bea.env.ownership!.builds({ chain: 'K1' }), bea.env.ownership!.builds({ spec: 1 })]).toEqual(['ok', [], true, false])
  server.offline = false; await bea.on.signIn(); await letIn(ana.on, bea.on); await both()
  expect([states(ana), states(bea), chainOn(bea).state, ana.cut, [1, 2].map(spec => bea.env.ownership!.builds({ spec }))]).toEqual([['stopped', 'saved', 'saved'], ['stopped', 'saved', 'saved'], 'running', ['ana-builds-1'], [true, true]])
  expect([await bea.start(1), states(bea)[0]]).toEqual(['ok', 'building'])
})
it('a chain launched while signed out is still of this computer once it is signed in, also before its first Spec', async () => {
  await bea.on.cloud.signOut(false)
  expect(await bea.launch()).toBe('ok')
  await bea.on.signIn(); await letIn(ana.on, bea.on); await both()
  expect([chainOn(ana).state, bea.env.ownership!.builds({ chain: 'K1' }), ana.env.ownership!.elsewhere({ spec: 2 }), await ana.pass(), await bea.pass()]).toEqual(['running', true, 'bea', [], [1]])
})

describe('a project that goes on only on this computer', () => {
  it.each([2, 3])('keeps being built here what was started here meanwhile, once it is opened again: cut at request %i of taking it', async cut => {
    await ana.launch(); await ana.pass(); await both()
    let asked = 0
    bea.on.before = request => { if (/takeover/.test(request) && ++asked === cut) server.failNext('after', { path: /takeover/ }) }
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
    bea.on.before = null
    const { id } = bea.on.cloud.view().projects[0]!
    server.offline = true; await bea.on.cloud.leave(id); server.offline = false
    expect(await bea.start(1)).toBe('ok')
    await bea.on.cloud.open(id, { projectId: 'shop' }); await both()
    expect([states(ana), states(bea), chainOn(bea).state, readSpecWorkspace(bea.disk.projectHome, 1)?.left, bea.cut, ana.cut]).toEqual([['building', 'saved', 'saved'], ['building', 'saved', 'saved'], 'held', undefined, [], ['ana-builds-1']])
    expect([1, 2].map(spec => bea.env.ownership!.builds({ spec }))).toEqual([true, true])
  })
  it('the same with one that nobody had begun, and whose turn the other computer gave back', async () => {
    await ana.launch(); await both()
    server.failNext('after', { path: /takeover/ })
    expect(await code(bea.on.cloud.takeOver('shop', { chain: 'K1' }))).toBe('cloud-offline')
    const { id } = bea.on.cloud.view().projects[0]!
    server.offline = true; await bea.on.cloud.leave(id); server.offline = false; await settle(ana.on)
    expect(await bea.start(1)).toBe('ok')
    await bea.on.cloud.open(id, { projectId: 'shop' }); await both()
    expect([states(ana), states(bea), chainOn(bea).state, bea.cut, bea.env.ownership!.builds({ spec: 1 }), bea.env.ownership!.builds({ chain: 'K1' })]).toEqual([['building', 'saved', 'saved'], ['building', 'saved', 'saved'], 'held', [], true, true])
  })
  it('the same with a Spec that is in no chain', async () => {
    await ana.start(3); await both()
    server.failNext('after', { path: /takeover/ })
    expect(await code(bea.on.cloud.takeOver('shop', { spec: 3 }))).toBe('cloud-offline')
    const { id } = bea.on.cloud.view().projects[0]!
    server.offline = true; await bea.on.cloud.leave(id); server.offline = false
    expect(await bea.start(3)).toBe('ok')
    await bea.on.cloud.open(id, { projectId: 'shop' }); await both()
    expect([states(ana), states(bea), readSpecWorkspace(bea.disk.projectHome, 3)?.left, bea.env.ownership!.builds({ spec: 3 }), bea.cut, ana.cut]).toEqual([['saved', 'saved', 'building'], ['saved', 'saved', 'building'], undefined, true, [], ['ana-alone-3']])
  })
  it.each(['leaves it', 'is told that it was removed', 'is told that its profile was deleted', 'signs in with another account'])('does not start by itself the next Spec of a chain that another one builds, when this computer %s', async how => {
    await ana.launch(); await ana.pass(); deliver(ana, 1); merge(ana, 1); await both()
    const { id, profileId } = bea.on.cloud.view().projects[0]!
    if (how === 'leaves it') await bea.on.cloud.leave(id)
    else if (how.includes('account')) { await bea.on.cloud.signOut(true); server.invited.add('eva'); await bea.on.signIn('eva') }
    else { await (how.includes('profile') ? ana.on.cloud.deleteProfile(profileId) : ana.on.cloud.remove(id)); await bea.on.cloud.sync() }
    expect([await bea.pass(), states(bea), chainOn(bea).state, chainOn(bea).heldReason]).toEqual([[], ['closed', 'saved', 'saved'], 'held', expect.stringMatching(/^(ana was building it|It was not being built here) when this project went on only on this computer\./)])
    // Where it was being built it goes on, and here when the person says so.
    expect([await ana.pass(), chainOn(ana).state, await bea.launch(), await bea.pass()]).toEqual([[2], 'running', 'ok', [2]])
  })
  it('stops what was taken there and is over before it is only of this computer, all in one step', async () => {
    await ana.start(3); await ana.launch(); await ana.pass(); await both()
    // Ana hears of both as it leaves.
    await bea.on.cloud.takeOver('shop', { spec: 3 }); await bea.on.cloud.takeOver('shop', { chain: 'K1' })
    await bea.start(3); deliver(bea, 3); merge(bea, 3); await bea.on.cloud.sync()
    expect([ana.cut, states(ana)]).toEqual([[], ['building', 'saved', 'building']])
    await ana.on.cloud.leave(ana.on.cloud.view().projects[0]!.id)
    expect([[...ana.cut].sort(), states(ana), chainOn(ana).state, await ana.pass()]).toEqual([['ana-alone-3', 'ana-builds-1'], ['stopped', 'saved', 'closed'], 'held', []])
  })
  it.each(['leaves it', 'is told that it was removed', 'signs in with another account'])('has nothing being built by nobody when this computer %s: the one that builds it goes on', async how => {
    await ana.start(3); await both()
    const { id, profileId } = bea.on.cloud.view().projects[0]!, reason = (): string | undefined => loadSpec(bea.env, 3).record.stop?.reason
    if (how === 'leaves it') await bea.on.cloud.leave(id)
    else if (how.includes('account')) { await bea.on.cloud.signOut(true); server.invited.add('eva'); await bea.on.signIn('eva') }
    else { await ana.on.cloud.remove(id); await bea.on.cloud.sync() }
    expect([states(bea), reason(), states(ana)]).toEqual([['saved', 'saved', 'stopped'], expect.stringMatching(/^(ana was building it|It was not being built here) when this project went on only on this computer\. Start it to build it here\.$/), ['saved', 'saved', 'building']])
    if (how !== 'leaves it') return
    // With another name it is another project once it is shared again: it holds what is stopped, and the one that builds keeps its own.
    const shop = bea.on.projects.get('shop')!
    bea.on.projects.set('shop', new Proxy(shop, { get: (files, key) => key === 'name' ? 'Notes' : files[key as keyof typeof shop] }))
    await bea.on.cloud.share('shop', profileId); await both()
    expect(ana.on.cloud.view().projects.map(({ projectId }) => projectId).sort()).toEqual([null, 'shop'])
    expect([states(bea)[2], reason(), states(ana)[2], ana.env.ownership!.builds({ spec: 3 }), ana.cut]).toEqual(['stopped', expect.stringContaining('ana'), 'building', true, []])
    expect([await bea.start(3), states(bea)[2], states(ana)[2]]).toEqual(['ok', 'building', 'building'])
  })
  it.each(['opened again', 'shared again, which is the same'])('shows again what the other one builds, with nothing to settle, once it is %s', async how => {
    await ana.launch(); await ana.pass(); await ana.start(3); await both()
    const { id, profileId } = bea.on.cloud.view().projects[0]!
    await bea.on.cloud.leave(id)
    expect([states(bea), chainOn(bea).state]).toEqual([['stopped', 'saved', 'stopped'], 'held'])
    if (how === 'opened again') await bea.on.cloud.open(id, { projectId: 'shop' }); else expect(await bea.on.cloud.share('shop', profileId)).toBe(id)
    await both()
    for (const who of [ana, bea]) expect([states(who), chainOn(who), who.on.cloud.view().conflicts, who.cut]).toEqual([['building', 'saved', 'building'], expect.objectContaining({ state: 'running' }), [], []])
    expect([chainOn(bea).heldReason, bea.env.ownership!.elsewhere({ spec: 3 }), bea.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual([undefined, 'ana', 'ana'])
  })
  it('tells what the person changed there meanwhile, and not that it waited', async () => {
    await ana.start(3); await both()
    const { id } = bea.on.cloud.view().projects[0]!
    await bea.on.cloud.leave(id)
    changeSpec(PERSON, bea.env, 3, record => ({ ...record, title: 'A shorter title' })); deliver(ana, 3)
    await bea.on.cloud.open(id, { projectId: 'shop' }); await both()
    expect([states(ana)[2], states(bea)[2], bea.on.cloud.view().conflicts.map(({ path, other }) => [path.join('/'), other])]).toEqual(['delivered', 'delivered', [['record/title', 'A shorter title']]])
  })
  it('goes on with the chain that this computer was building', async () => {
    await ana.launch(); await ana.pass(); deliver(ana, 1); merge(ana, 1); await both()
    await ana.on.cloud.leave(ana.on.cloud.view().projects[0]!.id)
    expect([chainOn(ana).state, await ana.pass()]).toEqual(['running', [2]])
  })
})

/** The server decides who has a turn, and it may say anything: only what somebody asked for on this computer starts something on it. */
describe('a turn that this computer did not ask for', () => {
  const profile = () => [...server.data.profiles.values()][0]!, deviceOf = ({ on }: Builder): string => on.identity.read()!.device.id
  const idOf = (name: string): string => (ana.on.db.prepare('SELECT record_id AS id FROM cloud_documents WHERE name LIKE ?').get(`%/${name}`) as { id: string }).id
  const holderOf = (name: string): string | null => profile().claims.get(idOf(name))?.device ?? null
  const asked = ({ on }: Builder, name: string): number | null | undefined => (on.db.prepare('SELECT asked FROM cloud_claims WHERE id = ?').get(idOf(name)) as { asked: number | null } | undefined)?.asked
  /** The server says so, whatever was asked of it. */
  function says(holder: string | null, ...names: string[]): void {
    const there = profile()
    for (const name of names) { const id = idOf(name), claim = there.claims.get(id); there.claims.set(id, { id, device: holder, epoch: (claim?.epoch ?? 0) + (holder ? 1 : 0), seq: ++there.seq }) }
    there.history.set(there.seq, there.tag = there.seq.toString(16).padStart(16, 'f'))
  }
  /** The server does not know the token of that computer any more. */
  async function putOut({ on }: Builder): Promise<void> { server.data.devices.get(on.identity.read()!.device.id)!.token = null; await on.cloud.sync(); expect(on.cloud.view().session).toBe('out') }
  const rails = async ({ env }: Builder): Promise<string[]> => {
    const said: string[] = []
    await superviseRails({ projects: () => [{ projectId: 'shop', env }], conversation: () => ({ turnLive: false, held: 'no', workedMs: 0, endedMs: 0, spentUsd: null, turnsEnded: 0 }), say: (_, text) => { said.push(text) }, note: () => undefined, interrupt: async () => undefined, ci: async () => ({ state: 'pending' }), capacity: () => 3, pullRequest: async () => 'open', changed: () => undefined, moved: () => undefined, delivering: () => false, now: () => new Date() })
    return said
  }
  /** Ana's chain, with its first Spec merged and the second one to be started. */
  async function betweenTwo(): Promise<void> { await ana.launch(); await ana.pass(); deliver(ana, 1); merge(ana, 1); await both() }

  it('starts nothing, is not shown as this computer\'s, and is given back', async () => {
    await ana.start(3); await betweenTwo()
    says(deviceOf(bea), 'chain/K1', 'spec/2', 'spec/3')
    const builds: boolean[] = [], view = bea.on.cloud.view
    // Also while it has them, before they are given back.
    bea.on.before = async request => { if (!/release/.test(request)) return; builds.push(...[{ chain: 'K1' }, { spec: 2 }, { spec: 3 }].map(item => bea.env.ownership!.builds(item)), view().builds.some(({ computer }) => computer.here), (await bea.pass()).length > 0, (await rails(bea)).length > 0) }
    await bea.on.cloud.sync(); bea.on.before = null
    expect([builds.length, builds.some(Boolean)]).toEqual([18, false])
    expect([await bea.pass(), await rails(bea), ['chain/K1', 'spec/2', 'spec/3'].map(holderOf), bea.cut]).toEqual([[], [], [null, null, null], []])
  })
  it('is asked for when the person launches it here', async () => {
    await betweenTwo(); says(deviceOf(bea), 'chain/K1', 'spec/2'); bea.on.before = request => { if (/release/.test(request)) server.failNext('before', { path: /release/ }) }
    await bea.on.cloud.sync(); bea.on.before = null
    expect([await bea.pass(), await bea.launch(), await bea.pass()]).toEqual([[], 'ok', [2]])
  })
  it.each(['before the first Spec', 'between two of them'])('nor does a chain that another computer builds go on here because the server says that nobody has it, %s', async when => {
    if (when.startsWith('before')) { await ana.launch(); await both() } else await betweenTwo()
    says(null, 'chain/K1', 'spec/1', 'spec/2'); await bea.on.cloud.sync()
    expect([bea.env.ownership!.builds({ chain: 'K1' }), await bea.pass()]).toEqual([false, []])
    // And then it says that it does not know this computer: signed out, each one goes on with its own.
    await putOut(bea)
    expect([chainOn(bea).state, bea.env.ownership!.builds({ chain: 'K1' }), await bea.pass(), states(bea).includes('building')]).toEqual(['running', false, [], false])
    // The person can still launch it here.
    expect([await bea.launch(), (await bea.pass()).length]).toEqual(['ok', 1])
  })
  it('nor with a Spec of that chain that is built here by itself', async () => {
    await ana.launch(); await ana.pass(); await both(); await bea.start(3); updateChain(ana.env, 'K1', { specs: [1, 3, 2] }); await both()
    deliver(ana, 1); merge(ana, 1); deliver(bea, 3); await both()
    says(null, 'chain/K1', 'spec/2'); await bea.on.cloud.sync(); merge(bea, 3)
    expect([await bea.pass(), holderOf('chain/K1'), bea.env.ownership!.builds({ spec: 3 })]).toEqual([[], null, true])
    await putOut(bea)
    expect([await bea.pass(), chainOn(bea).state]).toEqual([[], 'running'])
    // Out of the cloud, that chain waits for the person instead.
    await bea.on.signIn(); await letIn(ana.on, bea.on); says(null, 'chain/K1', 'spec/2'); await bea.on.cloud.sync(); await bea.on.cloud.leave(bea.on.cloud.view().projects[0]!.id)
    expect([chainOn(bea).state, await bea.pass()]).toEqual(['held', []])
  })
  it('a chain that nobody launched does not begin where only its delivered Spec is watched', async () => {
    await ana.start(1); deliver(ana, 1); await ana.on.cloud.sync()
    says(null, 'chain/K1', 'spec/1'); await bea.on.cloud.sync()
    // Its pull request is watched by whoever sees it first.
    expect([chainOn(bea).state, states(bea)[0], holderOf('spec/1') === deviceOf(bea), holderOf('chain/K1')]).toEqual(['draft', 'delivered', true, null])
    merge(bea, 1)
    expect([await bea.pass(), chainOn(bea).state]).toEqual([[], 'draft'])
  })
  it.each(['launched', 'half-way'])('a server that goes back to a copy leaves a running chain where it was, also when the other one asks first: %s', async when => {
    const copy = structuredClone(server.data)
    // Bea builds alone a Spec that ana puts in the chain meanwhile.
    expect([await ana.launch(), await bea.start(3)]).toEqual(['ok', 'ok']); updateChain(ana.env, 'K1', { specs: [1, 3, 2] }); if (when === 'half-way') { await ana.pass(); deliver(ana, 1); merge(ana, 1) }
    await both(); Object.assign(server.data, copy)
    await bea.on.cloud.sync()
    expect([bea.env.ownership!.builds({ chain: 'K1' }), await bea.pass(), chainOn(bea).state, holderOf('chain/K1')]).toEqual([false, [], 'running', null])
    await both()
    expect([ana.cut, ana.on.lost, ana.env.ownership!.builds({ chain: 'K1' }), bea.env.ownership!.elsewhere({ chain: 'K1' }), chainOn(ana).state]).toEqual([[], [], true, 'ana', 'running'])
    if (when === 'launched') return expect(await ana.pass()).toEqual([1])
    deliver(bea, 3); merge(bea, 3); await both()
    expect([await ana.pass(), await bea.pass()]).toEqual([[2], []])
  })
  it('is written down before each request leaves, so a lost answer and a restart change nothing', async () => {
    const marks: Array<number | null | undefined> = []
    ana.on.before = request => { if (/acquire/.test(request)) marks.push(asked(ana, decodeURIComponent(request).includes(idOf('chain/K1')) ? 'chain/K1' : 'spec/3')) }
    expect(await ana.start(3)).toBe('ok'); await ana.launch(); ana.on.before = null; await both()
    // The answer to the take-over does not come, and the app is closed.
    bea.on.before = request => { if (/takeover/.test(request)) { marks.push(asked(bea, 'spec/3')); server.failNext('after', { path: /takeover/ }) } }
    expect(await code(bea.on.cloud.takeOver('shop', { spec: 3 }))).toBe('cloud-offline')
    bea.on.before = null; expect(marks[0]).toBe(1); expect([...new Set(marks)]).toEqual([1])
    bea.on.restart(); bea.disk.restart(); ana.on.restart(); ana.disk.restart(); await both()
    expect([bea.env.ownership!.builds({ spec: 3 }), ana.env.ownership!.builds({ chain: 'K1' }), await ana.pass()]).toEqual([true, true, [1]])
  })
  it('does not count for a start that failed: with its answer lost, the turn is given back', async () => {
    server.failNext('after', { path: /acquire/ })
    expect([await bea.launch(), chainOn(bea).state, asked(bea, 'chain/K1')]).toEqual(['cloud-offline', 'draft', 0])
    await both()
    expect([holderOf('chain/K1'), await ana.launch(), await ana.pass()]).toEqual([null, 'ok', [1]]); await both()
    // Nor for later, if the server brings it up again.
    says(deviceOf(bea), 'chain/K1', 'spec/2'); await bea.on.cloud.sync()
    expect(await bea.pass()).toEqual([])
  })
  it('counts for what was held before it began to be written down, and for nothing else', async () => {
    await ana.launch(); await ana.pass(); await both()
    for (const { on } of [ana, bea]) { on.db.exec('UPDATE cloud_claims SET asked = NULL'); on.restart() }
    expect([ana.env.ownership!.builds({ chain: 'K1' }), ana.env.ownership!.builds({ spec: 1 }), bea.env.ownership!.builds({ chain: 'K1' })]).toEqual([true, true, false])
    deliver(ana, 1); merge(ana, 1); says(deviceOf(bea), 'chain/K1', 'spec/2'); await bea.on.cloud.sync()
    expect(await bea.pass()).toEqual([])
    const back = profile(), id = idOf('chain/K1'); back.claims.delete(id); back.claims.delete(idOf('spec/2')); says(deviceOf(ana), 'chain/K1', 'spec/2'); await both()
    expect([await ana.pass(), ana.cut]).toEqual([[2], []])
  })
  it('does not count for what the version without marks was giving back', async () => {
    await betweenTwo()
    bea.on.db.prepare('UPDATE cloud_claims SET asked = NULL, leaving = 1, device_id = ? WHERE id = ?').run(deviceOf(bea), idOf('chain/K1')); bea.on.restart()
    says(null, 'chain/K1', 'spec/2'); await bea.on.cloud.sync()
    expect([await bea.pass(), holderOf('chain/K1'), chainOn(bea).state]).toEqual([[], null, 'running'])
  })
  it('counts too for what was started here without being signed in, by that version or by this one', async () => {
    await bea.on.cloud.signOut(false); expect([await bea.launch(), await bea.pass()]).toEqual(['ok', [1]])
    bea.on.db.exec('UPDATE cloud_claims SET asked = NULL')
    await bea.on.signIn(); await letIn(ana.on, bea.on); await both()
    expect([bea.env.ownership!.builds({ chain: 'K1' }), ana.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual([true, 'bea'])
    // The first Spec of a chain, started by itself, puts the chain under way also without a connection.
    writeSpecChain(ana.disk.projectHome, chain('K2', [3])); await both()
    await ana.on.cloud.signOut(false); expect([await ana.start(3), await ana.pass(), readSpecChain(ana.disk.projectHome, 'K2')!.state]).toEqual(['ok', [], 'running'])
    await ana.on.signIn(); await letIn(bea.on, ana.on); await both()
    expect([ana.env.ownership!.builds({ chain: 'K2' }), bea.env.ownership!.elsewhere({ chain: 'K2' })]).toEqual([true, 'ana'])
  })
  it('counts too for a chain that went on here while the project was only on this computer', async () => {
    const { id } = bea.on.cloud.view().projects[0]!
    await bea.on.cloud.leave(id); expect([await bea.launch(), await bea.pass()]).toEqual(['ok', [1]])
    await bea.on.cloud.open(id, { projectId: 'shop' }); await both()
    expect([chainOn(bea).state, bea.env.ownership!.builds({ chain: 'K1' }), ana.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual(['running', true, 'bea'])
    deliver(bea, 1); merge(bea, 1)
    expect(await bea.pass()).toEqual([2])
  })
  it('goes with this computer when it signs in again, and is not made up for who it was before', async () => {
    await ana.launch(); await ana.pass(); await both()
    const [anaBefore, beaBefore] = [ana, bea].map(deviceOf)
    for (const who of [ana, bea]) { await who.on.cloud.signOut(true); await who.on.signIn(); await letIn(who === ana ? bea.on : ana.on, who.on) }
    await both()
    expect([deviceOf(ana) === anaBefore, ana.env.ownership!.builds({ chain: 'K1' }), holderOf('chain/K1') === deviceOf(ana)]).toEqual([false, true, true])
    deliver(ana, 1); merge(ana, 1); await both()
    says(beaBefore!, 'chain/K1', 'spec/2'); await bea.on.cloud.sync()
    expect([await bea.pass(), bea.env.ownership!.builds({ chain: 'K1' }), holderOf('chain/K1')]).toEqual([[], false, null])
  })
  it.each(['by this version', 'by the one before'])('one that was being given back when the answer was lost is asked for again as long as it is needed: written down %s', async version => {
    await ana.launch(); await ana.pass(); await both()
    updateChain(ana.env, 'K1', { specs: [1] }); server.failNext('before', { path: /release/ }); await ana.on.cloud.sync()
    updateChain(ana.env, 'K1', { specs: [1, 2] })
    if (version.endsWith('before')) { ana.on.db.exec('UPDATE cloud_claims SET asked = NULL'); ana.on.restart() }
    // Nor does the answer to that one come.
    else { server.failNext('before', { path: /acquire/ }); await ana.on.cloud.sync() }
    await both()
    expect([ana.env.ownership!.builds({ spec: 2 }), holderOf('spec/2') === deviceOf(ana)]).toEqual([true, true])
    deliver(ana, 1); merge(ana, 1); server.offline = true
    expect(await ana.pass()).toEqual([2])
  })
  it('an answer about another turn, or about nobody, gives nothing', async () => {
    await betweenTwo()
    const { fetch } = server, real = fetch, answers = [() => ({ id: idOf('chain/K1'), device: deviceOf(bea), epoch: 9 }), () => ({ id: idOf('spec/3'), device: null, epoch: 0 })]
    for (const answer of answers) {
      server.fetch = (async (input, init) => /acquire/.test(String(input)) ? Response.json(answer()) : real(input, init)) as typeof fetch
      expect([await bea.start(3), bea.env.ownership!.builds({ spec: 3 }), bea.env.ownership!.builds({ chain: 'K1' }), states(bea)[2]]).toEqual(['cloud-offline', false, false, 'saved'])
    }
    server.fetch = real; await both()
    expect([await bea.pass(), bea.env.ownership!.elsewhere({ chain: 'K1' })]).toEqual([[], 'ana'])
  })
})

describe('how a Spec goes on the computer that builds it', () => {
  const step = { number: 2, of: 5, text: 'Put the total in the cart' }
  const buildOf = ({ on }: Builder) => on.cloud.view().builds.find(({ item }) => 'spec' in item && item.spec === 3)!
  /** Its agent works a while and its turn ends. */
  const turn = (who: Builder, minutes: number, spentUsd: number | null): void => { const { workedMs, spentUsd: before, turnsEnded } = who.facts, ended = workedMs + minutes * 60_000; who.facts = { turnLive: false, held: 'no', workedMs: ended, endedMs: ended, spentUsd: spentUsd === null ? before : (before ?? 0) + spentUsd, turnsEnded: turnsEnded + 1 } }
  const working = (who: Builder, since = '2026-12-22T11:00:00.000Z', change: Partial<ConversationFacts> = {}): void => { who.facts = { ...who.facts, turnLive: true, workingSince: since, step, ...change } }
  const asked = (): number => server.requests.filter(request => /^POST .*\/changes$/.test(request)).length

  it('is seen on the other one, step by step, and time alone publishes nothing', async () => {
    expect(await ana.start(3)).toBe('ok'); working(ana); await both()
    expect(buildOf(bea)).toMatchObject({ computer: { name: 'ana', here: false }, progress: { workedMs: 0, spentUsd: null, turns: 0, workingSince: '2026-12-22T11:00:00.000Z', step } })
    // Of its own ones the view says nothing: there everything is known.
    expect(buildOf(ana)).not.toHaveProperty('progress')
    const before = asked(), shown = bea.on.shown.length
    for (let minute = 1; minute <= 3; minute++) { ana.facts = { ...ana.facts, workedMs: minute * 60_000 }; await both() }
    expect([asked(), bea.on.shown.length]).toEqual([before, shown])
    working(ana, undefined, { step: { ...step, number: 3 } }); await both()
    expect([asked(), buildOf(bea).progress!.step!.number]).toEqual([before + 1, 3])
    ana.facts = { ...ana.facts, workedMs: 0 }; turn(ana, 7, 1.5); await both()
    expect(buildOf(bea).progress).toEqual({ workedMs: 7 * 60_000, spentUsd: 1.5, turns: 1 })
    ana.facts = { ...ana.facts, held: 'quota' }; await both()
    expect(buildOf(bea).progress).toMatchObject({ held: 'quota' })
    ana.facts = { ...ana.facts, held: 'no' }; ana.delivering = true; await both()
    expect(buildOf(bea).progress).toEqual({ workedMs: 7 * 60_000, spentUsd: 1.5, turns: 1, delivering: true })
  })
  it('is news of that Spec for the windows of the other one, which do not read the board again', async () => {
    expect(await ana.start(3)).toBe('ok'); working(ana); await both(); await new Promise(done => setImmediate(done))
    bea.disk.said.length = 0
    working(ana, undefined, { step: { ...step, number: 4 } }); await both(); await new Promise(done => setImmediate(done))
    expect([bea.disk.said.map(({ type, ticketId }) => [type, ticketId]), buildOf(bea).progress!.step!.number]).toEqual([[['spec_record_updated', 3]], 4])
  })
  it('changes hands in the middle of a turn without a clash, and what each one did adds up', async () => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); working(ana); await both()
    // Another step is not published yet when it is taken.
    working(ana, undefined, { step: { ...step, number: 4 } })
    await bea.on.cloud.takeOver('shop', { spec: 3 }); await both()
    for (const { on } of [ana, bea]) expect([on.cloud.view().conflicts, on.cloud.view().recent.filter(({ code }) => code === 'taken').map(notice => (notice as { kept?: number }).kept)]).toEqual([[], on === ana.on ? [undefined] : []])
    expect(await bea.start(3)).toBe('ok'); working(bea, '2026-12-22T12:00:00.000Z', { step: { ...step, number: 1 } }); await both()
    // What ana said last is of nobody now, and only its time and its spend count.
    expect(buildOf(ana)).toMatchObject({ computer: { name: 'bea', here: false }, progress: { workedMs: 20 * 60_000, spentUsd: 2, turns: 1, workingSince: '2026-12-22T12:00:00.000Z', step: { number: 1 } } })
    turn(bea, 10, null); await both()
    const facts = (): ConversationFacts => bea.facts
    expect(bea.env.ownership!.told!(3)).toEqual({ others: { workedMs: 20 * 60_000, spentUsd: 2, turns: 1 } })
    expect(railRows(bea.env, { facts, delivering: () => false })).toMatchObject([{ id: 3, workedMs: 10 * 60_000, spentUsd: null, total: { workedMs: 30 * 60_000, spentUsd: 2, turns: 2 } }])
    // On the one that lost it, the row is of what the other one says: its own agent, its limits and its delivery have nothing to do with it.
    working(bea); await both()
    expect(railRows(ana.env, { facts: () => ana.facts, delivering: () => true, limitSpent: () => 'spent' })).toMatchObject([{ id: 3, standing: 'queued', spentUsd: null, workingSince: '2026-12-22T11:00:00.000Z', step, total: { spentUsd: 2 } }])
    // Nobody goes on writing what is not theirs.
    const before = asked(); turn(ana, 90, 9); await both(); await both()
    expect([asked(), buildOf(ana).progress!.spentUsd]).toEqual([before, 2])
    // And back again: each one still has one part.
    await ana.on.cloud.takeOver('shop', { spec: 3 }); await both(); expect(await ana.start(3)).toBe('ok'); await both()
    expect(buildOf(bea).progress).toEqual({ workedMs: 120 * 60_000, spentUsd: 11, turns: 3 })
  })
  it('is not told as what it does now once its computer has not been seen for a while', async () => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); working(ana); await both()
    expect(bea.env.ownership!.told!(3)).toEqual({ there: { workedMs: 20 * 60_000, spentUsd: 2, turns: 1, workingSince: '2026-12-22T11:00:00.000Z', step } })
    bea.on.clock = 11 * 60_000
    expect(bea.env.ownership!.told!(3)).toEqual({ there: { workedMs: 20 * 60_000, spentUsd: 2, turns: 1 }, gone: true })
  })
  it('is still the same computer after signing in again', async () => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); await both()
    await ana.on.cloud.signOut(false); await ana.on.signIn(); await letIn(bea.on, ana.on); await both()
    turn(ana, 5, 1); await both()
    expect([buildOf(bea).progress, ana.env.ownership!.told!(3)]).toEqual([{ workedMs: 25 * 60_000, spentUsd: 3, turns: 2 }, {}])
  })
  const onRail = (who: Builder): void => writeRailState(who.env, 3, { started: true, finished: false, turnsSeen: 1, idleTurns: 0, told: {}, harnessFailures: 0, log: [] } as unknown as Parameters<typeof writeRailState>[2])
  /** The rail goes on after its delivery: it follows its pull request. */
  const delivered = (who: Builder): void => { deliver(who, 3); onRail(who) }
  const railOn = (who: Builder) => railRows(who.env, { facts: () => who.facts, delivering: () => who.delivering })[0]!
  /** Everything has been said: more rounds send nothing and write nothing. */
  const quiet = async (): Promise<void> => {
    await both()
    const sent = asked(), said = [ana, bea].map(({ disk }) => disk.said.length), shown = [ana, bea].map(({ on }) => on.shown.length)
    for (let time = 0; time < 3; time++) for (const { on } of [ana, bea]) await on.cloud.sync()
    expect([asked(), [ana, bea].map(({ disk }) => disk.said.length), [ana, bea].map(({ on }) => on.shown.length)]).toEqual([sent, said, shown])
  }
  const minutes = (count: number): number => count * 60_000
  /** As the cloud has it, on the other computer. */
  const said = (): unknown[] => Object.values(JSON.parse((bea.on.db.prepare("SELECT json_extract(content, '$.progress') AS progress FROM cloud_documents WHERE name LIKE '%/spec/3'").get() as { progress: string }).progress) as object)

  it.each([
    ['its agent was working', { workingSince: '2026-12-22T11:00:00.000Z', step }, () => undefined],
    ['it was being delivered', { delivering: true, workingSince: '2026-12-22T11:00:00.000Z' }, () => { ana.delivering = true }],
    ['it was waiting for its quota', { held: 'quota' }, () => { ana.facts = { ...ana.facts, held: 'quota' } }],
  ])('is told again by the computer that takes it back, also when it was taken while %s', async (_name, there, set) => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); working(ana); set(); await both()
    expect(buildOf(bea).progress).toMatchObject(there)
    // The other one takes it and never starts it: here its agent is cut, and the turn is over.
    await bea.on.cloud.takeOver('shop', { spec: 3 }); await both()
    ana.delivering = false; ana.facts = { ...ana.facts, held: 'no', step: undefined }; turn(ana, 5, 1); await both()
    await ana.on.cloud.takeOver('shop', { spec: 3 }); await both()
    expect([states(ana)[2], buildOf(bea).computer.name, buildOf(bea).progress, bea.env.ownership!.told!(3)]).toEqual(['stopped', 'ana', { workedMs: minutes(25), spentUsd: 3, turns: 2 }, { there: { workedMs: minutes(25), spentUsd: 3, turns: 2 } }])
    await quiet()
  })
  it('stands the same on both when one that is delivered comes back', async () => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); delivered(ana); working(ana); await both()
    expect(railOn(bea).standing).toBe('working')
    await bea.on.cloud.takeOver('shop', { spec: 3 }); await both(); turn(ana, 1, null); await both()
    await ana.on.cloud.takeOver('shop', { spec: 3 }); await both()
    expect([railOn(ana).standing, railOn(bea).standing, railOn(bea).workingSince]).toEqual(['watching-ci', 'watching-ci', undefined])
    await quiet()
  })
  it('is not working where nothing is known of its conversation any more, and what it did stays', async () => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); working(ana); await both()
    ana.disk.progress = () => null; await both()
    expect(buildOf(bea).progress).toEqual({ workedMs: minutes(20), spentUsd: 2, turns: 1 })
    await quiet()
  })
  it('is what it did, and no step, of a computer that is not in the account any more', async () => {
    expect(await ana.start(3)).toBe('ok'); onRail(ana); turn(ana, 20, 2); working(ana); await both()
    await bea.on.cloud.removeComputer(buildOf(bea).computer.id)
    expect([buildOf(bea).computer.lastSeenAt, buildOf(bea).progress, bea.env.ownership!.told!(3)]).toEqual([null, { workedMs: minutes(20), spentUsd: 2, turns: 1 }, { there: { workedMs: minutes(20), spentUsd: 2, turns: 1 }, gone: true }])
    expect(railOn(bea)).toMatchObject({ standing: 'paused-network' }); expect(railOn(bea)).not.toHaveProperty('workingSince')
  })
  it('is what it did, and no step, while this computer has not been able to ask who is there', async () => {
    expect(await ana.start(3)).toBe('ok'); onRail(ana); turn(ana, 20, 2); working(ana); await both()
    server.offline = true; bea.on.restart(); await bea.on.cloud.sync().catch(() => undefined)
    expect([buildOf(bea).progress, bea.env.ownership!.told!(3).gone, railOn(bea).standing]).toEqual([{ workedMs: minutes(20), spentUsd: 2, turns: 1 }, true, 'paused-network'])
    server.offline = false; await both()
    expect([buildOf(bea).progress!.step, railOn(bea).standing]).toEqual([step, 'working'])
  })
  it.each([['ahead', 1], ['behind', -1]])('is told for as long as its computer is seen, also where the clock is a quarter of an hour %s', async (_name, sign) => {
    bea.on.clock = sign * minutes(15)
    const time = (count: number): void => { server.pass(minutes(count)); ana.on.clock += minutes(count); bea.on.clock += minutes(count) }
    expect(await ana.start(3)).toBe('ok'); onRail(ana); turn(ana, 20, 2); working(ana); time(2); await both()
    expect([buildOf(bea).progress!.step, bea.env.ownership!.told!(3).gone, railOn(bea).standing]).toEqual([step, undefined, 'working'])
    const seen = buildOf(bea).computer.lastSeenAt
    // The next looks move it only as that computer is seen again.
    await bea.on.cloud.sync(); expect(buildOf(bea).computer.lastSeenAt).toBe(seen)
    for (let time_ = 0; time_ < 4; time_++) { time(3); await bea.on.cloud.sync() }
    expect([buildOf(bea).progress, bea.env.ownership!.told!(3).gone, railOn(bea).standing]).toEqual([{ workedMs: minutes(20), spentUsd: 2, turns: 1 }, true, 'paused-network'])
  })
  it.each<[string, () => Promise<unknown>]>([
    ['takes the project out of its cloud', () => ana.on.cloud.leave(ana.on.cloud.view().projects[0]!.id)],
    ['removes the project', async () => { ana.on.db.prepare('DELETE FROM projects WHERE id = ?').run('shop'); ana.on.projects.delete('shop'); ana.on.cloud.projectGone('shop') }],
    ['signs out', () => ana.on.cloud.signOut(false)],
  ])('is not working any more on a computer that %s in the middle of a turn', async (name, leave) => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); delivered(ana); working(ana); ana.delivering = true; await both()
    expect(railOn(bea).standing).toBe('delivering')
    await leave(); if (name !== 'signs out') await ana.on.cloud.sync(); await bea.on.cloud.sync()
    // It said so itself, before nobody could see it.
    expect([buildOf(bea).computer.here, said()]).toEqual([false, [{ workedMs: minutes(20), spentUsd: 2, turns: 1, held: 'network' }]])
    expect(railOn(bea)).toMatchObject({ standing: 'paused-network', workedMs: minutes(20), spentUsd: 2 })
    expect(railOn(bea)).not.toHaveProperty('workingSince')
    if (name !== 'signs out') await quiet()
  })
  it.each([[false], [true]])('is not working any more on a computer that leaves without a connection, once it has one (taken meanwhile: %s)', async taken => {
    expect(await ana.start(3)).toBe('ok'); turn(ana, 20, 2); working(ana); await both()
    server.offline = true
    ana.on.db.prepare('DELETE FROM projects WHERE id = ?').run('shop'); ana.on.projects.delete('shop'); ana.on.cloud.projectGone('shop'); await ana.on.cloud.sync().catch(() => undefined)
    expect(ana.on.cloud.view().profiles[0]!.sync.pending).toBe(1)
    server.offline = false
    if (taken) await bea.on.cloud.takeOver('shop', { spec: 3 })
    await both()
    const did = { workedMs: minutes(20), spentUsd: 2, turns: 1 }
    if (taken) expect([bea.env.ownership!.told!(3), railOn(bea)]).toMatchObject([{ others: did }, { standing: 'stopped' }])
    else expect([buildOf(bea).progress, railOn(bea).standing]).toEqual([{ ...did, held: 'network' }, 'paused-network'])
    // What it left said waits for nothing more, whoever has it now.
    expect(ana.on.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'synced', pending: 0 })
    await quiet()
  })
  it('says once what it took when it is over, and then nothing more', async () => {
    expect(await ana.start(3)).toBe('ok'); working(ana); await both()
    turn(ana, 20, 2); deliver(ana, 3); working(ana); await both(); merge(ana, 3); await both()
    expect(said()).toEqual([{ workedMs: 20 * 60_000, spentUsd: 2, turns: 1 }])
    const before = asked(); turn(ana, 30, 3); await both()
    expect(asked()).toBe(before)
  })
})

describe('what a computer that is not in the account any more was building', () => {
  it('is told on the others as something nobody goes on with, until it is continued', async () => {
    const said = () => inboxOf(bea).map(({ kind, subjectId, computer }) => `${kind} ${subjectId} ${computer ?? ''}`.trim()).sort()
    expect([await ana.launch(), await ana.pass(), await ana.start(3)]).toEqual(['ok', [1], 'ok']); await both()
    expect(said()).toEqual([])
    await bea.on.cloud.removeComputer(ana.on.cloud.computers.here()!); await bea.on.cloud.sync()
    // The chain is said by the Spec it is on: both come together.
    expect(said()).toEqual(['abandoned 1 ana', 'abandoned 3 ana'])
    await bea.on.cloud.takeOver('shop', { chain: 'K1' })
    expect(chainOn(bea).state).toBe('held')
    // Continued here, it waits as any other that the person has taken.
    expect(said()).toEqual(['abandoned 3 ana', 'chain K1', 'stopped 1'])
  })
})

describe('what waits for the person on the computer that builds it', () => {
  const asked = (on: Builder) => inboxOf(on).map(item => `${item.kind} ${item.subjectId} ${item.version}`).sort()
  const minutes = (count: number): number => count * 60_000
  const stop = ({ env }: Builder, id: number): void => { changeSpec(PERSON, env, id, (spec, at) => stopBuilding(spec, { rule: 'budget', reason: 'Out of time.' }, at)) }
  /** Both of ana's: Spec 3 by itself, and the chain, which waits on its first Spec with another one behind. */
  beforeEach(async () => {
    expect([await ana.launch(), await ana.pass(), await ana.start(3)]).toEqual(['ok', [1], 'ok'])
    stop(ana, 1); stop(ana, 3); await both()
  })

  it('is asked here once that computer is not in the account any more, and is the same after going on with it here', async () => {
    const there = asked(ana)
    expect(there.map(item => item.split(' ').slice(0, 2).join(' '))).toEqual(['chain K1', 'stopped 1', 'stopped 3'])
    expect(asked(bea)).toEqual([])
    await bea.on.cloud.removeComputer(ana.on.cloud.computers.here()!); await bea.on.cloud.sync()
    expect([asked(bea), bea.env.ownership!.elsewhere({ spec: 3 })]).toEqual([there, 'ana'])
    // Nothing new is told, nor is one missing: what waited is what goes on waiting.
    for (const item of [{ spec: 3 }, { chain: 'K1' }]) { await bea.on.cloud.takeOver('shop', item); expect(asked(bea)).toEqual(there) }
    expect([chainOn(bea).state, bea.env.ownership!.elsewhere({ spec: 1 })]).toEqual(['held', null])
  })
  it('is asked here too when that computer signed out by itself', async () => {
    await ana.on.cloud.signOut(false); await bea.on.cloud.sync()
    expect(asked(bea)).toEqual(asked(ana))
  })
  it('is asked only there while that computer is asleep', async () => {
    const time = (count: number): void => { server.pass(minutes(count)); ana.on.clock += minutes(count); bea.on.clock += minutes(count) }
    time(20); await bea.on.cloud.sync()
    expect([bea.env.ownership!.told!(3).gone, asked(bea)]).toEqual([true, []])
    // Without a connection from the start, nobody is taken for having left either.
    server.offline = true; bea.on.restart()
    expect([bea.env.ownership!.elsewhere({ spec: 3 }), asked(bea)]).toEqual(['ana', []])
  })
  it.each([
    ['was removed', () => bea.on.cloud.removeComputer(ana.on.cloud.computers.here()!)],
    ['signed out by itself', async () => { await ana.on.cloud.signOut(false) }],
  ])('goes on being asked here when the app starts, before and without a connection: that the other one %s is written down', async (_, leave) => {
    const there = asked(ana)
    await leave(); await bea.on.cloud.sync()
    expect(asked(bea)).toEqual(there)
    // Not even for a moment: the answer to an item that goes away is forgotten, and it would be told again.
    server.offline = true; bea.on.restart()
    expect([bea.on.cloud.view().computers, asked(bea)]).toEqual([[], there])
    await bea.on.cloud.sync().catch(() => undefined)
    expect(asked(bea)).toEqual(there)
    server.offline = false; await bea.on.cloud.sync()
    expect(asked(bea)).toEqual(there)
  })
})

describe('an Intent that one of the computers is reading', () => {
  const minutes = (count: number): number => count * 60_000
  const time = (count: number): void => { server.pass(minutes(count)); for (const { on } of [ana, bea]) on.clock += minutes(count) }
  const write = ({ env }: Builder, change: (record: SpecRecord, at: string) => SpecRecord): void => { changeSpec(PERSON, env, 4, change) }
  const stage = ({ env }: Builder): unknown => summaryOf(env, loadSpec(env, 4).record).intent!.stage
  /** What whoever agrees to it there goes by. */
  const stageHere = ({ env }: Builder): unknown => intentView(intentHere(env, loadSpec(env, 4).record), specHash).stage
  async function read(who: Builder, state: 'reading' | 'done' | 'failed'): Promise<void> {
    if (state === 'reading') noteUnderWay('reading', who.env, 4, true)
    write(who, (record, at) => state === 'reading' ? beginReading(record, 1, at) : noteReading(record, state, at))
    if (state !== 'reading') noteUnderWay('reading', who.env, 4, false)
    await both()
  }
  beforeEach(async () => {
    ana.disk.ticket(4)
    writeSpecRecord(ana.disk.projectHome, proposeIntent(newIntent(4, '2026-12-22T10:00:00.000Z', { title: 'Export', conversationId: 'mission-4' }), { title: 'Export', problem: 'It is copied by hand', outcome: 'A file is downloaded', criteria: [{ text: 'There is a button' }] }, 'agent', '2026-12-22T10:00:00.000Z'))
    await both()
  })
  afterEach(() => { for (const { env } of [ana, bea]) noteUnderWay('reading', env, 4, false) })

  it('is shown as being read on the other one too, until it ends, and only the one that reads it is waited for by a yes', async () => {
    expect([stage(ana), stage(bea)]).toEqual(['unread', 'unread'])
    await read(ana, 'reading')
    expect([stage(ana), stage(bea), stageHere(ana), stageHere(bea)]).toEqual(['checking', 'checking', 'checking', 'unread'])
    await read(ana, 'failed')
    expect([stage(ana), stage(bea)]).toEqual(['failed', 'failed'])
  })
  it('is one more reading where its Auto Check does not run, as it can only be stopped where it does', async () => {
    const shown = ({ env }: Builder): SpecRecord => shownIntent(env, loadSpec(env, 4).record)
    noteUnderWay('auto-check', ana.env, 4, true)
    write(ana, (record, at) => ({ ...record, autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: at, changes: [] } })); await both()
    expect([stage(ana), stage(bea)]).toEqual(['checking', 'checking'])
    expect([shown(ana).autoCheck?.state, shown(bea).autoCheck, shown(bea).reading?.state]).toEqual(['running', undefined, 'reading'])
    // What the other one writes meanwhile does not take it away from the one that runs it.
    write(bea, record => ({ ...record, title: 'Export it' })); await both()
    expect([shown(ana).autoCheck?.state, shown(ana).title, ana.env.ownership!.isAtIt!(4)]).toEqual(['running', 'Export it', true])
    noteUnderWay('auto-check', ana.env, 4, false)
  })
  it('is not any more once that one has written nothing for longer than a reading takes, whatever it left written', async () => {
    await read(ana, 'reading')
    time(4); await both(); expect(stage(bea)).toBe('checking')
    // It was closed in the middle and opened again: it knows at once, and the other one as soon as it cannot be.
    noteUnderWay('reading', ana.env, 4, false); expect([stage(ana), stage(bea)]).toEqual(['unread', 'checking'])
    time(2); await both(); expect([stage(ana), stage(bea)]).toEqual(['unread', 'unread'])
  })
  it('is not once that one has left the account', async () => {
    await read(ana, 'reading'); expect(stage(bea)).toBe('checking')
    await ana.on.cloud.signOut(false); await bea.on.cloud.sync()
    expect(stage(bea)).toBe('unread')
  })
  it.each([['ahead', 1], ['behind', -1]])('is where the clock is a quarter of an hour %s too, for as long', async (_name, sign) => {
    bea.on.clock = sign * minutes(15); await both()
    await read(ana, 'reading'); expect(stage(bea)).toBe('checking')
    time(6); await both(); expect(stage(bea)).toBe('unread')
  })
})
