import { describe, expect, it } from 'vitest'
import { afterHearing, asOfHere, hasEnded, nextSeq, notSent, orderOf, overdue, seqAfter, serverSays, type OrderState } from './order-state'
import type { OrderReply } from './orders'

const HOUR = 3_600_000, DAY = 24 * HOUR
const EVERY: OrderState[] = ['sending', 'waiting', 'running', 'done', 'refused', 'failed', 'unknown', 'expired', 'cancelled']
const reply = (state: OrderReply['state'], more: Partial<OrderReply> = {}): OrderReply => ({ v: 1, state, ...more })
const quiet = (state: OrderState) => ({ state, replies: 0 }), spoken = (state: OrderState, replies = 2) => ({ state, replies })

describe('what that computer says', () => {
  it.each(EVERY.filter(state => state !== 'sending'))('counts over whatever only the server had said: %s', state => {
    for (const word of ['taken', 'answered'] as const) expect(afterHearing(quiet(state), { state: word, said: { n: 1, reply: reply('done') } })).toEqual({ state: 'done', reply: reply('done'), replies: 1 })
  })
  it('counts once, never after a later one, and not at all once it said how it ended', () => {
    for (const n of [1, 2]) for (const word of ['taken', 'answered'] as const) expect(afterHearing(spoken('running'), { state: word, said: { n, reply: reply('failed') } })).toBeNull()
    for (const state of ['done', 'refused', 'failed'] as const) {
      expect(hasEnded(spoken(state))).toBe(true)
      for (const word of ['waiting', 'taken', 'answered', 'cancelled'] as const) for (const said of [undefined, null, { n: 9, reply: reply('running') }, { n: 9, reply: null }]) expect(afterHearing(spoken(state), { state: word, said })).toBeNull()
    }
  })
  it('is not known when what the server gives as its answer is not of it', () => {
    for (const said of [null, { n: 5, reply: null }]) {
      expect(afterHearing(quiet('waiting'), { state: 'answered', said })).toEqual({ state: 'unknown', reply: null })
      expect(afterHearing(quiet('waiting'), { state: 'taken', said })).toBeNull()
    }
    expect(afterHearing(quiet('unknown'), { state: 'answered', said: { n: 1, reply: reply('done') } })).toMatchObject({ state: 'done' })
  })
})

describe('what the server says', () => {
  it('is only that it was taken, taken back, or not opened by anybody', () => {
    expect(afterHearing(quiet('sending'), { state: 'waiting' })).toEqual({ state: 'waiting' })
    for (const state of ['sending', 'waiting', 'expired', 'cancelled'] as const) expect(afterHearing(quiet(state), { state: 'taken' })).toMatchObject({ state: 'running' })
    expect(afterHearing(quiet('waiting'), { state: 'answered' })).toEqual({ state: 'refused', reply: reply('refused', { code: 'not_opened' }) })
    expect(afterHearing(quiet('waiting'), { state: 'cancelled' })).toEqual({ state: 'cancelled', reply: null })
    expect(afterHearing(quiet('cancelled'), { state: 'waiting' })).toBe('take back')
  })
  it('cannot undo what the computer said: only that nothing more will come', () => {
    expect(serverSays(spoken('running'), 'cancelled')).toEqual({ state: 'unknown', reply: null })
    expect(afterHearing(spoken('running'), { state: 'answered' })).toEqual({ state: 'unknown', reply: null })
    expect(afterHearing(spoken('running'), { state: 'cancelled', said: { n: 1, reply: reply('running') } })).toEqual({ state: 'unknown', reply: null })
    expect(afterHearing(spoken('unknown'), { state: 'taken' })).toBeNull()
  })
  it('that nobody could open it, or that it never left, does not go before what the computer says of it later', () => {
    for (const { state } of [quiet('refused'), notSent('failed')]) {
      expect(hasEnded(quiet(state))).toBe(false)
      for (const word of ['waiting', 'taken', 'answered', 'cancelled'] as const) expect(afterHearing(quiet(state), { state: word })).toBeNull()
      expect(afterHearing(quiet(state), { state: 'answered', said: { n: 1, reply: reply('done') } })).toMatchObject({ state: 'done' })
    }
  })
})

it('its time ends it only while nobody is at it, and what was taken when a day went by', () => {
  const at = 10 * DAY, row = (state: OrderState) => ({ state, at, expiresAt: at + HOUR })
  expect([overdue(row('sending'), at + HOUR), overdue(row('waiting'), at + HOUR), overdue(row('running'), at + DAY)]).toEqual([null, null, null])
  expect(overdue(row('sending'), at + HOUR + 1)).toEqual(notSent('expired'))
  expect(overdue(row('waiting'), at + HOUR + 1)).toEqual({ state: 'expired', reply: null })
  expect(overdue(row('running'), at + DAY + 1)).toEqual({ state: 'unknown', reply: null })
  for (const state of EVERY.slice(3)) expect(overdue(row(state), at + 9 * DAY)).toBeNull()
})
it('too late there is what it says, unless it is well in time here: then the time of the two is not the same', () => {
  const late = reply('refused', { code: 'expired' }), at = 10 * DAY, minutes = (left: number) => asOfHere(late, at + left * 60_000, at)
  expect([minutes(-1), minutes(0), minutes(5)]).toEqual([late, late, late])
  expect([minutes(6), minutes(60)]).toEqual([{ ...late, code: 'clock' }, { ...late, code: 'clock' }])
  expect(asOfHere(reply('refused', { code: 'changed' }), at + HOUR, at)).toEqual(reply('refused', { code: 'changed' }))
})
it('its number goes above every one before it, whatever the clock says, and no further than a clock can say', () => {
  expect([nextSeq(0, 500), nextSeq(500, 500), nextSeq(900, 500)]).toEqual([500, 501, 901])
  expect(seqAfter(5, reply('refused', { code: 'out_of_order', seq: 90 }))).toBe(90)
  expect(seqAfter(95, reply('refused', { code: 'out_of_order', seq: 90 }))).toBe(95)
  expect(seqAfter(5, reply('refused', { code: 'changed', seq: 90 }))).toBe(5)
  expect(seqAfter(5, reply('refused', { code: 'out_of_order', seq: Number.MAX_SAFE_INTEGER }))).toBe(8.64e15)
})
it('it lives as long as its kind', () => {
  const place = { profile: 'p', project: 'q' }
  expect(orderOf({ kind: 'spec.stop', item: 'spec/1', seen: 's' }, place, 7, 1000)).toEqual({ v: 1, seq: 7, at: 1000, expiresAt: 601_000, ...place, kind: 'spec.stop', item: 'spec/1', seen: 's' })
  expect(orderOf({ kind: 'chain.hold', item: 'chain/K1', seen: 's' }, place, 7, 1000).expiresAt).toBe(1000 + HOUR)
})
