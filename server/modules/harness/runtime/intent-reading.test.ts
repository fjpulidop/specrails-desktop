import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { changeIntentPart, intentView, type DefineInput, type IntentStage } from '../../specs/domain/intent-card'
import { acceptCriteria, dismissMark, openMarks, type SpecRecord } from '../../specs/domain/spec-record'
import { PERSON } from '../../specs/domain/spec-history'
import { changeSpec, loadSpec, specHash } from '../../specs/runtime/spec-records'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { mutateStore, readStore } from '../../specs/runtime/ticket-store'
import type { BuildEnv } from './build-service'
import { setDefiningHost } from './harness-hosts'
import { afterTheirHand, askAgent, readNow, readPresented, saveIntent, turnEnded, type PresentedBy, type PresentedReading, type ReadingPorts } from './intent-reading'
import { presentIntent, type PresentFacts, type ReaderDeps } from './intent-service'
import { shownIntent } from './intent-shown'

const usage = { model: 'm', provider: 'claude', costUsd: 0.01, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }
const SEPARATOR = 'Which separator?'
const INTENT: DefineInput = {
  title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.', found: { today: 'It cannot be exported.' },
  criteria: [{ text: 'The file has a row for each customer.' }, { text: 'With no customers it only has the header.' }],
  openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma', recommended: true }, { text: 'Tab' }] }],
}
const about = (criterion: string, text = 'It cannot be told.', suggestion = 'Something that can.'): object => ({ about: 'criterion', criterion, text, suggestion })
const asks = (text: string, who: string): object => ({ about: 'question', text, who })

let root: string, env: BuildEnv
/** What the reader says each time it is asked, and how long it takes. */
let answers: Array<object[] | Error>, takes: number, reads: string[]
/** The mission: whether its agent is at work, what it was told, and when the person last wrote. */
let mission: { busy: boolean; told: string[]; wroteAt: number; closed: boolean }
const seconds = (count: number): Promise<unknown> => vi.advanceTimersByTimeAsync(count * 1000)
const deps = (): ReaderDeps => ({ projectId: 'p', project: { slug: 'p', path: root }, provider: 'claude', model: 'm', runModel: async request => {
  reads.push(request.userPrompt)
  const answer = answers.shift() ?? []
  await new Promise(resolve => setTimeout(resolve, takes))
  if (answer instanceof Error) throw answer
  return { ...usage, text: JSON.stringify({ marks: answer }) }
} })
const ports: ReadingPorts = { readerOf: deps, onStep: () => undefined }
const now = (id: number): SpecRecord => loadSpec(env, id).record
const stage = (id: number): IntentStage => intentView(shownIntent(env, now(id)), specHash).stage
async function present(input: DefineInput, id?: number, by: Partial<PresentedBy> = {}, facts: PresentFacts = {}): Promise<PresentedReading & { id: number }> {
  const { record, waits } = presentIntent(PERSON, env, id ? { id } : { conversationId: 'c' }, input, 'agent', facts)
  const reading = readPresented(env, record.id, ports, { conversationId: 'c', hasCode: true, waits, ...by })
  await seconds(by.until === undefined ? 5 : 45)
  return { ...await reading, id: record.id }
}
/** The person changes one part of it on the card. */
function hand(id: number, change: object): void {
  const before = now(id), { record } = changeSpec(PERSON, env, id, (current, at) => changeIntentPart(current, change, at))
  afterTheirHand(env, before, record, ports)
}
async function turnEnds(): Promise<void> { mission.busy = false; turnEnded('c'); await seconds(2) }

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00.000Z') })
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-reading-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  answers = []; takes = 1000; reads = []
  mission = { busy: true, told: [], wroteAt: 0, closed: false }
  setDefiningHost({
    busy: () => mission.busy, takesMessages: () => !mission.closed, isWaiting: () => false, wroteSince: (_conversation, ms) => mission.wroteAt > ms,
    tell: async (_conversation, text) => { mission.told.push(text); mission.busy = true; return true },
  })
})
afterEach(async () => { await seconds(300); setDefiningHost(null); vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }) })

