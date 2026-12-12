import { beforeEach, describe, expect, it } from 'vitest'
import { appendEvent, createJob, getJobEvents, initDb, type DbInstance } from '../../../db'
import { applyMigrations } from '../../../db/migrations'
import {
  beginLoopRunActivity, closeDanglingLoopRunActivity, coreTerminalFacts, createLoopRun, endLoopRunActivity, finishLoopRun, finishLoopRunAndJob, getLoopRun,
  isCommittedCoreEvent, linkDefinitionFork, parseLoopRunEvidenceFlags, pauseLoopRun, readLoopRunLastNode, reconcileOrphanLoopRuns, resumeLoopRun, saveDefinitionRun, setLoopRunEvidenceFlags,
  type LoopRunEvidenceFlag,
} from './loop-runs-store'
import type { LoopRunRequest } from './loop-run-manager'
import { terminalFactsOf } from './loop-run-settlement'

let db: DbInstance
beforeEach(() => { db = initDb(':memory:') })

function launch(id: string, over: Partial<Parameters<typeof createLoopRun>[1]> = {}) {
  const startedAt = over.startedAt ?? '2026-12-01T10:00:00.000Z'
  const row = createLoopRun(db, { id, projectId: 'p1', loopId: 'implement', ticketIds: [7], iterationLimit: 12, startedAt, ...over })
  createJob(db, { id, command: 'loop: implement', owner: 'loop', started_at: startedAt })
  return row
}
const settle = (id: string, outcome: 'success' | 'failed' | 'stopped', finishedAt = '2026-12-01T10:30:00.000Z') => finishLoopRun(db, id, { outcome, finishedAt })
const activity = (id: string) => getJobEvents(db, id).filter(event => event.event_type === 'loop_activity').map(event => JSON.parse(event.payload) as Record<string, unknown>)
const lineage = (id: string) => { const row = getLoopRun(db, id)!; return [row.lineage_id, row.attempt_number] }

