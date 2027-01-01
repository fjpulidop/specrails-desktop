/**
 * An hour as it is said or written: `tonight`, `tomorrow`, `23:30`, `2026-12-27T22:00`. It is read in one place for whoever says one:
 * an assistant, and the card where an agent proposes it, that is read when the person looks at it and not when it was written.
 */
import { defaultEnd, instantIn, isOfTheNight, localTime, nextAt, nightOf, tonight, type Hours } from './hours'

const MINUTE = 60_000, QUARTER = 15 * MINUTE
/** What is proposed the first time. Its hours, too, whenever the last ones that were chosen were of the day. */
export const FIRST_TIME = { hour: '23:30', endHour: '7:00', spendUsd: null, keepFree: 20 }
export interface Around {
  at: number
  timeZone: string
  lists: ReadonlyArray<Hours & { id: string }>
  /** What was chosen the last time. */
  last: { hour: string; endHour: string } | null
}
export type HourSaid = { startsAt: number; listId: string | null } | { wrong: 'past' | 'unreadable' }

interface Clock { hour: number; minute: number }
function clockOf(said: string): Clock | null {
  const [, hour, minute] = /^(\d{1,2}):(\d{2})$/.exec(said) ?? []
  return hour !== undefined && Number(hour) < 24 && Number(minute) < 60 ? { hour: Number(hour), minute: Number(minute) } : null
}
/** A day and a time: of the clock here, or of a zone if it says one. */
function dayOf(said: string, timeZone: string): number | null {
  const [, year, month, day, hour, minute, zone] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(said) ?? []
  if (year === undefined) return null
  const local = { year: Number(year), month: Number(month), day: Number(day), hour: Number(hour), minute: Number(minute) }, calendar = new Date(Date.UTC(local.year, local.month - 1, local.day))
  if (calendar.getUTCMonth() !== local.month - 1 || calendar.getUTCDate() !== local.day || local.hour > 23 || local.minute > 59) return null
  return zone ? Date.parse(said) : instantIn(timeZone, local)
}
/** The hours of the last night, or the ones of the first time. */
function usualOf(last: Around['last']): { start: Clock; end: Clock } {
  const start = last && clockOf(last.hour), end = last && clockOf(last.endHour)
  return start && end && isOfTheNight(start.hour) ? { start, end } : { start: clockOf(FIRST_TIME.hour)!, end: clockOf(FIRST_TIME.endHour)! }
}

export function hourSaid(said: string, { at, timeZone, lists, last }: Around): HourSaid {
  const text = said.trim().toLowerCase(), clock = clockOf(text), ahead = lists.filter(({ endsAt }) => Date.parse(endsAt) > at)
  const listAt = (startsAt: number): HourSaid => startsAt > at ? { startsAt, listId: ahead.find(list => Math.abs(Date.parse(list.startsAt) - startsAt) < MINUTE)?.id ?? null } : { wrong: 'past' }
  if (clock) return listAt(nextAt(at, timeZone, clock))
  const usual = usualOf(last).start
  if (text === 'tomorrow') { const { year, month, day } = localTime(at, timeZone); return listAt(instantIn(timeZone, { year, month, day: day + 1, ...usual })) }
  if (text === 'tonight') {
    // With the last list of that night. Without one, at the usual hour of the evening before its morning, or past midnight.
    const night = tonight(at, timeZone), mine = ahead.filter(list => nightOf(list)?.day === night.day).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).at(-1)
    if (mine) return { startsAt: Date.parse(mine.startsAt), listId: mine.id }
    const { year, month, day } = localTime(night.midnight, timeZone), startsAt = instantIn(timeZone, { year, month, day: usual.hour < 12 ? day : day - 1, ...usual })
    return listAt(startsAt > at ? startsAt : Math.ceil((at + QUARTER) / QUARTER) * QUARTER)
  }
  const startsAt = dayOf(said.trim().toUpperCase(), timeZone)
  return startsAt === null ? { wrong: 'unreadable' } : listAt(startsAt)
}
/**
 * Until when something may begin. Said as an hour, it is the first time that the clock says it after the start. Not said, it is what the
 * dialog of the page opens with: the one that was chosen the last time for that same hour, or else the usual one with that of the last night.
 */
export function endSaid(said: string | undefined, startsAt: number, { timeZone, last }: Pick<Around, 'timeZone' | 'last'>): { endsAt: number } | { wrong: 'before' | 'unreadable' } {
  if (said === undefined) {
    const { hour, minute } = localTime(startsAt, timeZone), start = last && clockOf(last.hour), end = last && clockOf(last.endHour)
    return { endsAt: start && end && start.hour === hour && start.minute === minute ? nextAt(startsAt, timeZone, end) : defaultEnd(startsAt, timeZone, usualOf(last).end) }
  }
  const clock = clockOf(said.trim()), endsAt = clock ? nextAt(startsAt, timeZone, clock) : dayOf(said.trim().toUpperCase(), timeZone)
  return endsAt === null ? { wrong: 'unreadable' } : endsAt > startsAt ? { endsAt } : { wrong: 'before' }
}
