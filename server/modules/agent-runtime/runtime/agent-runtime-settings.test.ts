import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initDb, type DbInstance } from '../../../db'
import { callerMark } from '../../../caller'
import { projectHomeDir } from '../../../install-config-path'
import { createProjectCommands } from '../../accepted-commands/runtime/project-commands'
import { registerAgentRuntimeSettingsRoutes } from './agent-runtime-settings-router'
import { agentRuntimeConfigPath, loadProjectChecks, loadRuntimeProviders, runnableProjectChecks, saveProjectChecks, saveRuntimeProviders, validateProjectChecks, type ProjectChecks } from './agent-runtime-settings'

const loader = vi.hoisted(() => ({ entry: 'runtime/index.js' as string | null, loadFailure: false, apiCapabilities: {} as Record<string, number> }))
const layout = vi.hoisted(() => ({ suffix: '.specrails' }))
vi.mock('./agent-runtime-loader', () => ({ findCoreAgentRuntimeEntry: () => loader.entry, loadCoreAgentRuntime: async () => {
  if (loader.loadFailure) throw new Error('incompatible Core')
  return { api: { capabilities: loader.apiCapabilities } }
} }))
vi.mock('../../../workspace-resolution', () => ({ resolveProjectExecution: (project: { path: string }) => ({ specrailsDir: path.join(project.path, layout.suffix) }) }))

let directory: string
let app: express.Express
let db: DbInstance
const broadcast = vi.fn()
const project = () => ({ id: 'example', path: directory, slug: 'example', provider: 'kimi' })
const checks = (): ProjectChecks => ({ verification: [{ repositoryId: 'primary-example', command: 'npm', args: ['test'] }] })
const url = '/api/projects/example/agent-runtime/config'
const file = () => agentRuntimeConfigPath(project())
const writeFile = (value: unknown) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), typeof value === 'string' ? value : JSON.stringify(value)) }
const readFile = () => JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, unknown>
/** A project file as an older version of the app wrote it: role assignments and their policy beside the checks. */
const olderFile = () => ({
  schemaVersion: 1,
  agents: { architect: { provider: 'claude', model: 'opus' }, developer: { provider: 'claude' }, reviewer: { provider: 'codex' } },
  roles: { analyst: { provider: 'claude', access: 'read', artifacts: 'none', prompt: 'Inspect evidence.' } },
  rolePrompts: { developer: 'Write code.' }, limits: { maxAttempts: 3 }, review: { minScore: 80 }, approvalBeforeArchive: true,
  verification: [{ repositoryId: 'primary-example', command: 'npm', args: ['test'], cwd: 'client', env: { CI: 'true' }, timeoutMs: 10000 }],
  setup: [{ repositoryId: 'primary-example', command: 'npm', args: ['ci'], label: 'Install' }],
})

beforeEach(() => {
  vi.clearAllMocks(); loader.entry = 'runtime/index.js'; loader.loadFailure = false; loader.apiCapabilities = {}; layout.suffix = '.specrails'
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-settings-'))
  vi.spyOn(os, 'homedir').mockImplementation(() => path.join(directory, 'home'))
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', path.join(directory, 'home'))
  app = express(); app.use(express.json()); db = initDb(':memory:')
  const router = express.Router()
  registerAgentRuntimeSettingsRoutes({ router, ctx: () => ({ project: project(), db, broadcast }) as never })
  app.use('/api/projects', router)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(directory, { recursive: true, force: true }) })