describe('lineage of an attempt', () => {
  it('starts a lineage on the first launch and joins it on a relaunch of the same loop and tickets', () => {
    launch('a1')
    settle('a1', 'failed')
    launch('a2', { startedAt: '2026-12-01T11:00:00.000Z' })
    settle('a2', 'stopped')
    launch('a3', { startedAt: '2026-12-01T12:00:00.000Z', ticketIds: [7] })
    expect([lineage('a1'), lineage('a2'), lineage('a3')]).toEqual([['a1', 1], ['a1', 2], ['a1', 3]])
  })

  it('matches the exact ticket set whatever its order, and nothing else', () => {
    launch('pair', { ticketIds: [9, 7] })
    settle('pair', 'failed')
    launch('same-pair', { ticketIds: [7, 9], startedAt: '2026-12-01T11:00:00.000Z' })
    launch('one-of-them', { ticketIds: [7], startedAt: '2026-12-01T12:00:00.000Z' })
    launch('other-loop', { ticketIds: [7, 9], loopId: 'flow-spec', startedAt: '2026-12-01T13:00:00.000Z' })
    launch('other-project', { ticketIds: [7, 9], projectId: 'p2', startedAt: '2026-12-01T14:00:00.000Z' })
    expect(lineage('same-pair')).toEqual(['pair', 2])
    expect(lineage('one-of-them')).toEqual(['one-of-them', 1])
    expect(lineage('other-loop')).toEqual(['other-loop', 1])
    expect(lineage('other-project')).toEqual(['other-project', 1])
  })

  it('starts a new lineage after a success: later work on the ticket is new work', () => {
    launch('first')
    settle('first', 'success')
    launch('again', { startedAt: '2026-12-02T10:00:00.000Z' })
    expect(lineage('again')).toEqual(['again', 1])
  })

  it('gives a run without tickets its own lineage', () => {
    launch('n1', { ticketIds: [] })
    settle('n1', 'failed')
    launch('n2', { ticketIds: [], startedAt: '2026-12-01T11:00:00.000Z' })
    expect([lineage('n1'), lineage('n2')]).toEqual([['n1', 1], ['n2', 1]])
  })

  it('a fork continues its source lineage even when its own launch matched nothing', () => {
    const request = (runId: string) => ({ runId, projectId: 'p1', loopId: 'implement', cwd: '/fixture', provider: 'fixture', model: 'fixture', graph: { nodes: [], edges: [], config: { maxIterations: 12, timeoutMinutes: 0 } } }) as unknown as LoopRunRequest
    launch('source', { ticketIds: [] })
    saveDefinitionRun(db, 'source', { request: request('source') })
    settle('source', 'success')
    launch('child', { ticketIds: [], startedAt: '2026-12-01T11:00:00.000Z' })
    saveDefinitionRun(db, 'child', { request: request('child') })
    expect(lineage('child')).toEqual(['child', 1])
    linkDefinitionFork(db, 'child', { forkOf: 'source', forkCut: { fromNodePath: 'fixer', revision: 3 } })
    expect(lineage('child')).toEqual(['source', 2])
    // Linking again changes nothing.
    linkDefinitionFork(db, 'child', { forkOf: 'source', forkCut: { fromNodePath: 'fixer', revision: 3 } })
    expect(lineage('child')).toEqual(['source', 2])
  })

  it('backfills existing rows from fork_of only, numbering attempts by start time', () => {
    launch('root', { ticketIds: [1], startedAt: '2026-11-01T10:00:00.000Z' })
    launch('fork-1', { ticketIds: [1], startedAt: '2026-11-01T11:00:00.000Z' })
    launch('fork-2', { ticketIds: [1], startedAt: '2026-11-01T12:00:00.000Z' })
    launch('relaunch', { ticketIds: [1], startedAt: '2026-11-02T10:00:00.000Z' })
    launch('orphan-fork', { ticketIds: [2], startedAt: '2026-11-03T10:00:00.000Z' })
    db.prepare("UPDATE loop_runs SET fork_of = 'root' WHERE id = 'fork-1'").run()
    db.prepare("UPDATE loop_runs SET fork_of = 'fork-1' WHERE id = 'fork-2'").run()
    db.prepare("UPDATE loop_runs SET fork_of = 'deleted-run' WHERE id = 'orphan-fork'").run()
    // A database from before the migration: no lineage recorded on any row.
    db.prepare('UPDATE loop_runs SET lineage_id = NULL, attempt_number = NULL').run()
    // Migration 107 records the lineage (later migrations stay applied).
    db.prepare('DELETE FROM schema_migrations WHERE version = 107').run()
    applyMigrations(db)
    expect(['root', 'fork-1', 'fork-2', 'relaunch', 'orphan-fork'].map(lineage)).toEqual([['root', 1], ['root', 2], ['root', 3], ['relaunch', 1], ['orphan-fork', 1]])
    expect(db.prepare("SELECT run_id, lineage_id, attempt_number, active_measured FROM loop_run_attempts WHERE run_id = 'fork-2'").get()).toEqual({ run_id: 'fork-2', lineage_id: 'root', attempt_number: 3, active_measured: 0 })
  })
})

