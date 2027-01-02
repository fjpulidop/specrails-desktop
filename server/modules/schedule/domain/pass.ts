/**
 * One round of the schedule. It reads how everything stands, moves the rows that have to move, and says the one thing to launch, if
 * there is something. It launches nothing by itself, and doing it twice changes nothing the second time.
 */
import { haltOf, isAtOnce, isAwakeFor, isPast, moneyOf, whyHeld, whyMissed } from './limits'
import { isStale, toLookAt } from './looks'
import { lacksOf, type Moment } from './moment'
import { ASK_AGAIN, asked, began, byPosition, ended, held, heldRowOf, isHeld, isUnderWay, itemsOf, keyOf, missed, putBack, putOff, type FoundLack, type Schedule, type ScheduleGroup, type ScheduleItem } from './schedule'
import { currentOf, goes, settled, stageOf, waits } from './seen'

export interface Round {
  /** Only what changed: it is written before anything else is done. */
  groups: ScheduleGroup[]
  items: ScheduleItem[]
  /** What to ask for, already written as asked for. One at a time: the rails give their places by when a Spec was saved, not in the order of the person. */
  launch: ScheduleItem | null
  look: ScheduleItem[]
  /** It is the turn of one of them: once it has been looked at there is another round. */
  isTheirTurn: boolean
}
/** What begins at once goes before the lists that had their hour; then, the one whose hour came first. */
const byTurn = (a: ScheduleGroup, b: ScheduleGroup): number => Number(isAtOnce(b)) - Number(isAtOnce(a)) || a.startsAt.localeCompare(b.startsAt) || a.createdAt.localeCompare(b.createdAt)

const putIn = (items: ScheduleItem[]) => (item: ScheduleItem): void => { items[items.findIndex(({ id }) => id === item.id)] = item }
/** What is not as it was, to be written. */
export const changedIn = (before: Schedule, after: Schedule): { groups: ScheduleGroup[]; items: ScheduleItem[] } => ({ groups: after.groups.filter((group, index) => group !== before.groups[index]), items: after.items.filter((item, index) => item !== before.items[index]) })

/** Everything as it is by now, with nothing asked for: the rows follow their Specs, and the lists whose hour limit has come are closed. `asking`: the rows asked for in this same program that nobody has answered yet. */
export function upToNow(schedule: Schedule, moment: Moment, asking: ReadonlySet<string>): Schedule {
  const { at } = moment, items = [...schedule.items], groups = [...schedule.groups], put = putIn(items)

  // What was asked for, what waits and what began, as each one stands now.
  for (const item of schedule.items) {
    const next = item.state === 'launching' && !asking.has(item.id) ? settled(item, moment.now(item), at) : item.state === 'waiting' ? waits(item, moment.now(item), at, items, !!heldRowOf(item, items)) : item
    put(isUnderWay(next) ? goes(next, moment.now(next), at) : next)
  }

  // The lists whose hour limit has come.
  groups.forEach((group, index) => {
    if (!isPast(group, at)) return
    const own = itemsOf({ items }, group.id), waiting = own.filter(({ state }) => state === 'waiting'), going = own.filter(item => isUnderWay(item) && !isHeld(item))
    if (waiting.length || going.length) {
      const money = moneyOf(group, own, moment), halt = haltOf(group, own, moment)
      for (const item of waiting) put(missed(item, at, whyMissed(group, item, lacksOf(item, moment, group), { money, halt, gaps: moment.gaps })))
      for (const item of going) {
        const why = whyHeld(group, item, moment, money), now = moment.now(item)
        if (why) put(held(item, at, why))
        // Only its checks are left: whatever they say, nothing else of it begins here.
        else if ('spec' in item.what && stageOf(now) === 'checks') put(ended(item, currentOf(now)?.deliveredAt ?? at))
      }
    }
    if (!group.closedAt) groups[index] = { ...group, closedAt: at }
  })
  return { groups, items }
}

