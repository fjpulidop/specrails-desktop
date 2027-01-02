import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { execFileSync } from 'child_process'

const verifyMock = vi.fn(), identifyMock = vi.fn(), baselineMock = vi.fn(), prepareMock = vi.fn()
vi.mock('./modules/harness/runtime/core-verification', () => ({ coreVerification: { verify: (...args: unknown[]) => verifyMock(...args), identify: (...args: unknown[]) => identifyMock(...args), baseline: (...args: unknown[]) => baselineMock(...args) } }))
vi.mock('./modules/delivery/runtime/isolated-worktree', async original => ({ ...await original<typeof import('./modules/delivery/runtime/isolated-worktree')>(), prepareIsolatedWorktree: (...args: unknown[]) => prepareMock(...args) }))
const deliverMock = vi.fn(), stopMock = vi.fn(), takeBackMock = vi.fn()
vi.mock('./modules/harness/runtime/deliver-service', () => ({ deliver: (...args: unknown[]) => deliverMock(...args), stop: (...args: unknown[]) => stopMock(...args), takeBackDelivery: (...args: unknown[]) => takeBackMock(...args) }))

const aheadMock = vi.fn()
vi.mock('./modules/harness/runtime/review-service', async original => ({ ...await original<typeof import('./modules/harness/runtime/review-service')>(), reviewAhead: (...args: unknown[]) => aheadMock(...args) }))

// Git answers for real; what GitHub is asked is only written down.
const ghMock = vi.fn(async (_args: string[], _cwd: string) => ({ code: 1, stdout: '', stderr: 'offline' }))
vi.mock('./modules/delivery/runtime/pr-publisher', async original => {
  const actual = await original<typeof import('./modules/delivery/runtime/pr-publisher')>()
  return { ...actual, defaultExec: { run: (command: string, args: string[], cwd: string) => command === 'gh' ? ghMock(args, cwd) : actual.defaultExec.run(command, args, cwd) } }
})

