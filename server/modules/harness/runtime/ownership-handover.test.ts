import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, markDelivered, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { OwnershipError } from '../../specs/domain/spec-ownership'
import { readSpecChain } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { createBuildTurnContext } from './build-turns'
import { createChain, launchChainByPerson } from './chain-service'
import { presentIntent } from './intent-service'
import { lostTo, takenOver, type HandoverPorts } from './ownership-handover'
import { superviseRails, type RailPorts } from './rail-supervisor'
import { runningJob, startOrJoin } from './running-jobs'
import { readSpecWorkspace, writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'
import { startBuild, type BuildStartDeps } from './start-build'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

// A Spec changes hands between two computers: what the one that takes it finds, and what the one that loses it stops.

let root: string, env: BuildEnv, ownership: FakeOwnership, ports: HandoverPorts
const PR = 'https://example.test/pr/7'

function spec(title: string, state: 'saved' | 'building' | 'delivered' = 'saved', conversationId?: string): number {
  const id = presentIntent(PERSON, env, conversationId ? { conversationId } : {}, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  if (state !== 'saved') build(id, state, conversationId)
  return id
}
function build(id: number, state: 'building' | 'delivered', conversationId?: string): void {
  changeSpec(PERSON, env, id, (record, at) => {
    const building = startBuilding(record, 'alone', at, conversationId)
    return state === 'building' ? building : markDelivered(building, { branch: 'feat/x', prUrl: PR, pullRequests: [{ repositoryId: 'app', branch: 'feat/x', prUrl: PR }], commit: 'sha-theirs' }, at)
  })
}
/** Taken from the other computer, and not in order here yet. */
const beingTaken = (...ids: number[]): void => { for (const id of ids) ownership.free.add(`#${id}`) }
const workspace = (over: Partial<SpecWorkspace> = {}): SpecWorkspace => ({ createdAt: 'then', repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'feat/x' }], ...over })
const startDeps = (over: Partial<BuildStartDeps> = {}): BuildStartDeps => ({ repositories: () => [{ id: 'app', name: 'App', isPrimary: true }],
  prepare: vi.fn(async () => ({ worktreePath: path.join(root, 'fresh'), branch: 'feat/new', baseSha: 'b'.repeat(40), initialSha: 'b'.repeat(40), integrationBranch: 'main' })),
  remount: vi.fn(async input => ({ worktreePath: path.join(root, 'fresh'), branch: input.branch, baseSha: 'tip', initialSha: 'tip', integrationBranch: 'main' })), ...over })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ownership-handover-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  ownership = new FakeOwnership()
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted, ownership,
    verification: { verify: vi.fn(), baseline: vi.fn(async () => { throw new Error('none') }), identify: vi.fn(async () => 'c1') } }
  ports = { projects: () => [{ projectId: 'p1', env }], interrupt: vi.fn(async () => undefined), changed: vi.fn(), chainMoved: vi.fn() }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('this computer takes what another one was building', () => {
  it('leaves it stopped by the person, saying where its work is, and it is built here from a fresh checkout', async () => {
    const id = spec('Export', 'building')
    takenOver(env, { spec: id }, 'MacBook', ports)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'person', reason: 'Taken over from MacBook. What it had not delivered stays on that computer.' } })
    expect(ports.changed).toHaveBeenCalledWith('p1', expect.objectContaining({ record: expect.objectContaining({ id, state: 'stopped' }) }))
    const deps = startDeps()
    const started = await startBuild(PERSON, env, id, 'alone', deps, 'conv-here')
    expect(started).toMatchObject({ created: true, change: { record: { state: 'building', conversationId: 'conv-here' } }, workspace: { repositories: [{ branch: 'feat/new' }] } })
    expect(deps.remount).not.toHaveBeenCalled()
  })

  it('keeps a delivery delivered, and goes on from the branch its pull request is on', async () => {
    const id = spec('Export', 'delivered')
    takenOver(env, { spec: id }, 'MacBook', ports)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'delivered', delivery: { prUrl: PR } })
    expect(ports.changed).not.toHaveBeenCalled()
    const deps = startDeps({ bringDelivered: vi.fn(async () => ({ baseSha: 'fork-point' })) })
    const started = await startBuild(PERSON, env, id, 'live', deps, 'conv-here')
    expect(deps.bringDelivered).toHaveBeenCalledWith({ repositoryId: 'app', primary: true, branch: 'feat/x', commits: ['sha-theirs'] })
    expect(deps.prepare).not.toHaveBeenCalled()
    expect(started.workspace.repositories[0]).toMatchObject({ branch: 'feat/x', baseSha: 'fork-point', baseBranch: 'main' })
  })

  it('refuses to go on from a delivery nobody can find, and says how to start over', async () => {
    const id = spec('Export', 'delivered')
    const deps = startDeps({ bringDelivered: vi.fn(async () => undefined) })
    await expect(startBuild(PERSON, env, id, 'live', deps, 'conv-here')).rejects.toMatchObject({ code: 'invalid-state', message: expect.stringContaining('Take the delivery back to build it here from the start.') })
    expect(deps.prepare).not.toHaveBeenCalled()
    expect(ownership.asked).toContain(`abandon #${id}`)
    expect(readSpecWorkspace(env.projectHome, id)).toBeUndefined()
  })

  it('trusts no checkout it already had: it may be from before the other computer built the Spec', async () => {
    const id = spec('Export', 'building', 'conv-theirs')
    // Built here once and discarded; restored and built over there, without this computer having the turn in between.
    writeSpecWorkspace(env.projectHome, id, workspace())
    takenOver(env, { spec: id }, 'MacBook', ports)
    expect(loadSpec(env, id).record.state).toBe('stopped')
    expect(readSpecWorkspace(env.projectHome, id)).toEqual(workspace({ left: true }))
    // The same for what it delivered: started here, the checkout is first brought to it.
    const delivered = spec('Import', 'delivered')
    writeSpecWorkspace(env.projectHome, delivered, workspace())
    takenOver(env, { spec: delivered }, 'MacBook', ports)
    const deps = startDeps({ bringDelivered: vi.fn(async () => ({ baseSha: 'fork-point' })) })
    await startBuild(PERSON, env, delivered, 'live', deps, 'conv-here')
    expect(deps.bringDelivered).toHaveBeenCalledTimes(1)
  })

  it('holds a chain that was running, with where its work is', () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third')
    createChain(env, { name: 'Milestone', specs: [first, second, third] })
    launchChainByPerson(PERSON, env, 'K1')
    build(first, 'delivered'); build(second, 'building')
    beingTaken(first, second, third)
    takenOver(env, { chain: 'K1' }, 'MacBook', ports)
    expect(readSpecChain(env.projectHome, 'K1')).toMatchObject({ state: 'held', heldReason: `Taken over from MacBook. Its work so far is in ${PR}.` })
    expect([first, second, third].map(id => loadSpec(env, id).record.state)).toEqual(['delivered', 'stopped', 'saved'])
    expect(ports.chainMoved).toHaveBeenCalledWith('p1', expect.objectContaining({ id: 'K1', state: 'held' }))
    // Held by the person already: it says so still.
    takenOver(env, { chain: 'K1' }, 'Mac mini', ports)
    expect(readSpecChain(env.projectHome, 'K1')!.heldReason).toContain('MacBook')
  })

  it('touches no Spec of the chain that it already had, or that a third computer has', () => {
    const taken = spec('Taken'), own = spec('Own'), delivered = spec('Own too'), theirs = spec('Theirs')
    createChain(env, { name: 'Milestone', specs: [taken, own, delivered, theirs] })
    launchChainByPerson(PERSON, env, 'K1')
    build(taken, 'building'); build(own, 'building', 'conv-own'); build(delivered, 'delivered'); build(theirs, 'building')
    for (const id of [own, delivered, theirs]) writeSpecWorkspace(env.projectHome, id, workspace())
    beingTaken(taken); ownership.away.set(`#${theirs}`, 'Mac mini')
    takenOver(env, { chain: 'K1' }, 'MacBook', ports)
    expect([taken, own, delivered, theirs].map(id => loadSpec(env, id).record.state)).toEqual(['stopped', 'building', 'delivered', 'building'])
    expect([own, delivered].map(id => readSpecWorkspace(env.projectHome, id))).toEqual([workspace(), workspace()])
    // What this computer delivered is not work of the other one.
    expect(readSpecChain(env.projectHome, 'K1')).toMatchObject({ state: 'held', heldReason: 'Taken over from MacBook. What it had not delivered stays on that computer.' })
  })
})