/** `starting`: the chains whose next Spec is being started, by `keyOf`. */
export function round(schedule: Schedule, moment: Moment, asking: ReadonlySet<string> = new Set(), starting: ReadonlySet<string> = new Set()): Round {
  if (!moment.isOpen) return { groups: [], items: [], launch: null, look: [], isTheirTurn: false }
  const { at } = moment, { groups, items: rows } = upToNow(schedule, moment, asking), items = [...rows], put = putIn(items), turn = nextOf({ groups, items }, moment, starting)
  let launch: ScheduleItem | null = null
  if (turn.launch) {
    const onHold = heldRowOf(turn.launch, items)
    // It began in another list and nobody has to launch it: that list lets go of it, and it goes on in this one.
    if (onHold) { put(ended(onHold, at)); put(began(turn.launch, at)) } else { launch = asked(turn.launch, at); put(launch) }
  }
  const look = moment.isSettled ? toLookAt({ groups, items }, at) : []
  return { ...changedIn(schedule, { groups, items }), launch, look: [...look, ...turn.look.filter(({ id }) => !look.some(one => one.id === id))], isTheirTurn: turn.look.length > 0 }
}

/**
 * Whose turn it is, and what has to be looked at once more before its turn comes. A row that is being looked at keeps its place: the
 * ones behind it only begin if there is another. So does the next Spec of a chain, with its money too, from when its turn comes: it goes
 * before what waits, and making its checkout ready takes a while.
 */
function nextOf({ groups, items }: Schedule, moment: Moment, starting: ReadonlySet<string>): { launch: ScheduleItem | null; look: ScheduleItem[] } {
  const { at, places } = moment, look: ScheduleItem[] = [], coming = new Set([...starting, ...items.filter(({ state }) => state === 'launching').map(keyOf)])
  let free = places.most - places.running - places.inLine - coming.size
  for (const group of groups.filter(one => at >= one.startsAt && !isPast(one, at) && isAwakeFor(one, moment)).sort(byTurn)) {
    const own = itemsOf({ items }, group.id)
    if (haltOf(group, own, moment) || !moneyOf(group, own, moment, item => starting.has(keyOf(item))).fits) continue
    for (const item of own.filter(({ state }) => state === 'waiting').sort(byPosition)) {
      if (free <= 0) return { launch: null, look }
      if (moment.now(item).is === 'unknown' || lacksOf(item, moment, group).length || (item.nextTryAt && at < item.nextTryAt)) continue
      if (!isStale(item, at)) return { launch: item, look }
      look.push(item)
      free -= 1
    }
  }
  return { launch: null, look }
}

/**
 * What whoever launches says. `later`: something that passes, the line, the repository or the agent. `limit`: a spending limit is used
 * up. `refused`: the Spec itself cannot be launched. `failed`: Specrails could not start it. Both, with what was said. `unknown`: nobody
 * answered, or nobody knows what they said.
 */
export type Answer = { is: 'began' } | { is: 'later'; lack?: FoundLack } | { is: 'limit'; lack: FoundLack } | { is: 'refused' | 'failed'; why: string } | { is: 'unknown' }
/** After so many times, one that Specrails cannot start is no longer tried: some twenty minutes, as a chain does. What passes by itself does not count. */
const GIVE_UP = 5
/** What was asked for, once it is answered. The Spec is read before anything else: it may have begun whatever was said. */
export function answered(item: ScheduleItem, answer: Answer, moment: Moment): ScheduleItem {
  const { at } = moment, now = moment.now(item), found = settled(item, now, at)
  if (found.state === 'launched' || found.state === 'left') return found
  if (answer.is === 'began') return began(item, item.launchingAt!)
  if (answer.is === 'refused' || (answer.is === 'failed' && item.tries + 1 >= GIVE_UP)) return missed(item, at, { code: 'refused', detail: answer.why })
  return answer.is === 'limit' ? putOff(item, at, answer.lack) : answer.is === 'later' ? putOff(item, at, answer.lack, ASK_AGAIN) : putBack(item, at)
}
