import { describe, expect, it } from 'vitest'
import { awakeFrom, defaultEnd, instantIn, isTimeZone, localTime, lookBefore, nextAt, nightOf, tonight } from '../domain/hours'
import { iso } from '../domain/schedule'
import { MADRID, at } from '../__fixtures__/world'

const NEW_YORK = 'America/New_York'
const said = (timeZone: string, day: string, time: string): string => { const [year, month, date] = day.split('-').map(Number), [hour, minute] = time.split(':').map(Number); return iso(instantIn(timeZone, { year: year!, month: month!, day: date!, hour: hour!, minute: minute! })) }

describe('an hour of the clock and the instant it is', () => {
  it('is one instant in each zone, and the same one from wherever it is looked at', () => {
    expect(said(MADRID, '2026-12-25', '23:30')).toBe('2026-12-25T22:30:00.000Z')
    expect(said(NEW_YORK, '2026-12-25', '17:30')).toBe('2026-12-25T22:30:00.000Z')
    expect(localTime(Date.parse(at('23:30')), NEW_YORK)).toEqual({ year: 2026, month: 12, day: 25, hour: 17, minute: 30 })
  })
  it('moves forward when the clocks skip it, and is the first of the two when they repeat it', () => {
    expect(said(MADRID, '2027-03-28', '2:30')).toBe('2027-03-28T01:30:00.000Z')
    expect(localTime(Date.parse(said(MADRID, '2027-03-28', '2:30')), MADRID)).toMatchObject({ hour: 3, minute: 30 })
    expect(said(MADRID, '2026-10-25', '2:30')).toBe('2026-10-25T00:30:00.000Z')
    expect(said(NEW_YORK, '2027-03-14', '2:15')).toBe('2027-03-14T07:15:00.000Z')
    expect(said(NEW_YORK, '2026-11-01', '1:30')).toBe('2026-11-01T05:30:00.000Z')
    // A change of only half an hour, and zones that are not at a whole hour.
    expect(said('Australia/Lord_Howe', '2026-10-04', '2:15')).toBe('2026-10-03T15:45:00.000Z')
    expect(said('Asia/Kathmandu', '2026-12-25', '23:30')).toBe('2026-12-25T17:45:00.000Z')
  })
  it('is the next one that the clock says, today or tomorrow', () => {
    expect(iso(nextAt(Date.parse(at('22:00')), MADRID, { hour: 23, minute: 30 }))).toBe(at('23:30'))
    expect(iso(nextAt(Date.parse(at('23:30')), MADRID, { hour: 23, minute: 30 }))).toBe(at('23:30', 26))
    expect(iso(nextAt(Date.parse(at('23:30')), MADRID, { hour: 7, minute: 0 }))).toBe(at('7:00'))
  })
  it('knows a time zone from what is not one', () => {
    expect([MADRID, 'UTC', 'Asia/Tokyo'].map(isTimeZone)).toEqual([true, true, true])
    expect(['Madrid', '', undefined, 7].map(isTimeZone)).toEqual([false, false, false, false])
  })
})

describe('the hours that nobody has to say', () => {
  it('gives until the morning to what is of the night, four hours to what is of the day, and never less', () => {
    const end = (time: string, day?: number): string => iso(defaultEnd(Date.parse(at(time, day)), MADRID))
    expect(end('23:30')).toBe(at('7:00'))
    expect(end('20:00')).toBe(at('7:00'))
    expect(end('1:00')).toBe(at('7:00'))
    expect(end('5:00')).toBe(at('9:00'))
    expect(end('15:00')).toBe(at('19:00'))
    expect(end('19:59')).toBe(at('23:59'))
  })
  it('has the morning of the day of the change of clocks at 7:00 by the clock', () => {
    expect(iso(defaultEnd(Date.parse(said(MADRID, '2027-03-27', '23:30')), MADRID))).toBe(said(MADRID, '2027-03-28', '7:00'))
    expect(iso(defaultEnd(Date.parse(said(MADRID, '2026-10-24', '23:30')), MADRID))).toBe(said(MADRID, '2026-10-25', '7:00'))
  })
  it('keeps the computer awake at once for today and tomorrow, and for later since the day before, unless it is asked for', () => {
    const now = Date.parse(at('22:31')), later = Date.parse(at('23:30', 28))
    expect(awakeFrom(Date.parse(at('23:30')), now, MADRID)).toBe(now)
    expect(awakeFrom(Date.parse(at('23:30', 26)), now, MADRID)).toBe(now)
    expect(iso(awakeFrom(later, now, MADRID))).toBe(at('0:00', 27))
    expect(awakeFrom(later, now, MADRID, true)).toBe(now)
  })
  it('looks at everything half an hour before, and at 23:00 at what begins past midnight', () => {
    const before = (time: string): string => iso(lookBefore({ startsAt: at(time), timeZone: MADRID }))
    expect(before('23:30')).toBe(at('23:00'))
    expect(before('15:00')).toBe(at('14:30'))
    expect(before('0:15')).toBe(at('23:00'))
    expect(before('3:00')).toBe(at('23:00'))
  })
  it('knows a night by the morning it ends in', () => {
    const night = (from: string, to: string): string | undefined => nightOf({ startsAt: from, endsAt: to, timeZone: MADRID })?.day
    expect(night(at('23:30'), at('7:00'))).toBe('2026-12-26')
    expect(night(at('3:00'), at('7:00'))).toBe('2026-12-26')
    expect(night(at('17:00'), at('1:00'))).toBe('2026-12-26')
    expect(night(at('15:00'), at('19:00'))).toBeUndefined()
    expect(tonight(Date.parse(at('22:31')), MADRID)).toMatchObject({ day: '2026-12-26', midnight: Date.parse(at('0:00')), morning: Date.parse(at('7:00')) })
    expect(tonight(Date.parse(at('0:40')), MADRID).day).toBe('2026-12-26')
    expect(tonight(Date.parse(at('5:59')), MADRID).day).toBe('2026-12-26')
    expect(tonight(Date.parse(at('6:00')), MADRID).day).toBe('2026-12-27')
    expect(tonight(Date.parse(at('8:05')), MADRID).day).toBe('2026-12-27')
  })
})
