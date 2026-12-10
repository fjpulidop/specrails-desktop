import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { appendEvent, createJob, getJobEvents, initDb, type DbInstance } from '../../../db'
import { createDefinitionEventProjection } from '../../loops/runtime/loop-definition-events'
import type { LoopRunRequest } from '../../loops/runtime/loop-run-manager'
import {
  beginLoopRunActivity, createLoopRun, endLoopRunActivity, finishLoopRun, linkDefinitionFork, pauseLoopRun, resumeLoopRun, saveDefinitionRun, setLoopRunEvidenceFlags, updateLoopRunCounters,
} from '../../loops/runtime/loop-runs-store'
import { registerScorecardHttp } from './http'
import { readProjectScorecard, readRunScorecard } from './sqlite'

/**
 * One ticket, two attempts, as production records them:
 *  - `parent` runs 1,000 s and fails with its correction budget spent.
 *  - `fork` continues it (Continue): Core hands the fork a ledger that already holds the
 *    parent's rows, so the fork's `total_duration_ms` is cumulative (1,000 s + its own).
 *    It pauses on an approval for an hour, the app replays every earlier Core event when it
 *    resumes, and it then succeeds.
 * The scorecard must report each second, step, round and token once.
 */
const S = 1000
const T0 = Date.parse('2026-12-01T10:00:00.000Z')
const T1 = Date.parse('2026-12-01T12:00:00.000Z')
const NOW = Date.parse('2026-12-02T00:00:00.000Z')

const core = (id: string, kind: string, roleId?: string) => ({ id, type: 'core', position: { x: 0, y: 0 }, data: { kind, label: id, params: roleId ? { roleId } : {} } })
const graph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } },
    core('architect', 'role-turn', 'plan'), core('baseline', 'verify'), core('developer', 'role-turn', 'build'), core('verify', 'verify'), core('reviewer', 'role-turn', 'assess'),
    core('fixer', 'role-turn', 'correct'), core('approve', 'approval'), core('archive', 'openspec-archive'), core('verify-archive', 'verify'),
    { id: 'done', type: 'end', position: { x: 0, y: 0 }, data: { outcome: 'success' } }, { id: 'correction-exhausted', type: 'end', position: { x: 0, y: 0 }, data: { outcome: 'failure' } },
  ],
  edges: [],
  config: { maxIterations: 12, timeoutMinutes: 0, agents: { roles: { plan: { access: 'read' }, build: { access: 'write' }, assess: { access: 'read' }, correct: { access: 'write' } } } },
}

let db: DbInstance
let seq: number

function launch(runId: string, startedAtMs: number, over: Partial<Parameters<typeof createLoopRun>[1]> = {}): void {
  const startedAt = new Date(startedAtMs).toISOString()
  createLoopRun(db, { id: runId, projectId: 'p1', loopId: 'implement', loopName: 'Implement', provider: 'claude', model: 'sonnet', ticketIds: [7], iterationLimit: 12, startedAt, ...over })
  createJob(db, { id: runId, command: 'loop: implement', owner: 'loop', started_at: startedAt })
  saveDefinitionRun(db, runId, { request: { runId, projectId: 'p1', loopId: over.loopId ?? 'implement', cwd: '/fixture', provider: 'claude', model: 'sonnet', graph } as unknown as LoopRunRequest })
}

