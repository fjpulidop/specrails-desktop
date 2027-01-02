/** What a list says when it is shown: figures and codes, never sentences. The page, the notice of the morning and MCP say the same because it is counted here. */
import { nightOf } from './hours'
import { haltOf, isAboutToBegin, isAwakeFor, isPast, lostOf, moneyOf } from './limits'
import { lacksOf, type Moment, type Spent } from './moment'
import { byPosition, heldRowOf, isForPerson, isHeld, isLastOf, isOnTheList, isUnderWay, itemsOf, placeOf, type ItemState, type Lack, type PlanSpent, type Reason, type Schedule, type Scheduled, type ScheduledFrom, type ScheduleGroup, type ScheduleItem } from './schedule'
import { currentOf, isToBuild, lateChecks, leftIn, leftOf, numberOf, pauseOf, specsOf, stageOf, titleOf, whyGone, type Now, type SpecNow, type Standing, type Stop } from './seen'

// ── What only is shown ─────────────────────────────────────────────────────────────────────

export interface PullRequest { number: number; url: string }
export type DeliveryNote = 'findings' | 'unreviewed' | 'checksFail' | 'checksRun' | 'conflict' | 'noPullRequest'
/** What a row shows of a Spec and nothing here decides by. `step`: where its plan is, as its rail gives it. */
export interface SpecShown {
  mission: string | null
  criteria: { proven: number; total: number }
  step?: unknown
  workedMs: number
  pullRequest?: PullRequest
  /** Where its delivery is when its repository has no pull requests. */
  branch?: string
  mergeable?: true
  notes?: DeliveryNote[]
  /** The last time that what it asks for changed. */
  editedAt?: string
}
export interface Shows {
  /** `profile`: only when it is not of the one that is open. Null: it is not in this computer any more. */
  project(id: string): { name: string; profile?: string } | null
  /** The name of who builds it, or would. */
  agent(row: Pick<ScheduleItem, 'projectId' | 'what' | 'engine'>): string | null
  spec(projectId: string, id: number): SpecShown | null
  chain(projectId: string, id: string): { pullRequest?: PullRequest; mergeable?: true } | null
}

// ── The shapes ─────────────────────────────────────────────────────────────────────────────

export type LackView = Lack & { person: boolean }
export type ReasonView = Omit<Reason, 'lack' | 'was'> & { lack?: LackView }
export interface SpecView extends Omit<SpecShown, 'editedAt'> {
  id: number
  title: string
  /** `gone`: closed or discarded without its work in, or it cannot be read any more. */
  standing: Exclude<Standing, 'intent' | 'closed' | 'discarded'> | 'gone'
  stop?: Stop
  spentUsd: number | null
  about?: true
  launchedAt?: string
  /** The one it is behind, in its chain. */
  waitsFor?: number
  /** The person changed it after giving it an hour: it is built as it is then. */
  edited?: true
}
export interface ItemView {
  id: string
  project: { id: string; name: string; profile?: string }
  what: Scheduled
  title: string
  state: ItemState
  lacks: LackView[]
  lookedAt: string | null
  /** `left`, `missed`, on hold since its hour limit, or with checks that do not finish: why. */
  reason?: ReasonView
  heldAt?: string
  /** It can be launched now or be given another hour from this row. */
  waits?: true
  agent: string | null
  specs: SpecView[]
  chain?: { id: string; standing: 'ready' | 'working' | 'checks' | 'stopped' | 'held' | 'done'; done: number; spentUsd: number | null; about?: true; pullRequest?: PullRequest; mergeable?: true }
}
/** Specs, not rows: a chain counts one by one, and each one in one place. `mergeable`: of the delivered ones. `behind`: one of its chain stopped before it. */
export interface Counts { needsYou: number; ready: number; waiting: number; working: number; paused: number; delivered: number; mergeable: number; stopped: number; behind: number; missed: number }
/** What stops a whole list, said once. `spend`: what all of it may spend; with `fits`, one more does not fit in what is left. `limit`: what this computer or a project may spend in a day. `sameCause` with `atOnce`: each stopped for its own reason, but both as soon as they began. */
export interface Hold {
  code: 'slow' | 'justAwake' | 'quota' | 'quotaNoHour' | 'network' | 'provider' | 'engine' | 'signin' | 'plan' | 'limit' | 'spend' | 'sameCause' | 'hourPassed' | 'slept' | 'closed'
  detail?: 'fits' | 'atOnce'
  agent?: string
  since?: string
  until?: string
  from?: string
  to?: string
  stop?: Stop
  /** `signin`: the order that signs in. */
  command?: string
  /** `plan`: what is left free of it, in percent. */
  free?: number
}
export interface GroupView {
  id: string
  startsAt: string
  endsAt: string
  timeZone: string
  spendUsd: number | null
  keepFree: number | null
  /** What went of the plan of each agent while it worked. */
  planSpent: Array<Omit<PlanSpent, 'left'>>
  awakeFrom: string
  createdBy: ScheduledFrom
  moment: 'ahead' | 'working' | 'over'
  /** The night it is of, by the morning it ends in. Null: of the day. */
  night: string | null
  counts: Counts
  spentUsd: number
  about?: true
  /** An agent of the list that does not say what it costs: the figure leaves it out. */
  silent?: string
  endedAt: string | null
  hold: Hold | null
  items: ItemView[]
  /** How many rows of it are of projects that whoever asks cannot see. */
  others?: number
}

