import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('./auth', async original => ({ ...await original<typeof import('./auth')>(), loadOrGenerateToken: () => 'cloud-orders-test-token' }))
import { CALLER_HEADER, callerMark, callerOf } from './caller'
import { createOrderHost, type OrderHostDeps } from './cloud-profiles-orders'
import { initDb, updateProjectSettings, type DbInstance } from './db'
import { initDesktopDb, setDesktopSetting } from './desktop-db'
import { createAgentConversation } from './modules/agents/runtime/agent-store'
import { record } from './modules/cloud-profiles/__fixtures__/disk'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { specJobs, startOrJoin } from './modules/harness/runtime/running-jobs'
import { enqueueAgentInput } from './modules/missions/runtime/agent-input-store'
import { LOCAL_OWNERSHIP } from './modules/specs/domain/spec-ownership'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { mutateStore, type Ticket } from './modules/specs/runtime/ticket-store'
import type { ProjectContext, ProjectRegistry } from './project-registry'
import { defaultGitRunner } from './worktree-manager'

let home: string, shop: string, db: DbInstance, projectDb: DbInstance, spent: { error: string; detail: string } | null, providers: Record<string, object>, ran: string[][]
const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
const env = (): BuildEnv => ({ projectHome: path.join(home, 'project'), ticketStorePath: path.join(home, 'tickets.json'), ownership: LOCAL_OWNERSHIP } as unknown as BuildEnv)
const provider = (id: string, change: object = {}) => ({ id, displayName: id === 'claude' ? 'Claude Code' : id, usable: true, authState: 'authenticated', ...change })

function host(change: Partial<OrderHostDeps> = {}) {
  const context = { project: { id: 'shop', slug: 'shop', name: 'Shop', path: shop, provider: 'claude' }, db: projectDb, dailyBudgetRejection: () => spent } as unknown as ProjectContext
  const registry = { desktopDb: db, getContext: (id: string) => id === 'shop' ? context : undefined, listContexts: () => [context] } as unknown as ProjectRegistry
  return createOrderHost({
    registry, db, port: 4200, version: '4.2.0', envOf: id => id === 'shop' ? env() : null, detection: async () => ({ providers }) as never,
    git: { run: (args, cwd) => { ran.push(args); return defaultGitRunner.run(args, cwd) } }, ...change,
  })
}
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-orders-'))); shop = path.join(home, 'shop'); spent = null; ran = []; providers = { claude: provider('claude') }
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  const origin = path.join(home, 'origin'); fs.mkdirSync(origin); git(origin, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(origin, 'README.md'), 'Hello'); git(origin, 'add', '.'); git(origin, 'commit', '-qm', 'First')
  git(home, 'clone', '-q', origin, shop); fs.mkdirSync(path.join(home, 'project'))
  db = initDesktopDb(':memory:'); projectDb = initDb(':memory:')
  writeSpecRecord(env().projectHome, record(1))
})
afterEach(() => { db.close(); projectDb.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); fs.rmSync(home, { recursive: true, force: true }) })

