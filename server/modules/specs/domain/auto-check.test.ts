import { describe, expect, it } from 'vitest'
import { applyReaderPass, newIntent, openMarks, readerScope, type ReaderFinding, type SpecRecord } from './spec-record'
import { defineIntent, type DefineInput } from './intent-card'
import { beginAutoCheck, finishAutoCheck, mayReadAgain, nextPass, settleMarks } from './auto-check'

const T = '2026-12-22T10:00:00.000Z'
const hash = (text: string): string => text
const intent = (over: DefineInput = {}): SpecRecord => defineIntent(newIntent(1, T), { title: 'Export', problem: 'By hand.', outcome: 'A CSV.', criteria: [{ text: 'There is a button.' }, { text: 'It is fast.' }], ...over }, 'agent', T)
const read = (record: SpecRecord, findings: ReaderFinding[]): SpecRecord => applyReaderPass(record, findings, hash, T)
const marked = (findings: ReaderFinding[], over: DefineInput = {}): SpecRecord => read(nextPass(beginAutoCheck(intent(over), T), T), findings)
const SEPARATOR = { question: 'Comma?', options: [{ text: 'Comma', recommended: true, criteria: [{ text: 'It uses commas.' }] }, { text: 'Tab' }] }
const kinds = (record: SpecRecord): string[] => record.autoCheck!.changes.map(change => `${change.kind} ${change.criterionId ?? change.text}`)
const added = (text: string): ReaderFinding => ({ about: 'coverage', text: `Nothing covers: ${text}`, suggestion: text })

describe('beginning', () => {
  it('accepts every criterion and takes the recommended answers, and writes it down', () => {
    const begun = beginAutoCheck(intent({ openQuestions: [SEPARATOR, { question: 'Name?', answer: 'export.csv' }] }), T)
    expect(begun.criteria.map(({ id, text, accepted }) => [id, text, accepted])).toEqual([['C1', 'There is a button.', true], ['C2', 'It is fast.', true], ['C3', 'It uses commas.', true]])
    expect(begun.openQuestions).toMatchObject([{ question: 'Comma?', answer: 'Comma' }, { question: 'Name?', answer: 'export.csv' }])
    expect(begun.autoCheck).toMatchObject({ state: 'running', pass: 0, maxPasses: 2 })
    expect(kinds(begun)).toEqual(['accepted C1', 'accepted C2', 'accepted C3'])
  })
  it('leaves a question that nobody recommends an answer for as it is', () => {
    expect(beginAutoCheck(intent({ openQuestions: [{ question: 'Who may see it?' }] }), T).openQuestions).toEqual([{ question: 'Who may see it?' }])
  })
  it('is refused when only the person can write what is missing', () => {
    expect(() => beginAutoCheck(intent({ outcome: '' }), T)).toThrow(expect.objectContaining({ code: 'not-sufficient', details: ['It does not say what will be true when it is done.'] }))
    expect(() => beginAutoCheck(intent(), T, [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }])).toThrow(expect.objectContaining({ code: 'not-sufficient' }))
  })
  it('never takes advice an older reader gave as if it were a criterion: it has the Intent read again', () => {
    const old = read(intent(), [{ about: 'criterion', criterionId: 'C2', text: 'Vague.', suggestion: 'Replace [X] with a measurable check.' }])
    const begun = beginAutoCheck({ ...old, marks: old.marks.map(({ asWritten: _written, ...mark }) => mark) }, T)
    expect(begun.criteria.map(criterion => criterion.text)).toEqual(['There is a button.', 'It is fast.'])
    expect(begun.readerSeen).toBeUndefined()
    expect(openMarks(begun)).toEqual([])
  })
  it('looks once at a small change, and twice at the rest', () => {
    const looks = (over: DefineInput): number => {
      let record = beginAutoCheck(intent(over), T), count = 0
      while (mayReadAgain(record)) { record = nextPass(record, T); count += 1 }
      return count
    }
    expect([looks({ small: true }), looks({}), looks({ small: true, careful: ['It deletes what they wrote.'] })]).toEqual([1, 2, 2])
  })
})

