// What was left for an hour, launched through the real routes over a real port: only the checkouts and the verification are made up.
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prepareMock = vi.fn()
vi.mock('../modules/harness/runtime/core-verification', () => ({ coreVerification: { verify: async () => ({}), identify: async () => 'hash-1', baseline: async () => ({ facts: { status: 'green' }, candidateHash: 'hash-1', planHash: 'p', state: { schemaVersion: 1 } }) } }))
vi.mock('../modules/delivery/runtime/isolated-worktree', async original => ({ ...await original<typeof import('../modules/delivery/runtime/isolated-worktree')>(), prepareIsolatedWorktree: (...args: unknown[]) => prepareMock(...args) }))

import { initDb, type DbInstance } from '../db'
import { initDesktopDb } from '../desktop-db'
import { createInternalApi } from '../internal-api'
import { projectHomeDir } from '../install-config-path'
import type { BuildEnv } from '../modules/harness/runtime/build-service'
import { createChain, loadChain } from '../modules/harness/runtime/chain-service'
import { setHarnessSessionHost } from '../modules/harness/runtime/harness-hosts'
import type { ScheduleItem } from '../modules/schedule/domain/schedule'
import { acceptCriteria, applyReaderPass, saveSpec, startBuilding, stopBuilding } from '../modules/specs/domain/spec-record'
import { bindSpecHistory } from '../modules/specs/runtime/spec-history-binding'
import { createSpecHistory } from '../modules/specs/runtime/spec-history'
import { readSpecRecord, writeSpecRecord } from '../modules/specs/runtime/spec-record-store'
import { changeSpec } from '../modules/specs/runtime/spec-records'
import { SPECRAILS } from '../modules/specs/domain/spec-history'
import { readPowerHolders } from '../power-wiring'
import type { ProjectContext, ProjectRegistry } from '../project-registry'
import { createProjectRouter } from '../project-router'
import { createScheduleLaunch } from '../schedule-door'
import { createScheduleHost, type ScheduleHost } from '../schedule-host'

const NOON = '2026-12-24T11:00:00.000Z', HOUR = '2026-12-24T22:30:00.000Z', LIMIT = '2026-12-25T06:00:00.000Z', MADRID = 'Europe/Madrid'
const SPENT = { error: 'daily_budget_exceeded', scope: 'project', budgetUsd: 20, spentUsd: 20, resetsAt: '2026-12-24T23:00:00.000Z', detail: 'The daily limit is used up.', action: 'Raise it.' }
let folder: string, home: string, previousHome: string | undefined, server: Server, port: number, projectDb: DbInstance, spent: typeof SPENT | null, env: BuildEnv, host: ScheduleHost, forget: () => void
const url = (rest: string): string => `http://127.0.0.1:${port}/api/projects/proj-1${rest}`
const post = async (rest: string, body: unknown = {}): Promise<{ status: number; body: any }> => { const answer = await fetch(url(rest), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: answer.status, body: await answer.json() } }

