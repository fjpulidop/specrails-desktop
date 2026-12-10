/**
 * Loop scorecard read model over one project's database. Reads each attempt's OWN facts:
 * its `loop_runs` row, its step events, its Core invocation windows (`loop_activity`) and its
 * recorded model invocations. A fork's row and events hold only what the fork did, so nothing
 * here can count a source run twice.
 */
import type { DbInstance } from '../../../db'
import {
  GROUP_DIMENSIONS, SCORECARD_VERSION, aggregateScorecards, attemptActiveMs, attemptResult, attemptScorecard, lineageSummary,
  type ActivityWindow, type AttemptFacts, type AttemptScorecard, type GroupDimension, type LineageAttempt, type LineageSummary, type NodeFacts,
  type RoleInvocation, type ScorecardGroup, type StepSpan,
} from '../domain'

const ATTEMPT_COLUMNS = `id, project_id, loop_id, loop_name, provider, model, reasoning_effort, lineage_id, attempt_number, fork_of,
  status, final_outcome, started_at, finished_at, held_ms, active_ms, active_since_ms, end_node_id, failure_code, failure_class, failure_actor, evidence_flags,
  CASE WHEN json_valid(runtime_metadata_json) THEN json_extract(runtime_metadata_json, '$.launchEffort') END AS launch_effort,
  CASE WHEN json_valid(run_request_json) THEN json_extract(run_request_json, '$.graph.config.experiments') END AS experiments`

interface AttemptRow {
  id: string; project_id: string; loop_id: string; loop_name: string | null; provider: string | null; model: string | null; reasoning_effort: string | null
  lineage_id: string | null; attempt_number: number | null; fork_of: string | null; status: string; final_outcome: string | null
  started_at: string; finished_at: string | null; held_ms: number | null; active_ms: number | null; active_since_ms: number | null
  end_node_id: string | null; failure_code: string | null; failure_class: string | null; failure_actor: string | null; evidence_flags: string | null
  /** JSON of the effort facts the run froze at launch (requested, applied, outcome); null when it recorded none. */
  launch_effort: string | null
  /** JSON list of the speed experiments frozen in the graph the run was launched with; null without any. */
  experiments: string | null
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.length > 0 ? value : null
const count = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const parse = (raw: string | null | undefined): unknown => { try { return raw ? JSON.parse(raw) : null } catch { return null } }

const EFFORT_LEVEL = /^[a-z][a-z0-9_-]{0,31}$/
// `default-applied` and `default-unconfirmed` were written while Desktop probed the provider itself; they are still read.
const EFFORT_OUTCOMES = ['none', 'explicit', 'default-preferred', 'default-not-forwarded', 'default-applied', 'default-unconfirmed']
/**
 * The effort the attempt's roles were really given and the one its launch asked for. A run that
 * froze its effort facts reports the applied level (null = the provider default); a run without
 * them (an earlier build, the legacy engine) only has the requested level on its row. A Settings
 * default sent to Core as a preference (`default-preferred`) is applied per role invocation: the
 * level is reported when every call that asked for one was given the same level, null otherwise.
 */
function effortOf(db: DbInstance, row: AttemptRow): { effort: string | null; effortRequested: string | null } {
  const recorded = record(parse(row.launch_effort))
  const level = (value: unknown): string | null => typeof value === 'string' && EFFORT_LEVEL.test(value) ? value : null
  if (recorded.outcome === 'default-preferred') {
    const applied = db.prepare(`SELECT DISTINCT json_extract(payload, '$.payload.appliedEffort') AS applied FROM events
      WHERE job_id = ? AND event_type = 'runtime-efficiency-event' AND json_valid(payload) AND json_extract(payload, '$.payload.effortOutcome') IS NOT NULL`).all(row.id) as Array<{ applied: unknown }>
    return { effort: applied.length === 1 ? level(applied[0]!.applied) : null, effortRequested: level(recorded.requested) }
  }
  if (typeof recorded.outcome === 'string' && EFFORT_OUTCOMES.includes(recorded.outcome)) return { effort: level(recorded.applied), effortRequested: level(recorded.requested) }
  return { effort: row.reasoning_effort, effortRequested: row.reasoning_effort }
}

/**
 * Every relaxation recorded for the attempt: the `evidence_flags` column and the flags of its
 * latest `loop_evidence` record (the settlement's own account, which also holds the relaxations
 * the column does not: a re-emitted reply, check results that could not be read back).
 */
function evidenceFlagsOf(db: DbInstance, row: AttemptRow): string[] {
  const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((flag): flag is string => typeof flag === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(flag)) : []
  const recorded = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'loop_evidence' ORDER BY id DESC LIMIT 1").get(row.id) as { payload: string } | undefined
  return [...new Set([...list(parse(row.evidence_flags)), ...list(record(parse(recorded?.payload)).flags)])]
}

function experimentsOf(row: AttemptRow): string[] {
  const names = parse(row.experiments)
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(name)) : []
}