describe('active time of an attempt', () => {
  const T0 = Date.parse('2026-12-01T10:00:00.000Z')

  it('adds one window per Core invocation and nothing in between', () => {
    launch('run')
    expect(getLoopRun(db, 'run')!.active_ms).toBeNull()
    expect(beginLoopRunActivity(db, 'run', T0)).toBe(true)
    expect(getLoopRun(db, 'run')).toMatchObject({ active_ms: 0, active_since_ms: T0 })
    endLoopRunActivity(db, 'run', T0 + 90_000)
    // An hour waiting for a person: no process, no active time.
    beginLoopRunActivity(db, 'run', T0 + 3_690_000)
    endLoopRunActivity(db, 'run', T0 + 3_700_000)
    endLoopRunActivity(db, 'run', T0 + 9_999_000)
    expect(getLoopRun(db, 'run')).toMatchObject({ active_ms: 100_000, active_since_ms: null })
    expect(activity('run')).toEqual([
      { phase: 'start', atMs: T0 }, { phase: 'end', atMs: T0 + 90_000, startedAtMs: T0, durationMs: 90_000 },
      { phase: 'start', atMs: T0 + 3_690_000 }, { phase: 'end', atMs: T0 + 3_700_000, startedAtMs: T0 + 3_690_000, durationMs: 10_000 },
    ])
  })

  it('a fork starts from zero whatever its source accumulated', () => {
    launch('source')
    beginLoopRunActivity(db, 'source', T0)
    endLoopRunActivity(db, 'source', T0 + 600_000)
    launch('fork', { startedAt: '2026-12-01T11:00:00.000Z' })
    beginLoopRunActivity(db, 'fork', T0 + 3_600_000)
    endLoopRunActivity(db, 'fork', T0 + 3_660_000)
    expect([getLoopRun(db, 'source')!.active_ms, getLoopRun(db, 'fork')!.active_ms]).toEqual([600_000, 60_000])
  })

  it('closes an invocation its process never ended at the last recorded event, not at the restart', () => {
    launch('crashed')
    beginLoopRunActivity(db, 'crashed', T0)
    appendEvent(db, 'crashed', 50, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line: 'last output' }) })
    db.prepare("UPDATE events SET timestamp = '2026-12-01 10:05:00' WHERE job_id = 'crashed' AND event_type = 'log'").run()
    db.prepare("UPDATE events SET timestamp = '2026-12-01 10:00:00' WHERE job_id = 'crashed' AND event_type = 'loop_activity'").run()
    // Three days later the app restarts and the run continues.
    expect(beginLoopRunActivity(db, 'crashed', T0 + 3 * 86_400_000)).toBe(true)
    const row = getLoopRun(db, 'crashed')!
    expect(row.active_ms).toBe(301_000)
    expect(row.active_since_ms).toBe(T0 + 3 * 86_400_000)
    expect(activity('crashed')[1]).toMatchObject({ phase: 'end', recovered: true, durationMs: 301_000 })
    expect(closeDanglingLoopRunActivity(db, 'other-run')).toBe(false)
  })

  it('keeps counting the held time from the last real event when a restart closes the invocation', () => {
    launch('held')
    beginLoopRunActivity(db, 'held', T0)
    appendEvent(db, 'held', 50, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line: 'last output' }) })
    db.prepare("UPDATE events SET timestamp = '2026-12-01 10:05:00' WHERE job_id = 'held' AND event_type = 'log'").run()
    db.prepare("UPDATE events SET timestamp = '2026-12-01 10:00:00' WHERE job_id = 'held' AND event_type = 'loop_activity'").run()
    pauseLoopRun(db, 'held')
    // The app comes back three days later and closes the window its old process left open.
    expect(closeDanglingLoopRunActivity(db, 'held')).toBe(true)
    const stamps = db.prepare("SELECT MAX(timestamp) AS last FROM events WHERE job_id = 'held'").get() as { last: string }
    expect(stamps.last).toBe('2026-12-01 10:05:00')
    // The recovery row is not the run's last activity: the three days stay held time.
    resumeLoopRun(db, 'held', new Date('2026-12-04T10:05:00.000Z'))
    expect(getLoopRun(db, 'held')!.held_ms).toBe(3 * 86_400_000)
  })

  it('stamps a recovered close with the invocation start when the run recorded nothing else', () => {
    launch('silent')
    db.prepare('UPDATE loop_runs SET active_ms = 0, active_since_ms = ? WHERE id = ?').run(T0, 'silent')
    expect(closeDanglingLoopRunActivity(db, 'silent')).toBe(true)
    expect((db.prepare("SELECT timestamp FROM events WHERE job_id = 'silent' AND event_type = 'loop_activity'").get() as { timestamp: string }).timestamp).toBe('2026-12-01 10:00:00')
  })

  it('startup reconciliation and settlement leave no invocation open', () => {
    launch('orphan')
    beginLoopRunActivity(db, 'orphan', T0)
    db.prepare("UPDATE events SET timestamp = '2026-12-01 10:00:02' WHERE job_id = 'orphan'").run()
    reconcileOrphanLoopRuns(db, '2026-12-04T10:00:00.000Z')
    expect(getLoopRun(db, 'orphan')).toMatchObject({ active_since_ms: null, final_outcome: 'failed' })
    expect(getLoopRun(db, 'orphan')!.active_ms).toBeLessThan(5_000)
    launch('settled', { ticketIds: [8] })
    beginLoopRunActivity(db, 'settled', T0)
    finishLoopRunAndJob(db, 'settled', { outcome: 'success', finishedAt: new Date(T0 + 42_000).toISOString(), counters: { iterationCount: 0, totalCostUsd: 0, totalTokens: 0, totalDurationMs: 999_999 },
      job: { exitCode: 0, status: 'completed', totalCostUsd: null, tokensIn: null, tokensOut: null, tokensCacheRead: null, tokensCacheCreate: null, durationMs: 999_999, numTurns: null } })
    expect(getLoopRun(db, 'settled')).toMatchObject({ active_ms: 42_000, active_since_ms: null, total_duration_ms: 999_999 })
  })

  it('leaves a run that started before the bookkeeping unmeasured instead of measuring it in part', () => {
    launch('older')
    appendEvent(db, 'older', 1, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodePath: 'architect', startedAtMs: T0 }) })
    expect(beginLoopRunActivity(db, 'older', T0 + 60_000)).toBe(false)
    endLoopRunActivity(db, 'older', T0 + 120_000)
    expect(getLoopRun(db, 'older')).toMatchObject({ active_ms: null, active_since_ms: null })
    expect(activity('older')).toEqual([])
  })
})

