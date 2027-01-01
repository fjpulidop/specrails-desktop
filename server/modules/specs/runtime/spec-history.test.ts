import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { AGENT, HISTORY_LIMITS, PERSON, SPECRAILS } from '../domain/spec-history'
import { acceptCriteria, amend, proposeIntent, saveSpec, setRule, startBuilding, stopBuilding } from '../domain/spec-record'
import { createSpecHistory, moveSpecHistory, type SpecHistory } from './spec-history'
import { bindSpecHistory, specHistoryOf } from './spec-history-binding'
import { changeSpec, createIntentCard, type SpecRecordsEnv } from './spec-records'
import { purgeExpiredTickets, purgeTrashedTicket, restoreTicket, softDeleteTicket, trashPathFor } from './ticket-trash'
import { mutateStore, readStore, type Ticket } from './ticket-store'

let root: string, env: SpecRecordsEnv, db: DbInstance, history: SpecHistory, unbind: () => void, clock: number
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-history-'))
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  db = initDb(':memory:'); clock = Date.now()
  // Every line has a moment of its own.
  history = createSpecHistory({ db, projectHome: env.projectHome, ticketStorePath: () => env.ticketStorePath, now: () => new Date(clock += 1000) })
  unbind = bindSpecHistory(() => env.ticketStorePath, history)
})
afterEach(() => { unbind(); db.close(); fs.rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks() })

function card(fields: Partial<Ticket> = {}, by: Parameters<typeof mutateStore>[0] = PERSON): number {
  let id = 0
  mutateStore(by, env.ticketStorePath, store => {
    id = store.next_id++
    store.tickets[String(id)] = { id, title: 'Export invoices', description: 'As a file', status: 'todo', priority: 'medium', labels: [], assignee: null, prerequisites: [], metadata: {}, comments: [], origin_conversation_id: null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: `2026-01-0${id}T00:00:00.000Z`, updated_at: '2026-01-05T00:00:00.000Z', created_by: 'hub', source: 'hub', ...fields } as Ticket
  })
  return id
}
const edit = (id: number, change: (ticket: Ticket) => void, by: Parameters<typeof mutateStore>[0] = PERSON) => mutateStore(by, env.ticketStorePath, store => change(store.tickets[String(id)]!))
/** Newest first, as it is shown. */
const lines = (id: number) => history.view(id, { limit: 1000 })!.changes
const ops = (id: number) => lines(id).map(({ op }) => op)
const said = (id: number, line: number) => history.version(id, lines(id)[line]!.id)!.content
function intent(): number {
  const { id } = createIntentCard(AGENT, env, { title: 'Export invoices' }).record
  changeSpec(AGENT, env, id, (record, at) => proposeIntent(record, { problem: 'Nobody can export them.', outcome: 'They can.', criteria: [{ text: 'A file is written.' }, { text: 'It has every row.' }] }, 'agent', at))
  return id
}
function saved(): number {
  const id = intent()
  changeSpec(PERSON, env, id, (record, at) => acceptCriteria(record, undefined, at))
  changeSpec(PERSON, env, id, (record, at) => saveSpec({ ...record, readerSeen: { body: '', criteria: {}, fullAt: at }, marks: [] }, at))
  return id
}

