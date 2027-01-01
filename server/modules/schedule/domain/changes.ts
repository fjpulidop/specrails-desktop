/**
 * What a person asks of the schedule: to leave something for an hour, to move it, to take it off, to launch it now or to change a list.
 *
 * Each one says first what it would come to, and that same answer is what is done: the page, an assistant and the card of an agent
 * never decide by themselves what enters, and what the person said yes to is what happens.
 */
import { createHash } from 'crypto'
import { FIRST_TIME } from './hour-said'
import { awakeFrom, defaultEnd, isTimeZone } from './hours'
import { isPast } from './limits'
import { lacksOf, type Moment } from './moment'
import { ScheduleError, held, isForPerson, isHeld, isOnTheList, isUnderWay, itemsOf, iso, keyOf, placeOf, released, removed, restored, type Schedule, type Scheduled, type ScheduledEngine, type ScheduledFrom, type ScheduleGroup, type ScheduleItem } from './schedule'
import { lateChecks, leftOf, numberOf, specsOf, stageOf, titleOf, type Now } from './seen'
import { lackView, whyNotYet, type LackView, type NotYet, type Shows } from './view'

export interface Chosen { projectId: string; what: Scheduled }
/** A list there is, or an hour. What is given with a list is changed in it; an hour that has a list already is that list. */
export interface Plan { groupId?: string; startsAt?: string; endsAt?: string; timeZone?: string; /** Null: no limit. */ spendUsd?: number | null; /** What is left free of the plan, in percent. Null: nothing. */ keepFree?: number | null; /** For later than tomorrow: awake from now on, and not from the day before. */ awakeFromNow?: boolean }
/** `said`: its hours as words, read when it is done (`plan-said.ts`). */
export type Act =
  | ({ do: 'add'; items: Chosen[]; engine?: ScheduledEngine | null; by?: ScheduledFrom } & Plan)
  | ({ do: 'move'; ids: string[]; by?: ScheduledFrom } & Plan)
  | ({ do: 'change'; groupId: string } & Omit<Plan, 'groupId'>)
  | { do: 'launch'; ids: string[]; by?: ScheduledFrom }
  | { do: 'remove'; ids: string[] }

/** `needsYou`: it stays where it is, because something is missing that only the person puts right. */
export type NotGoing = NotYet | 'needsYou'
/** What a change comes to. */
export interface Outcome {
  /** The list it joins. Null: a new one. */
  groupId: string | null
  startsAt: string
  endsAt: string
  timeZone: string
  spendUsd: number | null
  keepFree: number | null
  goes: Array<{ projectId: string; /** Its name. */ project: string; what: Scheduled; title: string; /** Specs left, for a chain. */ count: number; agent: string | null; lacks: LackView[] }>
  /** They had that hour already. */
  already: Array<{ projectId: string; what: Scheduled; title: string }>
  not: Array<{ projectId: string; what: Scheduled; id: number; title: string; why: NotGoing; /** `scheduled`: its hour. */ at?: string; /** `elsewhere`: the computer. */ detail?: string }>
  /** Specs of the list besides these, and how many of it work now. */
  others: number
  running: number
  /** More may begin, later or for more money than until now. What only narrows it needs no second yes. */
  letsMore: boolean
  /** What this answer was given on. Whoever does it afterwards sends it back: with another one, somebody changed something in between. */
  seen: string
}
/** What is written for it to be so, and what a chain no longer waits for. */
export interface Change { outcome: Outcome; groups: ScheduleGroup[]; items: ScheduleItem[]; pastChecks: Array<{ projectId: string; spec: number }> }
export interface Known { moment: Moment; shows: Shows; newId: () => string }

/** The rows a list may have. */
export const MOST = 50
const MINUTE = 60_000, HOUR = 60 * MINUTE
/** From its hour to its limit: a day, with the hour that a change of clocks may add. */
const LONGEST = 25 * HOUR
/** Whoever launches something now has at least this long before nothing else of it begins. */
const ENOUGH = 4 * HOUR
const fail = (...[code, message, about]: ConstructorParameters<typeof ScheduleError>): never => { throw new ScheduleError(code, message, about) }

// ── Where to ───────────────────────────────────────────────────────────────────────────────

