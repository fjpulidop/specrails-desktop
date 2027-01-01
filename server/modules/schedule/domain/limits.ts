/** Up to where a list goes: its hour limit, what all of it may spend, and two in a row that stop for the same. */
import { planLack, type Gap, type Moment } from './moment'
import { isForPerson, isHeld, isOnTheList, isUnderWay, itemsOf, type Lack, type MissedWhy, type PlanSpent, type Reason, type Schedule, type ScheduleGroup, type ScheduleItem } from './schedule'
import { currentOf, endingsOf, lateChecks, pauseOf, sameCause, specsOf, stageOf, type Halt, type Now, type Stage } from './seen'

const MINUTE = 60_000
/** What was put together to begin at once, and not for an hour. */
export const isAtOnce = ({ startsAt, createdAt }: Pick<ScheduleGroup, 'startsAt' | 'createdAt'>): boolean => startsAt <= createdAt
/** A closed computer wakes up now and then for a moment, and what began then would sleep again half done. What the person launches once it is awake does not wait for that. */
export const isAwakeFor = (group: Pick<ScheduleGroup, 'startsAt' | 'createdAt'>, { isSettled, gaps }: Pick<Moment, 'isSettled' | 'gaps'>): boolean => isSettled || (isAtOnce(group) && group.createdAt >= (gaps.slice(-1)[0]?.to ?? ''))
export const isPast = (group: Pick<ScheduleGroup, 'endsAt'>, at: string): boolean => at >= group.endsAt

// ── What all of them may spend ─────────────────────────────────────────────────────────────

/** `isAbout`: a turn is under way, or a figure is a calculation of ours. `fits`: one more may begin. */
export interface Money { spentUsd: number; isAbout: boolean; isReached: boolean; fits: boolean }
/** It has its place in the money of the list and spends nothing yet: nobody has answered whether it began, or it is a chain that was launched, whose first Spec starts a little later. */
export const isAboutToBegin = (item: ScheduleItem, now: Now): boolean => item.state === 'launching' || (isUnderWay(item) && stageOf(now) === 'next' && !specsOf(now).some(({ started }) => started && started.at >= item.launchedAt!))
/** Something of it is being built, or is going to go on. */
const AT_IT: ReadonlySet<Stage> = new Set(['working', 'line', 'paused', 'person'])
/**
 * What a turn costs is only known when it ends. So before one more begins, what the others are still expected to spend is set aside.
 * The first of a list always begins: a limit under what a Spec usually costs would leave the whole list waiting without a word.
 * `isStarting`: a chain whose next Spec was let in and has not begun yet.
 */
export function moneyOf({ spendUsd }: Pick<ScheduleGroup, 'spendUsd'>, items: readonly ScheduleItem[], moment: Moment, isStarting: (item: ScheduleItem) => boolean = () => false): Money {
  const letIn = items.filter(({ state, launchedAt }) => launchedAt || state === 'launching'), estimate = moment.estimateUsd ?? 0
  let spentUsd = 0, asideUsd = 0, isAbout = false
  for (const item of letIn) {
    const now = moment.now(item), spent = item.launchedAt ? moment.spent(item) : []
    spentUsd += spent.reduce((sum, { usd }) => sum + (usd ?? 0), 0)
    isAbout ||= spent.some(one => one.isAbout)
    if (isAboutToBegin(item, now) || isStarting(item)) asideUsd += estimate
    else if (isUnderWay(item) && AT_IT.has(stageOf(now))) asideUsd += Math.max(0, estimate - (spent.find(({ spec }) => spec === currentOf(now)?.id)?.usd ?? 0))
  }
  const isReached = spendUsd !== null && spentUsd >= spendUsd
  return { spentUsd, isAbout, isReached, fits: spendUsd === null || !letIn.length || (!isReached && spentUsd + asideUsd + estimate <= spendUsd) }
}

/** What a Spec costs, by the last ones whose cost is known, the newest first. Null: too few to say it. */
export function estimateOf(costs: readonly number[]): number | null {
  const last = costs.slice(0, 10)
  return last.length < 3 ? null : last.reduce((sum, cost) => sum + cost, 0) / last.length
}