describe('what is written of a card', () => {
  it('says who made it, what each change was, and what it said each time', () => {
    const id = card()
    edit(id, ticket => { ticket.priority = 'high'; ticket.labels = ['billing'] }, { actor: 'person', via: 'mcp' })
    edit(id, ticket => { ticket.title = 'Export every invoice' }, { actor: 'jira', via: 'app' })
    expect(lines(id)).toMatchObject([
      { op: 'edited', actor: 'jira', via: 'app', changed: ['title'], computer: null, kept: true, current: true },
      { op: 'edited', actor: 'person', via: 'mcp', changed: ['priority', 'labels'], current: false },
      { op: 'created', actor: 'person', via: 'app', changed: [], current: false },
    ])
    expect(history.version(id, lines(id)[1]!.id)).toMatchObject({ content: { title: 'Export invoices', priority: 'high', labels: ['billing'] }, before: { title: 'Export invoices', priority: 'medium' } })
    expect(history.view(id)!.unexplained).toBe(false)
  })

  it('writes nothing when nothing a person reads changed', () => {
    const id = card()
    edit(id, ticket => { ticket.execution_order = 3; ticket.updated_at = '2026-02-01T00:00:00.000Z'; ticket.comments = [{ id: 1 }] as never; ticket.status = 'in_progress' })
    expect(ops(id)).toEqual(['created'])
  })

  it('keeps how it was before the first change of one that was there already', () => {
    const id = card({}, null)
    expect(history.view(id)).toEqual({ changes: [], total: 0, older: 0, unexplained: false, next: null })
    edit(id, ticket => { ticket.description = 'As a spreadsheet' })
    expect(lines(id)).toMatchObject([{ op: 'edited', changed: ['description'] }, { op: 'baseline', actor: 'unknown', via: 'outside', at: '2026-01-05T00:00:00.000Z' }])
    expect(said(id, 1)).toMatchObject({ description: 'As a file' })
  })

  it('never says that somebody did what was done without telling it', () => {
    const id = card()
    edit(id, ticket => { ticket.title = 'Written by another program' }, null)
    expect(history.view(id)).toMatchObject({ unexplained: true, changes: [{ op: 'created', current: false }] })
    edit(id, ticket => { ticket.priority = 'low' })
    expect(lines(id)).toMatchObject([{ op: 'edited', actor: 'person', changed: ['priority'] }, { op: 'outside', actor: 'unknown', via: 'outside', changed: ['title'] }, { op: 'created' }])
    expect(said(id, 1).title).toBe('Written by another program')
    expect(history.view(id)!.unexplained).toBe(false)
  })

  it('is the history of that card, and not of another one that takes its number', () => {
    const id = card()
    edit(id, ticket => { ticket.title = 'Of the first one' })
    mutateStore(PERSON, env.ticketStorePath, store => { store.tickets[String(id)] = { ...store.tickets[String(id)]!, title: 'Another thing', created_at: '2026-03-01T00:00:00.000Z' } })
    expect(ops(id)).toEqual(['created'])
    expect(said(id, 0).title).toBe('Another thing')
  })

  it('goes on through the trash and out of it', () => {
    const id = card()
    softDeleteTicket(PERSON, env.ticketStorePath, id)
    expect(history.view(id)).toBeNull()
    restoreTicket({ actor: 'person', via: 'companion' }, env.ticketStorePath, id)
    expect(lines(id)).toMatchObject([{ op: 'restored', via: 'companion', kept: false }, { op: 'trashed' }, { op: 'created', current: true }])
  })

  it('goes with the card when it is deleted for good, by the person or by time', () => {
    const left = () => (db.prepare('SELECT COUNT(*) AS n FROM spec_changes').get() as { n: number }).n
    const one = card(), two = card()
    softDeleteTicket(PERSON, env.ticketStorePath, one); softDeleteTicket(PERSON, env.ticketStorePath, two, new Date('2026-01-10'))
    purgeTrashedTicket(env.ticketStorePath, one)
    expect(left()).toBe(2)
    purgeExpiredTickets(env.ticketStorePath)
    expect(left()).toBe(0)
  })

  it('stays when what the trash still has of a card is only a leftover', () => {
    const id = card()
    softDeleteTicket(PERSON, env.ticketStorePath, id)
    const trashed = JSON.parse(fs.readFileSync(trashPathFor(env.ticketStorePath), 'utf8')) as object
    restoreTicket(PERSON, env.ticketStorePath, id)
    fs.writeFileSync(trashPathFor(env.ticketStorePath), JSON.stringify(trashed))
    purgeTrashedTicket(env.ticketStorePath, id)
    expect(ops(id)).toEqual(['restored', 'trashed', 'created'])
  })

  it('goes on under another number', () => {
    const id = card()
    edit(id, ticket => { ticket.title = 'Before it moved' })
    mutateStore(null, env.ticketStorePath, store => { store.tickets['9'] = { ...store.tickets[String(id)]!, id: 9 }; delete store.tickets[String(id)] })
    moveSpecHistory(db, id, 9)
    expect(ops(9)).toEqual(['edited', 'created'])
    expect(history.view(9)!.unexplained).toBe(false)
  })

  it('does not get in the way of the change when it cannot be written', () => {
    const id = card(), told = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.exec('DROP TABLE spec_changes')
    edit(id, ticket => { ticket.title = 'It is written anyway' })
    expect(readStore(env.ticketStorePath).tickets[String(id)]!.title).toBe('It is written anyway')
    expect(told).toHaveBeenCalledOnce()
  })

  it('is of the project of that board only', () => {
    expect(specHistoryOf(path.join(root, 'other', 'local-tickets.json'))).toBeUndefined()
    unbind()
    expect(specHistoryOf(env.ticketStorePath)).toBeUndefined()
    expect(card()).toBe(1)
  })
})