import { NOT_NOW } from './delivery-failure'
import { createProjectRouter } from './project-router'
import { addAgentMessage, archiveAgentConversation, createAgentConversation, deleteAgentConversation, getAgentConversation, softDeleteAgentConversation, unarchiveAgentConversation } from './modules/agents/runtime/agent-store'
import { setMissionHome } from './modules/agents/runtime/mission-home'
import { setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { LIVE_START_TEXT } from './modules/harness/domain/instructions'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { initDb } from './db'
import { initDesktopDb } from './desktop-db'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import { acceptCriteria, applyReaderPass, applyReview, markDelivered, registerProof, saveSpec, stopBuilding } from './modules/specs/domain/spec-record'
import { listSpecChains, readSpecRecord, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { OwnershipError } from './modules/specs/domain/spec-ownership'
import { createChain } from './modules/harness/runtime/chain-service'
import { storeVerification, writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { mergePortsFor, readProjectChecks, readReviewer } from './project-router-tickets-build'
import { branchStandings } from './spec-branch-merge'
import { setDetectedProvidersSupplier } from './provider-selection'
import { HarnessFailure } from './modules/harness/runtime/harness-failure'
import { setHarnessConversationFacts, setHarnessSessionHost } from './modules/harness/runtime/harness-hosts'
import { readRailState } from './modules/harness/runtime/rail-supervisor'
import { personJoined } from './modules/harness/runtime/start-build'
import { loadSpec, changeSpec } from './modules/specs/runtime/spec-records'
import { projectHomeDir } from './install-config-path'
import { endOfJob, runningJob, specJobs } from './modules/harness/runtime/running-jobs'
import { callerMark } from './caller'
import { bindProjectOwnership } from './modules/cloud-profiles/runtime/binding'
import { FakeOwnership } from './modules/harness/__fixtures__/fake-ownership'
import { PERSON } from './modules/specs/domain/spec-history'

// Building a Spec over HTTP: the person starts it; the rest is what the agent asks for.

let tmpDir: string, home: string, previousHome: string | undefined
let app: express.Express
let desktopDb: ReturnType<typeof initDesktopDb>
let broadcast: ReturnType<typeof vi.fn>
const onSpecMoved = vi.fn()
const SPENT_LIMIT = { error: 'daily_budget_exceeded', scope: 'project', budgetUsd: 20, spentUsd: 20, resetsAt: '2026-12-19T00:00:00.000Z', detail: "Today's spend of $20.00 has reached the project's daily limit of $20.00.", action: 'Raise it.' }
let spentLimit: typeof SPENT_LIMIT | null = null
const api = '/api/projects/proj-1'
const NOW = '2026-12-18T10:00:00.000Z'

function createApp(): express.Express {
  broadcast = vi.fn()
  const ctx = { project: { id: 'proj-1', slug: 'proj', name: 'Test', path: tmpDir, db_path: ':memory:', added_at: '', last_seen_at: '' }, db: initDb(':memory:'), queueManager: { getJobs: vi.fn(() => []) } as any, setupManager: {} as any, proposalManager: {} as any, specLauncherManager: {} as any,
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any, broadcast, dailyBudgetRejection: () => spentLimit } as unknown as ProjectContext
  desktopDb = initDesktopDb(':memory:')
  const registry = { desktopDb, getContext: vi.fn(() => ctx), getContextByPath: vi.fn(() => undefined), touchProject: vi.fn(), listContexts: vi.fn(() => [ctx]) } as unknown as ProjectRegistry
  const server = express()
  server.use(express.json())
  server.use('/api/projects', createProjectRouter(registry))
  return server
}
const check = (over: Record<string, unknown> = {}) => ({ key: 'k', kind: 'check', repositoryId: 'app', command: 'npm', args: ['test'], cwd: '.', class: 'passed', exitCode: 0, durationMs: 1, output: '', ...over })
const result = (checks: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => {
  const failing = checks.some(item => item.class === 'new')
  return { apiVersion: 1, status: failing ? 'failed' : 'passed', deliverable: !failing, reused: false, scoped: false, candidateHash: 'hash-1', planHash: 'p', receiptId: 'r', completedAt: NOW, checks,
    counts: { passed: checks.filter(item => item.class === 'passed').length, new: checks.filter(item => item.class === 'new').length, preexisting: checks.filter(item => item.class === 'preexisting').length, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: failing ? 1 : 0, ...over }
}
/** What a delivery needs may not be there: its remote, or the cloud that knows whose turn it is. */
const OFFLINE = new HarnessFailure('The branch could not be pushed: Could not resolve host: github.com', undefined, { of: 'git', why: 'network', said: 'Could not resolve host: github.com' })
const NO_CLOUD = new OwnershipError('cloud-offline', 'Specrails Cloud cannot be reached.')
const envNow = () => ({ projectHome: projectHomeDir('proj'), ticketStorePath: path.join(tmpDir, '.specrails', 'local-tickets.json') })
/** Presents an Intent in the mission. When something else is answered, the failure shows all of it. */
async function presentIntent(input: Record<string, unknown>): Promise<number> {
  const { body } = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-1', problem: 'P', outcome: 'O', ...input })
  expect(body).toMatchObject({ record: { id: expect.any(Number) } })
  return body.record.id
}
/** A saved Spec, ready to be built. */
async function savedSpec(): Promise<number> {
  const id = await presentIntent({ by: 'agent', title: 'Export', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' }] })
  const record = readSpecRecord(projectHomeDir('proj'), id)!
  writeSpecRecord(projectHomeDir('proj'), saveSpec(applyReaderPass(acceptCriteria(record, undefined, NOW), [], text => text, NOW), NOW))
  return id
}

beforeEach(() => {
  spentLimit = null
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-build-routes-'))
  // The project is a Git repository: only those can hold a Spec's work.
  execFileSync('git', ['init', '-q', tmpDir])
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-build-home-'))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = home
  app = createApp()
  for (const mock of [verifyMock, identifyMock, baselineMock, prepareMock, deliverMock, stopMock, takeBackMock, aheadMock]) mock.mockReset()
  setHarnessSessionHost({ acquire: vi.fn(), track: vi.fn(), untrack: vi.fn() } as never)
  identifyMock.mockResolvedValue('hash-1')
  baselineMock.mockResolvedValue({ facts: { status: 'green' }, candidateHash: 'hash-1', planHash: 'p', state: { schemaVersion: 1 } })
  prepareMock.mockResolvedValue({ worktreePath: path.join(tmpDir, 'wt'), branch: 'spec/1-export', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main' })
  verifyMock.mockImplementation(async (req: { only?: string[] }) => ({ state: { schemaVersion: 1 }, result: result(req.only ? [check({ key: req.only[0], kind: 'proof' })] : [check({ key: 'C1', kind: 'proof' }), check()], req.only ? { scoped: true, deliverable: false } : {}) }))
})
afterEach(async () => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  // Git may still be taking one of its checkouts off the disk.
  for (const folder of [tmpDir, home]) await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('a repository nobody has committed to', () => {
  const bareIn = async (id: number): Promise<unknown> => (await request(app).get(`${api}/tickets/${id}/build/state`)).body.noCommits
  it('is said before anything is started in it, and no more once it has a commit', async () => {
    const intent = await presentIntent({ by: 'agent', title: 'Export', criteria: [{ text: 'There is an Export button.' }] }), saved = await savedSpec()
    const bare = [{ id: expect.any(String), name: expect.any(String), hasFiles: expect.any(Boolean) }]
    expect([await bareIn(intent), await bareIn(saved)]).toEqual([bare, bare])
    execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-q', '--allow-empty', '-m', 'First'], { cwd: tmpDir })
    expect([await bareIn(intent), await bareIn(saved)]).toEqual([undefined, undefined])
  })

  it('is said to the agent that presents an Intent in it, and so is that there is no Git at all', async () => {
    const present = async (title: string): Promise<unknown> => (await request(app).post(`${api}/spec-intents`).send({ by: 'agent', title, criteria: [{ text: 'There is an Export button.' }] })).body.notBuildable
    expect(await present('Export')).toBe('no-commits')
    execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-q', '--allow-empty', '-m', 'First'], { cwd: tmpDir })
    expect(await present('Import')).toBeUndefined()
    fs.rmSync(path.join(tmpDir, '.git'), { recursive: true, force: true })
    expect(await present('Print')).toBe('no-git')
  })
})

describe('building a Spec', () => {
  it('starts when the person says so: a checkout, the Spec marked as being built, and the baseline measured behind', async () => {
    const id = await savedSpec()
    // Saved and not started yet: the conversation still knows which Spec is its own.
    expect((await request(app).get(`${api}/conversations/conv-1/spec`)).body).toMatchObject({ id, state: 'saved', summary: { title: 'Export' } })
    expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'sometimes' })).status).toBe(400)
    // Nobody watches the spend of a rail: none is launched while a spending limit is used up. A live build is.
    spentLimit = SPENT_LIMIT
    const refused = await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    expect([refused.status, refused.body.detail]).toEqual([409, SPENT_LIMIT.detail])
    expect(loadSpec({ projectHome: projectHomeDir('proj'), ticketStorePath: path.join(tmpDir, '.specrails', 'local-tickets.json') }, id).record.state).toBe('saved')
    spentLimit = null
    const started = await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    expect(started.status).toBe(200)
    expect(started.body).toMatchObject({ created: true, record: { state: 'building', mode: 'alone' }, workspace: { repositories: [{ branch: 'spec/1-export', baseBranch: 'main' }] } })
    expect(prepareMock.mock.calls[0]![0]).toMatchObject({ ticketId: id, runId: `spec-${id}`, provider: 'claude' })
    expect((await request(app).get(`${api}/tickets/${id}`)).body.ticket.status).toBe('in_progress')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(baselineMock).toHaveBeenCalledTimes(1)
    expect((await request(app).get(`${api}/conversations/conv-1/spec`)).body).toMatchObject({ id, state: 'building' })
    const none = await request(app).get(`${api}/conversations/nobody/spec`)
    expect([none.status, none.body]).toEqual([200, null])
    // An Intent is not built.
    const intent = (await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-2', title: 'T' })).body.record.id
    expect((await request(app).post(`${api}/tickets/${intent}/build/start`).send({ mode: 'live' })).body.error).toBe('not-saved')
  })

  it('says everywhere that it is starting, for as long as its checkout takes', async () => {
    const id = await savedSpec(), told = (): unknown => { const last = broadcast.mock.calls.map(([message]) => message).filter(message => message.type === 'spec_record_updated').at(-1); return [last?.summary.state, last?.summary.starting] }
    let during: unknown
    prepareMock.mockImplementationOnce(async () => { during = [told(), (await request(app).get(`${api}/tickets/${id}/record`)).body.summary.starting]; throw new Error('no room') })
    expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })).status).toBe(502)
    expect([during, told()]).toEqual([[['saved', 'live'], 'live'], ['saved', undefined]])
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' }).expect(200)
    expect(told()).toEqual(['building', undefined])
  })

  it('keeps the order of a chain: only its first Spec starts by itself, and then the chain runs', async () => {
    const first = await savedSpec()
    const record = readSpecRecord(projectHomeDir('proj'), first)!
    const second = (await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-2', by: 'agent', title: 'Import', problem: 'P', outcome: 'O', criteria: [{ text: 'It imports.' }] })).body.record.id
    writeSpecRecord(projectHomeDir('proj'), saveSpec(applyReaderPass(acceptCriteria(readSpecRecord(projectHomeDir('proj'), second)!, undefined, NOW), [], text => text, NOW), NOW))
    expect(record.state).toBe('saved')
    const chain = (await request(app).post(`${api}/spec-chains`).send({ name: 'Plan', specs: [first, second] })).body.chain
    const refused = await request(app).post(`${api}/tickets/${second}/build/start`).send({ mode: 'alone', conversationId: 'conv-2' })
    expect([refused.status, refused.body.error, refused.body.detail]).toEqual([409, 'in-chain', `Spec #${second} is part of the chain «Plan» and comes after #${first}: launch the chain, and its Specs are built in order.`])
    expect(prepareMock).not.toHaveBeenCalled()
    const started = await request(app).post(`${api}/tickets/${first}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    expect(started.status).toBe(200)
    expect((await request(app).get(`${api}/spec-chains/${chain.id}`)).body.chain).toMatchObject({ state: 'running', standing: 'working', current: first })
  })

  it('gives a Spec no conversation defined a conversation of its own when it is started, so its rail has an agent', async () => {
    const id = await savedSpec()
    const home = projectHomeDir('proj')
    const { conversationId: _origin, ...withoutConversation } = readSpecRecord(home, id)!
    writeSpecRecord(home, withoutConversation)
    const started = await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
    expect(started.status).toBe(200)
    const conversationId = started.body.record.conversationId as string
    expect(conversationId).toMatch(/^[0-9a-f-]{36}$/)
    expect(getAgentConversation(desktopDb, conversationId)).toMatchObject({ pinned_project_id: 'proj-1', title: `#${id} Export` })
    // Started again, it goes on with the same one.
    expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })).body.record.conversationId).toBe(conversationId)
  })

  it('gives a live build its go-ahead: the agent starts once, and a rail is left to its supervisor', async () => {
    const startAutomaticTurn = vi.fn(async () => 'started' as const)
    setAgentChatManager({ startAutomaticTurn, notifyConversationCreated: vi.fn() } as unknown as AgentChatManager)
    try {
      const id = await savedSpec()
      expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })).status).toBe(200)
      expect(startAutomaticTurn).toHaveBeenCalledTimes(1)
      expect(startAutomaticTurn).toHaveBeenCalledWith('conv-1', LIVE_START_TEXT, expect.objectContaining({ label: 'Specrails' }))
      // Pressed again while it builds: no second go-ahead.
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })
      expect(startAutomaticTurn).toHaveBeenCalledTimes(1)
      const alone = await savedSpec()
      await request(app).post(`${api}/tickets/${alone}/build/start`).send({ mode: 'alone', conversationId: 'conv-2' })
      expect(startAutomaticTurn).toHaveBeenCalledTimes(1)
    } finally { setAgentChatManager(null) }
  })

  it('takes the agent’s decisions, amendments and proofs, and says what is left', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.gaps.map((gap: { kind: string }) => gap.kind)).toEqual(['proof', 'verification', 'review'])
    const decided = await request(app).post(`${api}/tickets/${id}/build/decisions`).send({ text: 'Comma as separator.', reason: 'It is the standard.' })
    expect(decided.body.decision).toMatchObject({ id: 'D1', by: 'agent' })
    expect((await request(app).post(`${api}/tickets/${id}/build/decisions`).send({ text: 'x' })).body.error).toBe('reason-required')
    const amended = await request(app).post(`${api}/tickets/${id}/build/amendments`).send({ change: 'changed', criterionId: 'C1', text: 'There is an Export button in the toolbar.', reason: 'No room in the list.' })
    expect(amended.body.amendment).toMatchObject({ id: 'A1', state: 'applied', by: 'agent' })
    const command = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'] }
    const proven = await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ criterionId: 'C1', kind: 'test', command })
    expect(proven.status).toBe(200)
    expect(proven.body).toMatchObject({ proof: { criterionId: 'C1', kind: 'test', passedOn: 'hash-1' }, verification: { status: 'passed', scoped: true } })
    expect((await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ criterionId: 'C2', kind: 'note', note: 'Open the list.' })).body.proof).toMatchObject({ kind: 'note' })
    expect((await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ criterionId: 'C1', kind: 'sermon' })).status).toBe(400)
    expect(broadcast.mock.calls.filter(call => call[0].type === 'spec_record_updated').length).toBeGreaterThanOrEqual(5)
  })

  it('refuses a proof that does not pass, with the output that says why', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
    verifyMock.mockResolvedValueOnce({ state: {}, result: result([check({ key: 'C1', kind: 'proof', class: 'new', exitCode: 1, output: 'FAIL export.test.ts', detail: 'It fails.' })], { scoped: true }) })
    const refused = await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'x', args: [] } })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'proof-mismatch', details: ['FAIL export.test.ts'] })
  })

  it('verifies, tells what is the change’s from what was already there, and answers "still running" when it takes long', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
    verifyMock.mockResolvedValueOnce({ state: { n: 1 }, result: result([check({ key: 'C1', kind: 'proof', class: 'new', exitCode: 1, output: 'FAIL', detail: 'Broken.' }), check({ class: 'preexisting', exitCode: 1, detail: 'Fails in exactly the same tests on the unchanged code.' })]) })
    const verified = await request(app).post(`${api}/tickets/${id}/build/verify`).send({})
    expect(verified.body.verification).toMatchObject({ status: 'failed', deliverable: false, counts: { new: 1, preexisting: 1 } })
    expect(verified.body.verification.checks).toMatchObject([{ criterion: 'C1', class: 'new', output: 'FAIL' }, { class: 'preexisting' }])
    let finish: (value: unknown) => void = () => {}
    verifyMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const waiting = await request(app).post(`${api}/tickets/${id}/build/verify`).send({ waitMs: 10 })
    expect(waiting.status).toBe(202)
    expect(waiting.body).toMatchObject({ running: true })
    const joined = request(app).post(`${api}/tickets/${id}/build/verify`).send({ waitMs: 5_000 }).then(response => response)
    await new Promise(resolve => setTimeout(resolve, 20))
    finish({ state: { n: 2 }, result: result([check()]) })
    expect((await joined).body.verification).toMatchObject({ status: 'passed', deliverable: true })
    expect(verifyMock).toHaveBeenCalledTimes(2)
  })

  it('tells how a delivery ended to whoever was told that it goes on, instead of doing it again', async () => {
    const id = await savedSpec(), send = (body: object) => request(app).post(`${api}/tickets/${id}/build/deliver`).send(body), key = `${specJobs('proj-1', id)}deliver`
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    let end: (value: unknown) => void = () => undefined
    deliverMock.mockImplementationOnce(() => new Promise(resolve => { end = resolve }))
    const proofs = [{ criterionId: 'C2', kind: 'note', note: 'Open the list.' }]
    expect((await send({ proofs, waitMs: 5 })).body).toMatchObject({ running: true })
    end({ delivered: false, step: 'verification', reason: 'The verification does not pass: something fails because of the change.' })
    await vi.waitFor(() => expect(runningJob(key)).toBeUndefined())
    expect((await send({ waitMs: 5_000 })).body).toMatchObject({ delivered: false, step: 'verification' })
    expect(deliverMock).toHaveBeenCalledTimes(1)
    // They have it: the next one is a delivery of its own.
    deliverMock.mockResolvedValueOnce({ delivered: false, step: 'review', reason: 'The reviewer left findings that block.' })
    expect((await send({ waitMs: 5_000 })).body).toMatchObject({ delivered: false, step: 'review' })
    expect(deliverMock).toHaveBeenCalledTimes(2)
  })

  it('labels a failure of Specrails as such, never as a refusal', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
    verifyMock.mockRejectedValueOnce(new Error('spawn node ENOENT'))
    const failed = await request(app).post(`${api}/tickets/${id}/build/verify`).send({})
    expect(failed.status).toBe(502)
    expect(failed.body).toEqual({ error: 'specrails_failure', detail: 'spawn node ENOENT' })
    expect((await request(app).post(`${api}/tickets/999/build/verify`).send({})).status).toBe(404)
    // Neither did it fail when what it needed was not there: whoever shows it says so in their own words.
    deliverMock.mockRejectedValueOnce(new HarnessFailure("The agent's turn ended as failed: usage limit", undefined, { of: 'claude', why: 'quota', said: 'usage limit' }))
    const away = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({})
    expect([away.status, away.body]).toEqual([502, { error: 'specrails_failure', detail: "The agent's turn ended as failed: usage limit", away: { of: 'claude', why: 'quota' } }])
  })

  it('reads the project’s own checks from its settings, and none when there are no settings', () => {
    expect(readProjectChecks({ slug: 'proj', path: tmpDir })).toEqual({ checks: [], setup: [] })
    fs.mkdirSync(path.join(tmpDir, '.specrails'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.specrails', 'agent-runtime.json'), JSON.stringify({ verification: [{ repositoryId: 'app', command: 'npm', args: ['test'] }, { command: 'broken' }], setup: [{ repositoryId: 'app', command: 'npm', args: ['ci'] }] }))
    expect(readProjectChecks({ slug: 'proj', path: tmpDir })).toEqual({ checks: [{ repositoryId: 'app', command: 'npm', args: ['test'] }], setup: [{ repositoryId: 'app', command: 'npm', args: ['ci'] }] })
  })

  it('runs the gate when a delivery is asked for, with the reviewer the project chose, and passes on what it says', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    deliverMock.mockResolvedValueOnce({ delivered: false, step: 'review', reason: 'The reviewer left findings that block.', findings: [{ id: 'R1', blocking: true, text: 'x' }] })
    const refused = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({})
    expect(refused.status).toBe(200)
    expect(refused.body).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1' }] })
    const [, , calledId, dependencies, options] = deliverMock.mock.calls[0]!
    expect(calledId).toBe(id)
    expect(dependencies.review).toMatchObject({ scope: 'proj', reviewer: { driver: 'claude', model: 'sonnet' } })
    expect(options.acceptOpenFindings).toBeUndefined()
    // Only the person's word lets findings through.
    deliverMock.mockResolvedValueOnce({ delivered: false, step: 'review', reason: 'r', forPerson: true })
    await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ acceptOpenFindings: true })
    expect(deliverMock.mock.calls[1]![4].acceptOpenFindings).toBe(true)
    // Without anybody to open its reviewer, the person reads which one is not there.
    setHarnessSessionHost(null)
    const later = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({})
    expect([later.status, later.body.away]).toEqual([502, { of: 'claude', why: 'engine' }])
  })

  it.each<[string, Error, string]>([
    ['its remote', OFFLINE, 'Could not resolve host: github.com'],
    ['whether it is still its turn', NO_CLOUD, NO_CLOUD.message],
  ])('says of a delivery that cannot reach %s that it cannot be now: alone it goes out by itself later, and live the person is told', async (_what, error, said) => {
    for (const mode of ['live', 'alone'] as const) {
      const id = await savedSpec()
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode, conversationId: 'conv-1' })
      deliverMock.mockRejectedValueOnce(error)
      const { status, body } = await request(app).post(`${api}/tickets/${id}/build/deliver`).set(callerMark({ kind: 'agent', mission: 'conv-1' })).send({})
      expect([status, body]).toEqual([409, { error: 'not-now', detail: error.message, details: [NOT_NOW[mode]] }])
      if (mode === 'alone') expect(readRailState(envNow() as never, id)?.deliver).toMatchObject({ of: 'git', why: 'network', said, tries: 1 })
    }
  })

  it('tells the person why the cloud did not let it go out by its own code, which their window has words for', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })
    deliverMock.mockRejectedValueOnce(NO_CLOUD)
    const { status, body } = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ byPerson: true })
    expect([status, body.error]).toEqual([409, 'cloud-offline'])
  })

  it('tells the windows how a delivery ended also when nobody waits for its answer, and what it was let out with', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    let end: (value: unknown) => void = () => undefined
    deliverMock.mockImplementationOnce(() => new Promise(resolve => { end = resolve }))
    const answer = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ byPerson: true, acceptFindings: ['R1'], waitMs: 0 })
    expect([answer.status, answer.body.running]).toEqual([202, true])
    expect(deliverMock.mock.calls[0]![4]).toMatchObject({ byPerson: true, acceptFindings: ['R1'] })
    const promise = endOfJob(`${specJobs('proj-1', id)}deliver`)!
    broadcast.mockClear()
    end({ delivered: true, change: { record: loadSpec(envNow(), id).record, cardChanged: false }, pullRequests: [], summary: '', withOpenFindings: true, unreviewedChanges: false })
    expect(await promise).toMatchObject({ delivered: true })
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'spec_record_updated', ticketId: id }))
    // It has ended, and whoever was told that it goes on still finds how, without starting another one.
    expect(await endOfJob(`${specJobs('proj-1', id)}deliver`)).toMatchObject({ delivered: true })
    expect(deliverMock).toHaveBeenCalledTimes(1)
  })

  describe('one call of the agent for several things', () => {
    const command = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'] }
    const building = async (mode: 'live' | 'alone' = 'alone'): Promise<number> => { const id = await savedSpec(); await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode, conversationId: 'conv-1' }); return id }

    it('tells the agent of a mission which checkouts its Spec is built in, once it has them', async () => {
      const id = await savedSpec(), ofMission = async () => (await request(app).get(`${api}/conversations/conv-1/spec`)).body
      expect(await ofMission()).toMatchObject({ id, repositories: [] })
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })
      expect((await ofMission()).repositories).toEqual([{ id: expect.any(String), name: expect.any(String), path: path.join(tmpDir, 'wt') }])
    })

    it('goes on telling it which Spec it built while the next one is defined in the same mission', async () => {
      const id = await building('live')
      changeSpec(PERSON, envNow() as never, id, (record, at) => markDelivered(record, { branch: 'spec/1-export', prUrl: 'https://github.com/o/r/pull/7', commit: 'sha1' }, at))
      const next = await presentIntent({ title: 'Import', criteria: [{ text: 'There is an Import button.' }] })
      expect((await request(app).get(`${api}/conversations/conv-1/spec`)).body).toMatchObject({ id: next, state: 'intent', repositories: [], build: { id, repositories: [{ path: path.join(tmpDir, 'wt') }] } })
    })

    it('records several decisions, or none when one of them has no reason', async () => {
      const id = await building(), send = (decisions: unknown) => request(app).post(`${api}/tickets/${id}/build/decisions`).send({ decisions })
      expect((await send([{ text: 'Semicolons.', reason: 'Their Excel.' }, { text: 'Fixed the linter.', reason: 'It stood in the way.', outsideSpec: true }])).body.decisions).toMatchObject([{ id: 'D1' }, { id: 'D2', outsideSpec: true }])
      expect((await send([{ text: 'Dates as they are.', reason: 'r' }, { text: 'x' }])).body.error).toBe('reason-required')
      expect(loadSpec(envNow(), id).record.decisions.map(item => item.id)).toEqual(['D1', 'D2'])
    })

    it('takes a decision with the words of the person as theirs, and only then what they settled themselves is replaced', async () => {
      const mission = createAgentConversation(desktopDb, { provider: 'claude', model: 'sonnet' }).id, id = await savedSpec()
      setAgentChatManager({ isBusy: () => true, abort: vi.fn(), startAutomaticTurn: vi.fn() } as unknown as AgentChatManager)
      try {
        await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission })
        // They have had it in front for a while: what they write now is about it.
        writeSpecRecord(projectHomeDir('proj'), { ...readSpecRecord(projectHomeDir('proj'), id)!, wordedAt: new Date(Date.now() - 60_000).toISOString() })
        const decide = (body: object) => request(app).post(`${api}/tickets/${id}/build/decisions`).set(callerMark({ kind: 'agent', mission })).send(body)
        await decide({ text: 'Commas.', reason: 'The standard.' })
        const theirs = { text: 'Semicolons.', reason: 'They asked for it.', replaces: ['D1'], words: 'better with semicolons' }
        expect((await decide(theirs)).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('That is not something they wrote since') })
        addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content: 'Better with semicolons' })
        expect((await decide(theirs)).body.decision).toMatchObject({ id: 'D2', by: 'person', replaces: ['D1'], said: { text: 'Better with semicolons' } })
        expect((await decide({ text: 'Tabs.', reason: 'Shorter.', replaces: ['D2'] })).body.error).toBe('person-only')
        expect(loadSpec(envNow(), id).record.decisions.map(item => [item.id, item.replacedBy])).toEqual([['D1', 'D2'], ['D2', undefined]])
      } finally { setAgentChatManager(null) }
    })

    it('keeps what was left empty until the person, and nobody else, says that it is filled in', async () => {
      const id = await building(), filledIn = (is: boolean) => request(app).put(`${api}/tickets/${id}/build/decisions/D1/filled-in`)
      await request(app).post(`${api}/tickets/${id}/build/decisions`).send({ text: 'The phone is empty (config/shop.json).', reason: 'Only they know it.', beforePublishing: true })
      for (const caller of [{ kind: 'agent', mission: 'conv-1' }, { kind: 'app' }] as const) expect((await filledIn(true).set(callerMark(caller)).send({ filledIn: true })).body.error).toBe('person-only')
      expect((await filledIn(true).send({ filledIn: true })).body.record.decisions[0]).toMatchObject({ beforePublishing: true, filledIn: { at: expect.any(String) } })
      expect((await filledIn(false).send({ filledIn: false })).body.record.decisions[0]).not.toHaveProperty('filledIn')
      expect((await request(app).put(`${api}/tickets/${id}/build/decisions/D7/filled-in`).send({ filledIn: true })).status).toBe(404)
    })

    it('writes why a remark of the review stays before it delivers', async () => {
      const id = await building()
      changeSpec(PERSON, envNow() as never, id, (record, at) => applyReview(record, { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: false, quick: true, about: 'defect', text: 'The focus is lost.' }] }, at).record)
      deliverMock.mockResolvedValue({ delivered: false, step: 'verification', reason: 'A check fails.' })
      const leaving = (left: object[]) => request(app).post(`${api}/tickets/${id}/build/deliver`).send({ left })
      expect((await leaving([{ id: 'R9', reason: 'x' }])).body.error).toBe('unknown-finding')
      expect(deliverMock).not.toHaveBeenCalled()
      expect((await leaving([{ id: 'R1', reason: 'Nothing there takes it.' }])).body.step).toBe('verification')
      expect(loadSpec(envNow(), id).record.findings[0]).toMatchObject({ left: 'Nothing there takes it.' })
    })

    it('registers the proofs that pass, and says of each of the others why not', async () => {
      const id = await building()
      const answer = await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }, { criterionId: 'C9', kind: 'note', note: 'n' }] })
      expect(answer.status).toBe(200)
      expect(answer.body).toMatchObject({ proven: ['C1', 'C2'], refused: [{ criterionId: 'C9', error: 'unknown-criterion' }], verification: { status: 'passed' } })
      expect(loadSpec(envNow(), id).record.proofs.map(proof => proof.criterionId).sort()).toEqual(['C1', 'C2'])
      expect((await request(app).post(`${api}/tickets/${id}/build/proofs`).send({ proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'sermon' }] })).status).toBe(400)
      expect(verifyMock).toHaveBeenCalledTimes(1)
    })

    it('takes with the delivery what was not registered: the decisions are written also when it stops at a step', async () => {
      const id = await building()
      deliverMock.mockResolvedValueOnce({ delivered: false, step: 'verification', reason: 'A check fails.' })
      const answer = await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ proofs: [{ criterionId: 'C1', kind: 'test', command }], decisions: [{ text: 'Semicolons.', reason: 'Their Excel.' }] })
      expect(answer.body).toMatchObject({ delivered: false, step: 'verification' })
      expect(deliverMock.mock.calls[0]![4]).toMatchObject({ proofs: [{ criterionId: 'C1', kind: 'test', command }] })
      expect(loadSpec(envNow(), id).record.decisions.map(item => item.text)).toEqual(['Semicolons.'])
      expect((await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ proofs: [{ criterionId: 'C1', kind: 'sermon' }] })).status).toBe(400)
      expect(deliverMock).toHaveBeenCalledTimes(1)
    })

    it('says what the person left for after it once it is delivered, only when they are there to be offered it', async () => {
      const deliveredOf = async (mode: 'live' | 'alone'): Promise<unknown> => {
        const id = await building(mode)
        const change = changeSpec(PERSON, envNow() as never, id, (record, at) => markDelivered({ ...record, later: ['Import them too.'] }, { branch: 'spec/1-export', commit: 'sha1' }, at))
        deliverMock.mockResolvedValueOnce({ delivered: true, change, pullRequests: [], summary: 's', withOpenFindings: false, unreviewedChanges: false })
        return (await request(app).post(`${api}/tickets/${id}/build/deliver`).send({})).body.later
      }
      expect([await deliveredOf('live'), await deliveredOf('alone')]).toEqual([['Import them too.'], undefined])
    })

    it('has the work read while its agent tries it, with how each criterion will be shown, and the delivery waits for that reading', async () => {
      const id = await building()
      let end: (value: unknown) => void = () => undefined
      aheadMock.mockImplementationOnce(() => new Promise(resolve => { end = resolve }))
      deliverMock.mockImplementation(async (...args: unknown[]) => { await (args[4] as { reading?: Promise<unknown> }).reading; return { delivered: false, step: 'review', reason: 'r' } })
      const ahead = (body: object) => request(app).post(`${api}/tickets/${id}/build/review-ahead`).send(body)
      const answer = await ahead({ proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C9', kind: 'note', note: 'n' }], decisions: [{ text: 'Semicolons.', reason: 'Their Excel.' }] })
      expect([answer.status, answer.body.reading, answer.body.refused.map((item: { criterionId: string }) => item.criterionId)]).toEqual([202, true, ['C9']])
      expect(loadSpec(envNow(), id).record.decisions.map(item => item.text)).toEqual(['Semicolons.'])
      const [, calledId, , candidate, running] = aheadMock.mock.calls[0]!
      expect([calledId, candidate.proofs.map((proof: { criterionId: string }) => proof.criterionId), running.map((item: { key?: string }) => item.key)]).toEqual([id, ['C1'], ['C1']])
      // Nothing is registered before it runs.
      expect(loadSpec(envNow(), id).record.proofs).toEqual([])

      const delivery = request(app).post(`${api}/tickets/${id}/build/deliver`).send({}).then(response => response.body)
      await vi.waitFor(() => { expect(deliverMock).toHaveBeenCalledTimes(1) })
      expect((await ahead({})).body.error).toBe('invalid-state')
      const { record } = loadSpec(envNow(), id)
      end({ change: { record, cardChanged: false } })
      expect(await delivery).toMatchObject({ step: 'review' })
      expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'spec_record_updated', ticketId: id }))

      // None is due: whoever builds it just goes on.
      aheadMock.mockReturnValueOnce(undefined)
      expect((await ahead({})).body).toEqual({ reading: false, refused: [] })
      expect((await ahead({ proofs: [{ criterionId: 'C1', kind: 'sermon' }] })).status).toBe(400)
    })

    it('looks for the yes that the agent passes on in what the person wrote in that mission once they were asked', async () => {
      const mission = createAgentConversation(desktopDb, { provider: 'claude', model: 'sonnet' }).id, id = await savedSpec()
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission })
      deliverMock.mockResolvedValueOnce({ delivered: false, step: 'confirmation', reason: 'r', forPerson: true })
      await request(app).post(`${api}/tickets/${id}/build/deliver`).send({ personSaidYes: true, words: 'yes, deliver it' })
      expect(deliverMock.mock.calls[0]![4]).toMatchObject({ personSaidYes: true, words: 'yes, deliver it' })
      const { theirYes } = deliverMock.mock.calls[0]![3] as { theirYes(words: string, askedAt: string): { no?: string; told?: string } }
      const { created_at } = addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content: 'Yes, deliver it' }), at = Date.parse(`${created_at.replace(' ', 'T')}Z`)
      const asked = (msBefore: number): string => new Date(at - msBefore).toISOString()
      const NOT_WRITTEN = { no: expect.stringContaining('not something they wrote since they were asked') }
      expect([theirYes('yes, deliver it', asked(60_000)), theirYes('go ahead', asked(60_000)), theirYes('', asked(60_000))]).toEqual([{}, NOT_WRITTEN, NOT_WRITTEN])
      // Written before they were asked, or before they could read it.
      expect([theirYes('yes, deliver it', asked(-60_000)), theirYes('yes, deliver it', asked(1_000))]).toEqual([NOT_WRITTEN, NOT_WRITTEN])
      // It goes with when the agent had last told them something: what it did after that they had not seen.
      const says = (msBefore: number): string => { const time = asked(msBefore); addAgentMessage(desktopDb, { conversationId: mission, role: 'assistant', content: 'Done.', span: { startedAt: time, endedAt: time } }); return time }
      const told = says(20_000); says(1_000)
      expect(theirYes('yes, deliver it', asked(60_000))).toEqual({ told })
      // Theirs, and no yes.
      addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content: 'Which files did you touch?' })
      expect(theirYes('Which files did you touch?', asked(60_000))).toEqual({ no: 'They ask something, and a question is not a yes. Answer it, and ask them whether to deliver it.' })
    })

    it('says that it waits for their word and where it can be seen meanwhile, and not before', async () => {
      const shop = net.createServer().listen(0, '127.0.0.1')
      await new Promise(resolve => shop.once('listening', resolve))
      const { port } = shop.address() as net.AddressInfo
      try {
        const mission = createAgentConversation(desktopDb, { provider: 'claude', model: 'sonnet' }).id, id = await savedSpec()
        const seeAt = async (): Promise<unknown> => (await request(app).get(`${api}/tickets/${id}/build/state`)).body.seeAt
        const waits = async (): Promise<unknown[]> => await Promise.all(['build/state', 'record'].map(async (path) => (await request(app).get(`${api}/tickets/${id}/${path}`)).body.summary.waits))
        await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission })
        addAgentMessage(desktopDb, { conversationId: mission, role: 'assistant', content: `The export is ready: http://localhost:${port}/orders. Shall I deliver it?` })
        expect(await seeAt()).toBeUndefined()
        expect(await waits()).toEqual([undefined, undefined])
        changeSpec(PERSON, envNow(), id, (record, at) => applyReview(registerProof(registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test'] } }, at), { criterionId: 'C2', kind: 'note', note: 'Seen.' }, at), { kind: 'full', candidateHash: 'hash-1', summary: 'Fine.', findings: [] }, at).record)
        storeVerification(projectHomeDir('proj'), id, { standing: { candidateHash: 'hash-1', deliverable: true, status: 'passed' } as never })
        expect(await seeAt()).toEqual({ local: [`http://localhost:${port}/orders`], network: [] })
        expect(await waits()).toEqual(['word', 'word'])
        // Delivered: the question is answered.
        changeSpec(PERSON, envNow(), id, (record, at) => markDelivered(record, { branch: 'spec/1-export', prUrls: [], deliveredAt: at, candidateHash: 'hash-1' } as never, at))
        expect(await seeAt()).toBeUndefined()
        expect(await waits()).toEqual([undefined, undefined])
      } finally { shop.close() }
    })

    it('waits less than the agent does: past that, the agent would take the call for lost', async () => {
      const previous = process.env.CODEX_HOME
      process.env.CODEX_HOME = path.join(home, 'codex')
      fs.mkdirSync(process.env.CODEX_HOME, { recursive: true })
      fs.writeFileSync(path.join(process.env.CODEX_HOME, 'config.toml'), '[mcp_servers.specrails]\ncommand = "node"\ntool_timeout_sec = 15\n')
      try {
        const id = await building()
        const ask = (provider: string) => request(app).post(`${api}/tickets/${id}/build/verify`).set(callerMark({ kind: 'agent', mission: createAgentConversation(desktopDb, { provider, model: null }).id })).send({ waitMs: 5_000 })
        let finish: (value: unknown) => void = () => {}
        verifyMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        expect((await ask('codex')).status).toBe(202)
        setTimeout(() => finish({ state: { n: 1 }, result: result([check()]) }), 50)
        expect((await ask('claude')).status).toBe(200)
      } finally { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous }
    })
  })

  describe('a delivery that takes longer than the call that asked for it', () => {
    let end: (value: unknown) => void, busy: boolean, mission: string
    const startAutomaticTurn = vi.fn(async (_mission: string, _text: string) => 'started' as const)
    const ask = (id: number, body: object = {}) => request(app).post(`${api}/tickets/${id}/build/deliver`).set(callerMark({ kind: 'agent', mission })).send(body)
    const BLOCKED = { delivered: false, step: 'review', reason: 'One finding blocks.', findings: [{ id: 'R1', text: 'It fails with no clients', blocking: true }] }
    async function asked(mode: 'live' | 'alone' = 'live'): Promise<number> {
      mission = createAgentConversation(desktopDb, { provider: 'claude', model: 'sonnet' }).id
      const id = await savedSpec()
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode, conversationId: mission })
      startAutomaticTurn.mockClear()
      deliverMock.mockImplementationOnce(() => new Promise(resolve => { end = resolve }))
      expect((await ask(id, { waitMs: 0 })).status).toBe(202)
      return id
    }
    beforeEach(() => { busy = true; startAutomaticTurn.mockClear(); setAgentChatManager({ startAutomaticTurn, notifyConversationCreated: vi.fn(), isBusy: () => busy, abort: vi.fn() } as unknown as AgentChatManager) })
    afterEach(() => { setAgentChatManager(null) })

    it('is told to the agent that ended its turn without its answer', async () => {
      await asked()
      busy = false
      end(BLOCKED)
      await vi.waitFor(() => expect(startAutomaticTurn).toHaveBeenCalledTimes(1), { timeout: 5_000 })
      expect(startAutomaticTurn.mock.calls[0]!.slice(0, 2)).toEqual([mission, expect.stringContaining('R1: It fails with no clients')])
    })

    it.each<[string, Error, string]>([
      ['its remote cannot be reached', OFFLINE, NOT_NOW.live],
      ['the cloud cannot', NO_CLOUD, NOT_NOW.live],
      ['Specrails fails', new HarnessFailure('The commit could not be read.'), 'Call deliver again once; if it ends the same way, tell the person.'],
    ])('is told to it too when it could not go out because %s, with what to do about it', async (_why, error, next) => {
      await asked()
      busy = false
      end(Promise.reject(error))
      await vi.waitFor(() => expect(startAutomaticTurn).toHaveBeenCalledTimes(1), { timeout: 5_000 })
      expect(startAutomaticTurn.mock.calls[0]![1]).toBe(`The delivery you asked for ended without a result: ${error.message} ${next}`)
    })

    it('is not told to one that asked again and has it, nor on a rail, whose supervisor makes it go on', async () => {
      const id = await asked()
      const again = ask(id, { waitMs: 5_000 }).then(response => response)
      await new Promise(resolve => setTimeout(resolve, 30))
      end(BLOCKED)
      expect((await again).body).toMatchObject({ step: 'review' })
      busy = false
      await asked('alone')
      end(BLOCKED)
      await new Promise(resolve => setTimeout(resolve, 2_300))
      expect(startAutomaticTurn).not.toHaveBeenCalled()
    })

    it('says nothing of a build that was stopped meanwhile', async () => {
      const id = await asked()
      await request(app).post(`${api}/tickets/${id}/build/stop-by-person`)
      busy = false
      end(BLOCKED)
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(startAutomaticTurn).not.toHaveBeenCalled()
    })
  })

  describe('stopped by the person', () => {
    const stopIt = (id: number) => request(app).post(`${api}/tickets/${id}/build/stop-by-person`)

    it('says so in its record first, and then cuts what was running for it and the turn of its agent', async () => {
      const seen: string[] = [], id = await savedSpec(), abort = vi.fn((_: string) => { seen.push(loadSpec(envNow(), id).record.state) })
      setAgentChatManager({ abort, startAutomaticTurn: vi.fn(async () => 'started'), notifyConversationCreated: vi.fn() } as unknown as AgentChatManager)
      try {
        for (const mode of ['live', 'alone']) {
          await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode, conversationId: 'conv-1' })
          deliverMock.mockImplementationOnce((...[, , , , { signal }]: unknown[] & { 4: { signal: AbortSignal } }) => new Promise((_, reject) => signal.addEventListener('abort', () => { seen.push(loadSpec(envNow(), id).record.state); reject(signal.reason) })))
          const delivery = request(app).post(`${api}/tickets/${id}/build/deliver`).send({}).then(answer => answer)
          await vi.waitFor(() => expect(runningJob(`${specJobs('proj-1', id)}deliver`)).toBeDefined())
          await vi.waitFor(() => expect(deliverMock).toHaveBeenCalled())
          const stopped = await stopIt(id)
          expect(stopped.body.record).toMatchObject({ state: 'stopped', stop: { rule: 'person', reason: 'The person stopped the build.' } })
          expect((await delivery).status).toBe(409)
          expect(seen.splice(0)).toEqual(['stopped', 'stopped'])
          expect(abort).toHaveBeenLastCalledWith('conv-1')
          deliverMock.mockClear()
        }
        // It is stopped already: there is nothing to stop, and nobody is cut.
        abort.mockClear()
        expect((await stopIt(id)).status).toBe(409)
        expect(abort).not.toHaveBeenCalled()
      } finally { setAgentChatManager(null) }
    })

    it('is also what deleting its card does, by itself or with others: out of Rails until it is brought back, stopped', async () => {
      const abort = vi.fn(), rails = async () => (await request(app).get(`${api}/spec-rails`)).body.rails
      setAgentChatManager({ abort, startAutomaticTurn: vi.fn(async () => 'started'), notifyConversationCreated: vi.fn() } as unknown as AgentChatManager)
      try {
        for (const remove of [(id: number) => request(app).delete(`${api}/tickets/${id}`), (id: number) => request(app).post(`${api}/tickets/bulk`).send({ op: 'trash', ids: [id] })]) {
          const id = await savedSpec()
          await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
          expect(await rails()).toMatchObject([{ id, standing: 'queued' }])
          expect((await remove(id)).status).toBe(200)
          expect(readSpecRecord(projectHomeDir('proj'), id)).toMatchObject({ state: 'stopped', stop: { rule: 'cardDeleted', reason: 'Its card was deleted while it was being built.' } })
          expect(abort.mock.calls.splice(0)).toEqual([['conv-1']])
          expect(await rails()).toEqual([])
          await request(app).post(`${api}/tickets/${id}/restore`)
          expect(await rails()).toMatchObject([{ id, standing: 'stopped' }])
          // Nothing is built for it now: deleting it again cuts nobody.
          await remove(id)
          expect(abort).not.toHaveBeenCalled()
        }
      } finally { setAgentChatManager(null) }
    })

    it('comes first when its Spec is discarded, from its panel or by its card, alone or with others: nobody goes on with it', async () => {
      const abort = vi.fn(), move = (id: number, status: string) => request(app).patch(`${api}/tickets/${id}`).send({ status })
      setAgentChatManager({ abort, startAutomaticTurn: vi.fn(async () => 'started'), notifyConversationCreated: vi.fn() } as unknown as AgentChatManager)
      try {
        for (const discard of [
          (id: number) => request(app).post(`${api}/tickets/${id}/record/discard`).send({}),
          (id: number) => move(id, 'cancelled'),
          (id: number) => request(app).post(`${api}/tickets/bulk`).send({ op: 'update', ids: [id], patch: { status: 'cancelled' } }),
        ]) {
          const id = await savedSpec(), card = async () => (await request(app).get(`${api}/tickets/${id}`)).body.ticket.status
          await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
          broadcast.mockClear()
          expect((await discard(id)).status).toBe(200)
          expect(abort.mock.calls.splice(0)).toEqual([['conv-1']])
          expect([loadSpec(envNow(), id).record.state, await card()]).toEqual(['discarded', 'cancelled'])
          // The windows are told that it was discarded, and not that it stopped.
          expect(broadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'spec_record_updated').map(({ summary }) => summary.state)).toEqual(['discarded'])
          // Taken back, it is stopped with its work where it was: nobody is building it.
          expect((await move(id, 'in_progress')).status).toBe(200)
          expect(loadSpec(envNow(), id).record).toMatchObject({ state: 'stopped', stop: { rule: 'person' } })
          await discard(id)
          expect(loadSpec(envNow(), id).record.state).toBe('discarded')
          expect(abort).not.toHaveBeenCalled()
        }
      } finally { setAgentChatManager(null) }
    })

    it('never by an agent, nor by the app itself', async () => {
      const id = await savedSpec()
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
      for (const caller of [{ kind: 'agent', mission: 'conv-1' }, { kind: 'app' }] as const) expect((await stopIt(id).set(callerMark(caller))).body).toMatchObject({ error: 'person-only' })
      expect(loadSpec(envNow(), id).record.state).toBe('building')
      for (const caller of [{ kind: 'order', device: 'd1' }] as const) expect((await stopIt(id).set(callerMark(caller))).status).toBe(200)
    })
  })

  it('lists the Specs that are built alone, and tells what each has worked and spent', async () => {
    const id = await savedSpec()
    expect((await request(app).get(`${api}/spec-rails`)).body).toEqual({ rails: [], capacity: 2 })
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    const facts = vi.fn(() => ({ turnLive: true, held: 'no' as const, workedMs: 90_000, spentUsd: 0.75, turnsEnded: 3 }))
    setHarnessConversationFacts(facts)
    try {
      const rails = await request(app).get(`${api}/spec-rails`)
      expect(rails.body.rails).toMatchObject([{ id, title: 'Export', standing: 'queued', conversationId: 'conv-1', workedMs: 90_000, spentUsd: 0.75, limit: { minutes: 240, spendUsd: null }, criteria: { total: 2, proven: 0 } }])
      expect(facts).toHaveBeenCalledWith('conv-1', NOW)
      const state = await request(app).get(`${api}/tickets/${id}/build/state`)
      expect(state.body).toMatchObject({ standing: 'queued', delivering: false, usage: { workedMs: 90_000, spentUsd: 0.75, turns: 3, turnLive: true, held: 'no' } })
      expect(state.body.lastVerification).toBeUndefined()
      await request(app).post(`${api}/tickets/${id}/build/verify`).send({})
      expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.lastVerification).toMatchObject({ status: 'passed', deliverable: true, at: NOW, candidateHash: 'hash-1', checks: [{ criterion: 'C1', class: 'passed' }, { kind: 'check', class: 'passed' }] })
      // With the person present it is no rail: no row, no standing.
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live' })
      expect((await request(app).get(`${api}/spec-rails`)).body.rails).toEqual([])
      expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.standing).toBeUndefined()
    } finally { setHarnessConversationFacts(null) }
  })

  it('lets the agent stop with the person there only when they ask for it', async () => {
    const mission = createAgentConversation(desktopDb, { provider: 'codex', model: 'gpt-6-luna' }).id, id = await savedSpec(), abort = vi.fn()
    setAgentChatManager({ isBusy: () => true, abort, startAutomaticTurn: vi.fn() } as unknown as AgentChatManager)
    try {
      const say = (content: string) => addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content })
      const stopIt = (body: object = {}) => request(app).post(`${api}/tickets/${id}/build/stop`).set(callerMark({ kind: 'agent', mission })).send({ reason: 'They asked for it.', ...body })
      for (const [message, words] of [['stop', undefined], ['Déjalo aquí por hoy, mañana seguimos', 'Déjalo aquí por hoy, mañana seguimos']] as const) {
        await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission })
        say('Go on with it')
        expect((await stopIt()).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('The person is here') })
        say('¿Cuánto falta?')
        expect((await stopIt({ words: '¿Cuánto falta?' })).body.error).toBe('person-only')
        say(message)
        expect((await stopIt({ words })).body).toMatchObject({ stopped: true, stop: { rule: 'person', reason: 'They asked for it.' } })
        expect(loadSpec(envNow(), id).record.state).toBe('stopped')
      }
      // Its turn goes on: it has to tell them.
      expect(abort).not.toHaveBeenCalled()
    } finally { setAgentChatManager(null) }
  })

  it('says since when it waits and when it is tried again, and the person may have it tried now', async () => {
    const id = await savedSpec(), retry = () => request(app).post(`${api}/tickets/${id}/build/retry`)
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    // Its engine is there: there is nothing to try.
    expect((await retry()).status).toBe(409)
    const wait = { why: 'provider' as const, engine: 'claude', since: NOW, last: NOW, tries: 1, next: '2026-12-18T10:01:00.000Z', said: 'The service answers 529.' }
    setHarnessConversationFacts(() => ({ turnLive: false, held: 'provider', wait, workedMs: 0, spentUsd: null, turnsEnded: 1 }))
    try {
      const shown = { standing: 'paused-provider', wait: { since: NOW, next: wait.next, said: wait.said } }
      expect((await request(app).get(`${api}/spec-rails`)).body.rails).toMatchObject([shown])
      expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body).toMatchObject(shown)
      expect((await retry().set(callerMark({ kind: 'agent', mission: 'conv-1' }))).body).toMatchObject({ error: 'person-only' })
      expect((await retry().set(callerMark({ kind: 'order', device: 'd1' }))).body).toEqual({ retrying: 'claude' })
      // One that is over waits for nothing, whatever its engine does.
      changeSpec(PERSON, envNow(), id, (record, at) => stopBuilding(record, { rule: 'personOnly', reason: 'No key.' }, at))
      const { standing, wait: left } = (await request(app).get(`${api}/tickets/${id}/build/state`)).body
      expect([standing, left]).toEqual(['stopped', undefined])
    } finally { setHarnessConversationFacts(null) }
  })

  it('says of one that the person wrote to that it goes back to its rail by itself, and of one that they started live, nothing', async () => {
    const id = await savedSpec(), goesBack = async (): Promise<unknown> => (await request(app).get(`${api}/tickets/${id}/build/state`)).body.goesBack
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', conversationId: 'conv-1' })
    expect(await goesBack()).toBeUndefined()
    personJoined(envNow() as never, 'conv-1')
    expect(await goesBack()).toBe(true)
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live' })
    expect(await goesBack()).toBeUndefined()
  })

  it('lets a rail stop only when nobody is there to ask', async () => {
    const id = await savedSpec()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: 'conv-1' })
    const refused = await request(app).post(`${api}/tickets/${id}/build/stop`).set(callerMark({ kind: 'agent', mission: 'conv-1' })).send({ reason: 'No key.' })
    expect(refused.body.error).toBe('person-only')
    expect(stopMock).not.toHaveBeenCalled()
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
    stopMock.mockImplementationOnce((by: Parameters<typeof changeSpec>[0], env: Parameters<typeof changeSpec>[1], specId: number, input: { rule: 'personOnly'; reason: string }) => changeSpec(by, env, specId, (record, at) => stopBuilding(record, input, at)))
    const stopped = await request(app).post(`${api}/tickets/${id}/build/stop`).send({ reason: 'The payment API key is missing.' })
    expect(stopped.body).toMatchObject({ stopped: true, stop: { rule: 'personOnly', reason: 'The payment API key is missing.' } })
    expect(loadSpec({ projectHome: projectHomeDir('proj'), ticketStorePath: path.join(tmpDir, '.specrails', 'local-tickets.json') }, id).record.state).toBe('stopped')
  })

  it('records the rule a rail stops by: the machine or the bar when the agent names it, else what only a person has', async () => {
    for (const [sent, recorded] of [['machine', 'machine'], ['keepTheBar', 'keepTheBar'], ['budget', 'personOnly'], [undefined, 'personOnly']] as const) {
      const id = await savedSpec()
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone' })
      stopMock.mockImplementationOnce((by: Parameters<typeof changeSpec>[0], env: Parameters<typeof changeSpec>[1], specId: number, input: { rule: 'personOnly'; reason: string }) => changeSpec(by, env, specId, (record, at) => stopBuilding(record, input, at)))
      const stopped = await request(app).post(`${api}/tickets/${id}/build/stop`).send({ reason: 'Port 80 needs root.', ...(sent ? { rule: sent } : {}) })
      expect(stopped.body.stop).toMatchObject({ rule: recorded, reason: 'Port 80 needs root.' })
    }
  })

  it('picks the reviewer the project set, else the conversation’s, else the project’s provider', () => {
    const projectHome = projectHomeDir('proj')
    expect(readReviewer(projectHome, undefined, undefined)).toEqual({ driver: 'claude', model: 'sonnet' })
    expect(readReviewer(projectHome, { provider: 'codex', model: 'gpt-x', reasoning_effort: 'high' }, 'claude')).toEqual({ driver: 'codex', model: 'gpt-x', effort: 'high' })
    fs.mkdirSync(projectHome, { recursive: true })
    fs.writeFileSync(path.join(projectHome, 'spec-reviewer.json'), JSON.stringify({ driver: 'claude', model: 'opus', effort: 'max' }))
    expect(readReviewer(projectHome, { provider: 'codex', model: 'gpt-x' }, 'codex')).toEqual({ driver: 'claude', model: 'opus', effort: 'max' })
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); bindProjectOwnership(() => ownership) })
  afterEach(() => { bindProjectOwnership(null) })
  const started = (id: number, body: Record<string, unknown> = { mode: 'alone' }) => request(app).post(`${api}/tickets/${id}/build/start`).send(body)
  const conversations = (): number => (desktopDb.prepare('SELECT COUNT(*) AS n FROM agent_conversations').get() as { n: number }).n
  /** A Spec no conversation defined: starting it opens one. */
  async function orphan(): Promise<number> {
    const id = await savedSpec()
    changeSpec(PERSON, envNow(), id, record => { const { conversationId: _conversationId, ...rest } = record; return rest })
    return id
  }

  it('starts once it has the turn; refused, it has opened no conversation and cut no checkout', async () => {
    const id = await orphan()
    ownership.onClaim = () => { throw new OwnershipError('cloud-offline', 'Specrails Cloud cannot be reached.') }
    const refused = await started(id)
    expect([refused.status, refused.body]).toEqual([409, { error: 'cloud-offline', detail: 'Specrails Cloud cannot be reached.', details: [] }])
    expect([conversations(), prepareMock.mock.calls.length]).toEqual([0, 0])
    ownership.onClaim = () => {}
    ownership.asked = []
    expect((await started(id)).status).toBe(200)
    expect(ownership.asked[0]).toBe(`claim #${id}`)
    expect(ownership.asked.some(line => line.startsWith('abandon'))).toBe(false)
    expect(conversations()).toBe(1)
    // What is wrong here is said without asking anybody.
    ownership.asked = []
    expect((await started(9999)).status).toBe(404)
    expect(ownership.asked).toEqual([])
  })

  it('looks at the chain again with what came with the turn, and gives the turn back when it may not start any more', async () => {
    const first = await savedSpec(), second = await savedSpec()
    // The other computer had put it behind another one in a chain.
    ownership.onClaim = () => { if (!listSpecChains(projectHomeDir('proj')).length) createChain(envNow() as never, { name: 'Plan', specs: [first, second] }) }
    const refused = await started(second)
    expect([refused.status, refused.body.error]).toEqual([409, 'in-chain'])
    expect(ownership.asked.filter(line => line !== 'publish')).toEqual([`claim #${second}`, `abandon #${second}`])
    expect(prepareMock).not.toHaveBeenCalled()
  })

  it('refuses the agent and the person alike once another computer has it, naming the computer, and still reads', async () => {
    const id = await savedSpec()
    await started(id)
    ownership.away.set(`#${id}`, 'MacBook')
    const detail = `Spec #${id} is being built on MacBook: here it can only be read.`
    for (const [route, body] of [['decisions', { text: 'T', reason: 'R' }], ['amendments', { change: 'added', text: 'More', reason: 'R' }], ['proofs', { criterionId: 'C2', kind: 'note', note: 'Look.' }], ['verify', {}], ['review', {}]] as const) {
      const refused = await request(app).post(`${api}/tickets/${id}/build/${route}`).send(body)
      expect([route, refused.status, refused.body]).toEqual([route, 409, { error: 'built-elsewhere', detail, details: ['MacBook'] }])
    }
    expect(verifyMock).not.toHaveBeenCalled()
    expect((await started(id)).body.error).toBe('built-elsewhere')
    expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.record.state).toBe('building')
  })

  it('does not judge with what is here the work that another computer has: it says what the Spec tells, and that only that one knows the rest', async () => {
    const id = await savedSpec(), home = projectHomeDir('proj'), stateOf = async () => (await request(app).get(`${api}/tickets/${id}/build/state`)).body
    await started(id)
    storeVerification(home, id, { last: { status: 'failed', candidateHash: 'hash-1', deliverable: false, checks: [], scoped: false, startedAt: '', completedAt: '2026-12-26T10:00:00.000Z' } as never })
    const here = await stateOf()
    expect(here.gaps.map((gap: { kind: string }) => gap.kind)).toContain('verification')
    expect(here).toMatchObject({ lastVerification: { status: 'failed' } })
    expect(here).not.toHaveProperty('notKnown')
    ownership.away.set(`#${id}`, 'MacBook')
    const there = await stateOf()
    expect(there.gaps.filter((gap: { kind: string }) => gap.kind === 'verification')).toEqual([{ kind: 'verification', notKnown: true, text: 'Only the computer that builds it knows whether its content is verified and reviewed.' }])
    expect(there.notKnown).toEqual(['lastVerification', 'candidateHash', 'undelivered'])
    for (const field of ['lastVerification', 'candidateHash', 'verification', 'undelivered']) expect(there, field).not.toHaveProperty(field)
    // Its record is the same on both: what has no proof yet is said here too.
    expect(there.gaps[0]).toEqual(here.gaps[0])
  })

  it('cuts a branch the remote does not have yet: a push to one another computer made would be refused', async () => {
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'x')
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', ...args], { cwd: tmpDir, encoding: 'utf8' }).trim()
    git('add', 'README.md'); git('commit', '-q', '-m', 'one')
    git('checkout', '-q', '-b', 'spec/1-export')
    git('update-ref', 'refs/remotes/origin/spec/1-export', 'HEAD')
    prepareMock.mockResolvedValue({ worktreePath: tmpDir, branch: 'spec/1-export', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main' })
    const id = await savedSpec()
    // Built before, and not here: that is when the remote may have a branch of this name.
    changeSpec(PERSON, envNow(), id, record => ({ ...record, mode: 'alone' as const }))
    expect((await started(id)).body.workspace.repositories[0].branch).toBe('spec/1-export-2')
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('spec/1-export-2')
    // Built for the first time the name stays as it was cut, as in a project that is only here.
    git('checkout', '-q', '-b', 'spec/1-export-local', '--no-track'); git('update-ref', 'refs/remotes/origin/spec/1-export-local', 'HEAD')
    prepareMock.mockResolvedValue({ worktreePath: tmpDir, branch: 'spec/1-export-local', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main' })
    expect((await started(await savedSpec())).body.workspace.repositories[0].branch).toBe('spec/1-export-local')
  })

  it('takes away the checkout and the branch of a start that did not go through, and opens no conversation for it', async () => {
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'x')
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', ...args], { cwd: tmpDir, encoding: 'utf8' }).trim()
    git('add', 'README.md'); git('commit', '-q', '-m', 'one')
    const id = await orphan(), checkout = path.join(home, 'wt')
    prepareMock.mockImplementation(async () => {
      git('worktree', 'add', '-q', '-b', 'spec/1-export', checkout)
      ownership.away.set(`#${id}`, 'MacBook')
      return { worktreePath: checkout, branch: 'spec/1-export', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main', worktreeOwnership: 'created', branchOwnership: 'created' }
    })
    expect((await started(id)).body).toMatchObject({ error: 'built-elsewhere', details: ['MacBook'] })
    expect(fs.existsSync(checkout)).toBe(false)
    expect(git('branch', '--list', 'spec/*')).toBe('')
    expect(conversations()).toBe(0)
  })

  it('gives a Spec another computer defined an agent of this one: that conversation is not here', async () => {
    const id = await savedSpec()
    const first = await started(id)
    expect(first.body.record.conversationId).not.toBe('conv-1')
    expect(getAgentConversation(desktopDb, first.body.record.conversationId)).toMatchObject({ pinned_project_id: 'proj-1', title: `#${first.body.record.id} Export` })
    // Started again, it goes on with the same one.
    expect((await started(id, { mode: 'live' })).body.record.conversationId).toBe(first.body.record.conversationId)
    expect(conversations()).toBe(1)
  })

  it('builds it in its mission once that is here too, and in another one while it stays on the other computer', async () => {
    const missionOf = (id: number, title: string): string => {
      const mission = createAgentConversation(desktopDb, { title, provider: 'claude', pinnedProjectId: 'proj-1' }).id
      changeSpec(PERSON, envNow(), id, record => ({ ...record, conversationId: mission })); setMissionHome(desktopDb, mission, 'macbook')
      return mission
    }
    // It comes with the turn: the Spec is built in it, also when the window names it.
    const first = await savedSpec(), comes = missionOf(first, 'Comes')
    ownership.onClaim = () => { desktopDb.prepare('UPDATE agent_conversations SET home_computer = NULL WHERE id = ?').run(comes) }
    expect((await started(first, { mode: 'live', conversationId: comes })).body.record.conversationId).toBe(comes)
    // It does not: nothing here could write in it.
    const second = await savedSpec(), stays = missionOf(second, 'Stays'), before = conversations()
    ownership.onClaim = () => {}
    const { status, body } = await started(second, { mode: 'live', conversationId: stays })
    expect([status, body.record.conversationId === stays, conversations()]).toEqual([200, false, before + 1])
    expect(getAgentConversation(desktopDb, body.record.conversationId)).toMatchObject({ title: `#${body.record.id} Export`, provider: 'claude' })
    expect(getAgentConversation(desktopDb, stays)!.elsewhere).toBeDefined()
  })

  it('launched again with its mission archived, in the trash or gone, it is built in a new one: nobody would answer in that one', async () => {
    const id = await savedSpec(), first = (await started(id)).body.record.conversationId as string
    archiveAgentConversation(desktopDb, first)
    const second = (await started(id, { mode: 'alone', conversationId: first })).body.record.conversationId as string
    expect(second).not.toBe(first)
    archiveAgentConversation(desktopDb, second); softDeleteAgentConversation(desktopDb, second)
    const third = (await started(id)).body.record.conversationId as string
    expect([first, second]).not.toContain(third)
    // Deleted for good, nothing is left of it either.
    deleteAgentConversation(desktopDb, third)
    expect([first, second, third]).not.toContain((await started(id)).body.record.conversationId)
    // Restored, the first one is as good as any other.
    unarchiveAgentConversation(desktopDb, first)
    expect((await started(id, { mode: 'alone', conversationId: first })).body.record.conversationId).toBe(first)
  })

  describe('with the agent it had', () => {
    const CODEX = { provider: 'codex', model: 'gpt-6-sol', reasoningEffort: 'high' }
    const engineOf = (conversationId: string) => { const { provider, model, reasoning_effort } = getAgentConversation(desktopDb, conversationId)!; return { provider, model, reasoningEffort: reasoning_effort } }
    const builder = async (id: number, body: object = { mode: 'alone' }): Promise<string> => (await started(id, body)).body.record.conversationId
    const mission = (engine: object = CODEX): string => createAgentConversation(desktopDb, { ...engine, pinnedProjectId: 'proj-1' }).id
    afterEach(() => setDetectedProvidersSupplier(null))

    it('a Spec whose mission was archived, put in the trash or taken by another computer goes on with the same provider, model and effort', async () => {
      const id = await savedSpec(), first = await builder(id, { mode: 'alone', conversationId: mission() })
      // Its checkouts are made for that provider too.
      expect(prepareMock.mock.calls[0]![0]).toMatchObject({ provider: 'codex' })
      archiveAgentConversation(desktopDb, first)
      const second = await builder(id, { mode: 'alone', conversationId: first })
      expect([second === first, engineOf(second)]).toEqual([false, CODEX])
      archiveAgentConversation(desktopDb, second); softDeleteAgentConversation(desktopDb, second)
      const third = await builder(id)
      expect([third === second, engineOf(third)]).toEqual([false, CODEX])
      setMissionHome(desktopDb, third, 'macbook')
      const fourth = await builder(id)
      expect([fourth === third, engineOf(fourth)]).toEqual([false, CODEX])
    })

    it('one with nothing left of its mission, by the agent of its chain, or the project’s', async () => {
      const id = await savedSpec(), alone = await builder(id, { mode: 'alone', conversationId: mission() })
      deleteAgentConversation(desktopDb, alone)
      expect(engineOf(await builder(id))).toEqual({ provider: 'claude', model: null, reasoningEffort: null })
      const member = await savedSpec()
      createChain(envNow(), { name: 'Plan', specs: [member], engine: { provider: 'codex', model: 'gpt-6-sol', effort: 'high' } })
      const gone = await builder(member, { mode: 'alone', conversationId: mission({ provider: 'claude' }) })
      deleteAgentConversation(desktopDb, gone)
      expect(engineOf(await builder(member))).toEqual(CODEX)
    })

    it('by the project’s own when that provider is not on this computer: its model says nothing there', async () => {
      const id = await savedSpec(), first = await builder(id, { mode: 'alone', conversationId: mission() })
      archiveAgentConversation(desktopDb, first)
      setDetectedProvidersSupplier(() => ['claude'])
      expect(engineOf(await builder(id))).toEqual({ provider: 'claude', model: null, reasoningEffort: null })
    })

    it('alone, in another conversation when the agent of its mission is not on this computer: nobody is there to see that it does not work', async () => {
      const id = await savedSpec(), first = await builder(id, { mode: 'live', conversationId: mission() })
      setDetectedProvidersSupplier(() => ['claude'])
      expect(await builder(id, { mode: 'live' })).toBe(first)
      const second = await builder(id)
      expect([second === first, engineOf(second)]).toEqual([false, { provider: 'claude', model: null, reasoningEffort: null }])
    })

    it('alone, by the agent the person chose, in a conversation of its own unless it is the one it had', async () => {
      const id = await savedSpec(), first = await builder(id, { mode: 'alone', conversationId: mission() }), engine = { provider: 'codex', model: 'gpt-6-sol', effort: 'high' }
      expect(await builder(id, { mode: 'alone', engine })).toBe(first)
      const second = await builder(id, { mode: 'alone', engine: { provider: 'claude', model: 'opus' } })
      expect([second === first, engineOf(second)]).toEqual([false, { provider: 'claude', model: 'opus', reasoningEffort: null }])
      // With the person in front, they choose it in the mission.
      expect(await builder(id, { mode: 'live', engine })).toBe(second)
      expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'alone', engine: 'codex' })).status).toBeGreaterThanOrEqual(400)
    })
  })

  it('closes the session of the mission that built it before the new one is told to start', async () => {
    const calls: unknown[][] = []
    setAgentChatManager({ startAutomaticTurn: vi.fn(async (conversationId: string) => { calls.push(['start', conversationId]); return 'started' as const }), notifyConversationCreated: vi.fn(), leaveBuild: vi.fn(async (...args: unknown[]) => { await new Promise(resolve => setTimeout(resolve, 20)); calls.push(['leave', ...args]) }) } as unknown as AgentChatManager)
    try {
      const id = await savedSpec(), first = (await started(id)).body.record.conversationId as string
      changeSpec(PERSON, envNow(), id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The limit ran out.' }, at))
      archiveAgentConversation(desktopDb, first)
      const second = (await started(id, { mode: 'live', conversationId: first })).body.record.conversationId as string
      expect(calls).toEqual([['leave', first, { projectId: 'proj-1', flowId: `spec-${id}`, coreSessionId: `flow:spec-${id}:${first}:proj-1` }], ['start', second]])
    } finally { setAgentChatManager(null) }
  })

  it('a Spec that passes to another mission while it is built is begun there, once', async () => {
    const calls: string[][] = []
    setAgentChatManager({ startAutomaticTurn: vi.fn(async (conversationId: string) => { calls.push(['start', conversationId]); return 'started' as const }), notifyConversationCreated: vi.fn(), leaveBuild: vi.fn(async (conversationId: string) => { calls.push(['leave', conversationId]) }) } as unknown as AgentChatManager)
    try {
      const id = await savedSpec(), [one, other] = [1, 2].map(() => createAgentConversation(desktopDb, { pinnedProjectId: 'proj-1' }).id) as [string, string]
      await started(id, { mode: 'live', conversationId: one })
      const passed = await started(id, { mode: 'live', conversationId: other })
      expect(passed.body.record).toMatchObject({ state: 'building', conversationId: other })
      await started(id, { mode: 'live', conversationId: other })
      expect(calls).toEqual([['start', one], ['leave', one], ['start', other]])
    } finally { setAgentChatManager(null) }
  })

  it('offers to put a pull request right only an agent that can be spoken to here', () => {
    const mission = (): string => createAgentConversation(desktopDb, { pinnedProjectId: 'proj-1' }).id, { away } = mergePortsFor({ id: 'proj-1', path: tmpDir }, desktopDb)
    const here = mission(), archived = mission(), trashed = mission(), elsewhere = mission(), gone = mission()
    for (const id of [archived, trashed]) archiveAgentConversation(desktopDb, id)
    softDeleteAgentConversation(desktopDb, trashed); setMissionHome(desktopDb, elsewhere, 'macbook'); deleteAgentConversation(desktopDb, gone)
    expect([here, archived, trashed, elsewhere, gone].map(id => away!(id))).toEqual([false, true, true, true, true])
    unarchiveAgentConversation(desktopDb, archived)
    expect(away!(archived)).toBe(false)
  })

  it('answers a second press with what the first one started: one checkout, one conversation, one go-ahead', async () => {
    const startAutomaticTurn = vi.fn(async () => 'started' as const)
    setAgentChatManager({ startAutomaticTurn, notifyConversationCreated: vi.fn() } as unknown as AgentChatManager)
    try {
      const id = await orphan()
      prepareMock.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 30)); fs.mkdirSync(path.join(tmpDir, 'wt'), { recursive: true }); return { worktreePath: path.join(tmpDir, 'wt'), branch: 'spec/1-export', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main' } })
      const [first, second] = await Promise.all([started(id, { mode: 'live' }), started(id, { mode: 'live' })])
      expect([first.status, second.status]).toEqual([200, 200])
      expect(first.body.record.conversationId).toBe(second.body.record.conversationId)
      expect([prepareMock.mock.calls.length, conversations(), startAutomaticTurn.mock.calls.length]).toEqual([1, 1, 1])
    } finally { setAgentChatManager(null) }
  })
})

