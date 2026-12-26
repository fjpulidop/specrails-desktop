import { describe, expect, it } from 'vitest'
import { CARD_LIMITS, agree, answerAsBeside, answerQuestion, asAgreed, beginReading, cardVersion, carefulOf, changeIntentPart, closeReading, defineIntent, goesWithYes, intentView, laterTaken, leaveToBuilder, lookedAtProject, noteNotStarted, noteReading, planView, questionsAsKept, questionsToKeep, reopenIntent, settleMark, strandedChoices, toSee, turnDecision, undoGesture, untouchedQuestions, withKeptQuestions, withReaderQuestions, type DefineInput } from './intent-card'
import { SpecRecordError, acceptCriteria, applyReaderPass, dismissMark, newIntent, openMarks, otherWays, readerScope, recordDecision, startBuilding, withoutChoices, type ReaderFinding, type Said, type SpecQuestion, type SpecRecord } from './spec-record'

const T0 = '2026-12-18T10:00:00.000Z', T1 = '2026-12-18T11:00:00.000Z', T2 = '2026-12-18T12:00:00.000Z'
const hash = (text: string): string => 'h' + text.length + ':' + text
const said: Said = { text: 'Yes, but with a semicolon', at: T1, messageId: '12' }, yes: Said = { ...said, text: 'Yes, go ahead' }
function code(run: () => unknown): string { try { run() } catch (error) { if (error instanceof SpecRecordError) return error.code; throw error } return 'no error' }

const SEPARATOR = 'Which separator?'
const input: DefineInput = {
  title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
  criteria: [{ text: 'With 2 active customers, the file has 2 rows.', shown: 'A test that exports that list.' }, { text: 'With no customers, the file has only the header.' }],
  openQuestions: [{ question: SEPARATOR, changes: 'Which programs open it well.', options: [
    { text: 'Comma', recommended: true, criteria: [{ text: 'The columns are separated by commas.' }] },
    { text: 'Semicolon', criteria: [{ text: 'The columns are separated by semicolons.', shown: 'A test on the first line.' }, { id: 'C2', text: 'With no customers, the file has the header, with semicolons.' }] }] }],
  decisions: [{ text: 'Archived customers are left out.', reason: 'The list does not show them.', otherwise: { text: 'Archived customers are included.', criteria: [{ text: 'With 1 archived customer, it is in the file.' }] } }],
  found: { places: [{ path: 'src/customers/list.ts', symbol: 'visibleRows', why: 'the rows the list shows' }], today: 'The list cannot be exported.' },
  seeing: 'Press Export on the customers page.',
}
const defined = (more: DefineInput = {}, from = newIntent(7, T0)): SpecRecord => defineIntent(from, { ...input, ...more }, 'agent', T0)
/** Read, with nothing left to settle. `whole`: the other ways with which its reader said that it holds too. */
const read = (record: SpecRecord, findings: ReaderFinding[] = [], whole: string[] = []): SpecRecord => applyReaderPass(record, findings, hash, T0, record, whole)
const unread = (record: SpecRecord): boolean => { const scope = readerScope(record, hash); return scope.full || scope.body || scope.criteria.length > 0 }
const texts = (record: SpecRecord): string[] => record.criteria.map(criterion => `${criterion.id}: ${criterion.text}`)

