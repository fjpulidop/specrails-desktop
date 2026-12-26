import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeIntentPart, type DefineInput } from '../../specs/domain/intent-card'
import type { Said, SpecRecord } from '../../specs/domain/spec-record'
import { PERSON } from '../../specs/domain/spec-history'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, saveChain } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import type { BuildEnv } from './build-service'
import { presentByAgent, type DefiningPorts, type PresentedByAgent, type PresentedFrom, type WhatIsPresented } from './define-service'
import { setDefiningHost } from './harness-hosts'
import { summaryOf } from './intent-shown'
import { draftPlanOf } from './plan-service'
import { askForRest, restNews, restNotWritten } from './rest-service'

const usage = { model: 'm', provider: 'claude', costUsd: 0, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }
const INTENT: DefineInput = { title: 'Export customers', problem: 'They copy the list.', outcome: 'The list goes out as CSV.', criteria: [{ text: 'There is an Export button.' }, { text: 'It has a row for each one.' }], found: { places: [{ path: 'src/export.ts', why: 'the rows' }], today: 'It cannot be exported.' } }
let root: string, env: BuildEnv, answers: object[][], taken: object[], seen: string[], reads: number
/** The person does something while it is being read. */
let meanwhile: (() => void) | undefined
const ports: DefiningPorts = {
  readerOf: () => ({ projectId: 'p', project: { slug: 'p', path: root }, provider: 'claude', model: 'm', runModel: async () => { reads += 1; meanwhile?.(); meanwhile = undefined; return { ...usage, text: JSON.stringify({ marks: answers.shift() ?? [], taken }) } } }),
  onStep: () => undefined, onStored: ({ record }, created) => { seen.push(`${created ? 'card' : 'change'} ${record.id}, read ${reads}`) }, onPlan: chain => { seen.push(`plan ${chain.specs.length}`) },
}
const now = (id: number): SpecRecord => loadSpec(env, id).record
const hand = (id: number, change: object): void => { changeSpec(PERSON, env, id, (record, at) => changeIntentPart(record, change, at)) }
const send = (given: Partial<WhatIsPresented>, from: Partial<PresentedFrom> = {}): Promise<PresentedByAgent> => presentByAgent(PERSON, env, { conversationId: 'conv', intent: {}, ...given }, { repositories: [{ id: 'shop', name: 'shop', path: path.join(root, 'project'), kind: 'folder' }], ...from }, ports)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'define-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  fs.mkdirSync(path.join(root, 'project', 'src')); fs.writeFileSync(path.join(root, 'project', 'src', 'export.ts'), '')
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  answers = []; taken = []; seen = []; reads = 0; meanwhile = undefined
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('an agent presents an Intent', () => {
  it('is stored and shown before it is read, with its pictures, and its marks come in the answer', async () => {
    answers = [[{ about: 'criterion', criterion: 'C2', text: 'Which rows?', suggestion: 'It has a row for each customer.' }]]
    const { records, intents } = await send({ intent: INTENT }, { pictures: [{ id: 'a1', name: 'list.png' }] })
    expect(seen).toEqual(['card 1, read 0'])
    expect(intents).toMatchObject([{ id: 1, created: true, next: 'settle', marks: [{ id: 'M1', criterionId: 'C2' }], numbers: 'Its criteria are C1, C2, in the order you sent them.', left: [], meanwhile: '' }])
    expect(records).toMatchObject([{ id: 1, conversationId: 'conv', pictures: [{ id: 'a1', name: 'list.png' }], found: { places: [{ path: 'src/export.ts' }] } }])
  })
  it('tells the agent what of what it found a build will not have like that, until it has looked at it there', async () => {
    const gap = (seen: string[]) => async () => [{ repositoryId: 'shop', name: 'shop', ref: 'origin/main', sha: 'newest', head: 'old', behind: 2, ahead: 0, files: [{ path: 'src/export.ts', is: 'changed' as const }, { path: 'src/new.ts', is: 'new' as const }], seen: new Set(seen) }]
    const first = await send({ intent: INTENT }, { gaps: gap([]) })
    expect(first.intents[0]!.left).toEqual([expect.stringMatching(/^A build starts from origin\/main, where this is not as in the folder: src\/export\.ts\. /)])
    expect(now(1).found!.base).toEqual([{ repositoryId: 'shop', ref: 'origin/main', behind: 2 }])
    const again = await send({ intent: { keep: true, found: { places: [{ path: 'src/export.ts', why: 'the rows' }, { path: 'src/new.ts', why: 'the columns' }] } } }, { gaps: gap(['src/export.ts', 'src/new.ts']) })
    expect(again.intents[0]!.left).toEqual([])
    expect(now(1).found!.places.map(place => place.path)).toEqual(['src/export.ts', 'src/new.ts'])
    // One that cannot be told never stops an Intent.
    expect((await send({ intent: { keep: true, outcome: 'The list goes out as a file.' } }, { gaps: async () => { throw new Error('no telling') } })).intents[0]).toMatchObject({ id: 1, left: [] })
  })
  it('tells its agent that the answer it marked waits for them, when nobody asked for it, and does not take it marked again', async () => {
    const openQuestions = [{ question: 'Who can export?', options: [{ text: 'Only the owner', recommended: true }, { text: 'Everybody' }] }]
    const marked = (): boolean[] => now(1).openQuestions[0]!.options!.map(option => option.recommended === true)
    taken = [{ question: 'Q1', words: '', project: '', most: false }]
    const first = await send({ intent: { ...INTENT, openQuestions } })
    expect(first.intents[0]).toMatchObject({ next: 'asks', left: [expect.stringContaining('the answer you marked in "Who can export?": none is marked now, and it waits for theirs.')] })
    expect(marked()).toEqual([false, false])
    taken = []
    const again = await send({ intent: { keep: true, outcome: 'The list goes out as a file.', openQuestions } })
    expect(again.intents[0]).toMatchObject({ next: 'asks', left: [expect.stringContaining('No answer is marked in "Who can export?": it waits for theirs.')] })
    expect(marked()).toEqual([false, false])
  })
  it('leaves what they changed on the card as they have it, before the call and while it is read, and says so', async () => {
    await send({ intent: INTENT })
    hand(1, { criterion: 'C1', text: 'It is in the menu.' })
    meanwhile = () => hand(1, { criterion: 'C2', remove: true })
    const { intents } = await send({ intent: { ...INTENT, outcome: 'The list goes out as a file.' } })
    expect(now(1)).toMatchObject({ outcome: 'The list goes out as a file.', criteria: [{ id: 'C1', text: 'It is in the menu.' }] })
    expect(intents[0]!.meanwhile).toBe('They rewrote C1: "It is in the menu.". They took out C2.')
    // It knows now.
    expect((await send({ intent: { keep: true, seeing: 'Open the list.' } })).intents[0]!.meanwhile).toBe('')
  })
  it('takes a change made in their words, and as its own one that they did not say', async () => {
    const theirs: Said = { text: 'And in bold', at: '2026-12-22T10:00:00.000Z', messageId: '7' }
    // There was nothing in front of them yet: whatever they had said is not about it.
    const first = await send({ intent: INTENT }, { said: () => { throw new Error('nothing to look up') } })
    expect(first.intents[0]).not.toHaveProperty('said')
    const said = await send({ intent: { keep: true, criteria: [{ text: 'The header is in bold.' }] } }, { said: () => theirs })
    expect(said.intents[0]).toMatchObject({ said: true, left: [] })
    // More than they said is another Intent: a yes given with those words does not cover it.
    const beyond = (given: PresentedByAgent): void => {
      expect(given.intents[0]!.left).toEqual([expect.stringContaining('You changed more than they said')])
      expect(given.intents[0]).not.toHaveProperty('said')
    }
    beyond(await send({ intent: { keep: true, criteria: ['One.', 'Two.', 'Three.'] as never } }, { said: () => theirs }))
    // What it does by itself after them counts with them, and more than that is its own.
    await send({ intent: { keep: true, criteria: [{ text: 'It has the date.' }] } }, { said: () => ({ ...theirs, messageId: '8' }) })
    expect((await send({ intent: { keep: true, constraints: ['Only for the owner.'] } })).intents[0]).toMatchObject({ said: true, left: [] })
    beyond(await send({ intent: { keep: true, constraints: ['Only for the owner.'], outOfScope: ['Printing it.', 'Sending it.'] } }))
  })
  it('tells its agent what still waits from before when it follows what they wrote, and not when the change is its own', async () => {
    const asks = (question: string): Partial<WhatIsPresented> => ({ intent: { keep: true, openQuestions: [{ question }] } })
    const waiting = (given: PresentedByAgent): string[] => given.intents[0]!.left!.filter(line => line.startsWith('Still waiting for them from before'))
    await send({ intent: { ...INTENT, openQuestions: [{ question: 'Who can export?' }] } })
    expect(waiting(await send(asks('Which columns?')))).toEqual([])
    const theirs: Said = { text: 'All of them, and every list too', at: '2026-12-22T10:00:00.000Z', messageId: '7' }
    expect(waiting(await send(asks('Which lists?'), { said: () => theirs }))).toEqual([expect.stringContaining('"Who can export?", "Which columns?"')])
    // What it has just asked was not in front of them when they wrote, though the next call follows the same words.
    expect(waiting(await send({ intent: { keep: true, drop: ['Q1'], criteria: [{ text: 'It has the date.' }] } }, { said: () => theirs }))).toEqual([expect.stringMatching(/not in this call: "Which columns\?"\./)])
  })
  it('counts what changes from what they had in front when they wrote it, and from nothing with what they write next', async () => {
    const lines = (...texts: string[]): Partial<WhatIsPresented> => ({ intent: { keep: true, criteria: texts.map((text, index) => ({ id: `C${index + 1}`, text })) } })
    const says = (messageId: string): Partial<PresentedFrom> => ({ said: () => ({ text: 'And in bold', at: new Date().toISOString(), messageId }) })
    await send({ intent: { ...INTENT, criteria: ['One.', 'Two.', 'Three.', 'Four.'] as never } })
    // The same three worded again are the same three.
    for (const words of ['in red', 'in blue']) expect((await send(lines(`First ${words}.`, `Second ${words}.`, `Third ${words}.`), says('7'))).intents[0]).toMatchObject({ said: true, left: [] })
    expect(now(1).passed).toBe(3)
    expect((await send({ intent: { keep: true, criteria: [{ id: 'C4', text: 'Four. It is red.' }] } }, says('8'))).intents[0]).toMatchObject({ said: true, left: [] })
    expect(now(1).passed).toBe(1)
    const wordedAt = now(1).wordedAt
    // Somebody else has a word on it without changing anything: there is no yes of theirs to pass on.
    expect((await send({ intent: { keep: true, found: { places: [] } } }, { isOutside: () => true })).intents[0]).not.toHaveProperty('said')
    expect(now(1).wordedAt).toBe(wordedAt)
    const own = await send({ intent: { keep: true, criteria: [{ text: 'The header is blue.' }] } }, { said: () => null })
    expect(own.intents[0]!.left).toEqual([expect.stringContaining('Those words are not something they wrote')])
    expect(now(1).criteria.map(item => item.text)).toContain('The header is blue.')
    expect(now(1).wordedAt! >= wordedAt!).toBe(true)
  })
  it('is asked which one their words are about when the mission has several Intents', async () => {
    await send({ intent: INTENT })
    const other = await send({ intent: { ...INTENT, title: 'Import' }, conversationId: 'elsewhere' })
    changeSpec(PERSON, env, other.records[0]!.id, record => ({ ...record, conversationId: 'conv' }))
    await expect(send({ intent: { keep: true } }, { said: () => null })).rejects.toMatchObject({ code: 'missing-field', details: ['1: Export customers', '2: Import'] })
    expect((await send({ spec: 2, intent: { keep: true, seeing: 'Open it.' } }, { said: () => null })).records[0]!.id).toBe(2)
  })
})