const LONGEST_FIRST = ['weekly', 'monthly', 'window', 'session'] as const
/** A little after the last one ends its plan is read once more: what it used in its last turn comes late. */
const LAST_READING = 10 * MINUTE
/** Each list at work, with what has gone of the longest window of the plan of its agents. One that begins again in between goes on adding. */
export function planSpentOf(schedule: Schedule, moment: Moment, plans: ReadonlyArray<{ agent: string; left: number; window: PlanSpent['window'] }>, agentOf: (item: ScheduleItem) => string | null): ScheduleGroup[] {
  return schedule.groups.flatMap(group => {
    const begun = group.closedAt ? [] : itemsOf(schedule, group.id).filter(({ launchedAt }) => launchedAt)
    if (!begun.some(item => isUnderWay(item) || (item.endedAt !== null && Date.parse(moment.at) - Date.parse(item.endedAt) < LAST_READING))) return []
    const planSpent = [...new Set([...group.planSpent.map(({ agent }) => agent), ...begun.map(agentOf)])].flatMap(agent => {
      const before = group.planSpent.find(one => one.agent === agent), own = plans.filter(one => one.agent === agent)
      const now = before ? own.find(({ window }) => window === before.window) : LONGEST_FIRST.flatMap(name => own.filter(({ window }) => window === name))[0]
      return now ? [{ agent: now.agent, window: now.window, left: now.left, used: (before?.used ?? 0) + Math.max(0, (before?.left ?? now.left) - now.left) }] : before ? [before] : []
    })
    return JSON.stringify(planSpent) === JSON.stringify(group.planSpent) ? [] : [{ ...group, planSpent }]
  })
}

// ── Two in a row ───────────────────────────────────────────────────────────────────────────

/** Why nothing else of a list begins: the last two that ended stopped for the same. It is read each time: once the person launches one again, or says to go on, it is over. */
export function haltOf({ resumedAt }: Pick<ScheduleGroup, 'resumedAt'>, items: readonly ScheduleItem[], moment: Moment): Halt | null {
  return sameCause(endingsOf(items, moment.now).filter(({ at }) => !resumedAt || at > resumedAt))
}

// ── Its hour limit ─────────────────────────────────────────────────────────────────────────

/** A computer that sleeps wakes up now and then for a moment: it is one sleep. */
const TOGETHER = 10 * MINUTE
export function joinGaps(gaps: readonly Gap[]): Gap[] {
  const joined: Gap[] = []
  for (const gap of [...gaps].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = joined.slice(-1)[0], length = (one: Gap): number => Date.parse(one.to) - Date.parse(one.from)
    if (!last || Date.parse(gap.from) - Date.parse(last.to) >= TOGETHER) { joined.push(gap); continue }
    // What is said is what it was for longer: that it slept, or that Specrails was closed.
    const { closed } = length(gap) > length(last) ? gap : last
    joined[joined.length - 1] = { from: last.from, to: gap.to > last.to ? gap.to : last.to, ...(closed ? { closed } : {}) }
  }
  return joined
}
/** What was lost of the time a row had to begin, and the longest of its gaps, whole. */
export function lostOf({ startsAt, endsAt }: Pick<ScheduleGroup, 'startsAt' | 'endsAt'>, addedAt: string, gaps: readonly Gap[]): { share: number; longest: Gap | null; leftMs: number } {
  const from = Math.max(Date.parse(startsAt), Date.parse(addedAt)), to = Date.parse(endsAt), all = Math.max(1, to - from)
  const inside = joinGaps(gaps).map(gap => ({ gap, ms: Math.max(0, Math.min(to, Date.parse(gap.to)) - Math.max(from, Date.parse(gap.from))) })).filter(({ ms }) => ms > 0).sort((a, b) => b.ms - a.ms)
  const lost = inside.reduce((sum, { ms }) => sum + ms, 0)
  return { share: lost / all, longest: inside[0]?.gap ?? null, leftMs: all - lost }
}

type Missed = Reason & { code: MissedWhy }
/** With less than this, nothing had time to begin: after a sleep the computer has to stay awake for a while. */
const TOO_LITTLE = 5 * MINUTE
const lostTo = (gap: Gap): Missed => ({ code: gap.closed ? 'closed' : 'asleep', from: gap.from, to: gap.to })
/** Why what is still in the list when its hour limit comes did not begin. */
export function whyMissed(group: ScheduleGroup, item: ScheduleItem, lacks: readonly Lack[], { money, halt, gaps }: { money: Money; halt: Halt | null; gaps: readonly Gap[] }): Missed {
  const { share, longest, leftMs } = lostOf(group, item.addedAt, gaps)
  if (longest && leftMs < TOO_LITTLE) return lostTo(longest)
  if (lacks.some(isForPerson)) return { code: 'lacks', lack: lacks[0]! }
  if (halt) return { code: 'halted', ...(halt.isAtOnce ? { detail: 'atOnce' } : {}) }
  if (!money.fits) return { code: 'limit', usd: group.spendUsd!, ...(money.isReached ? {} : { detail: 'fits' }) }
  if (lacks.length) return { code: 'lacks', lack: lacks[0]! }
  return longest && share >= 0.5 ? lostTo(longest) : { code: 'time' }
}