describe('presenting an Intent', () => {
  it('keeps everything around the criteria: how each is shown, questions with options, decisions and what was found', () => {
    const record = defined()
    expect(record.criteria[0]).toMatchObject({ id: 'C1', shown: 'A test that exports that list.', accepted: false })
    expect(record.openQuestions[0]).toMatchObject({ question: SEPARATOR, changes: 'Which programs open it well.', options: [{ text: 'Comma', recommended: true }, { text: 'Semicolon' }] })
    expect(record.decisions).toEqual([{ id: 'D1', text: 'Archived customers are left out.', reason: 'The list does not show them.', at: T0, by: 'agent', defining: true, otherwise: { text: 'Archived customers are included.', criteria: [{ text: 'With 1 archived customer, it is in the file.' }] } }])
    expect(record.found).toEqual({ at: T0, places: [{ path: 'src/customers/list.ts', symbol: 'visibleRows', why: 'the rows the list shows' }], today: 'The list cannot be exported.' })
    expect(record).toMatchObject({ seeing: 'Press Export on the customers page.', wordedAt: T0 })
    expect(lookedAtProject(record)).toBe(true)
  })

  it('changes only what a later call names', () => {
    const next = defineIntent(defined(), { criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }, { id: 'C2', text: 'With no customers, the file has only the header.' }], decisions: [{ id: 'D1', text: 'Archived customers never go out.', reason: 'They asked to be forgotten.' }] }, 'agent', T1)
    expect(next.criteria[0].shown).toBe('A test that exports that list.')
    expect(next.openQuestions).toEqual(defined().openQuestions)
    expect(next.decisions).toEqual([{ ...defined().decisions[0], text: 'Archived customers never go out.', reason: 'They asked to be forgotten.' }])
    // The same question sent as a sentence keeps its options.
    expect(defineIntent(next, { openQuestions: [{ question: SEPARATOR }] }, 'agent', T1).openQuestions).toEqual(defined().openQuestions)
    expect(defineIntent(next, { seeing: '', decisions: [], criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.', shown: null }] }, 'agent', T1)).toMatchObject({ decisions: [], criteria: [{ id: 'C1' }] })
    expect(defineIntent(next, { seeing: '' }, 'agent', T1)).not.toHaveProperty('seeing')
  })

  it('corrects a question that is called by its number, in its place', () => {
    const record = defineIntent(defined(), { keep: true, openQuestions: [{ question: 'Who can export?' }] }, 'agent', T1), options = [{ text: 'Everybody' }, { text: 'Only the owner' }]
    expect(record.openQuestions.map(item => item.question)).toEqual([SEPARATOR, 'Who can export?'])
    const called = (question: string): DefineInput => ({ keep: true, openQuestions: [{ id: 'Q2', question, options } as SpecQuestion] })
    expect(defineIntent(record, called('Who can export?'), 'agent', T2).openQuestions).toEqual([record.openQuestions[0], { question: 'Who can export?', options }])
    expect(defineIntent(record, called('Who may export?'), 'agent', T2).openQuestions).toEqual([record.openQuestions[0], { question: 'Who may export?', options }])
    // One nobody has yet is a new one.
    expect(defineIntent(defined(), called('Who can export?'), 'agent', T2).openQuestions).toHaveLength(2)
  })

  it('takes a correction that names only what changes and what goes', () => {
    const record = changeIntentPart(defined(), { text: 'The file name has the date.' }, T1)
    const next = defineIntent(record, { keep: true, criteria: [{ id: 'C2', shown: 'By opening it.' } as { id: string; text: string }, { text: 'It takes the list as it is filtered.' }], openQuestions: [{ question: 'Who can export?' }], decisions: [{ text: 'The button is on the list.', reason: 'Where it is looked for.' }] }, 'agent', T2)
    expect(texts(next)).toEqual([...texts(record), 'C4: It takes the list as it is filtered.'])
    expect(next.criteria[1]).toMatchObject({ id: 'C2', shown: 'By opening it.' })
    expect(next.openQuestions).toEqual([...record.openQuestions, { question: 'Who can export?' }])
    expect(next.decisions).toEqual([...record.decisions, expect.objectContaining({ id: 'D2', text: 'The button is on the list.' })])
    // What goes is named too; what the person wrote stays whoever leaves it out.
    const less = defineIntent(next, { drop: ['C2', 'C3', 'D2', 'Who can export?'] }, 'agent', T2)
    expect(texts(less)).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C4: It takes the list as it is filtered.', 'C3: The file name has the date.'])
    expect(less).toMatchObject({ openQuestions: record.openQuestions, decisions: record.decisions })
    // An answer in their words writes what it carries beside what the call changes.
    const answered = defineIntent(defined(), { keep: true, openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }], criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 3 lines.' }] }, 'agent', T2, { said })
    expect(texts(answered)).toEqual(['C1: With 2 active customers, the file has 3 lines.', 'C2: With no customers, the file has the header, with semicolons.', 'C3: The columns are separated by semicolons.'])
  })

  it('takes a criterion with a number nobody has as a new one, and still refuses one that went', () => {
    const next = defineIntent(defined(), { keep: true, criteria: [{ id: 'C9', text: 'The file name has the date.' }] }, 'agent', T1)
    expect(texts(next)[2]).toBe('C3: The file name has the date.')
    const prepared = defined({ openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma', criteria: [{ id: 'C9', text: 'The columns are separated by commas.' }] }, { text: 'Semicolon' }] }] })
    expect(texts(answerQuestion(prepared, 0, { option: 0 }, T1))[2]).toBe('C3: The columns are separated by commas.')
    expect(code(() => defineIntent(defineIntent(next, { drop: ['C3'] }, 'agent', T1), { keep: true, criteria: [{ id: 'C3', text: 'The file name has the date.' }] }, 'agent', T1))).toBe('unknown-criterion')
  })

  it('goes the light way when it is small, for as long as it is and the person does not say otherwise', () => {
    const small = defined({ small: true }), light = (record: SpecRecord): boolean => intentView(record, hash).small
    expect([light(small), light(defined())]).toEqual([true, false])
    const lines = (count: number): DefineInput => ({ criteria: Array.from({ length: count }, (_, index) => ({ text: `Criterion ${index + 1}.` })) })
    expect([light(defined({ small: true, ...lines(CARD_LIMITS.smallCriteria) })), light(defined({ small: true, ...lines(CARD_LIMITS.smallCriteria + 1) }))]).toEqual([true, false])
    // Nor what a choice adds nor what the reader asked makes it another size.
    const four = defined({ small: true, ...lines(CARD_LIMITS.smallCriteria) })
    expect(light(answerQuestion(four, 0, { option: 0 }, T1))).toBe(true)
    expect(light(closeReading(read(small, ['One?', 'Two?'].map(text => ({ about: 'question', text }))), hash, T1))).toBe(true)
    const full = changeIntentPart(small, { small: false }, T1)
    expect(light(full)).toBe(false)
    expect(light(defineIntent(full, { small: true }, 'agent', T2))).toBe(false)
    expect(light(defineIntent(full, { small: true }, 'agent', T2, { said }))).toBe(true)
    // Which way it goes is nothing to read again.
    expect(unread(changeIntentPart(read(small), { small: false }, T1))).toBe(false)
  })

  it('says what a choice may collide with while it stands, and what the whole does until it is taken out', () => {
    const LAW = 'Names of customers leave the company.', other = 'Old spreadsheets open it badly.'
    const record = defined({ careful: [LAW], openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma', recommended: true }, { text: 'Semicolon', careful: other }] }], decisions: [{ text: 'Archived customers are left out.', reason: 'r', otherwise: { text: 'They are included.', careful: 'They asked to be forgotten.' } }] })
    expect(carefulOf(record)).toEqual([LAW])
    expect(carefulOf(answerQuestion(record, 0, { option: 1 }, T1))).toEqual([LAW, other])
    expect(carefulOf(turnDecision(record, 'D1', { turn: true }, T1))).toEqual([LAW, 'They asked to be forgotten.'])
    // A yes given before it was said does not cover it, and saying it leaves nothing new to read.
    const later = defineIntent(read(defined()), { careful: [LAW] }, 'agent', T2)
    expect(later.wordedAt).toBe(T2)
    expect(unread(later)).toBe(false)
    expect(defineIntent(later, { careful: [] }, 'agent', T2)).not.toHaveProperty('careful')
    expect(code(() => defined({ careful: ['1', '2', '3', '4'] }))).toBe('too-many')
  })

  it('says what comes after it, which no yes takes: nothing to read again, nor to look at before one, and one that waits still holds', () => {
    const LATER = ['Importing them, once they can be exported.', 'Sending the file by mail.'], before = read(defined())
    const record = defineIntent(before, { keep: true, later: LATER }, 'agent', T2)
    expect(record.later).toEqual(LATER)
    expect(cardVersion(record, hash)).toBe(cardVersion(before, hash))
    expect(unread(record)).toBe(false)
    expect(toSee(record)).toEqual(toSee(before))
    // A correction that says nothing of it leaves it, and another list takes its place.
    expect(defineIntent(record, { keep: true, seeing: 'Open the list.' }, 'agent', T2).later).toEqual(LATER)
    expect(defineIntent(record, { keep: true, later: [LATER[1]!] }, 'agent', T2).later).toEqual([LATER[1]])
    expect(defineIntent(record, { later: [] }, 'agent', T2)).not.toHaveProperty('later')
    expect(code(() => defined({ later: Array.from({ length: CARD_LIMITS.later + 1 }, (_, index) => `Step ${index}`) }))).toBe('too-many')
    // A line that is a step of its plan by now is told there, whatever became of this one.
    expect(laterTaken({ ...record, state: 'building' }, [LATER[0]!], T2)).toMatchObject({ state: 'building', later: [LATER[1]], updatedAt: T2 })
    expect(laterTaken(record, LATER, T2)).not.toHaveProperty('later')
  })

  it('never has more questions wait than a card may ask: the rest go with their recommended answer, or to whoever builds it', () => {
    const plain = [1, 2, 3].map(number => ({ question: `Question ${number}?` }))
    const limit = { question: 'How many rows?', options: [{ text: 'All', recommended: true, criteria: [{ text: 'A file of 200 customers has 200 rows.' }] }, { text: 'The first 100', criteria: [{ text: 'A file of 200 customers has 100 rows.' }] }] }
    const record = defined({ openQuestions: [...plain, limit, { question: 'Which folder?' }, { question: 'And the encoding?', delegated: true }] })
    expect(untouchedQuestions(record).map(item => item.question)).toEqual(plain.map(item => item.question))
    expect(record.openQuestions.slice(3)).toMatchObject([{ question: 'How many rows?', answer: 'All', settledBy: 'recommended' }, { question: 'Which folder?', delegated: true }, { question: 'And the encoding?', delegated: true }])
    const says = (of: SpecRecord): string => texts(of).join(' ')
    expect(says(record)).toContain('A file of 200 customers has 200 rows.')
    // Changing it takes back what it wrote, as with any other.
    const other = answerQuestion(record, 3, { option: 1 }, T1)
    expect(says(other)).toContain('A file of 200 customers has 100 rows.')
    expect(says(other)).not.toContain('A file of 200 customers has 200 rows.')
    // The steps of a plan share them, and undoing a yes does not have more of them wait than there were.
    expect(untouchedQuestions(defineIntent(newIntent(7, T0), { ...input, openQuestions: plain }, 'agent', T0, { asks: 1 }))).toHaveLength(1)
    const options = [{ text: 'Yes', recommended: true }, { text: 'No' }]
    const agreed = agree(read(defined({ openQuestions: [{ question: 'Comma?', options }, limit, { question: 'Bold?', options }, { question: 'Sorted?', options }] })), { then: 'save', via: 'card' }, T1)
    expect(untouchedQuestions(reopenIntent(agreed, T2))).toHaveLength(3)
  })

  it('has no more than those wait either of what is asked after their words, and leaves what they had in front as it was', () => {
    const ask = (...numbers: number[]): DefineInput => ({ keep: true, openQuestions: numbers.map(number => ({ question: `Question ${number}?` })) }), waits = (of: SpecRecord): string => untouchedQuestions(of).map(item => item.question.match(/\d/)![0]).join(' ')
    const front = defined(ask(1, 2)), knows = { said, front: { said, record: front } }, next = defineIntent(front, ask(3, 4, 5, 6), 'agent', T2, knows)
    expect(waits(next)).toBe('1 2 3 4 5')
    expect(next.openQuestions[5]).toEqual({ question: 'Question 6?', delegated: true })
    // However many calls follow the same words.
    expect(waits(defineIntent(next, ask(7), 'agent', T2, knows))).toBe('1 2 3 4 5')
  })

  it('refuses what cannot be read', () => {
    expect(code(() => defined({ decisions: [{ text: 'No reason.', reason: '' }] }))).toBe('reason-required')
    expect(code(() => defined({ decisions: [{ id: 'D9', text: 'x', reason: 'y' }] }))).toBe('unknown-decision')
    expect(code(() => defined({ decisions: Array.from({ length: CARD_LIMITS.decisions + 1 }, (_, index) => ({ text: `Decision ${index}`, reason: 'r' })) }))).toBe('too-many')
    for (const path of ['/Users/ana/shop/list.ts', '../other/list.ts', '~/shop/list.ts', 'C:\\shop\\list.ts', '']) expect(code(() => defined({ found: { places: [{ path, why: '' }] } }))).toBe('missing-field')
    expect(defined({ found: { places: [{ path: './src\\list.ts', why: '' }] } }).found!.places).toEqual([{ path: 'src/list.ts', why: '' }])
    expect(code(() => defineIntent({ ...defined(), state: 'saved' }, {}, 'agent', T1))).toBe('not-an-intent')
  })

  it('never undoes what the person did with their own hand, unless they asked for it', () => {
    let record = changeIntentPart(defined(), { text: 'The file name has the date.' }, T1)
    record = answerQuestion(record, 0, { answer: 'Tabs' }, T1)
    record = turnDecision(record, 'D1', { instead: 'Archived customers go in a second file.' }, T1)
    const next = defineIntent(record, { ...input, criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }], openQuestions: [], decisions: [{ id: 'D1', text: 'Archived customers are left out.', reason: 'Simpler.' }] }, 'agent', T2)
    expect(texts(next)).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C3: The file name has the date.'])
    expect(next.openQuestions).toEqual(record.openQuestions)
    expect(next.decisions).toEqual(record.decisions)
    // With their words, it does what they said, and the yes they gave with them still stands.
    const asked = defineIntent(record, { openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }], criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }], decisions: [{ id: 'D1', text: 'Archived customers go last.', reason: '', asked: true }] }, 'agent', T2, { said: { ...said, at: T2 } })
    expect(asked.openQuestions[0]).toMatchObject({ answer: 'Semicolon', settledBy: 'person', said: { text: said.text } })
    expect(asked.decisions[0]).toMatchObject({ text: 'Archived customers go last.', turned: { text: 'Archived customers are left out.' } })
    expect(texts(asked)).toEqual(['C1: With 2 active customers, the file has 2 rows.'])
    expect(asked.wordedAt).toBe(T0)
    // An option they named writes what it carries, and what another one had written goes.
    const named = defineIntent(answerQuestion(defined(), 0, { option: 0 }, T1), { openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }] }, 'agent', T2, { said })
    expect(texts(named)).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has the header, with semicolons.', 'C4: The columns are separated by semicolons.'])
    const turned = defineIntent(defined(), { decisions: [{ id: 'D1', text: 'Archived customers go last.', reason: '', asked: true }] }, 'agent', T2, { said })
    expect(turned.decisions[0]).toMatchObject({ text: 'Archived customers go last.', by: 'person', turned: { text: 'Archived customers are left out.', said } })
  })

  it('takes a decision as theirs only when they asked for it: what the agent words again beside their words is still the agent\'s', () => {
    const other: Said = { text: 'The file is for the accountant.', at: T1, messageId: '12' }
    const beside = defineIntent(defined(), { keep: true, decisions: [{ id: 'D1', text: 'Archived customers go last.', reason: 'The accountant wants them.' }] }, 'agent', T1, { said: other })
    expect(beside.decisions).toEqual([{ ...defined().decisions[0], text: 'Archived customers go last.', reason: 'The accountant wants them.' }])
    // So it can still correct it, and take it out.
    expect(defineIntent(beside, { keep: true, decisions: [{ id: 'D1', text: 'Archived customers are left out.', reason: '' }] }, 'agent', T2).decisions[0]).toMatchObject({ text: 'Archived customers are left out.', reason: 'The accountant wants them.', by: 'agent' })
    expect(defineIntent(beside, { drop: ['D1'] }, 'agent', T2).decisions).toEqual([])
    // One that nobody had decided yet and they ask for is theirs from the start, and it needs no other reason.
    const asked = defineIntent(defined(), { keep: true, decisions: [{ text: 'The file is called customers.csv.', reason: '', asked: true }] }, 'agent', T1, { said })
    expect(asked.decisions[1]).toEqual({ id: 'D2', text: 'The file is called customers.csv.', reason: '', at: T1, by: 'person', defining: true, said })
    // Nothing is theirs on the word of the agent alone.
    expect(defineIntent(defined(), { keep: true, decisions: [{ id: 'D1', text: 'Archived customers go last.', reason: '', asked: true }] }, 'agent', T1).decisions[0]).toMatchObject({ by: 'agent' })
    expect(turnDecision(turnDecision(asked, 'D2', { instead: 'It is called list.csv.' }, T2), 'D2', { back: true }, T2).decisions[1]).toMatchObject({ text: 'The file is called customers.csv.', by: 'person', said })
  })

  it('changes or takes out a decision of theirs only on newer words of theirs', () => {
    const turned = turnDecision(defined(), 'D1', { instead: 'Archived customers go in a second file.' }, T1)
    const older: Said = { ...said, at: T0, messageId: '9' }, newer: Said = { text: 'Forget the second file.', at: T2, messageId: '14' }
    const change = (record: SpecRecord, words?: Said, more: DefineInput = { decisions: [{ id: 'D1', text: 'Archived customers go last.', reason: '', asked: true }] }): SpecRecord => defineIntent(record, { keep: true, ...more }, 'agent', T2, words ? { said: words } : {})
    expect([change(turned), change(turned, older)].map(record => record.decisions[0].text)).toEqual(['Archived customers go in a second file.', 'Archived customers go in a second file.'])
    expect(change(turned, newer).decisions[0]).toMatchObject({ text: 'Archived customers go last.', turned: { text: 'Archived customers are left out.', said: newer } })
    // The same message, understood better.
    const fromWords = change(defined(), said)
    expect(change(fromWords, said, { decisions: [{ id: 'D1', text: 'Archived customers go last, by date.', reason: '', asked: true }] }).decisions[0].text).toBe('Archived customers go last, by date.')
    expect([change(turned, undefined, { drop: ['D1'] }), change(turned, older, { drop: ['D1'] }), change(turned, newer, { drop: ['D1'] })].map(record => record.decisions.length)).toEqual([1, 1, 0])
    // A list that leaves it out does not say that it goes.
    expect(change(turned, newer, { keep: false, decisions: [] }).decisions).toHaveLength(1)
  })

  it('corrects or takes out what a choice of theirs wrote when its agent names it', () => {
    const chosen = answerQuestion(defined(), 0, { option: 1 }, T1), kept = ['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has the header, with semicolons.']
    expect(texts(defineIntent(chosen, { drop: ['C3'] }, 'agent', T2))).toEqual(kept)
    // Said again as it was before their choice, by its number: it is a correction, and not a list from before.
    expect(texts(defineIntent(chosen, { keep: true, criteria: [{ id: 'C2', text: 'With no customers, the file has only the header.' }] }, 'agent', T2))[1]).toBe('C2: With no customers, the file has only the header.')
    // What they wrote with their own hand goes only by their words.
    const written = changeIntentPart(defined(), { text: 'The file name has the date.' }, T1)
    expect([defineIntent(written, { drop: ['C3'] }, 'agent', T2), defineIntent(written, { drop: ['C3'] }, 'agent', T2, { said })].map(record => record.criteria.length)).toEqual([3, 2])
  })

  it('leaves an answer that nobody gave as it was: answering is theirs', () => {
    const sent: DefineInput = { keep: true, openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }] }
    expect(defineIntent(defined(), sent, 'agent', T1).openQuestions).toEqual(defined().openQuestions)
    const taken = defined({ openQuestions: ['Who?', 'When?', 'Where?', SEPARATOR].map(question => ({ question, options: [{ text: 'Comma', recommended: true }, { text: 'Semicolon' }] })) })
    expect(taken.openQuestions[3]).toMatchObject({ answer: 'Comma', settledBy: 'recommended' })
    expect(defineIntent(taken, sent, 'agent', T1).openQuestions[3]).toMatchObject({ answer: 'Comma', settledBy: 'recommended' })
    expect(defineIntent(defined(), sent, 'agent', T1, { said }).openQuestions[0]).toMatchObject({ answer: 'Semicolon', settledBy: 'person' })
  })

  it('keeps what a choice of theirs wrote when the agent sends the list it knew', () => {
    const known: DefineInput = { criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }, { id: 'C2', text: 'With no customers, the file has only the header.' }] }
    const chosen = answerQuestion(defined(), 0, { option: 1 }, T1)
    const all = ['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has the header, with semicolons.', 'C3: The columns are separated by semicolons.']
    expect(texts(defineIntent(chosen, known, 'agent', T2))).toEqual(all)
    expect(texts(defineIntent(chosen, { criteria: known.criteria!.map(({ text }) => ({ text })) }, 'agent', T2))).toEqual(all)
    expect(texts(defineIntent(turnDecision(defined(), 'D1', { turn: true }, T1), known, 'agent', T2))[2]).toBe('C3: With 1 archived customer, it is in the file.')
    // Worded better by the agent, it is still that choice's: it is read, and it goes with it.
    const better = defineIntent(read(chosen), { keep: true, criteria: [{ id: 'C3', text: 'Every column ends in a semicolon, also in the header.' }] }, 'agent', T2)
    expect(readerScope(better, hash)).toEqual({ full: false, body: false, criteria: ['C3'] })
    expect(texts(answerQuestion(better, 0, { option: 0 }, T2))).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has only the header.', 'C4: The columns are separated by commas.'])
  })

  it('takes a yes given with a small change, and not one from before there was an Intent or with another one behind it', () => {
    // The first time nothing was in front of them: whatever they wrote, they have not seen it.
    const first = defineIntent(newIntent(7, T0), input, 'agent', T1, { said })
    expect(first.wordedAt).toBe(T1)
    expect(untouchedQuestions(first)).toHaveLength(1)
    const passing = (more: DefineInput): string | undefined => defineIntent(defined(), { keep: true, ...more }, 'agent', T2, { said: yes }).wordedAt
    const lines = (count: number): DefineInput['criteria'] => Array.from({ length: count }, (_, index) => ({ text: `Line ${index + 1}.` }))
    expect(passing({ openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }], drop: ['C1'], small: true, criteria: lines(3) })).toBe(T0)
    // What it is called and how it will be seen follow what changes.
    expect(passing({ title: 'Export active customers', outcome: 'The active ones can be exported.', seeing: 'Press Export.', criteria: [{ id: 'C1', text: 'With 3 active customers, the file has 3 rows.' }], constraints: ['Only for the owner.'] })).toBe(T0)
    expect(passing({ criteria: lines(4) })).toBe(T2)
    expect(passing({ problem: 'Another one.', outcome: 'Another thing altogether.', criteria: lines(2) })).toBe(T2)
    expect(passing({ openQuestions: [{ question: 'Who can export?' }] })).toBe(T2)
    expect(passing({ careful: ['The file has personal data.'] })).toBe(T2)
  })

  it('takes more changes with that yes the more they wrote in it: what a sentence asks for can be in every criterion', () => {
    const whole = defined({ criteria: ['One.', 'Two.', 'Three.', 'Four.'].map(text => ({ text })) })
    const changed: DefineInput = { keep: true, outcome: 'Both are seen.', criteria: ['First.', 'Second.', 'Third.', 'Fourth.'].map((text, index) => ({ id: `C${index + 1}`, text })) }
    const on = (text: string): string | undefined => { const theirs = { ...yes, text }; return defineIntent(whole, changed, 'agent', T2, { said: theirs, front: { said: theirs, record: whole } }).wordedAt }
    expect(['Yes, go ahead', 'Yes, but only when it is sent home', '好，保存吧', '好，不过只在送货上门时显示'].map(on)).toEqual([T2, T0, T2, T0])
  })

  it('takes nothing with their yes of what somebody else changes, who is not the agent they wrote to', () => {
    const front = { said, record: defined() }, passed = defineIntent(defined(), { keep: true, criteria: [{ text: 'The header is in bold.' }] }, 'agent', T1, { said, front })
    const then = (knows: Parameters<typeof defineIntent>[4]): SpecRecord => defineIntent(passed, { keep: true, criteria: [{ text: 'It has the date.' }] }, 'agent', T2, { ...knows, front })
    expect(then({})).toMatchObject({ passed: 2, wordedAt: T0 })
    const others = then({ said: null })
    expect([others.passed, others.wordedAt]).toEqual([undefined, T2])
  })
  it('counts all that changed on their words since they had it in front, also what goes and what is turned over', () => {
    const lines = ['One.', 'Two.', 'Three.', 'Four.', 'Five.'].map(text => ({ text })), whole = defined({ criteria: lines, decisions: ['A.', 'B.', 'C.', 'D.'].map(text => ({ text, reason: 'It is usual.' })) })
    const after = (...calls: DefineInput[]): string | undefined => calls.reduce((record, more) => defineIntent(record, { keep: true, ...more }, 'agent', T2, { said: yes, front: { said: yes, record: whole } }), whole).wordedAt
    expect([after({ drop: ['C1', 'C2', 'C3'] }), after({ drop: ['C1', 'C2', 'C3', 'C4'] })]).toEqual([T0, T2])
    const turned = (count: number): DefineInput['decisions'] => ['D1', 'D2', 'D3', 'D4'].slice(0, count).map(id => ({ id, text: `Not ${id}.`, reason: '', asked: true }))
    expect([after({ decisions: turned(3) }), after({ decisions: turned(4) })]).toEqual([T0, T2])
    // One in each call, on the same words.
    expect([after({ drop: ['C1'] }, { drop: ['C2'] }, { drop: ['C3'] }), after({ drop: ['C1', 'C2'] }, { drop: ['C3'] }, { drop: ['C4'] })]).toEqual([T0, T2])
    // The same piece worded again, or put back, is not one more.
    const worded = (text: string): DefineInput => ({ criteria: [{ id: 'C1', text }, { id: 'C2', text: `${text} too` }, { id: 'C3', text }] })
    expect(after(worded('First.'), worded('Second.'), { criteria: [{ id: 'C3', text: 'Three.' }], drop: ['C4'] })).toBe(T0)
    // An amount that is in every example, or a name, is one change wherever it is.
    const amount = (figure: number, called = 'free delivery'): DefineInput => ({
      outcome: `There is ${called} from ${figure} €.`, constraints: [`The ${figure} € are after discounts.`],
      criteria: [`With ${figure} € there is ${called}.`, `With ${figure - 1},50 € there is no ${called}.`, `The basket says «${called} from ${figure} €».`, `So does the catalogue: «${called} from ${figure} €».`].map((text, index) => ({ id: `C${index + 1}`, text })),
    })
    const priced = defined(amount(40)), repriced = (input: DefineInput): string | undefined => defineIntent(priced, { keep: true, ...input }, 'agent', T2, { said: yes, front: { said: yes, record: priced } }).wordedAt
    expect([repriced(amount(45)), repriced(amount(40, 'no charge')), repriced(amount(45, 'no charge'))]).toEqual([T0, T0, T0])
    // What they choose is not the agent's to count.
    expect(after({ drop: ['C1', 'C2'] }, { drop: ['C3'] }, { small: true, openQuestions: [{ question: SEPARATOR, answer: 'Semicolon' }] })).toBe(T0)
    // Nobody knows any more how they had it: each call counts.
    const blind = (...calls: DefineInput[]): string | undefined => calls.reduce((record, more) => defineIntent(record, { keep: true, ...more }, 'agent', T2, { said: yes }), whole).wordedAt
    expect([blind(worded('First.')), blind(worded('First.'), { criteria: [{ id: 'C1', text: 'Second.' }] })]).toEqual([T0, T2])
  })

  it('holds that yes while what was marked in what they asked for is settled, also without their words again', () => {
    const front = { said: yes, record: read(defined()) }, asked = defineIntent(front.record, { keep: true, criteria: [{ id: 'C1', text: 'With 3 active customers, the file has 3 rows.' }, { text: 'The header is in bold.' }] }, 'agent', T2, { said: yes, front })
    const marked = read(asked, [{ about: 'criterion', criterionId: 'C1', text: 'Which customers?' }, { about: 'question', text: 'Is the total in bold too?', who: 'person' }, { about: 'coverage', text: 'Nobody in the list.' }])
    const settling: DefineInput = { criteria: [{ id: 'C1', text: 'With 3 active customers and 1 archived, the file has 3 rows.' }, { text: 'With nobody, it says so.', answers: ['M3'] }], decisions: [{ text: 'Only the header is in bold.', reason: 'It is what they asked for.', answers: ['M2'] }] }
    const wordedAt = (record: SpecRecord, more: DefineInput, since = front): string | undefined => defineIntent(record, { keep: true, ...more }, 'agent', T2, { front: since }).wordedAt
    expect(wordedAt(marked, settling)).toBe(T0)
    // What is tidied with it counts with what they asked for, and a question is something they have not seen.
    expect([wordedAt(marked, { ...settling, outOfScope: ['Printing it.'] }), wordedAt(marked, { ...settling, outOfScope: ['Printing it.', 'Sending it.'] })]).toEqual([T0, T2])
    expect(wordedAt(marked, { openQuestions: [{ question: 'Is the total in bold too?', answers: ['M2'] }] } as DefineInput)).toBe(T2)
    // Nothing was changed on their words yet: settling it is the agent's own.
    const before = read(defined(), [{ about: 'criterion', criterionId: 'C1', text: 'Which customers?' }])
    expect(wordedAt(before, { criteria: settling.criteria!.slice(0, 1) }, { said: yes, record: before })).toBe(T2)
  })

  it('says what a criterion was when the person had accepted it, until they accept it again or it goes back', () => {
    const accepted = acceptCriteria(defined(), undefined, T0)
    const reworded = defineIntent(accepted, { criteria: [{ id: 'C1', text: 'With 3 active customers, the file has 3 rows.' }, { id: 'C2', text: 'With no customers, the file has only the header.' }] }, 'agent', T1)
    expect(reworded.criteria[0]).toMatchObject({ accepted: false, before: 'With 2 active customers, the file has 2 rows.', shown: 'A test that exports that list.' })
    expect(acceptCriteria(reworded, ['C1'], T1).criteria[0]).not.toHaveProperty('before')
    const back = defineIntent(reworded, { criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }, { id: 'C2', text: 'With no customers, the file has only the header.' }] }, 'agent', T2)
    expect(back.criteria[0]).toMatchObject({ accepted: true })
    expect(back.criteria[0]).not.toHaveProperty('before')
    // How it will be shown is not what they accepted.
    expect(defineIntent(accepted, { criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.', shown: 'By hand.' }] }, 'agent', T1).criteria[0]).toMatchObject({ accepted: true, shown: 'By hand.' })
  })

  it('settles the marks its changes answer, and the ones that something known already answers', () => {
    const marked = read(defined(), [{ about: 'criterion', criterionId: 'C1', text: 'It would pass with an empty file.' }, { about: 'coverage', text: 'Archived customers?' }, { about: 'question', text: 'Which encoding?', who: 'project' }, { about: 'question', text: 'Who can export?', who: 'person' }])
    expect(openMarks(marked).map(mark => [mark.id, mark.who])).toEqual([['M1', undefined], ['M2', undefined], ['M3', 'project'], ['M4', 'person']])
    const next = defineIntent(marked, {
      criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.', shown: 'A test that compares the whole file.', answers: ['M1'] }, { id: 'C2', text: 'With no customers, the file has only the header.' }],
      decisions: [{ text: 'Archived customers are left out.', reason: 'The list does not show them.', answers: ['M2'] }],
      openQuestions: [{ question: SEPARATOR }, { question: 'Who can export?', options: [{ text: 'Everybody', recommended: true }, { text: 'Only the owner' }], answers: ['M4'] }],
      marks: [{ id: 'M3', answer: 'The project writes every file in UTF-8.', where: 'src/files/write.ts' }],
    }, 'agent', T1)
    expect(openMarks(next)).toEqual([])
    expect(next.marks).toMatchObject([{ answeredBy: 'C1' }, { answeredBy: 'D1' }, { settled: { by: 'agent', text: 'The project writes every file in UTF-8.', where: 'src/files/write.ts', at: T1 } }, { settled: { by: 'agent', text: 'Who can export?' } }])
    // It has to say where, and only of a mark that is there.
    expect(code(() => settleMark(marked, 'M3', { answer: 'UTF-8.', where: '' }, T1))).toBe('missing-field')
    expect(code(() => settleMark(marked, 'M9', { answer: 'UTF-8.', where: 'conversation' }, T1))).toBe('unknown-mark')
    expect(code(() => defineIntent(marked, { decisions: [{ text: 'x', reason: 'y', answers: ['M9'] }] }, 'agent', T1))).toBe('unknown-mark')
  })
})

