import { describe, expect, it } from 'vitest'
import { applyReaderPass, newIntent, openMarks, proposeIntent, type ReaderFinding, type SpecRecord } from './spec-record'
import { beginAutoCheck, saveAutoChecked, settleMarks } from './auto-check'

const T = '2026-12-22T10:00:00.000Z'
const hash = (text: string): string => text
const intent = (over: Parameters<typeof proposeIntent>[1] = {}): SpecRecord => proposeIntent(newIntent(1, T), { title: 'Export', problem: 'By hand.', outcome: 'A CSV.', criteria: [{ text: 'There is a button.' }, { text: 'It is fast.' }], ...over }, 'agent', T)
const read = (record: SpecRecord, findings: ReaderFinding[]): SpecRecord => applyReaderPass(record, findings, hash, T)

describe('beginning', () => {
  it('accepts every criterion and leaves every unanswered question to the agent, and writes it down', () => {
    const begun = beginAutoCheck(intent({ openQuestions: [{ question: 'Comma?' }, { question: 'Name?', answer: 'export.csv' }] }), T)
    expect(begun.criteria.every(criterion => criterion.accepted)).toBe(true)
    expect(begun.openQuestions).toEqual([{ question: 'Comma?', delegated: true }, { question: 'Name?', answer: 'export.csv' }])
    expect(begun.autoCheck).toMatchObject({ state: 'running', pass: 0, maxPasses: 4 })
    expect(begun.autoCheck!.changes.map(change => [change.kind, change.criterionId ?? change.text])).toEqual([['accepted', 'C1'], ['accepted', 'C2'], ['delegated', 'Comma?']])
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
})

describe('settling', () => {
  const marked = (findings: ReaderFinding[]): SpecRecord => read(beginAutoCheck(intent(), T), findings)
  it('leaves a question to the agent, never sets it aside', () => {
    const { record, rewrote } = settleMarks(marked([{ about: 'question', text: 'Which files?' }]), T, { rewrite: true })
    expect(record.openQuestions).toEqual([{ question: 'Which files?', delegated: true }])
    expect(record.marks[0]!.state).toBe('resolved')
    expect(rewrote).toBe(false)
  })
  it('takes the suggestions as they are written, accepted, with what they replaced', () => {
    const { record, rewrote } = settleMarks(marked([{ about: 'criterion', criterionId: 'C2', text: 'Vague.', suggestion: 'It starts within 2 s.' }, { about: 'criterion', criterionId: 'C2', text: 'Also vague.' }, { about: 'coverage', text: 'No download.', suggestion: 'The file downloads.' }]), T, { rewrite: true })
    expect(record.criteria.map(({ id, text, accepted }) => [id, text, accepted])).toEqual([['C1', 'There is a button.', true], ['C2', 'It starts within 2 s.', true], ['C3', 'The file downloads.', true]])
    expect(openMarks(record)).toEqual([])
    expect(rewrote).toBe(true)
    expect(record.autoCheck!.changes.slice(2)).toEqual([{ kind: 'reworded', pass: 0, criterionId: 'C2', text: 'It starts within 2 s.', before: 'It is fast.' }, { kind: 'added', pass: 0, criterionId: 'C3', text: 'The file downloads.' }])
  })
  it('sets aside a suggestion that is already a criterion, and leaves open what has none', () => {
    const { record, rewrote } = settleMarks(marked([{ about: 'coverage', text: 'No button.', suggestion: 'There is a button.' }, { about: 'criterion', criterionId: 'C2', text: 'Vague.' }]), T, { rewrite: true })
    expect(record.marks.map(mark => mark.state)).toEqual(['dismissed', 'open'])
    expect(rewrote).toBe(false)
  })
  it('in the last reading settles only the questions', () => {
    const { record } = settleMarks(marked([{ about: 'question', text: 'Which?' }, { about: 'coverage', text: 'No download.', suggestion: 'The file downloads.' }]), T, { rewrite: false })
    expect(record.criteria).toHaveLength(2)
    expect(openMarks(record).map(mark => mark.about)).toEqual(['coverage'])
  })
  it('leaves for the person what the Intent has no room for', () => {
    const full = { ...marked([{ about: 'question', text: 'One more?' }]), openQuestions: Array.from({ length: 20 }, (_, index) => ({ question: `Q${index}`, delegated: true })) }
    expect(openMarks(settleMarks(full, T, { rewrite: true }).record)).toHaveLength(1)
  })
})

it('saves with the account of what was settled', () => {
  expect(saveAutoChecked(read(beginAutoCheck(intent(), T), []), T)).toMatchObject({ state: 'saved', savedAt: T, autoCheck: { state: 'saved', endedAt: T } })
})
