/**
 * What a step's loop run says about itself, read from the project database: its
 * status and end node (`loop_runs`), Core's rendered end reason (the checkpoint's
 * `completion.reasons`, else the failure diagnosis), and the cost of each role
 * turn (Core's `role-context` efficiency events, by node).
 */
import type { DbInstance } from '../../../db'
import type { StepRunStatus } from '../ports'

/** Run nodes → the helper role that spent there. */
const ROLE_OF_NODE: Record<string, string> = { work: 'builder', fix: 'builder', check: 'verifier' }

interface RunRow {
  status: string
  final_outcome: string | null
  end_node_id: string | null
  runtime_status_json: string | null
  failure_diagnosis: string | null
  total_cost_usd: number | null
}

function parse(value: string | null): Record<string, unknown> | null {
  if (!value) return null
  try { const parsed = JSON.parse(value) as unknown; return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null } catch { return null }
}

export function readStepRunStatus(db: DbInstance, runId: string, options: { budgetHeld?: (runId: string) => boolean; workRole?: string } = {}): StepRunStatus | null {
  let row: RunRow | undefined
  try { row = db.prepare('SELECT status, final_outcome, end_node_id, runtime_status_json, failure_diagnosis, total_cost_usd FROM loop_runs WHERE id = ?').get(runId) as RunRow | undefined } catch { row = undefined }
  if (!row) return null
  const checkpoint = parse(row.runtime_status_json)
  const completion = checkpoint?.completion && typeof checkpoint.completion === 'object' ? checkpoint.completion as Record<string, unknown> : null
  const reasons = Array.isArray(completion?.reasons) ? (completion!.reasons as unknown[]).filter((reason): reason is string => typeof reason === 'string' && !!reason.trim()) : []
  const diagnosis = parse(row.failure_diagnosis)
  const summary = (reasons.join(' ').trim() || (typeof diagnosis?.detail === 'string' ? diagnosis.detail : '')).slice(0, 4000) || null
  const costByRole: Record<string, number | null> = {}
  try {
    const rows = db.prepare(`SELECT json_extract(payload, '$.nodePath') AS node, SUM(json_extract(payload, '$.payload.usage.costUsd')) AS cost,
        MAX(json_extract(payload, '$.payload.usage.costUsd') IS NULL) AS unknown
      FROM events WHERE job_id = ? AND event_type = 'runtime-efficiency-event' AND json_extract(payload, '$.kind') = 'role-context'
      GROUP BY node`).all(runId) as Array<{ node: string | null; cost: number | null; unknown: number }>
    for (const entry of rows) {
      const node = String(entry.node ?? '').split('/')[0]!
      const role = node === 'work' && options.workRole ? options.workRole : ROLE_OF_NODE[node] ?? node
      if (!role) continue
      const prior = costByRole[role]
      const cost = entry.unknown && !entry.cost ? null : Math.round((entry.cost ?? 0) * 1e6) / 1e6
      costByRole[role] = prior === undefined ? cost : prior === null || cost === null ? (prior ?? cost) : Math.round((prior + cost) * 1e6) / 1e6
    }
  } catch { /* no events table (bare test db): no per-role figures */ }
  const status: StepRunStatus['status'] = row.status === 'running' ? 'running' : row.status === 'paused' ? 'paused' : row.status === 'completed' ? 'completed' : 'unknown'
  return {
    status,
    outcome: row.final_outcome,
    endNode: row.end_node_id,
    summary,
    costUsd: row.total_cost_usd,
    costByRole,
    budgetHeld: status !== 'completed' && (options.budgetHeld?.(runId) ?? false),
  }
}
