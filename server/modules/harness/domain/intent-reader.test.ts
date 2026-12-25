import { describe, expect, it } from 'vitest'
import { beginReading, defineIntent, settleMark } from '../../specs/domain/intent-card'
import { acceptCriteria, applyReaderPass, dismissMark, newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { READER_MARK_LIMIT, READER_MEMORY_LIMIT, READER_SYSTEM_PROMPT, intentText, parseReaderAnswer, readerUserPrompt } from './intent-reader'

const NOW = '2026-12-18T10:00:00.000Z'
const record = acceptCriteria(defineIntent(newIntent(1, NOW), {
  title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
  criteria: [{ text: 'There is an Export button.', shown: 'a test that finds it' }, { text: 'It works well with many customers.' }, { text: 'It looks tidy.', kind: 'judgement' }],
  constraints: ['No new dependency.'],
  openQuestions: [
    { question: 'Comma or semicolon?', delegated: true },
    { question: 'Which name does the file get?', answer: 'customers.csv' },
    { question: 'Who can export?', changes: 'whether the shop staff see the button', options: [{ text: 'Only the owner', recommended: true, criteria: [{ text: 'Staff do not see Export.' }] }, { text: 'Everybody' }] },
  ],
  decisions: [{ text: 'It exports what the filter shows.', reason: 'It is what they have in front.', otherwise: { text: 'It exports everybody.', criteria: [{ id: 'C1', text: 'Export ignores the filter.' }] } }],
  careful: ['The file carries the addresses of people.'],
}, 'agent', NOW), undefined, NOW)
const FULL = { full: true, body: true, criteria: ['C1', 'C2', 'C3'] }
const answer = (...marks: unknown[]): string => JSON.stringify({ marks })

describe('the fresh reader', () => {
  it('has in front all that whoever builds it will have, so that it does not ask for it', () => {
    const text = intentText(record)
    expect(text).toContain('- C1: There is an Export button.\n  Shown by: a test that finds it')
    expect(text).toContain('- C3 (for the person to judge): It looks tidy.')
    expect(text).toContain('Decided:\n- It exports what the filter shows. Why: It is what they have in front. The other way, which the person can still take: It exports everybody. Then: C1 says "Export ignores the filter."')
    expect(text).toContain('Answered by the person:\n- Which name does the file get? customers.csv')
    expect(text).toContain('has not answered yet:\n- Who can export? (whether the shop staff see the button)\n  - Only the owner (recommended). Then: "Staff do not see Export."\n  - Everybody.')
    expect(text).toContain('Left to whoever builds it:\n- Comma or semicolon?')
    const seen = intentText({ ...record, sketch: { hash: 'h', at: NOW, note: 'The button beside the search' }, pictures: [{ id: 'p1', name: 'list.png' }] })
    expect(seen).toContain('There is a sketch of how it will look, which the person has in front and whoever builds it will have: The button beside the search')
    expect(seen).toContain('The person sent pictures while it was defined.')
    expect(text).toContain('to be careful with:\n- The file carries the addresses of people.')
    // What there is none of is not said.
    expect(text).not.toContain('Out of scope')
  })

  it('has the rules of the project, what was found in it and the rest of the plan', () => {
    const seen: SpecRecord = { ...record, found: { at: NOW, places: [{ path: 'web/customers.js', symbol: 'renderList', why: 'where the list is painted' }], today: 'The list is painted from the API.', commands: ['npm test'] } }
    const step = (title: string): SpecRecord => defineIntent(newIntent(2, NOW), { title, problem: 'p', outcome: `${title} is there.`, criteria: [{ text: `${title} can be seen.` }], decisions: [{ text: `${title} is blue.`, reason: 'As the rest.' }] }, 'agent', NOW)
    const prompt = readerUserPrompt(seen, FULL, { guide: 'No new dependencies.', before: [step('The list')], beside: [step('The import')] })
    expect(prompt).toContain("The project's rules, from its own guides:\nNo new dependencies.")
    expect(prompt).toContain('- web/customers.js (renderList): where the list is painted\n- How it works today: The list is painted from the API.\n- A command that works: npm test')
    expect(prompt).toContain('Step 1. The list\nOutcome: The list is there.\n- The list can be seen.')
    expect(prompt).toContain('- The list is blue. Why: As the rest.\n- The import is blue. Why: As the rest.')
    // A step that comes later says what was decided in it, not that it will be there.
    expect(prompt).not.toContain('The import can be seen.')
    expect(prompt.indexOf('No new dependencies.')).toBeLessThan(prompt.indexOf('Export customers'))
  })

  it('has what the person decided in earlier Specs, and tells their answers from the ones that were taken for them', () => {
    const settled: SpecRecord = { ...record, openQuestions: [{ question: 'Which name?', answer: 'customers.csv', settledBy: 'person' }, { question: 'With a header?', answer: 'Yes', settledBy: 'recommended' }] }
    const prompt = readerUserPrompt(settled, FULL, { decided: '- Prices without tax. (Spec 3, Invoices)' })
    expect(prompt).toContain('in earlier Specs (the newest first, and it wins):\n- Prices without tax. (Spec 3, Invoices)')
    expect(prompt).toContain('- With a header? Yes\n\nAnswered by the person:\n- Which name? customers.csv\n')
  })

  it('says no more of one step than there is room for when the whole plan is read at once', () => {
    const three = answer(...['One.', 'Two.', 'Three.'].map(text => ({ about: 'coverage', text })))
    expect(parseReaderAnswer(three, record, FULL)).toHaveLength(3)
    expect(parseReaderAnswer(three, record, FULL, { most: 2 })).toHaveLength(2)
    expect(readerUserPrompt(record, FULL, { most: 2 })).toContain('at most 2 marks, the ones that would change most')
    expect(readerUserPrompt(record, FULL)).not.toContain('at most')
  })

  it('is told what to judge when only part changed', () => {
    expect(readerUserPrompt(record, { full: false, body: false, criteria: ['C2'] })).toMatch(/Judge only the criteria C2\. Do not mark anything else/)
    expect(readerUserPrompt(record, { full: false, body: true, criteria: [] })).toMatch(/Judge only whether the criteria as a whole cover the outcome/)
    expect(readerUserPrompt(record, FULL)).not.toContain('Judge only')
  })

  it('looks the second time at how the first was settled, and says little', () => {
    const settled = beginReading(record, 2, NOW), changed = { full: false, body: true, criteria: ['C2'] }
    expect(readerUserPrompt(settled, changed)).toMatch(/Judge only the criteria C2; and whether what changed brought something wrong.*What was missing was said the first time/)
    expect(readerUserPrompt(settled, changed)).toContain('at most 2 marks')
    expect(parseReaderAnswer(answer(...['One.', 'Two.', 'Three.'].map(text => ({ about: 'coverage', text }))), settled, changed)).toHaveLength(2)
    // What somebody changes later is read as anything else.
    expect(readerUserPrompt(beginReading(settled, 1, NOW), changed)).toContain('whether the criteria as a whole cover the outcome')
  })

  it('is told when the change is a small one, and asks it for no more than it carries', () => {
    const small = (criteria: number): SpecRecord => defineIntent(newIntent(3, NOW), { title: 'T', problem: 'p', outcome: 'o', small: true, criteria: Array.from({ length: criteria }, (_, index) => ({ text: `Case ${index + 1}.` })) }, 'agent', NOW)
    expect(readerUserPrompt(small(2), FULL)).toContain('This is a small change. Mark only what would make the wrong thing be built.')
    expect(readerUserPrompt(small(2), FULL)).not.toContain('say how to reword one it has')
    expect(readerUserPrompt(small(4), FULL)).toContain('say how to reword one it has, not another')
    expect(readerUserPrompt(small(5), FULL)).not.toContain('small change')
  })

  it('is told what was set aside, what was answered and what is still being settled, so it does not say it again', () => {
    const read = applyReaderPass(record, [{ about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?' }, { about: 'criterion', criterionId: 'C2', text: '"works well" cannot be observed.' }, { about: 'question', text: 'Is there an API for it?' }], text => text, NOW)
    const aside = settleMark(dismissMark(dismissMark(read, 'M1', NOW), 'M3', NOW), 'M4', { answer: 'There is: exportCustomers().', where: 'src/customers.js' }, NOW)
    const again = readerUserPrompt(aside, { full: false, body: true, criteria: [] })
    expect(again).toMatch(/Do not raise them again, in these words or in others:\n- Nothing covers an empty list\./)
    expect(again).toContain('what is known answers them. Do not raise them again:\n- Is there an API for it? Answer: There is: exportCustomers(). (src/customers.js)')
    expect(again).toMatch(/already being settled\. Do not repeat them:\n- Which encoding\?$/)
    // A remark about one criterion goes with that criterion's wording, which is judged again only when it changes.
    expect(again).not.toContain('"works well" cannot be observed.')
    // Only the latest ones: the prompt does not grow with every reading.
    const many = Array.from({ length: READER_MEMORY_LIMIT + 5 }, (_, index) => ({ about: 'coverage' as const, text: `Remark ${index + 1}.` }))
    const long = readerUserPrompt(applyReaderPass(record, many, text => text, NOW), { full: false, body: true, criteria: [] })
    expect(long).not.toContain('- Remark 5.')
    expect(long).toContain(`- Remark ${READER_MEMORY_LIMIT + 5}.`)
  })

  it('is read as marks, whatever surrounds the JSON', () => {
    const said = `Here it is:\n\`\`\`json\n${answer({ about: 'criterion', criterion: 'C2', text: '"works well" cannot be observed.', suggestion: 'It exports the whole list.' }, { about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?', who: 'builder' })}\n\`\`\``
    expect(parseReaderAnswer(said, record, FULL)).toEqual([
      { about: 'criterion', criterionId: 'C2', text: '"works well" cannot be observed.', suggestion: 'It exports the whole list.' },
      { about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?', who: 'builder' }])
    expect(parseReaderAnswer('{"marks":[]}', record, FULL)).toEqual([])
    // Who answers is one of three; anything else is as if it had not said.
    expect(parseReaderAnswer(answer({ about: 'question', text: 'Which encoding?', who: 'the owner' }), record, FULL)).toEqual([{ about: 'question', text: 'Which encoding?' }])
  })

  it('costs one mark, not the reading, when the JSON is broken somewhere', () => {
    const broken = '{"marks":[{"about":"coverage","text":"No {empty} list \\"yet\\"."}},{"about":"question","text":"Which encoding?","who":"person"},{"about":"question","text":'
    expect(parseReaderAnswer(broken, record, FULL)).toEqual([{ about: 'coverage', text: 'No {empty} list "yet".' }, { about: 'question', text: 'Which encoding?', who: 'person' }])
  })

  it('cannot mark what it was not asked about, a criterion that does not exist, one twice, or one that is the person’s to judge', () => {
    const said = answer({ about: 'criterion', criterion: 'C1', text: 'a' }, { about: 'criterion', criterion: 'C2', text: 'b' }, { about: 'criterion', criterion: 'C2', text: 'b again' }, { about: 'criterion', criterion: 'C3', text: 'subjective' }, { about: 'criterion', criterion: 'C9', text: 'c' }, { about: 'coverage', text: 'd' }, { about: 'style', text: 'e' }, { about: 'question', text: '' })
    expect(parseReaderAnswer(said, record, { full: false, body: false, criteria: ['C2'] })).toEqual([{ about: 'criterion', criterionId: 'C2', text: 'b' }])
    expect(parseReaderAnswer(said, record, FULL)!.map(mark => mark.criterionId ?? mark.about)).toEqual(['C1', 'C2', 'coverage'])
    expect(parseReaderAnswer(answer(...Array.from({ length: 20 }, (_, index) => ({ about: 'question', text: `q${index}` }))), record, FULL)).toHaveLength(READER_MARK_LIMIT)
  })

  it('treats an answer that is not the JSON asked for as a failure, never as "no marks"', () => {
    for (const said of ['It all looks fine to me.', '{"notes":[]}', '{"marks": [']) expect(parseReaderAnswer(said, record, FULL)).toBeUndefined()
  })

  it('keeps a suggestion only as a criterion could stand: no identifier in front, never cut short', () => {
    const read = (suggestion: string) => parseReaderAnswer(answer({ about: 'criterion', criterion: 'C2', text: 'Vague.', suggestion }, { about: 'coverage', text: 'No download.', suggestion }), record, FULL)!.map(finding => finding.suggestion)
    expect(read('C2: It exports the list.')).toEqual(['It exports the list.', 'It exports the list.'])
    expect(read('C4b: It exports the list.')).toEqual(['It exports the list.', 'It exports the list.'])
    expect(read('C2 is exported too.')).toEqual(['C2 is exported too.', 'C2 is exported too.'])
    expect(read('x'.repeat(601))).toEqual([undefined, undefined])
  })

  it('drops a suggestion with a figure nobody gave, and keeps the mark', () => {
    const given = { guide: 'A page never waits more than 5 s.' }
    const read = (suggestion: string) => parseReaderAnswer(answer({ about: 'coverage', text: 'No limit.', suggestion }), record, FULL, given)!
    expect(read('It exports 10,000 customers.')).toEqual([{ about: 'coverage', text: 'No limit.' }])
    expect(read('It exports the list in 5 s.')[0].suggestion).toBe('It exports the list in 5 s.')
    // How things are counted is not a limit.
    expect(read('With 0 customers it says so, and with 1 it exports it.')[0].suggestion).toBeDefined()
  })

  it('is asked for the least, in the language of the Intent', () => {
    expect(READER_SYSTEM_PROMPT).toContain('an empty list is a good answer')
    expect(READER_SYSTEM_PROMPT).toContain('in the language the Intent is written in')
  })
})