type Hours = Pick<ScheduleGroup, 'startsAt' | 'endsAt' | 'timeZone' | 'awakeFrom'>
function instant(value: string): number {
  const at = Date.parse(value)
  return Number.isFinite(at) ? at : fail('bad-hour', `«${value}» is not an instant.`)
}
const minuteOf = (value: string): number => Math.floor(instant(value) / MINUTE) * MINUTE
/** For a new list it is always said: a limit that somebody forgot would be a night without one. */
function spendOf(value: number | null | undefined): number | null {
  return value === null || (value !== undefined && Number.isFinite(value) && value > 0) ? value : fail('bad-limit', 'A spending limit is an amount above zero, or none.')
}
/** Not said for a new list, it is the usual one: nobody finds their plan used up because they were not asked. */
function keptOf(value: number | null | undefined): number | null {
  return value === undefined ? FIRST_TIME.keepFree : value === null || (Number.isInteger(value) && value >= 1 && value <= 95) ? value : fail('bad-limit', 'What is left free of the plan is a whole percent from 1 to 95, or none.')
}
/** The hours of a list, from the ones that are given and the ones it has. Its start is another only while it is ahead. */
function hoursOf({ startsAt, endsAt, timeZone, awakeFromNow }: Plan, at: string, has?: Hours): Hours {
  const now = Date.parse(at), zone = timeZone ?? has?.timeZone, start = startsAt === undefined ? instant(has?.startsAt ?? '') : minuteOf(startsAt), end = instant(endsAt ?? has?.endsAt ?? ''), isMoved = iso(start) !== has?.startsAt
  if (!isTimeZone(zone)) return fail('bad-zone', `«${zone}» is not a time zone.`)
  if (has && isMoved && at >= has.startsAt) fail('already-begun', 'It has already begun: its hour cannot be another.')
  // The minute it is now in is still in time.
  if (isMoved && start <= now - MINUTE) fail('bad-hour', 'That hour has passed.')
  if (end <= start || end <= now || end - start > LONGEST) fail('bad-end', 'The hour limit is after the start, still ahead, and within a day of it.')
  return { startsAt: iso(start), endsAt: iso(end), timeZone: zone, awakeFrom: has && !isMoved && awakeFromNow === undefined ? has.awakeFrom : iso(awakeFrom(start, now, zone, awakeFromNow)) }
}
/** A list with what is given of its limits. The same one, if nothing changes. */
function changed(group: ScheduleGroup, plan: Plan, at: string): ScheduleGroup {
  const hours = hoursOf(plan, at, group), spendUsd = plan.spendUsd === undefined ? group.spendUsd : spendOf(plan.spendUsd), keepFree = plan.keepFree === undefined ? group.keepFree : keptOf(plan.keepFree), next = { ...group, ...hours, spendUsd, keepFree }
  return JSON.stringify(next) === JSON.stringify(group) ? group : next
}
const newList = (id: string, hours: Hours, limits: Pick<ScheduleGroup, 'spendUsd' | 'keepFree'>, at: string, by: ScheduledFrom): ScheduleGroup => ({ id, ...hours, ...limits, planSpent: [], createdAt: at, createdBy: by, resumedAt: null, closedAt: null, warnedAt: null, toldAt: null })

