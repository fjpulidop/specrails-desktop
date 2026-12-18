import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { createProjectRouter } from './project-router'
import { initDb } from './db'
import { initDesktopDb } from './desktop-db'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import { applyReaderPass, saveSpec } from './modules/specs/domain/spec-record'
import { readSpecRecord, specRecordDir, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { projectHomeDir } from './install-config-path'

// The Spec of a card over HTTP: these are the person's routes.

let tmpDir: string
let home: string
let previousHome: string | undefined
let app: express.Express
let broadcast: ReturnType<typeof vi.fn>

function createApp(): express.Express {
  broadcast = vi.fn()
  const ctx = {
    project: { id: 'proj-1', slug: 'proj', name: 'Test', path: tmpDir, db_path: ':memory:', added_at: '', last_seen_at: '' },
    db: initDb(':memory:'),
    queueManager: { getJobs: vi.fn(() => []) } as any,
    chatManager: { forgetSpecDraft: vi.fn(), forgetExploreLifecycle: vi.fn() } as any,
    setupManager: {} as any, proposalManager: {} as any, specLauncherManager: {} as any,
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any,
    jiraSyncManager: { onSpecEdited: vi.fn() } as any,
    broadcast,
  } as unknown as ProjectContext
  const registry = { desktopDb: initDesktopDb(':memory:'), getContext: vi.fn(() => ctx), getContextByPath: vi.fn(() => undefined), touchProject: vi.fn(), listContexts: vi.fn(() => [ctx]) } as unknown as ProjectRegistry
  const server = express()
  server.use(express.json())
  server.use('/api/projects', createProjectRouter(registry))
  return server
}
const api = '/api/projects/proj-1'
async function card(body: Record<string, unknown> = {}): Promise<number> {
  return (await request(app).post(`${api}/tickets`).send({ title: 'Export customers', status: 'todo', priority: 'medium', description: 'People copy the list by hand.', ...body })).body.ticket.id
}
const ticket = async (id: number) => (await request(app).get(`${api}/tickets/${id}`)).body.ticket
const projectHome = (): string => projectHomeDir('proj')
/** Saves a card's Intent as the reader and the person would, without going through a model. */
function saveAsSpec(id: number): void {
  const record = readSpecRecord(projectHome(), id)!
  writeSpecRecord(projectHome(), saveSpec(applyReaderPass(record, [], text => text, '2026-12-18T10:00:00.000Z'), '2026-12-18T10:00:00.000Z'))
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-record-routes-'))
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-record-home-'))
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

describe('the Spec of a card', () => {
  it('reads a card from before criteria as an Intent to complete, without writing anything', async () => {
    const id = await card({ intent: { problem: 'P', outcome: 'O', successSignals: ['Users export.'], affects: [], constraints: [], openQuestions: [] } })
    const res = await request(app).get(`${api}/tickets/${id}/record`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ persisted: false, record: { id, state: 'intent', problem: 'P', outcome: 'O' }, summary: { state: 'intent', criteria: { total: 1, accepted: 0 } } })
    expect(res.body.summary.missing).toEqual(['The person has not accepted C1.'])
    expect(fs.existsSync(specRecordDir(projectHome(), id))).toBe(false)
    expect((await ticket(id)).status).toBe('todo')
    expect((await request(app).get(`${api}/tickets/999/record`)).status).toBe(404)
    expect((await request(app).get(`${api}/tickets/${id}/record/document`)).status).toBe(404)
    // A card that is already done is not an Intent again.
    const done = await card({ status: 'done' })
    expect((await request(app).get(`${api}/tickets/${done}/record`)).body.record.state).toBe('closed')
  })

  it('keeps the card in step when the person edits the Intent, and the original text beside the record', async () => {
    const id = await card()
    const res = await request(app).put(`${api}/tickets/${id}/record/intent`).send({ title: 'Export customers as CSV', problem: 'People copy the list by hand.', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }] })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ persisted: true, record: { criteria: [{ id: 'C1', accepted: true, proposedBy: 'person' }] }, summary: { missing: [] } })
    const after = await ticket(id)
    expect(after).toMatchObject({ title: 'Export customers as CSV', status: 'draft' })
    expect(after.description).toContain('- C1: There is an Export button.')
    expect(fs.readFileSync(path.join(specRecordDir(projectHome(), id), 'legacy-description.md'), 'utf8')).toBe('People copy the list by hand.')
    expect((await request(app).get(`${api}/tickets/${id}/record/document`)).text).toContain('# Export customers as CSV')
    expect(broadcast.mock.calls.map(call => call[0].type)).toEqual(expect.arrayContaining(['ticket_updated', 'spec_record_updated']))
    expect((await request(app).get(`${api}/spec-records`)).body.records).toMatchObject([{ id, state: 'intent' }])
  })

  it('answers a refused change with its reason and leaves the Spec as it was', async () => {
    const id = await card()
    await request(app).put(`${api}/tickets/${id}/record/intent`).send({ outcome: 'O', criteria: [{ text: 'C' }] })
    const refused = await request(app).post(`${api}/tickets/${id}/record/decisions`).send({ text: 'Comma.', reason: 'Standard.' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'not-saved' })
    expect((await request(app).post(`${api}/tickets/${id}/record/marks/M9/dismiss`).send()).status).toBe(404)
    expect((await request(app).post(`${api}/tickets/${id}/record/amendments`).send({ change: 'explode', reason: 'x' })).status).toBe(400)
  })

  it('takes the person’s decisions, amendments and rule changes on a saved Spec', async () => {
    const id = await card()
    await request(app).put(`${api}/tickets/${id}/record/intent`).send({ outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' }] })
    saveAsSpec(id)
    const decided = await request(app).post(`${api}/tickets/${id}/record/decisions`).send({ text: 'Comma as separator.', reason: 'It is the standard.', criteria: ['C1'] })
    expect(decided.body.record.decisions).toMatchObject([{ id: 'D1', by: 'person' }])
    const amended = await request(app).post(`${api}/tickets/${id}/record/amendments`).send({ change: 'retired', criterionId: 'C2', reason: 'Not needed.' })
    expect(amended.body.record.amendments).toMatchObject([{ id: 'A1', state: 'applied', by: 'person' }])
    expect(amended.body.summary.criteria.total).toBe(1)
    expect((await request(app).post(`${api}/tickets/${id}/record/amendments`).send({ change: 'retired', criterionId: 'C1', reason: 'r' })).body.error).toBe('last-criterion')
    const ruled = await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({ value: { minutes: 60, spendUsd: 10 } })
    expect(ruled.body).toMatchObject({ rules: { budget: { minutes: 60, spendUsd: 10 } }, changed: ['budget'] })
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({ value: { minutes: 0, spendUsd: null } })).body.error).toBe('invalid-rule')
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/speed`).send({ value: true })).status).toBe(404)
    // No value puts the rule back to the project's.
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({})).body).toMatchObject({ rules: { budget: { minutes: 240, spendUsd: null } }, changed: [] })
  })

  it('holds the rules every Spec of the project starts with', async () => {
    expect((await request(app).get(`${api}/spec-rules`)).body).toMatchObject({ rules: { budget: { minutes: 240, spendUsd: null }, keepTheBar: true }, changed: [] })
    const changed = await request(app).put(`${api}/spec-rules/noProgress`).send({ value: { warnAt: 2, stopAt: 5 } })
    expect(changed.body).toMatchObject({ rules: { noProgress: { warnAt: 2, stopAt: 5 } }, changed: ['noProgress'] })
    const id = await card()
    expect((await request(app).get(`${api}/tickets/${id}/record`)).body.rules.noProgress).toEqual({ warnAt: 2, stopAt: 5 })
    expect((await request(app).put(`${api}/spec-rules/noProgress`).send({ value: 'never' })).body.error).toBe('invalid-rule')
  })
})