describe('an Intent that goes on in another mission', () => {
  const missions = (id: number): Array<string | undefined> => [now(id).conversationId, readStore(env.ticketStorePath).tickets[String(id)]!.origin_conversation_id ?? undefined]
  it('is there from the moment its agent names it, however the number is written, and they look at it again', async () => {
    await send({ intent: INTENT })
    const { wordedAt } = now(1)
    const taken = await send({ conversationId: 'another', spec: '#1', intent: { keep: true } }, { isOutside: () => true })
    expect(taken.intents[0]).toMatchObject({ id: 1, created: false, left: [expect.stringContaining('It goes on in this mission from now on')] })
    expect(taken.intents[0]).not.toHaveProperty('said')
    expect([missions(1), now(1).cameFrom]).toEqual([['another', 'another'], ['conv']])
    expect(Date.parse(now(1).wordedAt!)).toBeGreaterThan(Date.parse(wordedAt!))
    // From here on it is its own.
    expect((await send({ conversationId: 'another', intent: { keep: true, outcome: 'It goes out as a file.' } })).intents[0]).toMatchObject({ id: 1, left: [] })
    // The mission it left has none, and is told where it is instead of being given an empty card.
    await expect(send({ intent: { keep: true, outcome: 'As CSV.' } })).rejects.toThrow('Spec 1 "Export customers" goes on in another mission, with its card: to go on with it here, name it in spec.')
    expect([listSpecRecords(env.projectHome).length, now(1).outcome]).toEqual([1, 'It goes out as a file.'])
    await send({ spec: 1, intent: { keep: true, outcome: 'As CSV.' } })
    expect([missions(1), now(1).cameFrom, now(1).outcome]).toEqual([['conv', 'conv'], ['another'], 'As CSV.'])
  })
  it('takes the rest of its plan with it', async () => {
    await send({ plan: 'Lists', steps: [INTENT, { ...INTENT, title: 'Import customers' }] })
    seen = []
    await send({ conversationId: 'another', spec: 2, intent: { keep: true, outcome: 'It is read from a file.' } })
    expect(listSpecChains(env.projectHome)).toMatchObject([{ conversationId: 'another', specs: [1, 2] }])
    expect([missions(1), missions(2), now(1).cameFrom, now(2).cameFrom]).toEqual([['another', 'another'], [undefined, 'another'], ['conv'], ['conv']])
    expect(seen).toEqual(expect.arrayContaining(['change 1, read 2', 'plan 2']))
    // Named again by its number, a step stays one of the plan.
    await send({ conversationId: 'another', spec: 2, intent: { keep: true, outcome: 'It is read from a CSV file.' } })
    expect([missions(2), draftPlanOf(env, 'another')?.specs]).toEqual([[undefined, 'another'], [1, 2]])
  })
  it('stays in its plan once that is being built, and whoever changed it is told where its card is', async () => {
    await send({ plan: 'Lists', steps: [INTENT, { ...INTENT, title: 'Import customers' }] })
    saveChain(env, { ...listSpecChains(env.projectHome)[0]!, state: 'running' })
    const { intents } = await send({ conversationId: 'another', spec: 2, intent: { keep: true, outcome: 'It is read from a file.' } }, { isOutside: () => true })
    expect(intents[0]!.left).toEqual([expect.stringContaining('It is a step of a plan that is already being built, and stays in it')])
    expect([now(2).outcome, missions(2), now(2).cameFrom, listSpecChains(env.projectHome)[0]!.conversationId]).toEqual(['It is read from a file.', [undefined, undefined], undefined, 'conv'])
  })
  it('is not guessed from a name that is none, nor corrected where there is nothing', async () => {
    await expect(send({ spec: 'the first', intent: INTENT })).rejects.toThrow('spec is the number of a card, as in spec: 12, and "the first" is none.')
    await expect(send({ intent: { keep: true, outcome: 'As CSV.' } })).rejects.toThrow('There is no Intent here to correct')
    expect(listSpecRecords(env.projectHome)).toEqual([])
  })
})

