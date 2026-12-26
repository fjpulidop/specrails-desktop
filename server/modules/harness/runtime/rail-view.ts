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
import { deliveredPullRequests, lookedAfter, readRailState, type ConversationFacts, type RailLogLine, type RailState } from './rail-supervisor'

/** Where a rail stands, in the order a person cares: what needs them first, what is over last. */
export type RailStanding = 'stopped' | 'working' | 'delivering' | 'paused-quota' | 'paused-network' | 'paused-limit' | 'queued' | 'watching-ci' | 'delivered'
const RAIL_STANDINGS: readonly RailStanding[] = ['stopped', 'working', 'delivering', 'paused-quota', 'paused-network', 'paused-limit', 'queued', 'watching-ci', 'delivered']

export type ConversationFactsReader = (conversationId: string, since: string) => ConversationFacts | undefined

/** What a Spec has used since it was saved: the agent's own time and turns, and everything spent for it. */
interface SpecUsage {
  /** On the computer that has it, up to this moment: what the limits of the Spec count. */
  workedMs: number
  spentUsd: number | null
  turns: number
  turnLive: boolean
  held: ConversationFacts['held']
  /** While its agent works: since when. */
  workingSince?: string
  /** The step of its plan the agent is on. */
  step?: SpecProgress['step']
  /** With what the other computers did in it. Absent: nobody else has worked on it. */
  total?: TotalProgress
}
type Used = Pick<SpecRecord, 'conversationId' | 'savedAt' | 'createdAt'> & Partial<Pick<SpecRecord, 'state'>>
function usedHere(record: Used, facts: ConversationFactsReader | null): SpecUsage | undefined {
  const read = record.conversationId && facts ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
  return read && { workedMs: read.workedMs, spentUsd: read.spentUsd, turns: read.turnsEnded, turnLive: read.turnLive, held: read.held, ...(read.workingSince ? { workingSince: read.workingSince } : {}), ...(read.step && (read.turnLive || record.state === 'building') ? { step: read.step } : {}) }
}
function usedThere({ workedMs, spentUsd, turns, workingSince, held, step }: SpecProgress, now: number): SpecUsage {
  return { workedMs: workedMs + (workingSince ? Math.max(0, now - Date.parse(workingSince)) : 0), spentUsd, turns, turnLive: !!workingSince, held: held ?? 'no', ...(workingSince ? { workingSince } : {}), ...(step ? { step } : {}) }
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
export function specProgress(record: Pick<SpecRecord, 'conversationId' | 'savedAt' | 'createdAt' | 'state' | 'mode'>, facts: ConversationFactsReader | null, now: { delivering: boolean; limitSpent: () => boolean }): SpecProgress | null {
  const read = record.conversationId && facts ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
  if (!read) return null
  const { workingSince, held, step } = read, under = record.state === 'building' || (record.state === 'delivered' && !!workingSince)
  return {
    workedMs: read.endedMs ?? read.workedMs, spentUsd: read.spentUsd, turns: read.turnsEnded,
    ...(workingSince ? { workingSince } : {}), ...(under && held !== 'no' ? { held } : {}), ...(now.delivering ? { delivering: true as const } : {}),
    // A live build goes on: the person is there.
    ...(under && record.mode === 'alone' && !workingSince && now.limitSpent() ? { limitSpent: true as const } : {}), ...(under && step ? { step } : {}),
  }
}

export const onRail = (record: Pick<SpecRecord, 'mode' | 'state'>): boolean => record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered' || record.state === 'stopped')

/**
 * Where a rail stands. `delivering`: its delivery is running right now. `limitSpent`: a spending limit of
 * the project or the app is used up, so the supervisor gives the rail nothing new until it resets.
 */
export function railStanding(record: Pick<SpecRecord, 'state' | 'delivery'>, rail: Pick<RailState, 'started' | 'finished'> | undefined, usage: Pick<SpecUsage, 'turnLive' | 'held'> | undefined, delivering: boolean, limitSpent = false): RailStanding {
  if (record.state === 'stopped') return 'stopped'
  if (delivering) return 'delivering'
  if (usage?.held === 'quota') return 'paused-quota'
  if (usage?.held === 'network') return 'paused-network'
  if (limitSpent && !usage?.turnLive && !rail?.finished) return 'paused-limit'
  // With no pull request there are no checks to watch: only the supervisor is left to write that it is over.
  if (record.state === 'delivered') return rail?.finished ? 'delivered' : usage?.turnLive ? 'working' : deliveredPullRequests(record).length ? 'watching-ci' : 'delivered'
  return rail?.started ? 'working' : 'queued'
}
/** The same of a rail that another computer has, as that one says. One that is not seen any more neither works nor follows its pull request: it waits for its connection. */
export function railStandingThere(record: Pick<SpecRecord, 'state' | 'delivery'>, rail: Pick<RailState, 'started' | 'finished'> | undefined, { there, gone }: ToldOfSpec): RailStanding {
  const standing = railStanding(record, rail, there ? { turnLive: !!there.workingSince, held: there.held ?? 'no' } : undefined, !!there?.delivering, !!there?.limitSpent)
  return gone && (standing === 'working' || standing === 'watching-ci') ? 'paused-network' : standing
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
    id: record.id, title: record.title, standing: told?.there !== undefined ? railStandingThere(record, rail, told) : railStanding(record, rail, usage, deps.delivering(record.id), !!deps.limitSpent?.()), ...(record.conversationId ? { conversationId: record.conversationId } : {}),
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
