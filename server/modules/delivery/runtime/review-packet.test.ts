import { freezeFollowUp, parseFollowUpInput } from './pr-follow-up'
import { describe, it, expect, beforeEach } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { createPrDelivery, getPrDelivery, toPrDecisionCardEnvelope, toPrDeliverySnapshot, toRailPrStateMessage, transitionDecision, type DeliverBranchRecord } from './rail-pr-store'
import type { DeliverySettleEvidence } from './delivery-evidence'
import {
  DRIFT_REVISION_COUNT,
  HUMAN_REVIEW_BAND,
  composeReviewPacket,
  measureDeliveryChanges,
  deliveredWithoutLocalVerification,
  computeDriftNudges,
  packetHasUnsourcedNumericClaim,
  selectVariant,
  type PacketVersion,
} from './review-packet'

let db: DbInstance
beforeEach(() => { db = initDb(':memory:') })

const SPEC = (id: number, title: string) => ({
  ticketId: id,
  title,
  description: `We cannot log in today.\n\nAdd a login form with validation.`,
  labels: ['auth'],
})

function unit(over: Partial<DeliverBranchRecord> = {}): DeliverBranchRecord {
  return {
    ticketId: 1, branch: 'feat/1-login', succeeded: true, runId: 'run-1',
    implementationOutcome: 'succeeded', deliveryOutcome: 'ready',
    initialSha: 'a'.repeat(40), finalSha: 'b'.repeat(40), changed: true,
    failureCode: null, branchOwnership: 'created', worktreePath: '/wt/1',
    ...over,
  }
}

function evidence(over: Partial<DeliverySettleEvidence['units'][number]> = {}, harvest: DeliverySettleEvidence['harvest'] = 'ok'): DeliverySettleEvidence {
  return {
    schemaVersion: 1,
    harvest,
    harvestedAt: '2026-07-27T12:00:00.000Z',
    units: [{
      ticketId: 1, runId: 'run-1', sentinel: 'pass', sentinelDetail: null,
      verifyTail: 'ran the suite\nVERIFICATION: PASS', confidence: null,
      ...over,
    }],
  }
}

