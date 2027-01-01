import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type SpecModelCall, changeSpec, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { proposeIntent } from '../../specs/domain/spec-record'
import { readStore } from '../../specs/runtime/ticket-store'
import { HarnessFailure, checkIntent, intentUnread, missionOf, presentIntent, whyUnread, type ReaderDeps } from './intent-service'
import { createChain } from './chain-service'
import { sketchOf } from './intent-sketch'
import type { BuildEnv } from './build-service'
import type { PureModelRequest, PureModelResult } from './pure-model'
import { PERSON } from '../../specs/domain/spec-history'
import { roomForQuestions } from './plan-questions'

let root: string
let env: SpecRecordsEnv
let asked: PureModelRequest[]
let answers: Array<string | Error>
const usage = { model: 'm', provider: 'claude', costUsd: 0.01, costEstimated: false, tokensIn: 100, tokensOut: 20, durationMs: 5 }
const deps = (): ReaderDeps => ({ projectId: 'p1', project: { slug: 'proj', path: root }, provider: 'claude', model: 'sonnet',
  runModel: vi.fn(async (request: PureModelRequest): Promise<PureModelResult> => { asked.push(request); const next = answers.shift() ?? '{"marks":[]}'; if (next instanceof Error) throw next; return { ...usage, text: next } }) })
