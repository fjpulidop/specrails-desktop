import { describe, expect, it } from 'vitest'
import {
  aggregateScorecards, attemptActiveMs, attemptResult, attemptScorecard, classifyNode, distribution, lineageSummary, mergeWindows, timeBuckets,
  type AttemptFacts, type AttemptScorecard, type LineageAttempt, type NodeFacts, type StepSpan,
} from './domain'

const node = (kind: string, roleId: string | null = null, access: 'read' | 'write' | null = null): NodeFacts => ({ kind, roleId, access })
const IMPLEMENT = new Map<string, NodeFacts>([
  ['architect', node('role-turn', 'plan', 'read')], ['validate', node('openspec-validate')], ['baseline', node('verify')],
  ['developer', node('role-turn', 'build', 'write')], ['verify', node('verify')], ['reviewer', node('role-turn', 'assess', 'read')],
  ['review-policy', node('condition')], ['fixer', node('role-turn', 'correct', 'write')], ['approve', node('approval')],
  ['archive', node('openspec-archive')], ['verify-archive', node('verify')], ['done', node('end')],
])
const S = 1000
let nextIndex = 0
const step = (nodeId: string, startS: number, endS: number | null): StepSpan => ({ index: ++nextIndex, nodeId, startedAtMs: startS * S, endedAtMs: endS === null ? null : endS * S })

describe('classifyNode', () => {
  it('classifies the built-in loops by node, a custom loop by role, and the rest by kind', () => {
    expect(['architect', 'developer', 'unblock', 'reviewer', 'fixer'].map(id => classifyNode(id, IMPLEMENT.get(id) ?? node('role-turn')))).toEqual(['plan', 'build', 'build', 'review', 'fix'])
    expect(classifyNode('derive', node('derive-change'))).toBe('plan')
    expect(classifyNode('tag', node('role-turn', 'developer', 'write'))).toBe('build')
    expect(classifyNode('fix', node('role-turn', 'developer', 'write'))).toBe('fix')
    expect(classifyNode('my-critic', node('role-turn', 'assess', 'read'))).toBe('review')
    expect(classifyNode('summarise', node('role-turn', 'narrator', 'read'))).toBe('other')
    expect(classifyNode('spec', node('derive-change'))).toBe('plan')
    expect(classifyNode('local', node('verify'))).toBe('verify')
    expect(classifyNode('checks', node('host-task'))).toBe('hostTask')
    expect(['condition', 'assign', 'question', 'approval', 'end', 'artifact-contract', 'openspec-archive'].map(kind => classifyNode('x', node(kind)))).toEqual(Array(7).fill('control'))
    // A scoped path is classified by its last segment; an inherited object key is not a node.
    expect(classifyNode('reviews/reviewer', node('role-turn'))).toBe('review')
    expect(classifyNode('constructor', node('role-turn', 'toString'))).toBe('other')
    expect(classifyNode('unknown-step', undefined)).toBe('other')
  })
})