/** A list as it stays, and as it was. Null: there was none. */
interface Target { group: ScheduleGroup; before: ScheduleGroup | null }
const listOf = (schedule: Schedule, groupId: string): ScheduleGroup => schedule.groups.find(({ id }) => id === groupId) ?? fail('unknown-group', 'That list is not there any more.')
const hasRows = (schedule: Schedule, { id }: ScheduleGroup): boolean => itemsOf(schedule, id).some(item => isOnTheList(item) || isUnderWay(item))
/** An hour that has a list already is that list: one hour, one list, one limit. */
function targetOf(schedule: Schedule, { groupId, ...plan }: Plan, by: ScheduledFrom, { moment: { at }, newId }: Known): Target {
  if (groupId !== undefined) {
    const before = listOf(schedule, groupId)
    return isPast(before, at) ? fail('over', 'The hour limit of that list has passed.') : { group: changed(before, plan, at), before }
  }
  const before = plan.startsAt === undefined ? undefined : schedule.groups.find(group => group.startsAt === iso(minuteOf(plan.startsAt!)) && !isPast(group, at) && hasRows(schedule, group))
  return before ? { group: changed(before, { ...plan, startsAt: undefined }, at), before } : { group: newList(newId(), hoursOf(plan, at), { spendUsd: spendOf(plan.spendUsd), keepFree: keptOf(plan.keepFree) }, at, by), before: null }
}
/** What is launched now has a list that begins at once, with the limits of the one it was in and time enough. If another began so a moment ago, with the same limits, it is that one. */
function targetNow(schedule: Schedule, { timeZone, spendUsd, keepFree, endsAt: until }: ScheduleGroup, by: ScheduledFrom, { moment: { at }, newId }: Known): Target {
  const now = Date.parse(at), endsAt = Date.parse(until) - now >= ENOUGH ? until : iso(defaultEnd(now, timeZone))
  const before = schedule.groups.find(group => group.startsAt === group.createdAt && !isPast(group, at) && group.spendUsd === spendUsd && group.keepFree === keepFree && Math.abs(Date.parse(group.endsAt) - Date.parse(endsAt)) < 30 * MINUTE && hasRows(schedule, group))
  return before ? { group: before, before } : { group: newList(newId(), { startsAt: at, endsAt, timeZone, awakeFrom: at }, { spendUsd, keepFree }, at, by), before: null }
}

// ── What goes ──────────────────────────────────────────────────────────────────────────────

/** A Spec of a chain brings the rest of its chain. */
function whole(chosen: Chosen, moment: Moment): Chosen {
  const now = moment.now(chosen)
  return now.is === 'spec' && now.chain ? { projectId: chosen.projectId, what: { chain: now.chain.id } } : chosen
}
class Sorted {
  readonly goes: Array<{ row: ScheduleItem; now: Now }> = []
  readonly already: Outcome['already'] = []
  readonly not: Outcome['not'] = []
  constructor(private readonly known: Known) {}
  leave({ projectId, what }: Chosen, title: string, not: { why: NotGoing; at?: string; detail?: string }): void {
    const now = this.known.moment.now({ projectId, what })
    this.not.push({ projectId, what, id: 'spec' in what ? what.spec : numberOf(now), title: titleOf(now) ?? title, ...not })
  }
  /** Nothing of what was asked for can be done. */
  refuse(message: string): never { return fail('not-ready', message, this.not.map(({ projectId, what, why }) => ({ projectId, what, why }))) }
}
/** A row that waits, as it is before it has a list. */
export const newRow = (id: string, { projectId, what }: Chosen, now: Now, engine: ScheduledEngine | null, at: string, shows: Shows, was?: ScheduleItem): ScheduleItem => ({
  id, groupId: '', projectId, projectName: shows.project(projectId)?.name ?? was?.projectName ?? '', title: titleOf(now) ?? was?.title ?? '', what, position: 0, engine, state: 'waiting', reason: null, lacks: [], lookedAt: null, tries: 0, nextTryAt: null,
  addedAt: at, launchingAt: null, launchedAt: null, heldAt: null, endedAt: null, specs: specsOf(now).length ? specsOf(now).map(({ id: spec, title, standing }) => ({ id: spec, title, standing })) : was?.specs ?? [],
})
const rowsOf = (schedule: Schedule, ids: readonly string[]): ScheduleItem[] => {
  if (!ids.length) fail('nothing-chosen', 'Nothing was chosen.')
  return [...new Set(ids)].map(id => schedule.items.find(item => item.id === id) ?? fail('unknown-item', 'Something of it is not there any more.'))
}
const refuse = (item: ScheduleItem): never => fail('already-begun', `«${item.title}» has already begun.`, [{ projectId: item.projectId, what: item.what, why: item.state }])

