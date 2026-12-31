import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import express from 'express'
import fs from 'fs'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import os from 'os'
import path from 'path'
import request from 'supertest'

// The checks of the project are somebody else's to run here, and so is the model that reads. Git, the checkouts and the records are the real ones.
const checksRun = vi.fn(async (_checkout: string): Promise<void> => {})
vi.mock('./modules/harness/runtime/core-verification', () => ({ coreVerification: { verify: vi.fn(), identify: vi.fn(async () => 'hash-1'), baseline: vi.fn(async ({ workspace }: { workspace: { repositories: Array<{ path: string }> } }) => { await checksRun(workspace.repositories[0]!.path); return { facts: { status: 'green' }, candidateHash: 'hash-1', planHash: 'p', state: { schemaVersion: 1 } } }) } }))
const reads = vi.fn(async (_prompt: string): Promise<unknown[]> => [])
vi.mock('./modules/harness/runtime/pure-model', () => ({ runPureModel: async ({ userPrompt }: { userPrompt: string }) => ({ text: JSON.stringify({ marks: await reads(userPrompt) }), model: 'm', provider: 'claude', costUsd: 0, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }) }))

vi.mock('./auth', async original => ({ ...await original<typeof import('./auth')>(), loadOrGenerateToken: () => 'spec-agree-test-token' }))

import { callerMark, type MarkedCaller } from './caller'
import { initDb } from './db'
import { tieDefining } from './defining-host'
import { initDesktopDb, setDesktopSetting } from './desktop-db'
import { projectHomeDir } from './install-config-path'
import type { McpToolContext } from './mcp/tools/types'
import { specAction } from './mcp/v2/tools/mission-spec'
import { commandHash } from './modules/accepted-commands/domain/command-hash'
import { classifyToolCall } from './modules/audit'
import { createProjectAgentAudit } from './modules/audit/adapters/runtime'
import { addAgentMessage, archiveAgentConversation, createAgentConversation, getAgentConversation } from './modules/agents/runtime/agent-store'
import { saveProjectChecks } from './modules/agent-runtime/runtime/agent-runtime-settings'
import { setMissionHome } from './modules/agents/runtime/mission-home'
import { LIVE_START_TEXT } from './modules/harness/domain/instructions'
import { startChainMember } from './modules/harness/runtime/chain-build'
import { loadChain } from './modules/harness/runtime/chain-service'
import { setDefiningHost } from './modules/harness/runtime/harness-hosts'
import { noteUnderWay } from './modules/harness/runtime/intent-shown'
import { enqueueAgentInput } from './modules/missions/runtime/agent-input-store'
import { getAgentChatManager, setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { bindTurnNews } from './modules/missions/runtime/turn-news'
import { defineIntent } from './modules/specs/domain/intent-card'
import { newChain } from './modules/specs/domain/spec-chain'
import { AGENT, SPECRAILS } from './modules/specs/domain/spec-history'
import type { SpecRecord } from './modules/specs/domain/spec-record'
import { deleteSpecChain, readSpecChain, readSpecRecord, writeSpecChain, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { changeSpec } from './modules/specs/runtime/spec-records'
import { readNotes, readSpecWorkspace, writeNotes } from './modules/harness/runtime/spec-workspace'
import { createSpecHistory } from './modules/specs/runtime/spec-history'
import { bindSpecHistory } from './modules/specs/runtime/spec-history-binding'
import { readStore, resolveTicketStoragePath } from './modules/specs/runtime/ticket-store'
import { goOnWithWhatTheySaid } from './person-acts-host'
import type { ProjectContext, ProjectRegistry } from './project-registry'
import { createProjectRouter } from './project-router'
import { buildEnvOf, buildStartDeps } from './project-router-tickets-build'
import { setDetectedProvidersSupplier } from './provider-selection'
import { headOf, setAsideUncommitted } from './spec-chain-host'
import { defaultGitRunner } from './worktree-manager'

// What only the person decides about a Spec: agreeing to it, with its building when they say so, and taking that back.

let repo: string, home: string, previousHome: string | undefined, unbind: () => void, app: express.Express, desktopDb: ReturnType<typeof initDesktopDb>, mission: string, spent: object | null
let context: ProjectContext, registry: ProjectRegistry, audit: ReturnType<typeof createProjectAgentAudit>, busy: Set<string>, turns: Array<{ conversationId: string; text: string; key: string }>, left: unknown[]
const api = '/api/projects/proj-1', broadcast = vi.fn(), onSpecMoved = vi.fn()
const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' }).trim()

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-agree-')))
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-agree-home-')))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = home
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'index.js'), 'export const customers = []\n')
  git('add', '.'); git('commit', '-q', '-m', 'The shop')
  desktopDb = initDesktopDb(':memory:')
  mission = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
  spent = null; busy = new Set(); turns = []; left = []
  for (const mock of [broadcast, onSpecMoved]) mock.mockReset()
  reads.mockReset().mockResolvedValue([])
  setDetectedProvidersSupplier(() => ({ claude: true, codex: true }))
  const db = initDb(':memory:')
  audit = createProjectAgentAudit(db, { retentionDays: () => 30, autoStartRetention: false })
  context = { project: { id: 'proj-1', slug: 'proj', name: 'Shop', path: repo, db_path: ':memory:', provider: 'claude', added_at: '', last_seen_at: '' }, db, agentAudit: audit, ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() }, jiraSyncManager: { onSpecEdited: vi.fn(), onSpecMoved }, broadcast, dailyBudgetRejection: () => spent } as unknown as ProjectContext
  const ticketStorePath = (): string => resolveTicketStoragePath(repo)
  unbind = bindSpecHistory(ticketStorePath, createSpecHistory({ db: context.db, projectHome: projectHomeDir('proj'), ticketStorePath }))
  registry = { desktopDb, getContext: () => context, getContextByPath: () => undefined, touchProject: vi.fn(), listContexts: () => [context] } as unknown as ProjectRegistry
  setAgentChatManager({
    isBusy: (id: string) => busy.has(id), sessionState: () => null, pendingMessages: () => [], removeQueued: () => true, notifyConversationCreated: vi.fn(),
    startAutomaticTurn: async (conversationId: string, text: string, { turnKey }: { turnKey: string }) => { turns.push({ conversationId, text, key: turnKey }); return 'started' },
    leaveBuild: async (conversationId: string, build: object, by?: string) => { left.push({ conversationId, ...build, by }) },
  } as unknown as AgentChatManager)
  app = express()
  app.use(express.json())
  app.use('/api/projects', createProjectRouter(registry))
})
afterEach(async () => {
  setAgentChatManager(null); setDefiningHost(null); unbind(); audit.dispose()
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  // Git may still be taking one of its checkouts off the disk.
  for (const folder of [repo, home]) await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const envNow = () => ({ projectHome: projectHomeDir('proj'), ticketStorePath: resolveTicketStoragePath(repo) })
const recordOf = (id: number): SpecRecord => readSpecRecord(projectHomeDir('proj'), id)!
const loadStore = () => readStore(resolveTicketStoragePath(repo)).tickets as Record<number, ReturnType<typeof readStore>['tickets'][string] | undefined>
const rewrite = (id: number, change: (record: SpecRecord) => SpecRecord): void => { writeSpecRecord(projectHomeDir('proj'), change(recordOf(id))) }
const EXPORT = { title: 'Export the customers', problem: 'They are copied by hand.', outcome: 'A file with every customer is downloaded.', criteria: [{ text: 'There is an Export button above the list.' }, { text: 'The file has one line per customer.' }] }
/** An Intent as the agent of the mission leaves it, already read, and shown a minute ago. */
async function intent(given: object = {}, conversationId: string | undefined = mission): Promise<number> {
  const { body, status } = await request(app).post(`${api}/spec-intents`).send({ ...(conversationId ? { conversationId } : {}), by: 'agent', ...EXPORT, ...given })
  expect([status, body.error, body.detail]).toEqual([201, undefined, undefined])
  const id = body.record.id as number
  await request(app).post(`${api}/tickets/${id}/record/check`).expect(200)
  rewrite(id, record => ({ ...record, wordedAt: new Date(Date.now() - 60_000).toISOString() }))
  return id
}
const versionOf = async (id: number): Promise<string> => (await request(app).get(`${api}/tickets/${id}/record`)).body.summary.intent.version
const post = async (at: string, body: object = {}, as?: MarkedCaller) => { const call = request(app).post(`${api}${at}`); const { status, body: answer } = await (as ? call.set(callerMark(as)) : call).send(body); return { status, body: answer } }
/** They press one of the buttons of the card they have in front. */
const agree = async (id: number, then: string, more: object = {}, as?: MarkedCaller) => post(`/tickets/${id}/record/agree`, { then, seen: await versionOf(id), ...more }, as)
const undo = (id: number, body: object = {}, as?: MarkedCaller) => post(`/tickets/${id}/record/undo`, body, as)

/** What the reader left marked in its first criterion. */
const marked = (text: string): SpecRecord['marks'][number] => ({ id: 'M1', about: 'criterion', criterionId: 'C1', text, state: 'open', at: new Date().toISOString() })
/** Somebody is reading it, until `ends`. */
function beingRead(id: number, state: 'reading' | 'settling' = 'reading'): { ends: (change?: (record: SpecRecord) => SpecRecord) => void } {
  const env = envNow()
  const reading = { state, round: 1, startedAt: new Date().toISOString() }
  noteUnderWay('reading', env, id, true)
  rewrite(id, record => ({ ...record, reading }))
  return { ends: (change = record => record) => {
    noteUnderWay('reading', env, id, false)
    changeSpec(SPECRAILS, env, id, record => change({ ...record, reading: { ...reading, state: 'done', endedAt: new Date().toISOString() } }))
  } }
}

describe('agreeing to an Intent in one gesture', () => {
  it('accepts it and saves it, and says it is theirs', async () => {
    const id = await intent({ openQuestions: [{ question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true, criteria: [{ text: 'The columns are separated by commas.' }] }, { text: 'Semicolons' }] }] })
    const { status, body } = await agree(id, 'save')
    expect([status, body.record.state, body.agreed, body.took]).toEqual([200, 'saved', { at: expect.any(String), via: 'app', then: 'save' }, [{ spec: id, question: 'What separates the columns?', answer: 'Commas' }]])
    expect(body.record.criteria.map(({ text, accepted }: { text: string; accepted: boolean }) => [text, accepted])).toEqual([...EXPORT.criteria.map(({ text }) => [text, true]), ['The columns are separated by commas.', true]])
    expect([turns, body.started]).toEqual([[], undefined])
    expect((await request(app).get(`${api}/tickets/${id}/history`)).body.changes[0]).toMatchObject({ actor: 'person', via: 'app', op: 'saved' })
  })

  it('is for what they had in front: anything else is refused, and nothing is written', async () => {
    const id = await intent({ openQuestions: [{ question: 'Who may export it?' }] }), before = recordOf(id)
    for (const [body, error] of [[{ then: 'save' }, 'missing-field'], [{ then: 'save', seen: 'another' }, 'changed-since'], [{ then: 'later', seen: await versionOf(id) }, 'missing-field']] as const) expect((await post(`/tickets/${id}/record/agree`, body)).body.error).toBe(error)
    expect(await agree(id, 'live')).toMatchObject({ status: 409, body: { error: 'not-sufficient', details: ['Who may export it?'] } })
    expect(recordOf(id)).toEqual(before)
    await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ question: 0, answer: 'The owner' }).expect(200)
    expect((await agree(id, 'save')).body.record.openQuestions).toMatchObject([{ answer: 'The owner', settledBy: 'person' }])
  })

  it('builds it with them in its mission, once however many times it arrives', async () => {
    const id = await intent(), seen = await versionOf(id)
    const answers = await Promise.all([1, 2].map(() => post(`/tickets/${id}/record/agree`, { then: 'live', seen })))
    for (const { status, body } of answers) expect([status, body.record.state, body.record.mode, body.started]).toEqual([200, 'building', 'live', { mode: 'live', conversationId: mission }])
    expect(turns).toEqual([{ conversationId: mission, text: LIVE_START_TEXT, key: expect.stringContaining(`:${id}:`) }])
    expect(git('worktree', 'list').split('\n')).toHaveLength(2)
    // Another press of the same moment that only saved it, or none of them, takes nothing away; anybody who still has the card open is told that it is over.
    expect((await post(`/tickets/${id}/record/agree`, { then: 'save', seen })).body).toMatchObject({ record: { state: 'building' }, started: { mode: 'live' } })
    expect((await post(`/tickets/${id}/record/agree`, { then: 'save', seen: 'another' })).body.error).toBe('not-an-intent')
  })

  it('builds it when one place only saves it and another one, at once, asks for its building', async () => {
    const id = await intent(), seen = await versionOf(id)
    const [saved, built] = await Promise.all([post(`/tickets/${id}/record/agree`, { then: 'save', seen }), post(`/tickets/${id}/record/agree`, { then: 'live', seen }, { kind: 'phone', device: 'phone-1' })])
    expect([saved.status, built.status, built.body.started, recordOf(id).state]).toEqual([200, 200, { mode: 'live', conversationId: mission }, 'building'])
  })

  it('leaves it alone in a conversation of its own, and the mission still knows it', async () => {
    const id = await intent(), { body } = await agree(id, 'alone'), builder = body.started.conversationId
    expect([body.record.mode, builder === mission, body.queued]).toEqual(['alone', false, undefined])
    for (const conversation of [mission, builder]) expect((await request(app).get(`${api}/conversations/${conversation}/spec`)).body).toMatchObject({ id, state: 'building', summary: { conversationId: builder } })
    expect(turns).toEqual([])
  })

  describe('the mission it was defined in, once it is left alone', () => {
    const isArchived = (id = mission): boolean => !!getAgentConversation(desktopDb, id)?.archivedAt
    const news = () => broadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'agent_conversation_changed')

    it('is put away, and every window is told where it goes on', async () => {
      const builder = (await agree(await intent(), 'alone')).body.started.conversationId
      expect([isArchived(), isArchived(builder)]).toEqual([true, false])
      expect(news()).toEqual([expect.objectContaining({ conversationId: mission, continuedIn: builder })])
    })
    it('comes back when they take it back, and they are led to it', async () => {
      const id = await intent(), builder = (await agree(id, 'alone')).body.started.conversationId
      expect((await undo(id)).status).toBe(200)
      expect([isArchived(), isArchived(builder)]).toEqual([false, true])
      expect(news().at(-1)).toMatchObject({ conversationId: builder, continuedIn: mission })
    })
    it('stays when it is built with them, or only saved', async () => {
      await agree(await intent(), 'save')
      await agree(await intent({ title: 'Import the customers' }), 'live')
      expect([isArchived(), news()]).toEqual([false, []])
    })
    it('stays while another Intent of it waits for them', async () => {
      const id = await intent(), other = await intent({ title: 'Import the customers' }, createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id)
      rewrite(other, record => ({ ...record, conversationId: mission }))
      expect((await agree(id, 'alone')).body.started.mode).toBe('alone')
      expect(isArchived()).toBe(false)
    })
    it('waits for its agent to end, and stays if they wrote in it meanwhile', async () => {
      busy.add(mission)
      expect((await agree(await intent(), 'alone')).body.started.mode).toBe('alone')
      expect(isArchived()).toBe(false)
      busy.delete(mission)
      await vi.waitFor(() => expect(isArchived()).toBe(true), { timeout: 4_000 })

      const talking = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id, id = await intent({ title: 'Import the customers' }, talking)
      busy.add(talking); await agree(id, 'alone')
      await new Promise(resolve => setTimeout(resolve, 1_100))
      addAgentMessage(desktopDb, { conversationId: talking, role: 'user', content: 'And one more thing' })
      busy.delete(talking)
      await new Promise(resolve => setTimeout(resolve, 1_300))
      expect(isArchived(talking)).toBe(false)
    })
  })

  it('asks first what has to be decided, and does nothing until they decided', async () => {
    setDesktopSetting(desktopDb, 'harness_rail_capacity', '1')
    await agree(await intent(), 'alone')
    const other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id, id = await intent({ title: 'Import the customers' }, other), command = { repositoryId: 'primary', command: 'npm', args: ['run', 'import'] }
    rewrite(id, record => ({ ...record, proofs: [{ criterionId: 'C1', kind: 'test', command, registeredAt: record.createdAt }] }))
    spent = { error: 'daily_budget_exceeded', detail: 'The limit of today is used up.' }
    const asked = await agree(id, 'alone')
    expect([asked.status, asked.body.error, asked.body.needs]).toEqual([409, 'to-decide', { commands: [expect.objectContaining({ hash: commandHash(command), line: 'npm run import' })], place: { running: 1, most: 1 }, limit: spent }])
    expect([recordOf(id).state, (await agree(id, 'save', {}, { kind: 'order', device: 'laptop' })).status]).toEqual(['intent', 403])
    // With them there neither the places nor the limit hold it.
    expect((await agree(id, 'live')).body.needs).toEqual({ commands: expect.any(Array) })
    expect((await agree(id, 'alone', { decided: true })).body).toMatchObject({ record: { state: 'building' }, started: { mode: 'alone' }, queued: true })
  })

  it('stays saved when it cannot start, and says why', async () => {
    fs.rmSync(path.join(repo, '.git'), { recursive: true }); git('init', '-q', '-b', 'main')
    const id = await intent(), { status, body } = await agree(id, 'live')
    expect([status, body.record.state, body.started, body.notStarted]).toEqual([200, 'saved', undefined, { mode: 'live', reason: expect.stringMatching(/./), code: 'repository_has_no_commits' }])
    expect(recordOf(id).notStarted).toMatchObject(body.notStarted)
    // The same press again is told the same, and starts nothing either.
    expect((await post(`/tickets/${id}/record/agree`, { then: 'live', seen: 'another' })).body.error).toBe('not-an-intent')
    git('add', '.'); git('commit', '-q', '-m', 'The shop')
    expect((await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission })).body.record.state).toBe('building')
  })

  it('can only be saved where there is no Git repository', async () => {
    fs.rmSync(path.join(repo, '.git'), { recursive: true })
    const id = await intent()
    for (const then of ['live', 'alone']) expect((await agree(id, then)).body.error).toBe('no-repository')
    expect((await agree(id, 'save')).body.record.state).toBe('saved')
  })
})