describe('settling', () => {
  it('leaves to the builder what they or the project can answer, and never what only the person can', () => {
    const record = settleMarks(marked([{ about: 'question', text: 'Which files?', who: 'project' }, { about: 'question', text: 'Who may see it?', who: 'person' }]), T)
    expect(record.openQuestions).toEqual([{ question: 'Which files?', delegated: true }])
    expect(openMarks(record).map(mark => mark.text)).toEqual(['Who may see it?'])
  })
  it('takes the suggestions as they are written, accepted, with what they replaced', () => {
    const record = settleMarks(marked([{ about: 'criterion', criterionId: 'C2', text: 'Vague.', suggestion: 'It starts at once.' }, { about: 'criterion', criterionId: 'C2', text: 'Also vague.' }, added('The file downloads.')]), T)
    expect(record.criteria.map(({ id, text, accepted }) => [id, text, accepted])).toEqual([['C1', 'There is a button.', true], ['C2', 'It starts at once.', true], ['C3', 'The file downloads.', true]])
    expect(openMarks(record)).toEqual([])
    expect(record.autoCheck!.changes.slice(2)).toEqual([{ kind: 'reworded', pass: 1, criterionId: 'C2', text: 'It starts at once.', before: 'It is fast.' }, { kind: 'added', pass: 1, criterionId: 'C3', text: 'The file downloads.' }])
  })
  it('sets aside a suggestion that is already a criterion, and leaves open what has none', () => {
    expect(settleMarks(marked([added('There is a button.'), { about: 'criterion', criterionId: 'C2', text: 'Vague.' }]), T).marks.map(mark => mark.state)).toEqual(['dismissed', 'open'])
  })
  it('adds two criteria at most, however often it is read, and leaves the rest in sight of whoever builds it', () => {
    const first = settleMarks(marked([added('A.'), added('B.'), added('C.')]), T)
    expect(first.criteria.map(item => item.text)).toEqual(['There is a button.', 'It is fast.', 'A.', 'B.'])
    expect(first.openQuestions).toEqual([{ question: 'Nothing covers: C.', delegated: true }])
    const second = settleMarks(read(nextPass(first, T), [added('D.')]), T)
    expect(second.criteria).toHaveLength(4)
    expect(openMarks(second)).toEqual([])
  })
  it('never makes a small change longer than one', () => {
    const four = { small: true, criteria: ['A.', 'B.', 'C.', 'D.'].map(text => ({ text })) }
    const record = settleMarks(marked([added('E.')], four), T)
    expect(record.criteria).toHaveLength(4)
    expect(record.openQuestions).toEqual([{ question: 'Nothing covers: E.', delegated: true }])
  })
  it('leaves for the person what the Intent has no room for', () => {
    const full = { ...marked([{ about: 'question', text: 'One more?' }]), openQuestions: Array.from({ length: 20 }, (_, index) => ({ question: `Q${index}`, delegated: true as const })) }
    expect(openMarks(settleMarks(full, T))).toHaveLength(1)
  })
})

describe('ending', () => {
  it('saves with the account of what was settled, and nothing is left to be read', () => {
    const saved = finishAutoCheck(settleMarks(marked([{ about: 'criterion', criterionId: 'C2', text: 'Vague.', suggestion: 'It starts at once.' }]), T), hash, T)
    expect(saved).toMatchObject({ state: 'saved', savedAt: T, autoCheck: { state: 'saved', endedAt: T } })
    expect(readerScope(saved, hash)).toMatchObject({ full: false, criteria: [] })
  })
  it('waits for the person with what only they can answer, as a question of the Intent', () => {
    const ended = finishAutoCheck(settleMarks(marked([{ about: 'question', text: 'Who may see it?', who: 'person' }]), T), hash, T)
    expect(ended).toMatchObject({ state: 'intent', openQuestions: [{ question: 'Who may see it?' }], autoCheck: { state: 'needs-you', reason: 'marks' } })
  })
  it('waits for the person at a mark nobody has a wording for', () => {
    expect(finishAutoCheck(marked([{ about: 'criterion', criterionId: 'C2', text: 'Vague.' }]), hash, T)).toMatchObject({ state: 'intent', autoCheck: { state: 'needs-you', reason: 'marks' } })
  })
})