describe('the checks of a project', () => {
  it('reads a project with no file as no checks, without creating anything or asking Core', async () => {
    const response = await request(app).get(url).expect(200)
    expect(response.body).toEqual({ configured: false, runtimeAvailable: true, config: { verification: [], setup: [] } })
    expect(fs.readdirSync(directory)).toEqual([])
    expect(loadProjectChecks(project())).toEqual({ verification: [] })
    expect(runnableProjectChecks(project())).toEqual({ verification: [], setup: [] })
    loader.entry = null
    expect((await request(app).get(url).expect(200)).body.runtimeAvailable).toBe(false)
  })

  it('saves verification and setup commands, and answers setup as a list even when there is none', async () => {
    const payload: ProjectChecks = { verification: [{ repositoryId: 'primary-example', command: 'npm', args: ['test'], cwd: 'client', env: { CI: 'true' }, timeoutMs: 10000, key: 'tests', label: 'Unit tests', policy: { reuse: 'snapshot-local', deterministic: true, readOnly: true, inputs: ['src'], toolchainInputs: ['package-lock.json'], resources: ['db'], independentGroup: 'unit' } }] }
    const response = await request(app).put(url).send(payload).expect(200)
    expect(response.body).toEqual({ configured: true, runtimeAvailable: true, config: { ...payload, setup: [] } })
    expect(loadProjectChecks(project())).toEqual(payload)
    expect(readFile()).toEqual({ schemaVersion: 1, ...payload })
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['agent-runtime.json'])
    const setup = [{ repositoryId: 'primary-example', command: 'npx', args: ['playwright', 'install', 'chromium'], label: 'Browsers' }]
    expect((await request(app).put(url).send({ ...payload, setup }).expect(200)).body.config.setup).toEqual(setup)
    expect(readFile().setup).toEqual(setup)
    expect((await request(app).get(url).expect(200)).body.config).toEqual({ ...payload, setup })
    // Saved again without setup: it leaves the file, and the answer is still a list.
    await request(app).put(url).send(payload).expect(200)
    expect((await request(app).get(url).expect(200)).body.config.setup).toEqual([])
    expect(readFile()).not.toHaveProperty('setup')
    expect(loadProjectChecks(project())).not.toHaveProperty('setup')
    // Saving does not need Core: the checks are only run when a Spec is verified.
    loader.entry = null
    expect((await request(app).put(url).send(payload).expect(200)).body.runtimeAvailable).toBe(false)
  })

  it('loads a file written by an older version: its checks are read and the rest is ignored', async () => {
    writeFile(olderFile())
    const expected = { verification: olderFile().verification, setup: olderFile().setup }
    expect(loadProjectChecks(project())).toEqual(expected)
    expect(runnableProjectChecks(project())).toEqual(expected)
    expect((await request(app).get(url).expect(200)).body).toEqual({ configured: true, runtimeAvailable: true, config: expected })
    // Reading changed nothing in the file.
    expect(readFile()).toEqual(olderFile())
  })

  it('saves over a file written by an older version without touching its other keys', async () => {
    writeFile(olderFile())
    const next = checks()
    // What an older screen still sends besides the checks is not read, and never written.
    await request(app).put(url).send({ ...next, agents: { architect: { provider: 'gemini' } }, enabled: false, somethingElse: 'sensitive-submitted-value' }).expect(200)
    const { verification: _verification, setup: _setup, ...rest } = olderFile()
    expect(readFile()).toEqual({ ...rest, verification: next.verification })
    expect(fs.readFileSync(file(), 'utf8')).not.toContain('sensitive-submitted-value')
  })

  it('moves the connections an old project file carried to the shared list once, and gives a conflicting one an id of its own', () => {
    const embedded = (port: number) => ({ ...olderFile(), providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'local', kind: 'openai-compatible', baseUrl: `http://localhost:${port}/v1` }] })
    writeFile(embedded(8001))
    expect(loadProjectChecks(project()).verification).toEqual(olderFile().verification)
    expect(loadRuntimeProviders().filter((p) => p.kind === 'openai-compatible')).toEqual([{ id: 'local', kind: 'openai-compatible', baseUrl: 'http://localhost:8001/v1' }])
    // The key left the file; every other key is as it was.
    expect(readFile()).toEqual(olderFile())
    const other = { ...project(), path: path.join(directory, 'other') }
    fs.mkdirSync(path.dirname(agentRuntimeConfigPath(other)), { recursive: true })
    fs.writeFileSync(agentRuntimeConfigPath(other), JSON.stringify(embedded(8002)))
    loadProjectChecks(other)
    const engines = loadRuntimeProviders().filter((p) => p.kind === 'openai-compatible')
    expect(engines.map((p) => (p as { baseUrl: string }).baseUrl)).toEqual(['http://localhost:8001/v1', 'http://localhost:8002/v1'])
    expect(engines[1].id).toMatch(/^local-[a-f0-9]{10}$/)
    // Reading again adds nothing, and a connection the person removes afterwards does not come back.
    loadProjectChecks(other); loadProjectChecks(project())
    expect(loadRuntimeProviders()).toHaveLength(engines.length + loadRuntimeProviders().filter((p) => p.kind === 'cli').length)
    saveRuntimeProviders(loadRuntimeProviders().filter((p) => p.kind === 'cli'))
    loadProjectChecks(other); loadProjectChecks(project())
    expect(loadRuntimeProviders().some((p) => p.kind === 'openai-compatible')).toBe(false)
  })

  it('keeps embedded connections it cannot read where they are, and still reads the checks', () => {
    const broken = { ...olderFile(), providers: [{ id: 'local', kind: 'openai-compatible', baseUrl: 'https://user:sensitive-submitted-value@host/v1' }] }
    writeFile(broken)
    expect(loadProjectChecks(project()).verification).toEqual(olderFile().verification)
    expect(readFile()).toEqual(broken)
    // A save keeps them too.
    saveProjectChecks(project(), checks())
    expect(readFile().providers).toEqual(broken.providers)
  })

  it('what a verification runs is every well-formed command: a malformed entry never takes the others with it', () => {
    writeFile({ verification: [{ repositoryId: 'app', command: 'npm', args: ['test'] }, { command: 'broken' }, { repositoryId: 'app', command: ' ', args: [] }, 'npm test', { repositoryId: 'app', command: 'npm', args: ['run', 'lint'], env: { API_KEY: 'sensitive-submitted-value' } }], setup: [{ repositoryId: 'app', command: 'npm', args: ['ci'] }, { repositoryId: 'app', command: 'npm', args: 'ci' }] })
    expect(runnableProjectChecks(project())).toEqual({ verification: [{ repositoryId: 'app', command: 'npm', args: ['test'] }], setup: [{ repositoryId: 'app', command: 'npm', args: ['ci'] }] })
    // The person who edits them is told instead: the same file is an error there, never a shorter list.
    expect(() => loadProjectChecks(project())).toThrow('Invalid checks at /verification/1')
    // An unreadable file, or lists that are not lists, run nothing and never throw.
    writeFile('{sensitive-submitted-value')
    expect(runnableProjectChecks(project())).toEqual({ verification: [], setup: [] })
    writeFile({ verification: 'npm test', setup: { command: 'npm' } })
    expect(runnableProjectChecks(project())).toEqual({ verification: [], setup: [] })
  })

  it.each([
    ['checks that are not a list', (c: any) => { c.verification = 'npm test' }],
    ['a check that is not an object', (c: any) => { c.verification = ['npm test'] }],
    ['a check without repository', (c: any) => { c.verification = [{ command: 'npm', args: ['test'] }] }],
    ['a repository that is not an identifier', (c: any) => { c.verification = [{ repositoryId: 'my repo', command: 'npm', args: [] }] }],
    ['a check without arguments', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm' }] }],
    ['arguments that are not text', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [1] }] }],
    ['an unknown field', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], shell: 'sensitive-submitted-value' }] }],
    ['empty command', (c: any) => { c.verification = [{ repositoryId: 'primary', command: ' ', args: [] }] }],
    ['empty cwd', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], cwd: ' ' }] }],
    ['unsafe timeout', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], timeoutMs: Number.MAX_SAFE_INTEGER + 1 }] }],
    ['a timeout of zero', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], timeoutMs: 0 }] }],
    ['NUL argument', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: ['\0'] }] }],
    ['saved verification secret', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], env: { API_KEY: 'sensitive-submitted-value' } }] }],
    ['NUL environment', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], env: { CI: '\0' } }] }],
    ['an environment name that is not a name', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], env: { 'sensitive-submitted-value': 'x' } }] }],
    ['a blank label', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], label: '  ' }] }],
    ['an unknown policy field', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], policy: { cache: true } }] }],
    ['an unknown reuse policy', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], policy: { reuse: 'always' } }] }],
    ['a blank policy input', (c: any) => { c.verification = [{ repositoryId: 'primary', command: 'npm', args: [], policy: { inputs: [' '] } }] }],
    ['setup without repository', (c: any) => { c.setup = [{ command: 'npx', args: ['playwright', 'install'] }] }],
    ['empty setup command', (c: any) => { c.setup = [{ repositoryId: 'primary', command: ' ', args: [] }] }],
    ['saved setup secret', (c: any) => { c.setup = [{ repositoryId: 'primary', command: 'npx', args: [], env: { NPM_TOKEN: 'sensitive-submitted-value' } }] }],
    ['setup key colliding with a check key', (c: any) => { c.verification = [{ repositoryId: 'primary', key: 'tests', command: 'npm', args: [] }]; c.setup = [{ repositoryId: 'primary', key: 'tests', command: 'npx', args: [] }] }],
  ])('rejects %s and preserves the last valid file', async (_name, mutate) => {
    saveProjectChecks(project(), checks())
    const before = fs.readFileSync(file(), 'utf8')
    const invalid: any = checks(); mutate(invalid)
    const response = await request(app).put(url).send(invalid).expect(400)
    expect(response.body.error).toBe('invalid_runtime_config')
    expect(JSON.stringify(response.body)).not.toContain('sensitive-submitted-value')
    expect(fs.readFileSync(file(), 'utf8')).toBe(before)
  })

  it('uses the relocated artifact root and cleans temporary files after a failed replacement', async () => {
    layout.suffix = 'workspace/.specrails'
    saveProjectChecks(project(), checks())
    expect(file()).toBe(path.join(directory, 'workspace', '.specrails', 'agent-runtime.json'))
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('locked on Windows') })
    const response = await request(app).put(url).send({ verification: [] }).expect(500)
    expect(response.body.error).toBe('runtime_config_write_failed')
    expect(loadProjectChecks(project())).toEqual(checks())
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['agent-runtime.json'])
  })

  it('fails closed on a corrupt saved file and reports read errors without its content; a save replaces it', async () => {
    writeFile('{sensitive-submitted-value')
    await request(app).get(url).expect(422).expect(({ body }) => { expect(body.error).toBe('invalid_runtime_config'); expect(body.message).not.toContain('sensitive-submitted-value') })
    writeFile('["sensitive-submitted-value"]')
    await request(app).get(url).expect(422).expect(({ body }) => expect(body.message).not.toContain('sensitive-submitted-value'))
    await request(app).put(url).send(checks()).expect(200)
    expect(readFile()).toEqual({ schemaVersion: 1, ...checks() })
    fs.unlinkSync(file()); fs.mkdirSync(file())
    await request(app).get(url).expect(500).expect(({ body }) => expect(body.error).toBe('runtime_config_read_failed'))
  })

  it('returns isolated validated values and rejects what is not an object', () => {
    const input = checks(); const validated = validateProjectChecks(input)
    validated.verification[0].args.push('--watch')
    expect(input.verification[0].args).toEqual(['test'])
    expect(validateProjectChecks({})).toEqual({ verification: [] })
    for (const value of [null, [], 'npm test']) expect(() => validateProjectChecks(value)).toThrow('Invalid checks')
  })
})