// ── A row ──────────────────────────────────────────────────────────────────────────────────

export const lackView = (lack: Lack): LackView => ({ ...lack, person: isForPerson(lack) })
function reasonView({ lack, was: _was, ...reason }: Reason): ReasonView { return { ...reason, ...(lack ? { lack: lackView(lack) } : {}) } }
const costOf = (spent: readonly Spent[], id: number): { spentUsd: number | null; about?: true } => {
  const one = spent.find(({ spec }) => spec === id)
  return { spentUsd: one?.usd ?? null, ...(one?.isAbout ? { about: true as const } : {}) }
}
const SHOWN_GONE: ReadonlySet<string> = new Set(['intent', 'closed', 'discarded'])
const NOTHING: SpecShown = { mission: null, criteria: { proven: 0, total: 0 }, workedMs: 0 }
function specView(item: ScheduleItem, spec: SpecNow, ahead: SpecNow | undefined, spent: readonly Spent[], shows: Shows): SpecView {
  const { editedAt, ...shown } = shows.spec(item.projectId, spec.id) ?? NOTHING
  return {
    id: spec.id, title: spec.title, ...shown, standing: SHOWN_GONE.has(spec.standing) ? 'gone' : spec.standing as SpecView['standing'], ...costOf(spent, spec.id),
    ...(spec.standing === 'stopped' && spec.stop ? { stop: spec.stop } : {}), ...(spec.started ? { launchedAt: spec.started.at } : {}),
    ...(spec.standing === 'saved' && ahead ? { waitsFor: ahead.id } : {}), ...(isOnTheList(item) && editedAt && editedAt > item.addedAt ? { edited: true as const } : {}),
  }
}
const isDelivered = ({ standing }: { standing: string }): boolean => standing === 'delivered' || standing === 'watching-ci' || standing === 'merged'
const isFinished = ({ standing }: Pick<SpecNow, 'standing'>): boolean => standing === 'delivered' || standing === 'merged' || standing === 'closed'
/** What a row is told by: its Specs as they stand and, when they cannot be read, as they were last seen. What it had not delivered is of nobody once it is gone, or in another computer. */
function specsIn(item: ScheduleItem, now: Now): SpecNow[] {
  const specs = specsOf(now)
  return specs.length ? specs : item.specs.map(({ id, title, standing }) => ({ id, title, standing: (now.is === 'unknown' || isDelivered({ standing }) ? standing : 'discarded') as Standing }))
}

