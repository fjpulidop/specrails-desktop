import { describe, expect, it } from 'vitest'
import { agree, changeIntentPart, defineIntent, reopenIntent, type DefineInput } from '../../specs/domain/intent-card'
import { applyReaderPass, newIntent, proposeIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { NEWS_LIMIT, builtApart, factsOf, newsOf, withTheirHand } from './intent-news'

const T0 = '2026-12-22T10:00:00.000Z', T1 = '2026-12-22T11:00:00.000Z'
const SEPARATOR = 'Which separator?'
const INTENT: DefineInput = {
  title: 'Export customers', problem: 'They copy the list.', outcome: 'The list goes out as CSV.', constraints: ['No new library.'], outOfScope: ['Importing.'],
  criteria: [{ text: 'There is an Export button.' }, { text: 'It has a row for each one.', shown: 'A test that counts them.' }, { text: 'It has a header.' }],
  openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma', recommended: true }, { text: 'Tab', criteria: [{ text: 'The columns are separated by tabs.' }] }] }],
  decisions: [{ text: 'It goes in the menu.', reason: 'The rest is there.', otherwise: { text: 'A button in the list.' } }],
}
const start = defineIntent(newIntent(1, T0), INTENT, 'agent', T0), told = factsOf(start)
/** What the person does on the card, one thing after another. */
const theyDo = (...changes: object[]): SpecRecord => changes.reduce<SpecRecord>((record, change) => changeIntentPart(record, change, T1), start)
const news = (...changes: object[]): string => newsOf(told, theyDo(...changes))

describe('what its agent is told of what happened on the card', () => {
  it('is nothing when nothing did, also when it was only read', () => {
    expect(newsOf(told, start)).toBe('')
    expect(newsOf(told, applyReaderPass(start, [{ about: 'coverage', text: 'Something.' }], text => text, T1))).toBe('')
  })
  it('says each thing with its number, so that nobody has to look it up', () => {
    expect(news({ question: 0, option: 1 })).toBe(`They chose "Tab" to "${SEPARATOR}". It wrote C4.`)
    expect(news({ question: 0, answer: 'A pipe' })).toBe(`They answered "A pipe" to "${SEPARATOR}".`)
    expect(news({ question: 0, delegated: true })).toBe(`They leave "${SEPARATOR}" to you.`)
    expect(news({ decision: 'D1', turn: true })).toBe('They turned D1: "A button in the list.".')
    expect(news({ criterion: 'C1', text: 'There is a button.' }, { criterion: 'C3', remove: true }, { text: 'It opens in a sheet.' })).toBe('They rewrote C1: "There is a button.". They added C4: "It opens in a sheet.". They took out C3.')
    expect(news({ criterion: 'C2', shown: 'By looking at it.' }, { criterion: 'C1', kind: 'judgement' })).toBe('C1 is theirs to judge. C2 is shown as they say: "By looking at it.".')
    expect(news({ small: true })).toBe('They want it as a small change.')
    const whole = proposeIntent(start, { outcome: 'A file.', constraints: ['No network.'], outOfScope: [] }, 'person', T1)
    expect(newsOf(told, whole)).toBe('They changed the outcome: "A file.". They added to the constraints: "No network.". They took out of the constraints: "No new library.". They took out of what is out of scope: "Importing.".')
  })
  it('says once all that a choice of theirs changed, and what comes back when they take it back', () => {
    const [comma, tab] = INTENT.openQuestions![0]!.options!, all = defineIntent(newIntent(1, T0), { ...INTENT, seeing: 'In the menu.', openQuestions: [{ question: SEPARATOR, options: [comma!, { ...tab!, drop: ['C1', 'D1'], outcome: 'A file with tabs.', seeing: 'In the bar.' }] }] }, 'agent', T0)
    const chosen = changeIntentPart(all, { question: 0, option: 1 }, T1)
    expect(newsOf(factsOf(all), chosen)).toBe(`They chose "Tab" to "${SEPARATOR}". It wrote C4, took out C1 and D1, changed the outcome and changed how they will see it.`)
    expect(newsOf(factsOf(chosen), changeIntentPart(chosen, { question: 0, open: true }, T1))).toBe(`They took back their answer to "${SEPARATOR}". D1 is back. C1 is back: "There is an Export button.". They took out C4. They changed the outcome: "The list goes out as CSV.". They changed how they will see it: "In the menu.".`)
  })
  it('says what they were asked besides, from the reading, and what they took back', () => {
    const asked = { ...start, openQuestions: [...start.openQuestions, { question: 'Who may export?' }] }
    expect(newsOf(told, asked)).toBe('They are now asked too, from the reading: "Who may export?".')
    const chosen = theyDo({ question: 0, option: 1 })
    expect(newsOf(factsOf(chosen), changeIntentPart(chosen, { question: 0, open: true }, T1))).toContain(`They took back their answer to "${SEPARATOR}".`)
  })
  it('stays short, and says how much more there is', () => {
    const words = 'word '.repeat(80).trim(), many = proposeIntent(start, { title: words.slice(0, 180), problem: words, outcome: words, criteria: INTENT.criteria!.map((_, index) => ({ id: `C${index + 1}`, text: `${index} ${words}` })), constraints: [words], outOfScope: [words] }, 'person', T1)
    const said = newsOf(told, many)
    expect(said.length).toBeLessThanOrEqual(NEWS_LIMIT)
    expect(said).toContain('They rewrote C1')
    expect(newsOf(told, many, 200)).toMatch(/And \d+ more: read it before you change it\.$/)
  })
  it('says that it is a Spec now, that it is an Intent again, or that it is built somewhere else', () => {
    const agreed = agree({ ...start, readerSeen: { body: '', criteria: {}, fullAt: T0 } }, { then: 'save', via: 'screen' }, T1)
    expect(newsOf(told, agreed)).toBe('They agreed to it as it was and saved it: from now on it changes only by an amendment.')
    expect(newsOf(factsOf(agreed), reopenIntent(agreed, T1))).toContain('They took back their yes: it is an Intent again, and nothing of it is being built.')
    expect(newsOf(factsOf(agreed), agreed)).toBe('')
    expect(builtApart([12])).toMatch(/^They agreed to Spec 12, and it is built on its own, in another conversation\..*an amendment of that Spec, not a new Intent\.$/)
    expect(builtApart([12, 13, 14])).toMatch(/^They agreed to Specs 12, 13 and 14, and they are built on their own/)
    expect(builtApart([])).toBe('')
  })
})

describe('a call written before its agent knew of it', () => {
  /** The agent sends again what it had, with one thing of its own changed. */
  const sent: DefineInput = { ...INTENT, criteria: [{ id: 'C1', text: 'There is an Export button.' }, { id: 'C2', text: 'It has a row for each one.', shown: 'A test that counts them.' }, { id: 'C3', text: 'It has a header, bold.' }] }
  const after = (record: SpecRecord): SpecRecord => defineIntent(record, withTheirHand(told, record, sent), 'agent', T1)
  const texts = (record: SpecRecord): string[] => record.criteria.map(item => `${item.id} ${item.text}`)

  it('changes nothing that they changed, and the rest of it goes on', () => {
    expect(texts(after(theyDo({ criterion: 'C1', text: 'There is a button.' })))).toEqual(['C1 There is a button.', 'C2 It has a row for each one.', 'C3 It has a header, bold.'])
    expect(texts(after(theyDo({ criterion: 'C2', remove: true })))).toEqual(['C1 There is an Export button.', 'C3 It has a header, bold.'])
    expect(after(theyDo({ criterion: 'C2', shown: 'By looking at it.' })).criteria[1]!.shown).toBe('By looking at it.')
    expect(after(theyDo({ criterion: 'C1', kind: 'judgement' })).criteria[0]!.kind).toBe('judgement')
    expect(texts(after(theyDo({ text: 'It opens in a sheet.' })))).toContain('C4 It opens in a sheet.')
  })
  it('leaves their title, outcome and lines as they have them', () => {
    const theirs = proposeIntent(start, { outcome: 'A file.', constraints: ['No network.'], outOfScope: [] }, 'person', T1)
    expect(after(theirs)).toMatchObject({ outcome: 'A file.', title: 'Export customers', constraints: ['No network.'], outOfScope: [] })
  })
  it('goes on without what a choice of theirs took out, and leaves what it changed as they have it', () => {
    const option = { text: 'Tab', drop: ['C1', 'D1'], outcome: 'A file with tabs.', seeing: 'In the bar.' }
    const all = defineIntent(newIntent(1, T0), { ...INTENT, seeing: 'In the menu.', openQuestions: [{ question: SEPARATOR, options: [{ text: 'Comma' }, option] }] }, 'agent', T0)
    const chosen = changeIntentPart(all, { question: 0, option: 1 }, T1), late: DefineInput = { ...sent, openQuestions: undefined, seeing: 'In a menu.', decisions: [{ id: 'D1', text: 'It goes in a menu.', reason: 'The rest is there.' }, { text: 'It has an icon.', reason: 'As the rest.' }] }
    const next = defineIntent(chosen, withTheirHand(factsOf(all), chosen, late), 'agent', T1)
    expect(texts(next)).toEqual(['C2 It has a row for each one.', 'C3 It has a header, bold.'])
    expect(next).toMatchObject({ outcome: 'A file with tabs.', seeing: 'In the bar.', decisions: [{ id: 'D2', text: 'It has an icon.' }] })
    // Sent as it was, and not by its number, it does not come back as a new one either.
    expect(defineIntent(chosen, withTheirHand(factsOf(all), chosen, { decisions: [{ text: 'It goes in the menu.', reason: 'The rest is there.' }] }), 'agent', T1).decisions).toEqual([])
  })
  it('recognises a criterion that came without its number by what it said', () => {
    const theirs = theyDo({ criterion: 'C1', text: 'There is a button.' })
    expect(withTheirHand(told, theirs, { criteria: [{ text: 'There is an Export button.' }, { text: 'Another case.' }] }).criteria).toEqual([{ id: 'C1', text: 'There is a button.' }, { text: 'Another case.' }])
  })
})