describe('timeBuckets', () => {
  it('splits suite runs into first and repeat per candidate', () => {
    const steps = [
      step('architect', 0, 100), step('baseline', 100, 150), step('developer', 150, 550), step('verify', 550, 650), step('reviewer', 650, 700),
      step('review-policy', 700, 701), step('fixer', 701, 901), step('verify', 901, 1001), step('reviewer', 1001, 1041),
      step('archive', 1041, 1046), step('verify-archive', 1046, 1146), step('done', 1146, 1147),
    ]
    const result = timeBuckets(steps, IMPLEMENT, null)
    expect(result.bucketsMs).toEqual({ plan: 100 * S, build: 400 * S, verifyFirst: 250 * S, verifyRepeat: 100 * S, review: 90 * S, fix: 200 * S, control: 7 * S, hostTask: 0, other: 0 })
    expect(result).toMatchObject({ suiteRuns: 4, verifyRepeatRuns: 1, reviewRounds: 2, correctionRounds: 1 })
  })

  it('counts a second suite run on an unchanged candidate as a repeat', () => {
    const result = timeBuckets([step('developer', 0, 10), step('verify', 10, 20), step('verify', 20, 30), step('reviewer', 30, 40), step('verify', 40, 50)], IMPLEMENT, null)
    expect(result.bucketsMs).toMatchObject({ verifyFirst: 10 * S, verifyRepeat: 20 * S })
    expect(result.verifyRepeatRuns).toBe(2)
  })

  it('counts a step only while a Core process was alive', () => {
    // The approval paused at 101 s; the person answered an hour later; the developer was cut by a crash.
    const steps = [step('fixer', 0, 100), step('approve', 100, 3702), step('developer', 3702, 9000), step('verify', 9000, null)]
    const windows = [{ startMs: 0, endMs: 101 * S }, { startMs: 3700 * S, endMs: 3800 * S }, { startMs: 9000 * S, endMs: 9050 * S }]
    const result = timeBuckets(steps, IMPLEMENT, windows)
    expect(result.bucketsMs).toMatchObject({ fix: 100 * S, control: 3 * S, build: 98 * S, verifyFirst: 50 * S })
    // The raw step log would have charged the wait to the steps.
    expect(timeBuckets(steps, IMPLEMENT, null).bucketsMs).toMatchObject({ control: 3602 * S, build: 5298 * S, verifyFirst: 0 })
  })

  it('merges overlapping windows so nothing is counted twice', () => {
    expect(mergeWindows([{ startMs: 50, endMs: 150 }, { startMs: 0, endMs: 100 }, { startMs: 300, endMs: 300 }, { startMs: 200, endMs: 250 }])).toEqual([{ startMs: 0, endMs: 150 }, { startMs: 200, endMs: 250 }])
    expect(timeBuckets([step('developer', 0, 200)], IMPLEMENT, [{ startMs: 0, endMs: 100 * S }, { startMs: 50 * S, endMs: 150 * S }]).bucketsMs.build).toBe(150 * S)
  })

  it('a step still waiting on its pause has run until the pause', () => {
    expect(timeBuckets([{ index: 1, nodeId: 'approve', startedAtMs: 0, endedAtMs: null, pausedAtMs: 2 * S }], IMPLEMENT, null).bucketsMs.control).toBe(2 * S)
  })
})

const facts = (over: Partial<AttemptFacts> = {}): AttemptFacts => ({
  runId: 'r1', projectId: 'p1', loopId: 'implement', loopName: 'Implement', provider: 'claude', model: 'sonnet', effort: 'high', lineageId: 'r1', attemptNumber: 1, forkOf: null,
  status: 'completed', outcome: 'success', startedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T11:00:00.000Z', heldMs: 0, activeMs: null, activeSinceMs: null,
  endNodeId: 'done', failureCode: null, failureClass: null, failureActor: null, evidenceFlags: [], experiments: [], ...over,
})