function chainView(item: ScheduleItem, now: Now, spent: readonly Spent[], shows: Shows): ItemView['chain'] {
  if (!('chain' in item.what)) return undefined
  const { chain: id } = item.what, specs = specsOf(now), stage = stageOf(now), current = currentOf(now), known = spent.filter(({ usd }) => usd !== null)
  const standing = now.is !== 'chain' ? 'held' : now.chain.state === 'done' ? 'done' : isOnTheList(item) ? 'ready' : current?.standing === 'stopped' ? 'stopped' : now.chain.state === 'draft' ? 'ready' : now.chain.state === 'held' || isHeld(item) ? 'held' : stage === 'checks' ? 'checks' : 'working'
  return {
    id, standing, done: specs.filter(isFinished).length, spentUsd: known.length ? known.reduce((sum, { usd }) => sum + usd!, 0) : null, ...(spent.some(({ isAbout }) => isAbout) ? { about: true as const } : {}),
    ...(now.is === 'chain' ? shows.chain(item.projectId, id) : {}),
  }
}
export function itemView(item: ScheduleItem, items: readonly ScheduleItem[], moment: Moment, shows: Shows, group: ScheduleGroup | null = null): ItemView {
  const now = moment.now(item), spent = item.launchedAt ? moment.spent(item) : [], specs = specsOf(now), project = shows.project(item.projectId), late = isUnderWay(item) ? lateChecks(now, moment.at) : null
  const reason = item.reason ?? (late ? { code: 'checks' as const, detail: String(late.id) } : item.state === 'launched' && (now.is === 'gone' || now.is === 'elsewhere') ? whyGone(item, now) : null), chain = chainView(item, now, spent, shows)
  const canGoOn = isUnderWay(item) ? isHeld(item) || !!late : item.state === 'missed' && now.is !== 'gone' && now.is !== 'elsewhere' && (now.is === 'unknown' || specs.some(isToBuild) || specs.some(spec => pauseOf(spec) === 'hour'))
  return {
    id: item.id, project: { id: item.projectId, name: project?.name ?? item.projectName, ...(project?.profile ? { profile: project.profile } : {}) }, what: item.what, title: item.title, state: item.state,
    lacks: isOnTheList(item) ? lacksOf(item, moment, group).map(lackView) : [], lookedAt: item.lookedAt, ...(reason ? { reason: reasonView(reason) } : {}), ...(item.heldAt ? { heldAt: item.heldAt } : {}),
    ...(canGoOn && isLastOf(item, items) ? { waits: true as const } : {}), agent: shows.agent(item),
    specs: specsIn(item, now).map((spec, index, all) => specView(item, spec, all.slice(0, index).filter(one => !isFinished(one)).slice(-1)[0], spent, shows)),
    ...(chain ? { chain } : {}),
  }
}

// ── How many ───────────────────────────────────────────────────────────────────────────────

const NONE: Counts = { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }
interface Counted { spec: number; place: Exclude<keyof Counts, 'mergeable'> }
const isNobodys = ({ standing }: { standing: string }): boolean => SHOWN_GONE.has(standing)
/** Where each Spec of a row is counted. What its chain had already delivered is not of this list, and what went off it is of nobody. */
function countedOf(item: ScheduleItem, moment: Moment, ahead: ScheduleGroup | null): Counted[] {
  if (item.state === 'left') return []
  // As it was when its hour passed: what the person did with it afterwards does not change how that night went.
  if (item.state === 'missed') return item.specs.filter(spec => !isDelivered(spec) && !isNobodys(spec)).map(({ id }) => ({ spec: id, place: 'missed' }))
  const now = moment.now(item), specs = specsIn(item, now)
  if (isOnTheList(item)) {
    const lacks = lacksOf(item, moment, ahead), place = lacks.some(isForPerson) ? 'needsYou' : ahead && !lacks.length && item.lookedAt ? 'ready' : 'waiting'
    return specs.filter(spec => !isDelivered(spec) && !isNobodys(spec)).map(({ id }) => ({ spec: id, place }))
  }
  // Of a chain, the first that does not go on by itself says why; the ones after it are behind.
  const isHers = isHeld(item) || !!lateChecks(now, moment.at) || (now.is === 'chain' && now.chain.state !== 'running')
  let isBehind = false
  return specs.flatMap((spec): Counted[] => {
    const to = (place: Counted['place'], stops = false): Counted[] => { isBehind ||= stops; return [{ spec: spec.id, place }] }
    if (isDelivered(spec)) return !spec.deliveredAt || spec.deliveredAt >= item.launchedAt! ? to('delivered') : []
    if (isNobodys(spec)) return []
    if (isBehind) return to('behind')
    if (spec.standing === 'stopped') return to('stopped', true)
    if (isHers || spec.standing === 'live') return to('needsYou', true)
    return to(spec.standing === 'saved' || spec.standing === 'queued' ? 'waiting' : pauseOf(spec) ? 'paused' : 'working')
  })
}
/** `ahead`: their list, while its hour has not come. */
export function countOf(items: readonly ScheduleItem[], moment: Moment, shows: Shows, ahead: ScheduleGroup | null = null): Counts {
  const counts = { ...NONE }
  for (const item of items) for (const { spec, place } of countedOf(item, moment, ahead)) {
    counts[place] += 1
    if (place === 'delivered' && shows.spec(item.projectId, spec)?.mergeable) counts.mergeable += 1
  }
  return counts
}

