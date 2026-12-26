import fs from 'fs'
import os from 'os'
import path from 'path'
import { gzipSync } from 'zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import { AGENT, PERSON, SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'
import { acceptCriteria, amend, closeSpec, discardSpec, markDelivered, markProofsPassed, proposeIntent, registerProof, saveSpec, setRule, startBuilding, stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { createSpecHistory, type SpecHistory } from '../../specs/runtime/spec-history'
import { bindSpecHistory } from '../../specs/runtime/spec-history-binding'
import { changeIntentPart, defineIntent } from '../../specs/domain/intent-card'
import { changeSpec, createIntentCard, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { mutateStore, readStore, type Ticket } from '../../specs/runtime/ticket-store'
import { bringBack, bringBackPreview } from './bring-back-service'

let root: string, env: SpecRecordsEnv, db: DbInstance, history: SpecHistory, unbind: () => void, clock: number
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bring-back-'))
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  db = initDb(':memory:'); clock = Date.now()
  history = createSpecHistory({ db, projectHome: env.projectHome, ticketStorePath: () => env.ticketStorePath, now: () => new Date(clock += 1000) })
  unbind = bindSpecHistory(() => env.ticketStorePath, history)
})
afterEach(() => { unbind(); db.close(); fs.rmSync(root, { recursive: true, force: true }) })

const ticket = (id: number): Ticket => readStore(env.ticketStorePath).tickets[String(id)]!
const lines = (id: number) => history.view(id, { limit: 200 })!.changes
const change = (id: number, apply: (record: SpecRecord, at: string) => SpecRecord, by: ChangeAuthor = PERSON) => changeSpec(by, env, id, apply)
/** The person looks, and has back what they saw. */
const back = (id: number, version: string, asNew = false) => bringBack(PERSON, env, history, id, version, bringBackPreview(env, history, id, version, asNew).expect, asNew)
const refusal = (act: () => unknown): string => { try { act() } catch (error) { return (error as { code: string }).code } return 'nothing' }
function card(fields: Partial<Ticket> = {}): number {
  let id = 0
  mutateStore(PERSON, env.ticketStorePath, store => {
    id = store.next_id++
    store.tickets[String(id)] = { id, title: 'Export invoices', description: 'As a file', status: 'todo', priority: 'medium', labels: [], assignee: null, prerequisites: [], metadata: {}, comments: [], origin_conversation_id: null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: `2026-01-0${id}T00:00:00.000Z`, updated_at: '2026-01-05T00:00:00.000Z', created_by: 'hub', source: 'hub', ...fields } as Ticket
  })
  return id
}
function intent(): number {
  const { id } = createIntentCard(AGENT, env, { title: 'Export invoices' }).record
  change(id, (record, at) => proposeIntent(record, { problem: 'Nobody can export them.', outcome: 'They can.', criteria: [{ text: 'A file is written.' }, { text: 'It has every row.' }], constraints: ['No new library.'], openQuestions: [{ question: 'Which columns?', answer: 'All.' }] }, 'agent', at), AGENT)
  return id
}
function saved(): number {
  const id = intent()
  change(id, (record, at) => saveSpec({ ...acceptCriteria(record, undefined, at), readerSeen: { body: '', criteria: {}, fullAt: at }, marks: [] }, at))
  return id
}
/** The version that says what the Spec was first written as. */
const written = (id: number): string => lines(id).find(({ actor, kept }) => actor === 'agent' && kept)!.id

