/**
 * Specs that wait for an hour to be built with nobody present: what is kept of them, and every move between their states.
 *
 * «Scheduled» is not a state of a Spec. The Spec stays saved, or stopped, and only here is it said that it has an hour.
 *
 * Pure, as all of this folder: the moment is always given, and whoever reads the Specs, launches them or keeps this is a port.
 */

/** A Spec, or a chain: then all that is left of it. */
export type Scheduled = { spec: number } | { chain: string }
/** Who builds it, when the person chose somebody else than the usual one. */
export interface ScheduledEngine { provider: string; model?: string; effort?: string }
/** Where the person was when they scheduled it. */
export type ScheduledFrom = 'app' | 'mcp'

/** How much of the plan of an agent went while a list worked: what is left of it now, and what has gone since it began. It is of the whole account, whoever used it. */
export interface PlanSpent { agent: string; window: 'session' | 'weekly' | 'monthly' | 'window'; left: number; used: number }
/** What is scheduled for one same hour, with what all of it shares. */
export interface ScheduleGroup {
  id: string
  /** Nothing of it begins before the first of these instants, nor from the second one on. */
  startsAt: string
  endsAt: string
  /** The zone in which they were chosen: what «midnight» and «7:00» are for it. */
  timeZone: string
  /** What all of it may spend, in US$. Null: only the limits there already are. */
  spendUsd: number | null
  /**
   * What is left free of the plan of its agents, in percent, whoever uses the rest: with less than that left nothing of it goes on until
   * that plan begins again. Null: they may use all of it.
   */
  keepFree: number | null
  planSpent: PlanSpent[]
  /** The computer stays awake for it since then. */
  awakeFrom: string
  createdAt: string
  createdBy: ScheduledFrom
  /** The person said to go on after two in a row had stopped for the same: the ones that ended before do not count. */
  resumedAt: string | null
  /** Its hour limit came, and what was on hold then waits for the person. */
  closedAt: string | null
  /** The person was told, before its hour, of what was missing. */
  warnedAt: string | null
  /** They were told how its night went. */
  toldAt: string | null
}

/**
 * `waiting`: for its hour, or for its turn. `launching`: asked for, and nobody has answered yet that it began.
 * `launched`: it began. `left`: it went off the list. `missed`: its hour limit came and it had not begun, or it could not be started.
 * The last three are for good, except for what the person took off and puts back: to be scheduled again is a new row,
 * and the night keeps what it was.
 */
export type ItemState = 'waiting' | 'launching' | 'launched' | 'left' | 'missed'

/** What may keep a Spec from beginning, and whether the person puts it right or it comes back by itself. */
export const LACKS = {
  agent: 'person', signin: 'person', commands: 'person', repository: 'person', no_repository: 'person', base_branch: 'person', no_access: 'person', push: 'person',
  disk: 'person', own_limit: 'person', question: 'person', cloud: 'person',
  fetch: 'passes', network: 'passes', provider: 'passes', engine: 'passes', quota: 'passes', plan: 'passes', limit: 'passes', opening: 'passes',
} as const
export type LackCode = keyof typeof LACKS
/** Names and figures, never sentences: the words are of whoever shows it, in the language of the person. */
export interface Lack {
  code: LackCode
  /** Which one: an agent, a branch. */
  detail?: string
  repository?: string
  /** `commands`: how many. `disk`: the bytes that are left. */
  count?: number
  bytes?: number
  /** `own_limit`: the one that is used up. */
  minutes?: number
  usd?: number
  /** `plan`: what is left free of it, in percent. */
  free?: number
  /** `signin`: the order that signs in, as a terminal takes it. */
  command?: string
  /** `question`: it stopped for something only the person has, and its mission asks nothing. */
  only?: true
  /** Missing since. */
  since: string
  /** When it is back, if that is known. */
  until?: string
}
export type FoundLack = Omit<Lack, 'since'>

/**
 * Why it went off the list: there is nothing to begin any more. `started`: somebody launched it by hand. `removed`: the person took it off.
 * All the others are found by looking at it.
 */
export type LeftWhy = 'started' | 'delivered' | 'closed' | 'discarded' | 'deleted' | 'intent' | 'in_chain' | 'elsewhere' | 'project' | 'removed'
/**
 * Why it did not begin, or why it does not go on after its hour limit. `halted`: two in a row had stopped for the same.
 * `limit`: what all of them may spend. `refused`: it cannot be started as it is, and what was said. `checks`: the ones of the Spec before
 * it do not finish. `time`: the others took the night.
 */
export type MissedWhy = 'lacks' | 'halted' | 'limit' | 'refused' | 'asleep' | 'closed' | 'checks' | 'time'
export interface Reason {
  code: LeftWhy | MissedWhy
  /** `refused`: what was said. `elsewhere`: the computer. `checks`: the number of the Spec. `limit`: `fits` when it was only that one more did not fit. `halted`: `atOnce` when each had stopped for its own reason, but both as soon as they began. */
  detail?: string
  /** `lacks`: what was missing. */
  lack?: Lack
  /** `limit`: the one there was. */
  usd?: number
  /** `started`: when, and whether the person builds it with its agent. */
  at?: string
  live?: true
  /** `asleep`, `closed`: from when to when. */
  from?: string
  to?: string
  /** `removed`: it had not begun, and why. */
  was?: MissedWhy
}