function churn(rows: Array<{ path: string; added?: number; removed?: number; runId?: string; repositoryId?: string }>): void {
  for (const row of rows) {
    const id = db.prepare('INSERT INTO file_provenance(file_path, job_id, kind, at, repository_id) VALUES (?, ?, ?, ?, ?)')
      .run(row.path, row.runId ?? 'run-1', 'modified', 1, row.repositoryId ?? null).lastInsertRowid
    db.prepare(`
      INSERT INTO file_story_contributions (provenance_id, job_id, file_path, added_lines, removed_lines)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, row.runId ?? 'run-1', row.path, row.added ?? 10, row.removed ?? 2)
  }
}

function delivery(over: {
  ticketIds?: number[]
  units?: DeliverBranchRecord[]
  runIds?: string[]
  snapshot?: Array<ReturnType<typeof SPEC>>
  evidence?: DeliverySettleEvidence | null
  decision?: 'on_review' | 'no_changes' | 'implementation_failed' | 'pr_draft'
  implementationOutcome?: 'succeeded' | 'failed' | 'partially_succeeded'
  deliveryOutcome?: 'ready' | 'no_changes' | 'partial' | 'not_started'
  statusCode?: string | null
} = {}) {
  const ticketIds = over.ticketIds ?? [1]
  createPrDelivery(db, {
    id: 'del-1', railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
    ticketIds, baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    specSnapshot: over.snapshot ?? ticketIds.map((id) => SPEC(id, `Ticket ${id}`)),
  })
  transitionDecision(db, 'del-1', 'building', over.decision ?? 'on_review', {
    branches: over.units ?? [unit()],
    runIds: over.runIds ?? ['run-1'],
    implementationOutcome: over.implementationOutcome ?? 'succeeded',
    deliveryOutcome: over.deliveryOutcome ?? 'ready',
    statusCode: (over.statusCode ?? 'ready_for_review') as never,
    ...(over.evidence === undefined ? { settleEvidence: evidence() } : over.evidence === null ? {} : { settleEvidence: over.evidence }),
  })
  return composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
}

describe('what the delivery changed', () => {
  it('shows the delivered proposal\'s What Changes and Why for its ticket', () => {
    const packet = delivery({ evidence: evidence({ changeSummary: { change: 'add-weeks', why: 'Callers convert days by hand.', whatChanges: '- `parse()` accepts `w` and `d`.' } }) })
    expect(packet.sections[0]).toMatchObject({ whatChanged: '- `parse()` accepts `w` and `d`.', whyChanged: 'Callers convert days by hand.' })
  })
  it('stays null without a harvested proposal', () => {
    expect(delivery().sections[0]).toMatchObject({ whatChanged: null, whyChanged: null })
  })
})

describe('selectVariant', () => {
  const row = (over: Record<string, unknown>) => ({
    decision: 'on_review', implementation_outcome: 'succeeded', delivery_outcome: 'ready', status_code: null,
    ...over,
  }) as never

  it('no-changes wins over success', () => {
    expect(selectVariant(row({ delivery_outcome: 'no_changes' }), [])).toBe('no-changes')
    expect(selectVariant(row({ decision: 'no_changes' }), [])).toBe('no-changes')
    expect(selectVariant(row({ status_code: 'no_changes' }), [])).toBe('no-changes')
  })

  it('failed implementation is failed', () => {
    expect(selectVariant(row({ implementation_outcome: 'failed' }), [])).toBe('failed')
    expect(selectVariant(row({ decision: 'implementation_failed' }), [])).toBe('failed')
  })

  it('a mixed batch is partial, never success', () => {
    const units = [unit(), unit({ ticketId: 2, succeeded: false, implementationOutcome: 'failed', deliveryOutcome: 'not_started' })]
    expect(selectVariant(row({}), units)).toBe('partial')
  })

  it('honours an explicit partially_succeeded outcome', () => {
    expect(selectVariant(row({ implementation_outcome: 'partially_succeeded' }), [])).toBe('partial')
  })

  it('a clean single-ticket delivery is success', () => {
    expect(selectVariant(row({}), [unit()])).toBe('success')
  })
})

describe('composeReviewPacket — success variant', () => {
  it('counts same-path files in different repositories separately for a shared coordinator run', () => {
    churn([{ path: 'src/index.ts', repositoryId: 'app', added: 3 }, { path: 'src/index.ts', repositoryId: 'api', added: 7 }])
    const packet = delivery()
    expect(packet.proof.find(proof => proof.code === 'proof.filesChanged')?.values).toMatchObject({ files: 2, added: 10 })
    expect(packet.sections[0].churn?.filesTouched).toBe(2)
    const api = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')!, repositoryId: 'api' })
    expect(api.repositoryId).toBe('api')
    expect(api.proof.find(proof => proof.code === 'proof.filesChanged')?.values).toMatchObject({ files: 1, added: 7 })
    expect(api.sections[0].churn?.filesTouched).toBe(1)
  })

  it('includes historical primary churn only on an explicit primary legacy scope', () => {
    churn([{ path: 'legacy.ts', added: 11 }, { path: 'src/index.ts', repositoryId: 'api', added: 7 }])
    delivery()
    const row = getPrDelivery(db, 'del-1')!
    const noLegacy = composeReviewPacket({ db, row, repositoryId: 'app' })
    expect(noLegacy.proof.some(proof => proof.code === 'proof.filesChanged')).toBe(false)
    const primary = composeReviewPacket({ db, row, repositoryId: 'app', includeLegacyProvenance: true })
    expect(primary.proof.find(proof => proof.code === 'proof.filesChanged')?.values).toMatchObject({ files: 1, added: 11 })
    const api = composeReviewPacket({ db, row: { ...row, repository_id: 'api' } })
    expect(api.proof.find(proof => proof.code === 'proof.filesChanged')?.values).toMatchObject({ files: 1, added: 7 })
  })

  it('renders what was asked from the LAUNCH snapshot', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
    const packet = delivery()
    expect(packet.variant).toBe('success')
    expect(packet.headlineCode).toBe('headline.success')
    expect(packet.sections).toHaveLength(1)
    expect(packet.sections[0]).toMatchObject({ ticketId: 1, title: 'Ticket 1', labels: ['auth'] })
    expect(packet.sections[0].problem).toContain('cannot log in')
    expect(packet.sections[0].solution).toContain('login form')
  })

  it('is reproducible from rows alone and spends nothing', () => {
    churn([{ path: 'src/auth.ts' }])
    const first = delivery()
    const second = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
    expect(second).toEqual(first)
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_invocations').get()).toEqual({ n: 0 })
  })

  it('attributes churn per run for a single-ticket delivery', () => {
    churn([{ path: 'src/auth.ts', added: 40, removed: 5 }, { path: 'src/auth.test.ts', added: 20, removed: 0 }])
    const packet = delivery()
    expect(packet.sections[0].churn).toEqual({
      filesTouched: 2, addedLines: 60, removedLines: 5, testFilesTouched: ['src/auth.test.ts'],
    })
  })
})

describe('composeReviewPacket — proof tiers', () => {
  it('separates measured facts from the agent report and the reviewer score', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
    const packet = delivery({
      evidence: evidence({
        confidence: { changeName: 'add-login', overall: 88, aspects: { security: 80 }, flags: [], raw: null },
      }),
    })
    const byTier = (tier: string) => packet.proof.filter((item) => item.tier === tier).map((item) => item.code)
    expect(byTier('app-verified')).toContain('proof.filesChanged')
    expect(byTier('app-verified')).toContain('proof.testFilesChanged')
    expect(byTier('ai-reported')).toContain('proof.verificationPassed')
    expect(byTier('reviewer-score')).toContain('proof.reviewerScore')
    expect(byTier('reviewer-score')).toContain('proof.reviewerAspect')
  })

  it('counts the delivered branches of every repository over the runs\' own churn', () => {
    // The run only touched the last correction; the Intent built the rest before Hand off.
    churn([{ path: 'src/controller.ts' }])
    delivery()
    const measured = measureDeliveryChanges([
      { name: 'web', files: [{ path: 'src/panel.tsx', additions: 40, deletions: 2 }, { path: 'scripts/check.sh', additions: 5, deletions: 0 }] },
      { name: 'api', files: [{ path: 'src/controller.ts', additions: 30, deletions: 1 }, { path: 'tests/controller.test.ts', additions: 50, deletions: 0 }, { path: 'tests/service.test.ts', additions: 20, deletions: 0 }] },
    ])
    expect(measured).toEqual({ files: 5, added: 145, removed: 3, testFiles: ['api/tests/controller.test.ts', 'api/tests/service.test.ts'] })
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')!, measured })
    expect(packet.proof).toContainEqual({ tier: 'app-verified', code: 'proof.filesChanged', values: { files: 5, added: 145, removed: 3 } })
    expect(packet.proof).toContainEqual({ tier: 'app-verified', code: 'proof.testFilesChanged', values: { count: 2 } })
  })

  it('names files without a repository prefix for a single repository', () => {
    expect(measureDeliveryChanges([{ name: 'api', files: [{ path: 'a.test.ts', additions: 1, deletions: null }] }]).testFiles).toEqual(['a.test.ts'])
  })

  it('states the honest negative when no test file changed', () => {
    churn([{ path: 'src/auth.ts' }])
    const packet = delivery()
    expect(packet.proof.map((item) => item.code)).toContain('proof.noTestFilesChanged')
    expect(packet.proof.map((item) => item.code)).not.toContain('proof.testFilesChanged')
  })

  it('leads with a reported FAILURE before any pass', () => {
    const packet = delivery({
      evidence: {
        schemaVersion: 1, harvest: 'ok', harvestedAt: 'now',
        units: [
          { ticketId: 1, runId: 'run-1', sentinel: 'pass', sentinelDetail: null, verifyTail: null, confidence: null },
          { ticketId: 2, runId: 'run-2', sentinel: 'fail', sentinelDetail: 'typecheck broke', verifyTail: null, confidence: null },
        ],
      },
      ticketIds: [1, 2],
      units: [unit(), unit({ ticketId: 2, runId: 'run-2', branch: 'feat/2' })],
      runIds: ['run-1', 'run-2'],
    })
    const aiCodes = packet.proof.filter((item) => item.tier === 'ai-reported').map((item) => item.code)
    expect(aiCodes.indexOf('proof.verificationFailed')).toBeLessThan(aiCodes.indexOf('proof.verificationPassed'))
    expect(packet.proof.find((item) => item.code === 'proof.verificationFailed')?.rawExcerpt).toBe('typecheck broke')
  })

  it('says so when the agent reported no verification at all', () => {
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null }) })
    expect(packet.proof.map((item) => item.code)).toContain('proof.noVerificationReported')
  })

  it('marks the reviewer score unavailable rather than omitting the tier', () => {
    const packet = delivery()
    expect(packet.proof.map((item) => item.code)).toContain('proof.reviewerScoreUnavailable')
    expect(packet.confidence).toBeNull()
  })

  it('never emits a numeric verification claim without a structured source', () => {
    churn([{ path: 'src/auth.ts' }])
    const packet = delivery({
      evidence: evidence({ verifyTail: 'Test Files 263 passed\nTests 6818 passed\nVERIFICATION: PASS' }),
    })
    expect(packetHasUnsourcedNumericClaim(packet)).toBe(false)
    // The prose IS carried, but only inside a labelled raw excerpt.
    const output = packet.proof.find((item) => item.code === 'proof.verifyOutput')
    expect(output?.tier).toBe('ai-reported')
    expect(output?.rawExcerpt).toContain('6818 passed')
    expect(output?.values).toBeUndefined()
  })

  // One active generation per rail is a durable invariant (partial unique
  // index), so each case needs its own fresh database.
  it('flags evidence as unavailable when the harvest failed outright', () => {
    expect(delivery({ evidence: evidence({}, 'failed') }).evidenceUnavailable).toBe(true)
  })

  it('flags evidence as unavailable when nothing was harvested at all', () => {
    expect(delivery({ evidence: null }).evidenceUnavailable).toBe(true)
  })

  it('does not flag evidence as unavailable on a clean harvest', () => {
    expect(delivery().evidenceUnavailable).toBe(false)
  })
})

describe('composeReviewPacket — watch out', () => {
  it('surfaces the documented human-review band', () => {
    const packet = delivery({
      evidence: evidence({
        confidence: { changeName: 'c', overall: HUMAN_REVIEW_BAND.min, aspects: {}, flags: [], raw: null },
      }),
    })
    expect(packet.watchOut.map((item) => item.code)).toContain('watch.humanReviewRecommended')
  })

  it('calls out a low score separately from the band', () => {
    const packet = delivery({
      evidence: evidence({ confidence: { changeName: 'c', overall: 20, aspects: {}, flags: [], raw: null } }),
    })
    expect(packet.watchOut.map((item) => item.code)).toContain('watch.lowConfidence')
  })

  it('carries reviewer flags verbatim, capped at three items overall', () => {
    const packet = delivery({
      evidence: evidence({
        confidence: {
          changeName: 'c', overall: 95, aspects: {},
          flags: ['f1', 'f2', 'f3', 'f4', 'f5'], raw: null,
        },
      }),
    })
    expect(packet.watchOut).toHaveLength(3)
    expect(packet.watchOut.map((item) => item.rawExcerpt)).toEqual(['f1', 'f2', 'f3'])
  })

  it('warns when code changed with no test file touched', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/session.ts' }])
    const packet = delivery()
    expect(packet.watchOut.map((item) => item.code)).toContain('watch.noTestsForChangedCode')
  })

  it('warns first when the host could not install dependencies for the run', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
    db.prepare("INSERT INTO jobs (id, command, started_at, status) VALUES ('run-1', '/x', datetime('now'), 'completed') ON CONFLICT(id) DO NOTHING").run()
    const event = (seq: number, text: string) => db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES ('run-1', ?, 'verification-output', 'stdout', ?)").run(seq, JSON.stringify({ text }))
    event(1, 'Environment: installed node dependencies in web')
    event(2, 'Environment: npm install failed in api: npm error code E401\nnoise')
    event(3, 'Environment: npm install failed in api: npm error code E401')
    const packet = delivery({ evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }) })
    expect(packet.watchOut).toEqual([{ tier: 'app-verified', code: 'watch.environmentInstallFailed', rawExcerpt: 'npm install failed in api: npm error code E401' }])
  })

  it('says first when the run delivered without local verification (left to CI)', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
    db.prepare("INSERT INTO jobs (id, command, started_at, status) VALUES ('run-1', '/x', datetime('now'), 'completed') ON CONFLICT(id) DO NOTHING").run()
    db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES ('run-1', 1, 'loop_step_end', 'stdout', ?)").run(JSON.stringify({ nodeId: 'done-unverified', status: 'ok' }))
    const packet = delivery({ evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }) })
    expect(packet.watchOut[0]).toEqual({ tier: 'app-verified', code: 'watch.verificationLeftToCi' })
    expect(deliveredWithoutLocalVerification(db, ['run-1'])).toBe(true)
    expect(deliveredWithoutLocalVerification(db, ['run-2'])).toBe(false)
  })

  describe('evidence strength', () => {
    const run = (id: string, record: Record<string, unknown> | null, flags: string[] = []) => {
      db.prepare("INSERT INTO jobs (id, command, started_at, status) VALUES (?, 'loop: implement', datetime('now'), 'completed') ON CONFLICT(id) DO NOTHING").run(id)
      db.prepare("INSERT INTO loop_runs (id, project_id, loop_id, status, final_outcome, started_at, evidence_flags) VALUES (?, 'p1', 'factory:implement', 'completed', 'success', datetime('now'), ?)").run(id, JSON.stringify(flags))
      if (record) db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES (?, 1, 'loop_evidence', 'stdout', ?)").run(id, JSON.stringify({ version: 1, success: true, flags, verified: true, flaky: [], carry: null, openFindings: [], openFindingsOmitted: 0, reemitted: [], outputs: 'read', ...record }))
    }
    const settled = () => delivery({ evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }) })

    it('claims nothing for a run that recorded no evidence', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      const packet = settled()
      expect(packet.evidenceStrength).toBeNull()
      expect(packet.watchOut).toEqual([])
    })

    it('says a clean delivery rests on the full verification, without a warning', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', {})
      const packet = settled()
      expect(packet.evidenceStrength).toMatchObject({ level: 'full', statement: 'The verification plan passed on the delivered tree.', relaxations: [], stacked: false })
      expect(packet.watchOut).toEqual([])
    })

    it('puts a single relaxation first in what to watch out for, with its specifics', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', { flaky: [{ nodePath: 'verify', command: 'npm test' }] }, ['flaky_pass'])
      const packet = settled()
      expect(packet.evidenceStrength).toMatchObject({ level: 'qualified', code: 'evidence.flakyPass', relaxations: ['flaky_pass'], stacked: false })
      expect(packet.watchOut).toEqual([{ tier: 'app-verified', code: 'watch.evidenceQualified', values: { count: 1, flag: 'flaky_pass' }, rawExcerpt: '1 check passed on a re-run after a failure (flaky).\n- npm test' }])
      expect(packetHasUnsourcedNumericClaim(packet)).toBe(false)
    })

    it('lists the findings the person accepted as open', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', { openFindings: ['The empty state has no test'] }, ['accepted_with_open_findings'])
      expect(settled().watchOut[0]).toEqual({ tier: 'app-verified', code: 'watch.evidenceQualified', values: { count: 1, flag: 'accepted_with_open_findings' },
        rawExcerpt: 'Delivered by the person\'s decision with 1 review finding still open.\n- The empty state has no test' })
    })

    it('says prominently when the delivery rests on several relaxations at once, before every other warning', () => {
      // Code changed without tests and a low reviewer score: the stacked evidence still comes first and is never cut.
      churn([{ path: 'src/auth.ts' }, { path: 'src/session.ts' }])
      run('run-1', { flaky: [{ nodePath: 'verify', command: 'npm test' }], carry: { mode: 'trusted', carried: true, comparison: null, reason: 'artifact_tree_only', changeCount: 2 } }, ['flaky_pass', 'carried_receipt'])
      const packet = delivery({ evidence: evidence({ confidence: { changeName: 'c', overall: 41, aspects: {}, flags: ['a', 'b', 'c'], raw: null } }) })
      expect(packet.evidenceStrength).toMatchObject({ level: 'stacked', stacked: true, relaxations: ['flaky_pass', 'carried_receipt'] })
      expect(packet.watchOut).toHaveLength(3)
      expect(packet.watchOut[0]).toEqual({ tier: 'app-verified', code: 'watch.evidenceStacked', values: { count: 2 },
        rawExcerpt: '- 1 check passed on a re-run after a failure (flaky)\n- the full verification passed before the archive; its receipt was carried to the delivered tree (only OpenSpec artifacts changed, 2 files); the suite did not run again after the archive' })
    })

    it('counts relaxations across the runs of one delivery', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', {}, ['flaky_pass'])
      run('run-2', { verified: false }, ['unverified'])
      const packet = delivery({ runIds: ['run-1', 'run-2'], evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }) })
      expect(packet.evidenceStrength).toMatchObject({ level: 'stacked', relaxations: ['flaky_pass', 'unverified'] })
      expect(packet.watchOut[0]!.code).toBe('watch.evidenceStacked')
    })

    it('does not repeat the left-to-CI warning as a second item', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', null, ['unverified'])
      db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES ('run-1', 2, 'loop_step_end', 'stdout', ?)").run(JSON.stringify({ nodeId: 'done-unverified', status: 'ok' }))
      const packet = settled()
      expect(packet.evidenceStrength).toMatchObject({ level: 'unverified', relaxations: ['unverified'] })
      expect(packet.watchOut).toEqual([{ tier: 'app-verified', code: 'watch.verificationLeftToCi' }])
    })

    it('states an unverified success of a recipe without host checks without adding a warning', () => {
      churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
      run('run-1', { verified: false }, ['unverified'])
      const packet = settled()
      expect(packet.evidenceStrength).toMatchObject({ level: 'unverified', statement: 'Not verified here on the delivered tree.', relaxations: ['unverified'] })
      expect(packet.watchOut).toEqual([])
    })
  })

  it('stays silent when there is nothing real to warn about', () => {
    churn([{ path: 'src/auth.ts' }, { path: 'src/auth.test.ts' }])
    const packet = delivery({
      evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }),
    })
    expect(packet.watchOut).toEqual([])
  })

  it.each([
    ['Java', 'src/main/java/bench/Money.java', 'src/test/java/bench/MoneyTest.java'],
    ['Go', 'server.go', 'server_test.go'],
    ['Python', 'app/temps.py', 'tests/test_temps.py'],
    ['Swift', 'Sources/Habits/Habit.swift', 'Tests/HabitsTests/HabitTests.swift'],
    ['Rust', 'src/lib.rs', 'tests/echo.rs'],
  ])('counts %s tests as tests: no false "no tests" watch-out or proof', (_stack, code, test) => {
    churn([{ path: code }, { path: test }, { path: 'openspec/specs/cap/spec.md' }])
    const packet = delivery({
      evidence: evidence({ confidence: { changeName: 'c', overall: 96, aspects: {}, flags: [], raw: null } }),
    })
    expect(packet.watchOut).toEqual([])
    expect(packet.proof.map((item) => item.code)).not.toContain('proof.noTestFilesChanged')
    expect(packet.sections[0]?.churn?.testFilesTouched ?? [test]).toEqual([test])
  })

  it('does not count OpenSpec artifacts as code that needs tests', () => {
    churn([{ path: 'openspec/changes/c/proposal.md' }, { path: 'openspec/specs/cap/spec.md' }, { path: 'README.md' }])
    const packet = delivery()
    expect(packet.watchOut.map((item) => item.code)).not.toContain('watch.noTestsForChangedCode')
  })

  it('does not warn about missing tests on a no-change run', () => {
    const packet = delivery({ decision: 'no_changes', deliveryOutcome: 'no_changes', statusCode: 'no_changes' })
    expect(packet.watchOut.map((item) => item.code)).not.toContain('watch.noTestsForChangedCode')
  })
})

describe('composeReviewPacket — other variants', () => {
  it('no-changes packet does not imply changes', () => {
    const packet = delivery({ decision: 'no_changes', deliveryOutcome: 'no_changes', statusCode: 'no_changes' })
    expect(packet.variant).toBe('no-changes')
    expect(packet.headlineCode).toBe('headline.noChanges')
  })

  it('failed packet reports zero succeeded and a failed headline', () => {
    const packet = delivery({
      decision: 'implementation_failed',
      implementationOutcome: 'failed',
      deliveryOutcome: 'not_started',
      statusCode: 'implementation_failed',
      units: [unit({ succeeded: false, implementationOutcome: 'failed', deliveryOutcome: 'not_started', changed: false, finalSha: null })],
    })
    expect(packet.variant).toBe('failed')
    expect(packet.headlineCode).toBe('headline.failed')
    expect(packet.succeededCount).toBe(0)
    expect(packet.failedCount).toBe(1)
  })

  it('partial packet counts both sides and keeps one section per ticket', () => {
    const packet = delivery({
      ticketIds: [1, 2],
      units: [unit(), unit({ ticketId: 2, runId: 'run-2', branch: 'feat/2', succeeded: false, implementationOutcome: 'failed', deliveryOutcome: 'not_started' })],
      runIds: ['run-1', 'run-2'],
      implementationOutcome: 'partially_succeeded',
      deliveryOutcome: 'partial',
      statusCode: 'partial_success',
    })
    expect(packet.variant).toBe('partial')
    expect(packet.headlineCode).toBe('headline.partial')
    expect(packet.succeededCount).toBe(1)
    expect(packet.failedCount).toBe(1)
    expect(packet.sections.map((s) => s.ticketId)).toEqual([1, 2])
  })

  it('a many-ticket success uses the plural headline', () => {
    const packet = delivery({
      ticketIds: [1, 2],
      units: [unit(), unit({ ticketId: 2, runId: 'run-2', branch: 'feat/2' })],
      runIds: ['run-1', 'run-2'],
    })
    expect(packet.headlineCode).toBe('headline.successMany')
  })
})

describe('composeReviewPacket — batch attribution honesty', () => {
  it('reports null per-ticket churn when one run covered several tickets', () => {
    churn([{ path: 'src/a.ts' }, { path: 'src/b.ts' }])
    const packet = delivery({
      ticketIds: [1, 2],
      // One batch run collapsed into a single checkout → same runId for both.
      units: [unit(), unit({ ticketId: 2 })],
      runIds: ['run-1'],
    })
    expect(packet.sections.every((section) => section.churn === null)).toBe(true)
    // The delivery-level proof still carries the real totals.
    expect(packet.proof.find((item) => item.code === 'proof.filesChanged')?.values).toMatchObject({ files: 2 })
  })
})

describe('composeReviewPacket — cost and degradation', () => {
  it('reports null cost until invocations exist', () => {
    expect(delivery().cost).toEqual({ totalUsd: null, estimated: false })
  })

  it('sums real invocation cost and marks estimation', () => {
    db.prepare(`
      INSERT INTO ai_invocations (id, project_id, surface, surface_ref_id, status, started_at, total_cost_usd, total_cost_usd_estimated)
      VALUES ('i1', 'p', 'loop', 'run-1', 'completed', datetime('now'), 1.25, 0),
             ('i2', 'p', 'loop', 'run-1', 'completed', datetime('now'), 0.75, 1)
    `).run()
    const packet = delivery()
    expect(packet.cost.totalUsd).toBeCloseTo(2.0, 5)
    expect(packet.cost.estimated).toBe(true)
  })

  it('survives malformed JSON columns without throwing', () => {
    delivery()
    db.prepare(`UPDATE rail_pr_deliveries SET branches = '{oops', run_ids = 'nope', ticket_ids = '{' WHERE id = 'del-1'`).run()
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
    expect(packet.ticketIds).toEqual([])
    expect(packet.sections).toEqual([])
    expect(packet.runIds).toEqual([])
  })

  it('a legacy row with no snapshot renders bare sections rather than failing', () => {
    createPrDelivery(db, {
      id: 'del-legacy', railIndex: 1, loopId: 'l', railKey: '1-l', ticketIds: [7],
      baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-legacy')! })
    expect(packet.sections[0]).toMatchObject({ ticketId: 7, title: null, problem: null, solution: null, labels: [] })
    expect(packet.evidenceUnavailable).toBe(true)
  })

  it('carries the lineage pointer for the version chain', () => {
    const packet = delivery()
    expect(packet.supersedesDeliveryId).toBeNull()
    expect(packet.prDeliveryId).toBe('del-1')
    expect(packet.railIndex).toBe(0)
    expect(packet.baseBranch).toBe('main')
    expect(packet.loopName).toBe('Implement')
  })
})

describe('composeReviewPacket — version lineage', () => {
  /** Build a chain of generations linked by revision_of, oldest first. */
  function chain(notes: Array<string | null>): string[] {
    const ids: string[] = []
    notes.forEach((note, index) => {
      const id = `del-${index + 1}`
      createPrDelivery(db, {
        id, railIndex: index, loopId: 'l', railKey: `${index}-l`, ticketIds: [1],
        baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
        ...(note ? { revisionNote: note, revisionOf: ids[index - 1] } : {}),
      })
      transitionDecision(db, id, 'building', 'on_review', {
        branches: [unit()], runIds: [`run-${index + 1}`],
        implementationOutcome: 'succeeded', deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      })
      ids.push(id)
    })
    return ids
  }

  function cost(runId: string, usd: number, estimated = false): void {
    db.prepare(`
      INSERT INTO ai_invocations (id, project_id, surface, surface_ref_id, status, started_at, total_cost_usd, total_cost_usd_estimated)
      VALUES (?, 'p', 'loop', ?, 'completed', datetime('now'), ?, ?)
    `).run(`inv-${runId}-${usd}`, runId, usd, estimated ? 1 : 0)
  }

  it('reports a single version for an unrevised delivery', () => {
    const [id] = chain([null])
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, id)! })
    expect(packet.versions).toHaveLength(1)
    expect(packet.versions[0]).toMatchObject({ version: 1, revisionNote: null, current: true })
    expect(packet.revisionNote).toBeNull()
    expect(packet.driftNudges).toEqual([])
  })

  it('renders the chain oldest-first with each version\'s instruction', () => {
    const ids = chain([null, 'make it blue', 'and bigger'])
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, ids[2])! })
    expect(packet.versions.map((v) => [v.version, v.revisionNote])).toEqual([
      [1, null], [2, 'make it blue'], [3, 'and bigger'],
    ])
    expect(packet.versions.filter((v) => v.current).map((v) => v.version)).toEqual([3])
    expect(packet.revisionNote).toBe('and bigger')
  })

  it('sums cumulative cost across the chain and flags estimation', () => {
    const ids = chain([null, 'tweak'])
    cost('run-1', 2.0)
    cost('run-2', 0.5, true)
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, ids[1])! })
    expect(packet.chainCostUsd).toBeCloseTo(2.5, 5)
    expect(packet.chainCostEstimated).toBe(true)
    // The per-cycle cost stays the CURRENT generation's only.
    expect(packet.cost.totalUsd).toBeCloseTo(0.5, 5)
  })

  it('tolerates a pruned ancestor by starting the chain where the data does', () => {
    const ids = chain([null, 'tweak'])
    db.prepare('DELETE FROM rail_pr_deliveries WHERE id = ?').run(ids[0])
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, ids[1])! })
    expect(packet.versions).toHaveLength(1)
    expect(packet.versions[0].current).toBe(true)
  })

  it('cannot spin on a self-referential lineage', () => {
    const [id] = chain([null])
    db.prepare('UPDATE rail_pr_deliveries SET revision_of = id WHERE id = ?').run(id)
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, id)! })
    expect(packet.versions).toHaveLength(1)
  })
})

describe('computeDriftNudges', () => {
  const version = (over: Partial<PacketVersion> = {}): PacketVersion => ({
    prDeliveryId: 'd', version: 1, revisionNote: null, decision: 'on_review',
    costUsd: 1, costEstimated: false, current: false, ...over,
  })

  it('is silent with no revisions', () => {
    expect(computeDriftNudges({
      versions: [version()], originalFileSet: new Set(['a.ts']), currentFiles: new Set(['a.ts']),
    })).toEqual([])
  })

  it('flags revisions that cost more than half the original build', () => {
    const nudges = computeDriftNudges({
      versions: [version({ costUsd: 4 }), version({ version: 2, costUsd: 2.5, revisionNote: 'x' })],
      originalFileSet: new Set(['a.ts']), currentFiles: new Set(['a.ts']),
    })
    expect(nudges.map((n) => n.code)).toContain('drift.costShare')
    expect(nudges[0].values).toMatchObject({ revisionCost: '2.50', originalCost: '4.00', share: 63 })
  })

  it('does not flag a cheap revision', () => {
    const nudges = computeDriftNudges({
      versions: [version({ costUsd: 4 }), version({ version: 2, costUsd: 0.4, revisionNote: 'x' })],
      originalFileSet: new Set(['a.ts']), currentFiles: new Set(['a.ts']),
    })
    expect(nudges.map((n) => n.code)).not.toContain('drift.costShare')
  })

  it('flags churn landing mostly outside the original file set', () => {
    const nudges = computeDriftNudges({
      versions: [version(), version({ version: 2, revisionNote: 'x' })],
      originalFileSet: new Set(['a.ts']),
      currentFiles: new Set(['b.ts', 'c.ts', 'd.ts']),
    })
    expect(nudges.map((n) => n.code)).toContain('drift.outOfScopeChurn')
  })

  it('does not flag churn that stays inside the original scope', () => {
    const nudges = computeDriftNudges({
      versions: [version(), version({ version: 2, revisionNote: 'x' })],
      originalFileSet: new Set(['a.ts', 'b.ts']),
      currentFiles: new Set(['a.ts', 'b.ts']),
    })
    expect(nudges.map((n) => n.code)).not.toContain('drift.outOfScopeChurn')
  })

  it('uses revision count only as a backstop', () => {
    const versions = [version(), ...Array.from({ length: DRIFT_REVISION_COUNT }, (_, i) =>
      version({ version: i + 2, revisionNote: 'x', costUsd: 0.01 }))]
    const nudges = computeDriftNudges({
      versions, originalFileSet: new Set(['a.ts']), currentFiles: new Set(['a.ts']),
    })
    expect(nudges.map((n) => n.code)).toEqual(['drift.revisionCount'])
    expect(nudges[0].values).toMatchObject({ revisions: DRIFT_REVISION_COUNT })
  })

  it('stays silent when cost history is unknown rather than guessing', () => {
    const nudges = computeDriftNudges({
      versions: [version({ costUsd: null }), version({ version: 2, costUsd: null, revisionNote: 'x' })],
      originalFileSet: new Set(), currentFiles: new Set(),
    })
    expect(nudges).toEqual([])
  })
})

describe('programmatic-runtime evidence in the proof', () => {
  const runtime = {
    commands: [
      { label: 'npm test', outcome: 'passed', exitCode: 0, durationMs: 673, required: true, hostRun: true, outputTail: 'UI tests: 70 passed' },
      { label: 'lint', outcome: 'failed', exitCode: 1, durationMs: 2000, required: true, hostRun: true, outputTail: 'boom' },
      { label: 'agent-claimed', outcome: 'passed', exitCode: null, durationMs: null, required: false, hostRun: false, outputTail: null },
    ],
    checks: [
      { name: 'primary: npm test', status: 'passed', required: true, hostRun: true, evidence: ['receipt'], scope: null, limitations: null },
      { name: 'Contract Layer review', status: 'passed', required: false, hostRun: false, evidence: ['repeatIntervalMs=120 used'], scope: null, limitations: null },
      { name: 'Docs updated', status: 'failed', required: false, hostRun: false, evidence: [], scope: null, limitations: null },
    ],
    findings: ['Faithful port.'],
    review: { approved: true, score: 92, aspects: { security: 95 }, issues: [], summary: 'Solid work.' },
  }

  it('promotes host-run commands to measured facts and never claims silence when the runtime reported', () => {
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null, runtime, confidence: { changeName: null, overall: 92, aspects: { security: 95 }, flags: [], raw: null } }) })
    const byCode = (code: string) => packet.proof.filter((p) => p.code === code)
    expect(byCode('proof.hostCommandPassed')).toEqual([expect.objectContaining({ tier: 'app-verified', values: { label: 'npm test', exitCode: 0, seconds: 1 }, rawExcerpt: 'UI tests: 70 passed' })])
    expect(byCode('proof.hostCommandFailed')).toEqual([expect.objectContaining({ tier: 'app-verified', values: { label: 'lint', exitCode: 1, seconds: 2 } })])
    // The agent-claimed command is not a host measurement.
    expect(packet.proof.some((p) => p.values?.label === 'agent-claimed')).toBe(false)
    expect(byCode('proof.noVerificationReported')).toEqual([])
    expect(byCode('proof.acceptanceCheckPassed')).toEqual([expect.objectContaining({ tier: 'ai-reported', values: { name: 'Contract Layer review' }, rawExcerpt: 'repeatIntervalMs=120 used' })])
    expect(byCode('proof.acceptanceCheckFailed')).toEqual([expect.objectContaining({ values: { name: 'Docs updated' } })])
    expect(byCode('proof.reviewerSummary')).toEqual([expect.objectContaining({ tier: 'ai-reported', rawExcerpt: 'Solid work.' })])
    expect(byCode('proof.reviewerFinding')).toEqual([expect.objectContaining({ rawExcerpt: 'Faithful port.' })])
    expect(byCode('proof.reviewerScore')).toEqual([expect.objectContaining({ tier: 'reviewer-score', values: { overall: 92 } })])
    expect(packet.confidence?.overall).toBe(92)
  })

  it('a delivered packet proves the final verification and keeps earlier failed runs as collapsed history', () => {
    const retried = { ...runtime, commands: [
      { label: 'node --test test/', outcome: 'failed', exitCode: 1, durationMs: 1200, required: true, hostRun: true, outputTail: 'not ok 3 - clears four lines' },
      { label: 'node --test test/', outcome: 'passed', exitCode: 0, durationMs: 900, required: true, hostRun: true, outputTail: 'ok 3 - clears four lines' },
    ] }
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null, runtime: retried }) })
    expect(packet.variant).not.toBe('failed')
    expect(packet.proof.filter((p) => p.code === 'proof.hostCommandFailed')).toEqual([])
    const [final] = packet.proof.filter((p) => p.code === 'proof.hostCommandPassed')
    expect(final).toMatchObject({ values: { label: 'node --test test/', exitCode: 0, seconds: 1 }, rawExcerpt: 'ok 3 - clears four lines',
      earlier: [{ passed: false, exitCode: 1, seconds: 1, rawExcerpt: 'not ok 3 - clears four lines' }] })
  })

  it('proves the LAST passing run, not the baseline taken before the change', () => {
    const baselineThenFinal = { ...runtime, commands: [
      { label: 'npm test', outcome: 'passed', exitCode: 0, durationMs: 1000, required: true, hostRun: true, outputTail: 'baseline: 3 tests' },
      { label: 'npm test', outcome: 'failed', exitCode: 1, durationMs: 1000, required: true, hostRun: true, outputTail: 'not ok 4' },
      { label: 'npm test', outcome: 'passed', exitCode: 0, durationMs: 2000, required: true, hostRun: true, outputTail: 'final: 5 tests' },
    ] }
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null, runtime: baselineThenFinal }) })
    const passed = packet.proof.filter((p) => p.code === 'proof.hostCommandPassed')
    expect(passed).toHaveLength(1)
    expect(passed[0]).toMatchObject({ rawExcerpt: 'final: 5 tests', values: { seconds: 2 } })
  })

  it('labels a passed check that only reads file text as a file-content check, not a run of the code', () => {
    const weak = { ...runtime, commands: [
      { label: 'Health.cs has Heal', commandLine: `python3 -c import pathlib; assert 'Heal(' in pathlib.Path('Assets/Scripts/Health.cs').read_text()`, outcome: 'passed', exitCode: 0, durationMs: 40, required: true, hostRun: true, outputTail: null },
      { label: 'npm test', commandLine: 'npm test', outcome: 'passed', exitCode: 0, durationMs: 900, required: true, hostRun: true, outputTail: 'ok' },
    ] }
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null, runtime: weak }) })
    expect(packet.proof.filter((p) => p.code === 'proof.hostStaticCheckPassed')).toEqual([expect.objectContaining({ tier: 'app-verified', values: { label: 'Health.cs has Heal', exitCode: 0, seconds: 1 } })])
    expect(packet.proof.filter((p) => p.code === 'proof.hostCommandPassed').map((p) => p.values?.label)).toEqual(['npm test'])
  })

  it('still says nothing was reported when neither sentinel nor runtime evidence exists', () => {
    const packet = delivery({ evidence: evidence({ sentinel: 'absent', verifyTail: null, runtime: null }) })
    expect(packet.proof.some((p) => p.code === 'proof.noVerificationReported')).toBe(true)
  })
})


describe('spec addenda on the packet (spec-addenda)', () => {
  const specAddenda = [
    { ticketId: 1, id: 'a1', kind: 'change-request' as const, title: 'Idempotency', hash: 'h1' },
    { ticketId: 1, id: 'a2', kind: 'constraint' as const, title: 'No new deps', hash: 'h2' },
  ]
  function addendaDelivery(verifyTail: string | null, runtime?: DeliverySettleEvidence['units'][number]['runtime']) {
    createPrDelivery(db, {
      id: 'del-a', railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
      specSnapshot: [SPEC(1, 'Ticket 1')], specAddenda,
    })
    transitionDecision(db, 'del-a', 'building', 'on_review', {
      branches: [unit()], runIds: ['run-1'], implementationOutcome: 'succeeded', deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      settleEvidence: evidence({ verifyTail, runtime }),
    })
    return composeReviewPacket({ db, row: getPrDelivery(db, 'del-a')! })
  }

  it('exposes the frozen addenda and the run\'s own ADDENDA REPORT', () => {
    const packet = addendaDelivery(['ADDENDA REPORT', '- [a1] applied — files: lib/api.ts — tests: api.test.ts', '- [a2] blocked — notes: needs a decision', 'VERIFICATION: PASS'].join('\n'))
    expect(packet.specAddenda).toEqual(specAddenda)
    expect(packet.specAddendaReport).toEqual([
      { addendumId: 'a1', verdict: 'applied', files: 'lib/api.ts', tests: 'api.test.ts', notes: null },
      { addendumId: 'a2', verdict: 'blocked', files: null, tests: null, notes: 'needs a decision' },
    ])
  })

  it('reads the definition reviewer report when there is no legacy verify tail', () => {
    const packet = addendaDelivery(null, { commands: [], checks: [], findings: [], review: {
      approved: true, score: 90, aspects: {}, issues: [], summary: '- [a1] applied — files: lib/api.ts — tests: api.test.ts',
    } })
    expect(packet.specAddendaReport).toEqual([
      { addendumId: 'a1', verdict: 'applied', files: 'lib/api.ts', tests: 'api.test.ts', notes: null },
    ])
  })

  it('reports null (never a synthesised verdict) when the run said nothing', () => {
    expect(addendaDelivery('VERIFICATION: PASS').specAddendaReport).toBeNull()
  })

  it('an ordinary delivery carries null addenda and null report', () => {
    const packet = delivery({})
    expect(packet.specAddenda).toBeNull()
    expect(packet.specAddendaReport).toBeNull()
  })
})

describe('PR review follow-up on the packet (pr-follow-up-fixes)', () => {
  const followUp = freezeFollowUp(parseFollowUpInput({
    comments: [{ path: 'lib/api.ts', body: 'send Idempotency-Key per pair' }, { id: 'promote', path: 'lib/promoteRun.ts', body: 'unknown for ambiguous failures' }],
  }), 'fu-1')

  function followUpDelivery(verifyTail: string | null) {
    createPrDelivery(db, {
      id: 'del-1', railIndex: 0, loopId: 'factory:sdd-quick-openspec', railKey: '0-factory:sdd-quick-openspec',
      ticketIds: [1], baseBranch: 'main', loopName: 'SDD Quick (OpenSpec)', originSurface: 'agent-chat',
      specSnapshot: [SPEC(1, 'Ticket 1')], followUp,
    })
    transitionDecision(db, 'del-1', 'building', 'on_review', {
      branches: [unit()], runIds: ['run-1'], implementationOutcome: 'succeeded', deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      settleEvidence: evidence({ verifyTail }),
    })
    return composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
  }

  it('exposes the frozen scope and the run\'s own per-comment report', () => {
    const packet = followUpDelivery([
      'FOLLOW-UP REPORT',
      '- [c1] resolved — files: lib/api.ts — tests: api.test.ts',
      '- [promote] blocked — notes: proxy semantics undecided',
      'VERIFICATION: PASS',
    ].join('\n'))
    expect(packet.followUp).toEqual(followUp)
    expect(packet.followUpReport).toEqual([
      { commentId: 'c1', verdict: 'resolved', files: 'lib/api.ts', tests: 'api.test.ts', notes: null },
      { commentId: 'promote', verdict: 'blocked', files: null, tests: null, notes: 'proxy semantics undecided' },
    ])
    // The spec section is still the original context, untouched by the follow-up.
    expect(packet.sections[0].title).toBe('Ticket 1')
  })

  it('reports null — not "all resolved" — when the run gave no per-comment report', () => {
    const packet = followUpDelivery('Tests 6818 passed\nVERIFICATION: PASS')
    expect(packet.followUp?.id).toBe('fu-1')
    expect(packet.followUpReport).toBeNull()
  })

  it('an ordinary delivery carries no follow-up', () => {
    expect(delivery().followUp).toBeNull()
  })
})

describe('agentActions ("What the agent did")', () => {
  it('is null when the delivery runs recorded nothing', () => {
    expect(delivery().agentActions).toBeNull()
  })

  it('counts recorded actions by kind across the delivery runs and lists the runs to export', () => {
    const insert = db.prepare("INSERT INTO agent_actions (run_id, job_id, role, kind, target, ts, source) VALUES (?, ?, 'developer', ?, ?, '2026-10-21T10:00:00.000Z', 'claude-stream')")
    insert.run('run-1', 'run-1', 'read', 'a.ts')
    insert.run('run-1', 'run-1', 'read', 'b.ts')
    insert.run('run-1', 'run-1', 'exec', 'npm test')
    insert.run('run-2', 'run-2', 'write', 'c.ts')
    insert.run('other', 'other', 'network', 'https://example.com')
    const packet = delivery({ runIds: ['run-1', 'run-2', 'run-3'] })
    expect(packet.agentActions).toEqual({
      counts: { read: 2, write: 1, exec: 1, mcp: 0, network: 0 },
      total: 4,
      runIds: ['run-1', 'run-2'],
    })
  })
})

describe('composeReviewPacket — what to look at (reviewer risk brief)', () => {
  const record = {
    source: 'pipeline' as const, approved: true, score: 90, recordedAt: null, diagnostic: null, droppedEntries: 0,
    brief: {
      behaviourChanges: [{ what: 'Retries stop at 3', where: 'retry.ts:41', userVisible: true }],
      invariantsTouched: [{ invariant: 'Queue order', evidence: 'queue.ts:120', status: 'kept' as const }],
      untested: [{ path: 'retry.ts', why: 'timeout branch' }],
      risks: [{ severity: 'high' as const, area: 'data', whatToLookAt: 'Drops a default', ref: 'm.ts:9' }, { severity: 'medium' as const, area: 'api', whatToLookAt: 'Renamed field', ref: 'a.ts:2' }],
      humanChecks: ['Check the copy'],
      divergences: [],
    },
  }

  it('carries the full brief and a risk summary for analytics', () => {
    delivery({ evidence: evidence({ reviewBrief: record }) })
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
    expect(packet.whatToLookAt?.risks.map((risk) => risk.severity)).toEqual(['high', 'medium'])
    expect(packet.whatToLookAt?.behaviourChanges[0]).toMatchObject({ ticketId: 1, what: 'Retries stop at 3' })
    expect(packet.whatToLookAt?.humanChecks).toEqual([{ ticketId: 1, text: 'Check the copy' }])
    expect(packet.riskSummary).toMatchObject({ highCount: 1, mediumCount: 1, top: { whatToLookAt: 'Drops a default' } })
  })

  it('renders a partial brief and a dropped brief as a diagnostic', () => {
    delivery({ evidence: evidence({ reviewBrief: { ...record, brief: { ...record.brief, risks: [], behaviourChanges: [], invariantsTouched: [] } } }) })
    expect(composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! }).whatToLookAt).toMatchObject({ risks: [], untested: [{ path: 'retry.ts' }] })
    db.prepare('UPDATE rail_pr_deliveries SET settle_evidence = ? WHERE id = ?').run(JSON.stringify(evidence({ reviewBrief: { ...record, brief: null, diagnostic: 'Review brief dropped after the repair turn' } })), 'del-1')
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
    expect(packet.whatToLookAt).toMatchObject({ risks: [], diagnostics: [{ ticketId: 1, message: 'Review brief dropped after the repair turn' }] })
    expect(packet.riskSummary).toMatchObject({ top: null, diagnostic: true })
  })

  it('is absent for runs without a brief, so older packets look as before', () => {
    delivery()
    const packet = composeReviewPacket({ db, row: getPrDelivery(db, 'del-1')! })
    expect(packet.whatToLookAt).toBeNull()
    expect(packet.riskSummary).toBeNull()
  })

  it('carries the top risk on snapshots, cards and rail.pr_state only when a brief exists', () => {
    delivery({ evidence: evidence({ reviewBrief: record }) })
    const snap = toPrDeliverySnapshot(getPrDelivery(db, 'del-1')!)
    expect(snap.riskSummary).toMatchObject({ highCount: 1, top: { severity: 'high', whatToLookAt: 'Drops a default' } })
    expect(toPrDecisionCardEnvelope('p1', snap).riskSummary).toEqual(snap.riskSummary)
    expect(toRailPrStateMessage('p1', snap).riskSummary).toEqual(snap.riskSummary)
    db.prepare('UPDATE rail_pr_deliveries SET settle_evidence = ? WHERE id = ?').run(JSON.stringify(evidence()), 'del-1')
    const plain = toPrDeliverySnapshot(getPrDelivery(db, 'del-1')!)
    expect('riskSummary' in plain).toBe(false)
    expect('riskSummary' in toPrDecisionCardEnvelope('p1', plain)).toBe(false)
  })
})

describe('composeReviewPacket — phase-3 sections', () => {
  it('shows requirements demonstrated, the baseline and the human-only rules from settle evidence', () => {
    const settle = evidence({
      specTrace: { evidence: 'receipt', receiptId: 'r', generatedAt: null, changes: ['c'], requirements: 3, demonstrated: [{ id: 's/a', name: 'A', tests: [] }, { id: 's/b', name: 'B', tests: [] }], undemonstrated: [{ id: 's/c', name: 'C', reason: 'no-test', tests: [] }], untagged: [], touched: ['s/c'], touchedUndemonstrated: ['s/c'], omitted: 0 },
      baseline: { status: 'passed', change: 'c', recordedAt: null, uncovered: ['src/x.ts'], covered: 0, tests: ['src/x.test.ts'], receiptId: 'r0', reason: null, capabilities: [{ capability: 's', requirements: 1, demonstrated: 0 }], cost: { invocations: 2, costUsd: 0.25, inputTokens: null, outputTokens: null } },
    })
    settle.humanRules = [{ text: 'Copy reviewed by design', source: 'AGENTS.md:9' }]
    const packet = delivery({ evidence: settle })
    expect(packet.requirementsDemonstrated).toMatchObject({ demonstrated: 2, total: 3, touched: 1, touchedDemonstrated: 0 })
    expect(packet.baseline).toEqual([expect.objectContaining({ ticketId: 1, status: 'passed', cost: expect.objectContaining({ costUsd: 0.25 }) })])
    expect(packet.needsHumanEyes).toEqual([{ text: 'Copy reviewed by design', source: 'AGENTS.md:9' }])
  })

  it('omits the sections for evidence without phase-3 records', () => {
    const packet = delivery()
    expect(packet.requirementsDemonstrated).toBeNull()
    expect(packet.baseline).toBeNull()
    expect(packet.needsHumanEyes).toBeNull()
  })
})
