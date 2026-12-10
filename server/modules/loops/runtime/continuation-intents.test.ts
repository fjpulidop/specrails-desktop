import { beforeEach, describe, expect, it } from 'vitest'
import { appendEvent, createJob, initDb, type DbInstance } from '../../../db'
import { serializeDiagnosis, type FailureDiagnosis } from '../../recovery'
import {
  CONTINUATION_EVENT, CONTINUATION_GRACE_MS, CONTINUATION_HOLD_LIMIT_MS, CONTINUATION_REPLAY_WINDOW_MS, CONTINUATION_UNRECORDED_WINDOW_MS,
  continuationHold, countInPlaceContinuations, inPlaceContinuationPayload, pendingContinuationRuns, readContinuationIntent, recordContinuationIntent,
} from './continuation-intents'
import { createLoopRun } from './loop-runs-store'

let db: DbInstance
const NOW = Date.parse('2026-12-09T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const transient: FailureDiagnosis = { kind: 'tool_inactivity', confidence: 'high', phase: 'review', rounds: null, resetAt: null, detail: 'Agent produced no output for 900000 ms (idle timeout)', resumablePhase: 'review', blocker: null, source: 'core', code: 'idle_timeout', actor: 'host', retryable: true }
const personal: FailureDiagnosis = { kind: 'blocked', confidence: 'high', phase: 'scope-decision', rounds: null, resetAt: null, detail: 'The run needs your decision', resumablePhase: null, blocker: null, source: 'core', code: 'scope_decision', actor: 'person', retryable: false }

function run(id: string, patch: { outcome?: string; status?: string; finishedAt?: string | null; diagnosis?: FailureDiagnosis | null; ticket?: number } = {}) {
  createLoopRun(db, { id, projectId: 'p1', loopId: 'factory:flow-spec', loopName: 'Intent → Spec', railIndex: 0, ticketIds: [patch.ticket ?? 7], iterationLimit: 1, startedAt: ago(60 * 60_000) })
  createJob(db, { id, command: 'loop:factory:flow-spec #7', owner: 'loop', started_at: ago(60 * 60_000) })
  db.prepare('UPDATE loop_runs SET engine_version = 2, status = ?, final_outcome = ?, finished_at = ?, failure_diagnosis = ? WHERE id = ?')
    .run(patch.status ?? 'completed', patch.outcome ?? 'failed', patch.finishedAt === undefined ? ago(5_000) : patch.finishedAt, patch.diagnosis === null ? null : serializeDiagnosis(patch.diagnosis ?? transient), id)
}
function successor(source: string, child: string) {
  db.prepare("INSERT INTO definition_fork_operations (project_id, source_run_id, request_id, child_run_id, request_json, adopted) VALUES ('p1', ?, 'req', ?, '{}', 1)").run(source, child)
}

beforeEach(() => { db = initDb(':memory:') })

describe('continuation intents', () => {
  it('records each state on the run and reads the latest one back', () => {
    run('r1')
    expect(readContinuationIntent(db, 'r1')).toBeNull()
    expect(recordContinuationIntent(db, 'r1', { state: 'pending', at: ago(4_000) })).toBe(true)
    expect(readContinuationIntent(db, 'r1')).toEqual({ state: 'pending', reason: null, targetRunId: null, at: ago(4_000) })
    recordContinuationIntent(db, 'r1', { state: 'continued', reason: 'transient_error', targetRunId: 'fork-1', at: ago(1_000) })
    expect(readContinuationIntent(db, 'r1')).toEqual({ state: 'continued', reason: 'transient_error', targetRunId: 'fork-1', at: ago(1_000) })
    // Events of the run's own log are untouched, and a malformed row is skipped.
    appendEvent(db, 'r1', 99, { event_type: CONTINUATION_EVENT, source: 'stdout', payload: '{not json' })
    appendEvent(db, 'r1', 100, { event_type: CONTINUATION_EVENT, source: 'stdout', payload: JSON.stringify({ kind: 'intent', state: 'made-up' }) })
    expect(readContinuationIntent(db, 'r1')?.state).toBe('continued')
  })

  it('does not throw when the record cannot be written', () => {
    const closed = initDb(':memory:')
    closed.close()
    expect(recordContinuationIntent(closed, 'gone', { state: 'pending' })).toBe(false)
  })

  it('counts steps re-run in place separately from intents', () => {
    run('r1'); run('r2', { ticket: 8 })
    appendEvent(db, 'r1', 1, { event_type: CONTINUATION_EVENT, source: 'stdout', payload: JSON.stringify(inPlaceContinuationPayload({ code: 'idle_timeout', nodeId: 'review' })) })
    recordContinuationIntent(db, 'r1', { state: 'pending' })
    expect(countInPlaceContinuations(db, ['r1', 'r2', 'r1', 'missing'])).toBe(1)
    expect(readContinuationIntent(db, 'r1')?.state).toBe('pending')
  })
})

describe('what a restart still owes', () => {
  it('replays a pending intent and a failure that never got one, and nothing that was decided or taken over', () => {
    run('pending'); recordContinuationIntent(db, 'pending', { state: 'pending' })
    run('unrecorded', { ticket: 8, finishedAt: ago(60_000) })
    run('declined', { ticket: 9 }); recordContinuationIntent(db, 'declined', { state: 'declined', reason: 'person_must_resolve' })
    run('continued', { ticket: 10 }); recordContinuationIntent(db, 'continued', { state: 'continued', targetRunId: 'x' })
    run('failed', { ticket: 11 }); recordContinuationIntent(db, 'failed', { state: 'failed', reason: 'runtime_fork_rejected' })
    // A failure with no record from long before the restart is not picked up: nobody was deciding it.
    run('stale-unrecorded', { ticket: 12, finishedAt: ago(CONTINUATION_UNRECORDED_WINDOW_MS + 60_000) })
    // A pending intent older than the window, a success, a running run and one a later attempt took over.
    run('too-old', { ticket: 13, finishedAt: ago(CONTINUATION_REPLAY_WINDOW_MS + 60_000) }); recordContinuationIntent(db, 'too-old', { state: 'pending' })
    run('success', { ticket: 14, outcome: 'success' })
    run('active', { ticket: 15, status: 'running', finishedAt: null })
    run('forked', { ticket: 16 }); recordContinuationIntent(db, 'forked', { state: 'pending' }); run('forked-child', { ticket: 17, status: 'running', finishedAt: null }); successor('forked', 'forked-child')
    // The person launched the same work again: the new attempt owns it.
    run('relaunched', { ticket: 18 }); recordContinuationIntent(db, 'relaunched', { state: 'pending' }); run('relaunch', { ticket: 18, status: 'running', finishedAt: null })
    expect(pendingContinuationRuns(db, NOW).sort()).toEqual(['pending', 'unrecorded'])
  })
})

describe('whether a failed run\'s work must be left with it', () => {
  const ask = (runId: string, enabled = true, now = NOW) => continuationHold(db, runId, { enabled, now })

  it('holds for a transient cause while the continuation is pending, and never for a person\'s or the agent\'s cause', () => {
    run('transient')
    // No record yet (the delivery event arrived before the run's own): a short grace.
    expect(ask('transient')).toMatchObject({ hold: true, reason: 'pending', runId: 'transient' })
    recordContinuationIntent(db, 'transient', { state: 'pending' })
    expect(ask('transient')).toMatchObject({ hold: true, reason: 'pending', recheckMs: expect.any(Number) })
    run('person', { ticket: 8, diagnosis: personal })
    expect(ask('person')).toMatchObject({ hold: false, reason: 'person_or_agent' })
    run('unknown', { ticket: 9, diagnosis: null })
    expect(ask('unknown')).toMatchObject({ hold: false, reason: 'person_or_agent' })
    // The person turned automatic continuation off: nothing waits for it.
    expect(ask('transient', false)).toMatchObject({ hold: false, reason: 'disabled' })
    expect(ask('missing')).toMatchObject({ hold: false, reason: 'run_unknown' })
  })

  it('lets go as soon as the continuation is declined or fails, and when it takes too long', () => {
    run('declined'); recordContinuationIntent(db, 'declined', { state: 'declined', reason: 'already_continued' })
    expect(ask('declined')).toMatchObject({ hold: false, reason: 'resolved' })
    run('failed', { ticket: 8 }); recordContinuationIntent(db, 'failed', { state: 'failed', reason: 'runtime_fork_rejected' })
    expect(ask('failed')).toMatchObject({ hold: false, reason: 'resolved' })
    // Never recorded and past the grace; recorded and past the limit.
    run('silent', { ticket: 9, finishedAt: ago(CONTINUATION_GRACE_MS + 1_000) })
    expect(ask('silent')).toMatchObject({ hold: false, reason: 'expired' })
    run('slow', { ticket: 10, finishedAt: ago(CONTINUATION_HOLD_LIMIT_MS + 1_000) }); recordContinuationIntent(db, 'slow', { state: 'pending' })
    expect(ask('slow')).toMatchObject({ hold: false, reason: 'expired' })
    run('within', { ticket: 11, finishedAt: ago(CONTINUATION_GRACE_MS + 1_000) }); recordContinuationIntent(db, 'within', { state: 'pending' })
    expect(ask('within')).toMatchObject({ hold: true, reason: 'pending' })
  })

  it('answers for the newest attempt of the chain', () => {
    run('root'); recordContinuationIntent(db, 'root', { state: 'continued', targetRunId: 'child' })
    run('child', { ticket: 8, status: 'running', finishedAt: null }); successor('root', 'child')
    // The next attempt is working: the worktree stays with it.
    expect(ask('root')).toMatchObject({ hold: true, reason: 'continued', runId: 'child' })
    // It failed for a cause the person must act on: nothing to wait for.
    db.prepare("UPDATE loop_runs SET status = 'completed', final_outcome = 'failed', finished_at = ?, failure_diagnosis = ? WHERE id = 'child'").run(ago(1_000), serializeDiagnosis(personal))
    expect(ask('root')).toMatchObject({ hold: false, reason: 'person_or_agent', runId: 'child' })
    // It succeeded: the delivery is not the return's to take either way.
    db.prepare("UPDATE loop_runs SET final_outcome = 'success' WHERE id = 'child'").run()
    expect(ask('root')).toMatchObject({ hold: false, reason: 'resolved', runId: 'child' })
  })
})
