/**
 * The rails as the person sees them: one row per Spec that is built with nobody
 * present, saying where it stands, how long it has worked, what it has spent and
 * the last thing the supervisor did for it. Reading only: nothing here moves a rail.
 */
import type { ToldOfSpec } from '../../specs/domain/spec-ownership'
import { totalProgress, type SpecProgress, type TotalProgress } from '../../specs/domain/spec-progress'
import { activeCriteria, unprovenCriteria, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { specRules } from '../../specs/runtime/spec-records'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { proofsNotAccepted, type BuildEnv } from './build-service'
import type { EngineWait, WaitReason } from '../domain/engine-wait'
import { deliveredPullRequests, isRail, lookedAfter, readRailState, WAITS, type ConversationFacts, type RailLogLine, type RailState } from './rail-supervisor'

/** Where a rail stands, in the order a person cares: what needs them first, what is over last. */
export type RailStanding = 'stopped' | 'working' | 'delivering' | 'paused-quota' | 'paused-network' | 'paused-provider' | 'paused-signin' | 'paused-engine' | 'paused-limit' | 'paused-hour' | 'queued' | 'watching-ci' | 'delivered'
const RAIL_STANDINGS: readonly RailStanding[] = ['stopped', 'paused-hour', 'working', 'delivering', 'paused-signin', 'paused-engine', 'paused-quota', 'paused-network', 'paused-provider', 'paused-limit', 'queued', 'watching-ci', 'delivered']

export type ConversationFactsReader = (conversationId: string, since: string) => ConversationFacts | undefined

/** What a Spec has used since it was saved: the agent's own time and turns, and everything spent for it. */
interface SpecUsage {
  /** On the computer that has it, up to this moment: what the limits of the Spec count. */
  workedMs: number
  spentUsd: number | null
  turns: number
  turnLive: boolean
  held: ConversationFacts['held']
  wait?: SpecWait
  /** While its agent works: since when. */
  workingSince?: string
  /** The step of its plan the agent is on. */
  step?: SpecProgress['step']
  /** With what the other computers did in it. Absent: nobody else has worked on it. */
  total?: TotalProgress
}
/** Since when it waits for something that passes, when it is tried again, and what was said. For what, `held` and its standing say. */
export interface SpecWait { since: string; /** Nothing while it is the person who has to sign in. */ next?: string; said?: string }
const waitOf = ({ why, since, next, said }: Pick<EngineWait, 'why' | 'since' | 'next' | 'said'>): SpecWait => ({ since, ...(why === 'signin' ? {} : { next }), ...(said ? { said } : {}) })
type Used = Pick<SpecRecord, 'conversationId' | 'savedAt' | 'createdAt'> & Partial<Pick<SpecRecord, 'state'>>
function usedHere(record: Used, facts: ConversationFactsReader | null): SpecUsage | undefined {
  const read = record.conversationId && facts ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
  const failing = read && read.held !== 'no' ? read.wait ?? read.own : undefined
  return read && { workedMs: read.workedMs, spentUsd: read.spentUsd, turns: read.turnsEnded, turnLive: read.turnLive, held: read.held, ...(failing ? { wait: waitOf(failing) } : {}), ...(read.workingSince ? { workingSince: read.workingSince } : {}), ...(read.step && (read.turnLive || record.state === 'building') ? { step: read.step } : {}) }
}
/** The hour limit of its list holds a rail, and not its engine. */
const ofEngine = (why: SpecProgress['why']): WaitReason | undefined => why === 'hour' ? undefined : why
function usedThere({ workedMs, spentUsd, turns, workingSince, held, why, step }: SpecProgress, now: number): SpecUsage {
  return { workedMs: workedMs + (workingSince ? Math.max(0, now - Date.parse(workingSince)) : 0), spentUsd, turns, turnLive: !!workingSince, held: ofEngine(why) ?? held ?? 'no', ...(workingSince ? { workingSince } : {}), ...(step ? { step } : {}) }
}
/** `told`: what the other computers say of it (`SpecOwnership.told`). One of them may have it: then how it goes is what that one says. */
export function specUsage(record: Used, facts: ConversationFactsReader | null, { there, others }: ToldOfSpec = {}, now: number = Date.now()): SpecUsage | undefined {
  const own = there === undefined ? usedHere(record, facts) : there ? usedThere(there, now) : undefined
  if (!others) return own
  const used = own ?? { workedMs: 0, spentUsd: null, turns: 0, turnLive: false, held: 'no' as const }
  return { ...used, total: totalProgress([used, others]) }
}

/**
 * How the build of a Spec goes on this computer, as the others are told it. It says since when its agent works and never
 * for how long: nothing in it changes with the clock. What it waits for and its step are of a Spec that is not over.
 */
export function specProgress(record: Pick<SpecRecord, 'conversationId' | 'savedAt' | 'createdAt' | 'state' | 'mode'>, facts: ConversationFactsReader | null, now: { delivering: boolean; limitSpent: () => boolean; /** What its finished work waits for to go out. */ deliver?: RailState['deliver']; /** What the list it was scheduled in holds it for. */ hold?: 'hour' | 'limit' | 'plan' | null }): SpecProgress | null {
  const read = record.conversationId && facts ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
  if (!read) return null
  const { workingSince, step } = read, held = (!workingSince && now.deliver?.why) || (read.held === 'no' && now.hold === 'plan' ? 'quota' : read.held), under = record.state === 'building' || (record.state === 'delivered' && !!workingSince)
  return {
    workedMs: read.endedMs ?? read.workedMs, spentUsd: read.spentUsd, turns: read.turnsEnded,
    ...(workingSince ? { workingSince } : {}), ...(under && held !== 'no' ? held === 'quota' || held === 'network' ? { held } : { held: 'network' as const, why: held } : {}), ...(now.delivering ? { delivering: true as const } : {}),
    // A live build goes on: the person is there.
    ...(under && record.mode === 'alone' && !workingSince && (now.hold === 'hour' || now.hold === 'limit' || now.limitSpent()) ? { limitSpent: true as const, ...(now.hold === 'hour' ? { why: 'hour' as const } : {}) } : {}), ...(under && step ? { step } : {}),
  }
}

export const onRail = (record: Pick<SpecRecord, 'mode' | 'state'>): boolean => record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered' || record.state === 'stopped')

/**
 * Where a rail stands. `delivering`: its delivery is running right now. `limitSpent`: a spending limit of
 * the project or the app is used up, so the supervisor gives the rail nothing new until it resets.
 */
export function railStanding(record: Pick<SpecRecord, 'state' | 'delivery'>, rail: (Pick<RailState, 'started' | 'finished'> & Partial<Pick<RailState, 'waiting' | 'deliver'>>) | undefined, usage: Pick<SpecUsage, 'turnLive' | 'held'> | undefined, delivering: boolean, limitSpent = false): RailStanding {
  if (record.state === 'stopped') return 'stopped'
  if (delivering) return 'delivering'
  const isDelivered = record.state === 'delivered', isLive = !!usage?.turnLive, waiting = isLive ? undefined : rail?.waiting
  // With no pull request there are no checks to watch: only the supervisor is left to write that it is over.
  const toWatch = deliveredPullRequests(record).length ? 'watching-ci' : 'delivered'
  // What is over is over, whatever its engine waits for.
  if (isDelivered && rail?.finished) return 'delivered'
  // Finished, and what its delivery needs is not there now: whatever its engine waits for, nothing is left to do in it but to go out.
  if (rail?.deliver && !isLive) return waiting === 'limit' ? 'paused-limit' : waiting === 'plan' ? 'paused-quota' : `paused-${rail.deliver.why}`
  // What is delivered needs its engine only for what its checks ask for, and its rail says then that it waits for it.
  if (isDelivered && !isLive && (waiting ?? 'ci') === 'ci') return toWatch
  // What its list holds it for, as the last look at the rails left it: whatever its engine says, it is the person who has to say something.
  if (waiting === 'hour') return 'paused-hour'
  if (waiting === 'plan') return 'paused-quota'
  // Without what its mission says now, what the rail itself wrote.
  const held = usage ? usage.held : waiting && waiting !== 'queue' && waiting !== 'ci' ? waiting as WaitReason | 'limit' : 'no'
  if (held !== 'no') return `paused-${held}`
  if (waiting === 'limit' || (limitSpent && !isLive)) return 'paused-limit'
  if (isDelivered) return isLive ? 'working' : toWatch
  return rail?.started && waiting !== 'queue' ? 'working' : 'queued'
}
/** The same of a rail that another computer has, as that one says. One that is not seen any more neither works nor follows its pull request: it waits for its connection. */
export function railStandingThere(record: Pick<SpecRecord, 'state' | 'delivery'>, rail: Pick<RailState, 'started' | 'finished'> | undefined, { there, gone }: ToldOfSpec): RailStanding {
  // It waits for what that one says now, also what is delivered. What a delivery waited for here says nothing of the one that goes out there.
  const held = there?.why ?? there?.held, state = { started: false, ...rail, deliver: undefined, ...(held ? { waiting: held } : {}) }
  const standing = railStanding(record, state, there ? { turnLive: !!there.workingSince, held: ofEngine(there.why) ?? there.held ?? 'no' } : undefined, !!there?.delivering, !!there?.limitSpent)
  return gone && (standing === 'working' || standing === 'watching-ci') ? 'paused-network' : standing
}

/**
 * What the mission of a Spec shows of its last wait: one row for all of it, whatever it tries meanwhile, that says afterwards that
 * it is over: it goes on, it stopped, or the person took it up. Kept under `key`, so that the same row is written again. Null when
 * it has not waited, or its start was taken back: the mission it has then is not the one that waited.
 */
export function railWaitRow(record: SpecRecord, { log }: Pick<RailState, 'log'> = { log: [] }): { key: string; row: { kind: 'rail-wait'; v: 1; code: string; since: string; said?: string; isOver?: true } } | null {
  const isWait = log.map(({ code }) => WAITS.test(code)), end = isWait.lastIndexOf(true)
  if (end < 0 || !record.mode) return null
  const { at: since } = log[isWait.lastIndexOf(false, end) + 1]!, { code, detail } = log[end]!
  return { key: `rail-wait:${since}`, row: { kind: 'rail-wait', v: 1, code, since, ...(detail ? { said: detail } : {}), ...(end < log.length - 1 || !isRail(record) ? { isOver: true } : {}) } }
}

/** What a rail that is paused says besides its standing. What is finished waits for what its delivery needs; what a spending limit holds is not tried, nor what its list does not let go on. */
export const railWait = (rail: Pick<RailState, 'deliver'> & Partial<Pick<RailState, 'waiting'>> | undefined, usage: Pick<SpecUsage, 'turnLive' | 'wait'> | undefined): SpecWait | undefined =>
  usage?.turnLive ? usage.wait : rail?.deliver ? (rail.waiting === 'limit' || rail.waiting === 'plan' ? undefined : waitOf(rail.deliver)) : rail?.waiting === 'hour' || rail?.waiting === 'plan' ? undefined : usage?.wait
/** Where a rail stands and, only while it is paused, since when and until when: the same in Rails and in its chain. */
export function railNow(record: SpecRecord, rail: RailState | undefined, usage: SpecUsage | undefined, told: ToldOfSpec | undefined, delivering: boolean, limitSpent = false): Pick<RailRow, 'standing' | 'wait'> {
  if (told?.there !== undefined) return { standing: railStandingThere(record, rail, told) }
  const standing = railStanding(record, rail, usage, delivering, limitSpent), wait = standing.startsWith('paused-') ? railWait(rail, usage) : undefined
  return { standing, ...(wait ? { wait } : {}) }
}
/** What a Spec waits for, for whoever says that it is there now (`tryAgain`): an engine, or git. */
export function waitsFor(env: BuildEnv, record: SpecRecord, facts: ConversationFactsReader | null): string | undefined {
  const read = record.conversationId && facts ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
  return readRailState(env, record.id)?.deliver?.of ?? (read?.wait ?? read?.own)?.engine
}

/** How far a Spec is. One that another computer has, by what is proven there; any other, by what this one accepts. */
export function criteriaProven(env: BuildEnv, record: SpecRecord, told: ToldOfSpec | undefined): { total: number; proven: number } {
  const total = activeCriteria(record).length
  return { total, proven: total - unprovenCriteria(record, told?.there === undefined ? proofsNotAccepted(env, record) : []).length }
}

interface RailRow {
  id: number
  title: string
  standing: RailStanding
  conversationId?: string
  /** Only when it stopped: the rule that stopped it, and why. */
  stop?: SpecStop
  /** Up to this moment, on the computer that has it: what its limits count. While its agent works, since `workingSince`, it goes on growing. */
  workedMs: number
  workingSince?: string
  /** Null: the provider does not say what it costs. */
  spentUsd: number | null
  /** The limits of this Spec; null is no limit. */
  limit: { minutes: number | null; spendUsd: number | null }
  /** While it waits for something that passes. */
  wait?: SpecWait
  /** With what the other computers did in it. Absent: nobody else has worked on it. */
  total?: TotalProgress
  /** The step of its plan the agent is on. */
  step?: SpecProgress['step']
  criteria: { total: number; proven: number }
  /** The last thing the supervisor did. */
  last?: RailLogLine
  prUrl?: string
  updatedAt: string
}

interface RailViewDeps { facts: ConversationFactsReader | null; delivering: (id: number) => boolean; /** Why rails of this project wait: a spending limit is used up. */ limitSpent?: () => string | null }

function railRow(env: BuildEnv, record: SpecRecord, deps: RailViewDeps): RailRow {
  const told = env.ownership?.told?.(record.id), rail = readRailState(env, record.id), usage = specUsage(record, deps.facts, told), { workingSince, step, total } = usage ?? {}
  const last = rail?.log[rail.log.length - 1]
  const { budget } = specRules(env, record).rules
  return {
    id: record.id, title: record.title, ...railNow(record, rail, usage, told, deps.delivering(record.id), !!deps.limitSpent?.()), ...(record.conversationId ? { conversationId: record.conversationId } : {}),
    ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), workedMs: usage?.workedMs ?? 0, spentUsd: usage?.spentUsd ?? null, limit: { minutes: budget.minutes, spendUsd: budget.spendUsd },
    ...(workingSince ? { workingSince } : {}), ...(total ? { total } : {}), ...(step ? { step } : {}),
    criteria: criteriaProven(env, record, told),
    ...(last ? { last } : {}), ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}), updatedAt: record.updatedAt,
  }
}

/** Every rail of a project: what needs the person first, then what works, then what is over; the latest first within each. */
export function railRows(env: BuildEnv, deps: RailViewDeps): RailRow[] {
  return listSpecRecords(env.projectHome).filter(onRail).filter(lookedAfter(env)).map(record => railRow(env, record, deps))
    .sort((a, b) => RAIL_STANDINGS.indexOf(a.standing) - RAIL_STANDINGS.indexOf(b.standing) || b.updatedAt.localeCompare(a.updatedAt))
}
