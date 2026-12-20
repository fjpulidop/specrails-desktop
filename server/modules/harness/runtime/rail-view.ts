/**
 * The rails as the person sees them: one row per Spec that is built with nobody
 * present, saying where it stands, how long it has worked, what it has spent and
 * the last thing the supervisor did for it. Reading only: nothing here moves a rail.
 */
import { activeCriteria, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { specRules } from '../../specs/runtime/spec-records'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import type { BuildEnv } from './build-service'
import { readRailState, type ConversationFacts, type RailLogLine, type RailState } from './rail-supervisor'

/** Where a rail stands, in the order a person cares: what needs them first, what is over last. */
export type RailStanding = 'stopped' | 'working' | 'delivering' | 'paused-quota' | 'paused-network' | 'paused-limit' | 'queued' | 'watching-ci' | 'delivered'
const RAIL_STANDINGS: readonly RailStanding[] = ['stopped', 'working', 'delivering', 'paused-quota', 'paused-network', 'paused-limit', 'queued', 'watching-ci', 'delivered']

export type ConversationFactsReader = (conversationId: string, since: string) => ConversationFacts | undefined

/** What a Spec has used since it was saved: the agent's own time and turns, and everything spent for it. */
interface SpecUsage { workedMs: number; spentUsd: number | null; turns: number; turnLive: boolean; held: ConversationFacts['held'] }
export function specUsage(record: Pick<SpecRecord, 'conversationId' | 'savedAt' | 'createdAt'>, facts: ConversationFactsReader | null): SpecUsage | undefined {
  if (!record.conversationId || !facts) return undefined
  const read = facts(record.conversationId, record.savedAt ?? record.createdAt)
  return read ? { workedMs: read.workedMs, spentUsd: read.spentUsd, turns: read.turnsEnded, turnLive: read.turnLive, held: read.held } : undefined
}

export const onRail = (record: Pick<SpecRecord, 'mode' | 'state'>): boolean => record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered' || record.state === 'stopped')

/**
 * Where a rail stands. `delivering`: its delivery is running right now. `limitSpent`: a spending limit of
 * the project or the app is used up, so the supervisor gives the rail nothing new until it resets.
 */
export function railStanding(record: Pick<SpecRecord, 'state'>, rail: Pick<RailState, 'started' | 'finished'> | undefined, usage: Pick<SpecUsage, 'turnLive' | 'held'> | undefined, delivering: boolean, limitSpent = false): RailStanding {
  if (record.state === 'stopped') return 'stopped'
  if (delivering) return 'delivering'
  if (usage?.held === 'quota') return 'paused-quota'
  if (usage?.held === 'network') return 'paused-network'
  if (limitSpent && !usage?.turnLive && !rail?.finished) return 'paused-limit'
  if (record.state === 'delivered') return rail?.finished ? 'delivered' : usage?.turnLive ? 'working' : 'watching-ci'
  return rail?.started ? 'working' : 'queued'
}

interface RailRow {
  id: number
  title: string
  standing: RailStanding
  conversationId?: string
  /** Only when it stopped: the rule that stopped it, and why. */
  stop?: SpecStop
  workedMs: number
  /** Null: the provider does not say what it costs. */
  spentUsd: number | null
  /** The limits of this Spec; null is no limit. */
  limit: { minutes: number | null; spendUsd: number | null }
  criteria: { total: number; proven: number }
  /** The last thing the supervisor did. */
  last?: RailLogLine
  prUrl?: string
  updatedAt: string
}

interface RailViewDeps { facts: ConversationFactsReader | null; delivering: (id: number) => boolean; /** Why rails of this project wait: a spending limit is used up. */ limitSpent?: () => string | null }

function railRow(env: BuildEnv, record: SpecRecord, deps: RailViewDeps): RailRow {
  const rail = readRailState(env, record.id), usage = specUsage(record, deps.facts)
  const criteria = activeCriteria(record), last = rail?.log[rail.log.length - 1]
  const { budget } = specRules(env, record).rules
  return {
    id: record.id, title: record.title, standing: railStanding(record, rail, usage, deps.delivering(record.id), !!deps.limitSpent?.()), ...(record.conversationId ? { conversationId: record.conversationId } : {}),
    ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), workedMs: usage?.workedMs ?? 0, spentUsd: usage?.spentUsd ?? null, limit: { minutes: budget.minutes, spendUsd: budget.spendUsd },
    criteria: { total: criteria.length, proven: criteria.filter(criterion => record.proofs.some(proof => proof.criterionId === criterion.id)).length },
    ...(last ? { last } : {}), ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}), updatedAt: record.updatedAt,
  }
}

/** Every rail of a project: what needs the person first, then what works, then what is over; the latest first within each. */
export function railRows(env: BuildEnv, deps: RailViewDeps): RailRow[] {
  return listSpecRecords(env.projectHome).filter(onRail).map(record => railRow(env, record, deps))
    .sort((a, b) => RAIL_STANDINGS.indexOf(a.standing) - RAIL_STANDINGS.indexOf(b.standing) || b.updatedAt.localeCompare(a.updatedAt))
}
