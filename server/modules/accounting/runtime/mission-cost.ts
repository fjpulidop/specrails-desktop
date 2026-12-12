import type { DbInstance } from '../../../db'
import { attributeTurnCost, countCompactions, fromMicros, replyLatencies, toMicros, type MeteredWindow } from '../domain/cost-attribution'
import { quantile } from './decision-times'
import { estimateCostUsd } from './pricing'

/**
 * Cost attribution of Core session turns: the write side (called by the
 * missions projection inside its transaction, so a replay of the journal
 * re-derives exactly the same rows) and the read model behind the mission /
 * Intent cost views and MCP v2 (`specrails_missions(cost)`, `intent_cost`).
 *
 * `agent_invocations` stays the provider-reported ledger and is never
 * rewritten here: the split lives beside it (desktop migration 47) and always
 * sums back to the reported figures. See `domain/cost-attribution.ts`.
 */

/** Core's usage block (agent-sessions `Usage`), structurally. */
export interface SessionUsage {
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  totalTokens: number | null
  costUsd: number | null
  costEstimated: boolean
  model: string | null
}

export interface SessionRef {
  conversationId: string
  coreSessionId: string
}

/** A provider-native sub-agent reported its usage: meter it once per journal seq. */
export function meterSubagentUsage(db: DbInstance, ref: SessionRef, report: { subagentId: string; usage: SessionUsage; seq: number }): void {
  const usage = report.usage
  const size = usage.totalTokens ?? ((usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0))
  db.prepare(`UPDATE agent_subagents SET metered_tokens = metered_tokens + ?, metered_calls = metered_calls + 1, meter_seq = ?
    WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ? AND (meter_seq IS NULL OR meter_seq < ?)`)
    .run(Math.max(0, Math.round(size)), report.seq, ref.conversationId, report.subagentId, ref.coreSessionId, report.seq)
}

/** The plan step in progress when a sub-agent was launched (first launch only). */
export function recordSubagentPlanStep(db: DbInstance, ref: SessionRef, subagentId: string, step: { title: string | null; step: string } | null): void {
  if (!step) return
  db.prepare('UPDATE agent_subagents SET plan_title = ?, plan_step = ? WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ? AND plan_step IS NULL')
    .run(step.title, step.step, ref.conversationId, subagentId, ref.coreSessionId)
}

export interface ClosedTurn {
  turnId: string
  seq: number
  origin: string
  status: string
  /** Session driver (provider id); null when unknown. */
  provider: string | null
  /** The conversation's model when the usage does not name one. */
  fallbackModel: string | null
  usage: SessionUsage
  context: { usedTokens: number | null; windowTokens: number | null; compacted?: boolean } | null
  /** Main-thread provider requests observed in this turn; null when not observed from its start. */
  apiCalls: number | null
  startedAt: string
  completedAt: string
  /** Ledger row of the turn when its id is known (background turns). */
  invocationId: string | null
}

/**
 * Record a closed Core turn and split its reported cost with the sub-agents
 * metered since the session's previous priced turn. Idempotent per turn: a
 * replayed turn only advances the meters again (they are rebuilt with it).
 */
