import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { changeSpec } from '../../specs/runtime/spec-records'
import { PERSON } from '../../specs/domain/spec-history'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import type { CheckCommand, VerificationRequest, VerificationResult } from '../domain/verification'
import { measureBaseline, verify, type BuildEnv } from './build-service'
import { coreVerification, type CoreVerification } from './core-verification'
import { presentIntent } from './intent-service'
import { measureBaselineInBackground } from './start-build'
import { readStoredVerification, storeVerification, writeSpecWorkspace } from './spec-workspace'

const NOW = '2026-12-18T10:00:00.000Z'
type Checked = VerificationResult['checks'][number]
let root: string, checks: CheckCommand[]
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()

/** A repository with one commit, and the checkout a Spec is built in. */
function repository(name: string, files: Record<string, string>): { path: string; baseSha: string } {
  const origin = path.join(root, `${name}-origin`), checkout = path.join(root, name)
  for (const [file, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(origin, file)), { recursive: true }); fs.writeFileSync(path.join(origin, file), content) }
  execFileSync('git', ['init', '-q', '-b', 'main', origin]); git(origin, 'add', '-A'); git(origin, 'commit', '-q', '-m', 'base')
  git(origin, 'worktree', 'add', '-q', '-b', `spec-${name}`, checkout)
  return { path: checkout, baseSha: git(checkout, 'rev-parse', 'HEAD') }
}
const environment = (verification: CoreVerification): BuildEnv => ({ projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks, setup: [] }), commands: allAccepted, verification })
function building(env: BuildEnv, repositories: Array<{ id: string; path: string; baseSha: string; excludes?: string[] }>): number {
  const id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Subtract', problem: 'P', outcome: 'It subtracts.', criteria: [{ text: 'sub(3, 1) gives 2.' }] }, 'agent').record.id
  changeSpec(PERSON, env, id, (record, at) => startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), 'live', at, 'conv-1'))
  writeSpecWorkspace(env.projectHome, id, { repositories: repositories.map(each => ({ name: each.id, branch: `spec-${each.id}`, ...each })), createdAt: NOW })
  return id
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unchanged-code-')))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  checks = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('what the unchanged code says, with a stand-in for Core', () => {
  const lint = { repositoryId: 'app', command: 'npm', args: ['run', 'lint'] }
  const words = (check: { command: string; args: string[] }): string => [check.command, ...check.args].join(' ')
  const known = (repositoryId: string, command: string, classification: string): Record<string, unknown> => ({ key: `${repositoryId}:${command}`, repositoryId, command, cwd: '.', classification })
  /** Compares a failure with what was measured, as Core does. `old`: the commands that fail without the work too. `contents`: the content of each repository, by its folder. */
  function standIn(old: string[], contents: Record<string, string> = {}): CoreVerification & { asked: VerificationRequest[]; measured: Array<{ request: VerificationRequest; there: Record<string, string> }> } {
    const asked: VerificationRequest[] = [], measured: Array<{ request: VerificationRequest; there: Record<string, string> }> = []
    const content = (repositories: Array<{ path: string }>): string => repositories.map(each => contents[each.path] ?? 'as it was').join('+')
    return {
      asked, measured,
      identify: async workspace => content(workspace.repositories),
      baseline: vi.fn(async (request: VerificationRequest) => {
        const [first] = request.workspace.repositories, there = Object.fromEntries(fs.readdirSync(first!.path).filter(name => fs.statSync(path.join(first!.path, name)).isFile() && name !== '.git').map(name => [name, fs.readFileSync(path.join(first!.path, name), 'utf8')]))
        measured.push({ request, there })
        return { candidateHash: content(request.workspace.repositories), planHash: 'p', state: { schemaVersion: 1 }, facts: { schemaVersion: 1, commands: request.checks!.map(check => known(check.repositoryId, words(check), old.includes(words(check)) ? 'preexisting' : 'green')) } }
      }),
      verify: async request => {
        asked.push(request)
        const facts = (request.baseline as { commands?: Array<{ repositoryId: string; command: string; classification: string }> } | undefined)?.commands ?? []
        const ran = request.checks!.map((check): Checked => ({ key: words(check), kind: 'check', cwd: '.', exitCode: 1, durationMs: 1, output: '', ...check, class: facts.find(fact => fact.repositoryId === check.repositoryId && fact.command === words(check))?.classification === 'preexisting' ? 'preexisting' : 'new' }))
        const fails = ran.some(check => check.class === 'new')
        return { state: {}, result: { apiVersion: 1, status: fails ? 'failed' : 'passed', deliverable: !fails, reused: false, scoped: false, candidateHash: 'h', planHash: 'p', receiptId: 'r', completedAt: NOW, checks: ran, counts: { passed: 0, new: 0, preexisting: 0, flaky: 0, environment: 0, 'not-run': 0 }, summary: '', fingerprint: 'f', repeats: 0 } }
      },
    }
  }
  const verifying = (env: BuildEnv, id: number, lines: string[] = []): Promise<{ result: VerificationResult }> => verify(env, id, undefined, { onProgress: line => lines.push(line) })

  it('measures a check that fails and of which nothing is known in a copy of its own, once, and leaves nothing behind', async () => {
    const app = repository('app', { 'a.txt': 'as it was\n', '.gitignore': '.env\n' }), core = standIn(['npm run lint']), env = environment(core)
    checks = [lint]
    fs.writeFileSync(path.join(app.path, 'a.txt'), 'the work\n'); fs.writeFileSync(path.join(app.path, 'new.txt'), 'the work\n'); fs.writeFileSync(path.join(app.path, '.env'), 'A=1\n')
    const id = building(env, [{ id: 'app', ...app, excludes: ['.env'] }]), lines: string[] = []
    expect((await verifying(env, id, lines)).result).toMatchObject({ deliverable: true, checks: [{ class: 'preexisting' }] })
    // What it started from, with the environment files a check needs and none of the work.
    expect(core.measured).toMatchObject([{ request: { checks: [lint], workspace: { repositories: [{ id: 'app', baseSha: app.baseSha, exclude: expect.arrayContaining(['.env']) }] } }, there: { 'a.txt': 'as it was\n', '.gitignore': '.env\n', '.env': 'A=1\n' } }])
    expect(core.measured[0]!.there).not.toHaveProperty(['new.txt'])
    expect(lines.join('\n')).toContain('Nothing is known of `npm run lint`')
    expect(fs.existsSync(path.join(env.projectHome, 'specs', String(id), 'unchanged'))).toBe(false)
    expect(git(app.path, 'worktree', 'list').split('\n')).toHaveLength(2)
    expect(fs.readFileSync(path.join(app.path, 'a.txt'), 'utf8')).toBe('the work\n')
    // From then on it is known.
    await verifying(env, id)
    expect([core.asked.length, core.measured.length]).toEqual([3, 1])
  })

  it('leaves a failure to the work when the unchanged code passes, and does not verify again for it', async () => {
    const app = repository('app', { 'a.txt': 'a\n' }), core = standIn([]), env = environment(core)
    checks = [lint]
    const id = building(env, [{ id: 'app', ...app }])
    expect((await verifying(env, id)).result.checks).toMatchObject([{ class: 'new' }])
    await verifying(env, id)
    expect([core.asked.length, core.measured.length]).toEqual([2, 1])
  })

  it('takes the failure for the work when it cannot be measured, without trying again, and clears a copy that was left there', async () => {
    const app = repository('app', { 'a.txt': 'a\n' }), core = standIn(['npm run lint']), env = environment(core)
    checks = [lint]
    const id = building(env, [{ id: 'app', ...app }]), left = path.join(env.projectHome, 'specs', String(id), 'unchanged', 'app')
    git(app.path, 'worktree', 'add', '-q', '--detach', left)
    vi.mocked(core.baseline).mockRejectedValueOnce(new Error('Core is down'))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect((await verifying(env, id)).result.deliverable).toBe(false)
    await verifying(env, id)
    expect(core.baseline).toHaveBeenCalledTimes(1)
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
    expect(git(app.path, 'worktree', 'list').split('\n')).toHaveLength(2)
  })

  it('is cut with the verification that asked for it, and measured the next time', async () => {
    const app = repository('app', { 'a.txt': 'a\n' }), core = standIn(['npm run lint']), env = environment(core), cut = new AbortController()
    checks = [lint]
    const id = building(env, [{ id: 'app', ...app }])
    vi.mocked(core.baseline).mockImplementationOnce(async () => { cut.abort(new Error('stopped')); throw new Error('stopped') })
    await expect(verify(env, id, undefined, { signal: cut.signal })).rejects.toThrow('stopped')
    expect(git(app.path, 'worktree', 'list').split('\n')).toHaveLength(2)
    expect((await verifying(env, id)).result.deliverable).toBe(true)
  })

  it('asks for a check in the words it was measured with, and in the standard ones when it was not', async () => {
    const app = repository('app', { 'a.txt': 'a\n' }), core = standIn(['npm test', 'npm test --silent']), env = environment(core)
    checks = [{ repositoryId: 'app', command: 'npm', args: ['test'] }]
    const id = building(env, [{ id: 'app', ...app }])
    // Measured by a version that wrote it as the project does: the app was updated while the Spec was being built.
    storeVerification(env.projectHome, id, { baseline: { schemaVersion: 1, commands: [known('app', 'npm test', 'preexisting')] } })
    expect((await verifying(env, id)).result.checks).toMatchObject([{ args: ['test'], class: 'preexisting' }])
    expect(core.measured).toEqual([])
    const other = building(env, [{ id: 'app', ...app }])
    await measureBaseline(env, other)
    expect((await verifying(env, other)).result.checks).toMatchObject([{ args: ['test', '--silent'], class: 'preexisting' }])
  })

  it('keeps what was measured of a repository nobody wrote in meanwhile, and measures the other when it is needed', async () => {
    const app = repository('app', { 'a.txt': 'a\n' }), api = repository('api', { 'b.txt': 'b\n' }), contents: Record<string, string> = {}
    const core = standIn(['npm run lint', 'npm run check'], contents), env = environment(core)
    checks = [lint, { repositoryId: 'api', command: 'npm', args: ['run', 'check'] }]
    const id = building(env, [{ id: 'app', ...app }, { id: 'api', ...api }]), measure = vi.mocked(core.baseline).getMockImplementation()!
    // The agent writes in one of them while both are measured.
    vi.mocked(core.baseline).mockImplementationOnce(async (request, options) => { const measured = await measure(request, options); contents[app.path] = 'the work'; return measured })
    await measureBaseline(env, id)
    expect(readStoredVerification(env.projectHome, id).baseline).toMatchObject({ commands: [{ repositoryId: 'api', classification: 'preexisting' }] })
    expect((await verifying(env, id)).result).toMatchObject({ deliverable: true, checks: [{ class: 'preexisting' }, { class: 'preexisting' }] })
    expect(core.measured.map(({ request }) => request.checks!.map(check => check.repositoryId))).toEqual([['app', 'api'], ['app']])
    expect(readStoredVerification(env.projectHome, id).baseline).toMatchObject({ commands: [{ repositoryId: 'api' }, { repositoryId: 'app' }] })
  })
})