describe('what is written of a Spec', () => {
  it('says how it was defined, saved, built and stopped, and by whom', () => {
    const id = saved()
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at))
    changeSpec(SPECRAILS, env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'Its time ran out.' }, at))
    expect(lines(id)).toMatchObject([
      { op: 'stopped', actor: 'specrails', ref: 'budget', changed: [], kept: false }, { op: 'started', actor: 'person', kept: false }, { op: 'saved', actor: 'person', kept: false },
      { op: 'edited', actor: 'agent', changed: ['problem', 'outcome', 'criteria'], kept: true, current: true }, { op: 'created', actor: 'agent' },
    ])
    expect(said(id, 3)).toEqual({ title: 'Export invoices', problem: 'Nobody can export them.', outcome: 'They can.', criteria: [{ id: 'C1', text: 'A file is written.', kind: 'checkable' }, { id: 'C2', text: 'It has every row.', kind: 'checkable' }] })
  })

  it('names the amendment and the rules that changed', () => {
    const id = saved()
    changeSpec(AGENT, env, id, (record, at) => amend(record, { change: 'added', text: 'It opens in a spreadsheet.', reason: 'Missing.', by: 'agent' }, 'live', at).record)
    expect(lines(id)[0]!.op).toBe('saved')
    changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'A CSV file is written.', reason: 'Precise.', by: 'person' }, 'live', at).record)
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'keepTheBar', false, at))
    expect(lines(id).slice(0, 2)).toMatchObject([{ op: 'rules', changed: ['keepTheBar'], kept: false }, { op: 'amended', ref: 'A2', changed: ['criteria'], kept: true }])
  })

  it('keeps the text of a card from before criteria when it becomes an Intent', () => {
    const id = card({ intent: { problem: 'P', outcome: 'O', successSignals: ['S'], affects: [], constraints: [], openQuestions: [] } }, null)
    changeSpec(AGENT, env, id, (record, at) => proposeIntent(record, { title: 'Export invoices as files' }, 'agent', at))
    expect(ops(id)).toEqual(['edited', 'baseline'])
    expect(said(id, 1)).toMatchObject({ description: 'As a file', priority: 'medium' })
    expect(said(id, 0)).toMatchObject({ title: 'Export invoices as files', problem: 'P', criteria: [{ id: 'C1', text: 'S', kind: 'checkable' }] })
    expect(said(id, 0)).not.toHaveProperty('description')
    expect(history.view(id)!.unexplained).toBe(false)
  })

  it('is one line when the card changes with it', () => {
    const id = saved(), before = lines(id).length
    changeSpec({ ...PERSON, op: 'brought_back', ref: 'x' }, env, id, (record, at) => amend(record, { change: 'retired', criterionId: 'C2', reason: 'Back.', by: 'person' }, 'live', at).record, ticket => { ticket.labels = ['billing'] })
    expect(lines(id)).toHaveLength(before + 1)
    expect(lines(id)[0]).toMatchObject({ op: 'brought_back', ref: 'x', changed: ['criteria', 'labels'] })
    expect(readStore(env.ticketStorePath).tickets[String(id)]!.labels).toEqual(['billing'])
  })
})

