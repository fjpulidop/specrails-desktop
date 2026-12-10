/**
 * Continuation intents: the durable record of what Specrails decided to do, by
 * itself, about a run that failed.
 *
 * The automatic continuation used to live in memory only: an app restart between
 * a run's failure and its continuation lost it, and nothing else in the app could
 * tell "this run is about to go on by itself" from "this run is waiting for a
 * person". An intent is one `loop_continuation` event on the failed run:
 *
 * - `pending`: the run failed and its automatic continuation is being decided or waited for.
 * - `continued`: it went on (the next attempt's id is recorded).
 * - `declined`: the rules said a person must act (the reason is recorded).
 * - `failed`: the continuation could not be started.
 *
 * A run that re-ran its stopped step in place, before it settled, records an
 * `in-place` event of the same type: it counts against the same caps.
 *
 * Events need no migration and travel with the run. Reads are per run (the
 * `events` table is indexed by run), never a scan of every event.
 */
import type { DbInstance } from '../../../db'
import { autoContinueVerdict, parseStoredDiagnosis } from '../../recovery'
import { PROVIDER_OUTAGE_WAIT_MS } from '../../recovery/continuation'
import { getLoopRun, readDefinitionSuccessor } from './loop-runs-store'

export const CONTINUATION_EVENT = 'loop_continuation'
export type ContinuationIntentState = 'pending' | 'continued' | 'declined' | 'failed'

export interface ContinuationIntent {
  state: ContinuationIntentState
  /** The verdict's reason (`unfinished_tasks`, `person_must_resolve`, …) or the error that stopped it. */
  reason: string | null
  /** The attempt that continued the run, when it forked. */
  targetRunId: string | null
  at: string
}

interface StoredPayload { kind?: unknown; state?: unknown; reason?: unknown; targetRunId?: unknown; at?: unknown; code?: unknown; nodeId?: unknown }

const STATES: readonly string[] = ['pending', 'continued', 'declined', 'failed']

