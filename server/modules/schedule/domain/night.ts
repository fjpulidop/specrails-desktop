/** The night as one thing: from when to when what works alone makes no sound, what is said before it, and the one notice of the morning. */
import { eveningOf, lookBefore, nightOf } from './hours'
import { joinGaps } from './limits'
import { lacksOf, type Gap, type Moment } from './moment'
import { isForPerson, itemsOf, type Lack, type Schedule, type ScheduleGroup, type ScheduleItem } from './schedule'
import { isToBuild, specsOf, type Stop } from './seen'
import { countOf, lackView, type Counts, type LackView, type Shows } from './view'

/** `night`: by the morning it ends in. */
export interface Quiet { night: string; from: string; to: string }
/** One that everything left keeps nobody quiet. */
const isOfTheNight = ({ state }: ScheduleItem): boolean => state !== 'left'
/**
 * Each night with something scheduled, from the first to the last. It is quiet from the first list that begins in the evening, and
 * from midnight at the latest, until 7:00 or the last hour limit, if that is later. By day everything sounds as always.
 */
export function quietNights(schedule: Schedule): Quiet[] {
  const nights = new Map<string, { from: number; to: number }>()
  for (const group of schedule.groups) {
    const night = nightOf(group)
    if (!night || !itemsOf(schedule, group.id).some(isOfTheNight)) continue
    const start = Date.parse(group.startsAt), isOfTheEvening = start >= eveningOf(night, group.timeZone) && start < night.midnight, known = nights.get(night.day)
    const from = isOfTheEvening ? start : night.midnight, to = Math.max(night.morning, Date.parse(group.endsAt))
    nights.set(night.day, { from: Math.min(from, known?.from ?? from), to: Math.max(to, known?.to ?? to) })
  }
  return [...nights].map(([night, { from, to }]) => ({ night, from: new Date(from).toISOString(), to: new Date(to).toISOString() })).sort((a, b) => a.from.localeCompare(b.from))
}
/** The one there is now, or the next one. */
export const quietAt = (schedule: Schedule, at: string): Quiet | null => quietNights(schedule).find(({ to }) => at < to) ?? null

/** What is still to be told to the person, whoever has a window to show it in. Told once: whoever shows it says so, with its `id`. */
export type Telling =
  /** Before its hour: something is missing that only they put right. */
  | { id: string; kind: 'missing'; groupId: string; startsAt: string; timeZone: string; count: number; first: { projectId: string; spec: number; title: string; lack: LackView } }
  /** In the morning: how the lists of the night went and, apart, what was launched by hand and ended in it. `first`: the first that stopped, of either. */
  | { id: string; kind: 'night'; night: string; from: string; to: string; counts: Counts; byHand: Counts; first: { projectId: string; spec: number; title: string; stop: Stop } | null; gap: Gap | null }

/** So long after the hour of looking, what has been found is told even if a look has not answered. */
const LATEST = 5 * 60_000
function missingOf(schedule: Schedule, group: ScheduleGroup, moment: Moment, shows: Shows, nights: readonly Quiet[]): Telling | null {
  const { at } = moment
  if (group.warnedAt || at >= group.startsAt) return null
  // The person has just seen what is scheduled after the hour of looking; and once the night has begun to be quiet, nothing sounds.
  const before = lookBefore(group), look = new Date(before).toISOString(), night = nightOf(group)?.day
  if (at < look || group.createdAt >= look || nights.some(quiet => quiet.night === night && at >= quiet.from)) return null
  const waiting = itemsOf(schedule, group.id).filter(({ state }) => state === 'waiting'), isLooked = ({ lookedAt }: ScheduleItem): boolean => !!lookedAt && lookedAt >= look
  if (!waiting.every(isLooked) && Date.parse(at) < before + LATEST) return null
  const lackOf = (item: ScheduleItem): Lack | undefined => lacksOf(item, moment).find(isForPerson), first = waiting.find(item => isLooked(item) && lackOf(item)), spec = first && (specsOf(moment.now(first)).find(isToBuild) ?? first.specs[0])
  if (!first || !spec) return null
  return { id: `missing:${group.id}`, kind: 'missing', groupId: group.id, startsAt: group.startsAt, timeZone: group.timeZone, count: countOf(waiting, moment, shows).needsYou, first: { projectId: first.projectId, spec: spec.id, title: spec.title, lack: lackView(lackOf(first)!) } }
}