/** What was left of a Spec when it was last seen: it is told even when nothing of it can be read any more. */
export interface LastSeen { id: number; title: string; standing: string }

export interface ScheduleItem {
  id: string
  groupId: string
  projectId: string
  /** What its project and it were called when they were last seen: one that is gone is still told by its name. */
  projectName: string
  title: string
  what: Scheduled
  position: number
  engine: ScheduledEngine | null
  state: ItemState
  /** `left`, `missed`, or on hold since its hour limit: why. */
  reason: Reason | null
  /** What keeps it from beginning, as it was found when it was last looked at. Empty: nothing. */
  lacks: Lack[]
  lookedAt: string | null
  /** Times that it could not be started, and when one more is worth a try. */
  tries: number
  nextTryAt: string | null
  addedAt: string
  /** When it was asked for, and when it began. */
  launchingAt: string | null
  launchedAt: string | null
  /** It was on hold when the hour limit of its group came: it waits for the person since. */
  heldAt: string | null
  /** Nothing of it is of its group any more: it ended, it left, its hour passed, or the person took it up. */
  endedAt: string | null
  /** One for a Spec; for a chain, all that count, in order. */
  specs: LastSeen[]
}
export interface Schedule { groups: readonly ScheduleGroup[]; items: readonly ScheduleItem[] }

export type ScheduleErrorCode = 'bad-hour' | 'bad-end' | 'unreadable' | 'bad-zone' | 'bad-limit' | 'nothing-chosen' | 'too-many' | 'not-ready' | 'unknown-group' | 'unknown-item' | 'already-begun' | 'over' | 'changed'
/** Why something asked of the schedule is not done. `about`: the ones it is about, and why each. */
export class ScheduleError extends Error {
  constructor(readonly code: ScheduleErrorCode, message: string, readonly about?: ReadonlyArray<{ projectId: string; what: Scheduled; why: string }>) { super(message); this.name = 'ScheduleError' }
}

export const iso = (at: number): string => new Date(at).toISOString()
/** What a row is about, among all the projects. */
export const keyOf = ({ projectId, what }: Pick<ScheduleItem, 'projectId' | 'what'>): string => `${projectId}/${'spec' in what ? what.spec : what.chain}`
export const isSame = (a: Scheduled, b: Scheduled): boolean => 'spec' in a ? 'spec' in b && a.spec === b.spec : 'chain' in b && a.chain === b.chain
/** It has not begun, and it has its place in the list. */
export const isOnTheList = (item: Pick<ScheduleItem, 'state'>): boolean => item.state === 'waiting' || item.state === 'launching'
/** It began, and its group still has a say in it: its hour limit, and what all of them may spend. */
export const isUnderWay = (item: Pick<ScheduleItem, 'state' | 'endedAt'>): boolean => item.state === 'launched' && !item.endedAt
/** Its hour limit came while it was on hold, and it waits for the person, whatever hours it was given since. */
export const isHeld = (item: Pick<ScheduleItem, 'state' | 'endedAt' | 'heldAt'>): boolean => isUnderWay(item) && !!item.heldAt
const isOfThe = (item: Pick<ScheduleItem, 'projectId' | 'what'>, other: Pick<ScheduleItem, 'projectId' | 'what'>): boolean => item.projectId === other.projectId && isSame(item.what, other.what)
/** The row where a Spec was left on hold, for one that has an hour again: it began there, and what waits for it is to go on. */
export const heldRowOf = (item: Pick<ScheduleItem, 'projectId' | 'what'>, items: readonly ScheduleItem[]): ScheduleItem | undefined => items.find(other => isHeld(other) && isOfThe(other, item))
/** The row that has the place of a Spec in some list. */
export const placeOf = (item: Pick<ScheduleItem, 'projectId' | 'what'>, items: readonly ScheduleItem[]): ScheduleItem | undefined => items.find(other => isOnTheList(other) && isOfThe(other, item))
/** Nothing was given an hour after it for the same Spec: what became of it is the last that is known. */
export const isLastOf = (item: ScheduleItem, items: readonly ScheduleItem[]): boolean => !items.some(other => other.id !== item.id && isOfThe(other, item) && other.addedAt > item.addedAt && other.reason?.code !== 'removed')
export const byPosition = (a: Pick<ScheduleItem, 'position' | 'addedAt'>, b: Pick<ScheduleItem, 'position' | 'addedAt'>): number => a.position - b.position || a.addedAt.localeCompare(b.addedAt)
export const isForPerson = ({ code }: Pick<Lack, 'code'>): boolean => LACKS[code] === 'person'
export const needsPerson = (item: Pick<ScheduleItem, 'lacks'>): boolean => item.lacks.some(isForPerson)
export const itemsOf = ({ items }: Pick<Schedule, 'items'>, groupId: string): ScheduleItem[] => items.filter(item => item.groupId === groupId).sort(byPosition)

