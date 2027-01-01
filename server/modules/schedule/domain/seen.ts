/**
 * What a Spec or a chain is when it is looked at, and what that makes of its row. Nothing here is remembered: whoever
 * launched it, stopped it or closed it did it where it is always done, and it is found out by reading it.
 */
import { began, ended, isOnTheList, joined, left, putOff, type LastSeen, type LeftWhy, type Reason, type ScheduleItem } from './schedule'

/** Why a rail does nothing for now. `limit`: a spending limit. `hour`: this schedule says so, its hour limit has passed. */
export type Pause = 'quota' | 'network' | 'provider' | 'signin' | 'engine' | 'limit' | 'hour'
/** How a Spec stands, in the words of its rail and of its record. `live`: with the person. `merged`: closed with its work in. */
export type Standing = 'intent' | 'saved' | 'queued' | 'working' | 'delivering' | `paused-${Pause}` | 'watching-ci' | 'delivered' | 'stopped' | 'live' | 'merged' | 'closed' | 'discarded'
export interface Stop { rule: string; reason: string; at: string }
export interface SpecNow {
  id: number
  title: string
  standing: Standing
  /** The last time it went from saved or stopped to being built. `by`: the row it was for. `isByHand`: the person launched it. Neither: its turn came in its chain. */
  started?: { at: string; by?: string; isByHand?: true }
  /**
   * `paused-*`: since when, whose agent it is, when it is back and, for a session, the order that signs in. `toDeliver`: its work is
   * finished, and what waits is only to go out, for git or for who reviews it: no agent is missing, and nothing is left to be built.
   */
  pause?: { since: string; agent?: string; until?: string; command?: string; toDeliver?: true; /** `paused-quota`: its plan is not used up, its list leaves the rest of it free. */ isKept?: true }
  stop?: Stop
  deliveredAt?: string
  /** `live`: it left its rail only because the person wrote, and it goes back by itself. */
  comesBack?: true
}
export interface ChainNow {
  id: string
  title: string
  state: 'draft' | 'running' | 'held' | 'done'
  /** When it went to that state, or later. */
  changedAt: string
  /** The first of its Specs that has not finished: what is being built, waited for, or next. */
  current?: number
  /** The ones that count, in order: every one but the discarded. */
  specs: SpecNow[]
}
export type Now =
  /** Its project is still opening, or cannot be read for now. */
  | { is: 'unknown' }
  | { is: 'gone'; why: 'project' | 'deleted' }
  /** Another computer of the person has it. */
  | { is: 'elsewhere'; computer: string }
  | { is: 'spec'; spec: SpecNow; chain?: { id: string; title: string } }
  | { is: 'chain'; chain: ChainNow }

const isPaused = (standing: Standing): standing is `paused-${Pause}` => standing.startsWith('paused-')
export const pauseOf = ({ standing }: Pick<SpecNow, 'standing'>): Pause | null => isPaused(standing) ? standing.slice('paused-'.length) as Pause : null
/** It is on a rail and has not finished there: it works, or it waits for something to do it. */
const isOnRail = ({ standing }: SpecNow): boolean => standing === 'queued' || standing === 'working' || standing === 'delivering' || isPaused(standing)
/** It is still to be built, from the beginning or from where it was left. */
export const isToBuild = ({ standing }: { standing: string }): boolean => standing === 'saved' || standing === 'stopped'

export const specsOf = (now: Now): SpecNow[] => now.is === 'spec' ? [now.spec] : now.is === 'chain' ? now.chain.specs : []
export const currentOf = (now: Now): SpecNow | undefined => now.is === 'spec' ? now.spec : now.is === 'chain' ? now.chain.specs.find(({ id }) => id === now.chain.current) : undefined
/** How many of its Specs are left. Never none: something without any left is not asked about. */
export const leftOf = (now: Now): number => Math.max(1, leftIn(now).length)
/** Which they are, by their numbers. */
export const leftIn = (now: Now): number[] => specsOf(now).filter(spec => isToBuild(spec) || pauseOf(spec)).map(({ id }) => id)
/** The number it is known by: a chain is by the first of its Specs that has not finished. */
export const numberOf = (now: Now): number => (currentOf(now) ?? specsOf(now)[0])?.id ?? 0
export const titleOf = (now: Now): string | undefined => now.is === 'spec' ? now.spec.title : now.is === 'chain' ? now.chain.title : undefined
const lastStart = (now: Now): SpecNow | undefined => specsOf(now).filter(({ started }) => started).sort((a, b) => a.started!.at.localeCompare(b.started!.at)).slice(-1)[0]
/** What it is called and how it stands are kept as they were seen, to tell it by them when it cannot be read. */
export function seen(item: ScheduleItem, now: Now): ScheduleItem {
  const specs: LastSeen[] = specsOf(now).map(({ id, title, standing }) => ({ id, title, standing })), title = titleOf(now) ?? item.title
  return !specs.length || (title === item.title && JSON.stringify(specs) === JSON.stringify(item.specs)) ? item : { ...item, title, specs }
}

