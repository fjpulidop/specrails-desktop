import { afterEach, describe, expect, it, vi } from 'vitest'
import { endSaid, hourSaid } from '../../../../../../server/modules/schedule/domain/hour-said'
import { defaultEnd, nightOf } from '../../../../../../server/modules/schedule/domain/hours'
import { againOf, chosenOf, draftFor, endOfNow, firstHour, forAgents, planOf, tonightOf } from '../plan'
import type { GroupView, ScheduleView } from '../view'

const QUARTER = 15 * 60_000, HOUR = 4 * QUARTER
afterEach(() => vi.unstubAllEnvs())
const zone = (timeZone: string): string => { vi.stubEnv('TZ', timeZone); return timeZone }
/** `2026-12-25 23:30`, on the clock of here. */
const at = (text: string): number => new Date(text.replace(' ', 'T')).getTime()
const iso = (instant: number): string => new Date(instant).toISOString()
type Last = ScheduleView['last']
const last = (hour: string, endHour: string, spendUsd: number | null = 20): Last => ({ hour, endHour, spendUsd })
const list = (id: string, startsAt: number, endsAt: number, timeZone: string, now: number): GroupView => {
  const hours = { startsAt: iso(startsAt), endsAt: iso(endsAt), timeZone }
  return { id, ...hours, spendUsd: 20, night: nightOf(hours)?.day ?? null, moment: endsAt <= now ? 'over' : startsAt <= now ? 'working' : 'ahead', items: [] } as unknown as GroupView
}

