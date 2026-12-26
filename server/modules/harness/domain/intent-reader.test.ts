import { describe, expect, it } from 'vitest'
import { beginReading, defineIntent, settleMark } from '../../specs/domain/intent-card'
import { SPEC_LIMITS, acceptCriteria, applyReaderPass, dismissMark, newIntent, otherWays, type SpecRecord } from '../../specs/domain/spec-record'
import { READER_MARK_LIMIT, READER_MEMORY_LIMIT, READER_SYSTEM_PROMPT, intentText, leftToThem, parseReaderAnswer, readerUserPrompt, type ReaderGiven } from './intent-reader'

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
const findings = (said: string, of = record, scope = FULL, given: ReaderGiven = {}) => parseReaderAnswer(said, of, scope, given)!.findings

describe('the fresh reader', () => {
  it('has in front all that whoever builds it will have, so that it does not ask for it', () => {
    const text = intentText(record)
    expect(text).toContain('- C1: There is an Export button.\n  Shown by: a test that finds it')
    expect(text).toContain('- C3 (for the person to judge): It looks tidy.')
    expect(text).toContain('Decided:\n- D1. It exports what the filter shows. Why: It is what they have in front. The person can still take (D1): It exports everybody. Then: C1 says "Export ignores the filter."')
    expect(text).toContain('Answered by the person:\n- Which name does the file get? customers.csv')
    expect(text).toContain('has not answered yet:\n- Q3. Who can export? (whether the shop staff see the button)\n  - Only the owner (recommended). Then: "Staff do not see Export."\n  - Q3.2 Everybody.')
    expect(text).toContain('Left to whoever builds it:\n- Comma or semicolon?')
    const seen = intentText({ ...record, sketch: { hash: 'h', at: NOW, note: 'The button beside the search' }, pictures: [{ id: 'p1', name: 'list.png' }] })
    expect(seen).toContain('There is a sketch of how it will look, which the person has in front and whoever builds it will have: The button beside the search')
    expect(seen).toContain('The person sent pictures while it was defined.')
    expect(text).toContain('to be careful with:\n- The file carries the addresses of people.')
    // What there is none of is not said.
    expect(text).not.toContain('Out of scope')
  })

  it('has all that each way would change in front, so that it can tell whether the rest still holds', () => {
    const way = { text: 'By mail', criteria: [{ id: 'C1', text: 'The list arrives by mail.' }], drop: ['C2', 'C3'], outcome: 'The list is sent as CSV.', seeing: 'Open the mail.' }
    const text = intentText({ ...record, openQuestions: [{ question: 'How do they get it?', options: [way, { text: 'As a file' }] }] })
    expect(text).toContain('- Q1.1 By mail. Then: C1 says "The list arrives by mail." C2, C3 go. The outcome says "The list is sent as CSV." How they will see it says "Open the mail."\n  - Q1.2 As a file.')
  })

  it('knows what comes after it: none of it is missing here, and what they named that is in neither place is', () => {
    const text = intentText({ ...record, later: ['Importing them, once they can be exported.'] })
    expect(text).toContain('Comes after it, and is not built now.')
    expect(text).toContain('What they named that is neither above nor here is missing: say so. Never mark as missing one of these:\n- Importing them, once they can be exported.')
    expect(intentText(record)).not.toContain('Comes after it')
  })

  it('has the ways that were not taken of what is answered, turned or left too: the person can still take them', () => {
    const options = [{ text: 'By mail', criteria: [{ text: 'It arrives by mail.' }] }, { text: 'As a file' }]
    const given: SpecRecord = { ...record, openQuestions: [{ question: 'How do they get it?', answer: 'As a file', options, settledBy: 'person' }, { question: 'From where?', options, delegated: true }], decisions: [{ ...record.decisions[0]!, text: 'It exports everybody.', turned: { text: 'It exports what the filter shows.', reason: 'It is what they have in front.' } }] }
    const text = intentText(given)
    expect(text).toContain('- How do they get it? As a file. The person can still take (Q1.1): By mail. Then: "It arrives by mail."')
    expect(text).toContain('- From where? The person can still take (Q2.1): By mail. Then: "It arrives by mail." The person can still take (Q2.2): As a file.')
    expect(text).toMatch(/- D1\. It exports everybody\..*The person can still take \(D1\): It exports what the filter shows\./)
    // Every name that can be answered with is in front of it.
    for (const { name } of otherWays(given)) expect(text, name).toContain(`(${name})`)
    expect(readerUserPrompt(record, FULL, { beside: [given] })).toContain('- It exports everybody. Why: It is what they have in front.\n- How do they get it? As a file')
    expect(readerUserPrompt(record, FULL, { beside: [given] })).not.toContain('(Q2.1)')
  })

  it('has what the person wrote, in their words and in order, to tell what they asked for and is not here', () => {
    const prompt = readerUserPrompt(record, FULL, { said: ['I want to export the list.\nAnd to print it.', 'With the addresses'] })
    expect(prompt).toContain('What the person wrote, in order. What they said later wins:\n> I want to export the list.\n> And to print it.\n\n> With the addresses')
    expect(READER_SYSTEM_PROMPT).toContain('What they asked for and is not here. Go through what the person wrote, one thing at a time')
    expect(readerUserPrompt(record, FULL)).not.toContain('What the person wrote')
  })

  it('looks for what they named and is left as it was, though what causes it is put right', () => {
    expect(READER_SYSTEM_PROMPT).toContain('When they name what is wrong and this puts right something else beside it, what they named is not covered yet, even if the other one is the cause: say so.')
    // The agent found it and ruled it out in what only who builds reads: they never knew.
    expect(READER_SYSTEM_PROMPT).toContain('another cause of the same problem that nothing covers, or that was ruled out where they do not see it.')
    const found = { at: NOW, places: [], discarded: ['Only a darker header: the gap is above it.'] }
    expect(readerUserPrompt({ ...record, found }, FULL)).toContain('Found in the project:\n- Ruled out: Only a darker header: the gap is above it.')
  })

  it('has the rules of the project, what was found in it and the rest of the plan', () => {
    const seen: SpecRecord = { ...record, found: { at: NOW, places: [{ path: 'web/customers.js', symbol: 'renderList', why: 'where the list is painted' }], today: 'The list is painted from the API.', commands: ['npm test'] } }
    const step = (title: string): SpecRecord => defineIntent(newIntent(2, NOW), { title, problem: 'p', outcome: `${title} is there.`, criteria: [{ text: `${title} can be seen.` }], decisions: [{ text: `${title} is blue.`, reason: 'As the rest.' }] }, 'agent', NOW)
    const prompt = readerUserPrompt(seen, FULL, { guide: 'No new dependencies.', before: [step('The list')], beside: [step('The import')] })
    expect(prompt).toContain("The project's rules, from its own guides:\nNo new dependencies.")
    expect(prompt).toContain('- web/customers.js (renderList): where the list is painted\n- How it works today: The list is painted from the API.\n- A command of the project, which nobody has run here: npm test')
    expect(prompt).toContain('Step 1. The list\nOutcome: The list is there.\n- The list can be seen.')
    expect(prompt).toContain('- The list is blue. Why: As the rest.\n- The import is blue. Why: As the rest.')
    // A step that comes later is not there yet, and what is true in it may say the opposite of this one.
    expect(prompt).toContain('Nothing of them is done yet: never mark that it is missing here.\n\nStep 3. The import\nOutcome: The import is there.\n- The import can be seen.')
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
    expect(findings(three)).toHaveLength(3)
    expect(findings(three, record, FULL, { most: 2 })).toHaveLength(2)
    expect(readerUserPrompt(record, FULL, { most: 2 })).toContain('at most 2 marks, the ones that would change most')
    expect(readerUserPrompt(record, FULL)).not.toContain('at most')
  })

  it('is told what to judge when only part changed', () => {
    expect(readerUserPrompt(record, { full: false, body: false, criteria: ['C2'] })).toMatch(/Judge only the criteria C2\. The rest was already accepted: mark a criterion of it only when it and what changed cannot both be true/)
    expect(readerUserPrompt(record, { full: false, body: true, criteria: [] })).toMatch(/Judge only whether the criteria as a whole cover the outcome/)
    expect(readerUserPrompt(record, FULL)).not.toContain('Judge only')
  })

  it('looks the second time at how the first was settled, and says little', () => {
    const settled = beginReading(record, 2, NOW), changed = { full: false, body: true, criteria: ['C2'] }
    expect(readerUserPrompt(settled, changed)).toMatch(/Judge only the criteria C2; and whether what changed brought something wrong.*What was missing was said the first time/)
    expect(readerUserPrompt(settled, changed)).toContain('at most 2 marks')
    expect(findings(answer(...['One.', 'Two.', 'Three.'].map(text => ({ about: 'coverage', text }))), settled, changed)).toHaveLength(2)
    // What it had not to ask the first time is not asked now: only what would get the wrong thing built.
    expect(readerUserPrompt(settled, changed)).toContain('A question is for the person now only if without its answer the wrong thing would be built')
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
    expect(findings(said)).toEqual([
      { about: 'criterion', criterionId: 'C2', text: '"works well" cannot be observed.', suggestion: 'It exports the whole list.' },
      { about: 'coverage', text: 'Nothing covers an empty list.' }, { about: 'question', text: 'Which encoding?', who: 'builder' }])
    expect(parseReaderAnswer('{"marks":[]}', record, FULL)).toEqual({ findings: [], guesses: [], whole: [] })
    // Who answers is one of three; anything else is as if it had not said.
    expect(findings(answer({ about: 'question', text: 'Which encoding?', who: 'the owner' }))).toEqual([{ about: 'question', text: 'Which encoding?' }])
  })

  it('costs one mark, not the reading, when the JSON is broken somewhere', () => {
    const broken = '{"marks":[{"about":"coverage","text":"No {empty} list \\"yet\\"."}},{"about":"question","text":"Which encoding?","who":"person"},{"about":"question","text":'
    expect(findings(broken)).toEqual([{ about: 'coverage', text: 'No {empty} list "yet".' }, { about: 'question', text: 'Which encoding?', who: 'person' }])
    const withAnswers = '{"marks":[{"about":"question","text":"Which one?","who":"person","options":["This","That"]}},]}'
    expect(findings(withAnswers)).toEqual([{ about: 'question', text: 'Which one?', who: 'person', options: ['This', 'That'] }])
  })

  it('asks the person with answers to choose from, or openly when it has less than two', () => {
    const asked = (options: unknown, who = 'person') => findings(answer({ about: 'question', text: 'Which day?', who, options }))[0]!.options
    expect(asked(['Monday', ' Friday ', 'Monday'])).toEqual(['Monday', 'Friday'])
    expect(asked(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'])!.length).toBe(SPEC_LIMITS.options)
    for (const options of [undefined, 'Monday', [], ['Monday'], ['Monday', 4], ['Monday', 'x'.repeat(SPEC_LIMITS.option + 1)]]) expect(asked(options)).toBeUndefined()
    // Whoever builds it does not choose from a list.
    expect(asked(['Monday', 'Friday'], 'builder')).toBeUndefined()
  })

  it('says with its words what it names, since nobody else sees an identifier', () => {
    const said = findings(answer({ about: 'coverage', text: 'If they answer Q3.2, C1 and D1 say the opposite, and Q3 stays (C9, AC1, SHA1).' }))[0]!.text
    expect(said).toBe('If they answer "Everybody", "There is an Export button." and "It exports what the filter shows." say the opposite, and "Who can export?" stays (C9, AC1, SHA1).')
    const long = { ...record, criteria: record.criteria.map(item => item.id === 'C1' ? { ...item, text: `It ${'very '.repeat(40)}long.` } : item) }
    expect(findings(answer({ about: 'coverage', text: 'C1 is not enough.' }), long)[0]!.text).toMatch(/^"It very [a-z ]{40,65}…" is not enough\.$/)
  })

  it('tells a recommended answer that nobody asked for, when many would take another', () => {
    // What every answer fits asks for none of them, and the smaller one is not theirs because it is smaller.
    expect(READER_SYSTEM_PROMPT).toContain('What the others fit too asks for none of them ("export the list" does not ask for only what is on the screen): leave empty what there is not.')
    expect(READER_SYSTEM_PROMPT).toContain('Not when another one gives the same and something more: whether they want that too is theirs to say.')
    const taken = (...each: unknown[]): string[] => parseReaderAnswer(JSON.stringify({ marks: [], taken: each }), record, FULL)!.guesses
    const guess = { words: '', project: '', most: false }
    expect(taken({ question: 'Q3', ...guess })).toEqual(['Who can export?'])
    expect(taken({ question: 'Q3', most: false }, { question: 'Q3', words: ' ', project: ' ', most: false })).toEqual(['Who can export?'])
    // Their words or the project ask for it, almost anybody would take it, it was not said, or there is nothing recommended.
    for (const each of [{ question: 'Q3', ...guess, words: 'only me' }, { question: 'Q3', ...guess, project: 'The other lists are exported by their owner.' }, { question: 'Q3', ...guess, most: true }, { question: 'Q3', words: '', project: '' }, { question: 'Q1', ...guess }, { question: 'Q2', ...guess }, { question: 'Q9', ...guess }, 'Q3', null]) expect(taken(each)).toEqual([])
    const left = leftToThem(record, ['Who can export?'])
    expect(left.openQuestions[2]!.options).toEqual(record.openQuestions[2]!.options!.map(({ recommended: _recommended, ...option }) => option))
    expect(left.openQuestions.slice(0, 2)).toEqual(record.openQuestions.slice(0, 2))
    // What they have answered since is theirs, and what is not a guess stays as it is.
    const answered = { ...record, openQuestions: record.openQuestions.map(item => item.question === 'Who can export?' ? { ...item, answer: 'Everybody' } : item) }
    expect(leftToThem(answered, ['Who can export?'])).toBe(answered)
    expect(leftToThem(record, [])).toBe(record)
  })

  it('names the ways with which all the rest still holds', () => {
    const whole = (names: unknown): string[] => parseReaderAnswer(JSON.stringify({ marks: [], whole: names }), record, FULL)!.whole
    expect(whole(['Q3.2', ' D1 ', 'D1'])).toEqual(['Q3.2', 'D1'])
    for (const names of [undefined, 'D1', [4], ['C1', 'Q3', 'the first', 'D1x']]) expect(whole(names)).toEqual([])
    // It does not see the page: whoever drew it looks at it again.
    expect(READER_SYSTEM_PROMPT).toContain('how it will be seen, the sketch when there is one, the other steps. In doubt, leave it out.')
  })

  it('cannot mark what it was not asked about, a criterion that does not exist, one twice, or one that is the person’s to judge', () => {
    const said = answer({ about: 'criterion', criterion: 'C1', text: 'a' }, { about: 'criterion', criterion: 'C2', text: 'b' }, { about: 'criterion', criterion: 'C2', text: 'b again' }, { about: 'criterion', criterion: 'C3', text: 'subjective' }, { about: 'criterion', criterion: 'C9', text: 'c' }, { about: 'coverage', text: 'd' }, { about: 'style', text: 'e' }, { about: 'question', text: '' })
    expect(findings(said, record, { full: false, body: false, criteria: ['C2'] })).toEqual([{ about: 'criterion', criterionId: 'C2', text: 'b' }])
    expect(findings(said).map(mark => mark.criterionId ?? mark.about)).toEqual(['C1', 'C2', 'coverage'])
    expect(findings(answer(...Array.from({ length: 20 }, (_, index) => ({ about: 'question', text: `q${index}` }))))).toHaveLength(READER_MARK_LIMIT)
  })

  it('can say of a criterion that nobody changed that it and what changed are not both true', () => {
    const marked = (against: unknown, scope = { full: false, body: false, criteria: ['C2'] }) => findings(answer({ about: 'criterion', criterion: 'C1', against, text: 'One says the opposite of the other.' }), record, scope).length
    expect([marked('C2'), marked('C3'), marked(undefined), marked('')]).toEqual([1, 0, 0, 0])
    // The outcome, a decision or how it will be seen changed: any of them may be what it contradicts.
    expect([marked('the outcome', { full: false, body: true, criteria: [] }), marked('', { full: false, body: true, criteria: [] })]).toEqual([1, 0])
  })

  it('treats an answer that is not the JSON asked for as a failure, never as "no marks"', () => {
    for (const said of ['It all looks fine to me.', '{"notes":[]}', '{"whole":["D1"]}', '{"marks": [']) expect(parseReaderAnswer(said, record, FULL)).toBeUndefined()
  })

  it('keeps a suggestion only as a criterion could stand: no identifier in front, never cut short', () => {
    const read = (suggestion: string) => parseReaderAnswer(answer({ about: 'criterion', criterion: 'C2', text: 'Vague.', suggestion }, { about: 'coverage', text: 'No download.', suggestion }), record, FULL)!.findings.map(finding => finding.suggestion)
    expect(read('C2: It exports the list.')).toEqual(['It exports the list.', 'It exports the list.'])
    expect(read('C4b: It exports the list.')).toEqual(['It exports the list.', 'It exports the list.'])
    expect(read('C2 is exported too.')).toEqual(['C2 is exported too.', 'C2 is exported too.'])
    expect(read('x'.repeat(601))).toEqual([undefined, undefined])
  })

  it('drops a suggestion with a figure nobody gave, and keeps the mark', () => {
    const given = { guide: 'A page never waits more than 5 s.' }
    const read = (suggestion: string) => parseReaderAnswer(answer({ about: 'coverage', text: 'No limit.', suggestion }), record, FULL, given)!.findings
    expect(read('It exports 10,000 customers.')).toEqual([{ about: 'coverage', text: 'No limit.' }])
    expect(read('It exports the list in 5 s.')[0].suggestion).toBe('It exports the list in 5 s.')
    // How things are counted is not a limit.
    expect(read('With 0 customers it says so, and with 1 it exports it.')[0].suggestion).toBeDefined()
  })

  it('is asked for the least, in the language of the Intent', () => {
    expect(READER_SYSTEM_PROMPT).toContain('an empty list is a good answer')
    expect(READER_SYSTEM_PROMPT).toContain('in the language the Intent is written in, and speak to them as its app does')
  })
})