describe('an agent presents a plan', () => {
  it('asks once what several steps ask, and takes the answer in all of them', async () => {
    const save = { question: 'Where are they kept?', options: [{ text: 'In a file', recommended: true }, { text: 'In the cloud', criteria: [{ text: 'They are there on another computer.' }] }] }, other = { question: 'Which ones go?', options: ['All', 'The ones chosen'] }
    const { records } = await send({ plan: 'Lists', steps: [
      { ...INTENT, openQuestions: [save, other, { question: 'Who may do it?' }] }, { ...INTENT, title: 'Import customers', openQuestions: [{ ...save, question: 'where are they kept', options: [save.options[0]!, { text: 'In the cloud', criteria: [{ text: 'They come from the cloud.' }] }] }, { question: 'And the old ones?' }] },
    ] as never })
    // The same one takes the room of one: only what would be a fourth is settled without them.
    expect(records.map(({ openQuestions }) => openQuestions.map(({ settledBy, delegated }) => settledBy ?? (delegated ? 'left' : 'waits')))).toEqual([['waits', 'waits', 'waits'], ['waits', 'left']])
    seen = []
    const said: Said = { text: 'En la nube', at: '2026-12-22T10:00:00.000Z', messageId: '7' }
    await send({ step: 1, intent: { keep: true, openQuestions: [{ question: save.question, answer: 'In the cloud' }] } as never }, { said: () => said })
    expect(seen).toEqual(['change 1, read 2', 'change 2, read 2'])
    for (const id of [1, 2]) expect(now(id).openQuestions[0]).toMatchObject({ answer: 'In the cloud', settledBy: 'person' })
    expect(now(2).criteria.at(-1)!.text).toBe('They come from the cloud.')
  })
  it('takes a step by the number of its card, and says so when it is none of the plan', async () => {
    await send({ plan: 'Lists', steps: [INTENT, { ...INTENT, title: 'Import customers' }] })
    const { refused } = await send({ steps: [{ spec: '2', keep: true, outcome: 'It is read from a file.' }, { spec: 2, step: 1, keep: true, outcome: 'No.' }, { spec: 9, keep: true }] as never })
    expect([now(1).outcome, now(2).outcome]).toEqual([INTENT.outcome, 'It is read from a file.'])
    expect(refused).toEqual([{ reason: 'Spec 2 is step 2 of this plan, not 1: say one of them.' }, { reason: 'Spec 9 is not a step of this plan.' }])
  })
  it('has all its steps stored and shown before any is read, and answers for each', async () => {
    answers = [[], [{ about: 'question', text: 'Who may import?', who: 'person' }]]
    const { intents, chain, refused } = await send({ plan: 'Customers', steps: [INTENT, { ...INTENT, title: 'Import customers' }] })
    expect(seen).toEqual(['card 1, read 0', 'card 2, read 0', 'plan 2'])
    expect(chain).toMatchObject({ name: 'Customers', specs: [1, 2], conversationId: 'conv' })
    expect(refused).toEqual([])
    expect(intents.map(({ id, step, created }) => [id, step, created])).toEqual([[1, 1, true], [2, 2, true]])
    expect(intents.map(({ next }) => next).sort()).toEqual(['done', 'settle'])
    // One of them alone, later.
    seen = []
    expect((await send({ step: 2, intent: { keep: true, seeing: 'Open the menu.' } })).intents).toMatchObject([{ id: 2, step: 2, created: false }])
    expect(seen).toEqual(['change 2, read 2'])
  })
  it('takes a correction that does not say its step only where its title is, and never over the first', async () => {
    await send({ plan: 'Customers', steps: [INTENT, { ...INTENT, title: 'Import customers' }] })
    const lost = await send({ intent: { keep: true, title: 'Export the list', criteria: [{ id: 'C1', text: 'It has a header.' }] } }, { said: () => null })
    expect(lost).toMatchObject({ records: [], intents: [], refused: [{ reason: expect.stringContaining('This plan has 2 steps: say in step which one') }] })
    expect(now(1).title).toBe('Export customers')
    expect((await send({ intent: { keep: true, title: 'Import customers', seeing: 'Open the menu.' } })).intents).toMatchObject([{ id: 2, step: 2 }])
    // Nothing of the plan waits for a yes any more: what comes now is something else.
    for (const id of [1, 2]) changeSpec(PERSON, env, id, record => ({ ...record, state: 'saved' }))
    expect((await send({ intent: { ...INTENT, title: 'Print customers' } })).intents).toMatchObject([{ id: 3, created: true }])
  })
  it('needs the conversation it belongs to', async () => {
    await expect(presentByAgent(PERSON, env, { step: 2, intent: INTENT }, { repositories: [] }, ports)).rejects.toMatchObject({ code: 'missing-field' })
  })
})

