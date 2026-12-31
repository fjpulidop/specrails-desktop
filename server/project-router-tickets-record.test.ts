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
import { acceptCriteria, applyReaderPass, saveSpec } from './modules/specs/domain/spec-record'
import { readSpecRecord, specRecordDir, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { projectHomeDir } from './install-config-path'
import { addAgentMessage, createAgentConversation } from './modules/agents/runtime/agent-store'
import { callerMark } from './caller'
import { bindProjectOwnership } from './modules/cloud-profiles/runtime/binding'
import { FakeOwnership } from './modules/harness/__fixtures__/fake-ownership'

const runPureModel = vi.fn()
vi.mock('./modules/harness/runtime/pure-model', () => ({ runPureModel: (...args: unknown[]) => runPureModel(...args) }))

// The Spec of a card over HTTP: these are the person's routes.

let tmpDir: string
let home: string
let previousHome: string | undefined
let app: express.Express
let broadcast: ReturnType<typeof vi.fn>
let desktopDb: ReturnType<typeof initDesktopDb>
const onSpecMoved = vi.fn()

function createApp(repositories?: unknown[]): express.Express {
  broadcast = vi.fn()
  const ctx = {
    project: { id: 'proj-1', slug: 'proj', name: 'Test', path: tmpDir, db_path: ':memory:', added_at: '', last_seen_at: '', ...(repositories ? { repositories } : {}) },
    db: initDb(':memory:'),
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any,
    jiraSyncManager: { onSpecEdited: vi.fn(), onSpecMoved } as any,
    broadcast,
  } as unknown as ProjectContext
  desktopDb = initDesktopDb(':memory:')
  const registry = { desktopDb, getContext: vi.fn(() => ctx), getContextByPath: vi.fn(() => undefined), touchProject: vi.fn(), listContexts: vi.fn(() => [ctx]) } as unknown as ProjectRegistry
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
  const at = '2026-12-18T10:00:00.000Z'
  writeSpecRecord(projectHome(), saveSpec(applyReaderPass(acceptCriteria(readSpecRecord(projectHome(), id)!, undefined, at), [], text => text, at), at))
}

beforeEach(() => {
  onSpecMoved.mockClear()
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-record-routes-'))
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-record-home-'))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = home
  app = createApp()
  runPureModel.mockReset()
  runPureModel.mockResolvedValue({ text: '{"marks":[]}', model: 'sonnet', provider: 'claude', costUsd: null, costEstimated: false, tokensIn: null, tokensOut: null, durationMs: 1 })
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
})

describe('the repositories of a Spec, in a project with several', () => {
  const member = (id: string, name: string, kind: 'git' | 'folder', isPrimary = false) => ({ id, projectId: 'proj-1', name, path: path.join(tmpDir, name), isPrimary, kind, integrationBranch: null, addedAt: '' })
  it('are shown by name with the Spec, and the person sets them by name until its work starts', async () => {
    app = createApp([member('primary-proj-1', 'context', 'folder', true), member('r-desktop', 'desktop', 'git'), member('r-web', 'web', 'git')])
    const id = await card()
    const read = await request(app).get(`${api}/tickets/${id}/record`)
    // The context folder holds no work of its own: it is not one of them.
    expect(read.body.repositories).toEqual([{ id: 'r-desktop', name: 'desktop' }, { id: 'r-web', name: 'web' }])
    const set = await request(app).put(`${api}/tickets/${id}/record/repositories`).send({ repositories: ['Web'] })
    expect(set.status).toBe(200)
    expect(set.body.record.repositoryIds).toEqual(['r-web'])
    const wrong = await request(app).put(`${api}/tickets/${id}/record/repositories`).send({ repositories: ['companion'] })
    expect(wrong.status).toBe(409)
    expect(wrong.body).toMatchObject({ error: 'not-a-repository', detail: 'This project has no repository "companion" to build in: desktop, web.' })
    expect(readSpecRecord(projectHome(), id)!.repositoryIds).toEqual(['r-web'])
  })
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
    // Another one takes its place, and what they retire takes that one's: what no longer holds stays as replaced.
    const instead = await request(app).post(`${api}/tickets/${id}/record/decisions`).send({ text: 'Semicolon as separator, with the address of the shop empty.', reason: 'Their spreadsheet.', replaces: ['D1'], beforePublishing: true })
    expect(instead.body.record.decisions).toMatchObject([{ id: 'D1', replacedBy: 'D2' }, { id: 'D2', replaces: ['D1'], beforePublishing: true }])
    expect(instead.body.summary).toMatchObject({ decisions: 1, toFillIn: 1 })
    const amended = await request(app).post(`${api}/tickets/${id}/record/amendments`).send({ change: 'retired', criterionId: 'C2', reason: 'Not needed.', replaces: ['D2'] })
    expect(amended.body.record.amendments).toMatchObject([{ id: 'A1', state: 'applied', by: 'person', replaces: ['D2'] }])
    expect(amended.body.record.decisions[1]).toMatchObject({ id: 'D2', replacedBy: 'A1' })
    expect(amended.body.summary.toFillIn).toBeUndefined()
    expect(amended.body.summary.criteria.total).toBe(1)
    expect((await request(app).post(`${api}/tickets/${id}/record/amendments`).send({ change: 'retired', criterionId: 'C1', reason: 'r' })).body.error).toBe('last-criterion')
    const ruled = await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({ value: { minutes: 60, spendUsd: 10 } })
    expect(ruled.body).toMatchObject({ rules: { budget: { minutes: 60, spendUsd: 10 } }, changed: ['budget'] })
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({ value: { minutes: 0, spendUsd: null } })).body.error).toBe('invalid-rule')
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/speed`).send({ value: true })).status).toBe(404)
    // No value puts the rule back to the project's.
    expect((await request(app).put(`${api}/tickets/${id}/record/rules/budget`).send({})).body).toMatchObject({ rules: { budget: { minutes: 240, spendUsd: null } }, changed: [] })
  })

  it('is discarded, restored and closed by the person, and its card follows', async () => {
    const id = await card()
    await request(app).put(`${api}/tickets/${id}/record/intent`).send({ outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }] })
    saveAsSpec(id)
    const discarded = await request(app).post(`${api}/tickets/${id}/record/discard`).send()
    expect(discarded.body).toMatchObject({ record: { state: 'discarded' }, summary: { state: 'discarded' } })
    expect((await ticket(id)).status).toBe('cancelled')
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'spec_record_updated', ticketId: id, summary: expect.objectContaining({ state: 'discarded' }) }))
    expect((await request(app).post(`${api}/tickets/${id}/record/restore`).send()).body.record.state).toBe('saved')
    expect((await ticket(id)).status).toBe('todo')
    // Whatever follows a Spec outside its record (its Jira issue) was told of each move, once, with the move's own name.
    expect(onSpecMoved.mock.calls.map(call => [call[0], call[1]])).toEqual([[id, 'discarded'], [id, 'saved']])
    expect(new Set(onSpecMoved.mock.calls.map(call => call[2])).size).toBe(2)
    // Only a delivered Spec is closed, and only a discarded one restored.
    expect((await request(app).post(`${api}/tickets/${id}/record/close`).send()).body).toMatchObject({ error: 'invalid-state' })
    expect((await request(app).post(`${api}/tickets/${id}/record/restore`).send()).status).toBe(409)
  })

  it('follows a card moved by hand where the move means something, and refuses the rest', async () => {
    const id = await card()
    await request(app).put(`${api}/tickets/${id}/record/intent`).send({ outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }] })
    saveAsSpec(id)
    // Its column is not chosen by hand: the card stays where it was.
    const before = (await ticket(id)).status
    const refused = await request(app).patch(`${api}/tickets/${id}`).send({ status: 'in_progress' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'invalid-state', detail: expect.stringContaining('follows its Spec') })
    expect((await request(app).patch(`${api}/tickets/${id}`).send({ status: 'done' })).body.detail).toContain('once it has been delivered')
    expect((await ticket(id)).status).toBe(before)
    // To the discarded column: the Spec is discarded. Out of it: restored.
    broadcast.mockClear()
    const moved = await request(app).patch(`${api}/tickets/${id}`).send({ status: 'cancelled', labels: ['later'] })
    expect(moved.body.ticket).toMatchObject({ status: 'cancelled', labels: ['later'] })
    expect(readSpecRecord(projectHome(), id)!.state).toBe('discarded')
    expect(broadcast.mock.calls.map(call => call[0].type)).toEqual(['spec_record_updated', 'ticket_updated'])
    expect((await request(app).patch(`${api}/tickets/${id}`).send({ status: 'in_progress' })).body.ticket.status).toBe('todo')
    expect(readSpecRecord(projectHome(), id)!.state).toBe('saved')
    // The same column again, and any other field, go through as before.
    expect((await request(app).patch(`${api}/tickets/${id}`).send({ status: 'todo', priority: 'high' })).body.ticket).toMatchObject({ status: 'todo', priority: 'high' })
    // A card that has no record is only a card: it moves freely.
    const plain = await card()
    expect((await request(app).patch(`${api}/tickets/${plain}`).send({ status: 'in_progress' })).body.ticket.status).toBe('in_progress')
    expect(readSpecRecord(projectHome(), plain)).toBeUndefined()
  })

  it('asks for no priority of a Spec that came from an Intent, which has none: it is labelled, renamed and moved all the same', async () => {
    const id = (await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-1', by: 'agent', title: 'Export customers', problem: 'P', outcome: 'O', criteria: [{ text: 'There is an Export button.' }] })).body.record.id as number
    saveAsSpec(id)
    await request(app).post(`${api}/tickets/${id}/record/discard`).send()
    await request(app).post(`${api}/tickets/${id}/record/restore`).send()
    expect(await ticket(id)).toMatchObject({ status: 'todo', priority: null })
    const change = async (fields: Record<string, unknown>) => (await request(app).patch(`${api}/tickets/${id}`).send(fields)).body.ticket
    expect(await change({ labels: ['shop'], title: 'Export every customer' })).toMatchObject({ labels: ['shop'], title: 'Export every customer', priority: null })
    expect((await request(app).post(`${api}/tickets/bulk`).send({ op: 'update', ids: [id], patch: { addLabels: ['q4'] } })).body).toMatchObject({ changed: [id], skipped: [] })
    expect(await change({ status: 'cancelled' })).toMatchObject({ status: 'cancelled', labels: ['shop', 'q4'] })
    expect(await change({ status: 'todo' })).toMatchObject({ status: 'todo' })
    // Once it has one, it is not taken away.
    expect(await change({ priority: 'high' })).toMatchObject({ priority: 'high' })
    expect((await request(app).patch(`${api}/tickets/${id}`).send({ priority: null })).body.error).toContain('priority is required')
  })

  it('holds the rules every Spec of the project starts with', async () => {
    expect((await request(app).get(`${api}/spec-rules`)).body).toMatchObject({ rules: { budget: { minutes: 240, spendUsd: null }, keepTheBar: true }, changed: [] })
    const changed = await request(app).put(`${api}/spec-rules/noProgress`).send({ value: { warnAt: 2, stopAt: 5 } })
    expect(changed.body).toMatchObject({ rules: { noProgress: { warnAt: 2, stopAt: 5 } }, changed: ['noProgress'] })
    const id = await card()
    expect((await request(app).get(`${api}/tickets/${id}/record`)).body.rules.noProgress).toEqual({ warnAt: 2, stopAt: 5 })
    expect((await request(app).put(`${api}/spec-rules/noProgress`).send({ value: 'never' })).body.error).toBe('invalid-rule')
  })

  const answersWith = (...marks: object[]): void => { runPureModel.mockResolvedValueOnce({ text: JSON.stringify({ marks }), model: 'sonnet', provider: 'claude', costUsd: 0.02, costEstimated: false, tokensIn: 10, tokensOut: 5, durationMs: 1 }) }
  const INTENT = { conversationId: 'conv-1', by: 'agent', title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }, { text: 'It works well.' }] }

  it('opens a card when an agent presents the Intent of a conversation, reads it in that call and lets the person save it', async () => {
    answersWith({ about: 'criterion', criterion: 'C2', text: 'Cannot be observed.', suggestion: 'It has a row for each customer.' })
    const presented = await request(app).post(`${api}/spec-intents`).send(INTENT)
    expect(presented.status).toBe(201)
    expect(presented.body).toMatchObject({ created: true, record: { state: 'intent', conversationId: 'conv-1', criteria: [{ id: 'C1', accepted: false, proposedBy: 'agent' }, { id: 'C2' }] }, missing: ['The person has not accepted C1, C2.'], marks: [{ id: 'M1', criterionId: 'C2' }],
      intents: [{ next: 'settle', marks: [{ id: 'M1' }], numbers: 'Its criteria are C1, C2, in the order you sent them.' }], refused: [] })
    expect(runPureModel.mock.calls[0]![0]).toMatchObject({ label: 'Intent reader', provider: 'claude', project: { slug: 'proj' } })
    const id = presented.body.record.id as number
    expect(await ticket(id)).toMatchObject({ status: 'draft', title: 'Export customers', origin_conversation_id: 'conv-1' })
    // It is on the board before it is read.
    const told = broadcast.mock.calls.map(call => call[0]).filter(message => ['ticket_created', 'spec_record_updated'].includes(message.type))
    expect(told.map(message => message.summary?.intent.stage ?? message.type).slice(0, 3)).toEqual(['ticket_created', 'unread', 'checking'])
    // The summary says how its card stands, and which one the person would be saying yes to.
    const card = async (): Promise<Record<string, unknown> | undefined> => (await request(app).get(`${api}/spec-records`)).body.records.find((item: { id: number }) => item.id === id).intent
    const marked = await card()
    expect(marked).toMatchObject({ stage: 'checking', asks: 0, looked: true, version: expect.any(String) })
    // A second call from the same conversation corrects the same Intent, and settles the mark.
    const settled = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-1', by: 'agent', keep: true, criteria: [{ id: 'C2', text: 'It has a row for each customer.', answers: ['M1'] }] })
    expect(settled.body).toMatchObject({ created: false, record: { id }, intents: [{ next: 'done' }] })
    expect(await card()).toMatchObject({ stage: 'ready' })
    expect((await card())!.version).not.toBe(marked!.version)
    const refused = await request(app).post(`${api}/tickets/${id}/record/save`).send()
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'not-sufficient', details: ['The person has not accepted C1, C2.'] })
    await request(app).post(`${api}/tickets/${id}/record/accept`).send({})
    const saved = await request(app).post(`${api}/tickets/${id}/record/save`).send()
    expect(saved.body).toMatchObject({ saved: true, record: { state: 'saved' }, missing: [], marks: [] })
    expect(await card()).toBeUndefined()
    expect((await ticket(id)).status).toBe('todo')
    // Once whole, and once what was reworded.
    expect(runPureModel).toHaveBeenCalledTimes(2)
  })

  it('shows the sketch of an Intent as text, for a closed frame', async () => {
    const sent = await request(app).post(`${api}/spec-intents`).send({ ...INTENT, by: 'person', sketch: { html: '<h1>Customers</h1>', note: 'The list' } }), id = sent.body.record.id as number
    const shown = await request(app).get(`${api}/tickets/${id}/record/sketch`)
    expect(shown.type).toBe('application/json')
    expect(shown.body).toEqual({ html: expect.stringContaining('<h1>Customers</h1>'), note: 'The list', hash: sent.body.record.sketch.hash })
    expect((await request(app).post(`${api}/spec-intents`).send({ spec: id, by: 'person', sketch: { html: '<form>' } }))).toMatchObject({ status: 409, body: { error: 'invalid-sketch' } })
    const without = (await request(app).post(`${api}/spec-intents`).send({ ...INTENT, conversationId: 'conv-other', by: 'person' })).body.record.id as number
    expect((await request(app).get(`${api}/tickets/${without}/record/sketch`))).toMatchObject({ status: 404, body: { error: 'no-sketch' } })
    expect((await request(app).get(`${api}/tickets/999/record/sketch`)).status).toBe(404)
  })
  it('has read what a person wrote when they ask for it, and says what it cost', async () => {
    const id = (await request(app).post(`${api}/spec-intents`).send({ ...INTENT, by: 'person' })).body.record.id as number
    expect(runPureModel).not.toHaveBeenCalled()
    answersWith({ about: 'question', text: 'Comma or semicolon?', who: 'person' }, { about: 'question', text: 'Which columns?', who: 'project' })
    const checked = await request(app).post(`${api}/tickets/${id}/record/check`).send()
    expect(checked.body).toMatchObject({ read: true, usage: { costUsd: 0.02 }, record: { openQuestions: [{ question: 'Comma or semicolon?' }, { question: 'Which columns?', delegated: true }] }, summary: { intent: { stage: 'asks' } } })
    const answered = await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ question: 0, answer: 'Comma.' })
    expect(answered.status).toBe(200)
    // The answer is read, and the Intent is saved.
    const saved = await request(app).post(`${api}/tickets/${id}/record/save`).send()
    expect(saved.body).toMatchObject({ saved: true, record: { state: 'saved' }, marks: [] })
    expect(runPureModel).toHaveBeenCalledTimes(2)
  })

  it('takes the person’s answer to a mark that is a question', async () => {
    const id = (await request(app).post(`${api}/spec-intents`).send({ ...INTENT, by: 'person' })).body.record.id as number
    writeSpecRecord(projectHome(), applyReaderPass(readSpecRecord(projectHome(), id)!, [{ about: 'question', text: 'Comma or semicolon?' }, { about: 'question', text: 'Which columns?' }], text => text, '2026-12-18T10:00:00.000Z'))
    expect((await request(app).post(`${api}/tickets/${id}/record/marks/M1/answer`).send({ answer: 'Comma.' })).status).toBe(200)
    await request(app).post(`${api}/tickets/${id}/record/marks/M2/answer`).send({ delegated: true })
    expect(readSpecRecord(projectHome(), id)!.openQuestions).toEqual([{ question: 'Comma or semicolon?', answer: 'Comma.' }, { question: 'Which columns?', delegated: true }])
    expect((await request(app).post(`${api}/tickets/${id}/record/marks/M1/answer`).send({ answer: 'Again.' })).status).toBe(409)
  })

  it('takes several steps of a plan at once, and says which could not be taken', async () => {
    const { conversationId, by, ...step } = INTENT
    const sent = await request(app).post(`${api}/spec-intents`).send({ conversationId, by, plan: 'Customers', steps: [step, { ...step, title: 'Import customers' }, { step: 9, title: 'Far away' }] })
    expect(sent.status).toBe(201)
    expect(sent.body).toMatchObject({ plan: { name: 'Customers', standing: 'plan', members: [{ id: 1 }, { id: 2 }] }, intents: [{ id: 1, step: 1, next: 'done' }, { id: 2, step: 2, next: 'done' }], refused: [{ step: 9 }] })
    expect(broadcast.mock.calls.map(call => call[0]).filter(message => message.type === 'spec_chain_updated')).toHaveLength(1)
    // Nothing of it could be taken.
    const none = await request(app).post(`${api}/spec-intents`).send({ conversationId, by, steps: [{ step: 9, title: 'Far away' }] })
    expect([none.status, none.body.error]).toEqual([409, 'missing-field'])
  })

  it('takes as the person’s the words that their agent brings only when they wrote them there, after it was in front of them', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'proj-1' }).id, words = 'Sí, pero con la cabecera en negrita'
    const send = (body: object, caller = { kind: 'agent' as const, mission }) => request(app).post(`${api}/spec-intents`).set(callerMark(caller)).send({ conversationId: mission, by: 'agent', ...body })
    const { id } = (await send({ ...INTENT, conversationId: mission })).body.record
    const change = { keep: true, criteria: [{ text: 'The header is in bold.' }], words }
    expect((await send(change)).body.intents[0]).toMatchObject({ left: [expect.stringContaining('Those words are not something they wrote')] })
    const front = readSpecRecord(projectHome(), id)!
    // They write it a while later.
    writeSpecRecord(projectHome(), { ...front, wordedAt: new Date(Date.now() - 60_000).toISOString() })
    addAgentMessage(desktopDb, { conversationId: mission, role: 'user', content: `${words}.` })
    const taken = await send({ ...change, criteria: [{ text: 'The header is in bold and black.' }] })
    expect(taken.body.intents[0]).toMatchObject({ said: true, left: [] })
    // Whoever is not the agent of that mission brings nobody's words, and what they change is not in the yes that came with them.
    const covered = readSpecRecord(projectHome(), id)!, another = createAgentConversation(desktopDb, { pinnedProjectId: 'proj-1' }).id
    for (const other of [request(app).post(`${api}/spec-intents`), request(app).post(`${api}/spec-intents`).set(callerMark({ kind: 'agent', mission: another }))]) {
      writeSpecRecord(projectHome(), covered)
      expect((await other.send({ spec: id, by: 'agent', keep: true, seeing: 'Open it.', words })).body.intents[0]).not.toHaveProperty('said')
      expect(readSpecRecord(projectHome(), id)!.wordedAt).not.toBe(covered.wordedAt)
    }
    expect((await send({ ...change, criteria: [{ text: 'The header is black.' }] })).body.intents[0]).toMatchObject({ left: [expect.stringContaining('Those words are not something they wrote')] })
  })

  it('changes one part of an Intent over its own route, leaving the rest as it is written', async () => {
    const presented = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-3', by: 'agent', title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'The file /Users/ana/out.csv is written.' }, { text: 'It is fast.' }], openQuestions: ['Is /var/tmp fine?', 'Comma or semicolon?'] })
    const id = presented.body.record.id as number
    const answered = await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ question: 1, answer: 'Semicolon.' })
    expect(answered.status).toBe(200)
    expect(answered.body.record.openQuestions).toEqual([{ question: 'Is /var/tmp fine?' }, { question: 'Comma or semicolon?', answer: 'Semicolon.', settledBy: 'person' }])
    const reworded = await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ criterion: 'C2', text: 'It exports 10,000 customers in under 5 seconds.' })
    expect(reworded.body.record.criteria.map((criterion: { id: string; text: string; accepted: boolean }) => [criterion.id, criterion.text, criterion.accepted])).toEqual([['C1', 'The file /Users/ana/out.csv is written.', false], ['C2', 'It exports 10,000 customers in under 5 seconds.', true]])
    const refused = await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({ criterion: 'C7', text: 'x' })
    expect(refused.status).toBe(404)
    expect(refused.body.error).toBe('unknown-criterion')
    expect((await request(app).put(`${api}/tickets/${id}/record/intent/item`).send({})).status).toBe(409)
  })

  it('takes the open questions an agent writes as plain sentences, and says how to send a form it cannot read', async () => {
    // What an agent sent the first time it defined an Intent over its own tool: both forms used to be refused.
    const base = { conversationId: 'conv-2', by: 'agent', title: 'Slugs', problem: 'Accents stay.', outcome: 'They go.', criteria: [{ text: "slugify('Año') returns 'ano'.", kind: 'observable' }] }
    const sentences = await request(app).post(`${api}/spec-intents`).send({ ...base, openQuestions: ['What about other symbols?', 'What does an empty result return?'] })
    expect(sentences.status).toBe(201)
    expect(sentences.body.record.openQuestions).toEqual([{ question: 'What about other symbols?' }, { question: 'What does an empty result return?' }])
    expect(sentences.body.missing).toEqual(['The person has not accepted C1.', '2 open questions are neither answered nor delegated.'])
    const objects = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-2', by: 'agent', openQuestions: [{ text: 'What about other symbols?' }] })
    expect(objects.body).toMatchObject({ created: false, record: { openQuestions: [{ question: 'What about other symbols?' }] } })
    // An agent keeps all that can be read; a client that writes for the person is told.
    const some = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-2', by: 'agent', outcome: 'They all go.', openQuestions: [{ ask: 'What?' }] })
    expect(some.body.record).toMatchObject({ outcome: 'They all go.', openQuestions: [] })
    const refused = await request(app).post(`${api}/spec-intents`).send({ conversationId: 'conv-2', by: 'person', openQuestions: [{ ask: 'What?' }] })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'missing-field', detail: 'An open question is sent as a sentence, or as { question, options?: [{ text, recommended?: true, criteria?, drop?, outcome?, seeing? }], changes?, answer?, delegated? }.' })
  })

  it('answers a reader that keeps failing as a failure of Specrails', async () => {
    const id = (await request(app).post(`${api}/spec-intents`).send({ title: 'T', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] })).body.record.id as number
    runPureModel.mockReset()
    runPureModel.mockRejectedValue(new Error('provider down'))
    const failed = await request(app).post(`${api}/tickets/${id}/record/check`).send()
    expect(failed.status).toBe(502)
    expect(failed.body).toMatchObject({ error: 'specrails_failure' })
    expect(runPureModel).toHaveBeenCalledTimes(2)
  })

  it('runs Auto Check up to the save, telling each step, and an edit stops it', async () => {
    const id = await card()
    const intent = { problem: 'By hand.', outcome: 'A CSV.', criteria: [{ text: 'There is a button.' }], by: 'agent' }
    await request(app).put(`${api}/tickets/${id}/record/intent`).send(intent)
    runPureModel.mockImplementation(async () => ({ text: '{"marks":[]}', model: 'm', provider: 'claude', costUsd: 0, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }))
    const started = await request(app).post(`${api}/tickets/${id}/record/auto-check`).send()
    expect(started.status).toBe(202)
    await vi.waitFor(() => expect(readSpecRecord(projectHome(), id)).toMatchObject({ state: 'saved', autoCheck: { state: 'saved', pass: 1 } }))
    expect(broadcast.mock.calls.map(([message]) => message).filter(message => message.type === 'spec_record_updated' && message.summary.autoCheck?.state === 'running').at(-1).summary.autoCheck.pass).toBe(1)

    const other = await card()
    await request(app).put(`${api}/tickets/${other}/record/intent`).send(intent)
    runPureModel.mockImplementation((asked: { signal: AbortSignal }) => new Promise((_, reject) => { asked.signal.addEventListener('abort', () => reject(new Error('aborted'))) }))
    await request(app).post(`${api}/tickets/${other}/record/auto-check`).send()
    expect((await request(app).post(`${api}/tickets/${other}/record/save`).send()).body.error).toBe('auto-checking')
    expect((await request(app).get(`${api}/tickets/${other}/build/state`)).body.record.autoCheck.state).toBe('running')
    await request(app).put(`${api}/tickets/${other}/record/intent`).send({ title: 'Mine' })
    await vi.waitFor(() => expect(readSpecRecord(projectHome(), other)).toMatchObject({ state: 'intent', title: 'Mine', autoCheck: { state: 'stopped', reason: 'edited' } }))
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); bindProjectOwnership(() => ownership) })
  afterEach(() => { bindProjectOwnership(null) })
  async function savedCard(): Promise<number> {
    const id = await card()
    await request(app).put(`${api}/tickets/${id}/record/intent`).send({ outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }] })
    saveAsSpec(id)
    return id
  }

  it('refuses what the person changes in a Spec or its card while another computer builds it, and reads it as ever', async () => {
    const id = await savedCard(), deleted = await card()
    await request(app).delete(`${api}/tickets/${deleted}`)
    for (const held of [id, deleted]) ownership.away.set(`#${held}`, 'MacBook')
    const refusal = (held: number) => [409, { error: 'built-elsewhere', detail: `Spec #${held} is being built on MacBook: here it can only be read.`, details: ['MacBook'] }]
    const before = await ticket(id)
    const asked = [
      await request(app).patch(`${api}/tickets/${id}`).send({ title: 'Other' }),
      await request(app).patch(`${api}/tickets/${id}`).send({ status: 'cancelled' }),
      await request(app).delete(`${api}/tickets/${id}`),
      await request(app).post(`${api}/tickets/${id}/record/discard`),
    ]
    for (const answer of asked) expect([answer.status, answer.body]).toEqual(refusal(id))
    for (const answer of [await request(app).post(`${api}/tickets/${deleted}/restore`), await request(app).delete(`${api}/tickets/trash/${deleted}`)]) expect([answer.status, answer.body]).toEqual(refusal(deleted))
    expect(await ticket(id)).toEqual(before)
    expect((await request(app).get(`${api}/tickets/${id}/record`)).body.record.state).toBe('saved')
    // A new Intent is always welcome.
    expect((await request(app).post(`${api}/spec-intents`).send({ by: 'person', title: 'Another' })).status).toBe(201)
  })

  it('asks no reader about an Intent it cannot write', async () => {
    const id = (await request(app).post(`${api}/spec-intents`).send({ by: 'person', title: 'T', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] })).body.record.id
    ownership.away.set(`#${id}`, 'MacBook')
    expect((await request(app).post(`${api}/tickets/${id}/record/save`)).body.error).toBe('built-elsewhere')
    expect(runPureModel).not.toHaveBeenCalled()
  })

  it('has the other computers told as soon as a Spec moves', async () => {
    const id = await savedCard()
    ownership.asked = []
    await request(app).post(`${api}/tickets/${id}/record/discard`)
    expect(ownership.asked).toEqual(['publish'])
  })
})
