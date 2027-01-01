import type { Act, Plan } from './changes'
import { FIRST_TIME, endSaid, hourSaid, type Around } from './hour-said'
import { isPast } from './limits'
import { ScheduleError, type ScheduleGroup } from './schedule'

/** An hour and its limits, as somebody says them: `tonight`, `23:30`, «until 7:00». What is not said is what was chosen last. */
export interface Said { at?: string; until?: string }
export interface Usual extends Omit<Around, 'lists' | 'last'> {
  groups: readonly ScheduleGroup[]
  last: (NonNullable<Around['last']> & { spendUsd: number | null; keepFree: number | null }) | null
  /** The agents of what goes, and which are paid by what they use: of those no plan is left free, and the first time an amount limits them. */
  agents: ReadonlyArray<string | null>
  paid: readonly string[]
}
/** The amount that is proposed the first time to what is paid by what it uses. */
const FIRST_AMOUNT = 20
const fail = (code: 'unreadable' | 'bad-hour' | 'bad-end', said: string): never => { throw new ScheduleError(code, `«${said}» is not an hour that can be given.`) }

/** What a list that is made now may use, when nobody says it. */
export function usualLimits({ last, agents, paid }: Pick<Usual, 'last' | 'agents' | 'paid'>): { spendUsd: number | null; keepFree: number | null } {
  const byUse = agents.filter(agent => agent !== null && paid.includes(agent)).length, isAll = byUse > 0 && byUse === agents.length
  return { spendUsd: last ? last.spendUsd : byUse ? FIRST_AMOUNT : null, keepFree: isAll ? null : last ? last.keepFree : FIRST_TIME.keepFree }
}
/**
 * The words of an act turned into its hours, on what there is when it is done: «tonight» of a card that was written yesterday is this
 * night. `from`: the list that what moves comes from, whose limits go with it. With a list, only what was said is changed in it.
 */
export function inHours<One extends Act>(act: One & { said?: Said }, usual: Usual, from?: ScheduleGroup): Act {
  const { said, ...rest } = act, plain = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as Omit<One, 'said'>
  if (!said || act.do === 'launch' || act.do === 'remove') return rest as unknown as Act
  const plan = plain as unknown as Plan, isChange = act.do === 'change', { at: now, timeZone, groups } = usual, around = { ...usual, lists: groups.filter(group => !isPast(group, new Date(now).toISOString())) }
  const hour = said.at === undefined ? null : hourSaid(said.at, around)
  if (hour && 'wrong' in hour) return fail(hour.wrong === 'past' ? 'bad-hour' : 'unreadable', said.at!)
  const groupId = plan.groupId ?? (hour?.listId ?? undefined), known = groups.find(({ id }) => id === groupId)
  const startsAt = isChange || !groupId ? hour?.startsAt : undefined, start = startsAt ?? Date.parse(known?.startsAt ?? '')
  const end = said.until === undefined && known && startsAt === undefined ? null : endSaid(said.until, start, usual)
  if (end && 'wrong' in end) return fail(end.wrong === 'before' ? 'bad-end' : 'unreadable', said.until ?? '')
  const limits = groupId || !hour ? {} : from ? { spendUsd: from.spendUsd, keepFree: from.keepFree } : usualLimits(usual)
  return { ...limits, ...plain, ...(groupId ? { groupId } : {}), ...(startsAt === undefined ? {} : { startsAt: new Date(startsAt).toISOString() }), ...(groupId ? {} : { timeZone }), ...(end ? { endsAt: new Date(end.endsAt).toISOString() } : {}) } as Act
}
