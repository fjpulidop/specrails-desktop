import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { SpecChainError, type SpecChain } from '../../specs/domain/spec-chain'
import { OwnershipError } from '../../specs/domain/spec-ownership'
import { acceptCriteria, applyReaderPass, closeSpec, discardSpec, markDelivered, saveSpec, stopBuilding, SpecRecordError, type SpecRecord } from '../../specs/domain/spec-record'
import { readSpecChain, specRecordDir, writeSpecChain } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, saveChain, specRules } from '../../specs/runtime/spec-records'
import { restoreTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { dropKept, endKept, keepAgreement } from './kept-agreements'
import { HarnessFailure } from './harness-failure'
import { sharedDelivery, startChainMember, storeDeliverySummary, superviseChains, takeBackInChain, type ChainPorts, type ChainStartDeps } from './chain-build'
import { archivedRails } from './rail-archive'
import { adoptChainOf, chainNews, chainOf, chainOfConversation, chainStartRefusal, chainView, chainViews, createChain, discardChain, dissolveChain, holdChainByPerson, launchChainByPerson, loadChain, updateChain } from './chain-service'
import { presentIntent } from './intent-service'
import { readSpecWorkspace, writeSpecWorkspace } from './spec-workspace'
import { startBuild } from './start-build'
import { stopByHand } from './stop-build'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv, clock: number, head: string
const NOW = '2026-12-19T10:00:00.000Z'

/** An Intent of its own (no conversation), saved unless told otherwise. */
function spec(title: string, state: 'intent' | 'saved' = 'saved', repositoryIds?: string[]): number {
  const id = presentIntent(PERSON, env, {}, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }], ...(repositoryIds ? { repositoryIds } : {}) }, 'person').record.id
  if (state === 'saved') changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  return id
}
/** Its rail ended: delivered, and its checks pass or there are none. */
function finishRail(id: number): void {
  fs.writeFileSync(path.join(specRecordDir(env.projectHome, id), 'supervisor.json'), JSON.stringify({ started: true, finished: true, turnsSeen: 1, idleTurns: 0, told: {}, harnessFailures: 0, log: [] }))
}
const deleteCard = (id: number): void => { expect(softDeleteTicket(PERSON, env.ticketStorePath, id)).toMatchObject({ alreadyTrashed: false }) }
const bringBack = (id: number): void => { expect(restoreTicket(PERSON, env.ticketStorePath, id)).toMatchObject({ alreadyLive: false }) }
const deliverSpec = (id: number, prUrl?: string): void => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'feat/milestone-1', ...(prUrl ? { prUrl, pullRequests: [{ repositoryId: 'app', branch: 'feat/milestone-1', prUrl }] } : {}), commit: `sha-${id}` }, at)) }
const code = async (act: () => unknown): Promise<string | undefined> => { try { await act(); return undefined } catch (error) { return error instanceof SpecChainError || error instanceof SpecRecordError ? error.code : `unexpected: ${String(error)}` } }

function startDeps(over: Partial<ChainStartDeps> = {}): ChainStartDeps & { conversations: string[] } {
  const conversations: string[] = []
  return { conversations, projectId: 'p1',
    repositories: () => [{ id: 'app', name: 'App', isPrimary: true }, { id: 'api', name: 'Api', isPrimary: false }],
    prepare: vi.fn(async input => ({ worktreePath: path.join(root, 'wt', input.repositoryId), branch: input.branch ?? 'spec/own-name', baseSha: 'base-sha', initialSha: 'base-sha', integrationBranch: 'main', excludes: ['.claude'] })),
    head: vi.fn(async () => head),
    setAside: vi.fn(async () => undefined),
    branchFor: vi.fn(async (chain: SpecChain) => `feat/${chain.name.toLowerCase().replace(/\s+/g, '-')}`),
    openConversation: vi.fn(record => { const id = `conv-of-${record.id}`; conversations.push(id); return id }),
    ...over }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-build-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  clock = Date.parse(NOW); head = 'head-1'
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(async () => { throw new Error('no baseline in this test') }), identify: vi.fn(async () => 'c1') } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('giving a chain up', () => {
  it('stops the one that is being built, discards its Specs not closed and forgets the chain', async () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third'), interrupted: string[] = []
    createChain(env, { name: 'Web', specs: [first, second, third] })
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'c', updatedAt: at }))
    changeSpec(PERSON, env, third, (record, at) => ({ ...record, state: 'closed' as const, updatedAt: at }))
    const given = discardChain(PERSON, env, 'K1', id => { stopByHand(PERSON, env, 'p1', id, conversationId => { interrupted.push(conversationId) }) })
    expect(interrupted).toEqual(['c'])
    expect(given.changes.map(change => change.record.id)).toEqual([first, second])
    expect([first, second, third].map(id => loadSpec(env, id).record.state)).toEqual(['discarded', 'discarded', 'closed'])
    expect(await code(() => loadChain(env, 'K1'))).toBe('unknown-chain')
    expect(chainViews(env)).toEqual([])
    // It is among what is over, with the Specs it had, and holds none of them any more.
    expect(archivedRails(env)).toMatchObject([{ kind: 'chain', id: 'K1', name: 'Web', outcome: 'cancelled', done: 1, total: 3, members: [{ id: first }, { id: second }, { id: third }] }])
    expect(chainOf(env, first)).toBeUndefined()
    changeSpec(PERSON, env, second, (record, at) => ({ ...record, state: 'saved' as const, updatedAt: at }))
    expect(createChain(env, { name: 'Again', specs: [second] }).id).toBe('K2')
    expect(await code(() => discardChain(PERSON, env, 'K1', () => undefined))).toBe('unknown-chain')
  })
  it('keeps nothing of one that is only dissolved', () => {
    const only = spec('Only')
    createChain(env, { name: 'Web', specs: [only] })
    dissolveChain(env, 'K1')
    expect(archivedRails(env)).toEqual([])
  })
})

