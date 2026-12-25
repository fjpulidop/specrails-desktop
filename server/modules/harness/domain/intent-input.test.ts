import { describe, expect, it } from 'vitest'
import { CARD_LIMITS, answerQuestion, defineIntent, type DefineInput } from '../../specs/domain/intent-card'
import { SPEC_LIMITS, applyReaderPass, newIntent, openMarks, type SpecRecord } from '../../specs/domain/spec-record'
import { INTENT_FORM } from '../../missions/runtime/agent-operator-prompt'
import { fitIntent, placesIn, settledBeyond, type FittedIntent, type Place } from './intent-input'

const NOW = '2026-12-22T10:00:00.000Z'
const long = (size: number): string => 'word '.repeat(Math.ceil(size / 5)).trim()
/** The project has one file, and takes it written whole or with a line. */
const place: Place = written => written.replace(/^\/work\/shop\//, '').replace(/:\d+$/, '') === 'src/export.ts' ? { path: 'src/export.ts' } : undefined
const whole = {
  title: 'Export customers', problem: 'They copy the list by hand.', outcome: 'The list goes out as CSV.',
  criteria: [{ text: 'There is an Export button.' }, { text: 'The file has a row for each customer.', shown: 'A test that counts them.' }],
  openQuestions: [{ question: 'Which separator?', options: [{ text: 'Comma', recommended: true }, { text: 'Tab' }] }],
  decisions: [{ text: 'It goes in the menu.', reason: 'The rest is there.', otherwise: { text: 'A button in the list.' } }],
  found: { places: [{ path: 'src/export.ts', why: 'builds the rows' }], today: 'It cannot be exported.' },
}
const fit = (over: object, record?: SpecRecord): FittedIntent => fitIntent(record, { ...whole, ...over } as DefineInput, place)
/** What is stored of it: fitting it is only worth something if the domain then takes it. */
const stored = (over: object, record = newIntent(1, NOW)): SpecRecord => defineIntent(record, fit(over, record).input, 'agent', NOW)
const texts = (record: SpecRecord): string[] => record.criteria.map(item => item.text)

describe('what an agent sends of an Intent', () => {
  it('goes through as it is when nothing is wrong with it', () => {
    expect(fit({})).toEqual({ input: whole, left: [], waits: false })
  })

  it('is the form the agent is taught: the example it is given is taken whole', () => {
    const example = new Function(`return ${INTENT_FORM.split('\n\n').find(part => part.startsWith('{'))}`)() as DefineInput
    const sent = fitIntent(undefined, example, written => ({ path: written }))
    expect(sent).toEqual({ input: example, left: [], waits: false })
    expect(defineIntent(newIntent(1, NOW), sent.input, 'agent', NOW)).toMatchObject({ small: { on: true }, criteria: [{ id: 'C1' }, { id: 'C2' }], decisions: [{ id: 'D1', otherwise: { text: expect.any(String) } }], found: { places: [{ symbol: 'toCsv' }] }, seeing: expect.any(String) })
  })

  it('is understood in the other shapes a model writes a list or a text in', () => {
    expect(texts(stored({ criteria: 'There is an Export button.' }))).toEqual(['There is an Export button.'])
    expect(texts(stored({ criteria: JSON.stringify(whole.criteria) }))).toEqual(whole.criteria.map(item => item.text))
    expect(stored({ outcome: ['The list goes out', 'as CSV.'], constraints: 'No new library.', outOfScope: [{ text: 'Importing.' }] })).toMatchObject({ outcome: 'The list goes out as CSV.', constraints: ['No new library.'], outOfScope: ['Importing.'] })
    expect(stored({ openQuestions: ['Which separator?'], decisions: [{ text: 'In the menu.', reason: 'As the rest.', otherwise: 'In the list.' }] })).toMatchObject({ openQuestions: [{ question: 'Which separator?' }], decisions: [{ otherwise: { text: 'In the list.' } }] })
    expect(stored({ criteria: [{ criterion: 'It looks tidy.', kind: 'judgment' }] }).criteria).toMatchObject([{ text: 'It looks tidy.', kind: 'judgement' }])
  })

  it('loses only the piece that is wrong, and says which part to send again', () => {
    const { left, waits } = fit({ criteria: [whole.criteria[0], { text: long(700) }] })
    expect(texts(stored({ criteria: [whole.criteria[0], { text: long(700) }] }))).toEqual(['There is an Export button.'])
    expect(waits).toBe(true)
    expect(left).toEqual([expect.stringMatching(/has \d+ characters, and 600 is the most: say it shorter, or as two\. Send it again with keep: true\./)])
    // A long text is cut and asked for again; one that only helps is cut and nothing is said.
    expect(fit({ outcome: long(SPEC_LIMITS.text + 500) })).toMatchObject({ waits: true, left: [expect.stringContaining('The outcome has')] })
    expect(fit({ seeing: long(CARD_LIMITS.seeing + 200) })).toMatchObject({ waits: false, left: [] })
    expect(stored({ title: long(400), seeing: long(900) }).title.length).toBeLessThanOrEqual(SPEC_LIMITS.title)
    // More than a list holds is work for several Specs.
    expect(fit({ criteria: Array.from({ length: SPEC_LIMITS.criteria + 1 }, (_, index) => ({ text: `Case ${index}.` })) }).left).toEqual([expect.stringContaining('Work this big is a plan of several steps.')])
  })

  it('takes a path the way the project has it, and does not believe one that is not there', () => {
    expect(fit({ found: { places: [{ path: '/work/shop/src/export.ts:12', why: 'rows' }, 'src/export.ts', { path: 'src/gone.ts', why: 'x' }] } })).toMatchObject({ input: { found: { places: [{ path: 'src/export.ts', why: 'rows' }, { path: 'src/export.ts', why: '' }] } }, left: ['src/gone.ts is not in the project: look again.'], waits: false })
    // When nothing it names is there, the rest of what it says of the project goes with it.
    expect(fit({ found: { places: [{ path: 'src/gone.ts', why: 'x' }], today: 'It exports to PDF.' } }).input.found).toBeUndefined()
    expect(placesIn({ places: ['/work/shop/src/export.ts'] }, place).map(item => item.path)).toEqual(['src/export.ts'])
    expect(placesIn(undefined, place)).toEqual([])
    // A value given to a variable in front of a command may be a key.
    expect(fit({ found: { today: 'x', commands: ['TOKEN=abc123 npm test'] } }).input.found).toMatchObject({ commands: ['TOKEN=… npm test'] })
  })

  it('tells its agent which questions were settled without the person, because no more may wait at once', () => {
    const yes = [{ text: 'Yes', recommended: true }, { text: 'No' }]
    const sent = { openQuestions: [{ question: 'One?' }, { question: 'Two?' }, { question: 'Three?' }, { question: 'Four?', options: yes }, { question: 'Five?' }, { question: 'Six?', delegated: true }] }
    const record = stored(sent)
    expect(settledBeyond(sent, record, false)).toEqual(['3 questions is the most that wait for them. Of "Four?" the recommended answer was taken, and they can change it. "Five?": left to whoever builds it.'])
    expect(settledBeyond(sent, record, true)[0]).toContain('in the whole plan')
    // What they settled themselves is no news, nor what fits.
    expect(settledBeyond({ openQuestions: sent.openQuestions.slice(0, 3) }, answerQuestion(record, 0, { answer: 'Yes.' }, NOW), false)).toEqual([])
    expect(settledBeyond({}, record, false)).toEqual([])
  })

  it('keeps the first options of a question, and the recommended one among them', () => {
    const options = Array.from({ length: SPEC_LIMITS.options + 2 }, (_, index) => ({ text: `Way ${index + 1}`, ...(index === SPEC_LIMITS.options + 1 ? { recommended: true } : {}) }))
    const { input, left } = fit({ openQuestions: [{ question: 'Which way?', options }] })
    const kept = (input.openQuestions as Array<{ options: Array<{ text: string; recommended?: boolean }> }>)[0]!.options
    expect(kept).toHaveLength(SPEC_LIMITS.options)
    expect(kept.at(-1)).toMatchObject({ recommended: true })
    expect(left).toHaveLength(1)
  })

  it('settles the marks of the reader with what is said of each, and not with what is nowhere', () => {
    const marked = applyReaderPass(stored({}), [{ about: 'question', text: 'Who may export?' }, { about: 'criterion', criterionId: 'C1', text: 'Where?' }], text => text, NOW)
    const settle = (marks: unknown): FittedIntent => fitIntent(marked, { keep: true, marks } as DefineInput, place)
    expect(settle([{ id: 'M1', answer: 'The list already asks for the role.', where: '/work/shop/src/export.ts:40' }]).input.marks).toEqual([{ id: 'M1', answer: 'The list already asks for the role.', where: 'src/export.ts' }])
    expect(settle([{ id: 'M1', answer: 'They said so.', where: 'conversation' }]).input.marks).toEqual([{ id: 'M1', answer: 'They said so.', where: 'conversation' }])
    expect(settle([{ id: 'M1', answer: 'It does.', where: 'src/roles.ts' }])).toMatchObject({ input: { marks: [] }, left: ['M1 is still open: src/roles.ts is not in the project.'] })
    expect(settle([{ id: 'M7', answer: 'x', where: 'conversation' }]).left).toEqual(['There is no mark M7.'])
    // The same criterion, sent as the answer to what was marked of it, stands as the answer.
    const same = defineIntent(marked, fitIntent(marked, { keep: true, criteria: [{ id: 'C1', text: 'There is an Export button.', answers: ['M2'] }] }, place).input, 'agent', NOW)
    expect(openMarks(same).map(mark => mark.id)).toEqual(['M1'])
    expect(same.marks[1]!.settled).toMatchObject({ by: 'agent', where: 'C1' })
  })

  it('never throws at what cannot be understood: what is left of it is an Intent that lacks something', () => {
    for (const over of [{ criteria: [null, 7, {}] }, { decisions: ['Only a text.'] }, { found: 'It is in the menu.' }, { marks: { M9: 'x' } }, { openQuestions: [{ options: 'none' }] }, { careful: [long(900)], seeing: ['Open', 'the menu'] }]) {
      expect(() => stored(over)).not.toThrow()
    }
    expect(fit({ decisions: ['Only a text.'] }).left).toEqual(['The decision "Only a text." needs its reason. Send it again with keep: true.'])
  })
})