const INTENT = { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.', criteria: [{ text: 'There is an Export button.' }, { text: 'It works well with many customers.' }] }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  asked = []; answers = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('defining a Spec', () => {
  it('opens a card for the Intent of a conversation, and corrects that same Intent afterwards', () => {
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    expect(first).toMatchObject({ created: true, record: { state: 'intent', conversationId: 'conv-1', title: 'Export customers' }, missing: ['The person has not accepted C1, C2.'] })
    const card = readStore(env.ticketStorePath).tickets[String(first.record.id)]!
    expect(card).toMatchObject({ status: 'draft', title: 'Export customers', origin_conversation_id: 'conv-1' })
    expect(card.description).toContain('- C1: There is an Export button.')
    const second = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { constraints: ['No new dependency.'] }, 'agent')
    expect(second).toMatchObject({ created: false, record: { id: first.record.id, constraints: ['No new dependency.'] } })
    // Another conversation defines its own.
    expect(presentIntent(PERSON, env, { conversationId: 'conv-2' }, INTENT, 'agent').record.id).not.toBe(first.record.id)
  })

  it('is written also when a decision comes as theirs before they have it in front, without the reason it needs then', () => {
    const asked = { decisions: [{ text: 'It can be turned off.', asked: true }] }, said = { text: 'And let me turn it off.', at: '2026-12-22T10:00:00.000Z' }
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { ...INTENT, ...asked }, 'agent', { said })
    expect(first).toMatchObject({ created: true, waits: false, left: ['The decision "It can be turned off." needs its reason. Send it again with keep: true.'], record: { criteria: [{ id: 'C1' }, { id: 'C2' }], decisions: [] } })
    expect(presentIntent(PERSON, env, { conversationId: 'conv-1' }, { keep: true, ...asked }, 'agent', { said })).toMatchObject({ left: [], record: { decisions: [{ by: 'person', said }] } })
  })

  it('names the repositories its work changes in a project with several, by name', () => {
    env = { ...env, repositories: () => [{ id: 'repo-desktop', name: 'specrails-desktop' }, { id: 'repo-web', name: 'specrails-web' }] }
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    expect(first.missing).toContain('It does not say which repositories it changes: name them in repositories (specrails-desktop, specrails-web).')
    // By name, in any case, or by id; each once.
    const named = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['Specrails-Web', 'repo-desktop', 'specrails-web'] }, 'agent')
    expect(named.record.repositoryIds).toEqual(['repo-web', 'repo-desktop'])
    expect(named.missing.join(' ')).not.toContain('repositories')
    // A name the project does not have: an agent keeps the rest of what it sent and is told, and a person is refused.
    const wrong = 'This project has no repository "specrails-companion" to build in: specrails-desktop, specrails-web.'
    const again = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['specrails-companion'], outcome: 'The list goes out as CSV.' }, 'agent')
    expect(again).toMatchObject({ left: [wrong], record: { repositoryIds: ['repo-web', 'repo-desktop'], outcome: 'The list goes out as CSV.' } })
    expect(() => presentIntent(PERSON, env, { id: first.record.id }, { repositories: ['specrails-companion'] }, 'person')).toThrow(wrong)
  })

  it('has nothing to name in a project with one repository, and still says when a name is not there', () => {
    env = { ...env, repositories: () => [{ id: 'repo-shop', name: 'shop' }] }
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    const named = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['shop'] }, 'agent')
    expect(named.record).toEqual({ ...first.record, updatedAt: expect.any(String) })
    expect(presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['store'] }, 'agent').left).toEqual(['This project has no repository "store" to build in: shop.'])
  })

  it('keeps the page that shows it beside its record, until it is drawn again or taken out', () => {
    const page = (id: number) => sketchOf(env.projectHome, loadSpec(env, id).record)
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { ...INTENT, sketch: { html: '<button>Export</button>', note: 'Beside the search' } }, 'agent')
    expect(record.sketch).toEqual({ hash: expect.any(String), at: expect.any(String), note: 'Beside the search' })
    expect(page(record.id)).toEqual({ html: expect.stringContaining('<button>Export</button>'), note: 'Beside the search', hash: record.sketch!.hash })
    // One that cannot be kept costs only itself, and the one there was stays.
    const wrong = presentIntent(PERSON, env, { id: record.id }, { seeing: 'Open the list.', sketch: '<script>go()</script>' }, 'agent')
    expect(wrong).toMatchObject({ left: [expect.stringMatching(/^The sketch was not kept: it has a script .* Send it again with keep: true\.$/)], record: { seeing: 'Open the list.', sketch: record.sketch } })
    expect(() => presentIntent(PERSON, env, { id: record.id }, { sketch: '<script>go()</script>' }, 'person')).toThrow(expect.objectContaining({ code: 'invalid-sketch' }))
    const again = presentIntent(PERSON, env, { id: record.id }, { sketch: '<a href="#">Export</a>' }, 'agent').record
    expect(again.sketch!.hash).not.toBe(record.sketch!.hash)
    expect(page(record.id)!.html).toContain('<a href="#">Export</a>')
    // Nor does a change that is refused leave its page behind.
    changeSpec(PERSON, env, record.id, current => ({ ...current, state: 'saved' }))
    expect(() => presentIntent(PERSON, env, { id: record.id }, { sketch: '<p>Late</p>' }, 'agent')).toThrow(expect.objectContaining({ code: 'not-an-intent' }))
    expect(page(record.id)!.html).not.toContain('Late')
    changeSpec(PERSON, env, record.id, current => ({ ...current, state: 'intent' }))
    expect(presentIntent(PERSON, env, { id: record.id }, { sketch: null }, 'agent').record).not.toHaveProperty('sketch')
    expect(page(record.id)).toBeUndefined()
  })

  it('takes from an agent all that is right, and says what was left out and whether it is waited for', () => {
    const sent = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { ...INTENT, criteria: ['There is an Export button.', { text: 'x'.repeat(700) }] as never, found: { places: [{ path: '/work/shop/src/export.ts:12', why: 'builds the rows' }, { path: 'src/gone.ts', why: '' }] } }, 'agent', { place: written => written.includes('export.ts') ? { path: 'src/export.ts' } : undefined })
    expect(sent.record).toMatchObject({ title: 'Export customers', criteria: [{ id: 'C1', text: 'There is an Export button.' }], found: { places: [{ path: 'src/export.ts', why: 'builds the rows' }] } })
    expect(sent.waits).toBe(true)
    expect(sent.left.join('\n')).toMatch(/has 700 characters[\s\S]*src\/gone\.ts is not in the project/)
  })

  it('shares between the steps of a plan the questions that may wait, and knows whose mission each step is of', () => {
    const asks = (title: string, count: number) => presentIntent(PERSON, env, title === 'One' ? { conversationId: 'conv-1' } : {}, { ...INTENT, title, openQuestions: Array.from({ length: count }, (_, index) => ({ question: `${title} ${index}?` })) }, 'agent').record
    const one = asks('One', 2), two = asks('Two', 0)
    createChain(env as BuildEnv, { name: 'Plan', specs: [one.id, two.id], conversationId: 'conv-1' })
    expect([roomForQuestions(env, one.id), roomForQuestions(env, two.id)]).toEqual([3, 1])
    expect([missionOf(env, one), missionOf(env, two)]).toEqual(['conv-1', 'conv-1'])
    // Only what is left for the step waits for them, and its agent is told what became of the rest.
    const more = presentIntent(PERSON, env, { id: two.id }, { openQuestions: [{ question: 'First?' }, { question: 'Second?' }] }, 'agent')
    expect(more.record.openQuestions).toEqual([{ question: 'First?' }, { question: 'Second?', delegated: true }])
    expect(more.left).toEqual(['3 questions is the most that wait for them in the whole plan. "Second?": left to whoever builds it.'])
  })

  it('is not read while there is not enough to read, and costs nothing then', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export customers', problem: 'P' }, 'agent')
    const standing = await checkIntent(env, record.id, deps())
    expect(standing).toMatchObject({ read: false, marks: [] })
    expect(standing.missing).toContain('It has no acceptance criterion: at least one is needed.')
    expect(asked).toEqual([])
  })

  it('is read once in full, then only where it changed, and never again when nothing did', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = ['{"marks":[{"about":"criterion","criterion":"C2","text":"\\"works well\\" cannot be observed.","suggestion":"With more customers than fit in a page, all of them are in the file."}]}']
    const first = await checkIntent(env, record.id, deps())
    expect(first).toMatchObject({ read: true, usage, marks: [{ id: 'M1', criterionId: 'C2', state: 'open' }] })
    expect(asked[0]).toMatchObject({ label: 'Intent reader', provider: 'claude', model: 'sonnet', effort: 'low' })
    expect(asked[0]!.userPrompt).not.toContain('read before')
    expect((await checkIntent(env, record.id, deps())).read).toBe(false)
    expect(asked).toHaveLength(1)
    // What the screen tells the person: nothing is left unread, until something changes.
    expect(intentUnread(record)).toBe(true)
    expect(intentUnread(first.record)).toBe(false)
    // It is put as was suggested: only that criterion goes back to the reader.
    const reworded = changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { criteria: [{ id: 'C1', text: current.criteria[0]!.text }, { id: 'C2', text: 'With more customers than fit in a page, all of them are in the file.' }] }, 'person', at))
    expect(intentUnread(reworded.record)).toBe(true)
    const second = await checkIntent(env, record.id, deps())
    expect(second).toMatchObject({ read: true, marks: [] })
    expect(asked[1]!.userPrompt).toMatch(/Judge only the criteria C2\./)
  })

  it('leaves to the person the recommended answer that was only a guess', async () => {
    const asks = [{ question: 'Who can export?', options: [{ text: 'Only the owner', recommended: true }, { text: 'Everybody' }] }, { question: 'Which separator?', options: [{ text: 'Semicolon', recommended: true }, { text: 'Comma' }] }]
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { ...INTENT, openQuestions: asks }, 'agent')
    answers = [JSON.stringify({ marks: [], taken: [{ question: 'Q1', words: '', project: '', most: false }, { question: 'Q2', words: 'we open it with Excel in Spanish', project: '', most: false }] })]
    const read = await checkIntent(env, record.id, deps())
    expect(read.record.openQuestions.map(item => item.options!.map(option => option.recommended === true))).toEqual([[false, false], [true, false]])
    // It was read with what stayed: nothing is left to read because of it.
    expect(intentUnread(read.record)).toBe(false)
  })

  it('tries the reader once more, and then says it is Specrails that failed', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = [new Error('provider exploded'), '{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
    expect(asked).toHaveLength(2)
    changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { outcome: 'The list can be exported as a CSV file.' }, 'person', at))
    answers = ['Looks good to me!', new Error('again')]
    const failure = await checkIntent(env, record.id, deps()).catch(error => error)
    expect(failure).toBeInstanceOf(HarnessFailure)
    expect(String(failure.message)).toMatch(/could not be read/)
    // Nothing was recorded as read: the next check asks again.
    answers = ['{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
  })

  it.each([
    ['there is no connection', new Error("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"), 'network', 1],
    ['its usage limit is used up', new Error("You've hit your session limit · resets 3am (Europe/Madrid)"), 'quota', 1],
    ['it asks for a session', new Error('Failed to authenticate. Run `claude auth login` to sign in again'), 'signin', 1],
    ['its service fails', new Error('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), 'provider', 2],
    ['it does not answer in time', Object.assign(new Error('Intent reader timed out after 120000 ms'), { timedOut: true }), 'provider', 2],
    ['nobody knows why', new Error('provider exploded'), undefined, 2],
  ] as const)('says why it was not read when %s, and asks again at once only when that can change something', async (_when, error, why, times) => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = [error, error]
    const failure = await checkIntent(env, record.id, deps()).catch(caught => caught)
    expect(failure).toBeInstanceOf(HarnessFailure)
    expect([whyUnread(failure), asked.length]).toEqual([[`The Intent could not be read: ${error.message}`, why], times])
    expect(failure.needs).toEqual(why && { of: 'claude', why, said: error.message })
  })

  it('tells the accounts of every call the reader made, the ones that did not answer as asked included', async () => {
    const calls: SpecModelCall[] = []
    env = { ...env, noteModelCall: call => { calls.push(call) } }
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = ['Looks good to me!', '{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
    expect(calls.map(call => [call.kind, call.specId, call.conversationId, call.provider, call.costUsd, call.tokensIn, call.ok])).toEqual([['reader', record.id, 'conv-1', 'claude', 0.01, 100, false], ['reader', record.id, 'conv-1', 'claude', 0.01, 100, true]])
    // Keeping the accounts never stops a reading.
    env = { ...env, noteModelCall: () => { throw new Error('ledger is locked') } }
    changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { outcome: 'The list can be exported as a CSV file.' }, 'person', at))
    answers = ['{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
  })
})