// ── The moves ──────────────────────────────────────────────────────────────────────────────

/** Each move says from where it may be made. Any other is a mistake of whoever makes it, and nothing is written. */
function move(item: ScheduleItem, from: readonly ItemState[], to: ItemState, change: Partial<ScheduleItem>): ScheduleItem {
  if (!from.includes(item.state)) throw new Error(`What is scheduled does not go from ${item.state} to ${to} so.`)
  return { ...item, state: to, ...change }
}

const MINUTE = 60_000
/** After each time that it could not be started, how long until the next one; the last one repeats. */
const TRY_AFTER = [1, 2, 5, 10, 15, 30].map(minutes => minutes * MINUTE)
/** How long until it is asked for again when what it needs passes by itself: often, or the night would lose what is left of the wait. */
export const ASK_AGAIN = 5 * MINUTE

/** Written before anything is asked for: whoever finds it so knows that it may have begun. */
export const asked = (item: ScheduleItem, at: string): ScheduleItem => move(item, ['waiting'], 'launching', { launchingAt: at })
/** It began. One that was put back because nobody answered may be found so later: it is the same one. */
export const began = (item: ScheduleItem, at: string): ScheduleItem => move(item, ['launching', 'waiting'], 'launched', { launchingAt: item.launchingAt ?? at, launchedAt: at, lacks: [], tries: 0, nextTryAt: null })
/** Specrails could not start it, or nobody answered: it waits again, and longer each time. */
export function putBack(item: ScheduleItem, at: string): ScheduleItem {
  const next = iso(Date.parse(at) + TRY_AFTER[Math.min(item.tries, TRY_AFTER.length - 1)]!)
  return move(item, ['launching'], 'waiting', { launchingAt: null, tries: item.tries + 1, nextTryAt: next, lacks: [] })
}
/** It did not begin, and nothing failed: what it needs is not there now, a spending limit is used up, or Specrails closed before asking. None counts as a try. `after`: how long until it is asked for again. */
export const putOff = (item: ScheduleItem, at: string, lack?: FoundLack, after?: number): ScheduleItem => move(item, ['launching'], 'waiting', { launchingAt: null, ...(after ? { nextTryAt: iso(Date.parse(at) + after) } : {}), ...(lack ? { lacks: [{ ...lack, since: at }] } : {}) })
export const left = (item: ScheduleItem, at: string, reason: Reason & { code: LeftWhy }): ScheduleItem => move(item, ['waiting', 'launching'], 'left', { endedAt: at, reason, lacks: [] })
export const missed = (item: ScheduleItem, at: string, reason: Reason & { code: MissedWhy }): ScheduleItem => move(item, ['waiting', 'launching'], 'missed', { endedAt: at, reason })
/** The person took it off. What had not begun is no longer told as such. */
export const removed = (item: ScheduleItem, at: string): ScheduleItem => move(item, ['waiting', 'missed'], 'left', { endedAt: at, lacks: [], reason: item.state === 'missed' ? { ...item.reason!, code: 'removed', was: item.reason!.code as MissedWhy } : { code: 'removed' } })
/** They took it off by mistake: it is as it was, and one that waits is looked at anew. */
export function restored(item: ScheduleItem): ScheduleItem {
  if (item.reason?.code !== 'removed') throw new Error('Only what the person took off is put back.')
  const { was, ...reason } = item.reason
  return was ? move(item, ['left'], 'missed', { reason: { ...reason, code: was } }) : move(item, ['left'], 'waiting', { endedAt: null, reason: null, lookedAt: null })
}

const launchedOne = (item: ScheduleItem): ScheduleItem => { if (item.state !== 'launched') throw new Error(`Only what was launched is held or ended, and this is ${item.state}.`); return item }
/** The hour limit came and it was on hold: it does not go on by itself. */
export const held = (item: ScheduleItem, at: string, reason: Reason & { code: MissedWhy }): ScheduleItem => ({ ...launchedOne(item), heldAt: at, reason })
/** What it waited for the person to do is done: it goes on, within what its group may spend. */
export const released = (item: ScheduleItem): ScheduleItem => ({ ...launchedOne(item), heldAt: null, reason: null })
/** Nothing of it goes on by itself any more, or the person took it up: its group has no say in it from here on. */
export const ended = (item: ScheduleItem, at: string): ScheduleItem => ({ ...launchedOne(item), heldAt: null, reason: null, endedAt: at })

/** The Spec is in a chain now, and a Spec of a chain waits with all that is left of it. */
export const joined = (item: ScheduleItem, chain: string, title: string): ScheduleItem => ({ ...item, what: { chain }, title, lacks: [], lookedAt: null })
/** What a look found. What was missing already keeps since when. */
export const looked = (item: ScheduleItem, at: string, found: readonly FoundLack[]): ScheduleItem =>
  ({ ...item, lookedAt: at, lacks: found.map(lack => ({ ...lack, since: item.lacks.find(({ code, repository }) => code === lack.code && repository === lack.repository)?.since ?? at })) })