describe('attempt', () => {
  it('maps outcomes without calling a held or running attempt a failure', () => {
    expect([['completed', 'success'], ['completed', 'failed'], ['completed', 'stopped'], ['completed', 'blocked'], ['completed', 'stalled'], ['completed', 'max-cost'], ['completed', null], ['paused', null], ['running', null]]
      .map(([status, outcome]) => attemptResult(status!, outcome))).toEqual(['success', 'failed', 'stopped', 'blocked', 'stalled', 'limit', 'failed', 'in_progress', 'in_progress'])
  })

  it('uses the measured active time, and derives one for an older row from wall clock minus held time', () => {
    expect(attemptActiveMs(facts({ activeMs: 90_000 }), 0)).toEqual({ activeMs: 90_000, activeSource: 'measured' })
    expect(attemptActiveMs(facts({ heldMs: 600_000 }), 0)).toEqual({ activeMs: 3_000_000, activeSource: 'derived' })
    const now = Date.parse('2026-12-01T10:10:00.000Z')
    expect(attemptActiveMs(facts({ status: 'running', outcome: null, finishedAt: null, activeMs: 30_000, activeSinceMs: now - 5_000 }), now)).toEqual({ activeMs: 35_000, activeSource: 'measured' })
  })

  it('reports tokens per role as recorded and never prices a missing cost at zero', () => {
    const card = attemptScorecard({
      attempt: facts({ activeMs: 600 * S }), nodes: IMPLEMENT, steps: [step('architect', 0, 100), step('developer', 100, 500)], windows: [{ startMs: 0, endMs: 600 * S }], nowMs: 0,
      invocations: [
        { nodeId: 'architect', inputTokens: 1000, cacheReadTokens: 800, cacheWriteTokens: 50, outputTokens: 100, costUsd: 0.5, costEstimated: false },
        { nodeId: 'developer', inputTokens: 5000, cacheReadTokens: 4000, cacheWriteTokens: null, outputTokens: 700, costUsd: 0, costEstimated: false },
        { nodeId: 'developer', inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, costUsd: null, costEstimated: false },
      ],
    })
    expect(card.tokens.plan).toEqual({ invocations: 1, input: 1000, cacheRead: 800, cacheWrite: 50, output: 100, unrecorded: 0 })
    expect(card.tokens.build).toEqual({ invocations: 2, input: 5000, cacheRead: 4000, cacheWrite: 0, output: 700, unrecorded: 1 })
    expect(card).toMatchObject({ costUsd: 0.5, costUnrecorded: 1, bucketSource: 'clipped', overheadMs: 100 * S, evidence: { flags: [], clean: true } })
    expect(attemptScorecard({ attempt: facts({ evidenceFlags: ['flaky_pass'] }), nodes: IMPLEMENT, steps: [], windows: [], invocations: [], nowMs: 0 }))
      .toMatchObject({ costUsd: null, bucketSource: 'unclipped', overheadMs: null, evidence: { flags: ['flaky_pass'], clean: false } })
    // More than one relaxation at once is said apart; a failure is never clean nor stacked.
    expect(attemptScorecard({ attempt: facts({ evidenceFlags: ['flaky_pass', 'carried_receipt'] }), nodes: IMPLEMENT, steps: [], windows: [], invocations: [], nowMs: 0 }).evidence).toEqual({ flags: ['flaky_pass', 'carried_receipt'], clean: false, stacked: true })
    expect(attemptScorecard({ attempt: facts({ outcome: 'failed', evidenceFlags: ['flaky_pass', 'carried_receipt'] }), nodes: IMPLEMENT, steps: [], windows: [], invocations: [], nowMs: 0 }).evidence).toMatchObject({ clean: false, stacked: false })
  })
})

const attempt = (runId: string, lineageId: string, attemptNumber: number, result: LineageAttempt['result'], activeS: number, over: Partial<LineageAttempt> = {}): LineageAttempt => ({
  runId, lineageId, attemptNumber, result, activeMs: activeS * S, startedAt: `2026-12-0${attemptNumber}T10:00:00.000Z`, projectId: 'p1', loopId: 'implement', loopName: 'Implement', provider: 'claude', ...over,
})

describe('lineage', () => {
  it('charges the attempts before the first success, and only those', () => {
    const summary = lineageSummary([attempt('c', 'L', 3, 'success', 500), attempt('a', 'L', 1, 'failed', 1000), attempt('b', 'L', 2, 'stopped', 200), attempt('d', 'L', 4, 'failed', 9999)])
    expect(summary).toMatchObject({ attempts: 4, delivered: true, attemptsToSuccess: 3, firstAttemptSucceeded: false, failedAttemptTaxMs: 1200 * S, activeToSuccessMs: 1700 * S })
    expect(summary.finalAttempt.runId).toBe('c')
  })

  it('handles a first-attempt success, an undelivered lineage and an attempt still in progress', () => {
    expect(lineageSummary([attempt('a', 'L', 1, 'success', 300)])).toMatchObject({ attemptsToSuccess: 1, firstAttemptSucceeded: true, failedAttemptTaxMs: 0, activeToSuccessMs: 300 * S })
    expect(lineageSummary([attempt('a', 'L', 1, 'failed', 300), attempt('b', 'L', 2, 'blocked', 100)])).toMatchObject({ delivered: false, attemptsToSuccess: null, failedAttemptTaxMs: 400 * S, activeToSuccessMs: null, inProgress: false })
    expect(lineageSummary([attempt('a', 'L', 1, 'in_progress', 300)])).toMatchObject({ attempts: 0, delivered: false, inProgress: true, firstAttemptSucceeded: null, failedAttemptTaxMs: 0 })
    expect(() => lineageSummary([])).toThrow()
  })
})

