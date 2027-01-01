// The hour and the limits of the dialog while they are being chosen, and what they come to.
import { FIRST_END, FIRST_FREE, FIRST_HOUR, FIRST_SPEND, dayOf, daysFrom, instantOf, isOfNight, nextAt, nextQuarter, ofNight, timeOf, tonightAt, usualEnd } from './hours'
import type { Plan } from './schedule-api'
import type { GroupView, ScheduleView } from './view'

export interface Draft {
  day: string
  time: string
  endTime: string
  /** The person wrote the hour limit: until then it follows the start. */
  isEndTyped: boolean
  nightEnd: string
  /** As it was typed. */
  spend: string
  /** The person wrote it: what is wrong with it is only told then. */
  isSpendTyped?: true
  isWithoutLimit: boolean
  /** What is left free of the plan, in percent. Null: nothing. */
  keepFree: number | null
  /** The limits are of somebody: of a list, of an agent's plan, of the last time or of who is choosing them. Without this, they follow who builds (`forAgents`). */
  isLimited?: true
  /** All of the agents are paid by what they use: there is no plan to leave free. */
  isWithoutPlan?: boolean
  /** For another day: whether the computer stays awake from now on. */
  isAwakeFromNow: boolean
}
export interface Chosen { startsAt: number; endsAt: number; spendUsd: number | null; keepFree: number | null; isPast: boolean; isEndWrong: boolean; isSpendWrong: boolean; /** The clocks change that night: it begins at another hour than the one typed. */ isShifted: boolean }

type Span = Pick<GroupView, 'startsAt' | 'endsAt' | 'spendUsd' | 'keepFree'>
type Kept = Pick<ScheduleView, 'groups' | 'last'> | null
const nightEndOf = (last: ScheduleView['last']): string => (last && isOfNight(last.hour) ? last.endHour : FIRST_END)
/** With the hours and the limits of a list, or of what an agent proposes. */
export const draftOf = (group: Span, last: ScheduleView['last']): Draft => ({
  day: dayOf(Date.parse(group.startsAt)), time: timeOf(Date.parse(group.startsAt)), endTime: timeOf(Date.parse(group.endsAt)), isEndTyped: true, nightEnd: nightEndOf(last), spend: String(group.spendUsd ?? FIRST_SPEND), isWithoutLimit: group.spendUsd === null, keepFree: group.keepFree, isLimited: true, isAwakeFromNow: false,
})
/** At an hour that nobody has given limits to: the ones chosen last. */
function draftAt(startsAt: number, last: ScheduleView['last']): Draft {
  const time = timeOf(startsAt), nightEnd = nightEndOf(last)
  return { day: dayOf(startsAt), time, endTime: time === last?.hour ? last.endHour : usualEnd(time, nightEnd), isEndTyped: false, nightEnd, spend: String(last?.spendUsd ?? FIRST_SPEND), isWithoutLimit: !last || last.spendUsd === null, keepFree: last ? last.keepFree : FIRST_FREE, ...(last ? { isLimited: true as const } : {}), isAwakeFromNow: false }
}
/** What is paid by what it uses has no plan to leave free: until the person says otherwise, an amount limits it. */
export const forAgents = (draft: Draft, agents: readonly string[], paid: readonly string[]): Draft => {
  const of = agents.filter((agent) => paid.includes(agent))
  return { ...draft, ...(draft.isLimited ? {} : { isWithoutLimit: !of.length }), isWithoutPlan: of.length > 0 && of.length === agents.length }
}
/** Another day or another hour: the hour limit goes with it until the person writes one. */
export const startingAt = (draft: Draft, start: Partial<Pick<Draft, 'day' | 'time'>>): Draft => {
  const next = { ...draft, ...start }
  return next.isEndTyped || !next.time ? next : { ...next, endTime: usualEnd(next.time, next.nightEnd) }
}
/** An hour, and the list it goes with if there is one. One that has begun has its hour behind: what goes with it begins as soon as there is a place. */
export interface Hour { startsAt: number; list?: GroupView }
/**
 * What «tonight» is, for whoever says no hour: the last list there is of that night whose hour limit is ahead, also while it works;
 * without any, the hour of the last night, or the first one; and, if that has gone by, the next quarter of an hour. The server works
 * it out the same (`hourSaid('tonight')`, hour-said.ts): a test compares them.
 */