/** A recorder of one run's Core events: `deliver` feeds them to a fresh projection, as one Core process would. */
function coreRun(runId: string, baseMs: number) {
  const events: Array<Record<string, unknown>> = []
  let sequence = 0
  const at = (seconds: number) => new Date(baseMs + seconds * S).toISOString()
  const workflow = (type: string, seconds: number, extra: Record<string, unknown> = {}) => {
    sequence += 1
    events.push({ type: 'workflow-event', event: { id: `${runId}:${sequence}`, runId, sequence, type, timestamp: at(seconds), ...extra } })
  }
  const stepIdentity = (nodePath: string, visit: number) => ({ nodePath, scopeId: 'root', visit, attempt: 1, attemptId: `${runId}-${nodePath}-${visit}` })
  return {
    events,
    step(nodePath: string, startS: number, endS: number, visit = 1, end = 'step_succeeded') {
      workflow('step_started', startS, stepIdentity(nodePath, visit))
      workflow(end, endS, stepIdentity(nodePath, visit))
    },
    open(nodePath: string, startS: number, visit = 1) { workflow('step_started', startS, stepIdentity(nodePath, visit)) },
    pause(nodePath: string, atS: number, visit = 1) { workflow('step_paused', atS, { ...stepIdentity(nodePath, visit), request: { kind: 'approval' } }) },
    close(nodePath: string, atS: number, visit = 1) { workflow('step_succeeded', atS, stepIdentity(nodePath, visit)) },
    mark(type: string, atS: number) { workflow(type, atS) },
    usage(nodePath: string, visit: number, startS: number, endS: number, usage: Record<string, number | null>, provider = 'claude') {
      sequence += 1
      events.push({ type: 'runtime-efficiency-event', schemaVersion: 1, eventId: `${runId}:${sequence}`, sequence, runId, timestamp: at(endS), attemptId: `${runId}-${nodePath}-${visit}`, nodePath, kind: 'role-context',
        payload: { provider, model: 'fixture', invocationId: `${runId}-${nodePath}-${visit}-call`, ordinal: 1, durationMs: (endS - startS) * S, status: 'succeeded', toolCalls: 1, usage, startedAt: at(startS), finishedAt: at(endS) } })
    },
    /** One Core process: it replays `events.slice(0, upTo)` from the first event, as a resumed Core does. */
    deliver(startS: number, endS: number, upTo = events.length) {
      beginLoopRunActivity(db, runId, baseMs + startS * S, () => ++seq)
      const project = createDefinitionEventProjection({ db, runId, projectId: 'p1', ticketIds: [7], nextSequence: () => ++seq, broadcast: () => {} })
      events.slice(0, upTo).forEach(project)
      endLoopRunActivity(db, runId, baseMs + endS * S, () => ++seq)
    },
  }
}

function buildFixture(): void {
  // Attempt 1: fails after its only correction round.
  launch('parent', T0)
  const parent = coreRun('parent', T0)
  parent.step('architect', 0, 100)
  parent.usage('architect', 1, 0, 100, { inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 800, cacheWriteInputTokens: 50, costUsd: 0.4 })
  parent.step('baseline', 100, 150)
  parent.step('developer', 150, 550)
  parent.usage('developer', 1, 150, 550, { inputTokens: 5000, outputTokens: 700, cacheReadInputTokens: 4000, cacheWriteInputTokens: 300, costUsd: 1.1 })
  parent.step('verify', 550, 650)
  parent.step('reviewer', 650, 700)
  parent.usage('reviewer', 1, 650, 700, { inputTokens: 600, outputTokens: 60, cacheReadInputTokens: 400, cacheWriteInputTokens: 100, costUsd: 0.2 })
  parent.step('fixer', 700, 900)
  parent.usage('fixer', 1, 700, 900, { inputTokens: 900, outputTokens: 90, cacheReadInputTokens: 700, cacheWriteInputTokens: 60, costUsd: 0.3 })
  parent.step('verify', 900, 998, 2)
  parent.step('correction-exhausted', 998, 999)
  parent.deliver(0, 1000)
  finishLoopRun(db, 'parent', { outcome: 'failed', finishedAt: new Date(T0 + 1000 * S).toISOString(), counters: { totalDurationMs: 1000 * S }, terminalFacts: { endNodeId: 'correction-exhausted' } })

  // Attempt 2: a Continue fork. Its Core ledger inherits the parent's rows: Core reports a cumulative duration.
  launch('fork', T1)
  linkDefinitionFork(db, 'fork', { forkOf: 'parent', forkCut: { fromNodePath: 'fixer', revision: 12 } })
  const fork = coreRun('fork', T1)
  fork.step('fixer', 0, 150)
  fork.usage('fixer', 1, 0, 150, { inputTokens: 800, outputTokens: 80, cacheReadInputTokens: 600, cacheWriteInputTokens: 40, costUsd: 0 }, 'codex')
  fork.step('verify', 150, 250)
  fork.open('approve', 250)
  fork.pause('approve', 251)
  const beforePause = fork.events.length
  fork.deliver(0, 251)
  pauseLoopRun(db, 'fork')
  // The person approves an hour later; the resumed Core process replays every earlier event first.
  db.prepare("UPDATE events SET timestamp = ? WHERE job_id = 'fork'").run(new Date(T1 + 251 * S).toISOString())
  resumeLoopRun(db, 'fork', new Date(T1 + 3900 * S))
  fork.mark('workflow_resumed', 3900)
  fork.close('approve', 3901)
  fork.step('reviewer', 3901, 3961)
  fork.usage('reviewer', 1, 3901, 3961, { inputTokens: 500, outputTokens: 50, cacheReadInputTokens: 300, cacheWriteInputTokens: 20, costUsd: 0.15 })
  fork.step('archive', 3961, 3966)
  fork.step('verify-archive', 3966, 4066)
  fork.step('done', 4066, 4067)
  expect(beforePause).toBeLessThan(fork.events.length)
  fork.deliver(3900, 4100)
  updateLoopRunCounters(db, 'fork', { totalDurationMs: (1000 + 451) * S })
  finishLoopRun(db, 'fork', { outcome: 'success', finishedAt: new Date(T1 + 4100 * S).toISOString(), terminalFacts: { endNodeId: 'done' } })
}