describe('aggregate', () => {
  const card = (base: LineageAttempt, over: Partial<AttemptScorecard> = {}): AttemptScorecard => ({
    ...attemptScorecard({ attempt: facts({ runId: base.runId, lineageId: base.lineageId, attemptNumber: base.attemptNumber, provider: base.provider, loopId: base.loopId, startedAt: base.startedAt, activeMs: base.activeMs,
      status: base.result === 'in_progress' ? 'running' : 'completed', outcome: base.result === 'in_progress' ? null : base.result }), nodes: IMPLEMENT, steps: [], windows: [], invocations: [], nowMs: 0 }),
    ...over,
  })

  it('reports rates, the failed-attempt tax and where failures ended, per group and in total', () => {
    const all = [
      attempt('a1', 'A', 1, 'failed', 1000), attempt('a2', 'A', 2, 'success', 500, { provider: 'codex' }),
      attempt('b1', 'B', 1, 'success', 300), attempt('c1', 'C', 1, 'failed', 200), attempt('d1', 'D', 1, 'in_progress', 50),
    ]
    const cards = all.map(item => card(item, item.runId === 'a1' ? { endNodeId: 'correction-exhausted', correctionRounds: 3 } : item.runId === 'c1' ? { endNodeId: 'developer', failureCode: 'idle_timeout' } : item.runId === 'b1' ? { evidence: { flags: ['flaky_pass'], clean: false, stacked: false } } : {}))
    const { total, groups } = aggregateScorecards({ attempts: cards, lineageAttempts: all, groupBy: ['provider'] })
    expect(total.attempts).toMatchObject({ total: 5, concluded: 4, inProgress: 1, successRate: 0.5, byResult: { success: 2, failed: 2 } })
    expect(total.activeMs.sum).toBe(2000 * S)
    expect(total).toMatchObject({ failedAttemptActiveMs: 1200 * S, failedAttemptShare: 0.6, correctionRounds: 3, correctionRoundsPerAttempt: 0.75, evidence: { clean: 1, flagged: 1, byFlag: { flaky_pass: 1 } } })
    expect(total.ends).toEqual([{ endNodeId: 'correction-exhausted', failureCode: null, result: 'failed', count: 1 }, { endNodeId: 'developer', failureCode: 'idle_timeout', result: 'failed', count: 1 }])
    expect(total.lineages).toMatchObject({ total: 4, delivered: 2, inProgress: 1, firstAttemptSuccessRate: 1 / 3, failedAttemptTaxBeforeSuccessMs: 1000 * S })
    expect(total.lineages.deliveryRate).toBeCloseTo(2 / 3)
    expect(total.lineages.attemptsToSuccess).toMatchObject({ count: 2, mean: 1.5, max: 2 })
    expect(total.lineages.activeToSuccessMs).toMatchObject({ median: 300 * S, max: 1500 * S })
    // Lineage A is counted where it succeeded (codex); its failed first attempt is a claude attempt.
    const claude = groups.find(group => group.key.provider === 'claude')!, codex = groups.find(group => group.key.provider === 'codex')!
    expect([claude.attempts.total, claude.lineages.total, codex.attempts.total, codex.lineages.total]).toEqual([4, 3, 1, 1])
    expect(codex.lineages.attemptsToSuccess.max).toBe(2)
  })

  it('keeps flagged deliveries out of the clean delivery rate and reports each relaxation apart', () => {
    // Five decided lineages: a clean delivery, a flaky pass, a carried receipt, one resting on two relaxations, one not delivered.
    const all = [
      attempt('clean', 'A', 1, 'success', 100), attempt('flaky', 'B', 1, 'success', 100, { evidenceFlags: ['flaky_pass'] }),
      attempt('carried', 'C', 1, 'success', 100, { evidenceFlags: ['carried_receipt'] }),
      attempt('retry', 'D', 1, 'failed', 400), attempt('both', 'D', 2, 'success', 100, { evidenceFlags: ['flaky_pass', 'accepted_with_open_findings'] }),
      attempt('lost', 'E', 1, 'failed', 300),
    ]
    const cards = all.map(item => card(item, item.evidenceFlags ? { evidence: { flags: [...item.evidenceFlags], clean: false, stacked: item.evidenceFlags.length > 1 } } : {}))
    const { total } = aggregateScorecards({ attempts: cards, lineageAttempts: all, groupBy: [] })
    expect(total.evidence).toEqual({
      clean: 1, flagged: 3, stacked: 1, byFlag: { flaky_pass: 2, carried_receipt: 1, accepted_with_open_findings: 1 }, cleanRate: 0.25,
      flagRate: { flaky_pass: 0.5, carried_receipt: 0.25, accepted_with_open_findings: 0.25 },
    })
    // Every delivery counts in the delivery rate; only the unflagged one in the clean rate.
    expect(total.lineages).toMatchObject({ total: 5, delivered: 4, deliveryRate: 0.8, deliveredClean: 1, cleanDeliveryRate: 0.2, deliveredStacked: 1,
      deliveredByFlag: { flaky_pass: 2, carried_receipt: 1, accepted_with_open_findings: 1 }, deliveryFlagRate: { flaky_pass: 0.5, carried_receipt: 0.25, accepted_with_open_findings: 0.25 } })
    // First-attempt success and the failed-attempt tax do not read the flags.
    expect(total.lineages.firstAttemptSuccessRate).toBe(0.6)
    expect(total.lineages.failedAttemptTaxBeforeSuccessMs).toBe(400 * S)
    expect(total.failedAttemptActiveMs).toBe(700 * S)
  })

  it('judges a lineage by the attempt that delivered it, not by a later or an earlier one', () => {
    const summary = lineageSummary([attempt('a', 'L', 1, 'failed', 10, { evidenceFlags: ['flaky_pass'] }), attempt('b', 'L', 2, 'success', 10), attempt('c', 'L', 3, 'success', 10, { evidenceFlags: ['unverified'] })])
    expect(summary).toMatchObject({ delivered: true, deliveredClean: true, deliveryFlags: [] })
    expect(lineageSummary([attempt('a', 'L', 1, 'success', 10, { evidenceFlags: ['carried_receipt', 'carried_receipt'] })])).toMatchObject({ deliveredClean: false, deliveryFlags: ['carried_receipt'] })
    expect(lineageSummary([attempt('a', 'L', 1, 'failed', 10)])).toMatchObject({ delivered: false, deliveredClean: false, deliveryFlags: [] })
    const none = aggregateScorecards({ attempts: [], lineageAttempts: [], groupBy: [] }).total
    expect([none.evidence.cleanRate, none.lineages.cleanDeliveryRate, none.lineages.deliveredClean]).toEqual([null, null, 0])
  })

  it('never cuts a lineage by the window: earlier attempts still count towards the success', () => {
    const earlier = attempt('old', 'L', 1, 'failed', 4000, { startedAt: '2026-10-01T10:00:00.000Z' }), recent = attempt('new', 'L', 2, 'success', 100)
    const { total } = aggregateScorecards({ attempts: [card(recent)], lineageAttempts: [earlier, recent, attempt('x', 'unrelated', 1, 'failed', 77)], groupBy: [] })
    expect(total.attempts.total).toBe(1)
    expect(total.lineages).toMatchObject({ total: 1, delivered: 1, failedAttemptTaxBeforeSuccessMs: 4000 * S })
    expect(total.lineages.attemptsToSuccess.max).toBe(2)
  })

  it('groups by loop, day and week', () => {
    const all = [attempt('a', 'A', 1, 'success', 10, { startedAt: '2026-12-06T23:30:00.000Z' }), attempt('b', 'B', 1, 'success', 10, { startedAt: '2026-12-07T00:30:00.000Z', loopId: 'flow-spec' })]
    const by = (groupBy: Parameters<typeof aggregateScorecards>[0]['groupBy']) => aggregateScorecards({ attempts: all.map(item => card(item)), lineageAttempts: all, groupBy }).groups.map(group => group.key)
    expect(by(['day']).map(key => key.day).sort()).toEqual(['2026-12-06', '2026-12-07'])
    // 2026-12-06 is a Sunday: it belongs to the week that began on Monday 2026-11-30.
    expect(by(['week']).map(key => key.week).sort()).toEqual(['2026-11-30', '2026-12-07'])
    expect(by(['loop']).map(key => key.loopId).sort()).toEqual(['flow-spec', 'implement'])
  })

  it('summarises a distribution with nearest-rank percentiles', () => {
    expect(distribution([])).toEqual({ count: 0, sum: 0, mean: null, median: null, p90: null, max: null })
    expect(distribution([5, 1, 3, 2, 4, 10, 9, 8, 7, 6])).toEqual({ count: 10, sum: 55, mean: 5.5, median: 5, p90: 9, max: 10 })
  })
})
