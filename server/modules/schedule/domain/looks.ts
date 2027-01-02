/** When each row that waits is looked at: that its agent, its folder, its repository and its commands are there to begin. */
import { lookBefore } from './hours'
import { itemsOf, type Schedule, type ScheduleGroup, type ScheduleItem } from './schedule'

const MINUTE = 60_000
/** What was found is good for this long: with more, it is looked at once more before it begins. */
const GOOD_FOR = 5 * MINUTE
const age = (since: string | null, at: string): number => since ? Date.parse(at) - Date.parse(since) : Infinity
export const isStale = ({ lookedAt }: Pick<ScheduleItem, 'lookedAt'>, at: string): boolean => age(lookedAt, at) > GOOD_FOR

/** With something missing: each minute at first, because the person is putting it right; then now and then, and more often once its hour is near. */
function every(group: ScheduleGroup, item: ScheduleItem, at: string): number {
  const since = item.lacks.map(lack => lack.since).sort()[0]!
  if (age(since, at) < 10 * MINUTE) return MINUTE
  return Date.parse(at) >= lookBefore(group) ? 5 * MINUTE : 30 * MINUTE
}
/** The rows to look at now. All of them once they are in a list, and again before its hour; then only the ones with something missing, until their turn comes. */
export function toLookAt(schedule: Schedule, at: string): ScheduleItem[] {
  return schedule.groups.filter(({ endsAt }) => at < endsAt).flatMap(group => {
    const before = lookBefore(group), isTime = Date.parse(at) >= before
    return itemsOf(schedule, group.id).filter(item => item.state === 'waiting' && (
      !item.lookedAt || (isTime && Date.parse(item.lookedAt) < before) || (item.lacks.length > 0 && age(item.lookedAt, at) >= every(group, item, at))))
  })
}