function factsOf(db: DbInstance, row: AttemptRow): AttemptFacts {
  return {
    runId: row.id, projectId: row.project_id, loopId: row.loop_id, loopName: row.loop_name, provider: row.provider, model: row.model, ...effortOf(db, row),
    lineageId: row.lineage_id ?? row.id, attemptNumber: row.attempt_number ?? 1, forkOf: row.fork_of, status: row.status, outcome: row.final_outcome,
    startedAt: row.started_at, finishedAt: row.finished_at, heldMs: row.held_ms ?? 0, activeMs: row.active_ms, activeSinceMs: row.active_since_ms,
    endNodeId: row.end_node_id, failureCode: row.failure_code, failureClass: row.failure_class, failureActor: row.failure_actor,
    evidenceFlags: evidenceFlagsOf(db, row), experiments: experimentsOf(row),
  }
}

function lineageAttemptOf(db: DbInstance, row: AttemptRow, nowMs: number): LineageAttempt {
  const facts = factsOf(db, row)
  return {
    runId: facts.runId, lineageId: facts.lineageId, attemptNumber: facts.attemptNumber, result: attemptResult(facts.status, facts.outcome),
    activeMs: attemptActiveMs(facts, nowMs).activeMs, startedAt: facts.startedAt, projectId: facts.projectId, loopId: facts.loopId, loopName: facts.loopName, provider: facts.provider,
    evidenceFlags: facts.evidenceFlags,
  }
}

/** Node kinds, roles and role access from the attempt's frozen graph; Core's described graph fills the kinds a frozen request lacks. */
function readNodes(db: DbInstance, runId: string): Map<string, NodeFacts> {
  const nodes = new Map<string, NodeFacts>()
  const row = db.prepare("SELECT json_extract(run_request_json, '$.graph') AS graph FROM loop_runs WHERE id = ? AND json_valid(run_request_json)").get(runId) as { graph: string | null } | undefined
  const graph = record(parse(row?.graph))
  const roles = record(record(record(graph.config).agents).roles)
  for (const item of Array.isArray(graph.nodes) ? graph.nodes : []) {
    const node = record(item), data = record(node.data), id = text(node.id)
    if (!id) continue
    const roleId = text(record(data.params).roleId)
    const access = roleId ? record(roles[roleId]).access : null
    nodes.set(id, { kind: text(data.kind) ?? text(node.type), roleId, access: access === 'read' || access === 'write' ? access : null })
  }
  const described = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'runtime-graph' ORDER BY id DESC LIMIT 1").get(runId) as { payload: string } | undefined
  for (const item of described ? (Array.isArray(record(parse(described.payload)).nodes) ? record(parse(described.payload)).nodes as unknown[] : []) : []) {
    const node = record(item), path = text(node.path)
    if (path && !nodes.has(path)) nodes.set(path, { kind: text(node.kind), roleId: null, access: null })
  }
  return nodes
}

function readSteps(db: DbInstance, runId: string): StepSpan[] {
  const rows = db.prepare("SELECT event_type, payload FROM events WHERE job_id = ? AND event_type IN ('loop_step', 'loop_step_end') ORDER BY id").all(runId) as Array<{ event_type: string; payload: string }>
  const steps = new Map<number, StepSpan>()
  for (const row of rows) {
    const payload = record(parse(row.payload)), index = count(payload.index)
    if (index === null) continue
    if (row.event_type === 'loop_step') {
      const startedAtMs = count(payload.startedAtMs), nodeId = text(payload.nodePath) ?? text(payload.nodeId) ?? text(payload.title)
      if (startedAtMs !== null && nodeId && !steps.has(index)) steps.set(index, { index, nodeId, startedAtMs, endedAtMs: null, pausedAtMs: null })
      continue
    }
    // A step that paused and went on has several ends: the last one is its end.
    const step = steps.get(index), durationMs = count(payload.durationMs)
    if (!step || durationMs === null) continue
    if (payload.status === 'paused') step.pausedAtMs = step.startedAtMs + durationMs
    else step.endedAtMs = step.startedAtMs + durationMs
  }
  return [...steps.values()]
}

