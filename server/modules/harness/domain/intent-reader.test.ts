import { describe, expect, it } from 'vitest'
import { acceptCriteria, newIntent, proposeIntent } from '../../specs/domain/spec-record'
import { READER_MARK_LIMIT, READER_SYSTEM_PROMPT, intentText, parseReaderAnswer, readerUserPrompt } from './intent-reader'

const NOW = '2026-12-18T10:00:00.000Z'
const record = acceptCriteria(proposeIntent(newIntent(1, NOW), { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
  criteria: [{ text: 'There is an Export button.' }, { text: 'It works well with many customers.' }, { text: 'It looks tidy.', kind: 'judgement' }],
  constraints: ['No new dependency.'], openQuestions: [{ question: 'Comma or semicolon?', delegated: true }] }, 'agent', NOW), undefined, NOW)
const FULL = { full: true, body: true, criteria: ['C1', 'C2', 'C3'] }

describe('the fresh reader', () => {
  it('is given only the Intent, with each criterion and who judges it', () => {
    const text = intentText(record)
    expect(text).toContain('- C2: It works well with many customers.')
    expect(text).toContain('- C3 (for the person to judge): It looks tidy.')
    expect(text).toContain('Out of scope: none')
    expect(text).toContain('Comma or semicolon? Left for the builder to decide.')
    expect(readerUserPrompt(record, FULL)).toBe(text)
    expect(READER_SYSTEM_PROMPT).toContain('An empty list is a good answer.')
    // The person reads the marks beside what they wrote: same language.
    expect(READER_SYSTEM_PROMPT).toContain('in the language the specification is written in')
  })

  it('is told what to judge when only part changed', () => {
    expect(readerUserPrompt(record, { full: false, body: false, criteria: ['C2'] })).toMatch(/Judge only the criteria C2\. Do not mark anything else/)
    expect(readerUserPrompt(record, { full: false, body: true, criteria: [] })).toMatch(/Judge only whether the criteria as a whole cover the outcome/)
  })

  it('has its answer read as marks, whatever surrounds the JSON', () => {
    const answer = 'Here it is:\n```json\n{"marks":[{"about":"criterion","criterion":"C2","text":"\\"works well\\" cannot be observed.","suggestion":"It exports 10,000 customers in under 5 seconds."},{"about":"coverage","text":"Nothing covers an empty list."},{"about":"question","text":"Which encoding?"}]}\n```'
    expect(parseReaderAnswer(answer, record, FULL)).toEqual([
      { about: 'criterion', criterionId: 'C2', text: '"works well" cannot be observed.', suggestion: 'It exports 10,000 customers in under 5 seconds.' },
      { about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?' }])
    expect(parseReaderAnswer('{"marks":[]}', record, FULL)).toEqual([])
  })

  it('cannot mark what it was not asked about, a criterion that does not exist, or one that is the person’s to judge', () => {
    const answer = JSON.stringify({ marks: [{ about: 'criterion', criterion: 'C1', text: 'a' }, { about: 'criterion', criterion: 'C2', text: 'b' }, { about: 'criterion', criterion: 'C3', text: 'subjective' }, { about: 'criterion', criterion: 'C9', text: 'c' }, { about: 'coverage', text: 'd' }, { about: 'style', text: 'e' }, { about: 'question', text: '' }] })
    expect(parseReaderAnswer(answer, record, { full: false, body: false, criteria: ['C2'] })).toEqual([{ about: 'criterion', criterionId: 'C2', text: 'b' }])
    expect(parseReaderAnswer(answer, record, FULL)!.map(mark => mark.criterionId ?? mark.about)).toEqual(['C1', 'C2', 'coverage'])
    const many = JSON.stringify({ marks: Array.from({ length: 20 }, (_, index) => ({ about: 'question', text: `q${index}` })) })
    expect(parseReaderAnswer(many, record, FULL)).toHaveLength(READER_MARK_LIMIT)
  })

  it('treats an answer that is not the JSON asked for as a failure, never as "no marks"', () => {
    expect(parseReaderAnswer('It all looks fine to me.', record, FULL)).toBeUndefined()
    expect(parseReaderAnswer('{"notes":[]}', record, FULL)).toBeUndefined()
    expect(parseReaderAnswer('{"marks": [', record, FULL)).toBeUndefined()
  })
})
