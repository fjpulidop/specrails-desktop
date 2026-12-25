import { describe, expect, it } from 'vitest'
import { endSaid, hourSaid, type Around } from '../domain/hour-said'
import { iso } from '../domain/schedule'
import { MADRID, at } from '../__fixtures__/world'

const list = (id: string, startsAt: string, endsAt = at('7:00')) => ({ id, startsAt, endsAt, timeZone: MADRID })
const around = (time: string, more: Partial<Around> = {}): Around => ({ at: Date.parse(time), timeZone: MADRID, lists: [], last: null, ...more })
const said = (text: string, where: Around): string => { const hour = hourSaid(text, where); return 'wrong' in hour ? hour.wrong : `${iso(hour.startsAt)}${hour.listId ? ` ${hour.listId}` : ''}` }
const end = (text: string | undefined, startsAt: string, last: Around['last'] = null): string => { const hour = endSaid(text, Date.parse(startsAt), { timeZone: MADRID, last }); return 'wrong' in hour ? hour.wrong : iso(hour.endsAt) }

describe('an hour as a person says it', () => {
  it('is, for tonight, the one of the list there is, or the usual one', () => {
    expect(said('tonight', around(at('18:00')))).toBe(at('23:30'))
    expect(said('Tonight', around(at('18:00'), { last: { hour: '22:15', endHour: '6:00' } }))).toBe(at('22:15'))
    expect(said('tonight', around(at('18:00'), { last: { hour: '1:00', endHour: '7:00' } }))).toBe(at('1:00'))
    // The last time it was by day: it says nothing of a night.
    expect(said('tonight', around(at('18:00'), { last: { hour: '15:00', endHour: '19:00' } }))).toBe(at('23:30'))
    expect(said('tonight', around(at('18:00'), { lists: [list('a', at('22:00')), list('b', at('1:00')), list('c', at('23:30', 26), at('7:00', 27))] }))).toBe(`${at('1:00')} b`)
  })
  it('joins the list that is at work, and goes to the next quarter of an hour when the usual one has passed', () => {
    expect(said('tonight', around(at('1:20'), { lists: [list('a', at('23:30'))] }))).toBe(`${at('23:30')} a`)
    expect(said('tonight', around(at('1:20')))).toBe(at('1:45'))
    expect(said('tonight', around(at('23:46')))).toBe(at('0:15'))
    // From six in the morning, tonight is the next one, with a list still at work too.
    expect(said('tonight', around(at('6:30'), { lists: [list('a', at('23:30'))] }))).toBe(at('23:30', 26))
    expect(said('tonight', around(at('8:05')))).toBe(at('23:30', 26))
  })
  it('is, for tomorrow, the usual one of the next day', () => {
    expect(said('tomorrow', around(at('18:00')))).toBe(at('23:30', 26))
    expect(said('tomorrow', around(at('18:00'), { lists: [list('a', at('23:30', 26), at('7:00', 27))] }))).toBe(`${at('23:30', 26)} a`)
  })
  it('is the next time that the clock says it, or the day and the time as they are', () => {
    expect(said('23:30', around(at('18:00')))).toBe(at('23:30'))
    expect(said('7:15', around(at('18:00')))).toBe(at('7:15'))
    expect(said('2026-12-27T22:00', around(at('18:00')))).toBe(at('22:00', 27))
    expect(said('2026-12-27T22:00:00Z', around(at('18:00')))).toBe('2026-12-27T22:00:00.000Z')
    expect(said('2026-12-27T22:00:30.500-05:00', around(at('18:00')))).toBe('2026-12-28T03:00:30.500Z')
    expect(said('23:30', around(at('18:00'), { lists: [list('a', at('23:30'))] }))).toBe(`${at('23:30')} a`)
  })
  it('says when it has passed, and when nobody can read it', () => {
    expect(said('2026-12-24T22:00', around(at('18:00')))).toBe('past')
    for (const text of ['', 'midnight', '25:00', '23:60', '2026-02-30T10:00', '2026-12-27T24:00', '2026-12-27', '11 pm']) expect(said(text, around(at('18:00'))), text).toBe('unreadable')
  })
})
describe('until when, as a person says it', () => {
  it('is the first time that the clock says it after the start, or the day and the time as they are', () => {
    expect(end('6:30', at('23:30'))).toBe(at('6:30'))
    expect(end('23:45', at('23:30'))).toBe(at('23:45'))
    expect(end('2026-12-26T09:00', at('23:30'))).toBe(at('9:00'))
    expect(end('2026-12-25T21:00', at('23:30'))).toBe('before')
    expect(end('late', at('23:30'))).toBe('unreadable')
  })
  it('is the one of the last night when nobody says it, and four hours by day', () => {
    expect(end(undefined, at('23:30'))).toBe(at('7:00'))
    expect(end(undefined, at('22:00'), { hour: '23:30', endHour: '6:15' })).toBe(at('6:15'))
    expect(end(undefined, at('23:30'), { hour: '15:00', endHour: '19:00' })).toBe(at('7:00'))
    expect(end(undefined, at('15:00', 25))).toBe(at('19:00'))
  })
  it('is the one of the last time for that same hour, also by day', () => {
    expect(end(undefined, at('15:00', 25), { hour: '15:00', endHour: '23:00' })).toBe(at('23:00'))
    expect(end(undefined, at('15:15', 25), { hour: '15:00', endHour: '23:00' })).toBe(at('19:15'))
    expect(end(undefined, at('3:30'), { hour: '3:30', endHour: '5:00' })).toBe(at('5:00'))
  })
  it('gives four hours at least to what begins past midnight', () => {
    expect(end(undefined, at('2:45'))).toBe(at('7:00'))
    expect(end(undefined, at('6:45'))).toBe(at('10:45'))
    expect(end(undefined, at('3:30'), { hour: '23:30', endHour: '2:00' })).toBe(at('7:30'))
  })
})