describe('an Intent that its agent presents', () => {
  it('is read in that same call, and what the agent settles is looked at once more', async () => {
    answers = [[about('C1')], []]
    const first = await present(INTENT)
    expect(first).toMatchObject({ next: 'settle', marks: [{ id: 'M1', criterionId: 'C1' }], read: true })
    expect(stage(first.id)).toBe('checking')
    const second = await present({ keep: true, criteria: [{ id: 'C1', text: 'The file has a row for each customer of the list.', answers: ['M1'] }] }, first.id)
    expect(second).toMatchObject({ next: 'done', marks: [] })
    expect(reads).toHaveLength(2)
    expect(reads[1]).toContain('Judge only the criteria C1.')
    expect(stage(first.id)).toBe('ready')
  })
  it('is not looked at a third time: what it rewords last is said to be reworded after the last look', async () => {
    answers = [[about('C1')], [about('C1', 'Still not.')], [about('C1', 'Never read.')]]
    const { id } = await present(INTENT)
    expect((await present({ keep: true, criteria: [{ id: 'C1', text: 'Each customer is there.', answers: ['M1'] }] }, id)).next).toBe('settle')
    expect((await present({ keep: true, criteria: [{ id: 'C1', text: 'Each customer is in the file.', answers: ['M2'] }] }, id)).next).toBe('done')
    expect(reads).toHaveLength(2)
    expect(now(id).reading).toMatchObject({ state: 'done', round: 2, after: { criteria: ['C1'] } })
  })
  it('is looked at once when the change is small', async () => {
    answers = [[about('C1')]]
    const { id } = await present({ ...INTENT, small: true })
    expect((await present({ keep: true, criteria: [{ id: 'C1', text: 'Each customer is in the file.', answers: ['M1'] }] }, id)).next).toBe('done')
    expect(reads).toHaveLength(1)
    expect(stage(id)).toBe('ready')
  })
  it('is looked at once, and only for what it brought, when they asked for it in passing', async () => {
    const { id } = await present(INTENT)
    await turnEnds()
    mission.wroteAt = Date.now()
    await seconds(1)
    answers = [[about('C1'), about('C3'), asks('Which folder?', 'builder')]]
    const said = { text: 'Yes, but only the active ones, and in bold', at: new Date().toISOString(), messageId: '12' }, front = { said, record: now(id) }
    const asked = await present({ keep: true, criteria: [{ id: 'C1', text: 'The file has a row for each active customer.' }, { text: 'The header is in bold.' }] }, id, {}, { said, front })
    expect(asked.marks.map(mark => mark.criterionId)).toEqual(['C1', 'C3'])
    expect((await present({ keep: true, criteria: [{ id: 'C1', text: 'With an archived customer, the file has no row for it.', answers: ['M1'] }] }, id, {}, { front })).next).toBe('done')
    expect(reads).toHaveLength(2)
    expect(now(id).reading).toMatchObject({ state: 'done', round: 2, after: { criteria: ['C1'] } })
  })
  it('begins again with what the person says next', async () => {
    const { id } = await present({ ...INTENT, small: true })
    await turnEnds()
    mission.wroteAt = Date.now()
    await seconds(1)
    expect((await present({ keep: true, outcome: 'The list can be exported as a file.' }, id)).next).toBe('done')
    expect(reads).toHaveLength(2)
  })
  it('is not read while something is missing, nobody opened the project or a part of it was left out', async () => {
    const { found: _found, ...blind } = INTENT
    expect((await present({ title: 'Export' })).next).toBe('incomplete')
    const unseen = await present(blind, 1)
    expect(unseen.next).toBe('not-looked')
    expect(intentView(now(unseen.id), specHash)).toMatchObject({ stage: 'unread', looked: false })
    expect((await present({ keep: true, ...INTENT, criteria: [{ text: 'x'.repeat(700) }] }, 1)).next).toBe('waits')
    expect(reads).toHaveLength(0)
    // The part never came: it is read as it is once the turn ends.
    await turnEnds()
    expect(reads).toHaveLength(1)
    expect(stage(1)).toBe('ready')
    // Where there is no code there is nothing to open.
    expect((await present({ ...blind, title: 'Another' }, undefined, { conversationId: 'other', hasCode: false })).next).toBe('done')
  })
  it('has what its agent did not settle placed when its turn ends: each question to whoever can answer it', async () => {
    answers = [[asks('Who may export?', 'person'), asks('Which folder?', 'project'), about('C2')]]
    const { id } = await present(INTENT)
    await turnEnds()
    expect(now(id).openQuestions.map(item => [item.question, item.delegated ?? false])).toEqual([[SEPARATOR, false], ['Who may export?', false], ['Which folder?', true]])
    expect(openMarks(now(id)).map(mark => mark.criterionId)).toEqual(['C2'])
    expect(stage(id)).toBe('asks')
    expect(mission.told).toEqual([])
  })
  it('is closed by itself when nobody says that the turn ended', async () => {
    answers = [[about('C1')]]
    const { id } = await present(INTENT)
    await seconds(65)
    expect(stage(id)).toBe('checking')
    mission.busy = false
    await seconds(65)
    expect(stage(id)).toBe('ready')
  })
  it('gives its agent in a turn of its own the marks that came after the call', async () => {
    answers = [[about('C1')]]; takes = 60_000
    const { id, next } = await present(INTENT, undefined, { until: Date.now() + 45_000 })
    expect(next).toBe('late')
    await seconds(20)
    // Its own turn is still going on.
    expect(mission.told).toEqual([])
    await turnEnds()
    expect(mission.told).toEqual([expect.stringMatching(/^Spec 1, "Export customers":\n[\s\S]*- M1 \(C1\): It cannot be told\. Instead: "Something that can\."/)])
    expect(stage(id)).toBe('checking')
    takes = 1000
    expect((await present({ keep: true, criteria: [{ id: 'C1', text: 'Each customer is in the file.', answers: ['M1'] }] }, id)).next).toBe('done')
    await turnEnds()
    expect(mission.told).toHaveLength(1)
  })
  it('is stored all the same when it cannot be read, and says why; whoever asks again has it read', async () => {
    answers = [new Error('You have used up your limit.'), new Error('You have used up your limit.')]
    const { id, next, detail } = await present(INTENT)
    expect([next, stage(id)]).toEqual(['failed', 'failed'])
    expect(detail).toContain('You have used up your limit.')
    const again = readNow(env, id, deps())
    await seconds(2)
    expect((await again).read).toBe(true)
    expect(stage(id)).toBe('ready')
  })
  it('is still to be read when it was closing that cut the reader', async () => {
    answers = [new Error('cut'), new Error('cut')]
    const presented = present(INTENT)
    beginAppProcessQuiescence()
    try {
      const { id } = await presented
      expect([now(id).reading, stage(id)]).toEqual([expect.not.objectContaining({ detail: expect.anything() }), 'unread'])
    } finally { resetProcessAdmissionForTests() }
  })
  it('is read once when it is presented twice at the same time', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'c' }, INTENT, 'agent')
    const both = Promise.all([1, 2].map(() => readPresented(env, record.id, ports, { conversationId: 'c', hasCode: true })))
    await seconds(5)
    expect((await both).map(each => each.next)).toEqual(['done', 'done'])
    expect(reads).toHaveLength(1)
  })
  it('is read with the other steps of its plan, three at a time', async () => {
    const ids = [1, 2, 3, 4].map(step => presentIntent(PERSON, env, { conversationId: `step-${step}` }, { ...INTENT, title: `Step ${step}` }, 'agent').record.id)
    const all = Promise.all(ids.map(id => readPresented(env, id, ports, { conversationId: 'c', hasCode: true })))
    await seconds(0.5)
    expect(reads).toHaveLength(3)
    await seconds(2)
    expect((await all).map(each => each.next)).toEqual(['done', 'done', 'done', 'done'])
    expect(reads).toHaveLength(4)
  })
})