/**
 * Why something that began does not go on by itself once the hour limit has come. Null: it goes on. What works finishes, also
 * through a short cut of the line, of the service or of the session; what is on hold in that moment waits for the person, and so does
 * what would use, in the morning, the plan or the money they were going to use themselves.
 */
export function whyHeld(group: ScheduleGroup, item: ScheduleItem, moment: Moment, money: Money): Missed | null {
  const now = moment.now(item), stage = stageOf(now), current = currentOf(now), isFirst = !group.closedAt, late = lateChecks(now, moment.at)
  if (late) return { code: 'checks', detail: String(late.id) }
  if (stage === 'next' || (stage === 'line' && isFirst)) return { code: 'time' }
  const pause = stage === 'paused' && current ? pauseOf(current) : null
  if (!pause || pause === 'hour') return null
  if (pause === 'limit') {
    const day = moment.lacks(item).find(({ code }) => code === 'limit')
    return money.isReached ? { code: 'limit', usd: group.spendUsd! } : day ? { code: 'lacks', lack: day } : null
  }
  if (!isFirst && pause !== 'quota') return null
  const { since = moment.at, agent, until, command, isKept } = current!.pause ?? {}
  return { code: 'lacks', lack: { code: isKept ? 'plan' : pause, since, ...(agent ? { detail: agent } : {}), ...(isKept && group.keepFree !== null ? { free: group.keepFree } : {}), ...(until ? { until } : {}), ...(command ? { command } : {}) } }
}

// ── What the rails and the chains ask before anything goes on ──────────────────────────────

/** Asked before each turn of a rail and before each next Spec of a chain. What no list has a say in goes on as always. */
export interface Say {
  /** Why a Spec does not go on for now. The turn that is under way ends all the same, but for `plan`: what its list leaves free of the plan is all that is left. */
  holds(projectId: string, spec: number): 'hour' | 'limit' | 'plan' | null
  /** Whether the next Spec of a chain may begin. */
  mayStartNext(projectId: string, chain: string): boolean
}
export function whatItSays(schedule: Schedule, moment: Moment): Say {
  const known = new Map<string, { group: ScheduleGroup; money: Money; items: ScheduleItem[] }>()
  const of = (item: ScheduleItem) => {
    const has = known.get(item.groupId)
    if (has) return has
    const group = schedule.groups.find(({ id }) => id === item.groupId)
    if (!group) return null
    const items = itemsOf(schedule, group.id), one = { group, items, money: moneyOf(group, items, moment) }
    known.set(group.id, one)
    return one
  }
  const underWay = schedule.items.filter(isUnderWay)
  return {
    holds(projectId, spec) {
      const item = underWay.find(one => one.projectId === projectId && ('spec' in one.what ? one.what.spec === spec : one.specs.some(({ id }) => id === spec)))
      if (!item) return null
      const list = of(item)
      return isHeld(item) ? 'hour' : list?.money.isReached ? 'limit' : list && planLack(list.group, item, moment) ? 'plan' : null
    },
    mayStartNext(projectId, chain) {
      const item = underWay.find(one => one.projectId === projectId && 'chain' in one.what && one.what.chain === chain), list = item && of(item)
      if (!item || !list) return true
      // Its first one was let in when the chain was launched.
      const isLetIn = isAboutToBegin(item, moment.now(item)) ? !list.money.isReached : list.money.fits
      return isLetIn && !isHeld(item) && !planLack(list.group, item, moment) && !isPast(list.group, moment.at) && !haltOf(list.group, list.items, moment)
    },
  }
}

/** The computer is kept awake for a list from when the person chose until its hour limit, while something of it may still begin. What works keeps it awake by itself. */
export function keepAwakeFor(schedule: Schedule, at: string): ScheduleGroup[] {
  return schedule.groups.filter(group => at >= group.awakeFrom && !isPast(group, at) && itemsOf(schedule, group.id).some(item => isOnTheList(item) || (isUnderWay(item) && 'chain' in item.what)))
}
/** Half an hour before a list begins, and until its hour limit, nothing that would stop this program is done by itself. */
const nearOrOn = (schedule: Schedule, at: string): ScheduleGroup[] => keepAwakeFor(schedule, at).filter(({ startsAt }) => Date.parse(startsAt) - Date.parse(at) <= 30 * MINUTE)
export const isNearOrOn = (schedule: Schedule, at: string): boolean => nearOrOn(schedule, at).length > 0
/** How many of them have not begun. */
export const aboutToBegin = (schedule: Schedule, at: string): number => nearOrOn(schedule, at).reduce((all, { id }) => all + itemsOf(schedule, id).filter(isOnTheList).length, 0)
