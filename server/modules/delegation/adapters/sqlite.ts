/**
 * `delegated_steps` in the project database (migration 108). JSON columns are
 * read tolerantly: a malformed value reads as its empty default, never throws.
 */
import type { DbInstance } from '../../../db'
import { DELEGATED_STEP_STATES, DELEGATION_ROLES, OPEN_STEP_STATES, type DelegatedStep, type DelegatedStepState, type ParentRef } from '../domain'
import type { DelegatedStepStore } from '../ports'

interface Row {
  id: string
  parent_kind: string
  parent_id: string
  conversation_id: string | null
  plan_step: string
  brief: string
  role: string
  files: string
  verify: string | null
  budget_usd: number | null
  needs: string
  integrate: string
  base_sha: string | null
  branch: string | null
  worktree_path: string | null
  run_id: string | null
  state: string
  result_sha: string | null
  result: string | null
  integration: string | null
  summary: string | null
  cost_usd: number | null
  slot_wait_s: number
  error: string | null
  attempt: number
  created_at: string
  updated_at: string
  started_at: string | null
  finished_at: string | null
}

function json<T>(value: string | null, fallback: T): T {
  if (value === null || value === undefined) return fallback
  try { return JSON.parse(value) as T } catch { return fallback }
}

function toStep(row: Row): DelegatedStep {
  const parent: ParentRef = row.parent_kind === 'run' ? { kind: 'run', runId: row.parent_id } : { kind: 'intent', flowId: row.parent_id }
  const verify = json<DelegatedStep['verify'] | null>(row.verify, null)
  return {
    id: row.id, parent, conversationId: row.conversation_id, planStep: row.plan_step, brief: row.brief,
    role: (DELEGATION_ROLES as readonly string[]).includes(row.role) ? row.role as DelegatedStep['role'] : 'builder',
    files: json<string[]>(row.files, []), verify: verify && typeof verify === 'object' && 'kind' in verify ? verify : { kind: 'verifier' },
    budgetUsd: row.budget_usd, needs: json<string[]>(row.needs, []), integrate: row.integrate === 'manual' ? 'manual' : 'auto',
    baseSha: row.base_sha, branch: row.branch, worktreePath: row.worktree_path, runId: row.run_id,
    state: (DELEGATED_STEP_STATES as readonly string[]).includes(row.state) ? row.state as DelegatedStepState : 'failed',
    resultSha: row.result_sha, result: json(row.result, null), integration: json(row.integration, null), summary: row.summary,
    costUsd: row.cost_usd, slotWaitS: Number(row.slot_wait_s) || 0, error: json(row.error, null), attempt: Number(row.attempt) || 1,
    createdAt: row.created_at, updatedAt: row.updated_at, startedAt: row.started_at, finishedAt: row.finished_at,
  }
}

const COLUMNS = ['id', 'parent_kind', 'parent_id', 'conversation_id', 'plan_step', 'brief', 'role', 'files', 'verify', 'budget_usd', 'needs', 'integrate',
  'base_sha', 'branch', 'worktree_path', 'run_id', 'state', 'result_sha', 'result', 'integration', 'summary', 'cost_usd', 'slot_wait_s', 'error',
  'attempt', 'created_at', 'updated_at', 'started_at', 'finished_at'] as const

function values(step: DelegatedStep): unknown[] {
  const text = (value: unknown) => value === null || value === undefined ? null : JSON.stringify(value)
  return [
    step.id, step.parent.kind, step.parent.kind === 'intent' ? step.parent.flowId : step.parent.runId, step.conversationId, step.planStep, step.brief, step.role,
    JSON.stringify(step.files), text(step.verify), step.budgetUsd, JSON.stringify(step.needs), step.integrate,
    step.baseSha, step.branch, step.worktreePath, step.runId, step.state, step.resultSha, text(step.result), text(step.integration), step.summary,
    step.costUsd, step.slotWaitS, text(step.error), step.attempt, step.createdAt, step.updatedAt, step.startedAt, step.finishedAt,
  ]
}

const OPEN = [...OPEN_STEP_STATES].map((state) => `'${state}'`).join(', ')

export function createSqliteDelegatedStepStore(db: DbInstance): DelegatedStepStore {
  const insert = db.prepare(`INSERT INTO delegated_steps (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`)
  const update = db.prepare(`UPDATE delegated_steps SET ${COLUMNS.slice(1).map((column) => `${column} = ?`).join(', ')} WHERE id = ?`)
  const byId = db.prepare('SELECT * FROM delegated_steps WHERE id = ?')
  const byParent = db.prepare('SELECT * FROM delegated_steps WHERE parent_kind = ? AND parent_id = ? ORDER BY created_at, id')
  const byConversation = db.prepare('SELECT * FROM delegated_steps WHERE conversation_id = ? ORDER BY created_at, id')
  const open = db.prepare(`SELECT * FROM delegated_steps WHERE state IN (${OPEN}) ORDER BY created_at, id`)
  const byRun = db.prepare('SELECT * FROM delegated_steps WHERE run_id = ? ORDER BY updated_at DESC LIMIT 1')
  return {
    insert: (step) => { insert.run(...values(step)) },
    save: (step) => { const [id, ...rest] = values(step); update.run(...rest, id) },
    get: (id) => { const row = byId.get(id) as Row | undefined; return row ? toStep(row) : null },
    listByParent: (parent) => (byParent.all(parent.kind, parent.kind === 'intent' ? parent.flowId : parent.runId) as Row[]).map(toStep),
    listByConversation: (conversationId) => (byConversation.all(conversationId) as Row[]).map(toStep),
    listOpen: () => (open.all() as Row[]).map(toStep),
    findByRun: (runId) => { const row = byRun.get(runId) as Row | undefined; return row ? toStep(row) : null },
  }
}

/** The step a loop run belongs to (runs and wait read it without the service). */
export function delegatedStepOfRun(db: DbInstance, runId: string): { id: string; planStep: string; state: string } | null {
  try {
    const row = db.prepare('SELECT id, plan_step, state FROM delegated_steps WHERE run_id = ? ORDER BY updated_at DESC LIMIT 1').get(runId) as { id: string; plan_step: string; state: string } | undefined
    return row ? { id: row.id, planStep: row.plan_step, state: row.state } : null
  } catch {
    return null
  }
}