describe('who gives a yes, takes it back or sends something to its agent', () => {
  it('is the person, here, on their phone or with an assistant they use: nobody else, whatever it says', async () => {
    const id = await intent(), before = recordOf(id), routes = [`/tickets/${id}/record/agree`, `/tickets/${id}/record/undo`, `/tickets/${id}/record/ask-agent`, `/tickets/${id}/record/define-later`, '/spec-chains/K1/agree', '/spec-chains/K1/undo']
    for (const at of routes) {
      const doors = [['app', 'person-only'], ['agent', 'person-only'], ['order', /ask-agent|define-later/.test(at) ? 'missing-field' : 'person-only'], ['phone', ''], ['mcp', ''], ['', '']] as const
      for (const [kind, refused] of doors) {
        const caller = kind === 'agent' ? { kind, mission } : kind === 'phone' || kind === 'order' ? { kind, device: 'd1' } : kind ? { kind } : undefined
        const { body } = await post(at, {}, caller as MarkedCaller | undefined)
        // What gets through is answered for what it lacks, or for what is not there.
        if (refused) expect(body.error, `${kind} at ${at}`).toBe(at.startsWith('/spec-chains') && kind === 'agent' ? 'unknown-chain' : at.endsWith('undo') && kind === 'agent' ? undefined : refused)
        else expect(body.error, `${kind} at ${at}`).not.toBe('person-only')
      }
    }
    expect(recordOf(id)).toEqual(before)
  })
})

describe('what a yes would take with it, before they give it', () => {
  const foresee = async (at: string, query: object) => { const { status, body } = await request(app).get(`${api}${at}/agree`).query(query); return { status, body } }
  const QUESTION = { question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true, criteria: [{ text: 'The columns are separated by commas.' }], careful: 'A comma inside a name' }, { text: 'Semicolons' }] }

  it('is all that they are asked with, and nothing changes', async () => {
    const id = await intent({ criteria: [{ text: 'There is an Export button above the list.', shown: 'On the page of customers' }, EXPORT.criteria[1]], openQuestions: [QUESTION] })
    changeSpec(AGENT, envNow(), id, (record, at) => defineIntent(record, { decisions: [
      { text: 'It takes every customer.', reason: 'Nothing says otherwise.' }, { text: 'It is a CSV file.', reason: 'Every spreadsheet opens it.', otherwise: { text: 'It is a spreadsheet.' } },
    ] }, 'agent', at))
    // The second one turned over by them, and read since.
    await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ decision: 'D2', turn: true }).expect(200)
    await request(app).post(`${api}/tickets/${id}/record/check`).send({}).expect(200)
    rewrite(id, record => ({ ...record, marks: [marked('For whom?')] })); const before = recordOf(id)
    const { body } = await foresee(`/tickets/${id}/record`, { then: 'live' })
    expect(body).toEqual({
      version: await versionOf(id),
      specs: [{ id, title: EXPORT.title, outcome: EXPORT.outcome, criteria: [
        { id: 'C1', text: 'There is an Export button above the list.', shown: 'On the page of customers' }, { id: 'C2', text: 'The file has one line per customer.' },
        { id: 'C3', text: 'The columns are separated by commas.', recommended: true },
      ], decisions: [{ id: 'D1', text: 'It takes every customer.' }, { id: 'D2', text: 'It is a spreadsheet.', turned: true }] }],
      took: [{ spec: id, question: 'What separates the columns?', answer: 'Commas' }], careful: ['A comma inside a name'], setAside: ['For whom?'],
    })
    expect(recordOf(id)).toEqual(before)
    // It is what they say yes to: the same one, and what it leaves written.
    const { body: agreed } = await post(`/tickets/${id}/record/agree`, { then: 'save', seen: body.version })
    expect([agreed.took, agreed.careful, agreed.setAside, agreed.record.criteria.map(({ text }: { text: string }) => text)]).toEqual([body.took, body.careful, body.setAside, body.specs[0].criteria.map(({ text }: { text: string }) => text)])
  })

  it('says that it is read first, and what has to be decided before it is built', async () => {
    const id = await intent(), command = { repositoryId: 'primary', command: 'npm', args: ['run', 'import'] }
    expect((await foresee(`/tickets/${id}/record`, { then: 'live' })).body).toEqual({ version: await versionOf(id), specs: [expect.anything()], took: [], careful: [], setAside: [] })
    await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ criterion: 'C1', text: 'There is an Export button beside the search.' }).expect(200)
    rewrite(id, record => ({ ...record, proofs: [{ criterionId: 'C1', kind: 'test', command, registeredAt: record.createdAt }] }))
    expect((await foresee(`/tickets/${id}/record`, { then: 'live' })).body).toMatchObject({ unread: true, needs: { commands: [{ line: 'npm run import' }] } })
    expect((await foresee(`/tickets/${id}/record`, { then: 'save' })).body).not.toHaveProperty('needs')
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('is of a whole plan too, with what each of its Intents brings', async () => {
    const steps = [await intent({ careful: ['It has the address of every customer.'] }), await intent({ title: 'Import the customers', openQuestions: [{ question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true }, { text: 'Semicolons' }] }] }, '')]
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
    const { body } = await request(app).get(`${api}/spec-chains/K1/agree?then=alone`)
    expect(body).toMatchObject({ specs: [{ id: steps[0], title: 'Export the customers' }, { id: steps[1], title: 'Import the customers' }], took: [{ spec: steps[1], answer: 'Commas' }], careful: ['It has the address of every customer.'], setAside: [] })
    expect((await post('/spec-chains/K1/agree', { then: 'save', seen: body.version })).body.chain).toMatchObject({ members: [{ state: 'saved' }, { state: 'saved' }] })
    expect((await request(app).get(`${api}/spec-chains/K7/agree?then=alone`)).status).toBe(404)
  })

  it('is refused as the yes would be', async () => {
    const id = await intent({ openQuestions: [{ question: 'Who may export it?' }] }), at = `/tickets/${id}/record`
    expect(await foresee(at, { then: 'save' })).toMatchObject({ status: 409, body: { error: 'not-sufficient', details: ['Who may export it?'] } })
    expect((await foresee(at, { then: 'save', seen: 'another' })).body.error).toBe('changed-since')
    expect((await foresee(at, { then: 'now' })).body.error).toBe('missing-field')
    await request(app).put(`${api}${at}/intent/item`).send({ question: 0, delegated: true }).expect(200)
    await agree(id, 'save')
    expect((await foresee(at, { then: 'save' })).body.error).toBe('not-an-intent')
  })
})