describe('a delivery in a repository with no remote', () => {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: tmpDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const write = (file: string, text: string): void => { fs.writeFileSync(path.join(tmpDir, file), text) }
  /** Delivered on its branch, cut from `trunk`, which is what the person has open. */
  const delivered = async (): Promise<number> => {
    const id = await savedSpec()
    git('config', 'user.email', 'test@example.test'); git('config', 'user.name', 'Test'); git('config', 'commit.gpgsign', 'false')
    git('checkout', '-q', '-b', 'trunk'); write('app.txt', 'one\n'); git('add', 'app.txt'); git('commit', '-q', '-m', 'first')
    git('checkout', '-q', '-b', 'spec/1-export'); write('app.txt', 'two\n'); git('commit', '-q', '-am', 'export')
    const commit = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'trunk')
    writeSpecWorkspace(projectHomeDir('proj'), id, { createdAt: NOW, repositories: [{ id: 'primary-proj-1', name: 'Test', path: path.join(tmpDir, 'wt'), baseSha: git('rev-parse', 'trunk'), branch: 'spec/1-export', baseBranch: 'trunk' }] })
    writeSpecRecord(projectHomeDir('proj'), markDelivered(readSpecRecord(projectHomeDir('proj'), id)!, { branch: 'spec/1-export', pullRequests: [{ repositoryId: 'primary-proj-1', branch: 'spec/1-export', local: true }], commit }, NOW))
    return id
  }
  const merge = (id: number) => request(app).post(`${api}/tickets/${id}/build/merge`).send({})

  it('goes into the branch it started from when the person asks, on this computer, and the Spec is closed', async () => {
    const id = await delivered()
    write('mine.txt', 'not committed\n')
    expect((await request(app).get(`${api}/tickets/${id}/build/merge`)).body.merge).toMatchObject({ state: 'ready', pullRequests: [], branches: [{ branch: 'spec/1-export', base: 'trunk', state: 'ready', command: `git -C ${fs.realpathSync(tmpDir)} merge spec/1-export` }] })
    const answer = await merge(id)
    expect([answer.status, answer.body]).toMatchObject([200, { merged: ['spec/1-export'], closed: [id], merge: { state: 'merged' } }])
    expect([fs.readFileSync(path.join(tmpDir, 'app.txt'), 'utf8'), git('rev-parse', 'trunk'), git('status', '--porcelain')]).toEqual(['two\n', git('rev-parse', 'spec/1-export'), expect.stringContaining('?? mine.txt')])
    expect(readSpecRecord(projectHomeDir('proj'), id)!.state).toBe('closed')
    expect(ghMock.mock.calls.filter(([args]) => args[0] === 'pr')).toEqual([])
  })

  it('is refused, saying why, while the person has not committed what it would write over', async () => {
    const id = await delivered()
    write('app.txt', 'mine\n')
    expect((await request(app).get(`${api}/tickets/${id}/build/merge`)).body.merge).toMatchObject({ state: 'waiting', reason: 'uncommitted', branches: [{ files: ['app.txt'] }] })
    expect((await merge(id)).body).toMatchObject({ error: 'not-mergeable', details: ['uncommitted'] })
    expect([fs.readFileSync(path.join(tmpDir, 'app.txt'), 'utf8'), readSpecRecord(projectHomeDir('proj'), id)!.state]).toEqual(['mine\n', 'delivered'])
  })

  it('is known to be in once the person merges it by hand', async () => {
    const id = await delivered(), project = { id: 'proj-1', path: tmpDir }, home = { projectHome: projectHomeDir('proj') }, record = () => readSpecRecord(projectHomeDir('proj'), id)!
    expect(await branchStandings(project, home, record())).toEqual(['open'])
    git('merge', '-q', '--no-ff', '-m', 'mine', 'spec/1-export'); git('branch', '-D', 'spec/1-export')
    expect(await branchStandings(project, home, record())).toEqual(['merged'])
    // Its repository is of the project no more: nobody can say.
    const other = { id: 'other', projectId: 'proj-1', name: 'Other', path: tmpDir, isPrimary: true, kind: 'git' as const, integrationBranch: null, addedAt: NOW }
    expect(await branchStandings({ ...project, repositories: [other] }, home, record())).toEqual(['unknown'])
  })
})