// ── What waits ─────────────────────────────────────────────────────────────────────────────

const GONE: Partial<Record<Standing, LeftWhy>> = { intent: 'intent', delivered: 'delivered', 'watching-ci': 'delivered', merged: 'delivered', closed: 'closed', discarded: 'discarded' }
type Gone = Reason & { code: LeftWhy }
const startedByHand = (spec: SpecNow | undefined, at = spec?.started?.at): Gone => ({ code: 'started', ...(at ? { at } : {}), ...(spec?.standing === 'live' ? { live: true } : {}) })

const isSinceItHasAnHour = ({ addedAt }: ScheduleItem, last: SpecNow | undefined): boolean => !!last?.started?.isByHand && last.started.at >= addedAt
/** Why what waits for its hour is not there to begin any more. Null: it can begin. `isOnHold`: it had begun in another list, and it is to go on. */
export function whyGone(item: ScheduleItem, now: Now, isOnHold = false): Gone | null {
  if (now.is === 'unknown') return null
  if (now.is === 'gone') return { code: now.why }
  if (now.is === 'elsewhere') return { code: 'elsewhere', detail: now.computer }
  // Launched by hand since it has an hour: there is nothing to begin, whatever became of it.
  const current = currentOf(now), last = lastStart(now)
  if (isSinceItHasAnHour(item, last)) return startedByHand(last)
  if (current?.standing === 'live' && !(isOnHold && current.comesBack)) return startedByHand(current)
  if (now.is === 'spec') return GONE[now.spec.standing] ? { code: GONE[now.spec.standing]! } : isOnRail(now.spec) && !isOnHold ? startedByHand(now.spec) : null
  const { chain } = now
  if (!chain.specs.length) return { code: 'discarded' }
  if (chain.state === 'done') return { code: 'delivered' }
  if (chain.specs.some(({ standing }) => standing === 'intent')) return { code: 'intent' }
  // One that runs is at work, unless it waits for a Spec of it that stopped: it goes on from that one.
  return chain.state === 'running' && current?.standing !== 'stopped' && !isOnHold ? startedByHand(last, chain.changedAt) : null
}
/** A row that waits, as what it is about stands now. `others`: the rows there are, with what this same look has already changed. */
export function waits(item: ScheduleItem, now: Now, at: string, others: readonly ScheduleItem[], isOnHold = false): ScheduleItem {
  // It was put back because nobody answered, and it had begun.
  const last = lastStart(now)
  if (last?.started!.by === item.id) return seen(began(item, last.started!.at), now)
  const gone = whyGone(item, now, isOnHold)
  if (gone) return left(item, at, gone)
  if (now.is !== 'spec' || !now.chain) return seen(item, now)
  const { id, title } = now.chain, has = others.some(other => other.id !== item.id && isOnTheList(other) && other.projectId === item.projectId && 'chain' in other.what && other.what.chain === id)
  return has ? left(item, at, { code: 'in_chain', detail: title }) : joined(item, id, title)
}

/**
 * What was asked for and nobody answered: whether it began is written in the Spec, and in a chain, in how it stands. It is
 * never asked for again before looking there.
 */
export function settled(item: ScheduleItem, now: Now, at: string): ScheduleItem {
  if (now.is === 'unknown') return item
  const last = lastStart(now)
  if (last?.started!.by === item.id) return seen(began(item, last.started!.at), now)
  if (now.is === 'chain' && !isSinceItHasAnHour(item, last) && (now.chain.state === 'done' || (now.chain.state === 'running' && currentOf(now)?.standing !== 'stopped'))) return seen(began(item, item.launchingAt!), now)
  const gone = whyGone(item, now)
  return gone ? left(item, at, gone) : putOff(item, at)
}

// ── What began ─────────────────────────────────────────────────────────────────────────────

/**
 * Where what was launched is. `line`: it waits for a place. `delivery`: it is finished and cannot go out for now. `next`: a chain
 * between two of its Specs. `person`: the person wrote in its mission, and it goes back to its rail by itself. `over`: nothing of it
 * goes on by itself.
 */