beforeEach(() => {
  db = initDb(':memory:')
  seq = 0
  buildFixture()
})

describe('parent + fork + resume', () => {
  it('a resume appends no step twice', () => {
    const steps = getJobEvents(db, 'fork').filter(event => event.event_type === 'loop_step').map(event => (JSON.parse(event.payload) as { nodePath: string }).nodePath)
    expect(steps).toEqual(['fixer', 'verify', 'approve', 'reviewer', 'archive', 'verify-archive', 'done'])
    expect(getJobEvents(db, 'fork').filter(event => event.event_type === 'workflow-event')).toHaveLength(16)
  })

  it('reports the fork from its own facts: no inherited time, step, round or token', () => {
    const card = readRunScorecard(db, 'fork', NOW)!
    expect(card.attempt).toMatchObject({
      runId: 'fork', lineageId: 'parent', attemptNumber: 2, forkOf: 'parent', result: 'success', activeSource: 'measured', bucketSource: 'clipped',
      // 251 s before the approval + 200 s after it: not the 1,451 s Core's cumulative ledger reports, and not the hour it waited.
      activeMs: 451 * S, heldMs: 3649 * S,
      suiteRuns: 2, verifyRepeatRuns: 1, reviewRounds: 1, correctionRounds: 1, endNodeId: 'done', evidence: { flags: [], clean: true },
    })
    expect(card.attempt.bucketsMs).toEqual({ plan: 0, build: 0, verifyFirst: 100 * S, verifyRepeat: 100 * S, review: 60 * S, fix: 150 * S, control: (2 + 5 + 1) * S, hostTask: 0, other: 0 })
    expect(card.attempt.overheadMs).toBe((451 - 418) * S)
    expect(card.attempt.tokens.fix).toEqual({ invocations: 1, input: 800, cacheRead: 600, cacheWrite: 40, output: 80, unrecorded: 0 })
    expect(card.attempt.tokens.plan.invocations + card.attempt.tokens.build.invocations).toBe(0)
    // The fixer ran on a provider that reports a zero cost: the cost is a lower bound and says so.
    expect(card.attempt).toMatchObject({ costUsd: 0.15, costUnrecorded: 1 })
    expect(card.lineage).toMatchObject({ lineageId: 'parent', attempts: 2, delivered: true, attemptsToSuccess: 2, firstAttemptSucceeded: false, failedAttemptTaxMs: 1000 * S, activeToSuccessMs: 1451 * S, finalRunId: 'fork' })
    expect(card.lineage.runs.map(run => [run.runId, run.attemptNumber, run.result, run.activeMs])).toEqual([['parent', 1, 'failed', 1000 * S], ['fork', 2, 'success', 451 * S]])
  })

  it('reports the parent alone, with its own buckets', () => {
    const card = readRunScorecard(db, 'parent', NOW)!
    expect(card.attempt).toMatchObject({ result: 'failed', activeMs: 1000 * S, suiteRuns: 3, verifyRepeatRuns: 0, reviewRounds: 1, correctionRounds: 1, endNodeId: 'correction-exhausted', failureCode: null, costUsd: 2 })
    expect(card.attempt.bucketsMs).toEqual({ plan: 100 * S, build: 400 * S, verifyFirst: (50 + 100 + 98) * S, verifyRepeat: 0, review: 50 * S, fix: 200 * S, control: 1 * S, hostTask: 0, other: 0 })
    expect(card.attempt.evidence.clean).toBe(false)
  })

  it('aggregates without double counting', () => {
    const scorecard = readProjectScorecard(db, { nowMs: NOW, groupBy: ['loop'], includeRuns: true })
    const { total } = scorecard
    expect(total.attempts).toMatchObject({ total: 2, concluded: 2, successRate: 0.5, measured: 2 })
    // Summing total_duration_ms would give 1,000 + 1,451 = 2,451 s; the wall clock of the fork alone is 4,100 s.
    expect(total.activeMs.sum).toBe(1451 * S)
    expect(total.failedAttemptActiveMs).toBe(1000 * S)
    expect(total.bucketsMs).toEqual({ plan: 100 * S, build: 400 * S, verifyFirst: 348 * S, verifyRepeat: 100 * S, review: 110 * S, fix: 350 * S, control: 9 * S, hostTask: 0, other: 0 })
    expect(total).toMatchObject({ suiteRuns: 5, verifyRepeatRuns: 1, reviewRounds: 2, correctionRounds: 2, correctionRoundsPerAttempt: 1, costUnrecorded: 1 })
    expect(total.costUsd).toBeCloseTo(2.15)
    expect(total.tokens.fix).toMatchObject({ invocations: 2, input: 1700, cacheRead: 1300, output: 170 })
    expect(total.tokens.plan).toMatchObject({ invocations: 1, input: 1000 })
    expect(total.lineages).toMatchObject({ total: 1, delivered: 1, deliveryRate: 1, firstAttemptSuccessRate: 0, failedAttemptTaxBeforeSuccessMs: 1000 * S })
    expect(total.lineages.attemptsToSuccess).toMatchObject({ count: 1, median: 2 })
    expect(total.ends).toEqual([{ endNodeId: 'correction-exhausted', failureCode: null, result: 'failed', count: 1 }])
    expect(total.evidence).toEqual({ clean: 1, flagged: 0, stacked: 0, byFlag: {}, cleanRate: 1, flagRate: {} })
    expect(scorecard.groups).toHaveLength(1)
    expect(scorecard.groups[0].key).toEqual({ loopId: 'implement', loopName: 'Implement' })
    expect(scorecard.runs!.map(run => run.runId)).toEqual(['fork', 'parent'])
    expect(scorecard.sources).toEqual({ attempts: 2, measuredAttempts: 2, derivedAttempts: 0, truncated: false })
  })

  it('keeps the lineage whole when the window holds only the fork', () => {
    const scorecard = readProjectScorecard(db, { nowMs: NOW, since: new Date(T1 - 1).toISOString(), groupBy: [] })
    expect(scorecard.total.attempts.total).toBe(1)
    expect(scorecard.total.activeMs.sum).toBe(451 * S)
    expect(scorecard.total.lineages).toMatchObject({ total: 1, delivered: 1, failedAttemptTaxBeforeSuccessMs: 1000 * S })
    expect(readProjectScorecard(db, { nowMs: NOW, until: new Date(T0).toISOString() }).total.attempts.total).toBe(0)
  })

  it('reports the effort the roles really got, next to the one the launch asked for', () => {
    // The row keeps the requested level; the run froze that the provider default ran.
    db.prepare("UPDATE loop_runs SET reasoning_effort = 'high', runtime_metadata_json = ? WHERE id = 'fork'").run(JSON.stringify({ source: 'definition', launchEffort: { requested: 'high', applied: null, outcome: 'default-unconfirmed' } }))
    expect(readRunScorecard(db, 'fork', NOW)!.attempt).toMatchObject({ effort: null, effortRequested: 'high' })
    db.prepare("UPDATE loop_runs SET runtime_metadata_json = ? WHERE id = 'fork'").run(JSON.stringify({ source: 'definition', launchEffort: { requested: 'high', applied: 'high', outcome: 'default-applied' } }))
    expect(readRunScorecard(db, 'fork', NOW)!.attempt).toMatchObject({ effort: 'high', effortRequested: 'high' })
    // A Settings default sent to Core as a preference: Core's record of each call says what was applied.
    db.prepare("UPDATE loop_runs SET runtime_metadata_json = ? WHERE id = 'fork'").run(JSON.stringify({ source: 'definition', launchEffort: { requested: 'high', applied: null, outcome: 'default-preferred' } }))
    expect(readRunScorecard(db, 'fork', NOW)!.attempt).toMatchObject({ effort: null, effortRequested: 'high' })
    const settled = (id: string, appliedEffort: string | null) => appendEvent(db, 'fork', 9000 + Number(id), { event_type: 'runtime-efficiency-event', source: 'stdout', payload: JSON.stringify({ type: 'runtime-efficiency-event', kind: 'role-context', eventId: `fork:e${id}`,
      payload: { role: 'developer', requestedEffort: 'high', appliedEffort, effortMode: 'preference', effortOutcome: appliedEffort ? 'confirmed' : 'provider-default' } }) })
    settled('1', 'high')
    expect(readRunScorecard(db, 'fork', NOW)!.attempt).toMatchObject({ effort: 'high', effortRequested: 'high' })
    // One call fell back to the provider default: the attempt no longer ran at one level.
    settled('2', null)
    expect(readRunScorecard(db, 'fork', NOW)!.attempt).toMatchObject({ effort: null, effortRequested: 'high' })
    db.prepare("UPDATE loop_runs SET runtime_metadata_json = ? WHERE id = 'fork'").run(JSON.stringify({ source: 'definition', launchEffort: { requested: 'high', applied: 'high', outcome: 'default-applied' } }))
    // A run that recorded nothing (an earlier build), or something unreadable, only has the requested level.
    db.prepare("UPDATE loop_runs SET reasoning_effort = 'medium' WHERE id = 'parent'").run()
    expect(readRunScorecard(db, 'parent', NOW)!.attempt).toMatchObject({ effort: 'medium', effortRequested: 'medium' })
    db.prepare("UPDATE loop_runs SET runtime_metadata_json = '{not json' WHERE id = 'parent'").run()
    expect(readRunScorecard(db, 'parent', NOW)!.attempt).toMatchObject({ effort: 'medium', effortRequested: 'medium' })
    expect(readProjectScorecard(db, { nowMs: NOW, includeRuns: true }).runs!.map(run => [run.runId, run.effort, run.effortRequested])).toEqual([['fork', 'high', 'high'], ['parent', 'medium', 'medium']])
  })

  it('reports the speed experiments of the graph each attempt was launched with', () => {
    db.prepare("UPDATE loop_runs SET run_request_json = ? WHERE id = 'fork'").run(JSON.stringify({ graph: { config: { experiments: ['focused-checks', 'failure-set', 7] } } }))
    db.prepare("UPDATE loop_runs SET run_request_json = '{not json' WHERE id = 'parent'").run()
    expect(readRunScorecard(db, 'fork', NOW)!.attempt.experiments).toEqual(['focused-checks', 'failure-set'])
    expect(readRunScorecard(db, 'parent', NOW)!.attempt.experiments).toEqual([])
  })

  it('does not count a delivery whose verification was left to CI as a clean one', () => {
    launch('ci', T1 + 5000 * S, { loopId: 'flow-spec', loopName: 'Intent to spec', ticketIds: [11] })
    // As the settlement writes it when the run ends through `done-unverified`.
    finishLoopRun(db, 'ci', { outcome: 'success', finishedAt: new Date(T1 + 5100 * S).toISOString(), terminalFacts: { endNodeId: 'done-unverified', evidenceFlags: ['unverified'] } })
    expect(readRunScorecard(db, 'ci', NOW)!.attempt.evidence).toEqual({ flags: ['unverified'], clean: false, stacked: false })
    expect(readProjectScorecard(db, { nowMs: NOW, loopId: 'flow-spec' }).total.evidence).toEqual({ clean: 0, flagged: 1, stacked: 0, byFlag: { unverified: 1 }, cleanRate: 0, flagRate: { unverified: 1 } })
  })

  it('reads the relaxations of the settlement record with the stored flags, and counts a stacked delivery apart', () => {
    setLoopRunEvidenceFlags(db, 'fork', ['flaky_pass'])
    // The settlement's own record also holds what the column does not (a re-emitted reply).
    appendEvent(db, 'fork', ++seq, { event_type: 'loop_evidence', source: 'stdout', payload: JSON.stringify({ version: 1, flags: ['flaky_pass', 'structured_reemit', 'NOT A FLAG', 7] }) })
    expect(readRunScorecard(db, 'fork', NOW)!.attempt.evidence).toEqual({ flags: ['flaky_pass', 'structured_reemit'], clean: false, stacked: true })
    const total = readProjectScorecard(db, { nowMs: NOW }).total
    expect(total.evidence).toMatchObject({ clean: 0, flagged: 1, stacked: 1, cleanRate: 0, flagRate: { flaky_pass: 1, structured_reemit: 1 } })
    // The lineage was delivered, but not cleanly.
    expect(total.lineages).toMatchObject({ delivered: 1, deliveryRate: 1, deliveredClean: 0, cleanDeliveryRate: 0, deliveredStacked: 1, deliveredByFlag: { flaky_pass: 1, structured_reemit: 1 } })
    // An unreadable record never hides the stored flags.
    appendEvent(db, 'fork', ++seq, { event_type: 'loop_evidence', source: 'stdout', payload: '{not json' })
    expect(readRunScorecard(db, 'fork', NOW)!.attempt.evidence.flags).toEqual(['flaky_pass'])
  })

  it('tells a clean delivery from a qualified one, and filters by loop and provider', () => {
    setLoopRunEvidenceFlags(db, 'fork', ['accepted_with_open_findings'])
    expect(readProjectScorecard(db, { nowMs: NOW }).total.evidence).toEqual({ clean: 0, flagged: 1, stacked: 0, byFlag: { accepted_with_open_findings: 1 }, cleanRate: 0, flagRate: { accepted_with_open_findings: 1 } })
    expect(readRunScorecard(db, 'fork', NOW)!.attempt.evidence).toEqual({ flags: ['accepted_with_open_findings'], clean: false, stacked: false })
    launch('spec', T1, { loopId: 'flow-spec', loopName: 'Intent to spec', provider: 'codex', ticketIds: [9] })
    expect(readProjectScorecard(db, { nowMs: NOW, loopId: 'flow-spec' }).total.attempts).toMatchObject({ total: 1, inProgress: 1, concluded: 0, successRate: null })
    expect(readProjectScorecard(db, { nowMs: NOW, provider: 'claude' }).total.attempts.total).toBe(2)
    expect(readProjectScorecard(db, { nowMs: NOW, limit: 1 }).sources).toMatchObject({ attempts: 1, truncated: true })
  })

  it('derives the active time of a row recorded before the bookkeeping, and says so', () => {
    db.prepare("UPDATE loop_runs SET active_ms = NULL WHERE id = 'fork'").run()
    const card = readRunScorecard(db, 'fork', NOW)!.attempt
    // Wall clock 4,100 s minus the 3,649 s it was held.
    expect(card).toMatchObject({ activeMs: 451 * S, activeSource: 'derived', bucketSource: 'unclipped', overheadMs: null })
    expect(readRunScorecard(db, 'missing', NOW)).toBeNull()
  })
})

