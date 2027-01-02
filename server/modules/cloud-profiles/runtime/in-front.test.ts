/** When a computer takes a phone for one that somebody has in front, by what it hears over its line and by when the cloud saw it. */
import { beforeEach, describe, expect, it } from 'vitest'
import { createInFront, type HeardPhone, type InFront } from './in-front'

const PHONE = 'phone', HOUR = 3_600_000, CARD = { since: 0 }
let clock: number, seenAt: number, listedAt: number | null, line: HeardPhone | null, asked: number, front: InFront
beforeEach(() => {
  clock = 10 * HOUR; listedAt = null; line = null; asked = 0
  front = createInFront({ session: { listed: () => listedAt === null ? null : [{ id: PHONE, seenAt }] as never, listedAt: () => listedAt, clockAhead: () => 0 }, heard: () => line, askAgain: () => { asked++ }, now: () => clock })
})
/** A round that brings who is in the account, as of now. The server marks the phone at most once a minute. */
function lists(isLooking: boolean): void { if (isLooking && clock - seenAt > 60_000) seenAt = clock; listedAt = clock; front.look() }
const inSeconds = (ms: number | null): number | null => ms === null ? null : (ms - clock) / 1_000

describe('whether somebody has the app in front', () => {
  it('of a phone that nobody has ever seen, or is not in the account any more, nobody does', () => {
    expect(front.unsureUntil(PHONE)).toBeNull()
    seenAt = clock; lists(true); listedAt = clock; front.look()
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(75)
    expect(front.unsureUntil('another')).toBeNull()
  })
  it('asks once who was seen, and waits for it a while and no longer', () => {
    seenAt = clock - HOUR; lists(false); clock += 50_000
    expect([inSeconds(front.unsureUntil(PHONE)), inSeconds(front.unsureUntil(PHONE)), asked]).toEqual([20, 20, 1])
    clock += 20_000
    expect([front.unsureUntil(PHONE), asked]).toEqual([null, 1])
  })
  it('does not wait for a list that could not be brought, nor asks again for one that took long to come', () => {
    seenAt = clock - HOUR; lists(false); clock += 50_000; front.unsureUntil(PHONE); clock += 1_000; front.look()
    expect(front.unsureUntil(PHONE)).toBeNull()
    clock += 50_000; front.unsureUntil(PHONE); lists(false); clock += 18_000
    expect([front.unsureUntil(PHONE), asked]).toEqual([null, 2])
  })
  it('does not take for somebody of now who the clock of this computer puts in the time to come', () => {
    seenAt = clock + HOUR; lists(false)
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(75)
    line = { at: clock + HOUR, askedAt: clock, isShowing: true, missions: new Map() }
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(8)
  })
  it('goes by the line that was heard a moment ago, and by the cloud if it has seen the phone since', () => {
    seenAt = clock; lists(true); line = { at: clock, askedAt: clock, isShowing: false, missions: new Map() }; clock += 14_000
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(1)
    clock += 1_000; expect(front.unsureUntil(PHONE)).toBeNull()
    for (let time = 0; time < 2; time++) { clock += 61_000; lists(true) }
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(75)
  })
  it('opened again a moment after its line was over, and with none this time, it is in front', () => {
    seenAt = clock - 61_000; lists(false); line = { at: clock, askedAt: clock, isShowing: true, missions: new Map() }
    // This computer looked a moment after the last thing it heard, and the next list says that the phone has been seen since.
    clock += 2_000; lists(false); clock += 18_000; lists(true)
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(75)
  })
  it('from when it asks for a line, though the cloud has not marked it yet, and by what it says over it once there is one', () => {
    seenAt = clock - 50_000; lists(true); line = { at: clock - 40_000, askedAt: clock - 60_000, isShowing: true, missions: new Map() }
    expect(front.unsureUntil(PHONE)).toBeNull()
    line = { ...line, askedAt: clock }; const since = clock - 10_000; clock += 5_000
    expect([inSeconds(front.unsureUntil(PHONE)), front.hasSaid(PHONE, { since }), front.hasSaid(PHONE, { since: since + 1 })]).toEqual([70, true, false])
    line = { ...line, at: clock }; clock += 8_000
    expect(front.unsureUntil(PHONE)).toBeNull()
    line = { ...line, at: -Infinity, askedAt: clock + HOUR }
    expect(inSeconds(front.unsureUntil(PHONE))).toBe(75)
  })
  it('forgets all of it with the account', () => {
    seenAt = clock; lists(true); clock += 61_000; lists(true); front.forget()
    expect([front.hasSaid(PHONE, CARD), front.unsureUntil(PHONE)]).toEqual([false, null])
  })
})

describe('whether the app has said it', () => {
  it('only if it was seen after it, by the lists and not by any clock', () => {
    seenAt = clock; lists(true); const since = clock
    clock += 61_000; lists(true)
    // It was seen after the first list, which may be a moment before it happened.
    expect(front.hasSaid(PHONE, { since })).toBe(false)
    clock += 61_000; lists(true)
    expect(front.hasSaid(PHONE, { since })).toBe(true)
    clock += 61_000; const other = clock; lists(false); clock += 61_000; lists(false)
    expect(front.hasSaid(PHONE, { since: other })).toBe(false)
  })
  it('at once with its mission on the screen, and not with another one', () => {
    line = { at: clock, askedAt: clock, isShowing: true, missions: new Map([['m', clock]]) }
    expect([front.hasSaid(PHONE, { since: clock, on: { mission: 'm', from: clock } }), front.hasSaid(PHONE, { since: clock, on: { mission: 'n', from: clock } }), front.hasSaid(PHONE, { since: clock + 1, on: { mission: 'm', from: clock + 1 } })]).toEqual([true, false, false])
  })
})