// ── A list ─────────────────────────────────────────────────────────────────────────────────

export function momentOf(group: ScheduleGroup, items: readonly ScheduleItem[], at: string): GroupView['moment'] {
  if (isPast(group, at)) return 'over'
  if (at < group.startsAt) return 'ahead'
  return items.some(item => isOnTheList(item) || isUnderWay(item)) ? 'working' : 'over'
}
/** First what needs the person, then what works, what waits and what is delivered. What went off the list, at the end. */
function rankOf(item: ScheduleItem, moment: Moment): number {
  if (item.state === 'left') return 6
  const places = countedOf(item, moment, null).map(({ place }) => place), has = (...some: Array<Counted['place']>): boolean => some.some(place => places.includes(place))
  return has('stopped', 'needsYou') ? 0 : has('missed') ? 1 : has('working') ? 2 : has('paused') ? 3 : has('waiting') ? 4 : 5
}

/** What stops everything that is left of a list. While one of its Specs works there is nothing to say, but for what keeps the next ones from beginning. */
function holdOf(group: ScheduleGroup, items: readonly ScheduleItem[], moment: Moment, state: GroupView['moment']): Hold | null {
  const { at } = moment, waiting = items.filter(isOnTheList), going = items.filter(item => isUnderWay(item) && !isHeld(item)), stages = going.map(item => stageOf(moment.now(item)))
  if (state === 'ahead') return null
  if (state === 'over') {
    if (stages.some(stage => stage !== 'over' && stage !== 'unknown')) return { code: 'hourPassed' }
    const missed = items.filter(item => item.state === 'missed'), { longest } = lostOf(group, group.createdAt, moment.gaps)
    return longest && missed.length && missed.every(({ reason }) => reason?.code === 'asleep' || reason?.code === 'closed') ? { code: longest.closed ? 'closed' : 'slept', from: longest.from, to: longest.to } : null
  }
  const isMore = waiting.length > 0 || stages.includes('next'), halt = haltOf(group, items, moment), money = moneyOf(group, items, moment)
  if (isMore && halt) return { code: 'sameCause', stop: halt.stop, ...(halt.isAtOnce ? { detail: 'atOnce' } : {}) }
  if (money.isReached && (isMore || stages.includes('paused'))) return { code: 'spend' }
  const isIdle = !stages.some(stage => stage === 'working' || stage === 'checks') && !items.some(item => isAboutToBegin(item, moment.now(item)))
  if (isMore && !money.fits && isIdle) return { code: 'spend', detail: 'fits' }
  if (!isIdle) return null
  if (isMore && !isAwakeFor(group, moment)) return { code: 'justAwake' }
  // The same for all of it: what waits to begin and what is on hold. What is finished and cannot go out says it in its own row.
  const why = [...waiting.map(item => lacksOf(item, moment, group)[0]), ...going.filter((_, index) => stages[index] !== 'delivery').map(item => { const now = moment.now(item), current = currentOf(now), pause = current && pauseOf(current); return pause && pause !== 'hour' ? { code: current.pause?.isKept ? 'plan' as const : pause, detail: current.pause?.agent, since: current.pause?.since ?? at, until: current.pause?.until, command: current.pause?.command } : undefined })]
  const [first] = why
  if (first && why.every(one => one?.code === first.code && one.detail === first.detail)) {
    const { code, detail, since, until, command } = first, free = code === 'plan' ? group.keepFree : null, known = { ...(detail ? { agent: detail } : {}), since, ...(until ? { until } : {}), ...(command ? { command } : {}) }
    if (code === 'quota') return { code: until ? 'quota' : 'quotaNoHour', ...known }
    if (code === 'network' || code === 'provider' || code === 'engine' || code === 'signin') return { code, ...known }
    if (code === 'plan') return { code, ...known, ...(free === null ? {} : { free }) }
    if (code === 'limit') return { code, ...(until ? { until } : {}) }
  }
  return waiting.some(item => !lacksOf(item, moment, group).length) && moment.places.running + moment.places.inLine >= moment.places.most ? { code: 'slow' } : null
}