describe('an Intent', () => {
  it('is written whole again, with the criteria that are still there under their ids', () => {
    const id = intent(), first = written(id)
    change(id, (record, at) => proposeIntent(record, { title: 'Export all', problem: 'Other.', constraints: [], openQuestions: [], criteria: [{ id: 'C2', text: 'It has every single row.' }, { text: 'It is fast.' }] }, 'person', at))
    mutateStore(PERSON, env.ticketStorePath, store => { Object.assign(store.tickets[String(id)]!, { labels: ['billing'], priority: 'high', assignee: 'someone' }) })
    const preview = bringBackPreview(env, history, id, first)
    expect(preview).toMatchObject({ way: 'intent', stays: [], changes: ['title', 'problem', 'criteria', 'constraints', 'openQuestions', 'priority', 'labels', 'assignee'] })
    expect(preview).not.toHaveProperty('refused')
    back(id, first)
    const { record } = loadSpec(env, id)
    expect(record).toMatchObject({ state: 'intent', title: 'Export invoices', problem: 'Nobody can export them.', constraints: ['No new library.'], openQuestions: [{ question: 'Which columns?', answer: 'All.' }] })
    expect(record.criteria.map(({ id, text }) => [id, text])).toEqual([['C4', 'A file is written.'], ['C2', 'It has every row.']])
    expect(ticket(id)).toMatchObject({ title: 'Export invoices', priority: null, labels: [], assignee: null })
    expect(lines(id)[0]).toMatchObject({ op: 'brought_back', actor: 'person', via: 'app', ref: first })
    expect(history.now(id)!.definition).toEqual(preview.after)
  })

  it('has again what was decided, how it is shown and seen, and what to be careful with', () => {
    const id = intent()
    change(id, (record, at) => defineIntent(record, {
      keep: true, criteria: [{ id: 'C1', text: 'A file is written.', shown: 'A test' }], decisions: [{ text: 'With a header', reason: 'They open it in a sheet', otherwise: { text: 'Without a header', criteria: [{ text: 'The first line is a row.' }] } }, { text: 'It is a file', reason: 'It travels' }], seeing: 'Press Export', careful: ['Names of customers'],
    }, 'agent', at), AGENT)
    const first = lines(id)[0]!.id
    change(id, (record, at) => changeIntentPart(changeIntentPart(record, { decision: 'D1', turn: true }, at), { criterion: 'C1', shown: 'By hand' }, at))
    const turned = lines(id)[0]!.id
    change(id, (record, at) => defineIntent(record, { seeing: '', careful: [], decisions: [{ id: 'D1', text: 'Without a header', reason: 'r' }, { text: 'Another one', reason: 'r' }] }, 'agent', at), AGENT)
    const preview = bringBackPreview(env, history, id, first)
    expect(preview).toMatchObject({ way: 'intent', stays: [], changes: ['criteria', 'decisions', 'seeing', 'careful'] })
    back(id, first)
    expect(loadSpec(env, id).record).toMatchObject({
      seeing: 'Press Export', careful: ['Names of customers'], criteria: [{ id: 'C1', shown: 'A test' }, { id: 'C2' }],
      // The one that is still there is that one, with its other way.
      decisions: [{ id: 'D1', text: 'With a header', by: 'agent', otherwise: { text: 'Without a header' } }, { text: 'It is a file', reason: 'It travels', by: 'person' }],
    })
    expect(loadSpec(env, id).record.criteria).toHaveLength(2)
    expect(bringBackPreview(env, history, id, turned)).toMatchObject({ stays: [], changes: ['criteria', 'decisions'] })
    back(id, turned)
    expect(loadSpec(env, id).record).toMatchObject({ decisions: [{ id: 'D1', text: 'Without a header', by: 'person', turned: { text: 'With a header' } }, { text: 'It is a file' }], criteria: [{ shown: 'By hand' }, {}, { text: 'The first line is a row.' }] })
    // Out of it, a new one: what the person said without a reason has one.
    const made = back(id, turned, true).record!
    expect(made).toMatchObject({ seeing: 'Press Export', decisions: [{ id: 'D1', text: 'Without a header', reason: expect.stringMatching(/^Back to the version of /) }, { text: 'It is a file', reason: 'It travels' }] })
  })

  it('has to be read again by the fresh reader before it is saved', () => {
    const id = intent(), first = written(id)
    change(id, (record, at) => proposeIntent({ ...record, readerSeen: { body: 'read', criteria: {}, fullAt: at } }, { problem: 'Other.' }, 'person', at))
    const seen = loadSpec(env, id).record.readerSeen
    back(id, first)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'intent', readerSeen: seen, problem: 'Nobody can export them.' })
  })

  it('goes back to the card it was: its text is its problem', () => {
    const id = card()
    change(id, (record, at) => proposeIntent(record, { problem: 'Clear.', outcome: 'Done.', criteria: [{ text: 'One.' }] }, 'agent', at), AGENT)
    const first = lines(id).at(-1)!.id
    expect(bringBackPreview(env, history, id, first)).toMatchObject({ way: 'intent', stays: ['description', 'problem'], after: { problem: 'As a file' } })
    back(id, first)
    expect(loadSpec(env, id).record).toMatchObject({ problem: 'As a file', outcome: '', criteria: [] })
  })

  it('names only the repositories the project has', () => {
    const id = intent()
    change(id, (record, at) => proposeIntent(record, { repositoryIds: ['api', 'gone'] }, 'person', at))
    const both = lines(id)[0]!.id
    change(id, (record, at) => proposeIntent(record, { repositoryIds: ['web'] }, 'person', at))
    env.repositories = () => [{ id: 'api', name: 'api' }, { id: 'web', name: 'web' }]
    expect(bringBackPreview(env, history, id, both)).toMatchObject({ changes: ['repositories'], stays: ['repositories'], after: { repositories: ['api'] } })
    back(id, both)
    expect([loadSpec(env, id).record.repositoryIds, ticket(id).repositoryIds]).toEqual([['api'], ['api']])
  })
})