describe('a pull request whose address came with the record', () => {
  const OURS = 'https://github.com/acme/app/pull/28', THEIRS = 'https://github.com/acme/app-evil/pull/28'
  const delivered = async (prUrl: string): Promise<number> => {
    const id = await savedSpec()
    writeSpecRecord(projectHomeDir('proj'), markDelivered(readSpecRecord(projectHomeDir('proj'), id)!, { branch: 'spec/1-export', prUrl, pullRequests: [{ repositoryId: 'primary-proj-1', branch: 'spec/1-export', prUrl }] }, NOW))
    return id
  }
  const asked = (): string[] => ghMock.mock.calls.map(([args]) => args.slice(0, 3).join(' '))
  const refused = { error: 'foreign-pull-request', details: [THEIRS] }
  beforeEach(() => { ghMock.mockClear(); execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:Acme/App.git'], { cwd: tmpDir }) })

  it('is opened when it could not be, without delivering again, once somebody is signed in', async () => {
    const id = await delivered(OURS)
    writeSpecRecord(projectHomeDir('proj'), { ...readSpecRecord(projectHomeDir('proj'), id)!, delivery: { branch: 'spec/1-export', deliveredAt: NOW, commits: ['a'.repeat(40)], pullRequests: [{ repositoryId: 'primary-proj-1', branch: 'spec/1-export' }] } })
    ghMock.mockImplementation(async () => ({ code: 4, stdout: '', stderr: 'To get started with GitHub CLI, please run:  gh auth login' }))
    const open = () => request(app).post(`${api}/tickets/${id}/build/pull-request`).send({})
    expect((await open()).body.merge).toMatchObject({ state: 'waiting', reason: 'not-opened', unopened: [{ branch: 'spec/1-export', why: 'signed-out' }] })
    ghMock.mockImplementation(async args => args[1] === 'create' ? { code: 0, stdout: OURS, stderr: '' } : args[1] === 'list' ? { code: 0, stdout: '[]', stderr: '' }
      : { code: 0, stdout: JSON.stringify({ number: 28, state: 'OPEN', isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: 'a'.repeat(40), baseRefName: 'main', statusCheckRollup: [] }), stderr: '' })
    expect((await open()).body.merge).toMatchObject({ pullRequests: [{ url: OURS }] })
    expect(readSpecRecord(projectHomeDir('proj'), id)).toMatchObject({ state: 'delivered', delivery: { prUrl: OURS, deliveredAt: NOW } })
  })

  it('is read and merged when it is of a repository of the project', async () => {
    const id = await delivered(OURS)
    ghMock.mockImplementation(async () => ({ code: 0, stdout: JSON.stringify({ number: 28, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: 'a'.repeat(40), baseRefName: 'main', statusCheckRollup: [] }), stderr: '' }))
    expect((await request(app).get(`${api}/tickets/${id}/build/merge`)).body.merge).toMatchObject({ state: 'waiting', reason: 'blocked' })
    expect((await request(app).post(`${api}/tickets/${id}/build/merge`).send({})).body).toMatchObject({ error: 'not-mergeable', details: ['blocked'] })
    expect(asked()).toEqual([`pr view ${OURS}`, `pr view ${OURS}`])
  })

  it('is neither read, merged nor put right when it is of any other', async () => {
    const id = await delivered(THEIRS)
    ghMock.mockImplementation(async args => args[0] === 'repo' ? { code: 0, stdout: JSON.stringify({ url: 'https://github.com/Acme/App' }), stderr: '' } : { code: 0, stdout: '{}', stderr: '' })
    expect((await request(app).get(`${api}/tickets/${id}/build/merge`)).body.merge).toMatchObject({ state: 'waiting', reason: 'foreign', pullRequests: [{ url: THEIRS, state: 'foreign' }] })
    for (const act of ['merge', 'resolve']) {
      const answer = await request(app).post(`${api}/tickets/${id}/build/${act}`).send({})
      expect([answer.status, answer.body]).toMatchObject([409, refused])
    }
    expect(asked().filter(call => !call.startsWith('repo view'))).toEqual([])
    expect(loadSpec({ projectHome: projectHomeDir('proj'), ticketStorePath: path.join(tmpDir, '.specrails', 'local-tickets.json') } as never, id).record.state).toBe('delivered')
  })

  it('is closed, or written again, only when it is of a repository of the project', async () => {
    const id = await delivered(OURS)
    takeBackMock.mockImplementation(async () => ({ record: readSpecRecord(projectHomeDir('proj'), id), missing: [] }))
    await request(app).post(`${api}/tickets/${id}/build/take-back`).send({ reason: 'Wrong.' })
    const { isOurs, close } = takeBackMock.mock.calls[0]![4] as { isOurs(prUrl: string): Promise<boolean>; close(prUrl: string): Promise<void> }
    expect([await isOurs(OURS), await isOurs(THEIRS), await isOurs('--repo=acme/app-evil')]).toEqual([true, false, false])
    ghMock.mockImplementation(async () => ({ code: 0, stdout: '{"state":"OPEN"}', stderr: '' }))
    await close(OURS)
    expect(asked().at(-1)).toBe(`pr close ${OURS}`)

    deliverMock.mockResolvedValueOnce({ delivered: false, step: 'review', reason: 'r' })
    writeSpecRecord(projectHomeDir('proj'), { ...readSpecRecord(projectHomeDir('proj'), id)!, state: 'building' })
    await request(app).post(`${api}/tickets/${id}/build/deliver`).send({})
    const deps = deliverMock.mock.calls[0]![3] as { pullRequest(checkout: object, prUrl: string): Promise<string>; describe(checkout: object, prUrl: string, body: string): Promise<void> }
    ghMock.mockClear()
    expect([await deps.pullRequest({ path: tmpDir }, OURS), await deps.pullRequest({ path: tmpDir }, THEIRS)]).toEqual(['open', 'foreign'])
    await deps.describe({ path: tmpDir }, THEIRS, 'text')
    await deps.describe({ path: tmpDir }, OURS, 'text')
    expect(asked().filter(call => !call.startsWith('repo view'))).toEqual([`pr view ${OURS}`, `pr edit ${OURS}`])
  })
})