function outcomeOf(act: Act['do'], schedule: Schedule, { group, before }: Target, { goes: going, already, not }: Sorted, isMore: boolean, { moment, shows }: Known): Outcome {
  const own = itemsOf(schedule, group.id).filter(item => isOnTheList(item) || isUnderWay(item)), mine = new Set(going.map(({ row }) => row.id)), others = own.filter(({ id }) => !mine.has(id))
  const goes = going.map(({ row, now }) => ({ projectId: row.projectId, project: row.projectName, what: row.what, title: row.title, count: leftOf(now), agent: shows.agent(row), lacks: lacksOf(row, moment, group).map(lackView) }))
  // What is launched now begins when they say yes: its hours are not part of what they say it to.
  const facts = [act, before?.id, act === 'launch' ? null : [group.startsAt, group.endsAt], group.spendUsd, group.keepFree, goes.map(keyOf), already.map(keyOf), not.map(one => [keyOf(one), one.why]), others.map(({ id }) => id)]
  return {
    groupId: before?.id ?? null, startsAt: group.startsAt, endsAt: group.endsAt, timeZone: group.timeZone, spendUsd: group.spendUsd, keepFree: group.keepFree, goes, already, not,
    others: others.reduce((sum, item) => sum + leftOf(moment.now(item)), 0), running: own.filter(item => stageOf(moment.now(item)) === 'working').length,
    letsMore: isMore, seen: createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 16),
  }
}
const letsMore = (before: ScheduleGroup | null, after: ScheduleGroup): boolean => !before || after.startsAt !== before.startsAt || after.endsAt > before.endsAt || (before.spendUsd !== null && (after.spendUsd === null || after.spendUsd > before.spendUsd)) || (before.keepFree !== null && (after.keepFree === null || after.keepFree < before.keepFree))

// ── Each act ───────────────────────────────────────────────────────────────────────────────

/** What was sorted, at the end of its list. */
function settle(act: Act['do'], schedule: Schedule, target: Target, sorted: Sorted, known: Known, { pastChecks, onHold = [] }: { pastChecks: Change['pastChecks']; onHold?: ScheduleItem[] } = { pastChecks: [] }): Change {
  const { group, before } = target, rows = sorted.goes.map(({ row }) => row).filter(row => row.state === 'waiting'), others = itemsOf(schedule, group.id).filter(item => !rows.some(({ id }) => id === item.id))
  if (rows.length + others.filter(isOnTheList).length > MOST) fail('too-many', `A list has ${MOST} at most.`)
  const last = Math.max(-1, ...others.map(({ position }) => position)), items = rows.map((row, index) => ({ ...row, groupId: group.id, position: last + 1 + index }))
  return { outcome: outcomeOf(act, schedule, target, sorted, sorted.goes.length > 0 || letsMore(before, group), known), groups: before ? (before === group ? [] : [group]) : items.length ? [group] : [], items: [...onHold, ...items], pastChecks }
}

function add(schedule: Schedule, { items: chosen, engine = null, by = 'app', do: act, ...plan }: Extract<Act, { do: 'add' }>, known: Known): Change {
  const { moment, shows, newId } = known, had = new Set<string>()
  if (!chosen.length) fail('nothing-chosen', 'Nothing was chosen.')
  if (chosen.length > MOST) fail('too-many', `A list has ${MOST} at most.`)
  const target = targetOf(schedule, plan, by, known), sorted = new Sorted(known)
  for (const one of chosen.map(item => whole(item, moment))) {
    if (had.has(keyOf(one))) continue
    had.add(keyOf(one))
    const now = moment.now(one), place = placeOf(one, schedule.items), title = titleOf(now) ?? place?.title ?? ''
    if (place && place.groupId === target.before?.id) { sorted.already.push({ ...one, title }); continue }
    const not = whyNotYet(one, now, schedule)
    if (not) sorted.leave(one, title, not)
    else sorted.goes.push({ row: newRow(newId(), one, now, engine, moment.at, shows), now })
  }
  if (!sorted.goes.length && !sorted.already.length) sorted.refuse('None of them can be given an hour now.')
  return settle(act, schedule, target, sorted, known)
}
/**
 * What waits goes as it is. What did not begin, or was left on hold, gets a new row: the night it was of keeps what happened in it. A chain
 * whose checks do not finish is on hold from here on, and goes on without them at its new hour.
 */