async function savedSpec(title: string): Promise<number> {
  const { body } = await post('/spec-intents', { conversationId: `conv-${title}`, by: 'agent', title, problem: 'P', outcome: 'O', criteria: [{ text: `There is an ${title} button.` }] }), id = body.record.id as number, record = readSpecRecord(env.projectHome, id)!
  writeSpecRecord(env.projectHome, saveSpec(applyReaderPass(acceptCriteria(record, undefined, NOON), [], text => text, NOON), NOON))
  return id
}
const cutFor = (id: number) => { const worktreePath = path.join(folder, `wt-${id}`); fs.mkdirSync(worktreePath, { recursive: true }); return { worktreePath, branch: `spec/${id}`, baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40), integrationBranch: 'main' } }
const stateOf = (id: number): string => readSpecRecord(env.projectHome, id)!.state
const startsOf = (id: number) => projectDb.prepare("SELECT c.at, c.actor, c.via, c.ref FROM spec_changes c JOIN spec_histories h ON h.id = c.history_id WHERE h.ticket_id = ? AND h.gone = 0 AND c.op = 'started' ORDER BY c.at, c.rowid").all(id) as Array<{ at: string; actor: string; via: string; ref: string | null }>
const lastStarted = (_project: string, id: number) => { const row = startsOf(id).at(-1); return row && { at: row.at, ...(row.via === 'schedule' && row.ref ? { by: row.ref } : row.actor === 'person' ? { isByHand: true as const } : {}) } }
const row = (what: ScheduleItem['what'], id = 'row-1'): ScheduleItem => ({ id, projectId: 'proj-1', what, engine: null }) as unknown as ScheduleItem
const marked = (item: string, at = port) => createInternalApi({ port: at, caller: { kind: 'schedule', item }, token: () => 'of-a-test' })
const launch = (item: ScheduleItem, at = port) => createScheduleLaunch({ api: id => marked(id, at), envOf: () => env })(item)
const leave = (...what: Array<number | string>) => host.schedule.act({ do: 'add', items: what.map(one => ({ projectId: 'proj-1', what: typeof one === 'number' ? { spec: one } : { chain: one } })), startsAt: HOUR, endsAt: LIMIT, timeZone: MADRID, spendUsd: null })
/** A round, and what it asked for answered. */
const round = async (at: string): Promise<void> => { vi.setSystemTime(new Date(at)); await host.schedule.tick(); await vi.waitFor(() => { if (host.store.read().items.some(({ state }) => state === 'launching')) throw new Error('Not answered yet.') }, { timeout: 3000 }) }
const rows = () => host.store.read().items.map(({ state, reason }) => reason ? `${state}: ${reason.code}` : state)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOON)); spent = null
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-door-')); execFileSync('git', ['init', '-q', folder])
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-door-home-')); previousHome = process.env.SPECRAILS_REGISTRY_HOME; process.env.SPECRAILS_REGISTRY_HOME = home
  projectDb = initDb(':memory:')
  const ctx = { project: { id: 'proj-1', slug: 'proj', name: 'Shop', path: folder, db_path: ':memory:', added_at: '', last_seen_at: '' }, db: projectDb, queueManager: { getJobs: () => [] }, setupManager: {}, proposalManager: {}, specLauncherManager: {}, ticketWatcher: { notifyDesktopWrite() {}, start() {}, close() {} }, jiraSyncManager: { onSpecEdited() {}, onSpecMoved() {} }, broadcast: () => {}, dailyBudgetRejection: () => spent } as unknown as ProjectContext
  const desktopDb = initDesktopDb(':memory:'), registry = { desktopDb, getContext: () => ctx, getContextByPath: () => undefined, touchProject() {}, listContexts: () => [ctx] } as unknown as ProjectRegistry
  const app = express(); app.use(express.json()); app.use('/api/projects', createProjectRouter(registry))
  server = await new Promise<Server>(resolve => { const one = app.listen(0, '127.0.0.1', () => resolve(one)) }); port = (server.address() as AddressInfo).port
  env = { projectHome: projectHomeDir('proj'), ticketStorePath: path.join(folder, '.specrails', 'local-tickets.json') } as BuildEnv
  forget = bindSpecHistory(() => env.ticketStorePath, createSpecHistory({ db: projectDb, projectHome: env.projectHome, ticketStorePath: () => env.ticketStorePath }))
  setHarnessSessionHost({ acquire() {}, track() {}, untrack() {} } as never)
  prepareMock.mockReset(); prepareMock.mockImplementation(async ({ ticketId }: { ticketId: number }) => cutFor(ticketId))
  host = createScheduleHost({
    db: desktopDb, isOpen: () => true, rails: { conversation: () => undefined, delivering: () => false }, awake: { isSettled: () => true, gaps: () => [] }, quotaResumeAt: () => null, dayLimit: () => spent ? { until: spent.resetsAt } : null,
    projects: () => [{ id: 'proj-1', name: 'Shop', env }], mission: () => ({ provider: 'claude', model: null }), builder: () => ({ provider: 'claude', model: null }), lastStarted, look: async () => [], changed: () => {}, door: { launch: item => launch(item), goOnPastChecks: () => {} },
  })
})
afterEach(async () => {
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections() }); forget(); vi.useRealTimers()
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(folder, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true })
})

