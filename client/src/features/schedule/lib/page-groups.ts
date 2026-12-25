// Which lists the page shows open, which folded, and in what order. Pure.
import { isAtWork, type GroupView, type ItemView, type ScheduleView } from './view'

const HOUR = 3_600_000
/** The next list is shown open beside last night's only from here on: in the morning what matters is how it went. */
const NEAR = 12 * HOUR
/** How long the night that ended stays on top: until the next one starts, and a day at most. */
const RECENT = 24 * HOUR

export interface PageGroups {
  /** The lists at work, by their hour. With them, one whose hour limit has passed and still finishes: what works is never folded away. */
  working: GroupView[]
  /** Launched by hand and at work now. */
  handAtWork: ItemView[]
  /** The night that ended. */
  last: GroupView | null
  /** Launched by hand and ended since. */
  handEnded: ItemView[]
  next: { group: GroupView; isOpen: boolean } | null
  later: GroupView[]
  earlier: GroupView[]
}
/** On its rail, in line for one, or being delivered. A chain, until its last one: between two of them nothing works. */
export const isHandAtWork = ({ specs, chain }: ItemView): boolean => (chain ? chain.standing === 'working' || chain.standing === 'checks' : specs.some(isAtWork))
const isFinishing = ({ hold }: GroupView): boolean => hold?.code === 'hourPassed'

export function pageGroups({ groups, byHand }: Pick<ScheduleView, 'groups' | 'byHand'>, now: number): PageGroups {
  const begun = groups.filter(({ moment }) => moment === 'working'), over = groups.filter(({ moment }) => moment === 'over'), finishing = over.filter(isFinishing)
  const [next, ...later] = groups.filter(({ moment }) => moment === 'ahead')
  const endOf = (group: GroupView): number => Date.parse(group.endedAt ?? group.endsAt)
  // The last night, when it is the only one that still finishes, keeps its name and its place.
  const isAlone = !begun.length && finishing.length === 1 && finishing[0] === over[0], working = isAlone ? [] : [...finishing.reverse(), ...begun]
  const ended = over.find((group) => !working.includes(group)), last = !begun.length && ended && now - endOf(ended) < RECENT ? ended : null
  return {
    working, last,
    handAtWork: byHand.filter(isHandAtWork), handEnded: byHand.filter((item) => !isHandAtWork(item)),
    next: next ? { group: next, isOpen: !working.length && (!last || Date.parse(next.startsAt) - now < NEAR || next.counts.needsYou > 0) } : null,
    later, earlier: over.filter((group) => group !== last && !working.includes(group)),
  }
}