export type Stage = 'working' | 'line' | 'paused' | 'delivery' | 'checks' | 'next' | 'person' | 'over' | 'unknown'
function stageOfSpec(spec: SpecNow): Stage {
  if (spec.standing === 'working' || spec.standing === 'delivering') return 'working'
  if (spec.standing === 'queued') return 'line'
  const pause = pauseOf(spec)
  // Without money it is as the others: who reviews it costs too.
  if (pause) return spec.pause?.toDeliver && pause !== 'limit' ? 'delivery' : 'paused'
  if (spec.standing === 'watching-ci') return 'checks'
  return spec.standing === 'live' && spec.comesBack ? 'person' : 'over'
}
export function stageOf(now: Now): Stage {
  if (now.is === 'unknown') return 'unknown'
  if (now.is === 'spec') return stageOfSpec(now.spec)
  if (now.is !== 'chain' || now.chain.state !== 'running') return 'over'
  const current = currentOf(now)
  if (!current) return 'over'
  // Delivered with no checks to wait for, its rail takes one more round to say that it is finished: only then is the turn of the next one.
  const isBetweenTwo = current.standing === 'saved' || (current.standing === 'delivered' && now.chain.specs.some(({ standing }) => standing === 'saved'))
  return isBetweenTwo ? 'next' : stageOfSpec(current)
}
/** What was launched, as it stands now: once nothing of it goes on by itself, or the person launched it again, its group lets go of it. */
export function goes(item: ScheduleItem, now: Now, at: string): ScheduleItem {
  const next = seen(item, now), last = lastStart(now)
  if (last?.started!.isByHand && last.started!.at > item.launchedAt!) return ended(next, last.started!.at)
  if (stageOf(now) !== 'over') return next
  const when = specsOf(now).flatMap(({ stop, standing, deliveredAt }) => standing === 'stopped' && stop ? [stop.at] : deliveredAt ? [deliveredAt] : []).filter(moment => moment >= item.launchedAt!).sort().slice(-1)[0]
  return ended(next, when ?? at)
}

/** How long the checks of one Spec may keep its chain waiting before the person is told. */
const CHECKS = 2 * 60 * 60_000
/** The Spec whose checks do not finish, with others behind it that wait for them. */
export function lateChecks(now: Now, at: string): SpecNow | null {
  const spec = currentOf(now)
  if (now.is !== 'chain' || stageOf(now) !== 'checks' || !spec?.deliveredAt || !now.chain.specs.some(({ standing }) => standing === 'saved')) return null
  return Date.parse(at) - Date.parse(spec.deliveredAt) >= CHECKS ? spec : null
}

// ── Two in a row ───────────────────────────────────────────────────────────────────────────

/** How each Spec that began in a list ended, from the first to the last. What the person launched again is no longer of it. */
export interface Ending { startedAt: string; at: string; stop?: Stop }
export function endingsOf(items: readonly ScheduleItem[], now: (item: ScheduleItem) => Now): Ending[] {
  return items.filter(({ launchedAt }) => launchedAt).flatMap(item => specsOf(now(item)).flatMap(({ standing, started, stop, deliveredAt }): Ending[] => {
    const at = standing === 'stopped' ? stop?.at : deliveredAt, since = item.launchedAt!, isLater = !!started && started.at > since
    if (!at || at < since || (isLater && started.isByHand)) return []
    return [{ startedAt: isLater ? started.at : since, at, ...(standing === 'stopped' ? { stop: stop! } : {}) }]
  })).sort((a, b) => a.at.localeCompare(b.at))
}
/** It was the person, or something that is only of that Spec: it says nothing of the others. */
const OF_ITS_OWN: ReadonlySet<string> = new Set(['person', 'prClosed', 'missionElsewhere', 'missionArchived'])
/** So soon that it did not get to its work. */
const AT_ONCE = 10 * 60_000
/** Why nothing else begins. `isAtOnce`: each stopped for its own reason, but both as soon as they began. */
export interface Halt { stop: Stop; isAtOnce?: true }
/**
 * Two in a row stopped for the same, or both as soon as they began: the next ones would too. Null: there is no such thing.
 * What a Spec needs of the person is told in its own words, so only the same words are the same. That each one used up what it may
 * use itself is of each one.
 */
export function sameCause(endings: readonly Ending[]): Halt | null {
  const [before, last] = endings.filter(({ stop }) => !stop || !OF_ITS_OWN.has(stop.rule)).slice(-2)
  if (!before?.stop || !last?.stop) return null
  const isQuick = ({ startedAt, at }: Ending): boolean => Date.parse(at) - Date.parse(startedAt) < AT_ONCE
  const isSameRule = before.stop.rule === last.stop.rule && last.stop.rule !== 'budget' && (last.stop.rule !== 'personOnly' || before.stop.reason === last.stop.reason)
  return isSameRule ? { stop: last.stop } : isQuick(before) && isQuick(last) ? { stop: last.stop, isAtOnce: true } : null
}