describe('what the person decides on the card', () => {
  it('writes the criteria of the option they choose, and takes them back when they change their mind', () => {
    const semicolon = answerQuestion(defined(), 0, { option: 1 }, T1)
    expect(semicolon.openQuestions[0]).toMatchObject({ answer: 'Semicolon', settledBy: 'person' })
    expect(texts(semicolon)).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has the header, with semicolons.', 'C3: The columns are separated by semicolons.'])
    const comma = answerQuestion(semicolon, 0, { option: 0 }, T1)
    expect(texts(comma)).toEqual(['C1: With 2 active customers, the file has 2 rows.', 'C2: With no customers, the file has only the header.', 'C4: The columns are separated by commas.'])
    const open = answerQuestion(comma, 0, { open: true }, T1)
    expect(open.openQuestions).toEqual(defined().openQuestions)
    expect(open.criteria).toEqual(defined().criteria)
    // An option written out by hand is that option; anything else is what they wrote, and writes nothing by itself.
    for (const answer of [' Comma ', 'comma.']) expect(answerQuestion(defined(), 0, { answer }, T1)).toMatchObject({ openQuestions: [{ answer: 'Comma', wrote: [{ text: 'The columns are separated by commas.' }] }] })
    expect(answerQuestion(defined(), 0, { answer: 'Tabs' }, T1)).toMatchObject({ openQuestions: [{ answer: 'Tabs', settledBy: 'person' }], criteria: defined().criteria })
    // What the Intent already says is not written twice, and does not go with the choice.
    const already = changeIntentPart(defined(), { text: 'The columns are separated by commas.' }, T1)
    const chosen = answerQuestion(already, 0, { option: 0 }, T1)
    expect(chosen.criteria).toEqual(already.criteria)
    expect(answerQuestion(chosen, 0, { open: true }, T1).criteria).toEqual(already.criteria)
    // What they reworded by hand since is theirs.
    const byHand = changeIntentPart(semicolon, { criterion: 'C3', text: 'Semicolons separate every column.' }, T1)
    expect(texts(answerQuestion(byHand, 0, { open: true }, T1))).toContain('C3: Semicolons separate every column.')
  })

  /** A game that is flat, or truly in three dimensions: nearly all of it changes with the answer. */
  const BOARD = 'Flat board or a well with depth?'
  const game = (more: DefineInput = {}): SpecRecord => defineIntent(newIntent(7, T0), {
    title: 'The game in 3D', problem: 'It is drawn flat.', outcome: 'It is played on the same board, seen in 3D.', seeing: 'The board, tilted.',
    criteria: ['The board is still 10 wide and 20 tall.', 'A full row goes.', 'The score is on the right.'].map(text => ({ text })),
    openQuestions: [{ question: BOARD, options: [{ text: 'Flat board', recommended: true }, {
      text: 'A well with depth', outcome: 'Pieces fall down a well that is 5 by 5 and 10 deep.', seeing: 'The well, from above.', drop: ['C1', 'The camera is fixed.'],
      criteria: [{ id: 'C2', text: 'A full layer goes.' }, { text: 'Pieces turn on three axes.' }],
    }] }],
    decisions: [{ text: 'The camera is fixed.', reason: 'The board is flat.' }, { text: 'The colours stay.', reason: 'They are known.', otherwise: { text: 'New colours.', drop: ['C3'], outcome: 'It is played on the same board, seen in 3D and with new colours.' } }], ...more,
  }, 'agent', T0)
  const said_ = (record: SpecRecord): unknown => ({ criteria: texts(record), decisions: record.decisions.map(item => item.id), outcome: record.outcome, seeing: record.seeing })

  it('changes all that a choice says it changes, and puts all of it back when they change their mind', () => {
    const flat = game(), well = answerQuestion(flat, 0, { option: 1 }, T1)
    expect(said_(well)).toEqual({ criteria: ['C2: A full layer goes.', 'C3: The score is on the right.', 'C4: Pieces turn on three axes.'], decisions: ['D2'], outcome: 'Pieces fall down a well that is 5 by 5 and 10 deep.', seeing: 'The well, from above.' })
    // What goes is named by its number, also when it was written out.
    expect(flat.openQuestions[0].options![1].drop).toEqual(['C1', 'D1'])
    for (const given of [{ open: true }, { delegated: true }, { option: 0 }, { answer: 'Whatever is nicer.' }] as const) expect(said_(answerQuestion(well, 0, given, T2))).toEqual(said_(flat))
    const { counters: _counters, updatedAt: _updatedAt, ...before } = flat, { counters: _then, updatedAt: _at, ...after } = answerQuestion(well, 0, { open: true }, T2)
    expect(after).toEqual(before)
    // The same with a decision that is turned over, and it does not say that it goes itself.
    const turned = turnDecision(flat, 'D2', { turn: true }, T1)
    expect(said_(turned)).toEqual({ criteria: ['C1: The board is still 10 wide and 20 tall.', 'C2: A full row goes.'], decisions: ['D1', 'D2'], outcome: 'It is played on the same board, seen in 3D and with new colours.', seeing: 'The board, tilted.' })
    expect(said_(turnDecision(turned, 'D2', { back: true }, T2))).toEqual(said_(flat))
    expect(game({ decisions: [{ text: 'Fixed.', reason: 'x', otherwise: { text: 'Free.', drop: ['D1'] } }] }).decisions[0].otherwise).toEqual({ text: 'Free.' })
  })

  it('leaves everything as it was when several choices change the same, in whatever order they are taken back', () => {
    const flat = game({ openQuestions: [
      { question: 'One?', options: [{ text: 'Yes', drop: ['C1'], outcome: 'One.', criteria: [{ id: 'C2', text: 'One.' }] }, { text: 'No' }] },
      { question: 'Two?', options: [{ text: 'Yes', drop: ['C2', 'D1'], outcome: 'Two.', seeing: 'Two.', criteria: [{ id: 'C3', text: 'Two.' }] }, { text: 'No' }] },
    ], decisions: [{ text: 'The camera is fixed.', reason: 'x' }, { text: 'The colours stay.', reason: 'x', otherwise: { text: 'New colours.', drop: ['C3', 'C1'], seeing: 'Three.', criteria: [{ id: 'C2', text: 'Three.' }] } }] })
    const act = (record: SpecRecord, which: number, back = false): SpecRecord => which === 2 ? turnDecision(record, 'D2', back ? { back } : { turn: true }, T1) : answerQuestion(record, which, back ? { open: true } : { option: 0 }, T1)
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
    for (const taken of orders) for (const back of orders) {
      const all = taken.reduce((record, which) => act(record, which), flat)
      expect(said_(all)).not.toEqual(said_(flat))
      expect(said_(back.reduce((record, which) => act(record, which, true), all))).toEqual(said_(flat))
      expect(said_(withoutChoices(all))).toEqual(said_(flat))
    }
  })

  it('takes out nothing that is theirs, and leaves open again the marks of what comes back', () => {
    const marked = read(game(), [{ about: 'criterion', criterionId: 'C1', text: 'It cannot be told.' }]), well = answerQuestion(marked, 0, { option: 1 }, T1)
    expect([marked, well, answerQuestion(well, 0, { open: true }, T1)].map(record => openMarks(record).length)).toEqual([1, 0, 1])
    // They turned that decision over: it stays, and the Intent has to be read with both.
    const theirs = turnDecision(read(game({ decisions: [{ text: 'The camera is fixed.', reason: 'x', otherwise: { text: 'The camera turns.' } }] }), [], ['Q1.2', 'D1']), 'D1', { turn: true }, T1)
    const both = answerQuestion(theirs, 0, { option: 1 }, T1)
    expect(both.decisions).toEqual(theirs.decisions)
    expect([unread(theirs), unread(both)]).toEqual([false, true])
  })

  it('is read again when two choices change the same, though its reader said that each holds alone', () => {
    const record = read(game(), [], ['Q1.2', 'D2'])
    const well = answerQuestion(record, 0, { option: 1 }, T1), colours = turnDecision(record, 'D2', { turn: true }, T1)
    expect([unread(well), unread(colours)]).toEqual([false, false])
    // Both say what the outcome is: the last one to be taken says only its own.
    expect([unread(turnDecision(well, 'D2', { turn: true }, T1)), unread(answerQuestion(colours, 0, { option: 1 }, T1))]).toEqual([true, true])
  })

  it('takes back what its agent worded better of a choice, and reads what it worded', () => {
    const well = read(answerQuestion(game(), 0, { option: 1 }, T1)), better = defineIntent(well, { keep: true, outcome: 'Pieces fall down a well, 5 by 5 and 10 deep.', seeing: 'The well, seen from above.' }, 'agent', T2)
    expect([unread(well), unread(better)]).toEqual([false, true])
    expect(said_(answerQuestion(better, 0, { open: true }, T2))).toEqual(said_(game()))
    // In a call that carries their choice and says how the outcome is now, what the call says is what stays, and it goes with the choice.
    const inWords = defineIntent(game(), { keep: true, openQuestions: [{ question: BOARD, answer: 'A well with depth' }], outcome: 'A well.' }, 'agent', T1, { said })
    expect(said_(inWords)).toMatchObject({ outcome: 'A well.', seeing: 'The well, from above.', decisions: ['D2'] })
  })

  it('takes over nothing that they have said since it was prepared, with the recommended answer or with another', () => {
    const line = 'A full row, or a full layer, goes.', lines = (text: string) => ({ text, outcome: `${text}.`, seeing: `The ${text}.`, criteria: [{ id: 'C2', text: `${text}.` }, { text: `One more of ${text}.` }] })
    const flat = game({ openQuestions: [{ question: BOARD, options: [{ ...lines('Flat'), recommended: true }, lines('Well')] }] })
    expect(said_(asAgreed(flat))).toMatchObject({ outcome: 'Flat.', seeing: 'The Flat.' })
    // On the card, or in words to its agent.
    const byHand = changeIntentPart(defineIntent(flat, { outcome: 'It is mine.', seeing: 'As I say.' }, 'person', T1), { criterion: 'C2', text: line }, T1)
    const inWords = defineIntent(flat, { keep: true, outcome: 'It is mine.', seeing: 'As I say.', criteria: [{ id: 'C2', text: line }] }, 'agent', T1, { said })
    for (const theirs of [byHand, inWords]) for (const taken of [asAgreed(theirs), answerQuestion(theirs, 0, { option: 0 }, T2), answerQuestion(theirs, 0, { option: 1 }, T2)]) {
      expect(said_(taken)).toMatchObject({ outcome: 'It is mine.', seeing: 'As I say.' })
      expect(texts(taken)).toEqual(expect.arrayContaining([`C2: ${line}`, expect.stringContaining('One more of')]))
    }
    // Written back as it was before that answer, it is what they say too.
    expect(asAgreed(defineIntent(flat, { outcome: flat.outcome }, 'person', T1)).outcome).toBe(flat.outcome)
    // What its agent sends with it knows what they said, and what the agent words by itself is not theirs.
    const sent = defineIntent(flat, { keep: true, outcome: 'It is mine.', openQuestions: [{ question: BOARD, options: [{ text: 'Flat', outcome: 'It is mine, flat.', recommended: true }, { text: 'Well' }] }] }, 'agent', T1, { said })
    expect(asAgreed(sent).outcome).toBe('It is mine, flat.')
    expect(asAgreed(defineIntent(flat, { keep: true, outcome: 'Worded better.' }, 'agent', T1)).outcome).toBe('Flat.')
  })

  it('leaves the criterion as it was when two choices reworded it, in whatever order they are taken back', () => {
    const rewords = (text: string) => ({ text, recommended: true as const, criteria: [{ id: 'C1', text: `C1 with ${text}.` }] })
    const two = defined({ openQuestions: [{ question: 'First?', options: [rewords('one'), { text: 'None' }] }, { question: 'Second?', options: [rewords('two'), { text: 'None' }] }] })
    const both = answerQuestion(answerQuestion(two, 0, { option: 0 }, T1), 1, { option: 0 }, T1)
    expect(texts(both)[0]).toBe('C1: C1 with two.')
    const left = answerQuestion(both, 0, { open: true }, T1)
    expect(texts(left)[0]).toBe('C1: C1 with two.')
    expect(answerQuestion(left, 1, { open: true }, T1).criteria).toEqual(two.criteria)
    expect(answerQuestion(answerQuestion(both, 1, { open: true }, T1), 0, { open: true }, T1).criteria).toEqual(two.criteria)
    // So what is agreed to is undone to what they had in front.
    expect(cardVersion(reopenIntent(agree(read(two), { then: 'save', via: 'app' }, T1), T2), hash)).toBe(cardVersion(read(two), hash))
  })

  it('writes what they chose about a criterion that is gone, and tells the agent of the rest', () => {
    const about = defined({ openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma', recommended: true, criteria: [{ id: 'C2', text: 'Only the header, with commas.' }] }, { text: 'Semicolon' }] }] })
    const gone = defineIntent(about, { drop: ['C2'] }, 'agent', T1)
    expect(strandedChoices(about)).toEqual([])
    expect(strandedChoices(gone)).toEqual([`The option "Comma" of "${SEPARATOR}" rewords C2, which is gone: send its criteria again.`])
    // Nobody chose it: it does not come back by itself, and its answer is nobody's to prove.
    expect(texts(asAgreed(gone))).toHaveLength(1)
    expect(strandedChoices(asAgreed(gone))).toEqual([`The answer "Comma" to "${SEPARATOR}" was about C2, which is gone: write it as a criterion.`])
    const chosen = answerQuestion(gone, 0, { option: 0 }, T1)
    expect(texts(chosen)[1]).toBe('C3: Only the header, with commas.')
    expect(strandedChoices(chosen)).toEqual([])
  })

  it('takes the other way of a decision, or theirs, and leaves it as it was', () => {
    const other = turnDecision(defined(), 'D1', { turn: true }, T1)
    expect(other.decisions[0]).toMatchObject({ text: 'Archived customers are included.', reason: '', by: 'person', turned: { text: 'Archived customers are left out.', reason: 'The list does not show them.', at: T1 } })
    expect(texts(other)).toContain('C3: With 1 archived customer, it is in the file.')
    const own = turnDecision(other, 'D1', { instead: 'In a second file.' }, T1, said)
    expect(own.decisions[0]).toMatchObject({ text: 'In a second file.', turned: { text: 'Archived customers are left out.', said } })
    expect(own.criteria).toEqual(defined().criteria)
    const back = turnDecision(own, 'D1', { back: true }, T1)
    expect(back.decisions).toEqual(defined().decisions)
    expect(back.criteria).toEqual(defined().criteria)
    expect(code(() => turnDecision(defined({ decisions: [{ text: 'x', reason: 'y' }] }), 'D1', { turn: true }, T1))).toBe('missing-field')
    expect(code(() => turnDecision(defined(), 'D7', { turn: true }, T1))).toBe('unknown-decision')
  })

  it('takes the same question once in the steps of a plan: answered in one, it holds in the others', () => {
    const [first, second] = [defined(), defined({ openQuestions: [{ question: 'which separator? ', options: [{ text: 'Comma', recommended: true }, { text: 'Semicolon', drop: ['C1'] }] }, { question: 'Who can export?' }] })]
    const chosen = answerQuestion(first, 0, { option: 1 }, T1, said), after = answerAsBeside(second, chosen.openQuestions[0]!, T2)
    expect(after.openQuestions[0]).toMatchObject({ question: 'which separator?', answer: 'Semicolon', settledBy: 'person', said })
    expect(texts(after)).toEqual(['C2: With no customers, the file has only the header.'])
    // Answered so already, not asked here, or not an Intent any more: nothing to write.
    expect(answerAsBeside(after, chosen.openQuestions[0]!, T2)).toBe(after)
    expect(answerAsBeside(second, { question: 'Which encoding?', answer: 'UTF-8', settledBy: 'person' }, T2)).toBe(second)
    expect(answerAsBeside({ ...second, state: 'saved' }, chosen.openQuestions[0]!, T2)).toMatchObject({ openQuestions: second.openQuestions })
    // Taken back in one, it is taken back in the others, with what it did.
    const open = answerAsBeside(after, answerQuestion(chosen, 0, { open: true }, T2).openQuestions[0]!, T2)
    expect(untouchedQuestions(open)).toHaveLength(2)
    expect(texts(open)).toEqual(texts(second))
  })
  it('knows what they answered in another step when this one is presented, and asks it with the others as one', () => {
    const beside: SpecQuestion[] = [{ question: SEPARATOR, answer: 'Semicolon', settledBy: 'person' }, { question: 'Who can export?' }]
    const asked: DefineInput = { ...input, openQuestions: [input.openQuestions![0]!, { question: 'who can export?' }, { question: 'One?' }, { question: 'Two?' }] }
    const record = defineIntent(newIntent(8, T0), asked, 'agent', T0, { askedBeside: beside, asks: 1 })
    expect(record.openQuestions[0]).toMatchObject({ answer: 'Semicolon', settledBy: 'person' })
    expect(texts(record)).toContain('C3: The columns are separated by semicolons.')
    // The one that waits in both is one, and there was room for one more.
    expect(untouchedQuestions(record).map(item => item.question)).toEqual(['who can export?', 'One?'])
  })
  it('changes one part at a time, and not a question that is not the one they saw', () => {
    const record = defined()
    expect(changeIntentPart(record, { question: 0, asked: SEPARATOR, option: 1 }, T1).openQuestions[0].answer).toBe('Semicolon')
    expect(changeIntentPart(record, { question: 0, delegated: true }, T1).openQuestions[0]).toMatchObject({ delegated: true, settledBy: 'person' })
    expect(code(() => changeIntentPart(record, { question: 0, asked: 'Which encoding?', option: 1 }, T1))).toBe('changed-since')
    // Nor the option that is now where the one they pressed was.
    expect(changeIntentPart(record, { question: 0, asked: SEPARATOR, option: 1, chosen: 'Semicolon' }, T1).openQuestions[0].answer).toBe('Semicolon')
    expect(code(() => changeIntentPart(record, { question: 0, asked: SEPARATOR, option: 1, chosen: 'Comma' }, T1))).toBe('changed-since')
    expect(code(() => changeIntentPart(record, { question: 0, option: 7 }, T1))).toBe('missing-field')
    expect(code(() => changeIntentPart(record, { question: 3, option: 0 }, T1))).toBe('missing-field')
    expect(changeIntentPart(record, { decision: 'D1', turn: true }, T1).decisions[0].by).toBe('person')
    expect(code(() => changeIntentPart(record, { decision: 'D1' }, T1))).toBe('missing-field')
    expect(changeIntentPart(record, { criterion: 'C2', shown: 'Open the file.' }, T1).criteria[1]).toMatchObject({ text: 'With no customers, the file has only the header.', shown: 'Open the file.', accepted: false })
    expect(changeIntentPart(record, { criterion: 'C2', text: 'Only the header.', shown: 'Open the file.' }, T1).criteria[1]).toMatchObject({ text: 'Only the header.', shown: 'Open the file.', accepted: true })
    expect(code(() => changeIntentPart(record, { criterion: 'C8', shown: 'x' }, T1))).toBe('unknown-criterion')
    expect(changeIntentPart(record, { criterion: 'C2', remove: true }, T1).criteria).toHaveLength(1)
    expect(code(() => changeIntentPart(record, 'C2', T1))).toBe('missing-field')
  })
})

describe('an Intent that an earlier version of the app changed', () => {
  const WHO = 'Who can export?', LONG = 'How long is the file kept?'
  const asked = defined({ openQuestions: [...input.openQuestions!, { question: WHO, options: [{ text: 'Only the owner', recommended: true, criteria: [{ text: 'Anyone else is refused.' }] }, { text: 'Everybody' }] }, { question: LONG }] })
  /** It writes the whole list again with only what it knows of each question, and nothing else of the record changes. */
  const there = (record: SpecRecord, settled: Record<string, object> = {}): SpecRecord => ({ ...record, openQuestions: record.openQuestions.map(({ question, answer, delegated }) => ({ question, ...(answer ? { answer } : {}), ...(delegated ? { delegated } : {}), ...settled[question] })) })
  const back = (before: SpecRecord, settled?: Record<string, object>): SpecRecord => withKeptQuestions(there(before, settled), questionsToKeep(before))

  it('keeps the options and what each answer changes, with only one of its questions answered there', () => {
    expect(there(asked).openQuestions).toEqual([{ question: SEPARATOR }, { question: WHO }, { question: LONG }])
    expect(back(asked)).toEqual(asked)
    expect(back(asked, { [LONG]: { answer: 'A week.' } }).openQuestions).toEqual([asked.openQuestions[0], asked.openQuestions[1], { question: LONG, answer: 'A week.' }])
    expect(back(asked, { [SEPARATOR]: { delegated: true } })).toEqual(answerQuestion(asked, 0, { delegated: true }, T0))
  })
  it('writes what the option brings when its words are the answer given there', () => {
    const record = back(asked, { [WHO]: { answer: 'Only the owner' } })
    expect(record).toEqual(answerQuestion(asked, 1, { option: 0 }, T0))
    expect(texts(record).at(-1)).toBe('C3: Anyone else is refused.')
    expect(record.openQuestions[1]).toMatchObject({ answer: 'Only the owner', settledBy: 'person', wrote: [{ id: 'C3' }] })
  })
  it('takes back what an answer had written when another one is given there, or none', () => {
    const chosen = answerQuestion(asked, 0, { option: 1 }, T1)
    expect(texts(chosen)).toHaveLength(3)
    expect(texts(back(chosen, { [SEPARATOR]: { answer: 'A tab.' } }))).toEqual(texts(asked))
    expect(texts(back(chosen, { [SEPARATOR]: { answer: undefined } }))).toEqual(texts(asked))
    expect(texts(back(chosen, { [SEPARATOR]: { answer: 'Comma' } })).at(-1)).toBe('C4: The columns are separated by commas.')
    // The same answer is the one they gave, with what it wrote and who gave it.
    expect(back(chosen)).toEqual(chosen)
  })
  it('takes the answer as it came when there is no room for what it would write', () => {
    const criteria = Array.from({ length: 40 }, (_, index) => ({ text: `Row ${index}.` })), full = { ...asked, criteria: defined({ criteria, openQuestions: [], decisions: [] }).criteria }
    const record = back(full, { [WHO]: { answer: 'Only the owner' } })
    expect(record.criteria).toEqual(full.criteria)
    expect(record.openQuestions.map(item => item.answer)).toEqual([undefined, 'Only the owner', undefined])
    expect(record.openQuestions[0]).toEqual(asked.openQuestions[0])
  })
  it('keeps nothing of a question that has no more to say, nor of a Spec, and adds nothing to what is whole', () => {
    expect(questionsToKeep(asked).map(item => item.question)).toEqual([SEPARATOR, WHO])
    const saved = agree(read(answerQuestion(asked, 2, { answer: 'A week.' }, T0)), { then: 'save', via: 'app' }, T1)
    expect(questionsToKeep(saved)).toEqual([])
    expect(withKeptQuestions(there(saved), questionsToKeep(asked))).toEqual(there(saved))
    const later = defineIntent(asked, { keep: true, openQuestions: [{ question: WHO, options: [{ text: 'Everybody' }] }] }, 'agent', T1)
    expect(withKeptQuestions(later, questionsToKeep(asked))).toEqual(later)
    // One that is no longer asked does not come back.
    const fewer = { ...there(asked), openQuestions: [{ question: WHO }] }
    expect(withKeptQuestions(fewer, questionsToKeep(asked)).openQuestions).toEqual([asked.openQuestions[1]])
  })
  it('compares its questions as they were, but for the one it settled', () => {
    const list = there(asked, { [WHO]: { answer: 'Everybody' } }).openQuestions
    expect(questionsAsKept(list, questionsToKeep(asked))).toEqual([asked.openQuestions[0], { question: WHO, answer: 'Everybody' }, { question: LONG }])
  })
})

describe('what has to be read again', () => {
  it('is nothing when they take a way with which its reader said that the rest holds', () => {
    const record = read(defined(), [], ['Q1.2', 'D1'])
    expect(unread(record)).toBe(false)
    expect(unread(answerQuestion(record, 0, { option: 1 }, T1))).toBe(false)
    expect(unread(answerQuestion(record, 0, { delegated: true }, T1))).toBe(false)
    expect(unread(turnDecision(record, 'D1', { turn: true }, T1))).toBe(false)
    expect(unread(answerQuestion(turnDecision(record, 'D1', { turn: true }, T1), 0, { option: 1 }, T1))).toBe(false)
    expect(unread(read(answerQuestion(record, 0, { option: 1 }, T1)))).toBe(false)
    // A question with no options that is left to the agent brings nothing new either.
    const plain = read(defined({ openQuestions: [{ question: 'Which encoding?' }] }))
    expect(unread(answerQuestion(plain, 0, { delegated: true }, T1))).toBe(false)
  })
  it('is a way of which its reader said nothing, taken or gone back to', () => {
    const record = read(defined(), [], ['D1']), chosen = answerQuestion(record, 0, { option: 1 }, T1)
    expect(readerScope(chosen, hash)).toEqual({ full: false, body: true, criteria: [] })
    expect(intentView(chosen, hash).stage).toBe('unread')
    // The one it was read with needs no word of it.
    expect(unread(answerQuestion(record, 0, { option: 0 }, T1))).toBe(false)
    expect(unread(answerQuestion(chosen, 0, { open: true }, T1))).toBe(false)
    // Read with the other one, whoever goes back finds an Intent written for that one.
    const written = read(defineIntent(chosen, { keep: true, criteria: [{ text: 'It opens well in the program they use.' }] }, 'agent', T2))
    expect([unread(written), unread(answerQuestion(written, 0, { open: true }, T2)), unread(answerQuestion(written, 0, { option: 0 }, T2))]).toEqual([false, true, true])
    const turned = read(turnDecision(record, 'D1', { turn: true }, T1))
    expect([unread(turned), unread(turnDecision(turned, 'D1', { back: true }, T2))]).toEqual([false, true])
    expect(unread(turnDecision(read(turned, [], ['D1']), 'D1', { back: true }, T2))).toBe(false)
  })
  it('is a way with another outcome when there is a sketch, whatever its reader said: the sketch is of the outcome that stands', () => {
    const sketch = { hash: 'page', at: T0 }, ways = ['Q1.1', 'Q1.2', 'Q1.3', 'D1']
    const plain = defined({
      openQuestions: [{ question: 'How do they get it?', options: [{ text: 'As a file', recommended: true }, { text: 'By mail', outcome: 'The list arrives by mail.' }, { text: 'As a sheet' }] }],
      decisions: [{ text: 'It goes when they press.', reason: 'It is usual.', otherwise: { text: 'It goes every night.', outcome: 'The list is there every morning.' } }],
    })
    const left = (record: SpecRecord): boolean[] => [answerQuestion(record, 0, { option: 1 }, T1), answerQuestion(record, 0, { option: 2 }, T1), turnDecision(record, 'D1', { turn: true }, T1)].map(unread)
    expect(left(read(plain, [], ways))).toEqual([false, false, false])
    // Drawn before it was read, or afterwards.
    const drawn = read(defineIntent(plain, { keep: true }, 'agent', T0, { sketch }), [], ways)
    expect([left(drawn), left(defineIntent(read(plain, [], ways), { keep: true }, 'agent', T0, { sketch }))]).toEqual([[true, false, true], [true, false, true]])
    // Drawn again with the one they took, going back is another outcome too.
    const again = read(defineIntent(answerQuestion(drawn, 0, { option: 1 }, T1), { keep: true }, 'agent', T2, { sketch: { ...sketch, hash: 'another' } }), [], ways)
    expect([again, answerQuestion(again, 0, { option: 0 }, T2), answerQuestion(again, 0, { open: true }, T2)].map(unread)).toEqual([false, true, true])
  })
  it('names every way that was not taken, and says what taking it would change', () => {
    const named = (record: SpecRecord): string[] => otherWays(record).map(({ name, text }) => `${name} ${text}`)
    expect(named(defined())).toEqual(['Q1.2 Semicolon', 'D1 Archived customers are included.'])
    expect(named(turnDecision(answerQuestion(defined(), 0, { option: 1 }, T1), 'D1', { turn: true }, T1))).toEqual(['Q1.1 Comma', 'D1 Archived customers are left out.'])
    expect(otherWays(defined())[1].changes.criteria).toEqual([{ text: 'With 1 archived customer, it is in the file.' }])
  })
  it('is not what the reader itself asked, until somebody answers it', () => {
    const { openQuestions: _asked, ...bare } = input
    const asked = read(defineIntent(newIntent(7, T0), { ...bare, openQuestions: [{ question: 'Which encoding?' }] }, 'agent', T0), [{ about: 'question', text: 'Who can export?', who: 'builder' }])
    const left = leaveToBuilder(answerQuestion(asked, 0, { delegated: true }, T1), 'M1', T1)
    expect(left.openQuestions).toEqual([{ question: 'Which encoding?', delegated: true, settledBy: 'person' }, { question: 'Who can export?', delegated: true }])
    expect(unread(left)).toBe(false)
    expect(unread(answerQuestion(left, 1, { answer: 'Only the owner.' }, T2))).toBe(true)
  })
  it('is what they wrote themselves, and what the agent changed', () => {
    const record = read(defined())
    expect(readerScope(answerQuestion(record, 0, { answer: 'Tabs' }, T1), hash)).toMatchObject({ full: false, body: true, criteria: [] })
    expect(readerScope(turnDecision(record, 'D1', { instead: 'In a second file.' }, T1), hash)).toMatchObject({ body: true, criteria: [] })
    expect(readerScope(changeIntentPart(record, { criterion: 'C1', shown: 'By hand.' }, T1), hash)).toEqual({ full: false, body: false, criteria: ['C1'] })
    const chosen = answerQuestion(record, 0, { option: 1 }, T1)
    expect(readerScope(changeIntentPart(chosen, { criterion: 'C3', text: 'Semicolons, always.' }, T1), hash)).toMatchObject({ body: true, criteria: ['C3'] })
  })
  it('stays as it was for an Intent from before any of this', () => {
    const { openQuestions: _asked, decisions: _decided, found: _found, seeing: _seeing, ...plain } = input
    const old = defineIntent(newIntent(7, T0), { ...plain, criteria: ['It exports the list.'] as never, openQuestions: [{ question: 'Comma?', answer: 'Yes.' }] }, 'agent', T0)
    const seen = { body: hash([old.title, old.problem, old.outcome, '--', '--', 'Comma?=Yes.', '--', 'C1'].join('\n')), criteria: { C1: hash('checkable\nIt exports the list.') }, fullAt: T0 }
    expect(read(old).readerSeen).toMatchObject(seen)
    expect(unread({ ...old, readerSeen: seen })).toBe(false)
    // Nothing was said then of what can be chosen: it stays as it was, and is not read again for that.
    const { whole: _whole, ...before } = read(defined()).readerSeen!, known = { ...defined(), readerSeen: before }
    expect([unread(known), unread(answerQuestion(known, 0, { option: 1 }, T1)), unread(turnDecision(known, 'D1', { turn: true }, T1))]).toEqual([false, false, false])
  })
})

describe('the reading', () => {
  it('leaves each question to whoever can answer it when nobody is settling its marks any more', () => {
    let record = beginReading(defined(), 1, T0)
    expect(intentView(record, hash).stage).toBe('checking')
    record = noteReading(read(record, [{ about: 'question', text: 'Who can export?', who: 'person' }, { about: 'question', text: 'Which encoding?', who: 'project' }, { about: 'question', text: 'Which library?', who: 'builder' }, { about: 'coverage', text: 'Names with commas.', suggestion: 'A name with a comma stays in one column.' }]), 'settling', T0)
    expect(intentView(record, hash).stage).toBe('checking')
    const closed = closeReading(record, hash, T1)
    expect(closed.reading).toEqual({ state: 'done', round: 1, startedAt: T0, endedAt: T1 })
    expect(closed.openQuestions.slice(1)).toEqual([{ question: 'Who can export?' }, { question: 'Which encoding?', delegated: true }, { question: 'Which library?', delegated: true }])
    expect(openMarks(closed).map(mark => mark.about)).toEqual(['coverage'])
    expect(closed.marks.map(mark => mark.settled?.by)).toEqual([undefined, 'builder', 'builder', undefined])
    // It is a question they have not seen: no yes from before covers it.
    expect(closed.wordedAt).toBe(T1)
    expect(intentView(closed, hash)).toMatchObject({ stage: 'asks', asks: 2, small: false, looked: true })
    expect(unread(closed)).toBe(false)
  })

  it('asks the person only what is said to be theirs, and never more than a card may ask', () => {
    const questions = ['One?', 'Two?', 'Three?'].map(text => ({ about: 'question' as const, text, who: 'person' as const }))
    const closed = closeReading(read(defined(), [{ about: 'question', text: 'Whose is it?' }, ...questions]), hash, T1)
    expect(untouchedQuestions(closed).map(item => item.question)).toEqual([SEPARATOR, 'One?', 'Two?'])
    expect(closed.openQuestions.filter(item => item.delegated).map(item => item.question)).toEqual(['Whose is it?', 'Three?'])
  })

  it('keeps in front of the person what an earlier version had asked them, until they answer it', () => {
    // It did not write whose each question was: all of them were theirs, and it was not saved while one was open.
    const now = read(defined({ openQuestions: [{ question: 'Which encoding?', answer: 'UTF-8.' }] }), [{ about: 'question', text: 'Who can export?' }, { about: 'coverage', text: 'Names with commas.' }, ...['One?', 'Two?', 'Three?'].map(text => ({ about: 'question' as const, text }))])
    const { reading: _reading, ...rest } = now, old: SpecRecord = { ...rest, marks: now.marks.map(({ who: _who, ...mark }) => mark) }
    const record = withReaderQuestions(old)
    expect(untouchedQuestions(record).map(item => item.question)).toEqual(['Who can export?', 'One?', 'Two?', 'Three?'])
    expect(openMarks(record).map(mark => mark.about)).toEqual(['coverage'])
    expect(record.updatedAt).toBe(old.updatedAt)
    // They are what the reader asked: nothing new to read, and nothing agrees to it for them.
    expect(intentView(record, hash)).toMatchObject({ stage: 'asks', asks: 4 })
    expect(unread(record)).toBe(false)
    expect(code(() => agree(record, { then: 'save', via: 'app' }, T1))).toBe('not-sufficient')
    const answered = [1, 2, 3, 4].reduce((next, position) => answerQuestion(next, position, position === 1 ? { answer: 'Only the owner.' } : { delegated: true }, T1), record)
    expect(agree(read(answered), { then: 'save', via: 'app' }, T1)).toMatchObject({ state: 'saved', openQuestions: [{ answer: 'UTF-8.' }, { question: 'Who can export?', answer: 'Only the owner.' }, { delegated: true }, { delegated: true }, { delegated: true }] })
    expect(withReaderQuestions(record)).toBe(record)
  })
  it('takes for an earlier version’s neither a question that says whose it is, nor one of a Spec', () => {
    const marked = read(defined(), [{ about: 'question', text: 'Whose is it?' }, { about: 'question', text: 'Who can export?', who: 'person' }])
    expect(openMarks(marked).map(mark => mark.who)).toEqual(['builder', 'person'])
    expect(withReaderQuestions(marked)).toBe(marked)
    const saved = { ...agree(read(defined()), { then: 'save', via: 'app' }, T1), marks: [{ id: 'M1', about: 'question' as const, text: 'Who can export?', state: 'open' as const, at: T0 }] }
    expect(withReaderQuestions(saved)).toBe(saved)
  })

  it('asks with the answers its reader gave to choose from, and has nothing to read again until one is taken', () => {
    const asked = applyReaderPass(defined(), [{ about: 'question', text: 'Who can export?', who: 'person', options: ['Everybody', 'Only the owner'] }], hash, T0, defined(), ['Q1.2', 'D1'])
    const closed = closeReading(asked, hash, T1)
    expect(closed.openQuestions[1]).toEqual({ question: 'Who can export?', options: [{ text: 'Everybody' }, { text: 'Only the owner' }] })
    expect(intentView(closed, hash)).toMatchObject({ stage: 'asks', asks: 2 })
    expect(unread(closed)).toBe(false)
    // Nobody recommended any of them, and what it changes is still to be written.
    const answered = answerQuestion(closed, 1, { option: 1 }, T2)
    expect(answered.openQuestions[1]).toMatchObject({ answer: 'Only the owner', settledBy: 'person' })
    expect(intentView(answered, hash).stage).toBe('unread')
  })

  it('leaves what only the person can answer open until they see it: as a question, or as a decision taken for them', () => {
    const marked = read(defined({ small: true }), [{ about: 'question', text: 'Who can export?', who: 'person' }, { about: 'criterion', criterionId: 'C2', text: 'Which header?' }])
    const worded = defineIntent(marked, { keep: true, criteria: [{ text: 'Everybody can export.', answers: ['M1', 'M2'] }], marks: [{ id: 'M1', answer: 'Everybody.', where: 'conversation' }] } as DefineInput, 'agent', T1)
    expect(openMarks(worded).map(mark => mark.id)).toEqual(['M1'])
    expect(openMarks(defineIntent(marked, { keep: true, openQuestions: [{ question: 'Who may export it?', answers: ['M1'] }] }, 'agent', T1)).map(mark => mark.id)).toEqual(['M2'])
    const decided = defineIntent(marked, { keep: true, decisions: [{ text: 'Everybody can export.', reason: 'The list is public.', answers: ['M1'] }] }, 'agent', T1)
    expect(openMarks(decided).map(mark => mark.id)).toEqual(['M2'])
    expect(decided.marks[0]).toMatchObject({ state: 'resolved', answeredBy: 'D2' })
    // Asking what its reader asked does not make a small change a big one.
    expect(intentView(closeReading(marked, hash, T1), hash).small).toBe(true)
  })

  it('goes on counting the other ways as read when nothing but a criterion changed after the last look', () => {
    const marked = read(defined(), [{ about: 'criterion', criterionId: 'C2', text: 'Which header?' }], ['Q1.2', 'D1'])
    const reworded = closeReading(defineIntent(marked, { keep: true, criteria: [{ id: 'C2', text: 'With no customers, the file has the names of the columns.' }] }, 'agent', T1), hash, T1)
    expect([unread(reworded), unread(answerQuestion(reworded, 0, { option: 1 }, T2)), unread(turnDecision(reworded, 'D1', { turn: true }, T2))]).toEqual([false, false, false])
    // What the rest was read with is another one now: the way it is counts as read, and the others do not.
    const other = closeReading(defineIntent(marked, { outcome: 'The list can be exported as a file.' }, 'agent', T1), hash, T1)
    expect([unread(other), unread(answerQuestion(other, 0, { option: 1 }, T2))]).toEqual([false, true])
  })

  it('leaves to be read what the person decided and nobody has read with the rest', () => {
    const settling = noteReading(read(beginReading(defined(), 2, T0)), 'settling', T0)
    expect(unread(closeReading(settling, hash, T1))).toBe(false)
    expect(unread(closeReading(turnDecision(settling, 'D1', { instead: 'In a second file.' }, T1), hash, T1))).toBe(true)
  })

  it('says what was reworded after the last look, and counts it as read', () => {
    let record = noteReading(read(beginReading(defined(), 2, T0), [{ about: 'criterion', criterionId: 'C2', text: 'Which header?' }]), 'settling', T0)
    record = defineIntent(record, { criteria: [{ id: 'C1', text: 'With 2 active customers, the file has 2 rows.' }, { id: 'C2', text: 'With no customers, the file has the names of the columns and nothing else.' }] }, 'agent', T1)
    const closed = closeReading(record, hash, T1)
    expect(closed.reading).toMatchObject({ state: 'done', round: 2, after: { criteria: ['C2'] } })
    expect(intentView(closed, hash).stage).toBe('ready')
  })

  it('puts no mark on what changed while it was being read, and leaves it to be read', () => {
    const before = defined()
    const edited = changeIntentPart(before, { criterion: 'C1', text: 'With 5 customers, 5 rows.' }, T1)
    const after = applyReaderPass(edited, [{ about: 'criterion', criterionId: 'C1', text: 'About the old wording.' }, { about: 'criterion', criterionId: 'C2', text: 'Which header?' }], hash, T1, before)
    expect(openMarks(after).map(mark => mark.criterionId)).toEqual(['C2'])
    expect(readerScope(after, hash)).toEqual({ full: false, body: false, criteria: ['C1'] })
  })

  it('says that nobody opened the project, also after going on without it', () => {
    const { found: _found, ...blind } = input
    let record = noteReading(defineIntent(newIntent(7, T0), blind, 'agent', T0), 'not-looked', T0)
    expect(intentView(record, hash)).toMatchObject({ stage: 'unread', looked: false })
    record = closeReading(read(beginReading(record, 1, T1)), hash, T1)
    expect(intentView(record, hash).looked).toBe(false)
    expect(intentView(beginReading(defineIntent(record, { found: input.found }, 'agent', T2), 1, T2), hash).looked).toBe(true)
  })

  it('stops with the reason when it fails', () => {
    const failed = noteReading(beginReading(defined(), 1, T0), 'failed', T1, 'The model did not answer.')
    expect(failed.reading).toEqual({ state: 'failed', round: 1, startedAt: T0, endedAt: T1, detail: 'The model did not answer.' })
    expect(intentView(failed, hash).stage).toBe('failed')
  })
})

describe('agreeing', () => {
  it('takes the recommended answers, accepts everything, saves it and says what follows', () => {
    const record = agree(read(defined(), [{ about: 'coverage', text: 'Names with commas.' }]), { then: 'live', via: 'words', said }, T1)
    expect(record).toMatchObject({ state: 'saved', savedAt: T1, agreed: { at: T1, via: 'words', then: 'live', said } })
    expect(record.criteria.every(criterion => criterion.accepted)).toBe(true)
    expect(texts(record)).toContain('C3: The columns are separated by commas.')
    expect(record.openQuestions[0]).toMatchObject({ answer: 'Comma', settledBy: 'recommended' })
    expect(record.marks[0]).toMatchObject({ state: 'dismissed', settled: { by: 'person' } })
  })

  it('leaves what it shows before: the same criteria, not yet accepted', () => {
    const record = read(defined()), shown = asAgreed(record)
    expect(shown).toMatchObject({ state: 'intent', openQuestions: [{ answer: 'Comma', settledBy: 'recommended' }] })
    expect(texts(shown)).toEqual(texts(agree(record, { then: 'save', via: 'app' }, T1)))
    expect(shown.criteria.some(criterion => criterion.accepted)).toBe(false)
    expect(asAgreed(answerQuestion(record, 0, { option: 1 }, T1)).criteria).toEqual(answerQuestion(record, 0, { option: 1 }, T1).criteria)
  })

  it('does not go past what only they can answer, or what nobody has read', () => {
    expect(code(() => agree(read(defined({ openQuestions: [{ question: 'Who can export?' }] })), { then: 'save', via: 'app' }, T1))).toBe('not-sufficient')
    expect(code(() => agree(read(defined(), [{ about: 'question', text: 'Who can export?', who: 'person' }]), { then: 'save', via: 'app' }, T1))).toBe('not-sufficient')
    expect(code(() => agree(defined(), { then: 'save', via: 'app' }, T1))).toBe('not-sufficient')
    expect(code(() => agree(read(defined()), { then: 'save', via: 'app' }, T1, [{ id: 'r1', name: 'web' }, { id: 'r2', name: 'api' }]))).toBe('not-sufficient')
    // What they already settled is not touched.
    expect(agree(answerQuestion(read(defined()), 0, { option: 1 }, T1), { then: 'save', via: 'app' }, T1).openQuestions[0]).toMatchObject({ answer: 'Semicolon', settledBy: 'person' })
  })

  it('is undone while nothing was built, with the recommended answers open again', () => {
    const before = answerQuestion(read(defined({ openQuestions: [...input.openQuestions!, { question: 'Which encoding?', options: [{ text: 'UTF-8', recommended: true }, { text: 'Latin-1' }] }] })), 0, { option: 1 }, T1)
    const agreed = agree(before, { then: 'alone', via: 'app' }, T1)
    const back = reopenIntent({ ...startBuilding({ ...agreed, notStarted: { mode: 'alone', reason: 'x', at: T1 } }, 'alone', T1), conversationId: 'm1' }, T2)
    expect(back).toMatchObject({ state: 'intent', conversationId: 'm1', openQuestions: [{ answer: 'Semicolon', settledBy: 'person' }, { question: 'Which encoding?' }] })
    for (const gone of ['savedAt', 'mode', 'agreed', 'notStarted']) expect(back).not.toHaveProperty(gone)
    expect(back.openQuestions[1]).not.toHaveProperty('answer')
    expect(back.criteria.map(criterion => [criterion.id, criterion.text])).toEqual(before.criteria.map(criterion => [criterion.id, criterion.text]))
    expect(code(() => reopenIntent(recordDecision(agreed, { text: 'x', reason: 'y', by: 'agent' }, T1).record, T2))).toBe('being-built')
    expect(code(() => reopenIntent(defined(), T2))).toBe('invalid-state')
  })

  it('says what goes with it that they may not have looked at one by one', () => {
    const record = read(defined({ careful: ['The file leaves the shop.'], openQuestions: [...input.openQuestions!, { question: 'Which encoding?', options: [{ text: 'UTF-8', recommended: true }, { text: 'Latin-1' }] }] }), [{ about: 'coverage', text: 'Names with commas.' }])
    expect(goesWithYes(answerQuestion(record, 0, { option: 1 }, T1))).toEqual({ took: [{ question: 'Which encoding?', answer: 'UTF-8' }], careful: ['The file leaves the shop.'], setAside: ['Names with commas.'] })
  })

  it('stays saved, with the reason, when its building could not start', () => {
    const saved = agree(read(defined()), { then: 'live', via: 'app' }, T1), noted = noteNotStarted(saved, 'live', { reason: 'The repository has no commit yet.'.padEnd(5_000, '.') }, T2)
    expect(noted).toMatchObject({ state: 'saved', notStarted: { mode: 'live', at: T2 } })
    expect(noted.notStarted!.reason).toMatch(/^The repository has no commit yet\./)
    const building = startBuilding(saved, 'live', T1)
    expect(noteNotStarted(building, 'live', { reason: 'x' }, T2)).toBe(building)
    expect(noteNotStarted(saved, 'alone', { reason: 'It is being built on the laptop.', code: 'built-elsewhere', details: ['the laptop'] }, T2).notStarted).toEqual({ mode: 'alone', reason: 'It is being built on the laptop.', at: T2, code: 'built-elsewhere', details: ['the laptop'] })
  })

  it('and a start they asked for afterwards are two gestures: each is taken back by itself', () => {
    const saved = agree(read(defined()), { then: 'save', via: 'app' }, T1), stoppedAt = undoGesture(startBuilding(saved, 'alone', T2), T2)
    expect(stoppedAt).toMatchObject({ state: 'saved', agreed: { then: 'save' }, savedAt: T1 })
    expect(stoppedAt).not.toHaveProperty('mode')
    expect(undoGesture(stoppedAt, T2).state).toBe('intent')
    expect(undoGesture(startBuilding(agree(read(defined()), { then: 'live', via: 'app' }, T1), 'live', T1), T2).state).toBe('intent')
    expect(code(() => undoGesture(recordDecision(startBuilding(saved, 'live', T1), { text: 'x', reason: 'y', by: 'agent' }, T1).record, T2))).toBe('being-built')
    // Saved before anybody was asked this way: there is no yes to take back.
    const { agreed: _agreed, ...old } = saved
    expect(code(() => undoGesture(old, T2))).toBe('invalid-state')
  })

  it('undone, asks for another yes, and has the marks it had set aside open again', () => {
    const before = dismissMark(read(defined(), [{ about: 'coverage', text: 'Names with commas.' }, { about: 'coverage', text: 'Two people at once.' }]), 'M2', T0)
    const back = reopenIntent(agree(before, { then: 'save', via: 'words', said }, T1), T2)
    expect(back.wordedAt).toBe(T2)
    expect(back.marks).toEqual(before.marks)
  })
})

describe('how the card stands', () => {
  it('follows the Intent from nothing to ready', () => {
    const view = (record: SpecRecord) => intentView(record, hash)
    expect(view(newIntent(7, T0)).stage).toBe('incomplete')
    expect(view(defined())).toMatchObject({ stage: 'unread', asks: 1, small: false, looked: true })
    expect(view(read(defined())).stage).toBe('ready')
    expect(view({ ...read(defined()), autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: T0, changes: [] } }).stage).toBe('checking')
    expect(view(read(defined({ openQuestions: [{ question: 'Who can export?' }] })))).toMatchObject({ stage: 'asks', asks: 1 })
    expect(view(read(defined({ openQuestions: [], small: true })))).toMatchObject({ stage: 'ready', asks: 0, small: true })
    expect(intentView(read(defined()), hash, [{ id: 'r1', name: 'web' }, { id: 'r2', name: 'api' }]).stage).toBe('incomplete')
  })

  it('has another version when what they have in front is not the same, and only then', () => {
    const record = read(defined()), version = cardVersion(record, hash)
    expect(cardVersion(acceptCriteria(record, undefined, T1), hash)).toBe(version)
    expect(cardVersion(defineIntent(record, { found: { places: [{ path: 'src/a.ts', why: '' }] } }, 'agent', T1), hash)).toBe(version)
    const changed = [changeIntentPart(record, { criterion: 'C1', shown: 'By hand.' }, T1), answerQuestion(record, 0, { option: 1 }, T1), turnDecision(record, 'D1', { turn: true }, T1), defineIntent(record, { seeing: 'Somewhere else.' }, 'agent', T1), applyReaderPass(record, [{ about: 'coverage', text: 'Names with commas.' }], hash, T1)]
    for (const other of changed) expect(cardVersion(other, hash)).not.toBe(version)
    // Settling a mark is not a change of what the Intent says: a yes in words still stands.
    const marked = changed[4]
    expect(defineIntent(marked, { marks: [{ id: 'M1', answer: 'The writer quotes them.', where: 'src/files/write.ts' }] }, 'agent', T2).wordedAt).toBe(T0)
    expect(cardVersion(dismissMark(marked, 'M1', T2), hash)).toBe(version)
  })

  it('has the same words while only what comes and goes with a reading changes', () => {
    const words = (record: SpecRecord): string => intentView(record, hash).words
    const record = defined(), marked = read(record, [{ about: 'coverage', text: 'Names with commas.' }, { about: 'question', text: 'Which encoding?', who: 'project' }])
    expect([words(marked), words(closeReading(marked, hash, T1))]).toEqual([words(record), words(record)])
    expect(words(closeReading(read(record, [{ about: 'question', text: 'Who can export?', who: 'person' }]), hash, T1))).not.toBe(words(record))
    expect(words(answerQuestion(record, 0, { delegated: true }, T1))).not.toBe(words(record))
  })

  it('stands as its step furthest behind when it is a plan, says how the first one stands, and counts a question once', () => {
    const ready = { ...read(defined()), id: 1 }, asks = { ...read(defined({ openQuestions: [{ question: 'Who?' }, { question: 'When?' }, { question: `${SEPARATOR.toLowerCase()} ` }] })), id: 2 }
    expect(planView([ready, asks], hash)).toMatchObject({ stage: 'asks', asks: 3, small: false, looked: true, first: { id: 1, stage: 'ready', asks: 1 } })
    expect(planView([asks], hash, { starts: { ...ready, state: 'saved' } }).first).toEqual({ id: 1, stage: 'ready', asks: 0 })
    expect(planView([ready], hash).version).not.toBe(planView([ready, asks], hash).version)
    // A yes to a plan is not a yes to the same steps in another order, also when it waited for the reading.
    const inOrder = planView([ready, asks], hash), swapped = planView([asks, ready], hash)
    expect([swapped.version === inOrder.version, swapped.words === inOrder.words]).toEqual([false, false])
  })
})