export function tonightOf(view: Kept, now: number): Hour {
  const night = tonightAt(now), lists = view?.groups ?? [], list = lists.filter((group) => group.night === night && Date.parse(group.endsAt) > now).sort((a, b) => b.startsAt.localeCompare(a.startsAt))[0]
  if (list) return { startsAt: Date.parse(list.startsAt), list }
  const usual = ofNight(night, view?.last && isOfNight(view.last.hour) ? view.last.hour : FIRST_HOUR), startsAt = usual > now ? usual : nextQuarter(now)
  return { startsAt, list: groupAt(lists, startsAt) }
}
/** What the dialog opens with: the hour that an agent proposes; or tonight; or, when what was chosen last was of the day and tonight has nothing, that hour. */
export function firstHour(view: Kept, now: number, plan?: Span): Hour {
  if (plan) return { startsAt: Date.parse(plan.startsAt), list: view?.groups.find(({ startsAt, endsAt }) => startsAt === plan.startsAt && Date.parse(endsAt) > now) }
  const tonight = tonightOf(view, now), last = view?.last
  if (tonight.list || !last || isOfNight(last.hour)) return tonight
  const startsAt = nextAt(now, last.hour)
  return { startsAt, list: groupAt(view.groups, startsAt) }
}
/** An hour with its limits, in the zone of whoever chooses it. */
const planWith = ({ startsAt, endsAt, spendUsd, keepFree }: { startsAt: number; endsAt: number; spendUsd: number | null; keepFree: number | null }): Plan => ({ startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, spendUsd, keepFree })
/** What a night left goes with what there is for tonight; without anything, to the hour that its own list had, with its limits: later today, or tomorrow. */
export function againOf(view: Kept, group: Span, now: number): Hour & { to: Plan | { groupId: string } } {
  const tonight = tonightOf(view, now), startsAt = tonight.list ? tonight.startsAt : nextAt(now, timeOf(Date.parse(group.startsAt))), list = tonight.list ?? groupAt(view?.groups ?? [], startsAt)
  return { startsAt, list, to: list ? { groupId: list.id } : planWith({ startsAt, endsAt: nextAt(startsAt, timeOf(Date.parse(group.endsAt))), spendUsd: group.spendUsd, keepFree: group.keepFree }) }
}
/** Until when something begins that is launched now: the hour limit of its list while it is four hours away, or else the usual one (`targetNow`, on the server). */
export const endOfNow = (group: Pick<Span, 'endsAt'>, now: number): number => (Date.parse(group.endsAt) - now >= 4 * 3_600_000 ? Date.parse(group.endsAt) : nextAt(now, usualEnd(timeOf(now), FIRST_END)))
/** The draft of an hour. One that has gone by, of a list at work, gives way to the next quarter as soon as the person wants another. */
export const draftFor = ({ startsAt }: Hour, view: Kept, now: number): Draft => draftAt(startsAt > now ? startsAt : nextQuarter(now), view?.last ?? null)
/** Another night, at the hour and with the limits of a list: the next one there is or, when its own has not come yet, the one after it. */
export function nextNight(group: Span, now: number): Span {
  const own = Date.parse(group.startsAt), time = timeOf(own), startsAt = own > now ? instantOf(daysFrom(dayOf(own), 1), time) : nextAt(now, time)
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(nextAt(startsAt, timeOf(Date.parse(group.endsAt)))).toISOString(), spendUsd: group.spendUsd, keepFree: group.keepFree }
}
export function chosenOf(draft: Draft, now: number): Chosen {
  const startsAt = instantOf(draft.day, draft.time || '00:00'), spend = Number(draft.spend)
  return {
    startsAt, endsAt: nextAt(startsAt, draft.endTime || FIRST_END), spendUsd: draft.isWithoutLimit ? null : spend, keepFree: draft.isWithoutPlan ? null : draft.keepFree,
    isPast: !draft.time || !(startsAt > now), isEndWrong: !draft.endTime || draft.endTime === draft.time, isSpendWrong: !draft.isWithoutLimit && !(spend > 0), isShifted: !!draft.time && timeOf(startsAt) !== draft.time,
  }
}
export const isGood = ({ isPast, isEndWrong, isSpendWrong }: Chosen): boolean => !isPast && !isEndWrong && !isSpendWrong
/** The computer is kept awake at once for today and for tomorrow; for later, only if the person asks for it. */
export const isLater = (draft: Draft, now: number): boolean => draft.day > daysFrom(dayOf(now), 1)
export const planOf = (draft: Draft, now: number): Plan => ({ ...planWith(chosenOf(draft, now)), ...(isLater(draft, now) && draft.isAwakeFromNow ? { awakeFromNow: true } : {}) })
/** What is given the same instant goes with what already has it: one hour, one list, one limit. */
export const groupAt = (groups: readonly GroupView[], startsAt: number): GroupView | undefined => groups.find((group) => group.moment === 'ahead' && Date.parse(group.startsAt) === startsAt)