describe('what they send to its agent from the card', () => {
  const ask = (id: number, body: object, as?: MarkedCaller) => post(`/tickets/${id}/record/ask-agent`, body, as)
  beforeEach(() => { tieDefining({ db: desktopDb, missions: getAgentChatManager()!, envFor: () => null, moved: vi.fn() }) })
  afterEach(() => { bindTurnNews(null); vi.useRealTimers() })

  it('is a turn of its mission, about what they were looking at', async () => {
    const id = await intent({ openQuestions: [{ question: 'Who may export it?' }] })
    rewrite(id, record => ({ ...record, marks: [marked('For whom is the button?')] }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    expect((await ask(id, { mark: 'M1' })).body).toEqual({ asked: true })
    expect((await ask(id, { text: 'Compare it with what we have', question: 0, asked: 'Who may export it?' })).body).toEqual({ asked: true })
    // What they send in a row is one message.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(turns).toEqual([expect.objectContaining({ conversationId: mission, text: expect.stringContaining('For whom is the button?') })])
    expect(turns[0]!.text).toMatch(/Who may export it\?[\s\S]*Compare it with what we have/)
    changeSpec(AGENT, envNow(), id, (record, at) => defineIntent(record, { decisions: [{ text: 'It takes every customer.', reason: 'Nothing says otherwise.' }] }, 'agent', at))
    expect((await ask(id, { decision: 'D1', text: '' })).body).toEqual({ asked: true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(turns.at(-1)!.text).toContain('About "It takes every customer.": they leave it to you to settle.')
    expect((await ask(id, { text: 'And this', question: 0, asked: 'Another one?' })).body.error).toBe('changed-since')
    expect((await ask(id, { mark: 'M7' })).body.error).toBe('changed-since')
    expect((await ask(id, {})).body.error).toBe('missing-field')
  })

  it('is theirs to send, while it is an Intent and its mission takes messages', async () => {
    const id = await intent()
    expect((await ask(id, { text: 'Do it otherwise' }, { kind: 'agent', mission })).status).toBe(403)
    archiveAgentConversation(desktopDb, mission)
    expect((await ask(id, { text: 'Do it otherwise' })).body.error).toBe('invalid-state')
    await agree(id, 'save')
    expect((await ask(id, { text: 'Do it otherwise' })).body.error).toBe('not-an-intent')
    expect(turns).toEqual([])
  })
})

describe('what comes after it, when they want it defined too', () => {
  const later = (id: number, body: object = { text: 'Define this too: import them.', language: 'es' }, as?: MarkedCaller) => post(`/tickets/${id}/record/define-later`, body, as)
  const said = vi.fn(async (conversationId: string, text: string, { queueId }: { queueId: string }) => { enqueueAgentInput(desktopDb, { conversationId, queueId, text }) })
  beforeEach(() => {
    said.mockClear()
    tieDefining({ db: desktopDb, missions: Object.assign(getAgentChatManager()!, { sendMessage: said, networkWait: () => null, controlNetworkWait: () => ({ ok: false }) }) as never, envFor: () => null, moved: vi.fn() })
  })
  afterEach(() => { bindTurnNews(null) })

  it('is asked for in its mission in their own words, and the card says that it is being written', async () => {
    const id = await intent({ later: ['Import them from a file.'] }), version = await versionOf(id)
    expect((await request(app).get(`${api}/tickets/${id}/record`)).body.summary.rest).toEqual({ state: 'offered' })
    broadcast.mockClear()
    const { status, body } = await later(id, { text: '  Definir también esto: importarlos.  ', language: 'es-MX' })
    expect([status, body.summary.rest, body.record.later]).toEqual([200, { state: 'writing' }, ['Import them from a file.']])
    expect(said.mock.calls).toEqual([[mission, 'Definir también esto: importarlos.', { language: 'es', queueId: expect.stringMatching(new RegExp(`^define-later:${id}:`)), deliveryMode: 'queue' }]])
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'spec_record_updated', ticketId: id, summary: expect.objectContaining({ rest: { state: 'writing' } }) }))
    // A yes to this one goes on as it was, to what they had in front.
    expect((await post(`/tickets/${id}/record/agree`, { then: 'save', seen: version })).body.summary).toMatchObject({ state: 'saved', rest: { state: 'writing' } })
  })
  it('says from where they asked, and takes nothing but words', async () => {
    const [a, b, c] = [await intent({ later: ['Import them.'] }), await intent({ later: ['Import them.'] }, createAgentConversation(desktopDb, { provider: 'claude' }).id), await intent({}, createAgentConversation(desktopDb, { provider: 'claude' }).id)]
    await later(a, { text: 'Define it' }, { kind: 'mcp' }); await later(b, { text: 'Define it', language: 'xx' }, { kind: 'order', device: 'the laptop' })
    expect(said.mock.calls.map(([, , { queueId, ...from }]) => from)).toEqual([{ surface: 'mcp', deliveryMode: 'queue' }, { byOrder: 'the laptop', deliveryMode: 'queue' }])
    for (const text of [undefined, ' ', 7, 'x'.repeat(4_001)]) expect((await later(c, { text })).body.error).toBe('missing-field')
    expect((await later(c)).body.error).toBe('changed-since')
    expect((await later(99)).status).toBe(404)
  })
})

describe('what they change on the card', () => {
  it('is one part of it at a time, and the rest stays as it is written', async () => {
    const id = await intent({ openQuestions: [{ question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true }, { text: 'Semicolons', criteria: [{ text: 'Semicolons separate them.' }] }] }] }), first = EXPORT.criteria.map(({ text }) => text)
    changeSpec(AGENT, envNow(), id, (record, at) => defineIntent(record, { decisions: [{ text: 'It takes every customer.', reason: 'Nothing says otherwise.', otherwise: { text: 'Only the ones on the screen', criteria: [{ text: 'Only those on the screen are in it.' }] } }] }, 'agent', at))
    const item = async (body: object): Promise<{ record: SpecRecord; error?: string }> => (await request(app).put(`${api}/tickets/${id}/record/intent/item`).send(body)).body
    const texts = async (body: object): Promise<string[]> => (await item(body)).record.criteria.filter(({ retired }) => !retired).map(({ text }) => text)
    expect(await texts({ question: 0, asked: 'What separates the columns?', option: 1 })).toEqual([...first, 'Semicolons separate them.'])
    expect(recordOf(id).openQuestions[0]).toMatchObject({ answer: 'Semicolons', settledBy: 'person' })
    expect((await item({ question: 0, asked: 'Another one?', option: 0 })).error).toBe('changed-since')
    expect(await texts({ question: 0, open: true })).toEqual(first)
    expect(await texts({ decision: 'D1', turn: true })).toEqual([...first, 'Only those on the screen are in it.'])
    expect(await texts({ decision: 'D1', back: true })).toEqual(first)
    expect((await item({ criterion: 'C1', shown: 'On the page of customers, above the list' })).record.criteria[0]).toMatchObject({ shown: 'On the page of customers, above the list' })
    expect((await item({ small: false })).record.small).toEqual({ on: false, by: 'person' })
    // An agent says what it thinks, not what they chose.
    expect((await item({ question: 0, answer: 'Commas', by: 'agent' })).record.openQuestions[0]).not.toHaveProperty('settledBy')
  })
})

describe('a yes to what nobody has read', () => {
  const reword = (id: number, text: string) => request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ criterion: 'C1', text }).expect(200)

  const OUTSIDE: MarkedCaller = { kind: 'mcp' }
  const state = async (id: number) => (await request(app).get(`${api}/tickets/${id}/build/state`)).body
  const kept = async (id: number): Promise<unknown> => (await state(id)).kept

  it('has it read first, and what the reader marks is shown before it counts', async () => {
    const id = await intent()
    await reword(id, 'There is an Export button beside the search.')
    reads.mockResolvedValueOnce([{ about: 'criterion', criterion: 'C1', text: 'Which search?' }])
    const held = await agree(id, 'save', {}, OUTSIDE)
    expect([held.status, held.body.error, held.body.details, recordOf(id).state]).toEqual([409, 'not-sufficient', [expect.stringContaining('Which search?')], 'intent'])
    // Seen now, the same press agrees to it as it is.
    expect((await agree(id, 'save')).body).toMatchObject({ record: { state: 'saved' }, setAside: ['Which search?'] })
  })

  it('is a failure of Specrails when it cannot be read', async () => {
    const id = await intent()
    await reword(id, 'There is an Export button beside the search.')
    reads.mockRejectedValue(new Error('no network'))
    expect(await agree(id, 'save', {}, OUTSIDE)).toMatchObject({ status: 502, body: { error: 'specrails_failure' } })
    expect((await request(app).get(`${api}/tickets/${id}/record`)).body).toMatchObject({ record: { state: 'intent' }, summary: { intent: { stage: 'failed' } } })
  })

  it('is kept from a window or a phone, that go on with something else, and it can be taken back while it waits', async () => {
    const id = await intent()
    await reword(id, 'There is an Export button beside the search.')
    let ends = (): void => undefined
    reads.mockImplementationOnce(() => new Promise(resolve => { ends = () => resolve([]) }))
    expect((await agree(id, 'live')).body).toMatchObject({ kept: { then: 'live' }, record: { state: 'intent' } })
    await vi.waitFor(() => expect(reads).toHaveBeenCalled())
    expect((await undo(id, { waiting: true })).body).toMatchObject({ kept: null, record: { state: 'intent' } })
    ends()
    await vi.waitFor(async () => expect((await request(app).get(`${api}/tickets/${id}/record`)).body.summary.intent.stage).toBe('ready'))
    expect(recordOf(id).state).toBe('intent')
    // It has gone on: there is nothing that waits, and what they agreed to stays.
    expect((await agree(id, 'live')).body.record.state).toBe('building')
    expect((await undo(id, { waiting: true })).body).toMatchObject({ kept: null, record: { state: 'building' } })
  })

  it('no longer holds when the reader marks something, and the same press again goes on without it', async () => {
    const id = await intent()
    await reword(id, 'There is an Export button beside the search.')
    reads.mockResolvedValueOnce([{ about: 'criterion', criterion: 'C1', text: 'Which search?' }])
    expect((await agree(id, 'save')).body.kept).toEqual({ then: 'save' })
    await vi.waitFor(async () => expect(await kept(id)).toBeNull())
    expect(recordOf(id)).toMatchObject({ state: 'intent', marks: [expect.objectContaining({ text: 'Which search?' })] })
    // Whoever shows it says so, and knows how they had it.
    const lapsed = { then: 'save', why: 'marks', at: expect.any(String) }
    expect(await state(id)).toMatchObject({ lapsed, summary: { lapsed }, had: { id, marks: [], criteria: [expect.objectContaining({ text: 'There is an Export button beside the search.' }), expect.anything()] } })
    expect(broadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'spec_record_updated').at(-1)).toMatchObject({ ticketId: id, summary: { lapsed } })
    const { body } = await agree(id, 'save')
    expect(body).toMatchObject({ record: { state: 'saved' }, setAside: ['Which search?'], lapsed: null })
    expect((await state(id)).had).toBeUndefined()
  })

  it('that holds no more has nothing to tell once they take it back, change something or send something to its agent', async () => {
    const phone = { kind: 'phone', device: 'phone-1' } as const, id = await intent()
    const lapses = async (): Promise<void> => {
      const reading = beingRead(id)
      await agree(id, 'live', {}, phone)
      reading.ends(record => ({ ...record, outcome: `${record.outcome} And sent.` }))
      await vi.waitFor(async () => expect((await state(id)).lapsed).toMatchObject({ why: 'changed' }))
    }
    await lapses()
    expect((await undo(id, { waiting: true }, phone)).body).toMatchObject({ kept: null, lapsed: null, record: { state: 'intent' } })
    await lapses()
    await reword(id, 'There is an Export button beside the search.')
    expect((await state(id)).lapsed).toBeNull()
    await vi.waitFor(async () => expect((await state(id)).summary.intent.stage).toBe('ready'), { timeout: 10_000 })
    await lapses()
    tieDefining({ db: desktopDb, missions: getAgentChatManager()!, envFor: () => null, moved: vi.fn() })
    await request(app).post(`${api}/tickets/${id}/record/ask-agent`).send({ text: 'And with a date' }).expect(200)
    expect((await state(id)).lapsed).toBeNull()
    bindTurnNews(null)
  })

  it('waits here while somebody is reading it, and goes on by itself', async () => {
    const id = await intent(), reading = beingRead(id)
    expect((await agree(id, 'live', {}, { kind: 'phone', device: 'phone-1' })).body).toMatchObject({ kept: { then: 'live' }, record: { state: 'intent' } })
    expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.kept).toEqual({ then: 'live' })
    reading.ends()
    await vi.waitFor(() => expect(recordOf(id)).toMatchObject({ state: 'building', agreed: { via: 'companion', then: 'live' } }), { timeout: 10_000 })
    expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.kept).toBeNull()
  })

  it('no longer holds when it says something else by the time it is read, or something is theirs to answer', async () => {
    const phone = { kind: 'phone', device: 'phone-1' } as const, changed = await intent(), first = beingRead(changed)
    await agree(changed, 'save', {}, phone)
    first.ends(record => ({ ...record, outcome: 'A spreadsheet is downloaded.' }))
    await vi.waitFor(async () => expect((await request(app).get(`${api}/tickets/${changed}/build/state`)).body.kept).toBeNull())
    const other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id, asks = await intent({ title: 'Import' }, other), second = beingRead(asks)
    await agree(asks, 'save', {}, phone)
    second.ends(record => ({ ...record, openQuestions: [{ question: 'Who may import?' }] }))
    await vi.waitFor(async () => expect((await request(app).get(`${api}/tickets/${asks}/build/state`)).body.kept).toBeNull())
    expect([recordOf(changed).state, recordOf(asks).state]).toEqual(['intent', 'intent'])
  })

  it('goes on when Specrails opens again, when it had closed before it was read, unless they took it back in between', async () => {
    const phone = { kind: 'phone', device: 'phone-1' } as const, env = buildEnvOf(context, resolveTicketStoragePath(repo), desktopDb)
    /** What it had in memory is gone, and so is whoever was reading. */
    const closes = async (id: number, reading: ReturnType<typeof beingRead>): Promise<void> => {
      const notes = readNotes(env.projectHome, 'kept-agreements')
      await undo(id, { waiting: true })
      reading.ends()
      writeNotes(env.projectHome, 'kept-agreements', notes)
    }
    const id = await intent(), first = beingRead(id)
    await agree(id, 'alone', {}, phone)
    await closes(id, first)
    expect([await kept(id), recordOf(id).state]).toEqual([null, 'intent'])
    goOnWithWhatTheySaid(registry, () => env)
    await vi.waitFor(() => expect(recordOf(id)).toMatchObject({ state: 'building', mode: 'alone', agreed: { via: 'companion', then: 'alone' } }), { timeout: 10_000 })

    const other = await intent({ title: 'Import' }, createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id), second = beingRead(other)
    await agree(other, 'alone', {}, phone)
    await closes(other, second)
    await undo(other, { waiting: true }, phone)
    goOnWithWhatTheySaid(registry, () => env)
    expect([await kept(other), recordOf(other).state]).toEqual([null, 'intent'])
  })

  it('is shown on the plan it is of, and its mission is told when what they said no longer holds', async () => {
    const steps = [await intent(), await intent({ title: 'Import the customers' }, '')], reading = beingRead(steps[1]!)
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
    busy.add(mission)
    const { id: messageId } = addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content: 'sí, las dos' } as Parameters<typeof addAgentMessage>[1])
    desktopDb.prepare("UPDATE agent_messages SET created_at = datetime('now', '-2 seconds') WHERE id = ?").run(messageId)
    expect((await post('/spec-chains/K1/agree', { then: 'alone', words: 'sí, las dos' }, { kind: 'agent', mission })).body).toMatchObject({ kept: { then: 'alone' }, chain: { state: 'draft', kept: { then: 'alone' } } })
    expect(broadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'spec_chain_updated').at(-1)).toMatchObject({ chainId: 'K1', chain: { kept: { then: 'alone' } } })
    reading.ends(record => ({ ...record, openQuestions: [{ question: 'Who may import?' }] }))
    await vi.waitFor(() => expect(turns).toEqual([{ conversationId: mission, text: 'They said yes to the plan "Customers in and out", and it is not agreed: the reading left something only they can answer: "Who may import?". Ask them.', key: `agree-kept:K1:${messageId}` }]))
    expect(broadcast.mock.calls.map(([message]) => message).filter(({ type }) => type === 'spec_chain_updated').at(-1)!.chain.kept ?? null).toBeNull()
    expect(steps.map(id => recordOf(id).state)).toEqual(['intent', 'intent'])
  })

  it('does not set aside what was marked while it was being read: no card had shown it', async () => {
    const id = await intent(), mark = { id: 'M1', about: 'criterion' as const, criterionId: 'C1', text: 'Which list?', state: 'open' as const, at: new Date().toISOString() }
    rewrite(id, record => ({ ...record, marks: [mark] }))
    const reading = beingRead(id, 'settling')
    expect((await agree(id, 'save', {}, { kind: 'phone', device: 'phone-1' })).body.kept).toEqual({ then: 'save' })
    // Its agent ends without a word about it.
    reading.ends()
    await vi.waitFor(async () => expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body.kept).toBeNull())
    expect(recordOf(id)).toMatchObject({ state: 'intent', marks: [{ id: 'M1', state: 'open' }] })
    // With it in front, their yes is to the Intent as it is.
    expect((await agree(id, 'save')).body).toMatchObject({ record: { state: 'saved' }, setAside: ['Which list?'] })
  })
})

