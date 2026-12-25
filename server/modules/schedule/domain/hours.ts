/**
 * Hours as a person says them, and the instants they are.
 *
 * What is kept is the instant, once and for all: neither a change of clocks nor a journey moves it. The zone in which it
 * was chosen only says what «tonight», «midnight» and «7:00» are for what was scheduled there.
 */
import type { ScheduleGroup } from './schedule'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** From this hour on, what begins is of the night, and has until the morning. */
const EVENING = 20
export const MORNING = 7
/** Whoever is up at this hour says «tonight» of the night to come, although what is scheduled may still begin until seven. */
const DAWN = 6
/** By day, how many hours later by the clock something may still begin: what a Spec may work by default. */
const BY_DAY = 4
/** How long before its hour it is looked at again. What begins past midnight is looked at while the person may still be up. */
const LOOK_BEFORE = 30 * MINUTE, LAST_LOOK = 23

/** `month` from 1. A `day` past the end of its month is of the next one. */
export interface LocalTime { year: number; month: number; day: number; hour: number; minute: number }
export type Hours = Pick<ScheduleGroup, 'startsAt' | 'endsAt' | 'timeZone'>

const formats = new Map<string, Intl.DateTimeFormat>()
function formatOf(timeZone: string): Intl.DateTimeFormat {
  const known = formats.get(timeZone)
  if (known) return known
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
  formats.set(timeZone, format)
  return format
}
export function isTimeZone(value: unknown): value is string {
  try { return typeof value === 'string' && !!value && !!formatOf(value) } catch { return false }
}

/** What the clock of a zone says at an instant. */
export function localTime(at: number, timeZone: string): LocalTime {
  const said = Object.fromEntries(formatOf(timeZone).formatToParts(at).map(({ type, value }) => [type, Number(value)])) as Record<string, number>
  return { year: said.year!, month: said.month!, day: said.day!, hour: said.hour!, minute: said.minute! }
}
const asIfUtc = ({ year, month, day, hour, minute }: LocalTime): number => Date.UTC(year, month - 1, day, hour, minute)
/** How far the clock of a zone is from UTC at an instant. */
const offsetAt = (at: number, timeZone: string): number => asIfUtc(localTime(at, timeZone)) - Math.floor(at / MINUTE) * MINUTE

/**
 * The instant of an hour of the clock, as `new Date(year, month, day, hour, minute)` gives it in that zone: an hour that a
 * change of clocks skips moves forward, and of one that comes twice it is the first.
 */
export function instantIn(timeZone: string, local: LocalTime): number {
  const wanted = asIfUtc(local)
  const before = wanted - offsetAt(wanted - DAY, timeZone), after = wanted - offsetAt(wanted + DAY, timeZone)
  const isIt = (at: number): boolean => at + offsetAt(at, timeZone) === wanted
  return isIt(before) || !isIt(after) ? before : after
}
/** An hour of the clock on the day that an instant is of, or some days from it. */
function onDayOf(at: number, timeZone: string, hour: number, days = 0, minute = 0): number {
  const { year, month, day } = localTime(at, timeZone)
  return instantIn(timeZone, { year, month, day: day + days, hour, minute })
}
/** The next time that the clock of a zone says an hour. */
export function nextAt(after: number, timeZone: string, { hour, minute }: Pick<LocalTime, 'hour' | 'minute'>): number {
  const today = onDayOf(after, timeZone, hour, 0, minute)
  return today > after ? today : onDayOf(after, timeZone, hour, 1, minute)
}

/** What begins at this hour of the clock is of the night. */
export const isOfTheNight = (hour: number): boolean => hour >= EVENING || hour < MORNING
/**
 * Until when something may begin, when nobody says it: the morning for what is of the night, four hours by day, and past midnight never
 * less than those. `nightEnd`: the hour that was chosen for the last night, instead of 7:00.
 */
export function defaultEnd(startsAt: number, timeZone: string, nightEnd: Pick<LocalTime, 'hour' | 'minute'> = { hour: MORNING, minute: 0 }): number {
  const { hour, minute } = localTime(startsAt, timeZone), later = onDayOf(startsAt, timeZone, hour + BY_DAY, 0, minute)
  if (!isOfTheNight(hour)) return later
  return hour < MORNING ? Math.max(later, onDayOf(startsAt, timeZone, nightEnd.hour, 0, nightEnd.minute)) : nextAt(startsAt, timeZone, nightEnd)
}

/** Since when the computer stays awake for something. At once for today and for tomorrow; for later, since the day before, unless the person wants it from now. */
export function awakeFrom(startsAt: number, now: number, timeZone: string, isFromNow = false): number {
  return isFromNow ? now : Math.max(now, onDayOf(startsAt, timeZone, 0, -1))
}

/** When everything of a group is looked at once more before its hour. */
export function lookBefore({ startsAt, timeZone }: Pick<Hours, 'startsAt' | 'timeZone'>): number {
  const start = Date.parse(startsAt)
  return localTime(start, timeZone).hour < MORNING ? onDayOf(start, timeZone, LAST_LOOK, -1) : start - LOOK_BEFORE
}

/** A night is known by the morning it ends in: `2026-12-26` is from the 25th to the 26th. */
export interface Night { day: string; midnight: number; morning: number }
const dayOf = ({ year, month, day }: LocalTime): string => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
function nightOn(at: number, timeZone: string, days: number): Night {
  const midnight = onDayOf(at, timeZone, 0, days)
  return { day: dayOf(localTime(midnight, timeZone)), midnight, morning: onDayOf(midnight, timeZone, MORNING) }
}
/** The night that something is of: it may begin in some moment between midnight and 7:00. Null: it is of the day. */
export function nightOf({ startsAt, endsAt, timeZone }: Hours): Night | null {
  const start = Date.parse(startsAt), night = nightOn(start, timeZone, localTime(start, timeZone).hour < MORNING ? 0 : 1)
  return Date.parse(endsAt) > night.midnight ? night : null
}
/** From when, in the evening before it, what begins is already of a night. */
export const eveningOf = ({ midnight }: Night, timeZone: string): number => onDayOf(midnight, timeZone, EVENING, -1)
/** What a person means by «tonight»: until dawn, the night they are in; then, the next one. */
export const tonight = (now: number, timeZone: string): Night => nightOn(now, timeZone, localTime(now, timeZone).hour < DAWN ? 0 : 1)
