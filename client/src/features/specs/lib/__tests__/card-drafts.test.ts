import { beforeEach, describe, expect, it, vi } from 'vitest'
import { archived, intentRecord } from '../../components/intent-card/__tests__/intent-fixtures'
import { agreementStore } from '../agreement-store'
import { ADD, cardDrafts, changeOf, fieldOf, goesWithOthers, isAdded, saysNothingEmpty, valueOf, type Draft } from '../card-drafts'

const draft = (over: Partial<Draft> = {}): Draft => ({ text: 'Half a sent', state: 'typing', was: '', about: 'Outcome', ...over })
const put = (field: string, over: Partial<Draft> | null): void => cardDrafts.put('p1', 7, 7, field, over && draft(over))
const states = (): Record<string, string> => Object.fromEntries(cardDrafts.of('p1', 7).fields)
beforeEach(() => { cardDrafts.reset(); agreementStore.reset() })

describe('what a field says, and the change that writes it', () => {
  const who = archived({ question: 'Who can export?', options: undefined }), record = intentRecord({ openQuestions: [archived(), { ...who, answer: 'The owner' }] })
  it.each([
    ['title', record.title, { title: 'New' }],
    ['outOfScope', 'The Excel format (.xlsx).\nExporting the orders.', { outOfScope: ['New'] }],
    [fieldOf.criterion('C3'), record.criteria[2]!.text, { criterion: 'C3', text: 'New' }],
    [fieldOf.shown('C1'), record.criteria[0]!.shown, { criterion: 'C1', shown: 'New' }],
    [fieldOf.answer('Who can export?'), 'The owner', { question: 1, asked: 'Who can export?', answer: 'New' }],
    [fieldOf.instead('D2'), '', { decision: 'D2', instead: 'New' }],
    [ADD, '', { text: 'New' }],
    [`${ADD}:1`, '', { text: 'New' }],
  ])('%s', (field, says, change) => {
    expect([valueOf(field, record), changeOf(field, 'New', record)]).toEqual([says, change])
  })

  it('is the outcome they have in front, that the recommended answer changes: what it said before is something else', () => {
    const changed = intentRecord({ openQuestions: [archived({ options: [{ text: 'Only what is in the list', recommended: true, outcome: 'It has what you see.' }, { text: 'All of them' }] })] })
    expect(valueOf('outcome', changed)).toBe('It has what you see.')
  })

  it('has no change once what it is about is not there, or it is not an Intent', () => {
    const fields = [fieldOf.criterion('C9'), fieldOf.shown('C9'), fieldOf.instead('D9'), fieldOf.answer('Where from?')]
    expect(fields.map((field) => changeOf(field, 'New', record))).toEqual([null, null, null, null])
    expect(changeOf('title', 'New', { ...record, state: 'saved' })).toBeNull()
  })

  it('reopens a question when its answer is left empty, and takes one line for each thing of a list', () => {
    expect(changeOf(fieldOf.answer('Who can export?'), '', record)).toEqual({ question: 1, asked: 'Who can export?', open: true })
    expect(changeOf('constraints', '- One\n\n • Two \n* Three', record)).toEqual({ constraints: ['One', 'Two', 'Three'] })
  })

  it('knows the ones that say nothing when they are empty, and the ones that go together', () => {
    const fields = ['title', fieldOf.criterion('C1'), fieldOf.shown('C1'), fieldOf.answer('x'), fieldOf.instead('D1'), ADD]
    expect(fields.filter(saysNothingEmpty)).toEqual([fieldOf.criterion('C1'), fieldOf.instead('D1'), ADD])
    expect(fields.filter(goesWithOthers)).toEqual([fieldOf.answer('x'), fieldOf.instead('D1')])
    expect([isAdded(ADD), isAdded(`${ADD}:2`)]).toEqual([false, true])
  })
})

describe('what they are writing', () => {
  it('holds what they pressed from the first key until it is written, or known not to be', () => {
    put('outcome', {}); put('title', {})
    expect(agreementStore.isChanging('p1', 7)).toBe(true)
    put('outcome', { state: 'writing' }); put('title', { state: 'failed' })
    expect([agreementStore.isChanging('p1', 7), states(), cardDrafts.hasFailed('p1', 7)]).toEqual([true, { outcome: 'writing', title: 'failed' }, true])
    put('outcome', null)
    expect([agreementStore.isChanging('p1', 7), states()]).toEqual([false, { title: 'failed' }])
  })

  it('changes what a card knows when it is begun, said or written, and not with each key', () => {
    put('outcome', { text: 'H' })
    const before = cardDrafts.of('p1', 7), heard = vi.fn(), stop = cardDrafts.subscribe(heard)
    put('outcome', { text: 'Ha' }); put('outcome', { text: 'Hal' })
    expect([cardDrafts.of('p1', 7) === before, cardDrafts.read('p1', 7, 'outcome')?.text, heard.mock.calls.length]).toEqual([true, 'Hal', 2])
    put('outcome', { text: 'Hal', state: 'writing' })
    expect(cardDrafts.of('p1', 7)).not.toBe(before)
    stop()
  })

  it('answers a question from the moment it is said, and until an option of it is written', () => {
    put(fieldOf.answer('Who can export?'), {})
    expect([...cardDrafts.of('p1', 7).answering]).toEqual([])
    put(fieldOf.answer('Who can export?'), { state: 'said' })
    const one = cardDrafts.answering('p1', 7, 'And when?'), two = cardDrafts.answering('p1', 7, 'And when?')
    expect([...cardDrafts.of('p1', 7).answering]).toEqual(['Who can export?', 'And when?'])
    one()
    expect(cardDrafts.of('p1', 7).answering.has('And when?')).toBe(true)
    two(); put(fieldOf.answer('Who can export?'), null)
    expect(cardDrafts.of('p1', 7).answering.size).toBe(0)
  })

  it('that is a criterion more has a field of its own while it is written, and the next one can be begun', () => {
    put(ADD, { text: 'The first one' })
    const field = cardDrafts.add('p1', 7, 7, draft({ text: 'The first one', state: 'writing' }))
    put(ADD, { text: 'The sec' })
    expect([isAdded(field), states()]).toEqual([true, { [field]: 'writing', [ADD]: 'typing' }])
  })

  it('and is about something that has gone has no place: it is theirs until they send it or throw it away', () => {
    put(fieldOf.criterion('C9'), { state: 'failed', text: ' Only the owner ', about: 'With no customer in the list' }); put('title', { state: 'failed' })
    cardDrafts.displace('p1', intentRecord(), 7)
    const [words] = cardDrafts.of('p1', 7).unplaced
    expect([words, states()]).toEqual([{ about: 'With no customer in the list', text: 'Only the owner' }, { title: 'failed' }])
    cardDrafts.drop('p1', 7, words!)
    expect(cardDrafts.of('p1', 7).unplaced).toEqual([])
  })

  it('is of one Spec of one project', () => {
    put('outcome', {})
    expect([cardDrafts.of('p2', 7).fields.size, cardDrafts.of('p1', 8).fields.size, cardDrafts.read('p2', 7, 'outcome')]).toEqual([0, 0, undefined])
  })
})