describe('taking a yes back', () => {
  const checkoutsOf = (id: number): string[] => (JSON.parse(fs.readFileSync(path.join(projectHomeDir('proj'), 'specs', String(id), 'workspace.json'), 'utf8')) as { repositories: Array<{ path: string }> }).repositories.map(({ path: at }) => at)
  const undoable = async (id: number): Promise<boolean | undefined> => (await request(app).get(`${api}/tickets/${id}/build/state`)).body.undoable

  it('leaves the Intent as it was, with what they had answered, and nothing of its building', async () => {
    const id = await intent({ openQuestions: [{ question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true, criteria: [{ text: 'Commas separate them.' }] }, { text: 'Semicolons' }] }, { question: 'Who may export it?' }] })
    await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ question: 1, answer: 'The owner' }).expect(200)
    const { criteria, openQuestions } = recordOf(id)
    for (const then of ['save', 'live', 'alone']) {
      const { body } = await agree(id, then), builder = body.started?.conversationId
      expect([then, body.error, body.details, body.notStarted]).toEqual([then, undefined, undefined, undefined])
      expect(await undoable(id)).toBe(true)
      const taken = await undo(id)
      expect([taken.status, taken.body.record.state, taken.body.record.agreed, taken.body.record.mode, taken.body.record.conversationId]).toEqual([200, 'intent', undefined, undefined, mission])
      expect([recordOf(id).criteria.map(({ text }) => text), recordOf(id).openQuestions]).toEqual([criteria.map(({ text }) => text), openQuestions])
      expect(git('worktree', 'list').split('\n')).toHaveLength(1)
      expect(git('branch', '--list')).toBe('* main')
      // The conversation that was opened only for it is put away, and never the one they talk in.
      if (then === 'alone') expect(getAgentConversation(desktopDb, builder)?.archivedAt).toEqual(expect.any(String))
      expect(getAgentConversation(desktopDb, mission)?.archivedAt ?? null).toBeNull()
    }
    // Once more is the same.
    expect((await undo(id)).status).toBe(200)
    expect(await undoable(id)).toBeUndefined()
  })

  it('takes back only the start, when that came apart from their yes', async () => {
    const id = await intent()
    await agree(id, 'save')
    await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission }).expect(200)
    expect((await undo(id)).body.record).toMatchObject({ state: 'saved', agreed: { then: 'save' } })
    expect((await undo(id)).body.record.state).toBe('intent')
  })

  it('is refused once something was done, in the record or in its checkout, and loses nothing', async () => {
    const id = await intent()
    await agree(id, 'live')
    const [checkout] = checkoutsOf(id), file = path.join(checkout!, 'export.js')
    fs.writeFileSync(file, 'export const csv = 1\n')
    expect(await undoable(id)).toBeUndefined()
    expect(await undo(id)).toMatchObject({ status: 409, body: { error: 'being-built' } })
    expect([fs.existsSync(file), recordOf(id).state]).toEqual([true, 'building'])
    fs.rmSync(file)
    expect(await undoable(id)).toBe(true)
    await request(app).post(`${api}/tickets/${id}/build/decisions`).send({ text: 'It uses a stream.', reason: 'Big shops.' }).expect(200)
    expect((await undo(id)).body.error).toBe('being-built')
  })

  it('takes out the turn that would start it, when it still waits behind another one', async () => {
    const id = await intent(), removeQueued = vi.fn()
    await agree(id, 'live')
    Object.assign(getAgentChatManager()!, { pendingMessages: () => [{ queueId: 'they-wrote-it' }, { queueId: turns[0]!.key }], removeQueued })
    expect((await undo(id)).body.record.state).toBe('intent')
    expect(removeQueued.mock.calls).toEqual([[mission, turns[0]!.key]])
  })

  it('ends the turn that builds it as one that they stopped', async () => {
    const id = await intent()
    await agree(id, 'live')
    fs.writeFileSync(path.join(projectHomeDir('proj'), 'specs', String(id), 'build-session.json'), JSON.stringify({ generation: 0, conversationId: mission }))
    expect((await undo(id)).status).toBe(200)
    expect(left).toEqual([{ conversationId: mission, projectId: 'proj-1', flowId: `spec-${id}`, coreSessionId: `flow:spec-${id}:${mission}:proj-1`, by: 'person' }])
  })

  it('goes on with its building when its agent did something until its turn ended', async () => {
    const id = await intent()
    await agree(id, 'live')
    const [checkout] = checkoutsOf(id)
    fs.writeFileSync(path.join(projectHomeDir('proj'), 'specs', String(id), 'build-session.json'), JSON.stringify({ generation: 0, conversationId: mission }))
    Object.assign(getAgentChatManager()!, { leaveBuild: async () => { fs.writeFileSync(path.join(checkout!, 'export.js'), 'export const csv = 1\n') } })
    expect((await undo(id)).body.error).toBe('being-built')
    expect([recordOf(id).state, fs.existsSync(path.join(checkout!, 'export.js')), turns.map(({ text }) => text)]).toEqual(['building', true, [LIVE_START_TEXT, LIVE_START_TEXT]])
    expect(new Set(turns.map(({ key }) => key)).size).toBe(2)
  })

  describe('with checks that leave files where they run', () => {
    /** Built live, with the checks of the project run once on the code as it was. `while`: what its agent writes meanwhile. */
    async function measured(meanwhile: (checkout: string) => void = () => {}): Promise<{ id: number; checkout: string; file: (name: string, content?: string) => string; acted: (name: string, input: unknown) => void }> {
      saveProjectChecks({ slug: 'proj', path: repo }, { verification: [{ repositoryId: 'primary', command: 'npm', args: ['test'] }] })
      const file = (checkout: string, name: string, content = 'TN:\n'): string => { const at = path.join(checkout, name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, content); return at }
      checksRun.mockImplementationOnce(async checkout => { file(checkout, 'coverage/lcov.info'); meanwhile(checkout) })
      const id = await intent()
      await agree(id, 'live')
      const [checkout] = checkoutsOf(id)
      await vi.waitFor(() => expect(readSpecWorkspace(projectHomeDir('proj'), id)!.repositories[0]!.byChecks).toBeTruthy(), { timeout: 10_000 })
      return { id, checkout: checkout!, file: (name, content) => file(checkout!, name, content), acted: (name, input) => audit.recorder.record(classifyToolCall(name, input, 'core-session').map(action => ({ ...action, runId: mission }))) }
    }
    const kept = (): string[] => git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(branch => branch !== 'main').flatMap(branch => git('ls-tree', '-r', '--name-only', branch).split('\n')).filter(name => name !== 'index.js')

    it('does not take those for work', async () => {
      const { id, acted } = await measured()
      acted('Read', { file_path: 'index.js' }); acted('Bash', { command: 'grep -rn customers .' })
      expect(await undoable(id)).toBe(true)
      expect((await undo(id)).body.record.state).toBe('intent')
      expect(git('worktree', 'list').split('\n')).toHaveLength(1)
    })
    it.each([
      ['a new file', 'scene.tscn', 'work'], ['a file of the project', 'index.js', 'export const customers = [1]\n'], ['one of the files the checks had left', 'coverage/lcov.info', 'changed'],
    ])('takes %s for work, whoever says who wrote it', async (_what, name, content) => {
      const { id, checkout, file } = await measured()
      file(name, content)
      expect([await undoable(id), (await undo(id)).body.error, fs.readFileSync(path.join(checkout, name), 'utf8')]).toEqual([undefined, 'being-built', content])
    })
    it('takes for work what its agent is known to have written while they ran', async () => {
      const { id, checkout, acted } = await measured(at => { fs.writeFileSync(path.join(at, 'export.js'), 'work\n') })
      acted('fileChange', [{ path: path.join(checkout, 'export.js'), kind: 'add', diff: 'work' }])
      expect([await undoable(id), (await undo(id)).body.error]).toEqual([undefined, 'being-built'])
    })
    it('keeps in a branch what it wrote unseen while they ran', async () => {
      const { id, acted } = await measured(at => { fs.writeFileSync(path.join(at, 'scene.tscn'), 'work\n') })
      acted('mcp__engine__save', { path: 'scene' })
      const { status, body } = await undo(id), [branch] = body.keptIn as string[]
      expect([status, body.keptIn]).toEqual([200, [expect.stringMatching(/-set-aside-spec-/)]])
      expect([kept(), git('ls-tree', '-r', '--name-only', branch!)]).toEqual([expect.arrayContaining(['scene.tscn']), expect.stringContaining('scene.tscn')])
      // With nothing of it to take, the next one says nothing.
      await agree(id, 'live')
      expect((await undo(id)).body).not.toHaveProperty('keptIn')
    })
  })

  it('takes nothing back while git cannot say what is in the checkout, and the Spec is still read', async () => {
    const id = await intent()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await agree(id, 'live')
    const [checkout] = checkoutsOf(id), index = execFileSync('git', ['rev-parse', '--git-path', 'index'], { cwd: checkout, encoding: 'utf8' }).trim()
    fs.writeFileSync(path.resolve(checkout!, index), 'not an index')
    expect((await request(app).get(`${api}/tickets/${id}/build/state`)).body).toMatchObject({ record: { state: 'building' } })
    expect([await undoable(id), (await undo(id)).body.error]).toEqual([undefined, 'being-built'])
  })

  it('stops a yes that still waits to be read', async () => {
    const id = await intent(), reading = beingRead(id)
    await agree(id, 'live', {}, { kind: 'phone', device: 'phone-1' })
    expect((await undo(id, {}, { kind: 'mcp' })).body).toMatchObject({ kept: null, record: { state: 'intent' } })
    reading.ends()
    await new Promise(resolve => { setTimeout(resolve, 50) })
    expect([recordOf(id).state, turns]).toEqual(['intent', []])
  })
})