describe('a saved Spec', () => {
  it('changes only in its criteria, by amendments of the person', () => {
    const id = saved(), first = written(id)
    change(id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'A CSV file is written.', reason: 'r', by: 'person' }, 'live', at).record)
    change(id, (record, at) => amend(record, { change: 'added', text: 'It is fast.', reason: 'r', by: 'person' }, 'live', at).record)
    change(id, (record, at) => amend(record, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'person' }, 'live', at).record)
    change(id, (record, at) => setRule(record, 'keepTheBar', false, at))
    mutateStore(PERSON, env.ticketStorePath, store => { store.tickets[String(id)]!.priority = 'high' })
    const before = loadSpec(env, id).record
    expect(bringBackPreview(env, history, id, first)).toMatchObject({ way: 'amendments', changes: ['criteria'], stays: ['priority'] })
    back(id, first)
    const { record } = loadSpec(env, id)
    expect(record.criteria.filter(({ retiredBy }) => !retiredBy).map(({ id, text }) => [id, text])).toEqual([['C1', 'A file is written.'], ['C4', 'It has every row.']])
    expect(record.amendments.slice(3)).toMatchObject([{ change: 'changed', by: 'person', state: 'applied' }, { change: 'added' }, { change: 'retired', criterionId: 'C3' }])
    expect(record.amendments.at(-1)!.reason).toMatch(/^Back to the version of 20\d\d-/)
    expect(record).toMatchObject({ state: 'saved', rules: before.rules, title: before.title, decisions: before.decisions })
    expect(ticket(id).priority).toBe('high')
    expect(lines(id)[0]).toMatchObject({ op: 'brought_back', ref: first, changed: ['criteria'] })
  })

  it('is refused while it is built, because whoever builds it would not hear of it', () => {
    const id = saved(), first = written(id)
    change(id, (record, at) => amend(record, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'person' }, 'live', at).record)
    change(id, (record, at) => startBuilding(record, 'alone', at, 'conv-1'))
    expect(bringBackPreview(env, history, id, first).refused).toMatchObject({ code: 'being-built' })
    expect(refusal(() => back(id, first))).toBe('being-built')
    expect(loadSpec(env, id).record.criteria.filter(({ retiredBy }) => !retiredBy)).toHaveLength(1)
  })

  it('keeps the proofs of what did not change, and has its builder told again', () => {
    const id = saved(), first = written(id), session = path.join(specRecordDir(env.projectHome, id), 'build-session.json')
    change(id, (record, at) => startBuilding(record, 'live', at, 'conv-1'))
    change(id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'A CSV file is written.', reason: 'r', by: 'person' }, 'live', at).record)
    const command = { repositoryId: 'r', command: 'npm', args: ['test'] }
    change(id, (record, at) => markProofsPassed(['C1', 'C2'].reduce((now, criterionId) => registerProof(now, { criterionId, kind: 'test', command }, at), record), ['C1', 'C2'], 'work', at))
    change(id, (record, at) => stopBuilding(record, { rule: 'person', reason: 'Later.' }, at))
    fs.writeFileSync(session, JSON.stringify({ generation: 2, conversationId: 'conv-1', briefed: true, modeTold: 'live' }))
    back(id, first)
    const { record } = loadSpec(env, id)
    expect(record).toMatchObject({ state: 'stopped', stop: { reason: 'Later.' } })
    expect(record.proofs.map(({ criterionId, passedOn }) => [criterionId, passedOn])).toEqual([['C1', undefined], ['C2', 'work']])
    expect(JSON.parse(fs.readFileSync(session, 'utf8'))).toEqual({ generation: 2, conversationId: 'conv-1' })
  })

  it('stays delivered when it was', () => {
    const id = saved(), first = written(id)
    change(id, (record, at) => amend(record, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'person' }, 'live', at).record)
    change(id, (record, at) => markDelivered(startBuilding(record, 'live', at), { prUrl: 'https://example.com/pull/1' }, at))
    const { delivery } = loadSpec(env, id).record
    back(id, first)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'delivered', delivery })
  })

  it('cannot go back to when it had no criteria, but a new Intent can come out of it', () => {
    const id = saved(), created = lines(id).at(-1)!.id
    expect(bringBackPreview(env, history, id, created).refused).toMatchObject({ code: 'nothing-to-bring-back' })
    expect(refusal(() => back(id, created))).toBe('nothing-to-bring-back')
    expect(back(id, created, true)).toMatchObject({ way: 'new', ticket: { id: id + 1, status: 'draft' } })
  })
})