describe('what is over on the rails', () => {
  const to = (id: number, over: Partial<SpecRecord>, at: string): void => { changeSpec(PERSON, env, id, record => ({ ...record, ...over, updatedAt: at })) }
  it('has the chains whose every Spec is closed or discarded and the Specs built alone, the newest first, and nothing that is still to be merged', () => {
    const [a, b, c, d, e, f] = ['A', 'B', 'C', 'D', 'E', 'F'].map(title => spec(title)) as [number, number, number, number, number, number]
    createChain(env, { name: 'Merged', specs: [a, b] })
    createChain(env, { name: 'Not merged', specs: [c] })
    createChain(env, { name: 'Dropped one by one', specs: [d] })
    const delivery = { deliveredAt: NOW, commits: [], prUrl: 'https://example.com/pull/1' }
    to(a, { state: 'closed', mode: 'alone', delivery: { ...delivery, merged: true } }, '2026-12-01T10:00:00.000Z')
    expect(archivedRails(env)).toEqual([])
    to(b, { state: 'closed', mode: 'alone', delivery: { ...delivery, merged: true } }, '2026-12-01T11:00:00.000Z')
    to(c, { state: 'delivered', mode: 'alone', delivery }, '2026-12-02T10:00:00.000Z')
    to(d, { state: 'discarded' }, '2026-12-03T10:00:00.000Z')
    to(e, { state: 'closed', mode: 'alone', delivery }, '2026-12-04T10:00:00.000Z')
    // Built with the person present: it was never on a rail.
    to(f, { state: 'closed', mode: 'live', delivery }, '2026-12-05T10:00:00.000Z')
    const rows = archivedRails(env)
    expect(rows.map(({ kind, id, outcome, done, total }) => [kind, id, outcome, done, total])).toEqual([['spec', String(e), 'completed', 1, 1], ['chain', 'K3', 'cancelled', 0, 1], ['chain', 'K1', 'completed', 2, 2]])
    expect(rows[2]).toMatchObject({ at: '2026-12-01T11:00:00.000Z', prUrl: 'https://example.com/pull/1', merged: true })
    // Nobody noted that this one was merged: it is not said.
    expect(rows[0]).not.toHaveProperty('merged')
    // Taken up again, it is active again.
    to(d, { state: 'saved' }, '2026-12-06T10:00:00.000Z')
    expect(archivedRails(env).map(({ id }) => id)).toEqual([String(e), 'K1'])
  })
})

describe('a Spec of a chain the person starts by itself', () => {
  it('may start only when it is the chain\'s first to build, and then the chain runs', () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third', 'intent')
    createChain(env, { name: 'Plan', specs: [first, second, third] })
    expect(chainStartRefusal(env, second)).toBe(`Spec #${second} is part of the chain «Plan» and comes after #${first}: launch the chain, and its Specs are built in order.`)
    expect(chainStartRefusal(env, first)).toBeNull()
    // Not started yet: nothing to adopt.
    expect(adoptChainOf(env, first)).toBeUndefined()
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'building' as const, mode: 'live' as const, conversationId: 'c', updatedAt: at }))
    expect(adoptChainOf(env, first)).toMatchObject({ id: 'K1', state: 'running' })
    expect(loadChain(env, 'K1').launchedAt).toBeDefined()
    // Running: the chain starts its own.
    expect(chainStartRefusal(env, second)).toBe(`Spec #${second} is part of the chain «Plan», which is running: the chain starts it when its turn comes.`)
    // A Spec of no chain starts as ever.
    const loose = spec('Loose')
    expect(chainStartRefusal(env, loose)).toBeNull()
    expect(adoptChainOf(env, loose)).toBeUndefined()
  })

  it('leaves a held chain held: the person paused it', () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Plan', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1'); holdChainByPerson(env, 'K1')
    expect(chainStartRefusal(env, first)).toBeNull()
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'building' as const, mode: 'live' as const, conversationId: 'c', updatedAt: at }))
    expect(adoptChainOf(env, first)).toBeUndefined()
    expect(loadChain(env, 'K1').state).toBe('held')
  })
})

describe('a chain, as the person puts it together', () => {
  it('names Specs in order, and is shown with each of them and how far it is', () => {
    const first = spec('Export customers'), second = spec('Import customers', 'intent')
    const chain = createChain(env, { name: 'Milestone 1', specs: [first, second], conversationId: 'conv-plan' })
    expect(chain).toMatchObject({ id: 'K1', name: 'Milestone 1', specs: [first, second], state: 'draft', conversationId: 'conv-plan' })
    expect(chainView(env, chain)).toMatchObject({ id: 'K1', standing: 'plan', total: 2, done: 0, current: first,
      members: [{ id: first, title: 'Export customers', state: 'saved', criteria: { total: 1, proven: 0 }, finished: false }, { id: second, state: 'intent', finished: false }] })
    expect(chainOf(env, second)?.id).toBe('K1')
    expect(chainOf(env, 99)).toBeUndefined()
    expect(chainOfConversation(env, 'conv-plan')?.id).toBe('K1')
    expect(chainOfConversation(env, 'conv-other')).toBeUndefined()
    // A second chain gets its own number, and a Spec is in one chain at most.
    const third = spec('Third')
    expect(createChain(env, { name: 'Milestone 2', specs: [third] }).id).toBe('K2')
    expect(chainViews(env).map(view => view.id).sort()).toEqual(['K1', 'K2'])
  })

  it('takes a Spec in one chain at most, and changes only what is sent', async () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third')
    createChain(env, { name: 'A', specs: [first, second] })
    expect(await code(() => createChain(env, { name: 'B', specs: [second] }))).toBe('in-another-chain')
    expect(await code(() => createChain(env, { name: 'B', specs: [404] }))).toBe('unknown-spec')
    expect(updateChain(env, 'K1', { specs: [second, first, third] })).toMatchObject({ name: 'A', specs: [second, first, third] })
    expect(updateChain(env, 'K1', { name: 'Renamed' })).toMatchObject({ name: 'Renamed', specs: [second, first, third] })
    expect(readSpecChain(env.projectHome, 'K1')?.name).toBe('Renamed')
    expect(await code(() => loadChain(env, 'K7'))).toBe('unknown-chain')
    expect(await code(() => updateChain(env, 'not-an-id', { name: 'x' }))).toBe('unknown-chain')
  })

  it('is not launched, in a project with several repositories, while a Spec to build does not say which ones it changes', async () => {
    const named = spec('Named', 'saved', ['api']), loose = spec('Loose'), other = spec('Other')
    createChain(env, { name: 'Web', specs: [named, loose, other] })
    env = { ...env, repositories: () => [{ id: 'app', name: 'App' }, { id: 'api', name: 'Api' }] }
    let refusal: unknown
    try { launchChainByPerson(PERSON, env, 'K1') } catch (error) { refusal = error }
    expect(refusal).toMatchObject({ code: 'no-repository', details: [String(loose), String(other)], message: `Specs #${loose}, #${other} do not say which repositories they are built in: App, Api.` })
    expect(loadChain(env, 'K1').state).toBe('draft')
    // One repository only: nothing to name.
    env = { ...env, repositories: () => [{ id: 'app', name: 'App' }] }
    expect(launchChainByPerson(PERSON, env, 'K1').chain.state).toBe('running')
  })

  it('is launched with the same rules for every Spec that has not started, or with none changed at all', async () => {
    const first = spec('First'), second = spec('Second'), draft = spec('Draft', 'intent')
    createChain(env, { name: 'A', specs: [first, second, draft] })
    expect(await code(() => launchChainByPerson(PERSON, env, 'K1'))).toBe('not-saved')
    updateChain(env, 'K1', { specs: [first, second] })
    // A rule that is not one changes nothing, on no Spec, and the chain is not launched.
    expect(await code(() => launchChainByPerson(PERSON, env, 'K1', { rules: { budget: { minutes: 20, spendUsd: 3 }, noProgress: { warnAt: 9, stopAt: 2 } } }))).toBe('invalid-rule')
    expect(loadSpec(env, first).record.rules).toEqual({})
    expect(loadChain(env, 'K1').state).toBe('draft')
    const launched = launchChainByPerson(PERSON, env, 'K1', { rules: { budget: { minutes: 20, spendUsd: 3 } }, engine: { provider: 'codex', model: 'gpt-5' } })
    expect(launched.chain).toMatchObject({ state: 'running', engine: { provider: 'codex', model: 'gpt-5' } })
    expect(launched.changes.map(change => change.record.id)).toEqual([first, second])
    for (const id of [first, second]) expect(specRules(env, loadSpec(env, id).record).rules.budget).toEqual({ minutes: 20, spendUsd: 3 })
    expect(chainView(env, launched.chain)).toMatchObject({ standing: 'working', current: first, members: [{ id: first }, { id: second, waitsFor: first }] })
    // Launched again with nothing to change: nothing is written to the Specs.
    expect(launchChainByPerson(PERSON, env, 'K1').changes).toEqual([])
    // The same rules again are not a change; a rule sent as null goes back to the project's, only where it had left it.
    holdChainByPerson(env, 'K1')
    expect(launchChainByPerson(PERSON, env, 'K1', { rules: { budget: { minutes: 20, spendUsd: 3 }, keepTheBar: null } }).changes).toEqual([])
    holdChainByPerson(env, 'K1')
    expect(launchChainByPerson(PERSON, env, 'K1', { rules: { budget: null } }).changes.map(change => change.record.rules)).toEqual([{}, {}])
  })

  it('is held, launched again and dissolved, and its Specs stay as they are', async () => {
    const first = spec('First')
    createChain(env, { name: 'A', specs: [first] })
    expect(await code(() => holdChainByPerson(env, 'K1'))).toBe('invalid-state')
    launchChainByPerson(PERSON, env, 'K1')
    expect(await code(() => dissolveChain(env, 'K1'))).toBe('invalid-state')
    expect(holdChainByPerson(env, 'K1').state).toBe('held')
    expect(launchChainByPerson(PERSON, env, 'K1').chain.state).toBe('running')
    holdChainByPerson(env, 'K1')
    dissolveChain(env, 'K1')
    expect(chainViews(env)).toEqual([])
    expect(loadSpec(env, first).record.state).toBe('saved')
    expect(chainOf(env, first)).toBeUndefined()
  })
})

