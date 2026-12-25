import { beforeEach, describe, expect, it, vi } from 'vitest'
import { intentRecord } from '../../components/intent-card/__tests__/intent-fixtures'
import { agreementStore, whatNow, type Agreement } from '../agreement-store'
import { cardSays } from '../intent-card'
import type { IntentStage, ReaderMark } from '../spec-record'

const seen = cardSays(intentRecord())
const kept: Extract<Agreement, { state: 'kept' }> = { state: 'kept', then: 'live', seen }
beforeEach(() => agreementStore.reset())

describe('what to do with a press that was kept', () => {
  const at = (stage: IntentStage, says = seen) => whatNow(kept, { view: { stage, asks: 0, small: false, looked: true, version: 'v2' }, says })
  it('waits while it is read, and goes on as soon as it is', () => {
    expect([at('checking'), at('ready'), at('unread')]).toEqual(['wait', 'send', 'send'])
  })
  it('is not done with something the person has not seen, nor over a question that is theirs', () => {
    expect(at('ready', cardSays(intentRecord({ outcome: 'Something else.' })))).toBe('changed')
    expect([at('asks'), at('incomplete')]).toEqual(['ask', 'ask'])
  })
  it('stops at what is marked and they have not seen, and goes on over what they have', () => {
    const mark = (id: string): ReaderMark => ({ id, about: 'coverage', text: 'x', state: 'open', at: '' })
    const [none, one, two] = [[], ['M1'], ['M1', 'M2']].map((ids) => cardSays(intentRecord({ marks: ids.map(mark) })))
    const after = (had: typeof seen, now: typeof seen) => whatNow({ ...kept, seen: had }, { view: { stage: 'ready', asks: 0, small: false, looked: true, version: 'v2' }, says: now })
    expect([after(none!, one!), after(one!, two!), after(two!, two!), after(two!, one!)]).toEqual(['marks', 'marks', 'send', 'send'])
  })
  it('is forgotten once there is nothing left to agree to', () => { expect(whatNow(kept, null)).toBe('drop') })
})

describe('what the person pressed', () => {
  it('is one for each Intent and plan of each project', () => {
    agreementStore.set('p1', 7, kept)
    agreementStore.set('p1', 'K1', { state: 'changed', at: 1 })
    expect([agreementStore.read('p1', 7), agreementStore.read('p1', 'K1')?.state, agreementStore.read('p2', 7)]).toEqual([kept, 'changed', null])
    agreementStore.set('p1', 7, null)
    expect(agreementStore.all().map(({ id }) => id)).toEqual(['K1'])
  })

  it('is looked at again when the last of what they typed is written', () => {
    const heard = vi.fn()
    agreementStore.subscribe(heard)
    const [one, two] = [agreementStore.beginChange('p1', 7), agreementStore.beginChange('p1', 7)]
    one(); one()
    expect([agreementStore.isChanging('p1', 7), heard.mock.calls]).toEqual([true, []])
    two()
    expect([agreementStore.isChanging('p1', 7), heard.mock.calls]).toEqual([false, [['p1', 7]]])
  })

  it('is said on the card while any surface shows it', () => {
    const [strip, board] = [agreementStore.show('p1', 7), agreementStore.show('p1', 7)]
    strip()
    expect(agreementStore.isInFront('p1', 7)).toBe(true)
    board()
    expect(agreementStore.isInFront('p1', 7)).toBe(false)
  })
})
