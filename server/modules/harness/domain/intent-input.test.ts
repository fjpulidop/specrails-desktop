import { describe, expect, it } from 'vitest'
import { CARD_LIMITS, answerQuestion, changeIntentPart, defineIntent, turnDecision, type DefineInput } from '../../specs/domain/intent-card'
import { SPEC_LIMITS, applyReaderPass, newIntent, openMarks, type Said, type SpecRecord } from '../../specs/domain/spec-record'
import { INTENT_FORM } from '../../missions/runtime/agent-operator-prompt'
import { fitIntent, notLookedAt, notTaken, placesIn, settledBeyond, type FittedIntent, type Place } from './intent-input'
import { factsOf } from './intent-news'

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
const fit = (over: object, record?: SpecRecord, areTheirWords = false): FittedIntent => fitIntent(record, { ...whole, ...over } as DefineInput, place, areTheirWords)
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
    expect(defineIntent(newIntent(1, NOW), sent.input, 'agent', NOW)).toMatchObject({ small: { on: true }, criteria: [{ id: 'C1' }, { id: 'C2' }], decisions: [{ id: 'D1', otherwise: { text: expect.any(String) } }], found: { places: [{ symbol: 'seats' }] }, seeing: expect.any(String) })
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
    expect(stored({ later: [...Array.from({ length: CARD_LIMITS.later }, (_, index) => `Step ${index}`), 'One more'] }).later).toHaveLength(CARD_LIMITS.later)
    expect(stored({ later: long(900) }).later![0]!.length).toBeLessThanOrEqual(CARD_LIMITS.laterLine)
    // More than a list holds is work for several Specs.
    expect(fit({ criteria: Array.from({ length: SPEC_LIMITS.criteria + 1 }, (_, index) => ({ text: `Case ${index}.` })) }).left).toEqual([expect.stringContaining('this one is the first of them, and `later` says the rest')])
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

  it('tells its agent which questions still wait from before, when it follows what they wrote and says nothing of them', () => {
    const openQuestions = [{ question: 'Which separator?', options: [{ text: 'Comma' }, { text: 'Tab' }] }, { question: 'Who can export?' }, { question: 'With a header?' }]
    const before = answerQuestion(stored({ openQuestions }), 2, { answer: 'Yes.' }, NOW)
    const left = (input: DefineInput): string[] => notLookedAt(before, input, defineIntent(before, { keep: true, ...input }, 'agent', NOW))
    const asksMore: DefineInput = { openQuestions: [{ question: 'Every column?' }] }
    expect(left(asksMore)).toEqual(['Still waiting for them from before, and not in this call: "Which separator?", "Who can export?". If what they wrote answers one, send that answer, with their words. If it makes no sense any more, name it in drop.'])
    expect(left({ outcome: 'The list goes out as a file.' })).toHaveLength(1)
    // The one it asks again, or takes out, it has looked at.
    expect(left({ openQuestions: [{ question: 'Who can export?' }], drop: ['Which separator?'] })).toEqual([])
    // Nothing they had in front, or nothing that changes what the Intent says.
    expect(left({ found: whole.found })).toEqual([])
    expect(notLookedAt(undefined, asksMore, before)).toEqual([])
  })

  describe('what is the person\'s, and it could not change', () => {
    const LATER = '2026-12-22T11:00:00.000Z', said: Said = { text: 'Take it out.', at: '2026-12-22T12:00:00.000Z' }
    /** What its agent is told once this is stored. */
    const told = (before: SpecRecord, given: object, knows: { said?: Said } = {}, knew = factsOf(before)): string[] => {
      const { input } = fitIntent(before, given as DefineInput, place)
      return notTaken(before, input, defineIntent(before, input, 'agent', LATER, knows), knew)
    }
    const tab = { text: 'Tab', criteria: [{ text: 'The columns are separated by tabs.' }, { id: 'C2', text: 'The file has a row for each customer, with tabs.' }] }
    const chosen = answerQuestion(stored({ openQuestions: [{ question: 'Which separator?', options: [{ text: 'Comma', recommended: true }, tab] }] }), 0, { option: 1 }, LATER)

    it('is nothing when all of it was written', () => {
      expect(told(chosen, { drop: ['C3', 'D1'], criteria: [{ id: 'C2', text: 'A row for each customer.' }] })).toEqual([])
      expect(told(stored({}), whole)).toEqual([])
    })
    it('says what stays, and what would change it', () => {
      const wrote = changeIntentPart(chosen, { text: 'It has the date.' }, LATER), turned = turnDecision(wrote, 'D1', { instead: 'It goes in the bar.' }, LATER)
      expect(told(turned, { drop: ['C4', 'D1', 'Which separator?', 'C9'] })).toEqual([
        'C4 stays: the user wrote it. Only their words take it out.', 'D1 stays: it is what the user asked for. Only newer words of theirs change it, with asked: true, or take it out.',
        '"Which separator?" stays: the user answered it.', 'Nothing in it is called "C9": there was nothing to take out.',
      ])
      // Its words, sent after theirs, change all of it.
      expect(told(turned, { drop: ['C4', 'D1'] }, { said })).toEqual([])
      // A whole list that leaves it out, or says it as it was, does not take it out by itself.
      expect(told(turned, whole)).toEqual([
        'C2 stays: the user chose it. If it goes, name it in drop.', 'C3 stays: the user chose it. If it goes, name it in drop.', 'C4 stays: the user wrote it. Only their words take it out.',
        'D1 stays: it is what the user asked for. Only newer words of theirs change it, with asked: true, or take it out.',
      ])
      expect(told(turned, { keep: false, criteria: ['C1', 'C2', 'C3', 'C4'].map((id, index) => ({ id, text: whole.criteria[index]?.text ?? turned.criteria[index]!.text })), decisions: [{ id: 'D1', text: 'It goes in the menu.', reason: 'x' }] })).toEqual([
        'C2 stays as the user chose it: "The file has a row for each customer, with tabs.". To change it, send only that one, with keep: true.',
        'D1 stays as the user wants it: "It goes in the bar.". Only newer words of theirs change it, with asked: true.',
      ])
      // What they did since it was last told comes with the news, and not here.
      expect(told(turned, whole, {}, factsOf(stored({})))).toEqual([])
    })
    it('is not what the same call sends again, though it names it among what goes', () => {
      const before = stored({})
      expect(told(before, { keep: true, drop: ['C1', 'C2', 'D1'], criteria: [{ text: before.criteria[1]!.text }] })).toEqual([])
    })
    it('takes a question out by its number too, as it does with a criterion', () => {
      const before = stored({ openQuestions: [{ question: 'Which separator?' }, { question: 'Who can export?' }] }), drop = { keep: true, drop: ['Q2', 'C1'] }
      expect(told(before, drop)).toEqual([])
      expect(defineIntent(before, fitIntent(before, drop, place).input, 'agent', LATER).openQuestions.map(item => item.question)).toEqual(['Which separator?'])
      expect(told(before, { drop: ['Q3'] })).toEqual(['Nothing in it is called "Q3": there was nothing to take out.'])
    })
    it('says that an answer, and what they are said to ask for, need their words', () => {
      const answers = { keep: true, openQuestions: [{ question: 'Which separator?', answer: 'Tab' }], decisions: [{ id: 'D1', text: 'It goes in the bar.', reason: '', asked: true }] }
      expect(told(stored({}), answers)).toEqual(['The answer to "Which separator?" was not written: it is the user\'s to give. If they gave it, send it with words: all they wrote, copied.', 'D1 is written as yours: asked: true goes with words: all they wrote, copied.'])
      expect(told(stored({}), answers, { said })).toEqual([])
    })
    it('says that a mark only they can answer is still open', () => {
      const marked = applyReaderPass(stored({}), [{ about: 'question', text: 'Who may export?', who: 'person' }, { about: 'coverage', text: 'No customers?' }], text => text, NOW)
      const settle = { keep: true, marks: [{ id: 'M1', answer: 'Everybody.', where: 'conversation' }], criteria: [{ text: 'Everybody can export.', answers: ['M1', 'M2'] }] }
      expect(told(marked, settle)).toEqual(['M1 is still open: only the user can answer it. Ask it, or take a decision for them and say it as one, with answers: ["M1"].'])
      const next = defineIntent(marked, fitIntent(marked, settle, place).input, 'agent', LATER)
      expect(openMarks(next).map(mark => mark.id)).toEqual(['M1'])
      expect(told(marked, { keep: true, decisions: [{ text: 'Everybody can export.', reason: 'The list is public.', answers: ['M1'] }], openQuestions: [{ question: 'And with none?', answers: ['M2'] }] })).toEqual([])
    })
  })

  it('takes what a choice changes besides its criteria, and what is the person\'s without a reason', () => {
    const option = { text: 'Tab', criteria: 'With tabs.', drop: 'C1', outcome: ['A file', 'with tabs.'], seeing: long(CARD_LIMITS.seeing + 50) }
    const record = stored({ openQuestions: [{ question: 'Which?', options: ['Comma', option] }], decisions: [{ text: 'In the menu.', reason: 'x', otherwise: { text: 'In the bar.', drop: ['C2', 'D1'] } }] })
    expect(record.openQuestions[0]!.options![1]).toMatchObject({ drop: ['C1'], outcome: 'A file with tabs.', criteria: [{ text: 'With tabs.' }] })
    expect(record.openQuestions[0]!.options![1]!.seeing!.length).toBeLessThanOrEqual(CARD_LIMITS.seeing)
    expect(record.decisions[0]!.otherwise).toEqual({ text: 'In the bar.', drop: ['C2'] })
    const blue = { decisions: [{ text: 'It is blue.', asked: 'true' }] }
    expect(fit(blue, record, true)).toMatchObject({ input: { decisions: [{ text: 'It is blue.', asked: true }] }, left: [] })
    // Without their words it is the agent's, as any other.
    expect(fit(blue, record)).toMatchObject({ input: { decisions: [] }, left: ['The decision "It is blue." needs its reason. Send it again with keep: true.'] })
  })

  it('keeps the first options of a question, and the recommended one among them', () => {
    const options = Array.from({ length: SPEC_LIMITS.options + 2 }, (_, index) => ({ text: `Way ${index + 1}`, ...(index === SPEC_LIMITS.options + 1 ? { recommended: true } : {}) }))
    const { input, left } = fit({ openQuestions: [{ question: 'Which way?', options }] })
    const kept = (input.openQuestions as Array<{ options: Array<{ text: string; recommended?: boolean }> }>)[0]!.options
    expect(kept).toHaveLength(SPEC_LIMITS.options)
    expect(kept.at(-1)).toMatchObject({ recommended: true })
    expect(left).toHaveLength(1)
  })

  it('does not mark an answer in a question that waits for them with none marked, unless it is asked in another way', () => {
    const asks = (options: object[], question = 'Which separator?'): object => ({ openQuestions: [{ question, options }] })
    const record = stored(asks([{ text: 'Comma' }, { text: 'Tab' }])), comma = { text: 'Comma', recommended: true }, tab = { text: 'Tab' }
    expect(fit(asks([comma, tab]), record)).toMatchObject({ input: { openQuestions: [{ options: [{ text: 'Comma' }, tab] }] }, left: [expect.stringMatching(/^No answer is marked in "Which separator\?": it waits for theirs\. If they gave it, send it as its answer/)] })
    expect((fit(asks([comma, tab]), record).input.openQuestions as Array<{ options: object[] }>)[0]!.options[0]).not.toHaveProperty('recommended')
    for (const [sent, there] of [[asks([comma, tab]), undefined], [asks([{ text: 'A comma, as Excel does', recommended: true }, tab]), record], [asks([comma, tab], 'What separates the columns?'), record], [asks([comma, tab]), stored(asks([comma, tab]))], [asks([{ text: 'Comma' }, tab]), record]] as const) expect(fit(sent, there).left).toEqual([])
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