describe('what «tonight» is', () => {
  const LAST: Last[] = [null, last('23:30', '07:00'), last('22:15', '06:00'), last('01:00', '07:00'), last('15:00', '19:00'), last('06:45', '10:45')]
  // An ordinary day, and the two in which the clocks change.
  it.each([['Europe/Madrid', '2026-12-25 00:00'], ['Europe/Madrid', '2026-10-24 12:00'], ['America/New_York', '2027-03-13 12:00'], ['Asia/Kolkata', '2026-12-25 00:00']])('is the same as the one of the server, in %s from %s on', (name, from) => {
    const timeZone = zone(name), start = at(from), lists = (now: number): GroupView[][] => [[], [list('a', start + 23 * HOUR, start + 31 * HOUR, timeZone, now)], [list('a', start + 22 * HOUR, start + 26 * HOUR, timeZone, now), list('b', start + 25 * HOUR, start + 31 * HOUR, timeZone, now)], [list('day', start + 7 * HOUR, start + 11 * HOUR, timeZone, now)]]
    const odd: string[] = []
    for (let now = start; now < start + 36 * HOUR; now += 7 * 60_000) for (const groups of lists(now)) for (const chosen of LAST) {
      const here = tonightOf({ groups, last: chosen }, now), there = hourSaid('tonight', { at: now, timeZone, lists: groups, last: chosen })
      if ('wrong' in there || there.startsAt !== here.startsAt || there.listId !== (here.list?.id ?? null)) odd.push(`${new Date(now).toString()} ${chosen?.hour}: ${iso(here.startsAt)} ${here.list?.id}, ${JSON.stringify(there)}`)
      // And until when, when nobody says it.
      const end = 'wrong' in there ? there : endSaid(undefined, there.startsAt, { timeZone, last: chosen })
      if (!here.list && !('wrong' in end) && chosenOf(draftFor(here, { groups, last: chosen }, now), now).endsAt !== end.endsAt) odd.push(`${new Date(now).toString()} ${chosen?.hour}: another hour limit`)
    }
    expect(odd.slice(0, 5)).toEqual([])
  })
  it('is of the list at work, and from six in the morning of the night to come', () => {
    const timeZone = zone('Europe/Madrid'), now = at('2026-12-26 01:20'), night = list('a', at('2026-12-25 23:30'), at('2026-12-26 07:00'), timeZone, now)
    expect(tonightOf({ groups: [night], last: null }, now)).toEqual({ startsAt: at('2026-12-25 23:30'), list: night })
    expect(tonightOf({ groups: [night], last: null }, at('2026-12-26 06:10'))).toEqual({ startsAt: at('2026-12-26 23:30'), list: undefined })
    // What the fields of the dialog show if they want another hour is one that is ahead.
    expect(chosenOf(draftFor({ startsAt: at('2026-12-25 23:30'), list: night }, { groups: [night], last: null }, now), now)).toMatchObject({ startsAt: at('2026-12-26 01:45'), endsAt: at('2026-12-26 07:00'), isPast: false })
  })
})
describe('the hour that comes proposed', () => {
  it('is of the day when what was chosen last was of the day and there is nothing for tonight', () => {
    const timeZone = zone('Europe/Madrid'), now = at('2026-12-25 16:00'), tonight = list('a', at('2026-12-25 22:00'), at('2026-12-26 07:00'), timeZone, now)
    expect(firstHour({ groups: [], last: last('15:00', '19:00') }, now).startsAt).toBe(at('2026-12-26 15:00'))
    expect(firstHour({ groups: [tonight], last: last('15:00', '19:00') }, now)).toEqual({ startsAt: at('2026-12-25 22:00'), list: tonight })
    expect(firstHour({ groups: [], last: null }, now).startsAt).toBe(at('2026-12-25 23:30'))
  })
  it('is, for what a night left, that of tonight, or the one its list had', () => {
    const timeZone = zone('Europe/Madrid'), now = at('2026-12-26 08:05'), over = list('a', at('2026-12-25 23:30'), at('2026-12-26 07:00'), timeZone, now), tonight = list('b', at('2026-12-26 22:00'), at('2026-12-27 07:00'), timeZone, now)
    expect(againOf({ groups: [over], last: null }, over, now)).toMatchObject({ startsAt: at('2026-12-26 23:30'), to: { startsAt: iso(at('2026-12-26 23:30')), endsAt: iso(at('2026-12-27 07:00')), timeZone, spendUsd: 20 } })
    expect(againOf({ groups: [tonight, over], last: null }, over, now)).toMatchObject({ startsAt: at('2026-12-26 22:00'), to: { groupId: 'b' } })
    // One of the morning goes to that same hour, tomorrow, and never to «tonight».
    const morning = list('c', at('2026-12-26 10:30'), at('2026-12-26 14:30'), timeZone, at('2026-12-26 16:00'))
    expect(againOf({ groups: [morning], last: null }, morning, at('2026-12-26 16:00')).to).toMatchObject({ startsAt: iso(at('2026-12-27 10:30')), endsAt: iso(at('2026-12-27 14:30')) })
  })
  it('gives what is launched now the same time as the server', () => {
    const timeZone = zone('Europe/Madrid')
    for (let now = at('2026-12-25 00:03'); now < at('2026-12-26 00:03'); now += 11 * 60_000) expect(endOfNow({ endsAt: iso(now + HOUR) }, now), iso(now)).toBe(defaultEnd(now, timeZone))
    expect(endOfNow({ endsAt: iso(at('2026-12-26 07:00')) }, at('2026-12-26 03:00'))).toBe(at('2026-12-26 07:00'))
  })
  it('is sent as an instant with the zone it was chosen in', () => {
    const timeZone = zone('Europe/Madrid'), now = at('2026-12-25 16:00'), draft = draftFor(firstHour(null, now), null, now)
    expect(planOf(draft, now)).toEqual({ startsAt: iso(at('2026-12-25 23:30')), endsAt: iso(at('2026-12-26 07:00')), timeZone, spendUsd: null, keepFree: 20 })
    expect(planOf({ ...draft, day: '2026-12-29', isAwakeFromNow: true }, now)).toMatchObject({ awakeFromNow: true })
  })
  it('asks for dollars of its own accord only of an agent that is paid by use', () => {
    zone('Europe/Madrid')
    const now = at('2026-12-25 16:00'), draft = draftFor(firstHour(null, now), null, now)
    expect(planOf(forAgents(draft, ['Claude'], []), now)).toMatchObject({ spendUsd: null, keepFree: 20 })
    expect(planOf(forAgents(draft, ['Claude'], ['Claude']), now)).toMatchObject({ spendUsd: 20, keepFree: null })
    expect(planOf(forAgents(draft, ['Claude', 'Codex'], ['Codex']), now)).toMatchObject({ spendUsd: 20, keepFree: 20 })
  })
})
