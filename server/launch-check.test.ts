// What is asked before something is built, over real repositories: only the agents, and what a remote answers to a push, are made up.
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb, type DbInstance } from './db'
import { __resetFetchOriginCache } from './integration-branch'
import { createLaunchCheck, type LaunchCheckDeps } from './launch-check'
import type { ExecResult } from './modules/delivery/runtime/pr-publisher'
import { allAccepted } from './modules/accepted-commands/__fixtures__/all-accepted'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { createChain } from './modules/harness/runtime/chain-service'
import { newIntent, type SpecRecord } from './modules/specs/domain/spec-record'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { defaultGitRunner } from './worktree-manager'

const NOON = '2026-12-24T11:00:00.000Z', FINE: ExecResult = { code: 0, stdout: '', stderr: '' } as ExecResult
let folder: string, db: DbInstance, env: BuildEnv, remote: string, shop: string
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const save = (id: number, more: Partial<SpecRecord> = {}): SpecRecord => writeSpecRecord(env.projectHome, { ...newIntent(id, NOON, { title: `Spec ${id}` }), state: 'saved', savedAt: NOON, ...more })
function check(more: Partial<LaunchCheckDeps> = {}) {
  const ask = vi.fn(async () => {}), run = vi.fn(async () => FINE)
  const look = createLaunchCheck({
    context: () => ({ project: { id: 'p1', slug: 'shop', name: 'Shop', path: shop } as never, db }), envOf: () => env, git: defaultGitRunner, exec: { run }, facts: () => undefined, engineOf: () => ({ provider: 'claude', model: null }),
    quotaResumeAt: () => null, isSignedOut: () => false, detection: async () => ({ providers: { claude: { usable: true, authState: 'authenticated' }, codex: { usable: false } } }) as never, ask, room: async () => 1e12, ...more,
  })
  return { ask, run, look: (what: Parameters<typeof look>[0]['what'] = { spec: 1 }, isByHand = false, engine?: { provider: string }) => look({ projectId: 'p1', what, ...(engine ? { engine } : {}) }, isByHand) }
}
const says = (words: string) => ({ ask: async () => { throw new Error(words) } })

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-check-')); remote = path.join(folder, 'remote.git'); shop = path.join(folder, 'shop')
  __resetFetchOriginCache()
  git(folder, 'init', '-q', '--bare', '-b', 'main', remote); git(folder, 'init', '-q', '-b', 'main', shop); git(shop, 'commit', '-q', '--allow-empty', '-m', 'first'); git(shop, 'remote', 'add', 'origin', remote); git(shop, 'push', '-q', '-u', 'origin', 'main')
  db = initDb(':memory:'); env = { projectHome: path.join(folder, 'home'), ticketStorePath: path.join(folder, 'tickets.json'), commands: allAccepted } as unknown as BuildEnv
  save(1)
})
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }) })