describe('what the person changes on the card', () => {
  const ready = async (): Promise<number> => { const { id } = await present(INTENT); await turnEnds(); reads = []; return id }
  it('is read once they leave it alone, and nobody is told of its marks', async () => {
    const id = await ready()
    answers = [[about('C1')]]
    hand(id, { criterion: 'C1', text: 'It has all the rows.' })
    await seconds(2)
    hand(id, { criterion: 'C2', text: 'It has the header.' })
    await seconds(2)
    expect(reads).toHaveLength(0)
    await seconds(4)
    expect(reads).toHaveLength(1)
    expect(reads[0]).toContain('Judge only the criteria C1, C2.')
    expect(openMarks(now(id)).map(mark => mark.criterionId)).toEqual(['C1'])
    expect([stage(id), mission.told]).toEqual(['ready', []])
  })
  it('is read too when they change it while it is being read for the first time', async () => {
    const { record: { id } } = presentIntent(PERSON, env, { conversationId: 'c' }, INTENT, 'agent')
    answers = [[about('C1')]]
    const reading = readPresented(env, id, ports, { conversationId: 'c', hasCode: true })
    await seconds(0.5)
    hand(id, { criterion: 'C1', text: 'In my own words.' })
    await seconds(1)
    // No mark lands on what they have just written.
    expect((await reading).marks).toEqual([])
    await turnEnds(); await seconds(5)
    expect(reads).toHaveLength(2)
    expect(reads[1]).toContain('In my own words.')
    expect(stage(id)).toBe('ready')
  })
  it('goes to its agent when they wrote an answer of their own, all of it together, and is not ready until it is written in', async () => {
    const id = await ready()
    hand(id, { question: 0, asked: SEPARATOR, answer: 'A pipe.' })
    expect(stage(id)).toBe('checking')
    await seconds(3)
    hand(id, { criterion: 'C1', text: 'A row for each one.' })
    await seconds(3)
    expect(mission.told).toEqual([])
    await seconds(2)
    expect(mission.told).toEqual([expect.stringContaining('Write in all that it changes')])
    expect([stage(id), now(id).reading?.theirs]).toEqual(['checking', true])
    expect((await present({ keep: true, criteria: [{ text: 'The columns are separated by pipes.' }] }, id)).next).toBe('done')
    expect(reads).toHaveLength(1)
    expect(stage(id)).toBe('ready')
  })
  it('goes to its agent when they choose what nobody has read with the rest, and is ready once it is written in', async () => {
    const id = await ready()
    hand(id, { question: 0, asked: SEPARATOR, option: 1 })
    expect([stage(id), now(id).reading]).toEqual(['checking', expect.objectContaining({ state: 'settling', theirs: true })])
    await seconds(5)
    expect(mission.told).toEqual([expect.stringContaining('Write in all that it changes')])
    answers = [[{ about: 'coverage', text: 'With nobody in it?' }]]
    expect((await present({ keep: true, drop: ['C1'], outcome: 'The list can be exported, with tabs.' }, id)).next).toBe('settle')
    expect(now(id).reading).not.toHaveProperty('theirs')
    expect((await present({ keep: true, criteria: [{ id: 'C2', text: 'With no customers it is one line.', answers: ['M1'] }] }, id)).next).toBe('done')
    expect([stage(id), mission.told.length]).toEqual(['ready', 1])
    // Taken back, what was written for it is not what they have now.
    await turnEnds()
    hand(id, { question: 0, open: true })
    expect(stage(id)).toBe('checking')
  })
  it('is read with what they chose when its agent writes nothing, and nobody is told twice', async () => {
    const id = await ready()
    hand(id, { question: 0, asked: SEPARATOR, option: 1 })
    await seconds(5)
    await turnEnds(); await seconds(10)
    expect([mission.told.length, reads.length, stage(id)]).toEqual([1, 1, 'ready'])
  })
  it('is told in the same call to its agent when they choose while it is being read for the first time', async () => {
    const { record: { id } } = presentIntent(PERSON, env, { conversationId: 'c' }, INTENT, 'agent'), reading = readPresented(env, id, ports, { conversationId: 'c', hasCode: true })
    await seconds(0.5)
    hand(id, { question: 0, asked: SEPARATOR, option: 1 })
    await seconds(1)
    expect(await reading).toMatchObject({ next: 'settle', hasWritten: true })
    expect(now(id).reading).toMatchObject({ state: 'settling', theirs: true })
    expect((await present({ keep: true, drop: ['C1'] }, id)).next).toBe('done')
    expect([stage(id), mission.told]).toEqual(['ready', []])
  })
  it('goes to its agent too when nobody was presenting it, and it was read for the first time when they chose', async () => {
    const { record: { id } } = presentIntent(PERSON, env, { conversationId: 'c' }, INTENT, 'agent')
    mission.busy = false
    const reading = readNow(env, id, deps())
    await seconds(0.5)
    hand(id, { question: 0, asked: SEPARATOR, option: 1 })
    await seconds(1); await reading
    expect(mission.told).toEqual([])
    await seconds(5)
    expect(mission.told).toHaveLength(1)
    await turnEnds(); await seconds(10)
    expect([mission.told.length, stage(id)]).toEqual([1, 'ready'])
  })
  it('is read like any other change when its mission takes no messages', async () => {
    const id = await ready()
    mission.closed = true
    hand(id, { question: 0, asked: SEPARATOR, answer: 'A pipe.' })
    await seconds(6)
    expect([reads.length, mission.told, stage(id)]).toEqual([1, [], 'ready'])
    hand(id, { question: 0, asked: SEPARATOR, option: 1 })
    expect(now(id).reading).not.toHaveProperty('theirs')
    await seconds(6)
    expect([reads.length, mission.told, stage(id)]).toEqual([2, [], 'ready'])
    expect(askAgent(env, id, ports, { text: 'Can it be a sheet?' })).toBe(false)
  })
  it('does not have read an Intent that nobody had asked to read', async () => {
    const { record: { id } } = presentIntent(PERSON, env, {}, INTENT, 'person')
    hand(id, { criterion: 'C1', text: 'Something else.' })
    await seconds(10)
    expect(reads).toHaveLength(0)
    expect(stage(id)).toBe('unread')
  })
  it('reaches its agent when they leave it a mark, or ask it for something', async () => {
    const { id } = await present(INTENT)
    answers = [[about('C2')]]
    await turnEnds()
    hand(id, { criterion: 'C2', text: 'Fine with nobody in it.' })
    await seconds(6)
    expect(openMarks(now(id)).map(mark => mark.id)).toEqual(['M1'])
    expect(askAgent(env, id, ports, { mark: 'M1' })).toBe(true)
    expect(askAgent(env, id, ports, { text: 'And the date in the name?' })).toBe(true)
    await seconds(5)
    expect(mission.told).toHaveLength(1)
    expect(mission.told[0]).toMatch(/And the date in the name\?[\s\S]*- M1 \(C2\)/)
  })
})

