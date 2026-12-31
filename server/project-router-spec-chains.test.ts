import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { execFileSync } from 'child_process'
// Git answers for real; what GitHub is asked is only written down.
const ghMock = vi.fn(async (_args: string[]) => ({ code: 0, stdout: '{}', stderr: '' }))
vi.mock('./modules/delivery/runtime/pr-publisher', async original => {
  const actual = await original<typeof import('./modules/delivery/runtime/pr-publisher')>()
  return { ...actual, defaultExec: { run: (command: string, args: string[], cwd: string) => command === 'gh' ? ghMock(args) : actual.defaultExec.run(command, args, cwd) } }
})

import { createProjectRouter } from './project-router'
import { initDb } from './db'
import { initDesktopDb } from './desktop-db'
import { createAgentConversation } from './modules/agents/runtime/agent-store'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import { applyReaderPass, markDelivered, saveSpec } from './modules/specs/domain/spec-record'
import { readSpecRecord, specRecordDir, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { PERSON } from './modules/specs/domain/spec-history'
import { launchChainByPerson } from './modules/harness/runtime/chain-service'
import { projectHomeDir } from './install-config-path'
import { bindProjectOwnership } from './modules/cloud-profiles/runtime/binding'
import { FakeOwnership } from './modules/harness/__fixtures__/fake-ownership'
import { commandHash } from './modules/accepted-commands/domain/command-hash'
import { createProjectCommands } from './modules/accepted-commands/runtime/project-commands'
import { loadProjectChecks } from './modules/agent-runtime/runtime/agent-runtime-settings'
import * as pureModel from './modules/harness/runtime/pure-model'

// Chains of Specs over HTTP: the person's routes.

let tmpDir: string, home: string, previousHome: string | undefined, app: express.Express, broadcast: ReturnType<typeof vi.fn>
const onSpecMoved = vi.fn()
const api = '/api/projects/proj-1'

const SPENT_LIMIT = { error: 'daily_budget_exceeded', scope: 'project', budgetUsd: 20, spentUsd: 20, resetsAt: '2026-12-19T00:00:00.000Z', detail: "Today's spend of $20.00 has reached the project's daily limit of $20.00.", action: 'Raise it.' }
let spentLimit: typeof SPENT_LIMIT | null = null
let context: ProjectContext
function createApp(): express.Express {
  broadcast = vi.fn()
  const ctx = {
    project: { id: 'proj-1', slug: 'proj', name: 'Test', path: tmpDir, db_path: ':memory:', added_at: '', last_seen_at: '' },
    db: initDb(':memory:'),
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any,
    jiraSyncManager: { onSpecEdited: vi.fn(), onSpecMoved } as any,
    broadcast,
    dailyBudgetRejection: () => spentLimit,
  } as unknown as ProjectContext
  context = ctx
  desktopDb = initDesktopDb(':memory:')
  const registry = { desktopDb, getContext: vi.fn(() => ctx), getContextByPath: vi.fn(() => undefined), touchProject: vi.fn(), listContexts: vi.fn(() => [ctx]) } as unknown as ProjectRegistry
  const server = express()
  server.use(express.json())
  server.use('/api/projects', createProjectRouter(registry))
  return server
}
let desktopDb: ReturnType<typeof initDesktopDb>
/** A Spec with one accepted criterion: an Intent, or saved as the reader and the person would leave it. */
async function spec(title: string, saved = true): Promise<number> {
  const presented = await request(app).post(`${api}/spec-intents`).send({ by: 'person', title, problem: 'P', outcome: 'O', criteria: [{ text: 'It is there.' }] })
  const id = presented.body.record.id as number
  if (saved) { const record = readSpecRecord(projectHomeDir('proj'), id)!; writeSpecRecord(projectHomeDir('proj'), saveSpec(applyReaderPass(record, [], text => text, '2026-12-19T10:00:00.000Z'), '2026-12-19T10:00:00.000Z')) }
  return id
}
const frames = (type: string): Array<Record<string, any>> => broadcast.mock.calls.map(call => call[0] as Record<string, any>).filter(frame => frame.type === type)

beforeEach(() => {
  spentLimit = null
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-chain-routes-'))
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-chain-home-'))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = home
  app = createApp()
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
})

describe('commands that were written on another computer', () => {
  const run = (...args: string[]) => ({ repositoryId: 'primary', command: 'npm', args })
  /** Its proof arrives with its record. */
  const proofArrives = (id: number, ...args: string[]): void => { const home = projectHomeDir('proj'), record = readSpecRecord(home, id)!; writeSpecRecord(home, { ...record, proofs: [{ criterionId: 'C1', kind: 'test', command: run(...args), registeredAt: '2026-12-23T10:00:00.000Z' }] }) }

  it('are shown before launching a chain, or the Spec that starts it, and run once the person accepts what they were shown', async () => {
    const commands = createProjectCommands({ db: context.db, project: () => context.project, projectHome: projectHomeDir('proj') })
    commands.change(() => ({ verification: [run('test')] }), checks => checks.verification)
    const [first, second, other, over] = [await spec('Export'), await spec('Import'), await spec('Alone'), await spec('Over')] as [number, number, number, number]
    await request(app).post(`${api}/spec-chains`).send({ name: 'Plan', specs: [first, second, over] })
    for (const [id, script] of [[first, 'export'], [second, 'import'], [other, 'alone'], [over, 'over']] as const) proofArrives(id, 'run', script)
    writeSpecRecord(projectHomeDir('proj'), { ...readSpecRecord(projectHomeDir('proj'), over)!, state: 'discarded' })
    commands.offer({ verification: [run('test'), run('lint')], setup: [{ ...run('ci'), cwd: 'web' }] }, { computer: 'Studio' })

    const checks = [
      { hash: commandHash(run('lint')), kind: 'verification', ...run('lint'), from: { computer: 'Studio' }, line: 'npm lint' }, { hash: commandHash({ ...run('ci'), cwd: 'web' }), kind: 'setup', ...run('ci'), cwd: 'web', from: { computer: 'Studio' }, line: 'cd web && npm ci' },
    ]
    const proof = (id: number, script: string) => ({ hash: commandHash(run('run', script)), kind: 'proof', spec: id, criterionId: 'C1', ...run('run', script), line: `npm run ${script}` })
    const ofChain = [...checks, proof(first, 'export'), proof(second, 'import')]
    for (const at of [`spec-chains/K1`, `tickets/${first}/build`]) expect((await request(app).get(`${api}/${at}/commands`)).body.commands).toEqual(ofChain)
    expect((await request(app).get(`${api}/tickets/${other}/build/commands`)).body.commands).toEqual([...checks, proof(other, 'alone')])

    // One of them is not of this Spec, and another one was never shown to anybody: neither is accepted.
    const strange = commandHash(run('strange'))
    broadcast.mockClear()
    expect((await request(app).post(`${api}/spec-chains/K1/commands/accept`).send({ commands: [checks[0]!.hash, ofChain[2]!.hash, proof(other, 'alone').hash, strange] })).body.commands).toEqual([checks[1], ofChain[3]])
    expect([commands.isAccepted(run('run', 'alone')), commands.isAccepted(run('strange'))]).toEqual([false, false])
    expect(loadProjectChecks(context.project).verification.map(item => item.args)).toEqual([['test']])
    expect(frames('project.settings_changed')).toEqual([])
    // Whoever is looking at the Spec sees at once that its proof counts now.
    expect(frames('spec_record_updated')).toMatchObject([{ projectId: 'proj-1', ticketId: first, summary: { id: first } }])

    expect((await request(app).post(`${api}/tickets/${second}/build/commands/accept`).send({ commands: ofChain.map(item => item.hash) })).body.commands).toEqual([])
    expect(loadProjectChecks(context.project)).toMatchObject({ verification: [run('test'), run('lint')], setup: [run('ci')] })
    expect(frames('project.settings_changed')).toEqual([expect.objectContaining({ keys: ['checks'] })])
    // Nothing is accepted by asking for nothing, or for something that is not there.
    proofArrives(first, 'run', 'later')
    expect((await request(app).post(`${api}/spec-chains/K1/commands/accept`).send({})).body.commands).toMatchObject([{ spec: first, args: ['run', 'later'] }])
    expect([(await request(app).get(`${api}/spec-chains/K9/commands`)).status, (await request(app).get(`${api}/tickets/99/build/commands`)).status]).toEqual([404, 404])
  })
})

describe('chains of Specs', () => {
  it('have every Intent of a plan settled and saved, one after another, and say how far it is', async () => {
    const ids = [await spec('One', false), await spec('Two', false)]
    // A model that marks nothing.
    vi.spyOn(pureModel, 'runPureModel').mockImplementation(async () => ({ text: '{"marks":[]}', model: 'm', provider: 'claude', costUsd: 0, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }))
    const { id } = (await request(app).post(`${api}/spec-chains`).send({ name: 'Plan', specs: ids })).body.chain
    spentLimit = SPENT_LIMIT
    expect((await request(app).post(`${api}/spec-chains/${id}/auto-check`)).status).toBe(409)
    spentLimit = null
    const started = await request(app).post(`${api}/spec-chains/${id}/auto-check`)
    expect([started.status, started.body.chain.autoCheck.state]).toEqual([202, 'running'])
    await vi.waitFor(async () => expect((await request(app).get(`${api}/spec-chains/${id}`)).body.chain).toMatchObject({ state: 'draft', autoCheck: { state: 'done', left: [] }, members: [{ state: 'saved' }, { state: 'saved' }] }))
    expect(frames('spec_chain_updated').at(-1)!.chain.autoCheck.state).toBe('done')
    expect((await request(app).post(`${api}/spec-chains/${id}/auto-check/stop`)).status).toBe(200)
    expect((await request(app).post(`${api}/spec-chains/${id}/auto-check`)).body.error).toBe('invalid-state')
    expect((await request(app).post(`${api}/spec-chains/K99/auto-check`)).status).toBe(404)
  })

  it('are put together, read, renamed and reordered, and every change is announced', async () => {
    const first = await spec('Export customers'), second = await spec('Import customers', false)
    expect((await request(app).get(`${api}/spec-chains`)).body).toEqual({ chains: [] })
    const created = await request(app).post(`${api}/spec-chains`).send({ name: 'Milestone 1', specs: [first, second], conversationId: 'conv-plan' })
    expect(created.status).toBe(201)
    expect(created.body.chain).toMatchObject({ id: 'K1', name: 'Milestone 1', state: 'draft', standing: 'plan', total: 2, done: 0, conversationId: 'conv-plan', members: [{ id: first, state: 'saved' }, { id: second, state: 'intent' }] })
    expect(frames('spec_chain_updated').at(-1)).toMatchObject({ projectId: 'proj-1', chainId: 'K1', chain: { id: 'K1', standing: 'plan' } })
    expect((await request(app).get(`${api}/spec-chains`)).body.chains).toHaveLength(1)
    expect((await request(app).get(`${api}/spec-chains/K1`)).body.chain.name).toBe('Milestone 1')
    expect((await request(app).get(`${api}/conversations/conv-plan/plan`)).body.chain.id).toBe('K1')
    expect((await request(app).get(`${api}/conversations/conv-other/plan`)).body).toEqual({ chain: null })
    const changed = await request(app).put(`${api}/spec-chains/K1`).send({ name: 'First milestone', specs: [second, first] })
    expect(changed.body.chain).toMatchObject({ name: 'First milestone', members: [{ id: second }, { id: first }] })
    expect(frames('spec_chain_updated')).toHaveLength(2)
  })

  it('are born as the plan of a conversation: each step an Intent of its own, presented in order', async () => {
    const step = (body: Record<string, unknown>) => request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-1', by: 'agent', problem: 'P', outcome: 'O', criteria: [{ text: 'It is there.' }], ...body })
    const first = await step({ title: 'Export', step: 1 })
    expect([first.status, first.body.plan]).toEqual([201, undefined])
    const second = await step({ title: 'Import', step: 2, plan: 'Customers in and out' })
    expect(second.status).toBe(201)
    expect(second.body.plan).toMatchObject({ id: 'K1', name: 'Customers in and out', standing: 'plan', conversationId: 'conv-1', members: [{ id: first.body.record.id, title: 'Export' }, { id: second.body.record.id, title: 'Import' }] })
    expect(frames('spec_chain_updated').at(-1)).toMatchObject({ chainId: 'K1', chain: { name: 'Customers in and out' } })
    expect(frames('ticket_created')).toHaveLength(2)
    // Correcting a step changes its Intent and leaves the plan as it is: nothing new to announce about it.
    const corrected = await step({ title: 'Import customers', step: 2 })
    expect([corrected.status, corrected.body.record.id, corrected.body.plan.members[1].title]).toEqual([200, second.body.record.id, 'Import customers'])
    expect(frames('spec_chain_updated')).toHaveLength(1)
    expect((await request(app).get(`${api}/conversations/conv-1/plan`)).body.chain.members).toHaveLength(2)
    // The conversation's own Spec is still step 1; a step out of order, or without a conversation, is refused.
    expect((await request(app).get(`${api}/conversations/conv-1/spec`)).body.id).toBe(first.body.record.id)
    const skipped = await step({ title: 'Fifth', step: 5 })
    expect([skipped.status, skipped.body.error]).toEqual([409, 'missing-field'])
    const homeless = await request(app).post(`${api}/spec-intents`).send({ by: 'agent', title: 'x', step: 2 })
    expect([homeless.status, homeless.body.error]).toEqual([409, 'missing-field'])
  })

  it('say who builds their Specs: the agent of the mission that planned them, as it is set now, unless the person chose one', async () => {
    const mission = createAgentConversation(desktopDb, { provider: 'codex', model: 'gpt-5', reasoningEffort: 'high', pinnedProjectId: 'proj-1', title: 'Tetris 3D' })
    const step = (body: Record<string, unknown>) => request(app).post(`${api}/spec-intents`).send({ conversationId: mission.id, by: 'agent', problem: 'P', outcome: 'O', criteria: [{ text: 'It is there.' }], ...body })
    await step({ title: 'Engine', step: 1 })
    const plan = (await step({ title: 'Camera', step: 2, plan: 'Tetris 3D' })).body.plan
    expect(plan.builtBy).toEqual({ provider: 'codex', model: 'gpt-5', effort: 'high' })
    expect((await request(app).get(`${api}/spec-chains/${plan.id}`)).body.chain.builtBy).toEqual({ provider: 'codex', model: 'gpt-5', effort: 'high' })
    // A chain no mission planned is built by the project's own provider; one the person chose for, by that one.
    const loose = (await request(app).post(`${api}/spec-chains`).send({ name: 'Loose', specs: [await spec('A')] })).body.chain
    expect(loose.builtBy).toBeUndefined()
    const chosen = await request(app).put(`${api}/spec-chains/${loose.id}`).send({ engine: { provider: 'claude', model: 'opus' } })
    expect(chosen.body.chain.builtBy).toEqual({ provider: 'claude', model: 'opus' })
  })

  it('are listed with what is still to do first, and a Spec says why it stopped only while it is stopped', async () => {
    const [a, b, c] = [await spec('First'), await spec('Second'), await spec('Third')]
    const finished = (await request(app).post(`${api}/spec-chains`).send({ name: 'Finished', specs: [a] })).body.chain.id as string
    const waiting = (await request(app).post(`${api}/spec-chains`).send({ name: 'Waiting', specs: [b, c] })).body.chain.id as string
    const projectHome = projectHomeDir('proj')
    const stop = { rule: 'budget' as const, reason: 'Its limit ran out.', at: '2026-12-19T10:05:00.000Z' }
    // The first chain's only Spec was discarded with its last stop still on file; the second's first Spec is stopped now.
    writeSpecRecord(projectHome, { ...readSpecRecord(projectHome, a)!, state: 'discarded', stop })
    writeSpecRecord(projectHome, { ...readSpecRecord(projectHome, b)!, state: 'stopped', mode: 'alone', stop })
    const listed = (await request(app).get(`${api}/spec-chains`)).body.chains as Array<Record<string, any>>
    expect(listed.map(chain => chain.id)).toEqual([waiting, finished])
    expect(listed[0]!.members[0].stop).toMatchObject({ rule: 'budget' })
    expect(listed[1]!.members[0]).not.toHaveProperty('stop')
  })

  it('are given up whole in one act, also while one of their Specs is being built', async () => {
    const [a, b] = [await spec('First'), await spec('Second')], projectHome = projectHomeDir('proj')
    await request(app).post(`${api}/spec-chains`).send({ name: 'M', specs: [a, b] })
    writeSpecRecord(projectHome, { ...readSpecRecord(projectHome, a)!, state: 'building', mode: 'alone' })
    broadcast.mockClear()
    expect((await request(app).post(`${api}/spec-chains/K1/discard`).send({})).body).toEqual({ discarded: [a, b] })
    // It was stopped as when they stop it, and all that is told is that it was given up.
    expect(readSpecRecord(projectHome, a)).toMatchObject({ state: 'discarded', stop: { rule: 'person' } })
    expect(frames('spec_record_updated').map(({ ticketId, summary }) => [ticketId, summary.state])).toEqual([[a, 'discarded'], [b, 'discarded']])
    expect(frames('spec_chain_updated').at(-1)).toMatchObject({ chainId: 'K1', chain: null })
    expect((await request(app).get(`${api}/spec-chains`)).body.chains).toEqual([])
    expect((await request(app).get(`${api}/spec-rails/archived`)).body.archived).toMatchObject([{ kind: 'chain', id: 'K1', name: 'M', outcome: 'cancelled', done: 0, total: 2 }])
  })

  it('are told again when a card of theirs is deleted or comes back, by itself or with others', async () => {
    const first = await spec('First'), second = await spec('Second')
    await request(app).post(`${api}/spec-chains`).send({ name: 'M', specs: [first, second] })
    const told = async (act: request.Test): Promise<unknown> => {
      broadcast.mockClear()
      expect((await act).status).toBe(200)
      return frames('spec_chain_updated').map(({ projectId, chainId, chain }) => [projectId, chainId, chain?.members.map(({ id }: { id: number }) => id) ?? null])
    }
    expect(await told(request(app).delete(`${api}/tickets/${first}`))).toEqual([['proj-1', 'K1', [second]]])
    expect(await told(request(app).post(`${api}/tickets/bulk`).send({ op: 'trash', ids: [second] }))).toEqual([['proj-1', 'K1', null]])
    expect((await request(app).get(`${api}/spec-chains`)).body.chains).toEqual([])
    expect(await told(request(app).post(`${api}/tickets/bulk`).send({ op: 'restore', ids: [second] }))).toEqual([['proj-1', 'K1', [second]]])
    expect(await told(request(app).post(`${api}/tickets/${first}/restore`))).toEqual([['proj-1', 'K1', [first, second]]])
  })

  it('refuse with the reason: no such chain, no such Spec, a Spec already in a chain, an Intent at launch', async () => {
    const first = await spec('First'), draft = await spec('Draft', false)
    await request(app).post(`${api}/spec-chains`).send({ name: 'A', specs: [first, draft] })
    expect((await request(app).get(`${api}/spec-chains/K9`)).status).toBe(404)
    const twice = await request(app).post(`${api}/spec-chains`).send({ name: 'B', specs: [first] })
    expect([twice.status, twice.body.error]).toEqual([409, 'in-another-chain'])
    const missing = await request(app).post(`${api}/spec-chains`).send({ name: 'B', specs: [404] })
    expect([missing.status, missing.body.error]).toEqual([404, 'unknown-spec'])
    const unnamed = await request(app).post(`${api}/spec-chains`).send({ specs: [] })
    expect([unnamed.status, unnamed.body.error]).toEqual([409, 'missing-field'])
    const launch = await request(app).post(`${api}/spec-chains/K1/launch`).send({})
    expect([launch.status, launch.body.error, launch.body.details]).toEqual([409, 'not-saved', [`#${draft} Draft is still an Intent.`]])
  })

  it('are launched with the same rules for every Spec, held, and dissolved', async () => {
    const first = await spec('First'), second = await spec('Second')
    await request(app).post(`${api}/spec-chains`).send({ name: 'A', specs: [first, second] })
    const invalid = await request(app).post(`${api}/spec-chains/K1/launch`).send({ rules: { budget: { minutes: -1, spendUsd: null } } })
    expect([invalid.status, invalid.body.error]).toEqual([409, 'invalid-rule'])
    // Its Specs are built with nobody present: no chain is launched while a spending limit is used up.
    spentLimit = SPENT_LIMIT
    const refused = await request(app).post(`${api}/spec-chains/K1/launch`).send({})
    expect([refused.status, refused.body.error]).toEqual([409, 'daily_budget_exceeded'])
    spentLimit = null
    broadcast.mockClear()
    const launched = await request(app).post(`${api}/spec-chains/K1/launch`).send({ rules: { budget: { minutes: 20, spendUsd: 3 } }, engine: { provider: 'claude', model: 'sonnet' } })
    expect(launched.body.chain).toMatchObject({ state: 'running', standing: 'working', current: first, engine: { provider: 'claude', model: 'sonnet' }, members: [{ id: first }, { id: second, waitsFor: first }] })
    // Each Spec says its rules changed, and the chain says it was launched.
    expect(frames('spec_record_updated').map(frame => frame.ticketId)).toEqual([first, second])
    expect(frames('spec_chain_updated')).toHaveLength(1)
    for (const id of [first, second]) expect((await request(app).get(`${api}/tickets/${id}/record`)).body.rules.budget).toEqual({ minutes: 20, spendUsd: 3 })
    const running = await request(app).delete(`${api}/spec-chains/K1`)
    expect([running.status, running.body.error]).toEqual([409, 'invalid-state'])
    expect((await request(app).post(`${api}/spec-chains/K1/hold`)).body.chain).toMatchObject({ state: 'held', standing: 'held' })
    expect((await request(app).delete(`${api}/spec-chains/K1`)).body).toEqual({ dissolved: true })
    expect(frames('spec_chain_updated').at(-1)).toMatchObject({ chainId: 'K1', chain: null })
    expect((await request(app).get(`${api}/spec-chains`)).body.chains).toEqual([])
    expect((await request(app).get(`${api}/tickets/${first}/record`)).body.record.state).toBe('saved')
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); bindProjectOwnership(() => ownership) })
  afterEach(() => { bindProjectOwnership(null) })

  it('launches a chain once it has the turn on all of it, and gives the turn back when it cannot be launched', async () => {
    const saved = await spec('Export'), intent = await spec('Import', false)
    const { id } = (await request(app).post(`${api}/spec-chains`).send({ name: 'M', specs: [saved, intent] })).body.chain
    ownership.asked = []
    const refused = await request(app).post(`${api}/spec-chains/${id}/launch`)
    expect([refused.status, refused.body.error]).toEqual([409, 'not-saved'])
    expect(ownership.asked).toEqual(['claim K1', 'abandon K1'])
    expect((await request(app).post(`${api}/spec-chains/K9/launch`)).status).toBe(404)
    await request(app).put(`${api}/spec-chains/${id}`).send({ specs: [saved] })
    ownership.asked = []
    expect((await request(app).post(`${api}/spec-chains/${id}/launch`)).body.chain.state).toBe('running')
    expect(ownership.asked).toEqual(['claim K1', 'publish'])
  })

  it('refuses every change of a chain another computer builds, and lists it as ever', async () => {
    const saved = await spec('Export')
    await request(app).post(`${api}/spec-chains`).send({ name: 'M', specs: [saved] })
    ownership.away.set('K1', 'MacBook')
    const refusal = [409, { error: 'built-elsewhere', detail: 'Chain K1 is being built on MacBook: here it can only be read.', details: ['MacBook'] }]
    for (const act of ['launch', 'hold', 'discard', 'auto-check']) { const answer = await request(app).post(`${api}/spec-chains/K1/${act}`); expect([answer.status, answer.body], act).toEqual(refusal) }
    const changed = await request(app).put(`${api}/spec-chains/K1`).send({ name: 'Other' }), gone = await request(app).delete(`${api}/spec-chains/K1`)
    expect([[changed.status, changed.body], [gone.status, gone.body]]).toEqual([refusal, refusal])
    expect((await request(app).get(`${api}/spec-chains`)).body.chains).toMatchObject([{ id: 'K1', name: 'M' }])
  })
})