function move(schedule: Schedule, { ids, by = 'app', do: act, ...plan }: Extract<Act, { do: 'move' }>, known: Known): Change {
  const { moment, shows, newId } = known, rows = rowsOf(schedule, ids), target = targetOf(schedule, plan, by, known), sorted = new Sorted(known), pastChecks: Change['pastChecks'] = [], onHold: ScheduleItem[] = []
  for (const row of rows) {
    const now = moment.now(row), late = isUnderWay(row) ? lateChecks(now, moment.at) : null
    if (row.state === 'waiting' && row.groupId === target.before?.id) { sorted.already.push({ projectId: row.projectId, what: row.what, title: row.title }); continue }
    if (row.state === 'waiting') { sorted.goes.push({ row, now }); continue }
    if (row.state !== 'missed' && !isHeld(row) && !late) refuse(row)
    const stays = late && !isHeld(row) ? held(row, moment.at, { code: 'checks', detail: String(late.id) }) : row
    const not = whyNotYet(row, now, { ...schedule, items: schedule.items.map(item => item.id === row.id ? stays : item) })
    if (not) { sorted.leave(row, row.title, not); continue }
    if (late) pastChecks.push({ projectId: row.projectId, spec: late.id })
    if (stays !== row) onHold.push(stays)
    sorted.goes.push({ row: newRow(newId(), row, now, row.engine, moment.at, shows, row), now })
  }
  if (!sorted.goes.length && !sorted.already.length) sorted.refuse('None of them can be given an hour now.')
  return settle(act, schedule, target, sorted, known, { pastChecks, onHold })
}
/** The ones that need the person stay where they are. A chain whose checks do not finish goes on without them. */
function launch(schedule: Schedule, { ids, by = 'app', do: act }: Extract<Act, { do: 'launch' }>, known: Known): Change {
  const { moment, shows, newId } = known, rows = rowsOf(schedule, ids), target = targetNow(schedule, listOf(schedule, rows[0]!.groupId), by, known), sorted = new Sorted(known), pastChecks: Change['pastChecks'] = []
  for (const row of rows) {
    const now = moment.now(row), late = isUnderWay(row) ? lateChecks(now, moment.at) : null
    if (row.state !== 'waiting' && row.state !== 'missed' && !isHeld(row) && !late) refuse(row)
    // It is at work in its own list: there it goes on.
    const isGoing = !!late && !isHeld(row), not = isGoing || row.state === 'waiting' ? null : whyNotYet(row, now, schedule)
    if (not) { sorted.leave(row, row.title, not); continue }
    // What was missing for one that did not begin was of that night, and nobody has looked at it since: its new row is looked at before it begins.
    const lacks = row.state === 'missed' ? moment.lacks(row) : lacksOf(row, moment)
    if (!isGoing && lacks.some(isForPerson)) { sorted.leave(row, row.title, { why: 'needsYou' }); continue }
    if (late) pastChecks.push({ projectId: row.projectId, spec: late.id })
    sorted.goes.push({ row: isGoing ? row : row.state === 'waiting' ? { ...row, tries: 0, nextTryAt: null } : newRow(newId(), row, now, row.engine, moment.at, shows, row), now })
  }
  if (!sorted.goes.length) sorted.refuse('None of them can begin now.')
  return settle(act, schedule, target, sorted, known, { pastChecks })
}
function change(schedule: Schedule, { groupId, do: act, ...plan }: Extract<Act, { do: 'change' }>, known: Known): Change {
  const { moment } = known, before = listOf(schedule, groupId), own = itemsOf(schedule, groupId), sorted = new Sorted(known)
  if (isPast(before, moment.at)) {
    // Only what it may use is still of use: what was left on hold because of it goes on. What was given another hour waits for that hour.
    if ((plan.spendUsd === undefined && plan.keepFree === undefined) || plan.startsAt !== undefined || plan.endsAt !== undefined) return fail('over', 'The hour limit of that list has passed.')
    const group = { ...before, ...(plan.spendUsd === undefined ? {} : { spendUsd: spendOf(plan.spendUsd) }), ...(plan.keepFree === undefined ? {} : { keepFree: keptOf(plan.keepFree) }) }, isMore = letsMore(before, group)
    const items = isMore ? own.filter(item => isHeld(item) && (item.reason?.code === 'limit' || item.reason?.lack?.code === 'plan') && !placeOf(item, schedule.items)) : []
    for (const row of items) sorted.goes.push({ row, now: moment.now(row) })
    return { outcome: outcomeOf(act, schedule, { group, before }, sorted, isMore, known), groups: [group], items: items.map(released), pastChecks: [] }
  }
  const after = changed(before, plan, moment.at), isMoved = after.startsAt !== before.startsAt
  const there = isMoved ? schedule.groups.find(group => group.id !== groupId && group.startsAt === after.startsAt && hasRows(schedule, group)) : undefined
  if (there) return move(schedule, { do: 'move', ids: own.filter(isOnTheList).map(({ id }) => id), groupId: there.id, endsAt: after.endsAt, spendUsd: after.spendUsd, keepFree: after.keepFree }, known)
  // For another hour, the person is told again if something is missing then.
  const group = isMoved ? { ...after, warnedAt: null } : after
  return { outcome: outcomeOf(act, schedule, { group, before }, sorted, letsMore(before, group), known), groups: group === before ? [] : [group], items: [], pastChecks: [] }
}
function remove(schedule: Schedule, { ids, do: act }: Extract<Act, { do: 'remove' }>, known: Known): Change {
  const rows = rowsOf(schedule, ids), group = listOf(schedule, rows[0]!.groupId), sorted = new Sorted(known)
  for (const row of rows) sorted.goes.push({ row: row.state === 'waiting' || row.state === 'missed' ? row : refuse(row), now: known.moment.now(row) })
  return { outcome: outcomeOf(act, schedule, { group, before: group }, sorted, false, known), groups: [], items: rows.map(row => removed(row, known.moment.at)), pastChecks: [] }
}