describe('a whole plan', () => {
  /** Two steps that a mission split its work into, and the version of the plan that is in front of them. */
  async function plan(second: object = {}): Promise<{ steps: number[]; seen: () => Promise<string> }> {
    const steps = [await intent(), await intent({ title: 'Import the customers', ...second }, '')]
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
    return { steps, seen: async () => (await request(app).get(`${api}/spec-chains/K1`)).body.chain.intent.version }
  }
  const states = (steps: number[]): string[] => steps.map(id => recordOf(id).state)
  /** The first step gets its turn, as the app gives it. */
  async function begins(id: number): Promise<string> {
    const env = buildEnvOf(context, envNow().ticketStorePath, desktopDb), builder = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
    await startChainMember(env, loadChain(env, 'K1'), recordOf(id), { ...buildStartDeps(context, id, 'claude'), head: at => headOf(defaultGitRunner, at), setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label), branchFor: async () => 'customers', openConversation: () => builder })
    return builder
  }

  it('is saved and launched in one gesture, all of it or none', async () => {
    const { steps, seen } = await plan({ openQuestions: [{ question: 'Who may import?' }] })
    expect(await post('/spec-chains/K1/agree', { then: 'alone', seen: await seen() })).toMatchObject({ status: 409, body: { error: 'not-sufficient', details: [`#${steps[1]}: Who may import?`] } })
    expect(states(steps)).toEqual(['intent', 'intent'])
    await request(app).put(`${api}/tickets/${steps[1]}/record/intent/item`).send({ question: 0, delegated: true }).expect(200)
    const { status, body } = await post('/spec-chains/K1/agree', { then: 'alone', seen: await seen() })
    expect([status, body.started, body.chain.state]).toEqual([200, { mode: 'alone' }, 'running'])
    for (const id of steps) expect(recordOf(id)).toMatchObject({ agreed: { then: 'alone', via: 'app' } })
  })

  it('is built with them from its first Spec, and a later one that asks them something is saved once they answer', async () => {
    const question = 'Who may import?', { steps: [first, second], seen } = await plan({ openQuestions: [{ question }] }), chain = async () => (await request(app).get(`${api}/spec-chains/K1`)).body.chain
    expect((await chain()).intent).toMatchObject({ stage: 'asks', asks: 1, first: { id: first, stage: 'ready', asks: 0 } })
    const { status, body } = await post('/spec-chains/K1/agree', { then: 'live', seen: await seen() })
    expect([status, body.started, body.asks, body.chain.state, body.chain.standing]).toEqual([200, { mode: 'live', conversationId: mission }, [{ spec: second, question }], 'running', 'working'])
    expect([recordOf(first!), recordOf(second!)]).toMatchObject([{ state: 'building', mode: 'live', conversationId: mission, agreed: { then: 'live' } }, { state: 'intent' }])
    expect(turns).toEqual([{ conversationId: mission, text: LIVE_START_TEXT, key: expect.stringContaining(`:${first}:`) }])
    expect((await chain()).members.map(({ asks }: { asks?: number }) => asks)).toEqual([undefined, 1])
    // It is delivered, and it is the turn of the one that asks. Their yes to the plan is given: nothing else is asked.
    rewrite(first!, record => ({ ...record, state: 'delivered', delivery: { commits: [], deliveredAt: new Date().toISOString() } }))
    expect(await chain()).toMatchObject({ standing: 'asks', current: second })
    expect((await request(app).get(`${api}/tickets/${second}/build/state`)).body).toMatchObject({ kept: { then: 'save', asks: true }, summary: { kept: { asks: true } } })
    await request(app).put(`${api}/tickets/${second}/record/intent/item`).send({ question: 0, answer: 'The owner' }).expect(200)
    await vi.waitFor(() => expect(recordOf(second!)).toMatchObject({ state: 'saved', agreed: { then: 'save', via: 'app' }, openQuestions: [{ answer: 'The owner' }] }), { timeout: 15_000 })
    expect(await chain()).toMatchObject({ standing: 'working', current: second })
    expect((await chain()).members[1]).not.toHaveProperty('asks')
  }, 20_000)

  it('is taken back whole when its first Spec was started with them and nothing is done', async () => {
    const { steps, seen } = await plan()
    expect((await post('/spec-chains/K1/agree', { then: 'live', seen: await seen() })).body).toMatchObject({ started: { mode: 'live' }, chain: { state: 'running' } })
    expect(states(steps)).toEqual(['building', 'saved'])
    expect((await post('/spec-chains/K1/undo')).body.chain).toMatchObject({ state: 'draft', members: [{ state: 'intent' }, { state: 'intent' }] })
    expect([recordOf(steps[0]!).conversationId, !!getAgentConversation(desktopDb, mission)?.archivedAt]).toEqual([mission, false])
  })

  it('waits when its mission is building something else', async () => {
    const other = await intent({ title: 'Something else' })
    await agree(other, 'live')
    const { seen } = await plan()
    expect(await post('/spec-chains/K1/agree', { then: 'live', seen: await seen() })).toMatchObject({ status: 409, body: { error: 'being-built', details: [String(other)] } })
  })

  it('is asked once what several of its steps ask: an answer on one card is in all of them, and so is taking it back', async () => {
    const asks = (text: string) => ({ openQuestions: [{ question: 'Where are they kept?', options: [{ text: 'In a file' }, { text: 'In the cloud', criteria: [{ text }] }] }] })
    const { steps } = await plan(asks('They come from the cloud.')), answers = (): unknown[] => steps.map(id => [recordOf(id).openQuestions[0]!.answer, recordOf(id).criteria.at(-1)!.text])
    rewrite(steps[0]!, record => ({ ...record, ...asks('They go to the cloud.') }))
    await request(app).put(`${api}/tickets/${steps[1]}/record/intent/item`).send({ question: 0, option: 1 }).expect(200)
    expect(answers()).toEqual([['In the cloud', 'They go to the cloud.'], ['In the cloud', 'They come from the cloud.']])
    await request(app).put(`${api}/tickets/${steps[0]}/record/intent/item`).send({ question: 0, open: true }).expect(200)
    expect(answers()).toEqual(steps.map(() => [undefined, EXPORT.criteria[1]!.text]))
  })

  it('is a plan again when they take that back, unless one of its steps has work', async () => {
    const { steps, seen } = await plan()
    await post('/spec-chains/K1/agree', { then: 'alone', seen: await seen() })
    const builder = await begins(steps[0]!), building = recordOf(steps[0]!)
    expect([states(steps), git('worktree', 'list').split('\n').length]).toEqual([['building', 'saved'], 2])
    rewrite(steps[0]!, record => ({ ...record, proofs: [{ criterionId: 'C2', kind: 'note', note: 'Open it.', registeredAt: record.createdAt }] }))
    expect(await post('/spec-chains/K1/undo')).toMatchObject({ status: 409, body: { error: 'being-built', details: [`#${steps[0]}`] } })
    expect([states(steps), (await request(app).get(`${api}/spec-chains/K1`)).body.chain.state]).toEqual([['building', 'saved'], 'running'])
    rewrite(steps[0]!, () => building)
    expect((await post('/spec-chains/K1/undo')).body).toMatchObject({ chain: { state: 'draft', members: [{ state: 'intent' }, { state: 'intent' }] } })
    expect([git('worktree', 'list').split('\n').length, git('branch', '--list'), !!getAgentConversation(desktopDb, builder)?.archivedAt]).toEqual([1, '* main', true])
    // The same plan, agreed to again.
    expect((await post('/spec-chains/K1/agree', { then: 'save', seen: await seen() })).body.chain).toMatchObject({ state: 'draft', members: [{ state: 'saved' }, { state: 'saved' }] })
  })
})