describe('a card without a Spec', () => {
  it('says the same as now while nothing changed, in whatever order it was written', () => {
    const id = card({ intent: { problem: 'Nobody can.', outcome: 'They can.', hypothesis: 'It is used.', successSignals: [], affects: [], constraints: [], openQuestions: [] } })
    expect(bringBackPreview(env, history, id, lines(id)[0]!.id)).toMatchObject({ differs: [], refused: { code: 'nothing-to-bring-back' } })
    mutateStore(PERSON, env.ticketStorePath, store => { store.tickets[String(id)]!.title = 'Other' })
    expect(bringBackPreview(env, history, id, lines(id)[1]!.id, true)).toMatchObject({ way: 'new', differs: ['title'] })
  })

  it('is edited, and stays without one', () => {
    const id = card({ labels: ['a'], assignee: 'me', nonGoals: ['Nothing else.'] }), first = lines(id)[0]!.id
    mutateStore(PERSON, env.ticketStorePath, store => { Object.assign(store.tickets[String(id)]!, { title: 'Other', description: 'Other text', priority: 'low', labels: [], assignee: null, nonGoals: undefined, status: 'in_progress' }) })
    expect(back(id, first)).toMatchObject({ way: 'card', changes: ['title', 'description', 'priority', 'labels', 'assignee', 'nonGoals'] })
    expect(ticket(id)).toMatchObject({ title: 'Export invoices', description: 'As a file', priority: 'medium', labels: ['a'], assignee: 'me', nonGoals: ['Nothing else.'], status: 'in_progress' })
    expect(loadSpec(env, id).persisted).toBe(false)
    expect(lines(id)[0]).toMatchObject({ op: 'brought_back', ref: first })
  })
})

describe('a Spec that is over', () => {
  it.each([['closed', closeSpec], ['discarded', discardSpec]] as const)('stays %s: a new Intent comes out of the version', (state, end) => {
    const id = saved(), first = written(id)
    if (state === 'closed') change(id, (record, at) => markDelivered(startBuilding(record, 'live', at), {}, at))
    change(id, end)
    const before = loadSpec(env, id).record
    expect(bringBackPreview(env, history, id, first)).toMatchObject({ way: 'new', changes: ['title', 'problem', 'outcome', 'criteria', 'constraints', 'openQuestions'], stays: [] })
    const made = back(id, first)
    expect(made.record).toMatchObject({ id: id + 1, state: 'intent', title: 'Export invoices', problem: 'Nobody can export them.', criteria: [{ id: 'C1', accepted: true }, { id: 'C2' }], decisions: [], amendments: [], proofs: [] })
    expect(loadSpec(env, id).record).toEqual(before)
    expect(lines(id + 1).map(({ op, actor }) => [op, actor])).toEqual([['brought_back', 'person'], ['created', 'person']])
  })
})