/** What an act comes to, with everything there is to write. It writes nothing. */
export function whatItComesTo(schedule: Schedule, act: Act, known: Known): Change {
  switch (act.do) {
    case 'add': return add(schedule, act, known)
    case 'move': return move(schedule, act, known)
    case 'launch': return launch(schedule, act, known)
    case 'change': return change(schedule, act, known)
    case 'remove': return remove(schedule, act, known)
  }
}

// ── What needs no answer first ─────────────────────────────────────────────────────────────

/** Undoes a removal: the same place in the same list, while its hour limit is ahead and nobody gave it another hour. */
export function restore(schedule: Schedule, ids: readonly string[], at: string): ScheduleItem[] {
  return rowsOf(schedule, ids).map(row => {
    if (row.reason?.code !== 'removed') return fail('changed', `«${row.title}» was not taken off.`)
    if (!row.reason.was && isPast(listOf(schedule, row.groupId), at)) return fail('over', 'The hour limit of that list has passed.')
    return placeOf(row, schedule.items) ? fail('changed', `«${row.title}» has another hour.`) : restored(row)
  })
}
/** The order of a list, by all of its rows that have not begun. One that is missing came while the person was looking at it. */
export function reorder(schedule: Schedule, groupId: string, order: readonly string[]): ScheduleItem[] {
  const own = itemsOf(schedule, listOf(schedule, groupId).id), place = new Map(order.map((id, index) => [id, index]))
  if (own.some(item => isOnTheList(item) && !place.has(item.id)) || order.some(id => !own.some(item => item.id === id))) fail('changed', 'The list has changed.')
  return own.filter(item => place.has(item.id) && item.position !== place.get(item.id)).map(item => ({ ...item, position: place.get(item.id)! }))
}
/** Who builds what has not begun. What was missing was of the one before. */
export function buildWith(schedule: Schedule, ids: readonly string[], engine: ScheduledEngine | null): ScheduleItem[] {
  return rowsOf(schedule, ids).map(row => row.state === 'waiting' || row.state === 'missed' ? { ...row, engine, ...(row.state === 'waiting' ? { lacks: [], lookedAt: null, tries: 0, nextTryAt: null } : {}) } : refuse(row))
}
/** Two in a row had stopped for the same, and the person says to go on. */
export function goOn(schedule: Schedule, groupId: string, at: string): ScheduleGroup {
  const group = listOf(schedule, groupId)
  return isPast(group, at) ? fail('over', 'The hour limit of that list has passed.') : { ...group, resumedAt: at }
}