describe('a chain, as it is built', () => {
  it('cuts one checkout for its first Spec, on a branch named after the chain, and gives the Spec an agent of its own', async () => {
    const first = spec('First'), second = spec('Second')
    const chain = launchChainByPerson(PERSON, env, createChain(env, { name: 'Milestone 1', specs: [first, second], engine: { provider: 'claude', model: 'sonnet' } }).id).chain
    const deps = startDeps()
    const started = await startChainMember(env, chain, loadSpec(env, first).record, deps)
    expect(deps.prepare).toHaveBeenCalledWith({ repositoryId: 'app', primary: true, branch: 'feat/milestone-1' })
    expect(deps.openConversation).toHaveBeenCalledWith(expect.objectContaining({ id: first }), { provider: 'claude', model: 'sonnet' })
    expect(started.change.record).toMatchObject({ state: 'building', mode: 'alone', conversationId: `conv-of-${first}` })
    expect(readSpecWorkspace(env.projectHome, first)?.repositories).toEqual([{ id: 'app', name: 'App', path: path.join(root, 'wt', 'app'), baseSha: 'base-sha', branch: 'feat/milestone-1', baseBranch: 'main', excludes: ['.claude'] }])
    // The checks on the unchanged code are measured for it, as for any Spec that starts.
    expect(env.verification.baseline).toHaveBeenCalledTimes(1)
  })

  it('gives each Spec the agent of the mission that planned the chain when the person chose none, and says who builds it', async () => {
    const asked: Array<string | undefined> = []
    env = { ...env, chainEngine: conversationId => { asked.push(conversationId); return conversationId === 'mission-codex' ? { provider: 'codex', model: 'gpt-5', effort: 'high' } : { provider: 'claude' } } }
    const first = spec('First'), second = spec('Second')
    const planned = createChain(env, { name: 'Plan', specs: [first, second], conversationId: 'mission-codex' })
    expect(chainView(env, planned).builtBy).toEqual({ provider: 'codex', model: 'gpt-5', effort: 'high' })
    const deps = startDeps()
    await startChainMember(env, launchChainByPerson(PERSON, env, planned.id).chain, loadSpec(env, first).record, deps)
    expect(deps.openConversation).toHaveBeenCalledWith(expect.objectContaining({ id: first }), { provider: 'codex', model: 'gpt-5', effort: 'high' })
    expect(asked).toContain('mission-codex')
    // What the person chose wins over the mission's.
    holdChainByPerson(env, planned.id)
    const chosen = launchChainByPerson(PERSON, env, planned.id, { engine: { provider: 'claude', model: 'opus', effort: 'max' } }).chain
    expect(chainView(env, chosen).builtBy).toEqual({ provider: 'claude', model: 'opus', effort: 'max' })
    // A chain no mission planned: the project's own.
    const loose = createChain(env, { name: 'Loose', specs: [spec('Third')] })
    expect(chainView(env, loose).builtBy).toEqual({ provider: 'claude' })
  })

  it('starts every later Spec in the same checkout, from the commit the branch stands on at that moment', async () => {
    const first = spec('First'), second = spec('Second')
    const chain = launchChainByPerson(PERSON, env, createChain(env, { name: 'Milestone 1', specs: [first, second] }).id).chain
    const deps = startDeps()
    await startChainMember(env, chain, loadSpec(env, first).record, deps)
    head = 'head-after-first'
    const started = await startChainMember(env, chain, loadSpec(env, second).record, deps)
    // Nothing new is cut: the review and the verification of the second Spec see only what it changes.
    expect(deps.prepare).toHaveBeenCalledTimes(1)
    expect(deps.setAside).toHaveBeenCalledWith(expect.objectContaining({ path: path.join(root, 'wt', 'app'), branch: 'feat/milestone-1' }), `before-${second}`)
    expect(readSpecWorkspace(env.projectHome, second)?.repositories).toEqual([{ id: 'app', name: 'App', path: path.join(root, 'wt', 'app'), baseSha: 'head-after-first', branch: 'feat/milestone-1', baseBranch: 'main', excludes: ['.claude'] }])
    expect(started.change.record).toMatchObject({ state: 'building', mode: 'alone', conversationId: `conv-of-${second}` })
    expect(started.setAside).toEqual([])
    expect(deps.conversations).toEqual([`conv-of-${first}`, `conv-of-${second}`])
  })

  it('moves aside what nobody delivered before the next Spec starts, and says where it went', async () => {
    const first = spec('First'), second = spec('Second')
    const chain = launchChainByPerson(PERSON, env, createChain(env, { name: 'M', specs: [first, second] }).id).chain
    const deps = startDeps({ setAside: vi.fn(async (checkout, label) => `${checkout.branch}-set-aside-${label}`) })
    await startChainMember(env, chain, loadSpec(env, first).record, deps)
    // The first one stopped and the person dropped it: its work is still in the checkout.
    changeSpec(PERSON, env, first, (record, at) => discardSpec(stopBuilding(record, { rule: 'budget', reason: 'r' }, at), at))
    const started = await startChainMember(env, chain, loadSpec(env, second).record, deps)
    expect(started.setAside).toEqual([`feat/m-set-aside-before-${second}`])
  })

  it('lets a Spec bring a repository the chain had not touched, on the chain\'s branch', async () => {
    const first = spec('First'), second = spec('Second', 'saved', ['app', 'api'])
    const chain = launchChainByPerson(PERSON, env, createChain(env, { name: 'M', specs: [first, second] }).id).chain
    const deps = startDeps()
    await startChainMember(env, chain, loadSpec(env, first).record, deps)
    await startChainMember(env, chain, loadSpec(env, second).record, deps)
    expect(deps.prepare).toHaveBeenLastCalledWith({ repositoryId: 'api', primary: false, branch: 'feat/m' })
    expect(readSpecWorkspace(env.projectHome, second)?.repositories.map(repository => [repository.id, repository.baseSha, repository.branch])).toEqual([['app', 'head-1', 'feat/m'], ['api', 'base-sha', 'feat/m']])
  })

  it('goes on in the checkout a Spec already has when it is started again', async () => {
    const first = spec('First')
    const chain = launchChainByPerson(PERSON, env, createChain(env, { name: 'M', specs: [first] }).id).chain
    const deps = startDeps()
    await startChainMember(env, chain, loadSpec(env, first).record, deps)
    await startChainMember(env, chain, loadSpec(env, first).record, deps)
    expect(deps.prepare).toHaveBeenCalledTimes(1)
    expect(deps.branchFor).toHaveBeenCalledTimes(1)
  })
})