describe('the pull request of a chain', () => {
  it('is neither read nor merged when it is of no repository of the project', async () => {
    const THEIRS = 'https://github.com/acme/app-evil/pull/9', home = projectHomeDir('proj')
    execFileSync('git', ['init', '-q', tmpDir]); execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], { cwd: tmpDir })
    const ids = [await spec('One'), await spec('Two')]
    const { id } = (await request(app).post(`${api}/spec-chains`).send({ name: 'Milestone', specs: ids })).body.chain
    launchChainByPerson(PERSON, { projectHome: home, ticketStorePath: path.join(tmpDir, '.specrails', 'local-tickets.json') } as never, id)
    for (const spec of ids) {
      writeSpecRecord(home, markDelivered(readSpecRecord(home, spec)!, { branch: 'chain/milestone', prUrl: THEIRS }, '2026-12-19T10:00:00.000Z'))
      fs.writeFileSync(path.join(specRecordDir(home, spec), 'supervisor.json'), JSON.stringify({ started: true, finished: true, turnsSeen: 1, idleTurns: 0, told: {}, harnessFailures: 0, log: [] }))
    }
    expect((await request(app).get(`${api}/spec-chains/${id}/merge`)).body.merge).toMatchObject({ state: 'waiting', reason: 'foreign' })
    for (const act of ['merge', 'resolve']) expect((await request(app).post(`${api}/spec-chains/${id}/${act}`).send({})).body).toMatchObject({ error: 'foreign-pull-request', details: [THEIRS] })
    expect(ghMock.mock.calls.filter(([args]) => args[0] === 'pr')).toEqual([])
  })
})