/** The first that stopped, in the order in which they did. */
function firstStopped(items: readonly ScheduleItem[], moment: Moment): { projectId: string; spec: number; title: string; stop: Stop } | null {
  return items.filter(({ launchedAt }) => launchedAt).flatMap(({ projectId, ...item }) => specsOf(moment.now({ projectId, what: item.what })).flatMap(({ id, title, standing, stop }) => standing === 'stopped' && stop && stop.at >= item.launchedAt! ? [{ projectId, spec: id, title, stop }] : []))
    .sort((a, b) => a.stop.at.localeCompare(b.stop.at))[0] ?? null
}
/** `byHand`: what works alone, or did since a moment, and no list launched, as rows of its own. It is only asked for with a night to tell. */
export function toTell(schedule: Schedule, byHand: (since: string) => readonly ScheduleItem[], moment: Moment, shows: Shows): Telling[] {
  const { at } = moment, nights = quietNights(schedule), missing = schedule.groups.flatMap(group => missingOf(schedule, group, moment, shows, nights) ?? [])
  // Only the last one is told: whoever comes back after some days sees the others in the page.
  const over = nights.filter(({ to }) => at >= to).at(-1), groups = over ? schedule.groups.filter(group => nightOf(group)?.day === over.night) : []
  // Not before its lists are closed: until then nobody has said what did not begin.
  if (!over || groups.every(({ toldAt }) => toldAt) || groups.some(({ closedAt }) => !closedAt)) return missing
  const items = groups.flatMap(group => itemsOf(schedule, group.id)), aside = byHand(over.from).filter(item => endedIn(item, moment, over))
  const counts = countOf(items, moment, shows), handCounts = countOf(aside, moment, shows), gap = joinGaps(moment.gaps).filter(({ from, to }) => to > over.from && from < over.to).sort((a, b) => Date.parse(b.to) - Date.parse(b.from) - Date.parse(a.to) + Date.parse(a.from))[0] ?? null
  if (![...Object.values(counts), ...Object.values(handCounts)].some(Boolean)) return missing
  return [...missing, { id: `night:${over.night}`, kind: 'night', night: over.night, from: over.from, to: over.to, counts, byHand: handCounts, first: firstStopped([...items, ...aside], moment), gap }]
}
function endedIn(item: ScheduleItem, moment: Moment, { from, to }: Quiet): boolean {
  return specsOf(moment.now(item)).some(({ stop, standing, deliveredAt }) => { const when = standing === 'stopped' ? stop?.at : deliveredAt; return !!when && when >= from && when < to })
}
/** Whether what is told is of a list. */
export const isAbout = (one: Telling, group: ScheduleGroup): boolean => one.kind === 'missing' ? one.groupId === group.id : one.night === nightOf(group)?.day
/** What was told, written down. The nights before the one that is told go with it. */
export function told(schedule: Schedule, ids: readonly string[], at: string): ScheduleGroup[] {
  const last = ids.flatMap(id => id.startsWith('night:') ? [id.slice('night:'.length)] : []).sort().at(-1)
  return schedule.groups.flatMap(group => {
    const night = nightOf(group)?.day, isWarned = !group.warnedAt && ids.includes(`missing:${group.id}`), isTold = !group.toldAt && !!last && !!night && night <= last
    return isWarned || isTold ? [{ ...group, ...(isWarned ? { warnedAt: at } : {}), ...(isTold ? { toldAt: at } : {}) }] : []
  })
}