describe('it is not done', () => {
  it('when the Spec changed after the person looked, or moved on', () => {
    const id = intent(), first = written(id)
    change(id, (record, at) => proposeIntent(record, { problem: 'Second.' }, 'person', at))
    const { expect: mark } = bringBackPreview(env, history, id, first)
    change(id, (record, at) => proposeIntent(record, { problem: 'Third.' }, 'agent', at), AGENT)
    expect(refusal(() => bringBack(PERSON, env, history, id, first, mark))).toBe('changed-since')
    expect(loadSpec(env, id).record.problem).toBe('Third.')
    const again = bringBackPreview(env, history, id, first).expect
    change(id, (record, at) => saveSpec({ ...acceptCriteria(record, undefined, at), readerSeen: { body: '', criteria: {}, fullAt: at }, marks: [] }, at))
    expect(refusal(() => bringBack(PERSON, env, history, id, first, again))).toBe('changed-since')
  })

  it('when the computer that told that version says something else in its place since the person looked', () => {
    const id = card(), UID = '11111111-1111-4111-8111-111111111111', THEIRS = '22222222-2222-4222-8222-222222222222', line = '44444444-4444-4444-8444-444444444444', names = { sharedOf: (id: string) => id, localOf: (id: string) => id, standing: () => '', text: (_: number, text: string) => text }
    history.documents({ key: '33333333-3333-4333-8333-333333333333', name: 'Mac' }, names, [{ id, createdAt: ticket(id).created_at, uid: UID }], () => [])
    const tell = (description: string) => history.take({ uid: UID, computer: THEIRS }, null, { computer: THEIRS, name: 'PC', older: 0, forgotten: [], cleared: {}, entries: gzipSync(JSON.stringify([{ id: line, at: '2026-12-22T10:00:01.000Z', actor: 'person', via: 'app', op: 'edited', changed: ['description'], content: { title: 'Export invoices', description } }])).toString('base64') }, names)
    tell('What the person read'); const { expect: seen, version } = bringBackPreview(env, history, id, line)
    tell('Something else')
    expect(version.description).toBe('What the person read')
    expect(refusal(() => bringBack(PERSON, env, history, id, line, seen))).toBe('changed-since')
    expect(ticket(id).description).toBe('As a file')
  })

  it('by anybody but the person', () => {
    const id = intent(), first = written(id)
    change(id, (record, at) => proposeIntent(record, { problem: 'Second.' }, 'person', at))
    const { expect: mark } = bringBackPreview(env, history, id, first)
    for (const by of [AGENT, SPECRAILS, { actor: 'person', via: 'order' } as const]) expect(refusal(() => bringBack(by, env, history, id, first, mark))).toBe('person-only')
    expect(bringBack({ actor: 'person', via: 'mcp' }, env, history, id, first, mark).way).toBe('intent')
  })

  it('while another computer has the Spec', () => {
    const id = intent(), first = written(id), ownership = new FakeOwnership()
    change(id, (record, at) => proposeIntent(record, { problem: 'Second.' }, 'person', at))
    ownership.away.set(`#${id}`, 'Studio')
    env.ownership = ownership
    expect(bringBackPreview(env, history, id, first).changes).toEqual(['problem'])
    expect(refusal(() => back(id, first))).toBe('built-elsewhere')
  })

  it('when it says that already, is not kept or was forgotten', () => {
    const id = intent(), first = written(id)
    expect(bringBackPreview(env, history, id, first).refused).toMatchObject({ code: 'nothing-to-bring-back' })
    expect(refusal(() => back(id, 'nothing'))).toBe('unknown-version')
    change(id, (record, at) => proposeIntent(record, { problem: 'Second.' }, 'person', at))
    history.forget(id, first)
    expect(refusal(() => back(id, first))).toBe('unknown-version')
  })
})