describe('whether it could be built now', () => {
  it('finds nothing missing, and has sent nothing anywhere', async () => {
    const { look, run, ask } = check()
    expect(await look()).toEqual([])
    expect(run.mock.calls).toEqual([['git', ['push', '--dry-run', '--no-verify', 'origin', expect.stringMatching(/^HEAD:refs\/heads\/specrails-check-[0-9a-f]{8}$/)], shop]])
    expect(ask).toHaveBeenCalledTimes(1); expect(git(folder, '--git-dir', remote, 'branch').trim()).toBe('* main')
  })
  it('asks once for all that is looked at together, and again after a while', async () => {
    let now = 0
    save(2); const { look, ask, run } = check({ now: () => now })
    await Promise.all([look(), look({ spec: 2 })]); expect([ask.mock.calls.length, run.mock.calls.length]).toEqual([1, 1])
    now = 61_000; await look(); expect([ask.mock.calls.length, run.mock.calls.length]).toEqual([2, 2])
  })
  it.each([
    ['its session is over', says('API Error: 401 OAuth token has expired. Please run /login'), { code: 'signin', detail: 'Claude' }],
    ['its plan is used up', { ...says("You've hit your weekly limit"), quotaResumeAt: () => '2026-12-26T00:00:00.000Z' }, { code: 'quota', detail: 'Claude', until: '2026-12-26T00:00:00.000Z' }],
    ['it cannot be reached', says("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"), { code: 'network', detail: 'Claude' }],
    ['it is down', says('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), { code: 'provider', detail: 'Claude' }],
  ])('says it when %s', async (_why, agent, lack) => { expect(await check(agent).look()).toMatchObject([lack]) })
  it('does not leave a Spec for another night for what an agent says and nobody knows', async () => { expect(await check(says('Something odd')).look()).toEqual([]) })
  it('asks nothing of an agent that is not installed or is signed out, nor when the person is there', async () => {
    const signedOut = check({ detection: async () => ({ providers: { claude: { usable: true, authState: 'unauthenticated' } } }) as never }), byHand = check(says('API Error: 401 Please run /login'))
    expect(await signedOut.look()).toMatchObject([{ code: 'signin', detail: 'Claude', command: expect.any(String) }]); expect(signedOut.ask).not.toHaveBeenCalled()
    expect(await check().look({ spec: 1 }, false, { provider: 'codex' })).toEqual([{ code: 'agent', detail: 'Codex' }])
    expect(await byHand.look({ spec: 1 }, true)).toEqual([])
  })
  it('says what its repositories lack', async () => {
    const answers = (stderr: string) => check({ exec: { run: async () => ({ ...FINE, code: 128, stderr }) as ExecResult } })
    expect(await answers("fatal: could not read Username for 'https://github.com': terminal prompts disabled").look()).toEqual([{ code: 'push', repository: 'Shop' }])
    expect(await answers('fatal: unable to access: Could not resolve host: github.com').look()).toEqual([{ code: 'fetch', repository: 'Shop' }])
    git(shop, 'remote', 'set-url', 'origin', path.join(folder, 'gone.git')); __resetFetchOriginCache()
    expect(await check().look()).toMatchObject([{ code: expect.stringMatching(/^(fetch|no_access)$/), repository: 'Shop' }])
    fs.rmSync(shop, { recursive: true }); expect(await check().look()).toMatchObject([{ code: 'repository' }])
  })
  it('says that the disk is full, and that its profile is signed out', async () => {
    expect(await check({ room: async () => 1e9 }).look()).toEqual([{ code: 'disk', bytes: 1e9 }])
    expect(await check({ room: async () => { throw new Error('unknown') } }).look()).toEqual([])
    expect(await check({ isSignedOut: () => true }).look()).toEqual([{ code: 'cloud' }])
  })
  it('says what only the person decides of a Spec, or of any of the ones left in its chain', async () => {
    save(1, { rules: { budget: { minutes: 60, spendUsd: 5 } } as never, conversationId: 'c1' }); save(2)
    const used = (workedMs: number, spentUsd: number) => check({ facts: () => ({ workedMs, spentUsd }) as never })
    expect(await used(3_600_000, 0).look()).toEqual([{ code: 'own_limit', minutes: 60 }])
    expect(await used(60_000, 5).look()).toEqual([{ code: 'own_limit', usd: 5 }])
    expect(await used(60_000, 1).look()).toEqual([])
    fs.writeFileSync(env.ticketStorePath, JSON.stringify({ schema_version: '1.5', revision: 1, last_updated: NOON, next_id: 3, tickets: Object.fromEntries([1, 2].map(one => [one, { id: one, title: `Spec ${one}`, status: 'todo' }])) }))
    const { id } = createChain(env, { name: 'Checkout', specs: [1, 2] })
    save(2, { state: 'stopped', stop: { rule: 'personOnly', reason: 'It asks.', at: NOON } as never })
    expect(await check().look({ chain: id })).toEqual([{ code: 'question', only: true }])
    // When they launch it themself, it is asked there.
    expect(await check().look({ chain: id }, true)).toEqual([])
  })
})
