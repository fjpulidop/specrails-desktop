import { describe, expect, it } from 'vitest'
import { acceptCriteria, applyReaderPass, dismissMark, newIntent, proposeIntent } from '../../specs/domain/spec-record'
import { READER_MARK_LIMIT, READER_MEMORY_LIMIT, READER_SYSTEM_PROMPT, intentText, parseReaderAnswer, readerUserPrompt } from './intent-reader'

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

  it('is told what the author already set aside, and what is still in front of them, so it does not say it again', () => {
    // A fresh reader remembers nothing: without this, "it is fine as it is" would have to be said at every reading.
    const read = applyReaderPass(record, [{ about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?' }, { about: 'criterion', criterionId: 'C2', text: '"works well" cannot be observed.' }], text => text, NOW)
    const aside = dismissMark(dismissMark(read, 'M1', NOW), 'M3', NOW)
    const again = readerUserPrompt(aside, { full: false, body: true, criteria: [] })
    expect(again).toMatch(/decided the specification is fine as it is on each of them\. Do not raise them again, in these words or in others:\n- Nothing covers an empty list\.\n\nThese remarks are already in front of the author\. Do not repeat them:\n- Which encoding\?$/)
    // A remark about one criterion goes with that criterion's wording, which is judged again only when it changes.
    expect(again).not.toContain('"works well" cannot be observed.')
    expect(readerUserPrompt(aside, FULL)).toContain('- Nothing covers an empty list.')
    // Only the latest ones: the prompt does not grow with every reading.
    const many = Array.from({ length: READER_MEMORY_LIMIT + 5 }, (_, index) => ({ about: 'coverage' as const, text: `Remark ${index + 1}.` }))
    const long = readerUserPrompt(applyReaderPass(record, many, text => text, NOW), { full: false, body: true, criteria: [] })
    expect(long).not.toContain('- Remark 5.')
    expect(long).toContain(`- Remark ${READER_MEMORY_LIMIT + 5}.`)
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

  it('keeps a suggestion only as a criterion could stand: no identifier in front, never cut short', () => {
    const answer = (suggestion: string) => JSON.stringify({ marks: [{ about: 'criterion', criterion: 'C2', text: 'Vague.', suggestion }, { about: 'coverage', text: 'No download.', suggestion }] })
    const read = (suggestion: string) => parseReaderAnswer(answer(suggestion), record, { full: true, body: true, criteria: [] })!.map(finding => finding.suggestion)
    expect(read('C2: It exports in 5 s.')).toEqual(['It exports in 5 s.', 'It exports in 5 s.'])
    expect(read('C2 is exported too.')).toEqual(['C2 is exported too.', 'C2 is exported too.'])
    expect(read('x'.repeat(601))).toEqual([undefined, undefined])
  })
})
