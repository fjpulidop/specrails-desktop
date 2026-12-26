import { describe, expect, it } from 'vitest'
import { changeIntentPart, defineIntent } from '../../specs/domain/intent-card'
import { newIntent } from '../../specs/domain/spec-record'
import { intentAnswer, numbersOf, toldApart, type AnsweredIntent } from './intent-answer'

const NOW = '2026-12-22T10:00:00.000Z'
const mark = { id: 'M1', about: 'criterion' as const, criterionId: 'C2', text: 'Which rows?', suggestion: 'It has a row for each customer.' }
const said = (intent: Partial<AnsweredIntent>): string => intentAnswer([{ id: 12, next: 'done', ...intent }])

describe('what an agent is answered when it presents an Intent', () => {
  it('is how it stands and the one thing that is next', () => {
    expect(said({ created: true, drawn: true, numbers: 'Its criteria are C1–C3, in the order you sent them.' })).toBe('Spec 12: the user has its card. Its criteria are C1–C3, in the order you sent them.\nRead and ready. Your next message is the last of this turn: say in it what you found, in two or three lines, and announce nothing. The card is open over it, so what you would still ask the user goes on the card first, with keep: true.')
    expect(said({ next: 'asks' })).toBe('Spec 12: corrected.\nRead. The user has its questions in front. Your next message is the last of this turn: say in it what you found, in two or three lines, and announce nothing. Do not ask them again.')
    expect(said({ next: 'not-looked' })).toContain('open the project, then send found')
    expect(said({ next: 'failed', detail: 'The limit is used up.' })).toContain('It is stored, but it could not be read (The limit is used up.).')
    expect(said({ next: 'incomplete', missing: ['It has no title.'] })).toBe('Spec 12: corrected.\nMissing: It has no title.\nSend what is missing with keep: true.')
  })
  it('asks for the drawing nobody asked for once its card is up, and only then', () => {
    const DRAW = 'If it changes the shape of a screen, or the way through several, send its sketch now, with keep: true and saying nothing before it.'
    for (const next of ['done', 'asks', 'late', 'failed'] as const) {
      expect(said({ created: true, next })).toContain(`${DRAW} Then your next message is the last of this turn`)
      for (const other of [{ created: true, drawn: true }, {}]) expect(said({ ...other, next })).not.toContain('sketch')
    }
    // With something to settle it goes in that call, and a yes they gave does not wait for it.
    expect(said({ created: true, next: 'settle', marks: [mark] })).not.toContain(DRAW)
    expect(said({ created: true, said: true })).toContain(`tell them what you decided since. If not, if it changes the shape of a screen`)
  })
  it('gives the marks with what each is about, and how they are settled', () => {
    const text = said({ next: 'settle', marks: [mark, { id: 'M2', about: 'coverage', text: 'Nobody in the list.', suggestion: 'With nobody, it has the header.' }, { id: 'M3', about: 'question', text: 'Who may export?', who: 'person' }] })
    expect(text).toContain('- M1 (C2): Which rows? Instead: "It has a row for each customer."\n- M2 (missing): Nobody in the list. Add: "With nobody, it has the header."\n- M3 (a question, only the user can answer it): Who may export?')
    expect(text).toMatch(/Settle all of it in one more call, saying nothing of it: it is not for the user\. .*answers: \["M1"\]/)
    // The answers that the reader sees to one that is theirs come with it.
    expect(said({ next: 'settle', marks: [{ id: 'M4', about: 'question', text: 'Who may export?', who: 'person', options: ['Only the owner', 'Everybody'] }] })).toContain('- M4 (a question, only the user can answer it): Who may export? Answers to give them: "Only the owner" / "Everybody".')
  })
  it('says what they did on the card meanwhile, what was left out, and that their words were their yes only if they were', () => {
    expect(said({ meanwhile: 'They took out C2.', left: ['There is no mark M9.'] })).toContain('On the card meanwhile: They took out C2. That stays as they have it.\nThere is no mark M9.')
    expect(said({ said: true })).toBe('Spec 12: corrected.\nRead and ready. If what they wrote was their yes too, call agree now with all they wrote, and tell them what you decided since. If not, your next message is the last of this turn: say in it what you found, in two or three lines, and announce nothing. The card is open over it, so what you would still ask the user goes on the card first, with keep: true.')
    expect(said({ said: true, missing: ['It has no title.'], next: 'incomplete' })).not.toContain('agree')
    // One thing is next, also when there is something to settle before.
    expect(said({ said: true, next: 'settle', marks: [mark] })).toMatch(/\nA reader who was not here marked this\. Settle all of it in one more call, .* and then call agree with all they wrote\.$/)
  })
  it('says that nothing can be built there yet as soon as its turn may end, so that nobody is asked to go ahead', () => {
    const answer = (next: AnsweredIntent['next'], why?: 'no-git' | 'no-commits'): string => intentAnswer([{ id: 12, next }], undefined, [], why)
    expect(answer('done', 'no-git')).toBe(`${answer('done')}\nIt cannot be built yet: the project has no Git repository, and their card says so. Say that too, and do not ask them to go ahead.`)
    expect(answer('asks', 'no-commits')).toContain('nobody has committed anything in the repository, and their card has the button that does it')
    for (const next of ['settle', 'incomplete', 'not-looked'] as const) expect(answer(next, 'no-git')).not.toContain('cannot be built')
  })
  it('speaks for a whole plan with what is most behind, and says which steps were not taken', () => {
    const steps: AnsweredIntent[] = [{ id: 1, step: 1, next: 'done' }, { id: 2, step: 2, next: 'settle', marks: [mark] }, { id: 3, step: 3, next: 'incomplete', missing: ['It has no title.'] }]
    const text = intentAnswer(steps, { name: 'Returns', steps: 3 }, [{ step: 4, reason: 'step is a number.' }])
    expect(text).toMatch(/^The plan "Returns" has 3 steps, built in this order\.\nStep 1, Spec 1: corrected\./)
    expect(text).toContain('Step 4 was not taken: step is a number. The others are stored: send only this one again, with its step.')
    expect(text.endsWith('Step 3: Send what is missing with keep: true.')).toBe(true)
    expect(intentAnswer(steps.slice(0, 2), { name: 'Returns', steps: 2 })).toContain('Marks:\n- M1 (C2)')
  })
  it('has it say, in what it tells them already, that something comes after it and how they have it', () => {
    const HALF = 'Half of one of those lines says what is defined now, and that the rest, which the card lists, is one press or one word away.'
    for (const next of ['done', 'asks', 'late', 'failed'] as const) {
      expect(said({ created: true, next, leavesMore: true }).endsWith(` ${HALF}`)).toBe(true)
      expect(said({ created: true, next })).not.toContain(HALF)
    }
    // Not while it is still at it, when nothing of its own reaches them.
    for (const next of ['settle', 'incomplete', 'not-looked'] as const) expect(said({ next, leavesMore: true, marks: [mark], missing: ['It has no title.'] })).not.toContain(HALF)
  })
  it('goes on until what they asked for has its steps, and then it ends', () => {
    const left = [{ number: 2, text: 'Send the list by mail.' }], plan = { name: 'Customers', steps: 2 }, steps: AnsweredIntent[] = [{ id: 2, step: 2, next: 'done', created: true, drawn: true }]
    const goesOn = intentAnswer(steps, plan, [], 'no-git', { id: 1, left })
    expect(goesOn).toContain('Of what comes after Spec 1 there is no step yet for:\n2. Send the list by mail.\n')
    expect(goesOn).not.toContain('the last of this turn')
    // With something to settle, that too.
    expect(intentAnswer([{ ...steps[0]!, next: 'settle', marks: [mark] }], plan, [], undefined, { id: 1, left })).toMatch(/Settle all of it[\s\S]*there is no step yet for:/)
    expect(intentAnswer(steps, plan, [], undefined, { id: 1, left: [] })).toBe(intentAnswer(steps, plan))
    // It only added some: it is asked whether one of them is of a line, and its turn ends all the same.
    const untold = intentAnswer(steps, plan, [], undefined, { id: 1, left, isUntold: true })
    expect(untold).toMatch(/Spec 1 still says that this comes after it:\n2\. Send the list by mail\.[\s\S]*the last of this turn/)
  })
  it('says why a step that is there already is not taken, and asks for nothing', () => {
    expect(intentAnswer([{ id: 2, step: 2, next: 'done' }], { name: 'Customers', steps: 2 }, [{ step: 1, reason: 'Spec 1 stays as it is.', stays: true }])).toContain('\nSpec 1 stays as it is.\nRead and ready.')
  })
})