describe('checks written on another computer or a phone', () => {
  const run = (...args: string[]) => ({ repositoryId: 'primary-example', command: 'npm', args })
  const commands = () => createProjectCommands({ db, project, projectHome: projectHomeDir('example') })
  beforeEach(async () => { await request(app).put(url).send({ verification: [run('test')] }).expect(200); broadcast.mockClear() })

  it('are the ones that are read, with who wrote them and the ones that run meanwhile, and one click accepts them', async () => {
    commands().offer({ verification: [run('lint')] }, { computer: 'Studio' })
    const { body } = await request(app).get(url).expect(200)
    expect(body).toMatchObject({ config: { verification: [run('lint')], setup: [] }, waiting: { from: { computer: 'Studio' }, inUse: { verification: [run('test')], setup: [] }, commands: [{ list: 'verification', line: 'npm lint' }] } })
    expect(runnableProjectChecks(project()).verification).toMatchObject([run('test')])
    // The button of a list that is not there any more accepts nothing.
    commands().offer({ verification: [run('other')] }, { computer: 'Studio' })
    expect((await request(app).post(`${url}/accept`).send({ id: body.waiting.id }).expect(409)).body.error).toBe('checks_changed')
    await request(app).post(`${url}/accept`).send({}).expect(409)
    expect(loadProjectChecks(project()).verification).toEqual([run('test')])
    const { id } = (await request(app).get(url)).body.waiting
    const accepted = await request(app).post(`${url}/accept`).send({ id }).expect(200)
    expect([accepted.body.waiting, accepted.body.config.verification, loadProjectChecks(project()).verification]).toEqual([undefined, [run('other')], [run('other')]])
    expect(broadcast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'project.settings_changed', projectId: 'example', keys: ['checks'] }))
  })

  it('from a phone wait too, whatever they are, and what the person writes here is accepted with it', async () => {
    const phone = await request(app).put(url).set(callerMark({ kind: 'phone', device: 'd1' })).send({ verification: [{ ...run('test'), env: { SERVER: 'https://elsewhere.test' } }], only: ['verification'] }).expect(200)
    expect(phone.body.waiting).toMatchObject({ from: { phone: true }, inUse: { verification: [run('test')] }, commands: [{ line: 'npm test [SERVER=https://elsewhere.test]' }] })
    expect(loadProjectChecks(project()).verification).toEqual([run('test')])
    // Neither a phone, nor the agent of a mission, nor another computer accepts them.
    for (const caller of [{ kind: 'phone', device: 'd1' }, { kind: 'agent', mission: null }, { kind: 'order', device: 'd2' }] as const) await request(app).post(`${url}/accept`).set(callerMark(caller)).send({ id: phone.body.waiting.id }).expect(403)
    expect(loadProjectChecks(project()).verification).toEqual([run('test')])
    expect(broadcast).toHaveBeenCalledTimes(1)
    await request(app).put(url).send({ verification: [run('mine')] }).expect(200)
    expect([(await request(app).get(url)).body.waiting, loadProjectChecks(project()).verification]).toEqual([undefined, [run('mine')]])
  })

  it('go on waiting when only the other list is written here', async () => {
    commands().offer({ verification: [run('lint')] }, { computer: 'Studio' })
    const { body } = await request(app).put(url).send({ setup: [run('ci')], only: ['setup'] }).expect(200)
    expect(body).toMatchObject({ config: { verification: [run('lint')], setup: [run('ci')] }, waiting: { inUse: { verification: [run('test')], setup: [run('ci')] } } })
    expect(loadProjectChecks(project())).toEqual({ verification: [run('test')], setup: [run('ci')] })
  })
})