describe('another computer takes what this one was building', () => {
  it('cuts the agent\'s turn and what Specrails was running for it, keeps the checkout, and writes nothing in the Spec', async () => {
    const id = spec('Export', 'building', 'conv-1'), other = spec('Other', 'building', 'conv-2')
    writeSpecWorkspace(env.projectHome, id, workspace())
    const before = loadSpec(env, id).record
    let cut: unknown
    const delivering = startOrJoin(`p1:${id}:deliver`, job => new Promise<never>((_, reject) => job.signal.addEventListener('abort', () => { cut = job.signal.reason; reject(job.signal.reason) })))
    let finish: () => void = () => {}
    const theirs = startOrJoin(`p1:${other}:verify:all`, () => new Promise<string>(resolve => { finish = () => resolve('done') }))
    await Promise.resolve()
    ownership.away.set(`#${id}`, 'Mac mini')
    lostTo(env, { spec: id }, 'Mac mini', ports)
    await expect(delivering).rejects.toMatchObject({ code: 'built-elsewhere', details: ['Mac mini'] })
    expect(cut).toBeInstanceOf(OwnershipError)
    expect(ports.interrupt).toHaveBeenCalledTimes(1)
    expect(ports.interrupt).toHaveBeenCalledWith('conv-1')
    // Another Spec's work goes on.
    expect(runningJob(`p1:${other}:verify:all`)).toBeDefined()
    finish(); await theirs
    expect(loadSpec(env, id).record).toEqual(before)
    expect(readSpecWorkspace(env.projectHome, id)).toEqual(workspace({ left: true }))
  })

  it('stops every Spec of a chain it had started, and leaves the ones that wait alone', () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third', 'saved', 'conv-plan')
    createChain(env, { name: 'Milestone', specs: [first, second, third] })
    build(first, 'delivered', 'conv-1'); build(second, 'building', 'conv-2')
    for (const id of [first, second]) writeSpecWorkspace(env.projectHome, id, workspace())
    for (const lost of ['K1', ...[first, second, third].map(id => `#${id}`)]) ownership.away.set(lost, 'Mac mini')
    lostTo(env, { chain: 'K1' }, 'Mac mini', ports)
    expect((ports.interrupt as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0])).toEqual(['conv-1', 'conv-2'])
  })

  it('goes on with a Spec of the chain whose turn it still has', async () => {
    const lost = spec('Lost'), own = spec('Own')
    createChain(env, { name: 'Milestone', specs: [lost, own] })
    build(lost, 'building', 'conv-1'); build(own, 'building', 'conv-2')
    for (const id of [lost, own]) writeSpecWorkspace(env.projectHome, id, workspace())
    let finish: () => void = () => {}
    const verifying = startOrJoin(`p1:${own}:verify:all`, job => new Promise<string>((resolve, reject) => { finish = () => resolve('done'); job.signal.addEventListener('abort', () => reject(job.signal.reason)) }))
    await Promise.resolve()
    for (const gone of ['K1', `#${lost}`]) ownership.away.set(gone, 'Mac mini')
    lostTo(env, { chain: 'K1' }, 'Mac mini', ports)
    finish()
    expect(await verifying).toEqual({ running: false, value: 'done' })
    expect((ports.interrupt as ReturnType<typeof vi.fn>).mock.calls).toEqual([['conv-1']])
    expect([lost, own].map(id => readSpecWorkspace(env.projectHome, id)?.left)).toEqual([true, undefined])
  })

  it('taken back, waits for the person: nobody works in the old checkout until it has what was delivered meanwhile', async () => {
    const id = spec('Export', 'delivered', 'conv-1')
    writeSpecWorkspace(env.projectHome, id, workspace())
    lostTo(env, { spec: id }, 'Mac mini', ports)
    takenOver(env, { spec: id }, 'Mac mini', ports)
    const turns = createBuildTurnContext({ conversationProject: () => 'p1', envFor: () => env })
    const rails = { ...ports, conversation: () => ({ turnLive: false, held: 'no' as const, workedMs: 0, spentUsd: 0, turnsEnded: 0 }), capacity: () => 1, now: () => new Date() } as unknown as RailPorts
    expect(turns.forConversation('conv-1')).toBeNull()
    expect(await superviseRails(rails)).toEqual([])
    // Started again: its checkout is brought to the delivered branch, and the agent is told the Spec again.
    const deps = startDeps({ bringDelivered: vi.fn(async () => ({ baseSha: 'fork-point' })) })
    const started = await startBuild(PERSON, env, id, 'live', deps, 'conv-1')
    expect(deps.bringDelivered).toHaveBeenCalledWith({ repositoryId: 'app', primary: true, branch: 'feat/x', commits: ['sha-theirs'], checkout: workspace().repositories[0] })
    // The same branch: what it started from stays.
    expect(started.workspace).toEqual(workspace())
    expect(turns.forConversation('conv-1')).toMatchObject({ cwd: path.join(root, 'wt'), briefing: expect.stringContaining('Export') })
  })

  it('goes on in its own checkout when the other computer delivered nothing', async () => {
    const id = spec('Export', 'building', 'conv-1')
    writeSpecWorkspace(env.projectHome, id, workspace())
    lostTo(env, { spec: id }, 'Mac mini', ports)
    takenOver(env, { spec: id }, 'Mac mini', ports)
    expect(loadSpec(env, id).record.state).toBe('stopped')
    const deps = startDeps({ bringDelivered: vi.fn() })
    expect((await startBuild(PERSON, env, id, 'alone', deps, 'conv-1')).workspace).toEqual(workspace())
    expect(deps.bringDelivered).not.toHaveBeenCalled()
    expect(deps.prepare).not.toHaveBeenCalled()
  })
})