function readWindows(db: DbInstance, runId: string, activeSinceMs: number | null, nowMs: number): ActivityWindow[] {
  const rows = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'loop_activity' ORDER BY id").all(runId) as Array<{ payload: string }>
  const windows: ActivityWindow[] = []
  for (const row of rows) {
    const payload = record(parse(row.payload)), startMs = count(payload.startedAtMs), endMs = count(payload.atMs)
    if (payload.phase === 'end' && startMs !== null && endMs !== null) windows.push({ startMs, endMs })
  }
  if (activeSinceMs !== null) windows.push({ startMs: activeSinceMs, endMs: Math.max(activeSinceMs, nowMs) })
  return windows
}

function readInvocations(db: DbInstance, runId: string): RoleInvocation[] {
  const priced = new Map<string, { cost: number | null; estimated: boolean }>()
  const ledger = db.prepare("SELECT surface_ref_id, total_cost_usd, total_cost_usd_estimated, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create FROM ai_invocations WHERE surface = 'loop' AND loop_run_id = ?")
    .all(runId) as Array<{ surface_ref_id: string | null; total_cost_usd: number | null; total_cost_usd_estimated: number | null; tokens_in: number | null; tokens_out: number | null; tokens_cache_read: number | null; tokens_cache_create: number | null }>
  for (const row of ledger) {
    // Core invocations are recorded as `<attemptId>:<invocationId>`, one row per ticket of the run.
    const id = row.surface_ref_id?.split(':')[1]
    if (!id) continue
    const entry = priced.get(id) ?? { cost: null, estimated: false }
    if (row.total_cost_usd !== null) entry.cost = (entry.cost ?? 0) + row.total_cost_usd
    entry.estimated ||= row.total_cost_usd_estimated === 1
    priced.set(id, entry)
  }
  const events = db.prepare(`SELECT payload FROM events WHERE job_id = ? AND event_type = 'runtime-efficiency-event' AND json_extract(payload, '$.kind') = 'role-context' ORDER BY id`).all(runId) as Array<{ payload: string }>
  const seen = new Set<string>()
  const invocations: RoleInvocation[] = []
  for (const row of events) {
    const event = record(parse(row.payload)), payload = record(event.payload), usage = record(payload.usage)
    const invocationId = text(payload.invocationId)
    if (!invocationId || seen.has(invocationId) || payload.usage === undefined) continue
    seen.add(invocationId)
    const ledgerCost = priced.get(invocationId)
    invocations.push({
      nodeId: text(event.nodePath) ?? '', inputTokens: count(usage.inputTokens), cacheReadTokens: count(usage.cacheReadInputTokens), cacheWriteTokens: count(usage.cacheWriteInputTokens), outputTokens: count(usage.outputTokens),
      costUsd: ledgerCost ? ledgerCost.cost : count(usage.costUsd), costEstimated: ledgerCost?.estimated ?? false,
    })
  }
  if (invocations.length > 0) return invocations
  // No Core evidence (the legacy engine): the invocation ledger is the record, attributed to the step it names.
  return ledger.map(row => ({
    nodeId: row.surface_ref_id ?? '', inputTokens: row.tokens_in, cacheReadTokens: row.tokens_cache_read, cacheWriteTokens: row.tokens_cache_create, outputTokens: row.tokens_out,
    costUsd: row.total_cost_usd, costEstimated: row.total_cost_usd_estimated === 1,
  }))
}

function scorecardOf(db: DbInstance, row: AttemptRow, nowMs: number): AttemptScorecard {
  return attemptScorecard({ attempt: factsOf(db, row), nodes: readNodes(db, row.id), steps: readSteps(db, row.id), windows: readWindows(db, row.id, row.status === 'completed' ? null : row.active_since_ms, nowMs), invocations: readInvocations(db, row.id), nowMs })
}

export interface ScorecardQuery {
  /** Attempts started at or after this instant (ISO). */
  since?: string | null
  /** Attempts started before this instant (ISO). */
  until?: string | null
  loopId?: string | null
  provider?: string | null
  groupBy?: readonly GroupDimension[]
  /** Include the per-attempt scorecards (most recent first). */
  includeRuns?: boolean
  /** Attempts read at most (most recent first). */
  limit?: number
  nowMs?: number
}