describe('an agent writes what comes after an Intent', () => {
  const LATER = ['Import them from a file.', 'Send the list by mail.', 'Merge the ones that are there twice.'], step = (title: string, over: object = {}): object => ({ ...INTENT, title, ...over })
  const press = (): void => askForRest(env, 1, 'Define this too:', {})
  beforeEach(async () => {
    setDefiningHost({ busy: () => false, takesMessages: () => true, tell: async () => true, ask: () => true, isWaiting: () => false, isTakenBack: () => false, goOn: () => false, wroteSince: () => false })
    await send({ intent: { ...INTENT, later: LATER } })
    seen = []
  })
  afterEach(() => { setDefiningHost(null) })

  it('as the next steps of a plan, and the first stays as it is: its yes too', async () => {
    const version = (): string => summaryOf(env, now(1)).intent!.version, before = version()
    press()
    const { chain, intents, rest } = await send({ plan: 'Customers', steps: [step('Import customers', { takes: [1] }), step('Send the list', { takes: [2] })] as never })
    expect(chain).toMatchObject({ name: 'Customers', state: 'draft', specs: [1, 2, 3], conversationId: 'conv' })
    expect(intents.map(({ id, step }) => [id, step])).toEqual([[2, 2], [3, 3]])
    // A line goes once it has a step, and its agent is told what is left.
    expect(now(1)).toMatchObject({ title: INTENT.title, outcome: INTENT.outcome, later: [LATER[2]] })
    expect(rest).toEqual({ id: 1, left: [{ number: 3, text: LATER[2] }] })
    expect(version()).toBe(before)
    expect(seen).toEqual(expect.arrayContaining(['card 2, read 1', 'card 3, read 1', 'plan 3', 'change 1, read 1']))
    const last = await send({ step: 4, intent: step('Merge customers', { takes: 3 }) as never })
    expect(last.rest).toBeUndefined()
    expect(last.chain!.specs).toEqual([1, 2, 3, 4])
    expect(now(1)).not.toHaveProperty('later')
    expect(restNotWritten(env, 'conv', () => 'unfinished')).toEqual([])
  })
  it('without going over the first, whatever it sends of it', async () => {
    press()
    const { refused, chain } = await send({ steps: [step('Something else', { step: 1 }), step(INTENT.title!), step('Import customers')] as never })
    expect(refused).toEqual([1, 1].map(at => ({ step: at, reason: expect.stringContaining('Spec 1 stays as it is'), stays: true })))
    expect(chain!.specs).toEqual([1, 2])
    expect(now(1).title).toBe(INTENT.title)
    // One alone that says nothing of its place is the next one; a change that they ask for in the first goes by its number.
    expect((await send({ intent: step('Send the list') as never })).chain!.specs).toEqual([1, 2, 3])
    expect((await send({ spec: 1, intent: { keep: true, outcome: 'The list goes out as a file.' } })).intents).toMatchObject([{ id: 1, created: false }])
    expect(now(1).outcome).toBe('The list goes out as a file.')
  })
  it('all of it done, when its steps say no line and are as many', async () => {
    press()
    expect((await send({ steps: [step('Import customers'), step('Send the list')] as never })).rest!.left).toHaveLength(3)
    expect((await send({ steps: [step('Merge customers')] as never })).rest).toBeUndefined()
    expect(now(1)).not.toHaveProperty('later')
  })
  it('after a first one that they have agreed to meanwhile, or that is being built: nothing of it is built twice', async () => {
    press()
    changeSpec(PERSON, env, 1, record => ({ ...record, state: 'saved' }))
    expect((await send({ steps: [step('Import customers', { takes: [1] })] as never })).chain).toMatchObject({ state: 'draft', specs: [1, 2] })
    changeSpec(PERSON, env, 1, record => ({ ...record, state: 'building', mode: 'alone' }))
    expect((await send({ steps: [step('Send the list', { takes: [2] })] as never })).chain!.specs).toEqual([1, 2, 3])
  })
  it('as a plan that is under way at once when its first one is', async () => {
    press()
    changeSpec(PERSON, env, 1, record => ({ ...record, state: 'building', mode: 'live' }))
    expect((await send({ steps: [step('Import customers', { takes: [1] })] as never })).chain).toMatchObject({ state: 'running', specs: [1, 2] })
    // It waits for its Intents in their turn, and can still be given more.
    expect((await send({ steps: [step('Send the list', { takes: [2] })] as never })).chain).toMatchObject({ state: 'running', specs: [1, 2, 3] })
    expect(now(3).state).toBe('intent')
  })
  it('also when they said it in words: its steps say the lines they are of', async () => {
    const { chain, rest } = await send({ plan: 'Customers', steps: [step('Import customers', { step: 2, takes: [1] }), step('Send the list', { step: 3, takes: ['Send the list by mail.'] })] as never })
    expect(chain!.specs).toEqual([1, 2, 3])
    expect(rest!.left).toEqual([{ number: 3, text: LATER[2] }])
    expect(now(1).later).toEqual([LATER[2]])
    // Nobody pressed anything: with its turn over, it is offered again.
    expect(restNotWritten(env, 'conv', () => 'unfinished').map(({ id }) => id)).toEqual([1])
    expect(restNews(env, 'conv').text).toBe('')
  })
  it('and is asked whether it is saying the same twice, when its new steps do not say it', async () => {
    const { rest } = await send({ plan: 'Customers', steps: [step('Import customers', { step: 2 })] as never })
    expect(rest).toEqual({ id: 1, left: LATER.map((text, at) => ({ number: at + 1, text })), isUntold: true })
    expect(now(1).later).toEqual(LATER)
    const told = await send({ steps: [{ step: 2, keep: true, takes: [1] }] as never })
    expect(told.intents).toMatchObject([{ id: 2, created: false }])
    expect(now(1).later).toEqual(LATER.slice(1))
    expect(now(2).title).toBe('Import customers')
  })
  it('takes no line for a step that could not be stored', async () => {
    press()
    const { refused, rest } = await send({ steps: [step('Import customers', { step: 5, takes: [1] })] as never })
    expect(refused).toHaveLength(1)
    expect(rest!.left).toHaveLength(3)
    expect(now(1).later).toEqual(LATER)
  })
})