function append(db: DbInstance, runId: string, payload: Record<string, unknown>): void {
  db.transaction(() => {
    const sequence = (db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM events WHERE job_id = ?').get(runId) as { seq: number }).seq
    db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES (?, ?, ?, 'stdout', ?)").run(runId, sequence, CONTINUATION_EVENT, JSON.stringify(payload))
  })()
}

function payloads(db: DbInstance, runId: string): StoredPayload[] {
  const rows = db.prepare('SELECT payload FROM events WHERE job_id = ? AND event_type = ? ORDER BY seq, id').all(runId, CONTINUATION_EVENT) as Array<{ payload: string | null }>
  return rows.flatMap((row) => { try { return [JSON.parse(row.payload ?? '{}') as StoredPayload] } catch { return [] } })
}

/** Record where the automatic continuation of a failed run stands. Never throws: the record is advisory to the run itself. */
export function recordContinuationIntent(db: DbInstance, runId: string, intent: { state: ContinuationIntentState; reason?: string | null; targetRunId?: string | null; at?: string }): boolean {
  try {
    append(db, runId, { kind: 'intent', state: intent.state, reason: intent.reason ?? null, targetRunId: intent.targetRunId ?? null, at: intent.at ?? new Date().toISOString() })
    return true
  } catch (error) {
    console.warn(`[continuation] intent of ${runId} not recorded: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/** The latest intent of a run, or null when none was ever recorded. */
export function readContinuationIntent(db: DbInstance, runId: string): ContinuationIntent | null {
  const latest = payloads(db, runId).filter((payload) => payload.kind === 'intent' && STATES.includes(String(payload.state))).at(-1)
  if (!latest) return null
  return {
    state: latest.state as ContinuationIntentState,
    reason: typeof latest.reason === 'string' ? latest.reason : null,
    targetRunId: typeof latest.targetRunId === 'string' ? latest.targetRunId : null,
    at: typeof latest.at === 'string' ? latest.at : '',
  }
}

/** The payload a live run emits (through its own event sequence) when it re-runs its stopped step in place. */
export function inPlaceContinuationPayload(input: { code: string; nodeId: string | null; at?: string }): Record<string, unknown> {
  return { kind: 'in-place', code: input.code, nodeId: input.nodeId, at: input.at ?? new Date().toISOString() }
}

/** How many times these runs re-ran a stopped step in place. */
export function countInPlaceContinuations(db: DbInstance, runIds: readonly string[]): number {
  let count = 0
  for (const runId of new Set(runIds)) {
    try { count += payloads(db, runId).filter((payload) => payload.kind === 'in-place').length } catch { /* an unreadable run counts nothing */ }
  }
  return count
}

/** How far back a restart looks for a failed run whose automatic continuation was still pending. */
export const CONTINUATION_REPLAY_WINDOW_MS = 12 * 60 * 60_000
/** A failed run with no intent at all (the app stopped between its settlement and the decision) is replayed only this soon after it failed. */
export const CONTINUATION_UNRECORDED_WINDOW_MS = 30 * 60_000

/**
 * Failed engine 2 runs of this project whose automatic continuation is still owed after a restart:
 * settled within the window, not continued and not followed by a later attempt of the same work,
 * with a `pending` intent, or with no intent at all when they failed moments before the restart.
 * Oldest first. A run whose decision was closed (continued, declined, failed) is never replayed.
 */
export function pendingContinuationRuns(db: DbInstance, now: number, windowMs = CONTINUATION_REPLAY_WINDOW_MS): string[] {
  const since = new Date(now - windowMs).toISOString()
  const rows = db.prepare(`SELECT id, finished_at, lineage_id, attempt_number FROM loop_runs WHERE engine_version = 2 AND status = 'completed'
      AND final_outcome IN ('failed', 'blocked', 'stalled') AND finished_at IS NOT NULL AND finished_at >= ?
      ORDER BY finished_at, id LIMIT 200`).all(since) as Array<{ id: string; finished_at: string; lineage_id: string | null; attempt_number: number | null }>
  const laterAttempt = db.prepare('SELECT 1 FROM loop_runs WHERE lineage_id = ? AND id != ? AND COALESCE(attempt_number, 1) > ? LIMIT 1')
  return rows.filter((row) => {
    try {
      if (readDefinitionSuccessor(db, row.id)) return false
      // The person already launched the work again: that attempt owns it now.
      if (row.lineage_id && laterAttempt.get(row.lineage_id, row.id, row.attempt_number ?? 1)) return false
      const intent = readContinuationIntent(db, row.id)
      if (intent) return intent.state === 'pending'
      const failedAt = Date.parse(row.finished_at)
      return Number.isFinite(failedAt) && now - failedAt <= CONTINUATION_UNRECORDED_WINDOW_MS
    } catch { return false }
  }).map((row) => row.id)
}

/** A run with no intent yet is given this long for its automatic continuation to start deciding. */
export const CONTINUATION_GRACE_MS = 60_000
/** The longest an automatic continuation may keep anything else waiting: the outage wait plus its retries. */
export const CONTINUATION_HOLD_LIMIT_MS = PROVIDER_OUTAGE_WAIT_MS + 8 * 60_000
const RECHECK_MS = 5_000

export interface ContinuationHold {
  /** True while the run's automatic continuation is pending or already took over the work. */
  hold: boolean
  reason: 'run_unknown' | 'run_active' | 'continued' | 'disabled' | 'person_or_agent' | 'pending' | 'resolved' | 'expired'
  /** Ask again after this long (only with `hold`). */
  recheckMs?: number
  /** The newest attempt the answer is about. */
  runId: string
}

/**
 * Whether something that wants to take a failed run's work away (the Intent's automatic return)
 * must wait for the run's own automatic continuation. It waits only for a cause Specrails can go
 * on from by itself (a transient or retryable stop) and only while that decision is pending; a
 * cause a person or the Intent agent must act on never waits. Bounded in time: a pending intent
 * older than `CONTINUATION_HOLD_LIMIT_MS` holds nothing.
 */
export function continuationHold(db: DbInstance, runId: string, options: { enabled: boolean; now: number }): ContinuationHold {
  // The newest attempt of the chain owns the answer.
  let tip = runId
  for (let depth = 0; depth < 32; depth++) {
    const next = readDefinitionSuccessor(db, tip)
    if (!next || next === tip) break
    tip = next
  }
  const run = getLoopRun(db, tip)
  if (!run) return { hold: false, reason: 'run_unknown', runId: tip }
  // A later attempt is working (or waiting on a question): the work is not abandoned.
  if (run.status !== 'completed') return tip === runId ? { hold: false, reason: 'run_active', runId: tip } : { hold: true, reason: 'continued', recheckMs: 3 * RECHECK_MS, runId: tip }
  if (run.final_outcome === 'success') return { hold: false, reason: 'resolved', runId: tip }
  if (!options.enabled) return { hold: false, reason: 'disabled', runId: tip }
  const diagnosis = parseStoredDiagnosis(run.failure_diagnosis ?? null)
  // The cause alone, without the chain's caps: could Specrails go on from it by itself at all?
  const cause = autoContinueVerdict({ enabled: true, outcome: run.final_outcome ?? null, diagnosis, chainAlreadyContinued: false })
  if (!cause.continue) return { hold: false, reason: 'person_or_agent', runId: tip }
  const intent = readContinuationIntent(db, tip)
  if (intent && (intent.state === 'declined' || intent.state === 'failed')) return { hold: false, reason: 'resolved', runId: tip }
  const finishedAt = Date.parse(run.finished_at ?? '')
  const age = Number.isFinite(finishedAt) ? options.now - finishedAt : Number.POSITIVE_INFINITY
  if (age >= (intent ? CONTINUATION_HOLD_LIMIT_MS : CONTINUATION_GRACE_MS)) return { hold: false, reason: 'expired', runId: tip }
  return { hold: true, reason: intent?.state === 'continued' ? 'continued' : 'pending', recheckMs: RECHECK_MS, runId: tip }
}