describe('what a build needs before it begins with nobody in front of it', () => {
  it('is there: the last of the repository is brought, and nothing of it changes', async () => {
    const head = (): string => execFileSync('git', ['-C', shop, 'status', '--porcelain=v2', '--branch']).toString(), before = head()
    expect(await host().preflight('shop', { spec: 1 }, undefined)).toBeNull()
    expect([ran.some(([first]) => first === 'fetch'), head()]).toEqual([true, before])
  })
  it('is not: the limit of the day is used up, and nothing else is looked at', async () => {
    spent = { error: 'daily_budget_exceeded', detail: 'The limit of today is used up.' }
    expect(await host().preflight('shop', { spec: 1 }, undefined)).toEqual({ code: 'limit', detail: 'The limit of today is used up.' })
    expect(ran).toEqual([])
  })
  it('is not: the agent cannot work here, whether it is asked for or is the usual one', async () => {
    providers = { claude: provider('claude', { authState: 'unauthenticated' }), codex: provider('codex', { usable: false }) }
    expect((await host().preflight('shop', { spec: 1 }, undefined))?.code).toBe('agent')
    expect((await host().preflight('shop', { spec: 1 }, { provider: 'codex' }))?.code).toBe('agent')
    expect(await host().preflight('shop', { spec: 1 }, { provider: 'nobody' })).toEqual({ code: 'agent', detail: 'nobody' })
    // Not known is not a no: it is known when it works.
    providers = { claude: provider('claude', { authState: 'unknown' }) }
    expect(await host().preflight('shop', { spec: 1 }, { provider: 'claude' })).toBeNull()
  })
  it('is not: the folder is gone, nobody answers for it, or it has not the branch it starts from', async () => {
    updateProjectSettings(projectDb, { integrationBranch: 'release' })
    expect(await host().preflight('shop', { spec: 1 }, undefined)).toEqual({ code: 'base_branch', detail: expect.stringMatching(/: release$/) })
    updateProjectSettings(projectDb, { integrationBranch: '' })
    // What was brought a moment ago is not asked for again: here it is another copy of the repository.
    const gone = shop; shop = path.join(home, 'copy'); git(home, 'clone', '-q', path.join(home, 'origin'), shop); fs.renameSync(path.join(home, 'origin'), path.join(home, 'moved'))
    expect((await host().preflight('shop', { spec: 1 }, undefined))?.code).toBe('fetch')
    shop = path.join(home, 'nowhere')
    expect((await host().preflight('shop', { spec: 1 }, undefined))?.code).toBe('repository')
    expect(fs.existsSync(gone)).toBe(true)
  })
  it.each([
    ['its session of git is missing, which takes the person there', "fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'no_access'],
    ['its key is not one of the repository', 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'no_access'],
    ['the network is, which comes back by itself', 'ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known', 'fetch'],
    ['who has the repository cannot now', 'error: RPC failed; HTTP 503 curl 22 The requested URL returned error: 503', 'fetch'],
  ])('is not: the last of its repository cannot be brought because %s', async (_why, stderr, code) => {
    const refused = { run: async (args: string[], cwd: string) => args[0] === 'fetch' ? { code: 128, stdout: '', stderr } : defaultGitRunner.run(args, cwd) }
    expect((await host({ git: refused }).preflight('shop', { spec: 1 }, undefined))?.code).toBe(code)
  })
  it('of a project that is not loaded nothing can be said', async () => { await expect(host().preflight('other', { spec: 1 }, undefined)).rejects.toThrow('not loaded') })
})

describe('what it says of this computer', () => {
  it('has the agents that can work, which one is the usual, and what they offer', async () => {
    providers = { claude: provider('claude'), codex: provider('codex', { authState: 'unauthenticated' }), other: provider('other') }
    const agents = await host().agents('shop', { spec: 1 })
    expect(agents).toEqual([expect.objectContaining({ id: 'claude', name: 'Claude Code', usual: true })])
    expect(agents[0]!.models.length).toBeGreaterThan(0)
    expect(agents[0]!.models.every(({ id, name }) => !!id && !!name)).toBe(true)
    // It has not arrived here yet: the agents are the same, and none is its own.
    expect((await host().agents('shop', { spec: 99 }))[0]).not.toHaveProperty('usual')
  })
  it('counts the ones that are built alone here, out of the places the person set', () => {
    expect(host().places()).toEqual({ total: 2, taken: 0 })
    setDesktopSetting(db, 'harness_rail_capacity', '3')
    mutateStore(null, env().ticketStorePath, store => { for (const id of [1, 2]) store.tickets[id] = { id, title: `Spec ${id}` } as Ticket })
    writeSpecRecord(env().projectHome, record(1, { state: 'building', mode: 'alone', conversationId: 'm-1' })); writeSpecRecord(env().projectHome, record(2, { state: 'building', mode: 'live', conversationId: 'm-2' }))
    writeSpecWorkspace(env().projectHome, 1, { createdAt: record(1).createdAt, repositories: [{ id: 'primary', name: 'shop', path: shop, branch: 'spec/1', baseSha: 'base' }] })
    expect(host().places()).toEqual({ total: 3, taken: 1 })
    expect(['m-1', 'm-2', 'm-3'].map(mission => host().isRail('shop', mission))).toEqual([true, false, false])
    // Another computer builds it: here it takes no place.
    const elsewhere = { ...env(), ownership: { ...LOCAL_OWNERSHIP, builds: () => false } } as unknown as BuildEnv
    expect(host({ envOf: () => elsewhere }).places().taken).toBe(0)
  })
  it('knows a message by the order that brought it', () => {
    const { id } = createAgentConversation(db, { pinnedProjectId: null })
    enqueueAgentInput(db, { conversationId: id, queueId: 'order-1', text: 'Hi' })
    expect([host().hasMessage(id, 'order-1'), host().hasMessage(id, 'order-2'), host().hasMessage('gone', 'order-1')]).toEqual([true, false, false])
  })
  it('follows the delivery that is under way', async () => {
    let end = (_: unknown): void => {}
    expect(host().deliveryOf('shop', 1)).toBeUndefined()
    const started = startOrJoin(`${specJobs('shop', 1)}deliver`, () => new Promise(done => { end = done }), 0)
    const ending = host().deliveryOf('shop', 1)
    await started; end({ delivered: true })
    expect(await ending).toEqual({ delivered: true })
  })
})

it('calls the routes of the app as an order of that computer, never as the window', async () => {
  const seen: Array<{ url: string; caller: unknown }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { headers: Record<string, string> }) => { seen.push({ url, caller: callerOf({ headers: Object.fromEntries(Object.entries(init.headers).map(([name, value]) => [name.toLowerCase(), value])) }) }); return Response.json({ error: 'rail-full' }, { status: 409 }) }))
  expect(await host().call('PC', 'POST', '/projects/shop/tickets/1/build/start', {})).toMatchObject({ status: 409, body: { error: 'rail-full' } })
  expect(seen).toEqual([{ url: expect.stringMatching(/127\.0\.0\.1:4200\/api\/projects\/shop\/tickets\/1\/build\/start$/), caller: { kind: 'order', device: 'PC' } }])
  expect(Object.keys(callerMark({ kind: 'order', device: 'PC' }))).toEqual([CALLER_HEADER])
})