describe('how much is kept', () => {
  it('leaves out the oldest, never how it began, how it was saved or how it is', () => {
    const id = saved()
    for (let n = 0; n < HISTORY_LIMITS.entries + 20; n++) edit(id, ticket => { ticket.priority = n % 2 ? 'low' : 'high' })
    const kept = lines(id), view = history.view(id)!
    expect(kept).toHaveLength(HISTORY_LIMITS.entries)
    expect(view.older).toBe(23)
    expect(kept.at(-1)!.op).toBe('created')
    expect(kept.at(-2)!.op).toBe('saved')
    expect(kept[0]).toMatchObject({ op: 'edited', current: true })
    expect(view.unexplained).toBe(false)
  })

  it('is read in pages', () => {
    const id = card()
    for (const title of ['one', 'two', 'three']) edit(id, ticket => { ticket.title = title })
    const first = history.view(id, { limit: 3 })!
    expect([first.changes.length, first.total]).toEqual([3, 4])
    expect(history.view(id, { limit: 3, after: first.next! })).toMatchObject({ changes: [{ op: 'created' }], next: null })
  })
})

describe('what the person wants gone', () => {
  const SECRET = 'sk-live-not-a-real-one'
  const kept = (): string => (db.prepare('SELECT content FROM spec_changes WHERE content IS NOT NULL').all() as Array<{ content: Buffer }>).map(({ content }) => require('zlib').gunzipSync(content).toString()).join('\n')

  it('takes out what a version said, and every other one that said the same, and leaves the line', () => {
    const id = card()
    edit(id, ticket => { ticket.description = SECRET })
    edit(id, ticket => { ticket.description = 'As a file' })
    edit(id, ticket => { ticket.description = SECRET })
    edit(id, ticket => { ticket.description = 'Clean' })
    expect(kept()).toContain(SECRET)
    expect(history.forget(id, lines(id)[1]!.id)).toBe(true)
    expect(kept()).not.toContain(SECRET)
    expect(lines(id).map(({ forgotten, kept }) => [forgotten, kept])).toEqual([[undefined, true], [true, false], [undefined, true], [true, false], [undefined, true]])
    expect(history.version(id, lines(id)[1]!.id)).toBeNull()
    expect(history.version(id, lines(id)[0]!.id)).toMatchObject({ before: null })
    expect(history.forget(id, 'nothing')).toBe(false)
  })

  it('does not write it again when the Spec still said it', () => {
    const id = card({ description: SECRET })
    history.forget(id, lines(id)[0]!.id)
    edit(id, ticket => { ticket.description = 'Clean' })
    expect(kept()).not.toContain(SECRET)
    expect(ops(id)).toEqual(['edited', 'created'])
  })

  it('clears it all, says that it was cleared, and does not begin with what was cleared', () => {
    const id = card({ description: SECRET })
    edit(id, ticket => { ticket.title = 'Another' })
    expect(history.clear(id, PERSON)).toBe(true)
    expect(lines(id)).toMatchObject([{ op: 'cleared', actor: 'person', kept: false }])
    expect(history.view(id)).toMatchObject({ unexplained: false, older: 0 })
    edit(id, ticket => { ticket.description = 'Clean' })
    expect(ops(id)).toEqual(['edited', 'cleared'])
    expect(kept()).not.toContain(SECRET)
    expect(history.clear(99, PERSON)).toBe(false)
  })

  it('does not find again what the Spec said when it was cleared, whoever had written it there', () => {
    const id = card()
    edit(id, ticket => { ticket.description = SECRET }, null)
    history.clear(id, PERSON)
    expect(history.view(id)!.unexplained).toBe(false)
    edit(id, ticket => { ticket.description = 'Clean' })
    expect(ops(id)).toEqual(['edited', 'cleared'])
    expect(kept()).not.toContain(SECRET)
  })
})
