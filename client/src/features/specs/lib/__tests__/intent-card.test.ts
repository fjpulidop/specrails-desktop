import { describe, expect, it } from 'vitest'
import { archived, intentRecord, intentStanding, separator } from '../../components/intent-card/__tests__/intent-fixtures'
import { asAgreed, cardSays, firstUnanswered, isAside, isBlank, marksSomethingNew, planSays, saysLess, saysTheSame, seenNow, standingAnswer, unanswered, withOrder, withRecommended, withTheirs } from '../intent-card'
import type { SpecCriterion, SpecRecord } from '../spec-record'

const [first, second] = intentRecord().criteria as [SpecCriterion, SpecCriterion]
const texts = (record: SpecRecord): string[] => asAgreed(record).map((criterion) => criterion.text)

describe('the criteria as agreeing leaves them', () => {
  it('are the ones there are, with what the recommended answers would write', () => {
    const record = intentRecord({ criteria: [first, second], openQuestions: [separator()] })
    expect(asAgreed(record).map(({ text, recommended }) => [text, recommended])).toEqual([[first.text, undefined], [second.text, undefined], ['The file opens in columns in a spreadsheet in Spanish.', 'What separates the columns?']])
  })

  it('say a criterion in its new words when the recommended answer rewords it, and what it said before', () => {
    const question = { question: 'How many rows?', options: [{ text: 'All', recommended: true as const, criteria: [{ id: 'C1', text: 'The file has every row.' }, { id: 'C9', text: 'Of one that is not there any more.' }] }] }
    expect(asAgreed(intentRecord({ criteria: [first, second], openQuestions: [question] }))).toEqual([{ ...first, text: 'The file has every row.', before: first.text, recommended: 'How many rows?' }, second])
  })

  it('are what is written once the person has chosen, or left it to the agent', () => {
    for (const settled of [{ answer: 'Comma', settledBy: 'person' as const }, { delegated: true }]) expect(texts(intentRecord({ criteria: [first], openQuestions: [separator(settled)] }))).toEqual([first.text])
  })

  it('leave out what is retired, and never say one twice', () => {
    const same = { question: 'Which file?', options: [{ text: 'This one', recommended: true as const, criteria: [{ text: first.text }] }] }
    expect(texts(intentRecord({ criteria: [first, { ...second, retiredBy: 'A1' }], openQuestions: [same] }))).toEqual([first.text])
  })
})

describe('whose each question is', () => {
  const record = intentRecord({ openQuestions: [
    { question: 'Where does the code go?', delegated: true }, separator(), archived(),
    { question: 'Which name?', delegated: true, settledBy: 'person' }, { question: 'Who?', answer: 'The owner', settledBy: 'person' },
  ] })
  it('is theirs, unless it was left to whoever builds it or its recommended answer was taken without asking them', () => {
    expect(record.openQuestions.map(isAside)).toEqual([true, false, false, false, false])
    expect(isAside(separator({ answer: 'Semicolon', settledBy: 'recommended' }))).toBe(true)
  })
  it('has the answer that stands: theirs, or the recommended one', () => {
    expect(record.openQuestions.map(standingAnswer)).toEqual([undefined, 'Semicolon', undefined, undefined, 'The owner'])
  })
  it('waits for them only when nothing is recommended', () => {
    expect([withRecommended(record), unanswered(record), firstUnanswered(record)]).toEqual([1, 1, 2])
    expect(firstUnanswered(intentRecord({ openQuestions: [separator()] }))).toBeNull()
  })
})