export interface ProjectScorecard {
  version: number
  window: { since: string | null; until: string | null }
  filters: { loopId: string | null; provider: string | null }
  groupBy: GroupDimension[]
  total: ScorecardGroup
  groups: ScorecardGroup[]
  runs?: AttemptScorecard[]
  /** How far the numbers can be trusted: attempts with a derived (not measured) active time, and whether the read was cut. */
  sources: { attempts: number; measuredAttempts: number; derivedAttempts: number; truncated: boolean }
}

export const SCORECARD_MAX_ATTEMPTS = 2000

export function readProjectScorecard(db: DbInstance, query: ScorecardQuery = {}): ProjectScorecard {
  const nowMs = query.nowMs ?? Date.now()
  const limit = Math.min(SCORECARD_MAX_ATTEMPTS, Math.max(1, Math.trunc(query.limit ?? SCORECARD_MAX_ATTEMPTS)))
  const groupBy = [...new Set((query.groupBy ?? ['loop', 'provider']).filter(dimension => (GROUP_DIMENSIONS as readonly string[]).includes(dimension)))]
  const where: string[] = [], params: unknown[] = []
  // started_at is an ISO instant; julianday compares it whatever its precision.
  if (query.since) { where.push('julianday(started_at) >= julianday(?)'); params.push(query.since) }
  if (query.until) { where.push('julianday(started_at) < julianday(?)'); params.push(query.until) }
  if (query.loopId) { where.push('loop_id = ?'); params.push(query.loopId) }
  if (query.provider) { where.push('provider = ?'); params.push(query.provider) }
  const rows = db.prepare(`SELECT ${ATTEMPT_COLUMNS} FROM loop_runs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY started_at DESC, id DESC LIMIT ?`).all(...params, limit + 1) as AttemptRow[]
  const truncated = rows.length > limit
  const inWindow = rows.slice(0, limit)
  const attempts = inWindow.map(row => scorecardOf(db, row, nowMs))
  // Every attempt of the lineages the window touches, so lineage metrics are never cut by it.
  const lineageIds = [...new Set(attempts.map(attempt => attempt.lineageId))]
  const lineageAttempts: LineageAttempt[] = []
  const byLineage = db.prepare(`SELECT ${ATTEMPT_COLUMNS} FROM loop_runs WHERE lineage_id = ? OR (lineage_id IS NULL AND id = ?)`)
  for (const lineageId of lineageIds) for (const row of byLineage.all(lineageId, lineageId) as AttemptRow[]) lineageAttempts.push(lineageAttemptOf(db, row, nowMs))
  const { total, groups } = aggregateScorecards({ attempts, lineageAttempts, groupBy })
  const measured = attempts.filter(attempt => attempt.activeSource === 'measured').length
  return {
    version: SCORECARD_VERSION, window: { since: query.since ?? null, until: query.until ?? null }, filters: { loopId: query.loopId ?? null, provider: query.provider ?? null }, groupBy,
    total, groups, ...(query.includeRuns ? { runs: attempts } : {}),
    sources: { attempts: attempts.length, measuredAttempts: measured, derivedAttempts: attempts.length - measured, truncated },
  }
}

export interface RunScorecard {
  version: number
  attempt: AttemptScorecard
  lineage: Omit<LineageSummary, 'finalAttempt'> & { finalRunId: string; runs: LineageAttempt[] }
}

/** One attempt with its lineage; null when the run does not exist. */
export function readRunScorecard(db: DbInstance, runId: string, nowMs: number = Date.now()): RunScorecard | null {
  const row = db.prepare(`SELECT ${ATTEMPT_COLUMNS} FROM loop_runs WHERE id = ?`).get(runId) as AttemptRow | undefined
  if (!row) return null
  const lineageId = row.lineage_id ?? row.id
  const runs = (db.prepare(`SELECT ${ATTEMPT_COLUMNS} FROM loop_runs WHERE lineage_id = ? OR (lineage_id IS NULL AND id = ?)`).all(lineageId, lineageId) as AttemptRow[])
    .map(item => lineageAttemptOf(db, item, nowMs)).sort((a, b) => a.attemptNumber - b.attemptNumber || a.startedAt.localeCompare(b.startedAt))
  const { finalAttempt, ...summary } = lineageSummary(runs)
  return { version: SCORECARD_VERSION, attempt: scorecardOf(db, row, nowMs), lineage: { ...summary, finalRunId: finalAttempt.runId, runs } }
}