describe('HTTP', () => {
  const app = () => { const router = express.Router(); registerScorecardHttp(router, () => db, () => NOW); return express().use('/api/projects', router) }

  it('serves the aggregated scorecard and one run', async () => {
    const aggregated = await request(app()).get('/api/projects/p1/analytics/scorecard?groupBy=loop,provider&runs=1')
    expect(aggregated.status).toBe(200)
    expect(aggregated.body).toMatchObject({ version: 2, groupBy: ['loop', 'provider'], total: { attempts: { total: 2 }, activeMs: { sum: 1451 * S } }, sources: { attempts: 2 } })
    expect(aggregated.body.window.since).toBe(new Date(NOW - 30 * 86_400_000).toISOString())
    expect(aggregated.body.runs).toHaveLength(2)
    const run = await request(app()).get('/api/projects/p1/analytics/scorecard/runs/fork')
    expect(run.body).toMatchObject({ attempt: { runId: 'fork', activeMs: 451 * S }, lineage: { attemptsToSuccess: 2 } })
    expect((await request(app()).get('/api/projects/p1/analytics/scorecard/runs/nope')).status).toBe(404)
  })

  it('serves and changes the receipt-carry policy of the project', async () => {
    const json = () => express().use(express.json()).use('/api/projects', (() => { const router = express.Router(); registerScorecardHttp(router, () => db, () => NOW); return router })())
    const initial = await request(json()).get('/api/projects/p1/analytics/receipt-carry')
    // Out of the box a project measures, and a loop that earns it is promoted by itself.
    expect(initial.body.receiptCarry).toMatchObject({ mode: 'compare', autoPromote: true, promoteAfter: 5, sampleEvery: 20, loops: [], history: [] })
    const changed = await request(json()).put('/api/projects/p1/analytics/receipt-carry').send({ mode: 'off', promoteAfter: 3 })
    expect(changed.status).toBe(200)
    expect(changed.body.receiptCarry).toMatchObject({ mode: 'off', promoteAfter: 3, history: [{ event: 'set', reason: 'person', mode: 'off', at: new Date(NOW).toISOString() }] })
    expect((await request(json()).get('/api/projects/p1/analytics/receipt-carry')).body.receiptCarry.mode).toBe('off')
    for (const body of [{ mode: 'always' }, { promoteAfter: 1 }, { sampleEvery: 1.5 }, { autoPromote: 'yes' }, { trust: true }]) {
      const refused = await request(json()).put('/api/projects/p1/analytics/receipt-carry').send(body)
      expect([refused.status, typeof refused.body.error], JSON.stringify(body)).toEqual([400, 'string'])
    }
    // A refused change leaves the stored policy as it was.
    expect((await request(json()).get('/api/projects/p1/analytics/receipt-carry')).body.receiptCarry).toMatchObject({ mode: 'off', promoteAfter: 3 })
  })

  it('applies the window and rejects a malformed query', async () => {
    const custom = await request(app()).get(`/api/projects/p1/analytics/scorecard?period=custom&from=${encodeURIComponent(new Date(T1 - 1).toISOString())}&to=${encodeURIComponent(new Date(NOW).toISOString())}&groupBy=none`)
    expect(custom.body).toMatchObject({ groupBy: [], groups: [], total: { attempts: { total: 1 } } })
    expect(custom.body.runs).toBeUndefined()
    expect((await request(app()).get('/api/projects/p1/analytics/scorecard?period=all')).body.window).toEqual({ since: null, until: null })
    for (const query of ['period=yesterday', 'period=custom', 'period=custom&from=nonsense&to=2026-12-02', 'groupBy=color', 'limit=0', 'limit=abc']) {
      expect((await request(app()).get(`/api/projects/p1/analytics/scorecard?${query}`)).status, query).toBe(400)
    }
  })
})