describe('what the card said when they pressed', () => {
  const before = intentRecord({ openQuestions: [separator()] })
  const seen = cardSays(before)
  it('is the same when nothing they agree to changes, whatever is found or left to the agent meanwhile', () => {
    const after = { ...before, marks: [{ id: 'M1', about: 'coverage' as const, text: 'x', state: 'open' as const, at: '' }], openQuestions: [...before.openQuestions, { question: 'Where does the code go?', delegated: true }], reading: undefined }
    expect(saysTheSame(cardSays(after), seen)).toBe(true)
  })

  it('has in it what is marked once it is read, and not before: no card shows it until then', () => {
    const marked = { ...before, marks: [{ id: 'M1', about: 'coverage' as const, text: 'x', state: 'open' as const, at: '' }] }
    const [whileRead, onceRead] = (['checking', 'ready'] as const).map((stage) => seenNow(intentStanding(marked, { stage })))
    expect([whileRead!, onceRead!].map((had) => marksSomethingNew(cardSays(marked), had))).toEqual([true, false])
    expect(saysTheSame(whileRead!, onceRead!)).toBe(true)
  })

  it('is the same when the recommended answer they had in front is taken before they agree', () => {
    const plain = { question: 'How many days is it kept?', options: [{ text: 'Thirty', recommended: true as const }, { text: 'Ten' }] }
    const had = { ...before, openQuestions: [plain] }
    expect(saysTheSame(cardSays({ ...had, openQuestions: [{ ...plain, answer: 'Thirty', settledBy: 'recommended' }] }), cardSays(had))).toBe(true)
  })

  it.each<[string, Partial<SpecRecord>]>([
    ['the outcome', { outcome: 'Something else.' }],
    ['what it is called', { title: 'Download the customers' }],
    ['what its last criteria wait for', { completes: 'which columns the file has' }],
    ['how it looks', { sketch: { hash: 'h2', at: '' } }],
    ['where it is built', { repositoryIds: ['r2'] }],
    ['who judges a criterion', { criteria: before.criteria.map((criterion) => ({ ...criterion, kind: 'judgement' as const })) }],
    ['how a criterion is shown', { criteria: before.criteria.map((criterion) => criterion.id === 'C1' ? { ...criterion, shown: 'Another way.' } : criterion) }],
    ['what they want kept out', { outOfScope: [] }],
    ['a danger that is said now', { careful: ['they asked to be forgotten.'] }],
    ['what an answer would write', { openQuestions: [separator({ options: [{ text: 'Tab', recommended: true }] })] }],
  ])('is not when %s changes', (_what, over) => { expect(saysTheSame(cardSays({ ...before, ...over }), seen)).toBe(false) })

  it('says less when something was taken out of it and the rest is as it was', () => {
    const gone = { ...before, criteria: before.criteria.slice(1), seeing: undefined }
    expect([gone, { ...gone, outcome: 'Something else.' }, before].map((now) => saysLess(cardSays(now), seen))).toEqual([true, false, false])
  })

  it('has in it where they say themselves that it is built', () => {
    const after = { ...before, repositoryIds: ['r1', 'r2'] }
    expect(saysTheSame(cardSays(after), withTheirs(seen, { repositories: ['r1', 'r2'] }, before, after))).toBe(true)
  })

  it('has in it what they answer afterwards, with the criteria it writes, and nothing that somebody else wrote', () => {
    const wrote = [{ id: 'C5', text: 'The file opens in columns in a spreadsheet in English.' }]
    const after = { ...before, openQuestions: [{ ...separator(), answer: 'Comma', settledBy: 'person' as const, wrote }], criteria: [...before.criteria, { id: 'C5', text: wrote[0]!.text, kind: 'checkable' as const, accepted: false, proposedBy: 'agent' as const }], careful: ['whoever opens it in Spanish will see it all in one column.'] }
    const item = { question: 0, asked: 'What separates the columns?', option: 1 }
    expect(saysTheSame(cardSays(after), withTheirs(seen, item, before, after))).toBe(true)
    const others = { ...after, outcome: 'Something else.' }
    expect(saysTheSame(cardSays(others), withTheirs(seen, item, before, others))).toBe(false)
  })

  it('is told apart by step in a plan', () => {
    const step = intentRecord({ id: 12 })
    expect(saysTheSame(cardSays(before, step), cardSays(before, { ...step, title: 'Another' }))).toBe(false)
    expect(cardSays(before, step).size).toBe(cardSays(before).size + cardSays(step).size)
  })

  it('is in a plan the order of its steps too, which can be theirs', () => {
    const [one, two] = [intentRecord({ id: 11 }), intentRecord({ id: 12 })], had = planSays([11, 12], cardSays(one, two))
    const [moved, shorter] = [planSays([12, 11], cardSays(one, two)), planSays([12], cardSays(two))]
    expect([saysTheSame(moved, had), saysTheSame(moved, withOrder(had, [12, 11]))]).toEqual([false, true])
    expect([saysLess(moved, had), saysLess(shorter, had), saysTheSame(shorter, withOrder(had, [12]))]).toEqual([false, true, true])
  })
})

it('is blank until somebody writes something in it', () => {
  const blank = intentRecord({ outcome: ' ', problem: '', criteria: [], openQuestions: [] })
  expect(isBlank(blank)).toBe(true)
  expect(isBlank({ ...blank, openQuestions: [separator()] })).toBe(false)
})