export function recordTurnCost(db: DbInstance, ref: SessionRef, turn: ClosedTurn): void {
  const existing = db.prepare('SELECT reported_micros FROM agent_turn_costs WHERE conversation_id = ? AND core_session_id = ? AND turn_id = ?')
    .get(ref.conversationId, ref.coreSessionId, turn.turnId) as { reported_micros: number | null } | undefined
  const windows = db.prepare(`SELECT subagent_id AS subagentId, metered_tokens - settled_tokens AS tokens, metered_calls - settled_calls AS calls
    FROM agent_subagents WHERE conversation_id = ? AND core_session_id = ? AND metered_calls > settled_calls ORDER BY started_at, subagent_id`)
    .all(ref.conversationId, ref.coreSessionId) as MeteredWindow[]
  const settle = () => db.prepare('UPDATE agent_subagents SET settled_tokens = metered_tokens, settled_calls = metered_calls WHERE conversation_id = ? AND core_session_id = ? AND metered_calls > settled_calls')
    .run(ref.conversationId, ref.coreSessionId)
  if (existing) {
    // A replay: the shares are already recorded; only an unpriced turn leaves the window open.
    if (existing.reported_micros !== null) settle()
    return
  }
  const usage = turn.usage
  const model = usage.model ?? turn.fallbackModel
  const tokens = {
    ...(usage.inputTokens !== null ? { tokens_in: usage.inputTokens } : {}),
    ...(usage.outputTokens !== null ? { tokens_out: usage.outputTokens } : {}),
    ...(usage.cacheReadTokens !== null ? { tokens_cache_read: usage.cacheReadTokens } : {}),
    ...(usage.cacheWriteTokens !== null ? { tokens_cache_create: usage.cacheWriteTokens } : {}),
  }
  const ownCeilingUsd = turn.provider ? estimateCostUsd(turn.provider, model, tokens, { cacheWrites: 'longest-ttl' }) : null
  const attribution = attributeTurnCost({ reportedCostUsd: usage.costUsd, costEstimated: usage.costEstimated, ownCeilingUsd, windows })
  const carved = attribution.shares.reduce((sum, share) => sum + share.micros, 0)
  db.prepare(`INSERT INTO agent_turn_costs (conversation_id, core_session_id, turn_id, seq, origin, status, outcome, provider, model, started_at, completed_at,
      reported_micros, cost_estimated, own_micros, subagent_micros, own_ceiling_micros, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create,
      api_calls, context_tokens, context_window, compacted, invocation_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    ref.conversationId, ref.coreSessionId, turn.turnId, turn.seq, turn.origin, turn.status, attribution.outcome, turn.provider, model,
    turn.startedAt, turn.completedAt, attribution.reportedMicros, usage.costEstimated ? 1 : 0, attribution.ownMicros, carved,
    ownCeilingUsd === null ? null : toMicros(ownCeilingUsd), usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens,
    turn.apiCalls, turn.context?.usedTokens ?? null, turn.context?.windowTokens ?? null,
    turn.context?.compacted === undefined || turn.context === null ? null : turn.context.compacted ? 1 : 0, turn.invocationId,
  )
  const share = db.prepare(`INSERT OR IGNORE INTO agent_subagent_costs (conversation_id, core_session_id, subagent_id, source, micros, estimated, tokens, calls, provider, model, at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`)
  for (const entry of attribution.shares) {
    share.run(ref.conversationId, ref.coreSessionId, entry.subagentId, turn.turnId, entry.micros, entry.tokens, entry.calls, turn.provider, model, turn.completedAt)
  }
  if (attribution.settlesWindow) settle()
}

/** A delegated sub-agent's own provider-billed usage (billed on top of its parent's turns). */
export function recordBilledSubagentUsage(db: DbInstance, ref: SessionRef, billed: { subagentId: string; seq: number; provider: string; model: string | null; costUsd: number | null; estimated: boolean; tokens: number | null; at: string }): void {
  db.prepare(`INSERT OR IGNORE INTO agent_subagent_costs (conversation_id, core_session_id, subagent_id, source, micros, estimated, tokens, calls, provider, model, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
    .run(ref.conversationId, ref.coreSessionId, billed.subagentId, `billed:${billed.seq}`, billed.costUsd === null ? null : toMicros(billed.costUsd), billed.estimated ? 1 : 0, billed.tokens, billed.provider, billed.model, billed.at)
}

/**
 * Run the attribution beside a projection write: accounting observes and must
 * never fail the projection. A failure rolls back only its own writes (a
 * savepoint inside the projection's transaction).
 */
export function attributeSafely(db: DbInstance, label: string, write: () => void): void {
  try {
    db.transaction(write)()
  } catch (error) {
    console.warn(`[cost-attribution] ${label} not recorded: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// ─── Read model ───────────────────────────────────────────────────────────────

export interface CostScope {
  conversationId: string
  /** Only this Intent's Core sessions (`flow:<id>` and its renewals); absent: the whole mission. */
  flowId?: string | null
  /** Inclusive ISO window for messages and plans (the Intent's life); absent: unbounded. */
  from?: string | null
  to?: string | null
}

export interface SubagentCost {
  subagentId: string
  coreSessionId: string
  parentId: string | null
  description: string
  agentType: string | null
  kind: string
  phase: string
  planTitle: string | null
  planStep: string | null
  costUsd: number | null
  /** True when any part is a carved estimate (not billed to this sub-agent by the provider). */
  estimated: boolean
  /** Tokens it reported (sum of request sizes); an estimate of what it processed. */
  tokens: number
  calls: number
  delegated: { provider: string; model: string | null } | null
}

export interface PlanStepCost {
  title: string | null
  /** null: sub-agents launched while no plan step was in progress. */
  step: string | null
  costUsd: number
  estimated: boolean
  subagents: number
}

export interface TurnCost {
  turnId: string
  coreSessionId: string
  origin: string
  status: string
  startedAt: string
  completedAt: string
  durationMs: number
  /** Provider-reported cost of the turn (includes its sub-agents' spend); null when unreported. */
  reportedUsd: number | null
  /** What the turn itself spent: reported − its sub-agents' shares. */
  ownUsd: number | null
  subagentsUsd: number
  /** `ownUsd` is an estimate (a share was carved out, or the cost itself was estimated). */
  estimated: boolean
  invocationId: string | null
}

export interface CostMetrics {
  /** Main-thread provider requests counted (turns observed from their start). */
  apiCalls: number | null
  /** (input + cache read + cache write) / requests over those turns; null when no request was counted. */
  avgContextTokensPerCall: number | null
  compactions: { count: number; reported: number; detected: number; estimated: boolean }
  completedPlanSteps: number
  /** Billed cost / completed plan steps; null without a completed step. */
  costPerCompletedStepUsd: number | null
  replyLatency: { samples: number; medianMs: number | null; p90Ms: number | null }
}

export interface CostBreakdown {
  breakdown: {
    /** Totals of the attributed turns (Core session turns recorded since cost attribution). */
    attributed: { turns: number; reportedUsd: number; ownUsd: number; subagentsUsd: number; billedSubagentsUsd: number; estimated: boolean }
    subagents: SubagentCost[]
    planSteps: PlanStepCost[]
    /** Newest last, at most 200. */
    turns: TurnCost[]
  }
  metrics: CostMetrics
}

const MAX_TURNS = 200

function sessionClause(scope: CostScope, column = 'core_session_id'): { sql: string; args: string[] } {
  if (!scope.flowId) return { sql: '', args: [] }
  return { sql: ` AND (${column} = ? OR ${column} LIKE ?)`, args: [`flow:${scope.flowId}`, `flow:${scope.flowId}:%`] }
}

/** SQLite `datetime('now')` stamps (agent_messages) compare with ISO bounds only once normalised. */
function messageWindow(scope: CostScope): { sql: string; args: string[] } {
  const parts: string[] = [], args: string[] = []
  if (scope.from) { parts.push('created_at >= datetime(?)'); args.push(scope.from) }
  if (scope.to) { parts.push('created_at <= datetime(?)'); args.push(scope.to) }
  return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', args }
}

const sqliteMs = (stamp: string): number => Date.parse(stamp.includes('T') ? stamp : `${stamp.replace(' ', 'T')}Z`)

interface TurnRow {
  turn_id: string; core_session_id: string; origin: string; status: string; started_at: string; completed_at: string
  reported_micros: number | null; cost_estimated: number; own_micros: number | null; subagent_micros: number
  tokens_in: number | null; tokens_cache_read: number | null; tokens_cache_create: number | null
  api_calls: number | null; context_tokens: number | null; compacted: number | null; invocation_id: string | null; outcome: string
}

interface LedgerRow { id: string; total_cost_usd: number | null; finished_at: string | null }

const turnKey = (row: Pick<TurnRow, 'turn_id' | 'core_session_id'>): string => `${row.core_session_id}\u0000${row.turn_id}`

/** Ledger rows of user turns carry random ids: pair each turn with the row reporting the same cost nearest in time. */
function linkInvocations(turns: TurnRow[], ledger: LedgerRow[]): Map<string, string> {
  const links = new Map<string, string>()
  const taken = new Set(turns.map((turn) => turn.invocation_id).filter((id): id is string => !!id))
  for (const turn of turns) {
    if (turn.invocation_id) { links.set(turnKey(turn), turn.invocation_id); continue }
    if (turn.reported_micros === null) continue
    const done = Date.parse(turn.completed_at)
    let best: { id: string; distance: number } | null = null
    for (const row of ledger) {
      if (taken.has(row.id) || row.total_cost_usd === null || toMicros(row.total_cost_usd) !== turn.reported_micros || !row.finished_at) continue
      const distance = Math.abs(Date.parse(row.finished_at) - done)
      if (distance <= 6 * 3600_000 && (!best || distance < best.distance)) best = { id: row.id, distance }
    }
    if (best) { taken.add(best.id); links.set(turnKey(turn), best.id) }
  }
  return links
}

/** Completed steps across the plans the agent published in scope (each plan row's final state). */
function completedPlanSteps(db: DbInstance, scope: CostScope): number {
  const window = messageWindow(scope)
  const rows = db.prepare(`SELECT content FROM agent_messages WHERE conversation_id = ? AND role = 'system' AND content LIKE '{"kind":"mission-plan"%'${window.sql}`)
    .all(scope.conversationId, ...window.args) as Array<{ content: string }>
  let count = 0
  for (const row of rows) {
    try {
      const plan = JSON.parse(row.content) as { steps?: Array<{ status?: unknown }> }
      count += (plan.steps ?? []).filter((step) => step?.status === 'completed').length
    } catch { /* not a plan row */ }
  }
  return count
}

function latency(db: DbInstance, scope: CostScope): CostMetrics['replyLatency'] {
  const window = messageWindow(scope)
  const rows = db.prepare(`SELECT role, turn_origin AS origin, created_at FROM agent_messages WHERE conversation_id = ? AND role IN ('user', 'assistant')${window.sql} ORDER BY created_at, rowid`)
    .all(scope.conversationId, ...window.args) as Array<{ role: string; origin: string | null; created_at: string }>
  const samples = replyLatencies(rows.map((row) => ({ role: row.role, origin: row.origin, atMs: sqliteMs(row.created_at) }))).sort((a, b) => a - b)
  return { samples: samples.length, medianMs: quantile(samples, 0.5), p90Ms: quantile(samples, 0.9) }
}

/**
 * The cost breakdown of a mission (all its Core sessions) or of one Intent
 * (`scope.flowId`): own turns vs sub-agents, by sub-agent, by plan step (the
 * step in progress when each sub-agent was launched) and per turn, plus the
 * efficiency metrics. `billedUsd` is the scope's provider-billed total from the
 * ledger, used for the cost per completed plan step. Index-backed reads only.
 */
export function costBreakdown(db: DbInstance, scope: CostScope, billedUsd: number): CostBreakdown {
  const sessions = sessionClause(scope)
  const turnRows = db.prepare(`SELECT turn_id, core_session_id, origin, status, started_at, completed_at, reported_micros, cost_estimated, own_micros, subagent_micros,
      tokens_in, tokens_cache_read, tokens_cache_create, api_calls, context_tokens, compacted, invocation_id, outcome
    FROM agent_turn_costs WHERE conversation_id = ?${sessions.sql} ORDER BY completed_at, seq`).all(scope.conversationId, ...sessions.args) as TurnRow[]

  const ledger = db.prepare('SELECT id, total_cost_usd, finished_at FROM agent_invocations WHERE conversation_id = ? AND total_cost_usd_estimated = 0').all(scope.conversationId) as LedgerRow[]
  const links = linkInvocations(turnRows, ledger)

  const subagentSessions = sessionClause(scope, 's.core_session_id')
  const subagentRows = db.prepare(`SELECT s.subagent_id, s.core_session_id, s.parent_id, s.description, s.agent_type, s.kind, s.phase, s.plan_title, s.plan_step,
      s.delegated_driver, s.delegated_model, s.metered_tokens, s.metered_calls,
      SUM(c.micros) AS micros, MAX(c.estimated) AS estimated, COUNT(c.micros) AS priced, SUM(c.tokens) AS share_tokens, SUM(c.calls) AS share_calls,
      SUM(CASE WHEN c.estimated = 0 THEN c.micros ELSE 0 END) AS billed_micros
    FROM agent_subagents s
    LEFT JOIN agent_subagent_costs c ON c.conversation_id = s.conversation_id AND c.core_session_id = s.core_session_id AND c.subagent_id = s.subagent_id
    WHERE s.conversation_id = ?${subagentSessions.sql} AND (c.subagent_id IS NOT NULL OR s.metered_calls > 0)
    GROUP BY s.conversation_id, s.core_session_id, s.subagent_id`).all(scope.conversationId, ...subagentSessions.args) as Array<Record<string, unknown>>

  const subagents: SubagentCost[] = subagentRows.map((row) => {
    const priced = Number(row.priced ?? 0) > 0
    const delegated = row.delegated_driver ? { provider: String(row.delegated_driver), model: (row.delegated_model as string | null) ?? null } : null
    return {
      subagentId: String(row.subagent_id),
      coreSessionId: String(row.core_session_id),
      parentId: (row.parent_id as string | null) ?? null,
      description: String(row.description ?? ''),
      agentType: (row.agent_type as string | null) ?? null,
      kind: String(row.kind),
      phase: String(row.phase),
      planTitle: (row.plan_title as string | null) ?? null,
      planStep: (row.plan_step as string | null) ?? null,
      costUsd: priced ? fromMicros(Number(row.micros ?? 0)) : null,
      estimated: Number(row.estimated ?? 0) === 1,
      tokens: Number(delegated ? row.share_tokens ?? 0 : row.metered_tokens ?? 0),
      calls: Number(delegated ? row.share_calls ?? 0 : row.metered_calls ?? 0),
      delegated,
    }
  }).sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.subagentId.localeCompare(b.subagentId))

  const steps = new Map<string, PlanStepCost>()
  for (const subagent of subagents) {
    if (subagent.costUsd === null) continue
    const key = JSON.stringify([subagent.planTitle, subagent.planStep])
    const entry = steps.get(key) ?? { title: subagent.planTitle, step: subagent.planStep, costUsd: 0, estimated: false, subagents: 0 }
    entry.costUsd += subagent.costUsd
    entry.estimated ||= subagent.estimated
    entry.subagents += 1
    steps.set(key, entry)
  }
  const planSteps = [...steps.values()].sort((a, b) => b.costUsd - a.costUsd)

  const turns: TurnCost[] = turnRows.map((row) => ({
    turnId: row.turn_id,
    coreSessionId: row.core_session_id,
    origin: row.origin,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: Math.max(0, Date.parse(row.completed_at) - Date.parse(row.started_at)),
    reportedUsd: row.reported_micros === null ? null : fromMicros(row.reported_micros),
    ownUsd: row.own_micros === null ? null : fromMicros(row.own_micros),
    subagentsUsd: fromMicros(row.subagent_micros),
    estimated: row.cost_estimated === 1 || row.subagent_micros > 0,
    invocationId: links.get(turnKey(row)) ?? null,
  }))

  const reportedMicros = turnRows.reduce((sum, row) => sum + (row.reported_micros ?? 0), 0)
  const ownMicros = turnRows.reduce((sum, row) => sum + (row.own_micros ?? 0), 0)
  const carvedMicros = turnRows.reduce((sum, row) => sum + row.subagent_micros, 0)
  const billedSubagentsMicros = subagentRows.reduce((sum, row) => sum + Number(row.billed_micros ?? 0), 0)

  // Requests of turns that reported their prompt tokens (a stopped turn reports none).
  const counted = turnRows.filter((row) => row.api_calls !== null && row.api_calls > 0 && (row.tokens_in !== null || row.tokens_cache_read !== null || row.tokens_cache_create !== null))
  const apiCalls = counted.length ? counted.reduce((sum, row) => sum + row.api_calls!, 0) : null
  const contextTokens = counted.reduce((sum, row) => sum + (row.tokens_in ?? 0) + (row.tokens_cache_read ?? 0) + (row.tokens_cache_create ?? 0), 0)
  const compactions = countCompactions(turnRows.map((row) => ({ coreSessionId: row.core_session_id, contextTokens: row.context_tokens, compacted: row.compacted === null ? null : row.compacted === 1 })))
  const completed = completedPlanSteps(db, scope)

  return {
    breakdown: {
      attributed: {
        turns: turnRows.length,
        reportedUsd: fromMicros(reportedMicros),
        ownUsd: fromMicros(ownMicros),
        subagentsUsd: fromMicros(carvedMicros),
        billedSubagentsUsd: fromMicros(billedSubagentsMicros),
        estimated: carvedMicros > 0 || turnRows.some((row) => row.cost_estimated === 1),
      },
      subagents,
      planSteps,
      turns: turns.slice(-MAX_TURNS),
    },
    metrics: {
      apiCalls,
      avgContextTokensPerCall: apiCalls ? Math.round(contextTokens / apiCalls) : null,
      compactions: { count: compactions.reported + compactions.detected, reported: compactions.reported, detected: compactions.detected, estimated: compactions.detected > 0 },
      completedPlanSteps: completed,
      costPerCompletedStepUsd: completed > 0 && billedUsd > 0 ? billedUsd / completed : null,
      replyLatency: latency(db, scope),
    },
  }
}

/** Provider-billed total of a whole mission (every surface of the conversation), from the ledger. */
export function missionBilled(db: DbInstance, conversationId: string): { costUsd: number; turns: number; unpricedTurns: number } {
  return db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 0 AND total_cost_usd IS NOT NULL THEN total_cost_usd ELSE 0 END), 0) AS costUsd,
      COUNT(*) AS turns,
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 1 OR total_cost_usd IS NULL THEN 1 ELSE 0 END), 0) AS unpricedTurns
    FROM agent_invocations WHERE conversation_id = ?`).get(conversationId) as { costUsd: number; turns: number; unpricedTurns: number }
}

/** The whole mission's cost view: its billed total and the breakdown of every Core session. */
export function missionCost(db: DbInstance, conversationId: string): { conversationId: string; costUsd: number; turns: number; unpricedTurns: number } & CostBreakdown {
  const billed = missionBilled(db, conversationId)
  return { conversationId, ...billed, ...costBreakdown(db, { conversationId }, billed.costUsd) }
}