// The same with the real Core of this branch, through its command line.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR
describe.skipIf(!core || !fs.existsSync(path.join(core ?? '', 'dist', 'agent-runtime', 'cli.js')))('what the unchanged code says, with the real Core', () => {
  const previous = process.env.SPECRAILS_CORE_RUNTIME_PATH
  beforeEach(() => { process.env.SPECRAILS_CORE_RUNTIME_PATH = path.join(core!, 'dist', 'agent-runtime', 'index.js') })
  afterEach(() => { if (previous === undefined) delete process.env.SPECRAILS_CORE_RUNTIME_PATH; else process.env.SPECRAILS_CORE_RUNTIME_PATH = previous })

  it('tells an old failure of the tests from one of the work, although the work began before they ended', async () => {
    const app = repository('app', {
      'package.json': JSON.stringify({ name: 'app', version: '1.0.0', type: 'module', scripts: { test: 'node --test --test-reporter=spec' } }), 'math.js': 'export const add = (a, b) => a + b\n',
      'old.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\ntest('a slow one', async () => { await new Promise(done => setTimeout(done, 1500)) })\ntest('the old report adds up', () => { assert.equal(1, 2) })\n",
    }), env = environment(coreVerification), id = building(env, [{ id: 'app', ...app }])
    const measured = measureBaselineInBackground('p1', env, id)
    await new Promise(done => setTimeout(done, 1000))
    fs.writeFileSync(path.join(app.path, 'math.js'), 'export const add = (a, b) => a + b\nexport const sub = (a, b) => a - b\n')
    await measured
    expect(readStoredVerification(env.projectHome, id).baseline).toBeUndefined()
    expect((await verify(env, id, undefined)).result).toMatchObject({ deliverable: true, checks: [{ class: 'preexisting' }] })
    // A failure of the work on top of it is still the work's.
    fs.writeFileSync(path.join(app.path, 'sub.test.js'), "import test from 'node:test'\nimport assert from 'node:assert'\nimport { sub } from './math.js'\ntest('it subtracts', () => { assert.equal(sub(3, 1), 1) })\n")
    expect((await verify(env, id, undefined)).result).toMatchObject({ deliverable: false, checks: [{ class: 'new' }] })
  }, 180_000)
})