describe('terminal facts and evidence', () => {
  it('stores where the attempt ended and the cause only as Core typed it', () => {
    launch('run')
    appendEvent(db, 'run', 1, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodePath: 'architect', startedAtMs: 1 }) })
    appendEvent(db, 'run', 2, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 2, nodePath: 'correction-exhausted', startedAtMs: 2 }) })
    expect(readLoopRunLastNode(db, 'run')).toBe('correction-exhausted')
    finishLoopRun(db, 'run', { outcome: 'failed', finishedAt: '2026-12-01T10:30:00.000Z', terminalFacts: { ...coreTerminalFacts({ code: 'review_nonconvergence', class: 'budget', actor: 'engine' }), endNodeId: readLoopRunLastNode(db, 'run') } })
    expect(getLoopRun(db, 'run')).toMatchObject({ end_node_id: 'correction-exhausted', failure_code: 'review_nonconvergence', failure_class: 'budget', failure_actor: 'engine' })
    // A later write without facts keeps them.
    finishLoopRun(db, 'run', { outcome: 'failed', finishedAt: '2026-12-01T10:31:00.000Z', terminalFacts: {} })
    expect(getLoopRun(db, 'run')!.failure_code).toBe('review_nonconvergence')
  })

  it('never turns text or an uncertain classification into a code', () => {
    const none = { failureCode: null, failureClass: null, failureActor: null, endNodeId: null }
    expect(coreTerminalFacts(undefined)).toEqual(none)
    expect(coreTerminalFacts('idle timeout after 900 s')).toEqual(none)
    expect(coreTerminalFacts({ kind: 'tests_failed', confidence: 'low', detail: 'npm test failed' })).toEqual(none)
    expect(coreTerminalFacts({ kind: 'unknown', confidence: 'high' })).toEqual(none)
    expect(coreTerminalFacts({ code: 'not a code; DROP TABLE' })).toEqual(none)
    expect(coreTerminalFacts({ kind: 'tests_failed', confidence: 'high' })).toEqual({ ...none, failureCode: 'tests_failed' })
    expect(coreTerminalFacts({ kind: 'crash', confidence: 'high', code: 'idle_timeout', endNodeId: 'developer' })).toEqual({ ...none, failureCode: 'idle_timeout', endNodeId: 'developer' })
  })

  it('marks a success that ended through the "verification left to CI" end as unverified, in the settlement commit', () => {
    launch('ci')
    appendEvent(db, 'ci', 1, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodePath: 'done-unverified', nodeId: 'done-unverified', startedAtMs: 1 }) })
    appendEvent(db, 'ci', 2, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'done-unverified', status: 'succeeded', durationMs: 1 }) })
    const context = (runId: string) => ({ runId, host: { db }, state: { coreFailure: undefined } }) as unknown as Parameters<typeof terminalFactsOf>[0]
    const facts = terminalFactsOf(context('ci'), 'success')
    expect(facts).toMatchObject({ endNodeId: 'done-unverified', evidenceFlags: ['unverified'] })
    setLoopRunEvidenceFlags(db, 'ci', ['flaky_pass'])
    finishLoopRun(db, 'ci', { outcome: 'success', finishedAt: '2026-12-01T10:30:00.000Z', terminalFacts: facts })
    // Added to what was recorded, never replacing it.
    expect(parseLoopRunEvidenceFlags(getLoopRun(db, 'ci')!.evidence_flags)).toEqual(['flaky_pass', 'unverified'])
    // The verified end, and a run that did not succeed, carry no such flag.
    launch('verified', { ticketIds: [8] })
    appendEvent(db, 'verified', 1, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodePath: 'done', nodeId: 'done', startedAtMs: 1 }) })
    expect(terminalFactsOf(context('verified'), 'success').evidenceFlags).toBeUndefined()
    expect(terminalFactsOf(context('ci'), 'failed').evidenceFlags).toBeUndefined()
    finishLoopRunAndJob(db, 'verified', { outcome: 'success', finishedAt: '2026-12-01T10:30:00.000Z', counters: { iterationCount: 0, totalCostUsd: 0, totalTokens: 0, totalDurationMs: 1 }, terminalFacts: terminalFactsOf(context('verified'), 'success'),
      job: { exitCode: 0, status: 'completed', totalCostUsd: null, tokensIn: null, tokensOut: null, tokensCacheRead: null, tokensCacheCreate: null, durationMs: 1, numTurns: null } })
    expect(parseLoopRunEvidenceFlags(getLoopRun(db, 'verified')!.evidence_flags)).toEqual([])
  })

  it('reserves evidence flags: none by default, a known vocabulary when set', () => {
    launch('run')
    expect(parseLoopRunEvidenceFlags(getLoopRun(db, 'run')!.evidence_flags)).toEqual([])
    setLoopRunEvidenceFlags(db, 'run', ['flaky_pass', 'accepted_with_open_findings', 'flaky_pass'])
    expect(parseLoopRunEvidenceFlags(getLoopRun(db, 'run')!.evidence_flags)).toEqual(['accepted_with_open_findings', 'flaky_pass'])
    expect(() => setLoopRunEvidenceFlags(db, 'run', ['looks_fine' as LoopRunEvidenceFlag])).toThrow(/Unknown loop run evidence flag/)
    expect(parseLoopRunEvidenceFlags('not json')).toEqual([])
    expect(parseLoopRunEvidenceFlags('["unverified","invented"]')).toEqual(['unverified'])
  })

  it('knows a committed Core event from one it never stored', () => {
    launch('run')
    appendEvent(db, 'run', 1, { event_type: 'workflow-event', source: 'stdout', payload: JSON.stringify({ type: 'workflow-event', event: { id: 'run:1', sequence: 1, type: 'step_started' } }) })
    expect(isCommittedCoreEvent(db, 'run', 'run:1')).toBe(true)
    expect(isCommittedCoreEvent(db, 'run', 'run:2')).toBe(false)
  })
})