describe('the supervisor, running over the chains', () => {
  let started: number[], moved: SpecChain[], failNext: string | undefined
  const ports = (): ChainPorts => ({
    projects: () => [{ projectId: 'p1', env }],
    start: vi.fn(async (_project, chainEnv, _chain, record) => {
      if (failNext) { const reason = failNext; failNext = undefined; throw new SpecRecordError('invalid-state', reason) }
      started.push(record.id)
      writeSpecWorkspace(chainEnv.projectHome, record.id, { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a', branch: 'feat/m' }], createdAt: NOW })
      return changeSpec(PERSON, chainEnv, record.id, (current, at) => ({ ...current, state: 'building' as const, mode: 'alone' as const, conversationId: `conv-of-${record.id}`, updatedAt: at }))
    }),
    changed: vi.fn(), moved: (_project, chain) => { moved.push(chain) }, now: () => new Date(clock += 1000),
  })
  beforeEach(() => { started = []; moved = []; failNext = undefined })

  it('a finished chain whose pull request was closed waits for the person, and launched again builds its stopped Specs again in order', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Web', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    for (const id of [first, second]) changeSpec(PERSON, env, id, (record, at) => ({ ...record, state: 'stopped' as const, mode: 'alone' as const, conversationId: `conv-${id}`, stop: { rule: 'prClosed' as const, reason: 'closed', at }, updatedAt: at }))
    // Saved as done before Specrails knew about closed pull requests.
    writeSpecChain(env.projectHome, { ...loadChain(env, 'K1'), state: 'done', doneAt: NOW })
    const p = ports()
    await superviseChains(p)
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'held', heldReason: 'prClosed' })
    expect(chainView(env, loadChain(env, 'K1'))).toMatchObject({ standing: 'stopped', heldReason: 'prClosed' })
    expect(started).toEqual([])
    launchChainByPerson(PERSON, env, 'K1')
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'start', id: first }])
    expect(started).toEqual([first])
  })

  it('a chain whose first Spec the person started by itself runs, and waits for it, even with later steps still Intents', async () => {
    const first = spec('Motor 3D'), later = spec('Camera', 'intent')
    createChain(env, { name: '3D', specs: [first, later] })
    // Started outside the chain (an older Desktop let it): the chain still says it is ready to launch.
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'conv-alone', updatedAt: at }))
    const p = ports()
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: first, why: 'building' }])
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'running' })
    expect(moved.at(-1)).toMatchObject({ id: 'K1', state: 'running' })
    expect(started).toEqual([])
    expect(chainView(env, loadChain(env, 'K1'))).toMatchObject({ standing: 'working', current: first })
  })

  it('a chain not launched whose only Spec was built and finished outside it ends, and one built out of order is left alone', async () => {
    const only = spec('Motor 3D')
    createChain(env, { name: '3D', specs: [only] })
    changeSpec(PERSON, env, only, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'conv-alone', updatedAt: at }))
    deliverSpec(only); finishRail(only)
    const p = ports()
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'done' }])
    expect(loadChain(env, 'K1').state).toBe('done')
    // A later Spec started while an earlier one was not: not adopted, the person sorts it out.
    const a = spec('A'), b = spec('B')
    createChain(env, { name: 'Out of order', specs: [a, b] })
    changeSpec(PERSON, env, b, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'conv-b', updatedAt: at }))
    await superviseChains(p)
    expect(loadChain(env, 'K2').state).toBe('draft')
    expect(started).toEqual([])
  })

  it('starts each Spec when the one before it has finished, and finishes the chain when none is left', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    const p = ports()
    // Not launched: nothing happens.
    expect(await superviseChains(p)).toEqual([])
    launchChainByPerson(PERSON, env, 'K1')
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'start', id: first }])
    expect(p.changed).toHaveBeenCalledTimes(1)
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: first, why: 'building' }])
    // Delivered is not finished: its rail still watches its checks.
    deliverSpec(first, 'https://example.test/pr/7')
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: first, why: 'checks' }])
    // And it says so: the chain shows how its rail stands, not a "delivered" that reads as done.
    expect(chainView(env, loadChain(env, 'K1')).members[0]).toMatchObject({ id: first, state: 'delivered', standing: 'watching-ci' })
    finishRail(first)
    expect(chainView(env, loadChain(env, 'K1')).members[0]).toMatchObject({ id: first, standing: 'delivered' })
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'start', id: second }])
    expect(started).toEqual([first, second])
    // One that stayed on a branch of this computer has no checks to watch.
    deliverSpec(second)
    expect(chainView(env, loadChain(env, 'K1')).members[1]).toMatchObject({ id: second, standing: 'delivered' })
    finishRail(second)
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'done' }])
    expect(moved.at(-1)).toMatchObject({ id: 'K1', state: 'done' })
    expect(chainView(env, loadChain(env, 'K1'))).toMatchObject({ standing: 'done', done: 2, total: 2 })
    // A finished chain is left alone.
    expect(await superviseChains(p)).toEqual([])
  })

  it('notes once since when it waits for them, when its turn comes to an Intent that only they can move on', async () => {
    const first = spec('First'), later = spec('Second', 'intent')
    changeSpec(PERSON, env, later, record => ({ ...record, openQuestions: [{ question: 'How many at once?' }] }))
    createChain(env, { name: 'Web', specs: [first, later] })
    // As when a whole plan is agreed to live: what a later step asks is answered when its turn comes.
    writeSpecChain(env.projectHome, { ...loadChain(env, 'K1'), state: 'running', launchedAt: NOW })
    const p = ports(), asking = () => loadChain(env, 'K1').asking
    await superviseChains(p)
    expect([started, asking()]).toEqual([[first], undefined])
    deliverSpec(first); finishRail(first)
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: later, why: 'intent' }])
    const since = asking()!, told = moved.length
    expect(since).toEqual({ spec: later, at: expect.any(String) })
    await superviseChains(p); await superviseChains(p)
    expect([asking(), moved.length]).toEqual([since, told])
    // A yes of theirs stands, and it goes on by itself once it is read: nobody has to do anything.
    const kept = { then: 'save' as const, at: NOW, stop: () => {}, moved: () => {} }
    keepAgreement(env, { spec: later }, kept)
    await superviseChains(p)
    expect(asking()).toBeUndefined()
    // That yes waits for the answer to what it asks: it is theirs again.
    endKept(env, { spec: later }, kept)
    keepAgreement(env, { spec: later }, { ...kept, asks: true })
    await superviseChains(p)
    expect(asking()).toMatchObject({ spec: later })
    dropKept(env, { spec: later })
  })

  it('never skips a Spec that stopped: the ones behind it wait until it goes on', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports()
    await superviseChains(p)
    changeSpec(PERSON, env, first, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 20 minutes are used up.' }, at))
    for (let pass = 0; pass < 3; pass++) expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: first, why: 'stopped' }])
    expect(started).toEqual([first])
    expect(chainView(env, loadChain(env, 'K1'))).toMatchObject({ standing: 'stopped', current: first, members: [{ id: first, stop: { rule: 'budget' } }, { id: second, waitsFor: first }] })
    // The person drops it: the next one is no longer held.
    changeSpec(PERSON, env, first, (record, at) => discardSpec(record, at))
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'start', id: second }])
  })

  it('does not wait for a Spec whose card was deleted, and has it in its place again when it comes back', async () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third')
    createChain(env, { name: 'M', specs: [first, second, third] })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports(), step = async (): Promise<unknown> => (await superviseChains(p)).map(item => item.step), seen = () => chainView(env, loadChain(env, 'K1'))
    await step()
    changeSpec(PERSON, env, first, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 20 minutes are used up.' }, at))
    deleteCard(first)
    expect(seen()).toMatchObject({ standing: 'working', total: 2, done: 0, current: second })
    expect(seen().members.map(({ id }) => id)).toEqual([second, third])
    expect(await step()).toEqual([{ kind: 'start', id: second }])
    bringBack(first)
    expect(seen()).toMatchObject({ standing: 'working', total: 3, current: second })
    expect(await step()).toEqual([{ kind: 'wait', id: second, why: 'building' }])
    deliverSpec(second); finishRail(second)
    expect(await step()).toEqual([{ kind: 'wait', id: first, why: 'stopped' }])
    expect(seen()).toMatchObject({ standing: 'stopped', current: first })
    expect(started).toEqual([first, second])
  })

  it('starts nothing by itself when a card comes back to a chain that had finished without it', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second], conversationId: 'conv-plan' })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports(), step = async (): Promise<unknown> => (await superviseChains(p)).map(item => item.step)
    await step(); deliverSpec(first); finishRail(first); deleteCard(second)
    expect(await step()).toEqual([{ kind: 'done' }])
    bringBack(second)
    expect(await step()).toEqual([])
    expect(moved.at(-1)).toMatchObject({ id: 'K1', state: 'held' })
    expect(chainView(env, loadChain(env, 'K1'))).toMatchObject({ standing: 'held', total: 2, done: 1, current: second })
    expect(started).toEqual([first])
    launchChainByPerson(PERSON, env, 'K1')
    expect(await step()).toEqual([{ kind: 'start', id: second }])
  })

  it('is not there while every card of it is deleted, and is there again with the first that comes back', () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second], conversationId: 'conv-plan' })
    createChain(env, { name: 'Empty', specs: [] })
    deleteCard(first)
    expect(chainOfConversation(env, 'conv-plan')?.id).toBe('K1')
    deleteCard(second)
    expect(chainViews(env).map(({ id }) => id)).toEqual(['K2'])
    expect([chainOfConversation(env, 'conv-plan'), chainNews(env, loadChain(env, 'K1'))]).toEqual([undefined, null])
    bringBack(second)
    expect(chainNews(env, loadChain(env, 'K1'))).toMatchObject({ id: 'K1', total: 1, members: [{ id: second }] })
    expect(chainOfConversation(env, 'conv-plan')?.id).toBe('K1')
  })

  it('holds the chain, with the reason, when a Spec cannot be started; launching it again tries once more', async () => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports()
    failNext = 'The checkout could not be cut.'
    await superviseChains(p)
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'held', heldReason: `Spec #${first} could not be started: The checkout could not be cut.` })
    expect(moved.at(-1)).toMatchObject({ state: 'held' })
    expect(await superviseChains(p)).toEqual([])
    launchChainByPerson(PERSON, env, 'K1')
    await superviseChains(p)
    expect(started).toEqual([first])
    expect(loadChain(env, 'K1').heldReason).toBeUndefined()
  })

  it('goes on by itself when it was closing that cut the start of a Spec', async () => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports()
    failNext = 'The checkout could not be cut.'
    beginAppProcessQuiescence()
    try { await superviseChains(p) } finally { resetProcessAdmissionForTests() }
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'running' })
    await superviseChains(p)
    expect(started).toEqual([first])
  })

  describe('when a Spec of it cannot be started', () => {
    const ENOSPC = 'ENOSPC: no space left on device'
    /** A chain of one Spec that cannot be started, looked at each minute. Answers when it was tried. */
    async function looked(error: Error, minutes: number, each: (minute: number) => void = () => {}): Promise<number[]> {
      createChain(env, { name: 'M', specs: [spec('First')] }); launchChainByPerson(PERSON, env, 'K1')
      const tried: number[] = [], p: ChainPorts = { ...ports(), now: () => new Date(clock), start: async () => { tried.push((clock - Date.parse(NOW)) / 60_000); throw error } }
      for (let minute = 0; minute <= minutes; minute++, clock += 60_000) { each(minute); await superviseChains(p) }
      return tried
    }
    it.each([
      ['the disk or the repository are in the way', new Error(ENOSPC), [0, 1, 6, 21]],
      ['Specrails fails', new HarnessFailure('The checkout could not be prepared.'), [0, 1, 6, 21]],
      ['the Spec itself does not allow it', new SpecRecordError('no-repository', 'It does not say where it is built.'), [0]],
      ['its chain does not', new SpecChainError('in-another-chain', 'Another chain has it.'), [0]],
    ])('because %s: again while that may pass, and then the chain is held with the reason', async (_why, error, when) => {
      expect(await looked(error, 30)).toEqual(when)
      expect(loadChain(env, 'K1')).toMatchObject({ state: 'held', heldReason: `Spec #1 could not be started: ${error.message}` })
    })
    it('at once when the person launches it again, however long it had to wait', async () => {
      expect(await looked(new Error(ENOSPC), 9, minute => { if (minute === 8) { holdChainByPerson(env, 'K1'); launchChainByPerson(PERSON, env, 'K1') } })).toEqual([0, 1, 6, 8, 9])
      expect(loadChain(env, 'K1').heldReason).toBeUndefined()
    })
  })

  it('does not write over a chain the person held while a Spec was being started', async () => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    const p = ports()
    p.start = vi.fn(async () => { holdChainByPerson(env, 'K1'); throw new Error('late failure') })
    await superviseChains(p)
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'held' })
    expect(loadChain(env, 'K1').heldReason).toBeUndefined()
  })
})