describe('the numbers it is given', () => {
  const record = defineIntent(newIntent(1, NOW), { criteria: ['a', 'b', 'c'].map(text => ({ text })), decisions: [{ text: 'd', reason: 'r' }] }, 'agent', NOW)
  it('are all of them the first time, and only the new ones later', () => {
    expect(numbersOf(undefined, record)).toBe('Its criteria are C1–C3 and its decisions D1, in the order you sent them.')
    expect(numbersOf(record, defineIntent(record, { keep: true, criteria: [{ text: 'e' }] }, 'agent', NOW))).toBe('New in it: C4, in the order you sent them.')
    expect(numbersOf(record, changeIntentPart(record, { criterion: 'C1', remove: true }, NOW))).toBe('')
  })
})

it('tells in one turn all that waits for it, of every Intent', () => {
  const text = toldApart([{ id: 1, title: 'Export', marks: [mark], hasWritten: false, asked: [] }, { id: 2, title: 'Import', marks: [], hasWritten: true, asked: ['And the date?'] }])
  expect(text).toContain('Spec 1, "Export":\nA reader who was not here marked this. Settle it: it is not for the user.\n- M1 (C2)')
  expect(text).toContain('Spec 2, "Import":\nWhat the user decided on the card, as said above, is not whole in it yet. Write in all that it changes: ')
  expect(text).toContain('\nThe user asks, from the card: "And the date?"')
  expect(text).toMatch(/All of it in one specrails_mission\(intent\) call, with keep: true\./)
})