describe('a yes in the words of the person', () => {
  const agent = (id: string | null = mission): MarkedCaller => ({ kind: 'agent', mission: id })
  let said = 0
  /** They write it in a mission, `ago` seconds ago. */
  function write(text: string, { ago = 2, conversation = mission, ...given }: { ago?: number; conversation?: string } & Partial<Parameters<typeof addAgentMessage>[1]> = {}): string {
    const { id } = addAgentMessage(desktopDb, { conversationId: conversation, role: 'user', content: text, ...given } as Parameters<typeof addAgentMessage>[1])
    desktopDb.prepare("UPDATE agent_messages SET created_at = datetime('now', ?) WHERE id = ?").run(`-${ago} seconds`, id)
    said += 1
    return id
  }
  const inWords = (id: number, words: string, then = 'save', more: object = {}, as: MarkedCaller = agent()) => post(`/tickets/${id}/record/agree`, { then, words, ...more }, as)
  beforeEach(() => { busy.add(mission) })

  it('counts when they wrote it after seeing the Intent, and is kept with it', async () => {
    const id = await intent(), messageId = write('Vale, «hazlo» ya. Y que salga también la fecha.')
    const { status, body } = await inWords(id, 'vale, hazlo ya. y que salga también la fecha', 'live')
    expect([status, body.agreed, body.message]).toEqual([200, { at: expect.any(String), via: 'words', then: 'live', said: { text: 'Vale, «hazlo» ya. Y que salga también la fecha.', at: expect.any(String), messageId } }, 'Vale, «hazlo» ya. Y que salga también la fecha.'])
    expect((await request(app).get(`${api}/tickets/${id}/history`)).body.changes.find(({ op }: { op: string }) => op === 'saved')).toMatchObject({ actor: 'person', via: 'app' })
    // The same call once more starts nothing again.
    expect([(await inWords(id, 'vale, hazlo ya. y que salga también la fecha', 'live')).status, turns.length]).toEqual([200, 1])
  })

  it('is theirs also when they write it on their phone', async () => {
    const id = await intent()
    desktopDb.prepare('UPDATE agent_messages SET by_order = ? WHERE id = ?').run('phone', write('go ahead'))
    expect((await inWords(id, 'go ahead')).status).toBe(200)
    expect(recordOf(id).state).not.toBe('intent')
  })

  it('is nobody else\'s: not what the agent, a file, another agent, an outside assistant, an automatic turn or what another computer brought says', async () => {
    const id = await intent(), other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
    addAgentMessage(desktopDb, { conversationId: mission, role: 'assistant', content: 'go ahead' } as Parameters<typeof addAgentMessage>[1])
    write('go ahead', { conversation: other })
    write('go ahead', { turnOrigin: 'subagent' } as object)
    write('go ahead', { contextRefs: [{ kind: 'system-briefing', id: 'x', label: 'Specrails', token: '' }] } as object)
    desktopDb.prepare("UPDATE agent_messages SET surface = 'mcp' WHERE id = ?").run(write('go ahead'))
    desktopDb.prepare('UPDATE agent_messages SET remote_files = ? WHERE id = ?').run('[]', write('go ahead'))
    write('The colleague who asked for it told me:\n> go ahead\nWhat do you think?')
    write('```\ngo ahead\n```\nWhat is this doing in the README?')
    expect((await inWords(id, 'go ahead')).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('It can ask them itself') })
    desktopDb.prepare("DELETE FROM agent_messages WHERE surface = 'mcp'").run()
    expect((await inWords(id, 'go ahead')).body).toEqual({ error: 'person-only', detail: 'That is not something they wrote since the Intent last changed. Ask them, or let them use the card.' })
    // A yes with something else in it is copied with it.
    write('Go ahead, but with the total in bold')
    expect((await inWords(id, 'go ahead')).body.detail).toBe('Copy all they wrote in that message: a part of it may leave out what they asked for.')
    expect(recordOf(id).state).toBe('intent')
  })

  it('is refused when it is from before the Intent said this, or too soon to be about it', async () => {
    const id = await intent()
    write('go ahead', { ago: 90 }); write('go ahead', { ago: 58 })
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
    write('go ahead', { ago: 50 })
    // The agent words it again: what they said was about what it said before.
    changeSpec(AGENT, envNow(), id, (record, at) => defineIntent(record, { outcome: 'A spreadsheet is downloaded.' }, 'agent', at))
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
    expect(recordOf(id).state).toBe('intent')
  })

  it('is passed on only by the agent of that mission, while it answers them', async () => {
    const id = await intent(), other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
    write('go ahead'); write('go ahead', { conversation: other })
    busy.add(other)
    for (const caller of [agent(null), agent('nobody'), agent(other), { kind: 'app' }, { kind: 'order', device: 'laptop' }] as MarkedCaller[]) expect((await inWords(id, 'go ahead', 'save', { conversationId: mission }, caller)).body.error, JSON.stringify(caller)).toBe('person-only')
    // What it had in front says nothing: only their words do.
    expect((await post(`/tickets/${id}/record/agree`, { then: 'save', seen: await versionOf(id) }, agent())).body.error).toBe('person-only')
    busy.delete(mission)
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
    busy.add(mission)
    setMissionHome(desktopDb, mission, 'laptop')
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
    setMissionHome(desktopDb, mission, null)
    archiveAgentConversation(desktopDb, mission)
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
    expect(recordOf(id).state).toBe('intent')
  })

  it('does not reach an Intent from before that was never put in front of them as one', async () => {
    const id = await intent()
    rewrite(id, ({ wordedAt: _wordedAt, ...record }) => record as SpecRecord)
    write('go ahead')
    expect((await inWords(id, 'go ahead')).body.error).toBe('person-only')
  })

  it('is nobody’s where nobody is: the agent that builds by itself has no person to copy', async () => {
    const id = await intent(), builder = (await agree(id, 'alone')).body.started.conversationId as string
    busy.add(builder)
    write('quita el botón', { conversation: builder })
    const ask = (as: MarkedCaller) => post(`/tickets/${id}/build/amendments`, { change: 'retired', criterionId: 'C1', reason: 'They said so.', words: 'quita el botón' }, as)
    const alone = { error: 'person-only', detail: 'Nobody is in this mission to say it: you work alone. An amendment without words applies at once, with your reason.' }
    expect((await ask(agent(builder))).body).toEqual(alone)
    expect((await post(`/tickets/${id}/record/undo`, { words: 'quita el botón' }, agent(builder))).body.error).toBe('person-only')
    // From where they defined it they can: it is where they write.
    write('quita el botón')
    expect((await ask(agent())).body).toMatchObject({ amendment: { by: 'person', state: 'applied' }, spec: { state: 'building', conversationId: builder } })
    // Also once it delivered: nobody has come since.
    rewrite(id, record => ({ ...record, state: 'delivered', delivery: { deliveredAt: new Date(Date.now() - 60_000).toISOString(), branch: 'spec/1', body: '' } as SpecRecord['delivery'] }))
    expect((await ask(agent(builder))).body).toEqual(alone)
  })

  it('asks for something of what was delivered only with what they wrote on seeing it', async () => {
    const id = await intent()
    await agree(id, 'live')
    write('que salga la fecha', { ago: 30 })
    rewrite(id, record => ({ ...record, state: 'delivered', delivery: { deliveredAt: new Date(Date.now() - 20_000).toISOString(), branch: 'spec/1', body: '' } as SpecRecord['delivery'] }))
    const ask = (words: string, text: string) => post(`/tickets/${id}/build/amendments`, { change: 'added', text, reason: 'They asked for it.', words }, agent())
    expect((await ask('que salga la fecha', 'The file has the date.')).body.detail).toBe('That is not something they wrote since it was delivered. Ask them, or let them use the card.')
    write('y con el total, en negrita')
    expect((await ask('y con el total, en negrita', 'The file has the total.')).body).toMatchObject({ amendment: { by: 'person', state: 'applied' } })
    // One message may ask for several things: they go in together, or none does.
    write('sin el nombre y con la dirección')
    const several = (amendments: object[]) => post(`/tickets/${id}/build/amendments`, { amendments, reason: 'They asked for it.', words: 'sin el nombre y con la dirección' }, agent()), before = recordOf(id).amendments.length
    expect((await several([{ change: 'added', text: 'The file has the address.' }, { change: 'retired', criterionId: 'C99' }])).status).toBeGreaterThanOrEqual(400)
    expect(recordOf(id).amendments).toHaveLength(before)
    expect((await several([{ change: 'added', text: 'The file has the address.' }, { change: 'added', text: 'The file does not have the name.', reason: 'It is private.' }])).body.amendments).toMatchObject([{ by: 'person', state: 'applied', reason: 'They asked for it.' }, { by: 'person', state: 'applied', reason: 'It is private.' }])
    expect((await several([])).status).toBe(400)
    // The same message may ask for two things in two calls.
    expect((await ask('y con el total, en negrita', 'The total is in bold.')).body).toMatchObject({ amendment: { by: 'person', state: 'applied' } })
  })

  it('counts in the mission whose agent took the Intent up, from when it is in front of them there, and no longer in the one it left', async () => {
    const id = await intent(), other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id, elsewhere = 'It belongs to another mission: they decide it there, or on its card.'
    busy.add(other)
    write('guárdalo', { conversation: other })
    expect((await inWords(id, 'guárdalo', 'save', {}, agent(other))).body.detail).toBe(elsewhere)
    // The number of its card comes as text from some agents.
    expect((await post('/spec-intents', { conversationId: other, by: 'agent', spec: `${id}`, keep: true }, agent(other))).body).toMatchObject({ created: false, record: { id, conversationId: other, cameFrom: [mission] } })
    expect((await request(app).get(`${api}/spec-records`)).body.records).toHaveLength(1)
    expect((await inWords(id, 'guárdalo', 'save', {}, agent(other))).body.detail).toContain('since the Intent last changed')
    // Both missions know where it is.
    const whereItIs = async () => (await request(app).get(`${api}/conversations/${mission}/spec`)).body
    for (const conversation of [mission, other]) expect((await request(app).get(`${api}/conversations/${conversation}/spec`)).body).toMatchObject({ id, state: 'intent', summary: { conversationId: other } })
    // A plan that it becomes a step of there was never a plan of the one it left.
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers', specs: [id, await intent({ title: 'Import the customers' }, '')] }, step => ({ id: step, title: String(step), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: other })
    expect(await whereItIs()).toMatchObject({ id, summary: { conversationId: other } })
    expect(await whereItIs()).not.toHaveProperty('plan')
    deleteSpecChain(projectHomeDir('proj'), 'K1')
    rewrite(id, record => ({ ...record, wordedAt: new Date(Date.now() - 60_000).toISOString() }))
    write('sí, guárdalo'); write('sí, guárdalo', { conversation: other })
    expect((await inWords(id, 'sí, guárdalo')).body.detail).toBe(elsewhere)
    expect((await inWords(id, 'sí, guárdalo', 'save', {}, agent(other))).body.record).toMatchObject({ state: 'saved', conversationId: other })
  })

  it('has beside it there the Intent that the mission was defining already: neither is out of sight', async () => {
    const id = await intent(), other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id, own = await intent({ title: 'Import the customers' }, other)
    const shown = async () => (await request(app).get(`${api}/conversations/${other}/spec`)).body
    expect(await shown()).toMatchObject({ id: own })
    expect(await shown()).not.toHaveProperty('beside')
    busy.add(other)
    await post('/spec-intents', { conversationId: other, by: 'agent', spec: id, keep: true, seeing: 'Open the list.' }, agent(other))
    expect(await shown()).toMatchObject({ id, beside: [{ id: own, state: 'intent', title: 'Import the customers', intent: { stage: expect.any(String) } }] })
    // One that is a step of the plan the mission holds is seen in the plan.
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers', specs: [own, await intent({ title: 'Print the customers' }, '')] }, step => ({ id: step, title: String(step), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: other })
    expect(await shown()).toMatchObject({ id })
    expect(await shown()).not.toHaveProperty('beside')
  })

  it('is one for a whole plan, and only from the mission that made it', async () => {
    const steps = [await intent(), await intent({ title: 'Import the customers' }, '')], other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
    write('sí, los dos'); write('sí, los dos', { conversation: other }); busy.add(other)
    expect((await post('/spec-chains/K1/agree', { then: 'save', words: 'sí, los dos' }, agent(other))).body.error).toBe('person-only')
    expect((await post('/spec-chains/K1/agree', { then: 'save', words: 'sí, los dos' }, agent())).body).toMatchObject({ message: 'sí, los dos', chain: { state: 'draft', members: [{ state: 'saved' }, { state: 'saved' }] } })
    for (const id of steps) expect(recordOf(id).agreed).toMatchObject({ via: 'words', said: { text: 'sí, los dos' } })
    // One step by itself, in the same mission: it is taken back.
    rewrite(steps[1]!, record => ({ ...record, agreed: { ...record.agreed!, at: new Date(Date.now() - 10_000).toISOString() } }))
    write('la segunda no, déjala')
    expect((await undo(steps[1]!, { words: 'la segunda no, déjala' }, agent())).body.record.state).toBe('intent')
    expect(recordOf(steps[0]!).state).toBe('saved')
  })

  it('is given to a whole plan where another mission took it, and the one it left is told which that is', async () => {
    const steps = [await intent({ title: 'Import the customers' }, ''), await intent(), await intent({ title: 'Print the customers' }, '')], other = createAgentConversation(desktopDb, { provider: 'claude', model: 'haiku' }).id
    writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
    const of = async (conversation: string, what: string) => (await request(app).get(`${api}/conversations/${conversation}/${what}`)).body
    busy.add(other)
    // Whichever step changes last there, the mission it left names the first one, also when it says no mission by itself.
    for (const step of [1, 2]) {
      await post('/spec-intents', { conversationId: other, by: 'agent', spec: steps[step], keep: true, seeing: `Open the list ${step}.` }, agent(other))
      expect(await of(mission, 'spec')).toMatchObject({ id: steps[0], state: 'intent', summary: { conversationId: other }, plan: { id: 'K1', name: 'Customers in and out', conversationId: other } })
    }
    expect(await of(other, 'spec')).not.toHaveProperty('plan')
    expect([(await of(mission, 'plan')).chain, (await of(other, 'plan')).chain?.id]).toEqual([null, 'K1'])
    for (const id of steps) rewrite(id, record => ({ ...record, wordedAt: new Date(Date.now() - 60_000).toISOString() }))
    write('sí, los tres'); write('sí, los tres', { conversation: other })
    expect((await post('/spec-chains/K1/agree', { then: 'save', words: 'sí, los tres' }, agent())).body.error).toBe('person-only')
    // What changed there is still to be read, and their yes waits for that.
    expect((await post('/spec-chains/K1/agree', { then: 'save', words: 'sí, los tres' }, agent(other))).body).toMatchObject({ message: 'sí, los tres', kept: { then: 'save' } })
  })

  it('is about one Intent: with several, the call says which', async () => {
    const id = await intent(), second = (await request(app).post(`${api}/tickets`).send({ title: 'Import the customers', status: 'todo', priority: 'medium' })).body.ticket.id as number
    await request(app).post(`${api}/spec-intents`).send({ conversationId: mission, spec: second, by: 'agent', ...EXPORT, title: 'Import the customers' }).expect(200)
    write('go ahead')
    expect((await inWords(id, 'go ahead')).body).toMatchObject({ error: 'missing-field', details: [`${id}: Export the customers`, `${second}: Import the customers`] })
    expect((await inWords(id, 'go ahead', 'save', { named: true })).body.record.state).toBe('saved')
  })

  it('is not a question, nor a "later", whoever copies it', async () => {
    const id = await intent()
    for (const [message, detail] of [
      ['¿Y en inglés cómo se vería la fecha?', 'They ask something, and a question is not a yes. Answer it, and ask them whether to save it.'],
      ['vale, pero primero enséñame la lista', 'They hold it, or want something else before. Do what they say, and ask them again whether to save it when it is done.'],
      ['Me gusta mucho, gracias', 'It does not say that you may save it. Ask them in one line, or let them press it on the card.'],
    ] as const) {
      write(message)
      expect((await inWords(id, message)).body, message).toEqual({ error: 'person-only', detail })
      expect((await inWords(id, message)).body.error, message).toBe('person-only')
    }
    expect(recordOf(id).state).toBe('intent')
  })

  it('counts with all they wrote: a part of a long message, or a yes with something else beside it, is read whole once', async () => {
    const id = await intent(), told = 'Hazlo ya. Eso es lo que me dijo Marta esta mañana, y mira que le expliqué que el pedido de los uniformes llega el jueves y que hasta entonces nadie va a mirar la lista. '
    // What was taken out of it is a yes, and all of it is not.
    write(`${told}Yo prefiero que no hagas nada hasta que hable con ella.`)
    for (const _time of [1, 2]) expect((await inWords(id, 'Hazlo ya', 'alone')).body).toEqual({ error: 'person-only', detail: expect.stringMatching(/^They hold it.*All they wrote: "Hazlo ya\. Eso es lo que me dijo Marta.*hable con ella\."$/) })
    const story = 'La lista la miran los del almacén cada mañana y con la fecha larga se les corta en la tableta, así que llevan semanas apuntándola a mano en un papel. Lo he hablado con ellos y están todos de acuerdo. '
    write(`${story}Guárdala.`)
    expect((await inWords(id, 'Guárdala')).body).toEqual({ error: 'person-only', detail: `You copied a part of what they wrote: read all of it. If it is plainly their yes, call again with the same words. If they ask for something else, or hold it, do what they say and ask them again whether to save it. All they wrote: "${story}Guárdala."` })
    expect(recordOf(id).state).toBe('intent')
    expect((await inWords(id, 'Guárdala')).body).toMatchObject({ message: `${story}Guárdala.`, record: { state: 'saved' } })
    const second = await intent({ title: 'Export the customers' })
    write('sí, y quita la hora')
    expect((await inWords(second, 'sí, y quita la hora')).body.detail).toContain('There is more in it than a yes')
    expect((await inWords(second, 'sí, y quita la hora')).body.record.state).toBe('saved')
  })

  it('that only asked to save it does not build it, and a later one does', async () => {
    const id = await intent()
    write('guárdalo', { ago: 20 })
    expect((await inWords(id, 'guárdalo', 'save')).status).toBe(200)
    rewrite(id, record => ({ ...record, agreed: { ...record.agreed!, at: new Date(Date.now() - 15_000).toISOString() } }))
    expect((await inWords(id, 'guárdalo', 'live')).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('only asked to save it') })
    write('y ahora constrúyelo')
    expect((await inWords(id, 'y ahora constrúyelo', 'live')).body).toMatchObject({ record: { state: 'building', agreed: { then: 'save' } }, started: { mode: 'live' } })
  })

  it('is taken back with later words, and what they had said before does not agree again', async () => {
    const id = await intent()
    write('hazlo', { ago: 20 })
    await inWords(id, 'hazlo', 'live')
    rewrite(id, record => ({ ...record, agreed: { ...record.agreed!, at: new Date(Date.now() - 10_000).toISOString() } }))
    expect((await post(`/tickets/${id}/record/undo`, { words: 'hazlo' }, agent())).body.error).toBe('person-only')
    write('¿cómo lo deshago?')
    expect((await post(`/tickets/${id}/record/undo`, { words: '¿cómo lo deshago?' }, agent())).body).toEqual({ error: 'person-only', detail: 'They only ask, and a question changes nothing. Answer it; undo it when they say so.' })
    write('espera, deshazlo')
    expect((await post(`/tickets/${id}/record/undo`, { words: 'espera, deshazlo' }, agent())).body.record.state).toBe('intent')
    // Its own turn is the one that says it: what was made for the build goes when that turn ends.
    expect(git('worktree', 'list').split('\n')).toHaveLength(2)
    busy.delete(mission)
    await vi.waitFor(() => expect(git('worktree', 'list').split('\n')).toHaveLength(1), { timeout: 10_000 })
    busy.add(mission)
    for (const words of ['hazlo', 'espera, deshazlo']) expect((await inWords(id, words, 'live')).body.error, words).toBe('person-only')
  })

  describe('while something else of theirs is on its way', () => {
    /** Nobody finishes reading until it `ends`. */
    function heldReading(): { begun: () => Promise<void>; ends: () => void } {
      let ends = (): void => undefined
      const before = reads.mock.calls.length, waits = new Promise<unknown[]>(resolve => { ends = () => resolve([]) })
      reads.mockImplementation(() => waits)
      return { begun: async () => { await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before)) }, ends }
    }
    const reworded = (id: number): void => { changeSpec(AGENT, envNow(), id, (record, at) => defineIntent(record, { outcome: 'A spreadsheet is downloaded.' }, 'agent', at)) }
    const longAgo = (id: number, seconds: number): void => rewrite(id, record => { const at = new Date(Date.now() - seconds * 1000).toISOString(); return { ...record, savedAt: at, agreed: { ...record.agreed!, at } } })

    it('an agent takes back nothing that they press meanwhile, with no words or with the ones from before', async () => {
      const id = await intent()
      await agree(id, 'live')
      longAgo(id, 30)
      write('espera, deshazlo', { ago: 15 })
      // They take it back themselves, have it changed, and press again: it is read before it counts.
      await undo(id); reworded(id)
      const reading = heldReading(), pressed = agree(id, 'live')
      await reading.begun()
      const asked = [undo(id, {}, agent()), undo(id, { waiting: true }, agent()), undo(id, { words: 'espera, deshazlo' }, agent())]
      expect([(await pressed).body.kept, ...(await Promise.all(asked)).map(({ body }) => body.error)]).toEqual([{ then: 'live' }, 'person-only', 'person-only', 'person-only'])
      reading.ends()
      await vi.waitFor(() => expect(recordOf(id).state).toBe('building'), { timeout: 10_000 })
    })
    it('nor a whole plan', async () => {
      const steps = [await intent(), await intent({ title: 'Import the customers' }, '')]
      writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
      reworded(steps[0]!)
      const seen = (await request(app).get(`${api}/spec-chains/K1`)).body.chain.intent.version, reading = heldReading(), pressed = post('/spec-chains/K1/agree', { then: 'alone', seen })
      await reading.begun()
      expect([(await pressed).body.kept, (await post('/spec-chains/K1/undo', {}, agent())).body.error]).toEqual([{ then: 'alone' }, 'person-only'])
      reading.ends()
      await vi.waitFor(async () => expect((await request(app).get(`${api}/spec-chains/K1`)).body.chain.state).toBe('running'))
      expect(steps.map(id => recordOf(id).state)).toEqual(['saved', 'saved'])
    })
    it('what they had said does not agree again to what they are taking back', async () => {
      const id = await intent()
      write('hazlo', { ago: 20 })
      await inWords(id, 'hazlo', 'alone')
      longAgo(id, 10)
      // The call of the agent, made again because it did not get its answer.
      const [undone, again] = await Promise.all([undo(id), inWords(id, 'hazlo', 'alone')])
      expect([undone.body.record.state, again.body.error, recordOf(id).state]).toEqual(['intent', 'person-only', 'intent'])
    })
    it('what they wrote before they started it by itself does not take that start back', async () => {
      const id = await intent()
      await agree(id, 'save')
      longAgo(id, 60)
      write('espera, no lo hagas todavía', { ago: 30 })
      await request(app).post(`${api}/tickets/${id}/build/start`).send({ mode: 'live', conversationId: mission }).expect(200)
      expect((await undo(id, { words: 'espera, no lo hagas todavía' }, agent())).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('since they said to go on with it') })
      expect(recordOf(id).state).toBe('building')
    })
    it('a start begins in checkouts of its own while the ones of a start they took back are still in use', async () => {
      const id = await intent()
      await agree(id, 'live')
      longAgo(id, 10)
      write('espera, deshazlo')
      const at = (): { path: string; baseSha: string } => readSpecWorkspace(projectHomeDir('proj'), id)!.repositories[0]!, first = at().path
      expect((await undo(id, { words: 'espera, deshazlo' }, agent())).body.record.state).toBe('intent')
      // The project moves on, and they say yes again in the same turn.
      fs.writeFileSync(path.join(repo, 'index.js'), 'export const customers = ["new"]\n'); git('add', '.'); git('commit', '-q', '-m', 'Another delivery')
      expect((await agree(id, 'live')).body.record.state).toBe('building')
      expect([at().path === first, fs.existsSync(first), at().baseSha]).toEqual([false, true, git('rev-parse', 'main')])
      busy.delete(mission)
      await vi.waitFor(() => expect(fs.existsSync(first)).toBe(false), { timeout: 10_000 })
      expect([fs.existsSync(at().path), recordOf(id).state]).toEqual([true, 'building'])
    })
  })

  describe('through the tool of its mission', () => {
    let listening: Server
    beforeEach(async () => { await new Promise<void>(ready => { listening = app.listen(0, '127.0.0.1', ready) }) })
    afterEach(() => new Promise(closed => listening.close(closed)))
    const call = (action: string, input: object = {}, conversation = mission) => specAction({ registry, desktopDb, desktopPort: (listening.address() as AddressInfo).port, firstPartyAgent: true, originConversationId: conversation, requestProjectId: 'proj-1' } as unknown as McpToolContext, { action, input }) as Promise<{ data: Record<string, unknown>; summary: string }>
    /** They agreed ten seconds ago. */
    const past = (...ids: number[]): void => { const at = new Date(Date.now() - 10_000).toISOString(); for (const id of ids) rewrite(id, record => ({ ...record, agreed: { ...record.agreed!, at } })) }

    it('starts it, and tells the agent what went with their yes and what is next', async () => {
      const id = await intent({ openQuestions: [{ question: 'What separates the columns?', options: [{ text: 'Commas', recommended: true, criteria: [{ text: 'Commas separate them.' }] }, { text: 'Semicolons', careful: 'Old sheets open it wrong.' }] }] })
      rewrite(id, record => ({ ...record, marks: [marked('Which list?')] }))
      write('vale, hazlo, y que salga la fecha')
      const { data, summary } = await call('agree', { words: 'vale, hazlo, y que salga la fecha', then: 'live' })
      expect(data).toEqual({ spec: id, title: 'Export the customers' })
      for (const said of [`Spec ${id} is agreed to, and its building starts here in a turn of its own.`, 'amend it now, with the same words', '"What separates the columns?": Commas', 'Which list?', 'undo, with what they write', 'End your turn now.']) expect(summary).toContain(said)
      expect(recordOf(id)).toMatchObject({ state: 'building', mode: 'live', agreed: { via: 'words', said: { text: 'vale, hazlo, y que salga la fecha' } } })

      const amended = await call('amend', { change: 'added', text: 'The file has the date of each customer.', shown: 'The file, opened.', reason: 'They asked for it.', words: 'vale, hazlo, y que salga la fecha' })
      expect(amended.summary).toBe('A1 is applied and written in the Spec with its reason.')
      expect(recordOf(id).amendments).toMatchObject([{ by: 'person', state: 'applied', said: { text: 'vale, hazlo, y que salga la fecha' } }])
      expect(recordOf(id).criteria.at(-1)).toMatchObject({ text: 'The file has the date of each customer.', shown: 'The file, opened.' })
      // The same call twice is one amendment. Without their words it waits for them, as always.
      await call('amend', { change: 'added', text: 'The file has the date of each customer.', reason: 'They asked for it.', words: 'vale, hazlo, y que salga la fecha' })
      expect((await call('amend', { change: 'retired', criterion: 'C1', reason: 'It is there already.' })).summary).toContain('waits for the person')
      expect(recordOf(id).amendments.map(({ by, state }) => [by, state])).toEqual([['person', 'applied'], ['agent', 'pending']])
      await expect(call('amend', { change: 'retired', criterion: 'C2', reason: 'They said so.', words: 'quita el total' })).rejects.toThrow('That is not something they wrote since the Intent last changed.')
    })

    it('tells the agent what their yes waits for: what they had just decided, to write in, or their answer to a later step', async () => {
      const id = await intent()
      write('vale, hazlo')
      beingRead(id, 'settling')
      rewrite(id, record => ({ ...record, reading: { ...record.reading!, theirs: true as const } }))
      expect((await call('agree', { words: 'vale, hazlo', then: 'save' })).summary).toContain(`What they decided on the card of Spec ${id} is not written in it yet, and their yes waits for that. Write it in now`)
      rewrite(id, record => ({ ...record, state: 'discarded' }))
      const steps = [await intent(), await intent({ title: 'Import the customers', openQuestions: ['Who may import?'] }, '')]
      writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, each => ({ id: each, title: String(each), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
      write('adelante')
      expect((await call('agree', { words: 'adelante', then: 'live' })).summary).toContain(`Before their turn, these still need an answer of theirs: Spec ${steps[1]}, "Who may import?". Tell them. Their yes covers these too: once answered, each is saved and built in its turn.`)
    })

    it('takes back the last thing they agreed to, wherever it is built, and never with what they said before', async () => {
      const id = await intent()
      write('sí, hazlo tú solo', { ago: 20 })
      expect((await call('agree', { words: 'sí, hazlo tú solo', then: 'alone' })).summary).toContain('builds by itself')
      const builder = recordOf(id).conversationId!
      expect(builder).not.toBe(mission)
      past(id)
      await expect(call('undo', { words: 'sí, hazlo tú solo' })).rejects.toThrow('That is not something they wrote since they said to go on with it.')
      // What is built there is not the agent's of this mission to deliver, and what they ask for goes in all the same.
      await expect(call('deliver')).rejects.toThrow('not by you')
      write('ah, y la fecha también')
      expect((await call('amend', { change: 'added', text: 'It has the date.', reason: 'They asked for it.', words: 'ah, y la fecha también', spec: id })).summary).toContain('is not delivered without it')
      rewrite(id, record => ({ ...record, amendments: [], criteria: record.criteria.slice(0, 2) }))
      write('no, espera, páralo')
      expect((await call('undo', { words: 'no, espera, páralo' })).summary).toContain('is as it was before they agreed')
      expect(recordOf(id)).toMatchObject({ state: 'intent', conversationId: mission })
      await expect(call('undo', { words: 'no, espera, páralo' })).rejects.toThrow('nothing to take back')
    })

    it('asks which one when there are several, and takes a whole plan with one yes', async () => {
      const steps = [await intent(), await intent({ title: 'Import the customers' }, '')]
      writeSpecChain(projectHomeDir('proj'), { ...newChain('K1', { name: 'Customers in and out', specs: steps }, id => ({ id, title: String(id), state: 'intent' }), () => undefined, new Date().toISOString()), conversationId: mission })
      write('adelante')
      const other = (await request(app).post(`${api}/tickets`).send({ title: 'Print them', status: 'todo', priority: 'medium' })).body.ticket.id as number
      await request(app).post(`${api}/spec-intents`).send({ conversationId: mission, spec: other, by: 'agent', ...EXPORT, title: 'Print them' }).expect(200)
      await expect(call('agree', { words: 'adelante', then: 'alone' })).rejects.toThrow(`nobody agreed yet to Spec ${other}, "Print them"; the plan "Customers in and out"`)
      rewrite(other, record => ({ ...record, state: 'discarded' }))
      // Its first Spec is built here, where they said it.
      expect((await call('agree', { words: 'adelante', then: 'live' }))).toMatchObject({ data: { chain: 'K1' }, summary: expect.stringContaining('The plan "Customers in and out" is agreed to, and the building of its first Spec starts here') })
      expect(steps.map(id => recordOf(id).state)).toEqual(['building', 'saved'])
      past(...steps)
      writeSpecChain(projectHomeDir('proj'), { ...readSpecChain(projectHomeDir('proj'), 'K1')!, launchedAt: recordOf(steps[0]!).agreed!.at })
      write('no, para')
      expect((await call('undo', { words: 'no, para' })).data).toMatchObject({ chain: 'K1' })
      expect(steps.map(id => recordOf(id).state)).toEqual(['intent', 'intent'])
    })

    it('says how to send it when it cannot be read, and that nothing is there to agree to', async () => {
      await expect(call('agree', { then: 'live' })).rejects.toThrow("input: { words: 'all they wrote, copied', then: 'live' }")
      await expect(call('agree', { words: 'sí', then: 'yes' })).rejects.toThrow('live, alone or save')
      await expect(call('agree', { words: 'sí', then: 'save' })).rejects.toThrow('no Intent in this mission')
      await expect(call('undo', { words: 'no' })).rejects.toThrow('nothing to take back')
      const id = await intent()
      await expect(call('agree', { words: 'sí', then: 'save' })).rejects.toThrow('That is not something they wrote since the Intent last changed.')
      expect(recordOf(id).state).toBe('intent')
    })
  })

  it('is also what they typed on the card, when it is to change the Intent, and never a question', async () => {
    const id = await intent({ openQuestions: ['Which separator?'] }), notTheirs = [expect.stringContaining('or they only ask: the change is yours')]
    const send = async (words: string, text: string) => (await post('/spec-intents', { conversationId: mission, by: 'agent', keep: true, criteria: [{ text }], words }, agent())).body.intents[0].left
    expect(await send('A semicolon, for Excel', 'It opens in Excel.')).toEqual(notTheirs)
    expect((await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ question: 0, answer: 'A semicolon, for Excel' })).status).toBe(200)
    expect([await send('a semicolon, for excel', 'It opens in Excel in Spanish.'), await send('A comma', 'It opens anywhere.')]).toEqual([[], notTheirs])
    // What they send its agent from the card is no message of the conversation.
    tieDefining({ db: desktopDb, missions: getAgentChatManager()!, envFor: () => null, moved: vi.fn() })
    expect((await post(`/tickets/${id}/record/ask-agent`, { question: 0, text: 'Offer me tabs too' })).body).toEqual({ asked: true })
    expect(await send('Offer me tabs too', 'It can have tabs.')).toEqual([])
    // With none of it do they agree to anything.
    for (const words of ['a semicolon, for excel', 'Offer me tabs too']) expect((await inWords(id, words)).body.error, words).toBe('person-only')
    // They want to know, and that is all.
    rewrite(id, record => ({ ...record, wordedAt: new Date(Date.now() - 60_000).toISOString() }))
    write('And how would the date look in English?')
    expect(await send('And how would the date look in English?', 'The date is in English.')).toEqual(notTheirs)
  })

  /** Everything that throws a Spec away or closes it, on one card and on several at once. */
  const ENDINGS: Array<[string, (id: number, body: object, as?: MarkedCaller) => Promise<{ status: number; body: Record<string, any> }>]> = [
    ['delete', async (id, body, as) => { const call = request(app).delete(`${api}/tickets/${id}`); const { status, body: answer } = await (as ? call.set(callerMark(as)) : call).send(body); return { status, body: answer } }],
    ['discard', async (id, body, as) => { const call = request(app).patch(`${api}/tickets/${id}`); const { status, body: answer } = await (as ? call.set(callerMark(as)) : call).send({ status: 'cancelled', ...body }); return { status, body: answer } }],
    ['delete', (id, body, as) => post('/tickets/bulk', { op: 'trash', ids: [id], ...body }, as)],
    ['discard', (id, body, as) => post('/tickets/bulk', { op: 'update', ids: [id], patch: { status: 'cancelled' }, ...body }, as)],
    ['discard', (id, body, as) => post('/tickets/bulk', { op: 'update', items: [{ id, patch: { status: 'cancelled' } }], ...body }, as)],
  ]
  it('is what an agent needs to throw a Spec away, one or several at once, and nobody else', async () => {
    const isHere = (id: number): boolean => !!loadStore()[id] && recordOf(id).state === 'intent'
    for (const [what, end] of ENDINGS) {
      const id = await intent()
      write('Move the button to the right')
      for (const words of [undefined, '', 'throw it away', 'Move the button']) expect((await end(id, { words }, agent())).body).toMatchObject({ error: 'person-only', detail: `Only the person has you ${what} #${id}. If they ask for it in the last thing they wrote, call again with words: all of it, copied. If they do not, ask them.` })
      write('Should we throw it away?')
      expect((await end(id, { words: 'Should we throw it away?' }, agent())).body.detail).toMatch(/^They ask something, and a question is not a yes/)
      write('Don\'t throw it away')
      expect((await end(id, { words: 'Don\'t throw it away' }, agent())).body.detail).toMatch(/^There is a no in what they wrote/)
      expect(isHere(id)).toBe(true)
      // What these words do not say, it reads whole once. What it asked them, a yes answers.
      write('Throw that one away')
      expect((await end(id, { words: 'Throw that one away' }, agent())).body.detail).toBe(`Read all they wrote. If they plainly ask for it, make this same call again. If not, ask them whether to ${what} #${id}. All they wrote: "Throw that one away"`)
      expect([isHere(id), (await end(id, { words: 'Throw that one away' }, agent())).status, isHere(id)]).toEqual([true, 200, false])
      const asked = await intent()
      write('Yes, go ahead')
      expect([(await end(asked, { words: 'yes, go ahead' }, agent())).status, isHere(asked)]).toEqual([200, false])
      // Their window, their assistant and their phone are them.
      for (const as of [undefined, { kind: 'mcp' }, { kind: 'phone', device: 'd1' }] as const) {
        const own = await intent()
        expect([(await end(own, {}, as)).status, isHere(own)]).toEqual([200, false])
      }
    }
  })

  it('is what an agent needs to close what was delivered, and to merge a card into another', async () => {
    const id = await intent()
    rewrite(id, record => ({ ...record, state: 'delivered', delivery: { deliveredAt: new Date().toISOString() } as SpecRecord['delivery'] }))
    write('What does it look like?')
    const close = (words: string, op: object = {}) => post('/tickets/bulk', { op: 'update', ids: [id], patch: { status: 'done' }, words, ...op }, agent())
    expect([(await close('What does it look like?')).body.error, recordOf(id).state]).toEqual(['person-only', 'delivered'])
    write('Yes')
    expect([(await close('yes')).body.changed, recordOf(id).state]).toEqual([[id], 'closed'])

    const cards = await Promise.all(['Sizes', 'Colours'].map(async title => (await request(app).post(`${api}/tickets`).send({ title, status: 'todo', priority: 'medium' })).body.ticket.id as number))
    const merge = (words?: string) => post('/tickets/bulk', { op: 'merge', targetId: cards[0], ids: [cards[1]], words }, agent())
    write('And how would they look together?')
    expect([(await merge()).body.error, (await merge('And how would they look together?')).body.error, loadStore()[cards[1]!]?.title]).toEqual(['person-only', 'person-only', 'Colours'])
    write('Ok, do it')
    expect([(await merge('ok, do it')).body.changed, loadStore()[cards[1]!]]).toEqual([cards, undefined])
  })

  it('does not come from a mission where nobody is', async () => {
    const id = await intent(), other = await intent({}, '')
    write('Throw #2 away')
    rewrite(id, record => ({ ...record, state: 'building', mode: 'alone' }))
    expect((await ENDINGS[0]![1](other, { words: 'Throw #2 away' }, agent())).body.detail).toBe(`Only the person has you delete #${other}, and nobody is in this mission: you work alone. Say in your summary what you would do, and why.`)
    expect(loadStore()[other]).toBeDefined()
  })

  it('has no part in what an agent writes of a Spec on its card, where they would not see it', async () => {
    const id = await intent()
    write('Call it Customers to a file')
    const patch = (body: object, as?: MarkedCaller) => { const call = request(app).patch(`${api}/tickets/${id}`); return (as ? call.set(callerMark(as)) : call).send(body) }
    for (const body of [{ title: 'Customers to a file' }, { description: 'Anything' }, { acceptanceCriteria: ['Another one'] }, { status: 'draft', short_summary: 'Another' }]) expect((await patch(body, agent())).body).toMatchObject({ error: 'person-only', detail: expect.stringContaining('specrails_mission(intent)') })
    expect([loadStore()[id]!.title, recordOf(id).title]).toEqual([EXPORT.title, EXPORT.title])
    // How it is put in order on the board is no part of what they agree to.
    expect([(await patch({ priority: 'high', labels: ['csv'] }, agent())).status, loadStore()[id]!.priority]).toEqual([200, 'high'])
  })
})