describe('one pull request for the whole chain', () => {
  it('is the chain\'s: it has its name, a part for each Spec delivered so far in order, and is found through the others', () => {
    const first = spec('Export customers'), second = spec('Import customers'), third = spec('Third'), alone = spec('On its own')
    createChain(env, { name: 'Milestone 1', specs: [first, second, third] })
    deliverSpec(first, 'https://example.test/pr/7')
    storeDeliverySummary(env, first, 'The list can be exported.\n')
    const shared = sharedDelivery(env, loadSpec(env, second).record)!
    expect(shared.title).toBe('Milestone 1')
    expect(shared.pullRequests).toEqual([{ repositoryId: 'app', prUrl: 'https://example.test/pr/7' }])
    expect(shared.body('The list can be imported.')).toBe(`## #${first} Export customers\n\nThe list can be exported.\n\n---\n\n## #${second} Import customers\n\nThe list can be imported.\n`)
    // The first one delivered again (it fixed its checks): its part is the new one, in its place.
    storeDeliverySummary(env, second, 'The list can be imported.')
    deliverSpec(second, 'https://example.test/pr/7')
    expect(sharedDelivery(env, loadSpec(env, first).record)!.body('Exported, and the header is fixed.')).toBe(`## #${first} Export customers\n\nExported, and the header is fixed.\n\n---\n\n## #${second} Import customers\n\nThe list can be imported.\n`)
    // The first Spec of a chain has no pull request to join yet; a Spec in no chain delivers as always.
    expect(sharedDelivery(env, loadSpec(env, alone).record)).toBeUndefined()
    const other = spec('Lone start')
    createChain(env, { name: 'Milestone 2', specs: [other] })
    expect(sharedDelivery(env, loadSpec(env, other).record)).toMatchObject({ title: 'Milestone 2', pullRequests: [] })
  })

  it('lets only the last delivery be undone, and keeps a pull request another Spec is still in', () => {
    const first = spec('First'), second = spec('Second'), alone = spec('On its own')
    createChain(env, { name: 'M', specs: [first, second] })
    deliverSpec(first, 'https://example.test/pr/7')
    expect(takeBackInChain(env, first)).toEqual({ allowed: true, keepPullRequests: new Set() })
    deliverSpec(second, 'https://example.test/pr/7')
    expect(takeBackInChain(env, first).allowed).toBe(false)
    expect(takeBackInChain(env, second)).toEqual({ allowed: true, keepPullRequests: new Set(['https://example.test/pr/7']) })
    // Its card is deleted, and what it delivered is still in that pull request.
    deleteCard(first)
    expect(takeBackInChain(env, second)).toEqual({ allowed: true, keepPullRequests: new Set(['https://example.test/pr/7']) })
    expect(sharedDelivery(env, loadSpec(env, second).record)?.pullRequests).toEqual([{ repositoryId: 'app', prUrl: 'https://example.test/pr/7' }])
    expect(takeBackInChain(env, alone)).toEqual({ allowed: true, keepPullRequests: new Set() })
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); env.ownership = ownership })
  const ports = (start: ChainPorts['start']): ChainPorts => ({ projects: () => [{ projectId: 'p1', env }], start, changed: vi.fn(), moved: vi.fn(), now: () => new Date(clock += 1000) })

  it('leaves a chain another computer builds as it is, whatever is asked of it, and reads it as ever', async () => {
    const first = spec('First'), second = spec('Second'), loose = spec('Loose')
    createChain(env, { name: 'M', specs: [first, second] })
    ownership.away = new Map([['K1', 'MacBook'], [`#${first}`, 'MacBook'], [`#${second}`, 'MacBook']])
    const before = loadChain(env, 'K1')
    for (const act of [() => updateChain(env, 'K1', { name: 'Other' }), () => launchChainByPerson(PERSON, env, 'K1'), () => holdChainByPerson(env, 'K1'), () => discardChain(PERSON, env, 'K1', () => {}), () => dissolveChain(env, 'K1')]) expect(await code(act)).toBe('built-elsewhere')
    expect(loadChain(env, 'K1')).toEqual(before)
    expect(chainView(env, before).members).toHaveLength(2)
    // Nor does a Spec it is building join a chain here.
    ownership.away.set(`#${loose}`, 'MacBook')
    expect(await code(() => createChain(env, { name: 'N', specs: [loose] }))).toBe('built-elsewhere')
    const free = spec('Free')
    createChain(env, { name: 'N', specs: [free] })
    expect(await code(() => updateChain(env, 'K2', { specs: [free, loose] }))).toBe('built-elsewhere')
  })

  it('has the other computers told each time a chain is written', () => {
    const first = spec('First')
    ownership.asked = []
    createChain(env, { name: 'M', specs: [first] }); launchChainByPerson(PERSON, env, 'K1'); holdChainByPerson(env, 'K1'); dissolveChain(env, 'K1')
    expect(ownership.asked).toEqual(['publish', 'publish', 'publish', 'publish'])
  })

  it('moves only the chains this computer builds', async () => {
    createChain(env, { name: 'Theirs', specs: [spec('First')] }); createChain(env, { name: 'Nobody\'s', specs: [spec('Second')] })
    launchChainByPerson(PERSON, env, 'K1'); launchChainByPerson(PERSON, env, 'K2')
    ownership.away.set('K1', 'MacBook'); ownership.free.add('K2')
    const start = vi.fn()
    expect(await superviseChains(ports(start))).toEqual([])
    expect(start).not.toHaveBeenCalled()
  })

  it('builds its Specs in their order while another computer builds one of them by itself, and waits for that one in its turn', async () => {
    const [first, second, third] = ['First', 'Second', 'Third'].map(title => spec(title)) as [number, number, number]
    createChain(env, { name: 'M', specs: [first, second, third] }); launchChainByPerson(PERSON, env, 'K1')
    const build = (id: number): unknown => changeSpec(PERSON, env, id, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'c', updatedAt: at }))
    build(second); ownership.away.set(`#${second}`, 'MacBook')
    const start = vi.fn(), steps = async () => (await superviseChains(ports(start))).map(item => item.step)
    expect(await steps()).toEqual([{ kind: 'start', id: first }])
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'closed' as const, updatedAt: at }))
    expect(await steps()).toEqual([{ kind: 'wait', id: second, why: 'building' }])
  })

  it('shows a chain of another computer at its own Spec, and not at the one that is built here by itself', () => {
    const [first, second] = ['First', 'Second'].map(title => spec(title)) as [number, number]
    createChain(env, { name: 'M', specs: [first, second] }); launchChainByPerson(PERSON, env, 'K1')
    changeSpec(PERSON, env, second, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'c', updatedAt: at }))
    writeSpecWorkspace(env.projectHome, second, { createdAt: NOW, repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'own'), baseSha: 'a', branch: 'feat/second' }] })
    const at = (): number | undefined => chainView(env, loadChain(env, 'K1')).current
    // Its checkout is the one the chain shares, when this computer builds the chain too.
    expect(at()).toBe(second)
    ownership.away = new Map([['K1', 'MacBook'], [`#${first}`, 'MacBook']])
    expect(at()).toBe(first)
  })

  it.each(['cloud-offline', 'cloud-not-ready', 'cloud-slow-down'] as const)('tries again at the next pass when the cloud cannot be asked (%s), and holds it for any other refusal', async why => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    const d = startDeps(), p = ports(async (_project, chainEnv, chain, record) => (await startChainMember(chainEnv, chain, record, d)).change)
    ownership.onClaim = () => { throw new OwnershipError(why, 'Not now.') }
    await superviseChains(p); await superviseChains(p)
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'running' })
    expect(d.conversations).toEqual([])
    ownership.onClaim = () => { throw new OwnershipError('earlier-work-elsewhere', 'Spec #9, which goes before it, is not merged yet.') }
    await superviseChains(p)
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'held', heldReason: `Spec #${first} could not be started: Spec #9, which goes before it, is not merged yet.` })
    // With what refused it, for whoever shows it to tell it in the person's language.
    expect(chainViews(env)[0].heldStart).toEqual({ spec: first, code: 'earlier-work-elsewhere', reason: 'Spec #9, which goes before it, is not merged yet.' })
    ownership.onClaim = () => {}
    launchChainByPerson(PERSON, env, 'K1')
    await superviseChains(p)
    expect(loadSpec(env, first).record.state).toBe('building')
  })

  it('leaves for its next look a Spec that is being started already, without waiting for it', async () => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    let cut: () => void = () => {}
    const gate = new Promise<void>(resolve => { cut = resolve })
    const d = startDeps(), prepare = d.prepare
    d.prepare = vi.fn(async input => { await gate; return prepare(input) })
    // The person started it by itself a moment before.
    const byPerson = startBuild(PERSON, env, first, 'live', d, 'conv-person')
    const p = ports(async (_project, chainEnv, chain, record) => (await startChainMember(chainEnv, chain, record, d)).change)
    expect(await superviseChains(p)).toEqual([])
    cut()
    await byPerson
    expect((await superviseChains(p)).map(item => item.step)).toEqual([{ kind: 'wait', id: first, why: 'building' }])
    expect(d.conversations).toEqual([])
    expect(loadSpec(env, first).record).toMatchObject({ mode: 'live', conversationId: 'conv-person' })
  })

  it('writes nothing in a chain another computer took while one of its Specs was being started', async () => {
    const first = spec('First')
    createChain(env, { name: 'M', specs: [first] })
    launchChainByPerson(PERSON, env, 'K1')
    const before = loadChain(env, 'K1')
    const p = ports(vi.fn(async () => { ownership.away = new Map([['K1', 'MacBook'], [`#${first}`, 'MacBook']]); throw new OwnershipError('built-elsewhere', 'On MacBook.', ['MacBook']) }))
    await superviseChains(p)
    expect(loadChain(env, 'K1')).toEqual(before)
    expect(p.moved).not.toHaveBeenCalled()
    // Nor does anything else that writes one.
    expect(await code(() => saveChain(env, { ...before, name: 'Other' }))).toBe('built-elsewhere')
  })

  it('goes on in a fresh checkout, and to a pull request of its own, after a part another computer built and is merged', async () => {
    const first = spec('First'), second = spec('Second'), third = spec('Third')
    createChain(env, { name: 'Milestone 1', specs: [first, second, third] })
    // This computer built the first one, another one the second: both are in.
    writeSpecWorkspace(env.projectHome, first, { createdAt: NOW, repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'old'), baseSha: 'a', branch: 'feat/milestone-1' }] })
    deliverSpec(first, 'https://example.test/pr/7'); deliverSpec(second, 'https://example.test/pr/8')
    const d = startDeps({ branchFor: vi.fn(async () => 'feat/milestone-1-3') })
    await startChainMember(env, loadChain(env, 'K1'), loadSpec(env, third).record, d)
    expect(d.setAside).not.toHaveBeenCalled()
    expect(readSpecWorkspace(env.projectHome, third)!.repositories).toMatchObject([{ branch: 'feat/milestone-1-3', baseSha: 'base-sha' }])
    expect(sharedDelivery(env, loadSpec(env, third).record)).toMatchObject({ title: 'Milestone 1', pullRequests: [] })
  })

  it('names its branch apart from the ones the chain delivered on, though this computer never saw them', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Milestone 1', specs: [first, second] })
    // Built and merged on the other computer: here there is neither a checkout nor the branch.
    deliverSpec(first, 'https://example.test/pr/7'); changeSpec(PERSON, env, first, (record, at) => closeSpec(record, at))
    const d = startDeps({ branchFor: vi.fn(async (_chain, used) => used.has('feat/milestone-1') ? 'feat/milestone-1-2' : 'feat/milestone-1') })
    await startChainMember(env, loadChain(env, 'K1'), loadSpec(env, second).record, d)
    expect(readSpecWorkspace(env.projectHome, second)!.repositories).toMatchObject([{ branch: 'feat/milestone-1-2' }])
    expect(sharedDelivery(env, loadSpec(env, second).record)!.pullRequests).toEqual([])
  })

  it('does not go on in the checkout it had when another computer took the chain, once that part is merged', async () => {
    const [first, second, third] = ['First', 'Second', 'Third'].map(title => spec(title)) as [number, number, number]
    createChain(env, { name: 'Milestone 1', specs: [first, second, third] })
    const old = { createdAt: NOW, left: true as const, repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'old'), baseSha: 'a', branch: 'feat/milestone-1' }] }
    // Begun here; the other computer took it and built the second one, on a branch of its own, and both are in.
    for (const id of [first, second]) writeSpecWorkspace(env.projectHome, id, old)
    for (const [id, pr] of [[first, 7], [second, 8]] as const) { deliverSpec(id, `https://example.test/pr/${pr}`); changeSpec(PERSON, env, id, (record, at) => closeSpec(record, at)) }
    const d = startDeps({ branchFor: vi.fn(async () => 'feat/milestone-1-3'), bringDelivered: vi.fn(async () => undefined) })
    await startChainMember(env, loadChain(env, 'K1'), loadSpec(env, third).record, d)
    expect(readSpecWorkspace(env.projectHome, third)!.repositories).toMatchObject([{ branch: 'feat/milestone-1-3', baseSha: 'base-sha' }])
    // What it had is still where it was.
    expect([d.setAside, d.bringDelivered].map(call => vi.mocked(call!).mock.calls.length)).toEqual([0, 0])
    expect(readSpecWorkspace(env.projectHome, second)).toEqual(old)
  })

  it('goes on in the checkout it had while what it delivered from there is not merged, whatever happened to a Spec after it', async () => {
    const [first, second, third] = ['First', 'Second', 'Third'].map(title => spec(title)) as [number, number, number]
    createChain(env, { name: 'Milestone 1', specs: [first, second, third] })
    for (const id of [first, second]) writeSpecWorkspace(env.projectHome, id, { createdAt: NOW, left: true, repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'old'), baseSha: 'a', branch: 'feat/milestone-1' }] })
    deliverSpec(first, 'https://example.test/pr/7'); changeSpec(PERSON, env, second, (record, at) => discardSpec(record, at))
    const d = startDeps({ bringDelivered: vi.fn(async () => ({ baseSha: 'fork' })) })
    await startChainMember(env, loadChain(env, 'K1'), loadSpec(env, third).record, d)
    expect(d.prepare).not.toHaveBeenCalled()
    expect(readSpecWorkspace(env.projectHome, third)!.repositories).toMatchObject([{ path: path.join(root, 'wt', 'old'), branch: 'feat/milestone-1' }])
    expect(sharedDelivery(env, loadSpec(env, third).record)).toMatchObject({ pullRequests: [{ prUrl: 'https://example.test/pr/7' }] })
  })

  it('discards a chain whole or not at all when another computer has one of its Specs', async () => {
    const [first, second] = ['First', 'Second'].map(title => spec(title)) as [number, number], ownership = new FakeOwnership()
    createChain(env, { name: 'Milestone 1', specs: [first, second] })
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'building' as const, mode: 'alone' as const, conversationId: 'c', updatedAt: at }))
    env.ownership = ownership; ownership.away.set(`#${second}`, 'Mac C')
    const stop = vi.fn()
    expect(await code(() => discardChain(PERSON, env, 'K1', stop))).toBe('built-elsewhere')
    expect(stop).not.toHaveBeenCalled()
    expect([first, second].map(id => loadSpec(env, id).record.state)).toEqual(['building', 'saved'])
  })
})

describe('a chain whose pull request is merged halfway', () => {
  it('goes to a new one with what comes after, also in the same checkout', () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Milestone 1', specs: [first, second] })
    for (const id of [first, second]) writeSpecWorkspace(env.projectHome, id, { createdAt: NOW, repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'one'), baseSha: 'a', branch: 'feat/milestone-1' }] })
    deliverSpec(first, 'https://example.test/pr/7'); storeDeliverySummary(env, first, 'The first part.')
    expect(sharedDelivery(env, loadSpec(env, second).record)!.pullRequests).toEqual([{ repositoryId: 'app', prUrl: 'https://example.test/pr/7' }])
    changeSpec(PERSON, env, first, (record, at) => closeSpec(record, at))
    const shared = sharedDelivery(env, loadSpec(env, second).record)!
    expect(shared.pullRequests).toEqual([])
    expect(shared.body('The second part.')).toBe(`## #${second} Second\n\nThe second part.\n`)
  })
})