describe('before they agree', () => {
  it('has read what nobody read, once, and closes the reading', async () => {
    const { record: { id } } = presentIntent(PERSON, env, {}, INTENT, 'person')
    answers = [[asks('Who may export?', 'person')]]
    const first = readNow(env, id, deps()), second = readNow(env, id, deps())
    await seconds(3)
    expect([(await first).read, (await second).read]).toEqual([true, false])
    expect([reads.length, stage(id)]).toEqual([1, 'asks'])
  })
  it('waits for the agent that is writing in what they have just said', async () => {
    const { id } = await present(INTENT)
    await turnEnds()
    hand(id, { question: 0, asked: SEPARATOR, answer: 'A pipe.' })
    const standing = readNow(env, id, deps())
    await seconds(5)
    expect(mission.told).toHaveLength(1)
    await present({ keep: true, criteria: [{ text: 'The columns are separated by pipes.' }] }, id)
    expect((await standing).record.criteria.map(item => item.text)).toContain('The columns are separated by pipes.')
  })
  it('goes on without that agent when it takes too long', async () => {
    const { id } = await present(INTENT)
    await turnEnds()
    hand(id, { question: 0, asked: SEPARATOR, answer: 'A pipe.' })
    const standing = readNow(env, id, deps())
    await seconds(45)
    expect((await standing).read).toBe(true)
    expect(stage(id)).toBe('ready')
  })
  const save = async (id: number, with_ = deps()): Promise<unknown> => { const saving = saveIntent(PERSON, env, id, with_).catch(error => error); await seconds(5); return saving }
  it('is saved by the person once nothing is missing and no mark is left open', async () => {
    const { openQuestions: _asked, ...plain } = INTENT, { record: { id } } = presentIntent(PERSON, env, { conversationId: 'c' }, plain, 'agent')
    answers = [[{ about: 'coverage', text: 'Nothing covers a customer with no name.' }]]
    expect(await save(id)).toMatchObject({ code: 'not-sufficient', details: ['The person has not accepted C1, C2.'] })
    changeSpec(PERSON, env, id, (record, at) => acceptCriteria(record, undefined, at))
    expect(await save(id)).toMatchObject({ code: 'not-sufficient', details: ['M1: Nothing covers a customer with no name.'] })
    changeSpec(PERSON, env, id, (record, at) => dismissMark(record, 'M1', at))
    expect(await save(id)).toMatchObject({ read: false, record: { state: 'saved' } })
    expect(reads).toHaveLength(1)
    expect(readStore(env.ticketStorePath).tickets[String(id)]!.status).toBe('todo')
  })
  it('is not saved without its repositories in a project with several', async () => {
    env = { ...env, repositories: () => [{ id: 'app', name: 'app' }, { id: 'web', name: 'web' }] }
    const { openQuestions: _asked, ...plain } = INTENT, { record: { id } } = presentIntent(PERSON, env, {}, plain, 'person')
    expect(await save(id)).toMatchObject({ code: 'not-sufficient', details: ['It does not say which repositories it changes: name them in repositories (app, web).'] })
  })
  it('never saves the Spec that took its number while it was being read', async () => {
    const mine = presentIntent(PERSON, env, { conversationId: 'c' }, INTENT, 'person').record.id
    const reader = deps()
    reader.runModel = async () => {
      // Another computer had given the number to an Intent of its own: this one moves to the next.
      const { record } = loadSpec(env, mine), at = '2026-12-01T00:00:00.000Z'
      mutateStore(null, env.ticketStorePath, store => {
        store.tickets['9'] = { ...store.tickets[String(mine)]!, id: 9 }
        store.tickets[String(mine)] = { ...store.tickets[String(mine)]!, title: 'Theirs', created_at: at }
      })
      writeSpecRecord(env.projectHome, { ...record, id: 9 })
      writeSpecRecord(env.projectHome, { ...record, title: 'Theirs', createdAt: at })
      return { ...usage, text: '{"marks":[]}' }
    }
    expect(await save(mine, reader)).toMatchObject({ code: 'renumbered', details: ['9'] })
    expect(now(mine)).toMatchObject({ title: 'Theirs', state: 'intent' })
  })
})