describe('the door, over the real routes', () => {
  it('starts a Spec, and its history says for which row', async () => {
    const id = await savedSpec('Export')
    expect(await launch(row({ spec: id }))).toEqual({ is: 'began' })
    expect([stateOf(id), readSpecRecord(env.projectHome, id)!.mode, startsOf(id).map(({ actor, via, ref }) => [actor, via, ref])]).toEqual(['building', 'alone', [['person', 'schedule', 'row-1']]])
  })
  it('starts nothing that somebody has started, and leaves it as it was', async () => {
    const id = await savedSpec('Export'); await post(`/tickets/${id}/build/start`, { mode: 'live', conversationId: 'conv-Export' })
    expect(await launch(row({ spec: id }))).toEqual({ is: 'refused', why: 'The Spec is building.' })
    expect([readSpecRecord(env.projectHome, id)!.mode, startsOf(id).map(({ via }) => via)]).toEqual(['live', ['app']])
  })
  it('is one start when the person launches it in the same moment, whoever comes first', async () => {
    const [first, second] = [await savedSpec('Export'), await savedSpec('Import')]
    const [mine, theirs] = await Promise.all([post(`/tickets/${first}/build/start`, { mode: 'alone' }), launch(row({ spec: first }))])
    expect([mine.status, theirs, startsOf(first).map(({ via }) => via)]).toEqual([200, { is: 'refused', why: 'The Spec is building.' }, ['app']])
    const [ours, hers] = await Promise.all([launch(row({ spec: second }, 'row-2')), new Promise(resolve => { setTimeout(resolve, 5) }).then(() => post(`/tickets/${second}/build/start`, { mode: 'alone' }))])
    expect([hers.status, hers.body.created, ours, startsOf(second).map(({ via, ref }) => [via, ref]), prepareMock.mock.calls.length]).toEqual([200, false, { is: 'began' }, [['schedule', 'row-2']], 2])
  })
  it('says what it comes to when it cannot be started', async () => {
    const id = await savedSpec('Export'), item = row({ spec: id })
    spent = SPENT; expect(await launch(item)).toEqual({ is: 'limit', lack: { code: 'limit', until: SPENT.resetsAt } }); spent = null
    prepareMock.mockRejectedValueOnce(new Error("The base of the work could not be fetched: fatal: unable to access 'https://github.com/example/shop.git/': Could not resolve host: github.com"))
    expect(await launch(item)).toEqual({ is: 'later', lack: { code: 'network' } })
    prepareMock.mockRejectedValueOnce(new Error("fatal: could not read Username for 'https://github.com': terminal prompts disabled")); expect(await launch(item)).toEqual({ is: 'later' })
    prepareMock.mockRejectedValueOnce(new Error('ENOSPC: no space left on device')); expect(await launch(item)).toEqual({ is: 'failed', why: 'ENOSPC: no space left on device' })
    expect([stateOf(id), startsOf(id)]).toEqual(['saved', []])
    expect((await launch(row({ spec: 999 }))).is).toBe('refused')
    await expect(launch(item, 1)).rejects.toThrow()
  })
  it('launches a chain, and the one of it that had stopped', async () => {
    const [a, b] = [await savedSpec('Export'), await savedSpec('Import')], { id } = createChain(env, { name: 'Checkout', specs: [a, b] })
    expect([await launch(row({ chain: id })), loadChain(env, id).state, stateOf(a)]).toEqual([{ is: 'began' }, 'running', 'saved'])
    expect(await launch(row({ chain: id }))).toEqual({ is: 'began' })
    // As the pass of the chains starts it, and its rail stops it.
    changeSpec(SPECRAILS, env, a, (record, at) => startBuilding(record, 'alone', at, 'conv-Export')); changeSpec(SPECRAILS, env, a, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'It was not moving.' }, at)); await post(`/spec-chains/${id}/hold`)
    expect([await launch(row({ chain: id }, 'row-9')), loadChain(env, id).state, stateOf(a), startsOf(a).at(-1)!.ref]).toEqual([{ is: 'began' }, 'running', 'building', 'row-9'])
  })
  it('is refused a chain that somebody has already launched, and what only the person decides', async () => {
    const id = await savedSpec('Export'), chain = createChain(env, { name: 'Checkout', specs: [await savedSpec('Import')] }).id, { call } = marked('row-1'); await post(`/spec-chains/${chain}/launch`)
    const again = await call('POST', `/projects/proj-1/spec-chains/${chain}/launch`, {}); expect([again.status, again.body]).toMatchObject([409, { error: 'invalid-state', detail: 'The chain is running.' }])
    for (const only of [`/tickets/${id}/build/retry`, `/tickets/${id}/record/agree`]) expect((await call('POST', `/projects/proj-1${only}`, {})).body).toMatchObject({ error: 'person-only' })
  })
  it('keeps the computer awake for each list that needs it', () => {
    expect(readPowerHolders({ desktopDb: null as never, missionTurns: () => ['c1'], schedule: () => ['list-1', 'list-1'] })).toEqual(['mission:c1', 'schedule:list-1'])
  })
})
describe('a list over the real routes', { timeout: 60_000 }, () => {
  it('begins at its hour, one in each round, and its rows say so', async () => {
    const [a, b, c] = [await savedSpec('Export'), await savedSpec('Import'), await savedSpec('Refunds')], { id: chain } = createChain(env, { name: 'Checkout', specs: [c] })
    await leave(a, chain, b); await round('2026-12-24T22:29:59.000Z')
    expect([rows(), [a, b, c].map(stateOf)]).toEqual([['waiting', 'waiting', 'waiting'], ['saved', 'saved', 'saved']])
    await round(HOUR); await round('2026-12-24T22:30:15.000Z')
    expect([rows(), stateOf(a), loadChain(env, chain).state]).toEqual([['launched', 'launched', 'waiting'], 'building', 'running'])
    expect(startsOf(a).map(({ via, ref }) => [via, ref])).toEqual([['schedule', host.store.read().items[0]!.id]])
  })
  it('puts off what has no connection and asks again, and does not count it', async () => {
    const id = await savedSpec('Export'); await leave(id)
    prepareMock.mockRejectedValue(new Error('fatal: unable to access: Could not resolve host: github.com'))
    let when = Date.parse(HOUR); for (let i = 0; i < 240; i++) { await round(new Date(when).toISOString()); when += 15_000 }
    const tried = prepareMock.mock.calls.length; prepareMock.mockImplementation(async ({ ticketId }: { ticketId: number }) => cutFor(ticketId))
    expect([rows(), tried]).toEqual([['waiting'], 12]); for (let i = 0; i < 21; i++) { await round(new Date(when).toISOString()); when += 15_000 }
    expect([rows(), startsOf(id).length]).toEqual([['launched'], 1])
  })
  it('takes off what is not there any more, and what the person started a moment before', async () => {
    const [a, b] = [await savedSpec('Export'), await savedSpec('Import')]; await leave(a, b)
    const real = host.schedule; prepareMock.mockClear(); vi.setSystemTime(new Date(HOUR)); await post(`/tickets/${a}/build/start`, { mode: 'alone' }); await fetch(url(`/tickets/${b}`), { method: 'DELETE' }); await real.tick()
    expect([rows(), prepareMock.mock.calls.length]).toEqual([['left: started', 'left: deleted'], 1])
  })
  it('waits when nobody answers, and does not start it again when it had begun', async () => {
    const id = await savedSpec('Export'); await leave(id)
    server.close(); server.closeAllConnections(); await round(HOUR); expect(rows()).toEqual(['waiting']); expect(stateOf(id)).toBe('saved')
  })
})