/** `only`: the projects that whoever asks can see. What stops the list and what it spent are of all of it; its rows and its figures, of those. */
export function groupView(schedule: Schedule, group: ScheduleGroup, moment: Moment, shows: Shows, only?: ReadonlySet<string>): GroupView {
  const all = itemsOf(schedule, group.id), items = all.filter(({ reason }) => reason?.code !== 'removed'), state = momentOf(group, items, moment.at), order = new Map(items.map(item => [item.id, state === 'ahead' ? Number(item.state === 'left') : rankOf(item, moment)]))
  const money = moneyOf(group, all, moment), begun = items.filter(({ launchedAt }) => launchedAt), silent = begun.find(item => moment.spent(item).some(({ usd }) => usd === null))
  const isGoing = items.some(item => isUnderWay(item) && !isHeld(item) && stageOf(moment.now(item)) !== 'over'), seen = only ? items.filter(({ projectId }) => only.has(projectId)) : items
  return {
    id: group.id, startsAt: group.startsAt, endsAt: group.endsAt, timeZone: group.timeZone, spendUsd: group.spendUsd, keepFree: group.keepFree, planSpent: group.planSpent.filter(({ used }) => used > 0).map(({ agent, window, used }) => ({ agent, window, used })), awakeFrom: group.awakeFrom, createdBy: group.createdBy, moment: state, night: nightOf(group)?.day ?? null,
    counts: countOf(seen, moment, shows, state === 'ahead' ? group : null), ...(seen.length < items.length ? { others: items.length - seen.length } : {}), spentUsd: money.spentUsd, ...(money.isAbout ? { about: true as const } : {}), ...(silent ? { silent: shows.agent(silent) ?? '' } : {}),
    endedAt: state !== 'over' || !begun.length || isGoing ? null : begun.map(item => item.endedAt ?? item.heldAt ?? group.endsAt).sort().slice(-1)[0]!,
    hold: holdOf(group, items, moment, state),
    // Before its hour, in the order of the person.
    items: [...seen].sort((a, b) => order.get(a.id)! - order.get(b.id)!).map(item => itemView(item, schedule.items, moment, shows, group)),
  }
}
/** Every list there is something to say of: the ones ahead by their hour, and the ones that are over from the last one back. */
export function groupViews(schedule: Schedule, moment: Moment, shows: Shows, only?: ReadonlySet<string>): GroupView[] {
  const views = schedule.groups.map(group => groupView(schedule, group, moment, shows, only)).filter(({ items }) => items.length)
  const over = views.filter(({ moment: is }) => is === 'over').sort((a, b) => b.startsAt.localeCompare(a.startsAt))
  return [...views.filter(({ moment: is }) => is !== 'over').sort((a, b) => a.startsAt.localeCompare(b.startsAt)), ...over]
}