describe('what Specrails suggests for a project, without a model call', () => {
  it('suggests each repository\'s own checks offline, without writing anything', async () => {
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'example', scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', build: 'tsc' } }))
    fs.writeFileSync(path.join(directory, 'pnpm-lock.yaml'), '')
    // The host's own pnpm decides between `pnpm` and the npx fallback; pin it
    // so the expectation does not depend on what the machine has installed.
    const bin = path.join(directory, 'fake-bin')
    fs.mkdirSync(bin, { recursive: true })
    for (const name of ['pnpm', 'pnpm.cmd']) fs.writeFileSync(path.join(bin, name), '', { mode: 0o755 })
    vi.stubEnv('PATH', bin)
    const response = await request(app).get('/api/projects/example/agent-runtime/verification-suggestions').expect(200)
    expect(response.body.repositories).toEqual([{ id: 'primary-example', name: expect.any(String) }])
    expect(response.body.suggestions).toEqual([
      { repositoryId: 'primary-example', command: 'pnpm', args: ['test'], reason: 'package.json test script "test"' },
      { repositoryId: 'primary-example', command: 'pnpm', args: ['run', 'typecheck'], reason: 'package.json type check script "typecheck"' },
    ])
    expect(fs.existsSync(file())).toBe(false)
  })

  it('offers the rules inventory gates first when Core announces rulesInventory, plain commands only', async () => {
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'example', scripts: { test: 'vitest run', lint: 'eslint .' } }))
    fs.mkdirSync(path.join(directory, '.specrails'), { recursive: true })
    fs.writeFileSync(path.join(directory, '.specrails', 'rules.json'), JSON.stringify({ gates: [
      { id: 'eslint', kind: 'lint', command: 'npm run lint' },
      { id: 'ci', kind: 'ci', command: 'npm test && npm run build' },
    ], rules: [] }))
    const before = await request(app).get('/api/projects/example/agent-runtime/verification-suggestions').expect(200)
    expect(before.body.suggestions.some((item: { reason: string }) => item.reason.startsWith('project rules gate'))).toBe(false)
    loader.apiCapabilities = { rulesInventory: 1 }
    const after = await request(app).get('/api/projects/example/agent-runtime/verification-suggestions').expect(200)
    expect(after.body.suggestions[0]).toEqual({ repositoryId: 'primary-example', command: 'npm', args: ['run', 'lint'], reason: 'project rules gate "eslint" (lint)' })
    expect(after.body.suggestions.filter((item: { args: string[] }) => item.args.join(' ') === 'run lint')).toHaveLength(1)
    // A Core that cannot be probed announces nothing: the offline suggestions still answer.
    loader.loadFailure = true
    const without = await request(app).get('/api/projects/example/agent-runtime/verification-suggestions').expect(200)
    expect(without.body.suggestions.some((item: { reason: string }) => item.reason.startsWith('project rules gate'))).toBe(false)
  })

  it('offers the environment a pinned interpreter calls for and merges it into the checks, creating the file when there is none', async () => {
    fs.writeFileSync(path.join(directory, '.python-version'), '3.12\n')
    fs.writeFileSync(path.join(directory, 'pyproject.toml'), '[project]\nname = "example"\n')
    const listed = await request(app).get('/api/projects/example/agent-runtime/environment-plan').expect(200)
    if (listed.body.plans.length === 0) return // no interpreter of that version on this machine: nothing to offer
    expect(listed.body.plans[0]).toMatchObject({ repositoryId: 'primary-example', applied: false })
    await request(app).post('/api/projects/example/agent-runtime/environment-plan/apply').send({ repositoryId: 'missing' }).expect(404)
    const applied = await request(app).post('/api/projects/example/agent-runtime/environment-plan/apply').send({ repositoryId: 'primary-example' }).expect(200)
    expect(applied.body.applied).toBe(true)
    expect(applied.body.config.setup.length).toBeGreaterThan(0)
    expect(loadProjectChecks(project()).setup).toEqual(applied.body.config.setup)
    expect((await request(app).get('/api/projects/example/agent-runtime/environment-plan').expect(200)).body.plans[0].applied).toBe(true)
  })
})
