import { beforeEach, describe, expect, it, vi } from 'vitest'
import { intentRecord } from '../../components/intent-card/__tests__/intent-fixtures'
import { agreementStore, isWaiting, pressedOn, whatNow, type Agreement } from '../agreement-store'
import { cardSays } from '../intent-card'
import type { IntentStage, ReaderMark } from '../spec-record'

const seen = cardSays(intentRecord())
const kept: Extract<Agreement, { state: 'kept' }> = { state: 'kept', press: 'one', then: 'live', seen, by: 'card' }
beforeEach(() => agreementStore.reset())

describe('what to do with a press that was kept', () => {
  const at = (stage: IntentStage, says = seen, walks = false) => whatNow(kept, { view: { stage, asks: 0, small: false, looked: true, version: 'v2' }, says, walks })
  it('is sent whether it has been read or not: Specrails goes on with it when it has', () => {
    expect([at('checking'), at('ready'), at('unread'), at('failed')]).toEqual(['send', 'send', 'send', 'send'])
  })
  it('waits while Auto Check goes on with all of it by itself', () => {
    expect([at('checking', seen, true), at('ready', seen, true)]).toEqual(['wait', 'wait'])
  })
  it('is not done with something the person has not seen, nor over a question that is theirs', () => {
    expect(at('ready', cardSays(intentRecord({ outcome: 'Something else.' })))).toBe('changed')
    expect([at('asks'), at('incomplete')]).toEqual(['ask', 'ask'])
  })
  it('stops at what is marked and they have not seen, and goes on over what they have', () => {
    const mark = (id: string): ReaderMark => ({ id, about: 'coverage', text: 'x', state: 'open', at: '' })
    const [none, one, two] = [[], ['M1'], ['M1', 'M2']].map((ids) => cardSays(intentRecord({ marks: ids.map(mark) })))
    const after = (had: typeof seen, now: typeof seen, stage: IntentStage = 'ready') => whatNow({ ...kept, seen: had }, { view: { stage, asks: 0, small: false, looked: true, version: 'v2' }, says: now, walks: false })
    expect([after(none!, one!), after(one!, two!), after(two!, two!), after(two!, one!)]).toEqual(['marks', 'marks', 'send', 'send'])
    // While it is read they are being settled.
    expect(after(none!, one!, 'checking')).toBe('send')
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

  it('is looked at again when they begin to change it, and when the last of that is written', () => {
    const heard = vi.fn()
    agreementStore.subscribe(heard)
    const [one, two] = [agreementStore.beginChange('p1', 7), agreementStore.beginChange('p1', 7)]
    expect(heard.mock.calls).toEqual([['p1', 7]])
    one(); one()
    expect([agreementStore.isChanging('p1', 7), heard.mock.calls.length]).toEqual([true, 1])
    two()
    expect([agreementStore.isChanging('p1', 7), heard.mock.calls]).toEqual([false, [['p1', 7], ['p1', 7]]])
  })

  it('has what they have written since, wherever it waits, and does not go on without what could not be written', async () => {
    const theirs = cardSays(intentRecord({ outcome: 'What they have just written.' }))
    agreementStore.set('p1', 7, kept)
    const end = agreementStore.beginChange('p1', 7), apart = agreementStore.withWhatTheyWrite('p1', 7, seen)
    agreementStore.theyWrote('p1', 7, () => theirs)
    end()
    expect([agreementStore.read('p1', 7), await apart]).toEqual([{ ...kept, seen: theirs }, theirs])
    const again = agreementStore.beginChange('p1', 7), lost = agreementStore.withWhatTheyWrite('p1', 7, theirs)
    agreementStore.notWritten('p1', 7)
    again()
    expect([agreementStore.read('p1', 7)?.state, await lost]).toEqual(['unwritten', null])
    // With nothing on its way, it is what they had in front.
    expect(await agreementStore.withWhatTheyWrite('p1', 7, seen)).toBe(seen)
  })

  it('is the one Specrails holds when there is none here, or the one here is over', () => {
    const held = { then: 'save' as const }
    expect([pressedOn(null, held), pressedOn({ state: 'changed', at: 1 }, held), pressedOn(kept, held), pressedOn(kept, null)]).toEqual([{ state: 'held', then: 'save' }, { state: 'held', then: 'save' }, kept, kept])
    expect([isWaiting(kept), isWaiting({ ...kept, state: 'left' }), isWaiting({ state: 'held', then: 'save' }), isWaiting({ ...kept, state: 'sending' }), isWaiting({ state: 'marks', at: 1 }), isWaiting(null)]).toEqual([true, true, true, false, false, false])
  })

  it('is answered by the card where it was given, or by the one in front once that one is gone', () => {
    const close = agreementStore.open('card')
    agreementStore.open('other')
    expect([agreementStore.isFor('card', 'card', false), agreementStore.isFor('other', 'card', true)]).toEqual([true, false])
    close()
    expect([agreementStore.isFor('other', 'card', true), agreementStore.isFor('other', 'card', false)]).toEqual([true, false])
  })

  it('and all that is done to it go one after another, in the order they did it, whatever fails', async () => {
    const done: string[] = []
    const work = (name: string, ms: number, fails = false) => agreementStore.inTurn('p1', 7, async () => { await new Promise((resolve) => { setTimeout(resolve, ms) }); done.push(name); if (fails) throw new Error(name) })
    const [one, two, three] = [work('one', 20), work('two', 5, true), work('three', 0)], other = agreementStore.inTurn('p1', 8, async () => { done.push('of another') })
    await Promise.allSettled([one, two, three, other])
    expect(done).toEqual(['of another', 'one', 'two', 'three'])
    await expect(two).rejects.toThrow('two')
  })

  it('is said on the card while any surface shows it', () => {
    const [strip, board] = [agreementStore.show('p1', 7), agreementStore.show('p1', 7)]
    strip()
    expect(agreementStore.isInFront('p1', 7)).toBe(true)
    board()
    expect(agreementStore.isInFront('p1', 7)).toBe(false)
  })
})