/** Which list and which hour each Spec and each chain has, for whoever shows them somewhere else. It needs nothing but what is kept. */
export interface Mark { projectId: string; what: Scheduled; groupId: string; startsAt: string }
export function marksOf({ groups, items }: Schedule, at: string): Mark[] {
  return items.filter(isOnTheList).sort(byPosition).flatMap(({ projectId, what, groupId }) => { const group = groups.find(({ id }) => id === groupId); return group && !isPast(group, at) ? [{ projectId, what, groupId, startsAt: group.startsAt }] : [] })
}

// ── What can be given an hour ──────────────────────────────────────────────────────────────

/** `scheduled`: it has one. `plan`: a chain with an Intent still open. `waitsForYou`: its agent asks something. `finished`: there is nothing to build. */
export type NotYet = 'scheduled' | 'intent' | 'plan' | 'building' | 'waitsForYou' | 'elsewhere' | 'finished'
/** Why something cannot be given an hour now. Null: it can. What it still lacks does not matter here: there is time to put it right. */
export function whyNotYet(row: Pick<ScheduleItem, 'projectId' | 'what'>, now: Now, { groups, items }: Schedule, isAsking = false): { why: NotYet; at?: string; detail?: string } | null {
  const place = placeOf(row, items)
  if (place) return { why: 'scheduled', at: groups.find(({ id }) => id === place.groupId)?.startsAt }
  if (now.is === 'elsewhere') return { why: 'elsewhere', detail: now.computer }
  if (now.is === 'unknown' || now.is === 'gone') return { why: 'finished' }
  const specs = specsOf(now), current = currentOf(now)
  // It is on hold since its hour limit: what waits for the person can have another hour.
  if (heldRowOf(row, items)) return null
  if (now.is === 'chain' && now.chain.state === 'done') return { why: 'finished' }
  if (specs.some(({ standing }) => standing === 'intent')) return { why: now.is === 'chain' ? 'plan' : 'intent' }
  if (!specs.some(isToBuild)) return { why: specs.some(({ standing }) => standing === 'live' || standing === 'queued' || standing === 'working' || standing === 'delivering' || standing.startsWith('paused-')) ? isAsking ? 'waitsForYou' : 'building' : 'finished' }
  return now.is === 'chain' && now.chain.state === 'running' && current?.standing !== 'stopped' ? { why: isAsking ? 'waitsForYou' : 'building' } : null
}

/** Something the person could give an hour to, or not yet. `minutes`: what each of its Specs may work at most; null, no limit. `isAsking`: its agent waits for an answer of the person. */
export interface Offer { projectId: string; what: Scheduled; criteria: number; minutes: number | null; isAsking?: true }
export interface Choice { what: Scheduled; title: string; count: number; /** The ones that are left. */ specs: number[]; criteria: number; lacks: LackView[]; agent: string | null; minutes: number | null }
export interface Choices {
  projects: Array<{ id: string; name: string; profile?: string; items: Choice[] }>
  notYet: Array<{ projectId: string; what: Scheduled; id: number; title: string; why: Exclude<NotYet, 'finished'>; at?: string; detail?: string }>
}
export function choicesOf(offers: readonly Offer[], schedule: Schedule, moment: Moment, shows: Shows): Choices {
  const projects = new Map<string, Choices['projects'][number]>(), notYet: Choices['notYet'] = []
  for (const { projectId, what, criteria, minutes, isAsking } of offers) {
    const row = { projectId, what, engine: null }, now = moment.now(row), title = titleOf(now) ?? '', not = whyNotYet(row, now, schedule, isAsking)
    if (not) { const { why, ...more } = not; if (why !== 'finished') notYet.push({ projectId, what, id: 'spec' in what ? what.spec : numberOf(now), title, why, ...more }); continue }
    const project = projects.get(projectId) ?? { id: projectId, name: projectId, ...shows.project(projectId), items: [] }
    project.items.push({ what, title, count: leftOf(now), specs: leftIn(now), criteria, lacks: moment.lacks(row).map(lackView), agent: shows.agent(row), minutes })
    projects.set(projectId, project)
  }
  return { projects: [...projects.values()], notYet }
}
