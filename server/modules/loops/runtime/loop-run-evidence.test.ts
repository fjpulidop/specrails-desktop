import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, createJob, getJobEvents, initDb, type DbInstance } from '../../../db'
import {
  ACCEPTED_WITH_FINDINGS_ENDS, DROPPED_CHECK_NODES, FLAKY_PASS_NODES, RUN_EVIDENCE_EVENT, emptyRunEvidence, evidenceStrength, extractRunEvidence, parseRunEvidence, readEvidenceStrength, readRunEvidence, recordRunEvidence,
  runNeedsOutputEvidence, settleRunEvidence, type EvidenceScope, type RunEvidence,
} from './loop-run-evidence'
import type { LoopRunRequest } from './loop-run-manager'
import { createLoopRun, finishLoopRun, getLoopRun, parseLoopRunEvidenceFlags, saveDefinitionRun, setLoopRunEvidenceFlags } from './loop-runs-store'
import { readReceiptCarryState, updateReceiptCarrySettings } from './receipt-carry-policy'

const ACCEPTED_WITH_FINDINGS_END = ACCEPTED_WITH_FINDINGS_ENDS[0]!

let db: DbInstance
let seq = 0
beforeEach(() => { db = initDb(':memory:'); seq = 0 })

function launch(id: string, over: { loopId?: string; graph?: unknown } = {}): void {
  createLoopRun(db, { id, projectId: 'p1', loopId: over.loopId ?? 'factory:implement', ticketIds: [7], iterationLimit: 12, startedAt: '2026-12-01T10:00:00.000Z' })
  createJob(db, { id, command: 'loop: implement', owner: 'loop', started_at: '2026-12-01T10:00:00.000Z' })
  if (over.graph) saveDefinitionRun(db, id, { request: { runId: id, projectId: 'p1', loopId: over.loopId ?? 'factory:implement', cwd: '/fixture', graph: over.graph } as unknown as LoopRunRequest })
}
const endThrough = (runId: string, nodeId: string) => appendEvent(db, runId, ++seq, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: seq, nodeId, status: 'ok' }) })
const flagsOf = (runId: string) => parseLoopRunEvidenceFlags(getLoopRun(db, runId)!.evidence_flags)
const records = (runId: string) => getJobEvents(db, runId).filter(event => event.event_type === RUN_EVIDENCE_EVENT).map(event => JSON.parse(event.payload) as RunEvidence)

const verified = { ok: true, verified: true, reasons: [] }
const scope = (nodePath: string, kind: string, output: unknown, status = 'succeeded'): EvidenceScope => ({ nodePath, kind, status, output })
const flakyVerify = scope('verify', 'verify', {
  receiptId: 'r-2', evidenceFlags: ['flaky_pass'], flakyNote: 'npm test failed once',
  flaky: [{ repositoryId: 'app', command: 'npm', args: ['test', '--', '--run'], cwd: '.', scope: 'confirmation', reason: 'passed on the unchanged candidate', candidateHash: 'abc', first: { exitCode: 1 }, second: { exitCode: 0 } }],
})
const rejectedReview = scope('reviewer', 'role-turn', { structured: { approved: false, issues: ['The empty state has no test', '  [advice]  rename the helper  ', 'The empty state has no test'], score: 62 } })
const graphWith = (params: Record<string, unknown>) => ({ nodes: [{ id: 'verify', type: 'core', data: { kind: 'verify', params } }], edges: [] })

describe('extractRunEvidence', () => {
  it('reports nothing for a verified success without shortcuts', () => {
    expect(extractRunEvidence({ outcome: 'success', completion: verified, scopes: [scope('verify', 'verify', { receiptId: 'r-1', commands: [] })] }))
      .toEqual({ ...emptyRunEvidence(), success: true, verified: true, outputs: 'read' })
    expect(extractRunEvidence({ outcome: 'success', completion: verified })).toMatchObject({ flags: [], outputs: 'not-read' })
  })

  it('names the checks that passed only on a re-run, and ignores a baseline run and a failed step', () => {
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [
      flakyVerify,
      scope('baseline', 'verify', { baseline: true, evidenceFlags: ['flaky_pass'], flaky: [{ command: 'npm', args: ['run', 'lint'] }] }),
      scope('verify-archive', 'verify', { evidenceFlags: ['flaky_pass'], flaky: [{ command: 'ignored' }] }, 'failed'),
      scope('reviewer', 'role-turn', { flaky: [{ command: 'not a verify node' }] }),
    ] })
    expect(evidence.flags).toEqual(['flaky_pass'])
    expect(evidence.flaky).toEqual([{ nodePath: 'verify', command: 'npm test -- --run', repositoryId: 'app', scope: 'confirmation', reason: 'passed on the unchanged candidate', candidateHash: 'abc' }])
  })

  it('still flags a flaky pass whose commands the run did not name', () => {
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [scope('verify', 'verify', { evidenceFlags: ['flaky_pass'] })] })
    expect(evidence).toMatchObject({ flags: ['flaky_pass'], flaky: [{ nodePath: 'verify', command: '(not named by the run)' }] })
  })

  it('reads a trusted carry from the completion and the archive node, and a comparison without flagging it', () => {
    const carried = extractRunEvidence({ outcome: 'success', scopes: [scope('archive', 'openspec-archive', { change: 'c', archived: true, carried: true, carry: { mode: 'trusted', eligible: true, reason: 'artifact_tree_only', changeCount: 4 } })],
      completion: { ...verified, evidenceFlags: ['carried_receipt'], receiptCarry: { carried: { receiptId: 'rc-1', carriedFrom: 'r-1', fromCandidateHash: 'h0', candidateHash: 'h1', changeCount: 4 } } } })
    expect(carried.flags).toEqual(['carried_receipt'])
    expect(carried.carry).toEqual({ mode: 'trusted', carried: true, comparison: null, eligible: true, reason: 'artifact_tree_only', receiptId: 'rc-1', carriedFrom: 'r-1', candidateHash: 'h1', changeCount: 4 })
    const compared = extractRunEvidence({ outcome: 'success', completion: { ...verified, evidenceFlags: ['carry_compare_agreed'], receiptCarry: { comparison: { result: 'agreed', mode: 'compare', carriedReceiptId: 'rc-2', receiptId: 'r-9', candidateHash: 'h2', planHash: 'plan-1', executedCommands: 3, reusedCommands: 1 } } } })
    // Compare mode ran the full suite after the archive: it certifies nothing and relaxes nothing.
    expect(compared.flags).toEqual([])
    expect(compared.carry).toEqual({ mode: 'compare', carried: false, comparison: 'agreed', planHash: 'plan-1', receiptId: 'r-9', carriedFrom: 'rc-2', candidateHash: 'h2', executedCommands: 3, reusedCommands: 1 })
    // A trusted carry names the verification plan too: the policy ties the trust to the plan it was earned on.
    const planned = extractRunEvidence({ outcome: 'success', completion: { ...verified, evidenceFlags: ['carried_receipt'], receiptCarry: { carried: { carriedFrom: 'r-1', candidateHash: 'h1', planHash: 'plan-2', changeCount: 1 } } } })
    // Core names the project's own plan beside the full one, on the carried record and on the comparison.
    const configured = extractRunEvidence({ outcome: 'success', completion: { ...verified, evidenceFlags: ['carried_receipt'], receiptCarry: { carried: { carriedFrom: 'r-1', candidateHash: 'h1', planHash: 'plan-2', configuredPlanHash: 'configured-1', changeCount: 1 } } } })
    expect(configured.carry).toMatchObject({ planHash: 'plan-2', configuredPlanHash: 'configured-1' })
    const comparedConfigured = extractRunEvidence({ outcome: 'success', completion: { ...verified, evidenceFlags: ['carry_compare_agreed'], receiptCarry: { comparison: { result: 'agreed', planHash: 'plan-3', configuredPlanHash: 'configured-1' } } } })
    expect(comparedConfigured.carry).toMatchObject({ comparison: 'agreed', planHash: 'plan-3', configuredPlanHash: 'configured-1' })
    expect(planned.carry).not.toHaveProperty('configuredPlanHash')
    expect(planned.carry).toMatchObject({ mode: 'trusted', carried: true, comparison: null, planHash: 'plan-2' })
  })

  it('marks a delivery whose proposed check the person dropped: the full plan did not pass on it', () => {
    const through = (...nodes: string[]) => (node: string) => nodes.includes(node)
    const dropped = extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: through('check', 'use-configured', 'done') })
    expect(dropped.flags).toEqual(['dropped_check'])
    expect(DROPPED_CHECK_NODES).toEqual(['use-configured'])
    expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: through('check', 'done') }).flags).toEqual([])
    // Only a success stands behind a delivery; a custom loop names its own step.
    expect(extractRunEvidence({ outcome: 'failed', completion: { ok: false, verified: false, reasons: [] }, endedThrough: through('use-configured') }).flags).toEqual([])
    expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: through('skip-proposal'), droppedCheckNodes: ['skip-proposal'] }).flags).toEqual(['dropped_check'])
    // It stacks with any other relaxation, and is never the "full" statement.
    expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: through('use-configured', 'record-flaky-pass') }).flags).toEqual(['flaky_pass', 'dropped_check'])
  })

  it('keeps a comparison that disagreed on a failed run, without any flag', () => {
    const evidence = extractRunEvidence({ outcome: 'failed', completion: { ok: false, verified: false, reasons: ['verification_failed'], evidenceFlags: ['carry_compare_disagreed'], receiptCarry: { comparison: { result: 'disagreed', planHash: 'plan-1' } } },
      scopes: [flakyVerify], endedThrough: () => true })
    expect(evidence).toMatchObject({ flags: [], flaky: [], openFindings: [], carry: { mode: 'compare', comparison: 'disagreed', planHash: 'plan-1' } })
  })

  it('says why a compare-mode carry was not eligible, from the archive node alone', () => {
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [scope('archive', 'openspec-archive', { carried: false, carry: { mode: 'compare', eligible: false, reason: 'source_references_artifact_tree' } })] })
    expect(evidence.flags).toEqual([])
    expect(evidence.carry).toEqual({ mode: 'compare', carried: false, comparison: null, eligible: false, reason: 'source_references_artifact_tree' })
  })

  it('lists the open findings when the run ended through the accepted-with-findings end', () => {
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [rejectedReview, scope('architect', 'role-turn', { structured: { question: 'q' } })], endedThrough: node => node === ACCEPTED_WITH_FINDINGS_END })
    expect(evidence.flags).toEqual(['accepted_with_open_findings'])
    expect(evidence.openFindings).toEqual(['The empty state has no test', '[advice] rename the helper'])
    // The same review on an ordinary end is not an accepted delivery; a custom end id is honoured.
    expect(extractRunEvidence({ outcome: 'success', completion: verified, scopes: [rejectedReview], endedThrough: node => node === 'done' }).flags).toEqual([])
    expect(extractRunEvidence({ outcome: 'success', completion: verified, scopes: [rejectedReview], endedThrough: node => node === 'deliver-anyway', acceptedWithFindingsEnds: ['deliver-anyway'] }).flags).toEqual(['accepted_with_open_findings'])
    // Without the outputs the decision is still flagged; the findings are simply not listed.
    expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: node => node === ACCEPTED_WITH_FINDINGS_END })).toMatchObject({ flags: ['accepted_with_open_findings'], openFindings: [] })
  })

  it('honours both built-in recipes\' ends, and the step a recipe takes only after a flaky pass', () => {
    expect(ACCEPTED_WITH_FINDINGS_ENDS).toEqual(['done-open-findings', 'done-with-findings'])
    for (const end of ACCEPTED_WITH_FINDINGS_ENDS) expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: node => node === end }).flags).toEqual(['accepted_with_open_findings'])
    expect(FLAKY_PASS_NODES).toEqual(['record-flaky-pass', 'record-flaky-pass-archive'])
    // The recipe recorded the flaky pass itself: flagged even when the outputs were not read, with the step named.
    expect(extractRunEvidence({ outcome: 'success', completion: verified, endedThrough: node => node === 'record-flaky-pass-archive' }))
      .toMatchObject({ flags: ['flaky_pass'], flaky: [{ nodePath: 'record-flaky-pass-archive', command: '(not named by the run)' }] })
    // With the outputs, the commands are named instead.
    expect(extractRunEvidence({ outcome: 'success', completion: verified, scopes: [flakyVerify], endedThrough: node => node === 'record-flaky-pass' }).flaky).toEqual([expect.objectContaining({ nodePath: 'verify', command: 'npm test -- --run' })])
    expect(extractRunEvidence({ outcome: 'failed', completion: verified, endedThrough: () => true }).flags).toEqual([])
  })

  it('bounds the findings and says how many were left out', () => {
    const issues = Array.from({ length: 27 }, (_, index) => `finding ${index} ${'x'.repeat(400)}`)
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [scope('reviewer', 'role-turn', { approved: false, issues })], endedThrough: node => node === ACCEPTED_WITH_FINDINGS_END })
    expect([evidence.openFindings.length, evidence.openFindingsOmitted, evidence.openFindings[0]!.length]).toEqual([20, 7, 300])
  })

  it('flags an unverified success, a re-emitted reply and outputs that could not be read', () => {
    expect(extractRunEvidence({ outcome: 'success', completion: { ok: true, verified: false, reasons: [] } })).toMatchObject({ flags: ['unverified'], verified: false })
    expect(extractRunEvidence({ outcome: 'success', completion: verified, scopes: [scope('reviewer', 'role-turn', { structured: { approved: true, issues: [] }, evidenceFlags: ['structured_reemit'] })] }))
      .toMatchObject({ flags: ['structured_reemit'], reemitted: ['reviewer'] })
    expect(extractRunEvidence({ outcome: 'success', completion: verified, outputsUnavailable: true })).toMatchObject({ flags: ['evidence_unread'], outputs: 'unavailable' })
    // A run without a Core completion (the legacy engine) claims nothing either way.
    expect(extractRunEvidence({ outcome: 'success' })).toEqual({ ...emptyRunEvidence(), success: true })
    expect(extractRunEvidence({ outcome: 'success', completion: 'nonsense', scopes: [scope('verify', 'verify', 'nonsense'), scope('x', 'verify', null)] }).flags).toEqual([])
  })

  it('reports every relaxation of one run, in a fixed order', () => {
    const evidence = extractRunEvidence({ outcome: 'success', scopes: [flakyVerify, rejectedReview], endedThrough: node => node === ACCEPTED_WITH_FINDINGS_END,
      completion: { ...verified, evidenceFlags: ['carried_receipt'], receiptCarry: { carried: { receiptId: 'rc-1' } } } })
    expect(evidence.flags).toEqual(['accepted_with_open_findings', 'flaky_pass', 'carried_receipt'])
  })
})

describe('recording and reading', () => {
  it('adds the flags to the attempt, keeps the ones already there and stores the detail', () => {
    launch('run')
    setLoopRunEvidenceFlags(db, 'run', ['unverified'])
    const evidence = extractRunEvidence({ outcome: 'success', completion: verified, scopes: [flakyVerify, scope('reviewer', 'role-turn', { evidenceFlags: ['structured_reemit'] })] })
    recordRunEvidence(db, 'run', evidence)
    expect(flagsOf('run')).toEqual(['flaky_pass', 'unverified'])
    expect(records('run')).toEqual([evidence])
    // The read model merges the column (settlement's own `unverified`) with the record's extra relaxations.
    expect(readRunEvidence(db, 'run')).toMatchObject({ flags: ['flaky_pass', 'unverified', 'structured_reemit'], flaky: [{ command: 'npm test -- --run' }], reemitted: ['reviewer'], outputs: 'read' })
  })

  it('writes no record for a failure with nothing to say, and reads a run without a record from its flags', () => {
    launch('failed')
    recordRunEvidence(db, 'failed', extractRunEvidence({ outcome: 'failed' }))
    expect(records('failed')).toEqual([])
    expect(readRunEvidence(db, 'failed')).toEqual(emptyRunEvidence())
    launch('old')
    setLoopRunEvidenceFlags(db, 'old', ['unverified'])
    expect(readRunEvidence(db, 'old')).toMatchObject({ flags: ['unverified'], verified: null })
    expect(readRunEvidence(db, 'missing')).toBeNull()
  })

  it('reads the latest record and drops what it does not know', () => {
    launch('run')
    recordRunEvidence(db, 'run', extractRunEvidence({ outcome: 'success', completion: verified }))
    appendEvent(db, 'run', 99, { event_type: RUN_EVIDENCE_EVENT, source: 'stdout', payload: JSON.stringify({ version: 1, flags: ['flaky_pass', 'made_up'], verified: 'yes', flaky: [{ nodePath: 'verify', command: 'npm test' }, { command: 3 }, null], carry: { mode: 'forced', carried: true }, openFindings: ['a', 5], outputs: 'whatever' }) })
    expect(readRunEvidence(db, 'run')).toEqual({ ...emptyRunEvidence(), flags: ['flaky_pass'], flaky: [{ nodePath: 'verify', command: 'npm test' }], openFindings: ['a'] })
    // The row's own outcome says it succeeded, whatever a record claims.
    finishLoopRun(db, 'run', { outcome: 'success', finishedAt: '2026-12-01T11:00:00.000Z' })
    expect(readRunEvidence(db, 'run')!.success).toBe(true)
    expect([parseRunEvidence('{broken'), parseRunEvidence({ version: 2 }), parseRunEvidence(null)]).toEqual([null, null, null])
  })
})

describe('settleRunEvidence', () => {
  it('reads the node outputs only when the run can depend on them', async () => {
    launch('plain', { graph: graphWith({}) })
    const probe = vi.fn(async () => ({ status: 'succeeded', scopes: [flakyVerify] }))
    expect(runNeedsOutputEvidence(db, 'plain')).toBe(false)
    expect(await settleRunEvidence(db, 'plain', { outcome: 'success', completion: verified, probe })).toMatchObject({ flags: [], outputs: 'not-read', verified: true })
    expect(probe).not.toHaveBeenCalled()
    launch('flaky', { graph: graphWith({ flakyConfirm: 'auto' }) })
    expect(runNeedsOutputEvidence(db, 'flaky')).toBe(true)
    expect(await settleRunEvidence(db, 'flaky', { outcome: 'success', completion: verified, probe })).toMatchObject({ flags: ['flaky_pass'], outputs: 'read' })
    expect(probe).toHaveBeenCalledTimes(1)
    expect(flagsOf('flaky')).toEqual(['flaky_pass'])
    // A failure never reads them: its flags could not qualify anything.
    launch('red', { graph: graphWith({ flakyConfirm: 'auto' }) })
    await settleRunEvidence(db, 'red', { outcome: 'failed', completion: { ok: false, verified: false, reasons: ['x'] }, probe })
    expect(probe).toHaveBeenCalledTimes(1)
    expect(flagsOf('red')).toEqual([])
  })

  it('never counts a delivery as clean when its check results could not be read back', async () => {
    launch('a', { graph: graphWith({ flakyConfirm: 'auto' }) })
    expect(await settleRunEvidence(db, 'a', { outcome: 'success', completion: verified, probe: async () => ({ status: 'unavailable' }) })).toMatchObject({ flags: ['evidence_unread'], outputs: 'unavailable' })
    launch('b', { graph: graphWith({ flakyConfirm: 'auto' }) })
    expect(await settleRunEvidence(db, 'b', { outcome: 'success', completion: verified, probe: async () => { throw new Error('core gone') } })).toMatchObject({ flags: ['evidence_unread'] })
    expect(readRunEvidence(db, 'b')!.flags).toEqual(['evidence_unread'])
  })

  it('finds the accepted-with-findings end in the run\'s own steps and lists the findings', async () => {
    launch('accepted', { graph: graphWith({}) })
    endThrough('accepted', ACCEPTED_WITH_FINDINGS_END)
    const evidence = await settleRunEvidence(db, 'accepted', { outcome: 'success', completion: verified, probe: async () => ({ status: 'succeeded', scopes: [rejectedReview] }) })
    expect(evidence).toMatchObject({ flags: ['accepted_with_open_findings'], openFindings: ['The empty state has no test', '[advice] rename the helper'] })
    expect(flagsOf('accepted')).toEqual(['accepted_with_open_findings'])
  })

  it('reads the outputs of a run that stepped through the recipe\'s flaky-pass record', async () => {
    launch('stepped', { graph: graphWith({}) })
    endThrough('stepped', 'record-flaky-pass')
    const probe = vi.fn(async () => ({ status: 'succeeded', scopes: [flakyVerify] }))
    expect(await settleRunEvidence(db, 'stepped', { outcome: 'success', completion: verified, probe })).toMatchObject({ flags: ['flaky_pass'], flaky: [{ command: 'npm test -- --run' }] })
    expect(probe).toHaveBeenCalledTimes(1)
    // The outputs are gone: the flaky pass is still flagged, and so is the unread evidence.
    launch('gone', { graph: graphWith({}) })
    endThrough('gone', 'record-flaky-pass')
    expect((await settleRunEvidence(db, 'gone', { outcome: 'success', completion: verified, probe: async () => ({ status: 'unavailable' }) })).flags).toEqual(['flaky_pass', 'evidence_unread'])
  })

  it('reads the outputs when the launch asked for a re-emit turn', async () => {
    launch('reemit', { graph: graphWith({}) })
    const probe = async () => ({ status: 'succeeded', scopes: [scope('reviewer', 'role-turn', { evidenceFlags: ['structured_reemit'] })] })
    expect((await settleRunEvidence(db, 'reemit', { outcome: 'success', completion: verified, probe, readOutputs: true })).flags).toEqual(['structured_reemit'])
    // The column holds only the flags the store knows; the record holds all of them.
    expect(flagsOf('reemit')).toEqual([])
    expect(readRunEvidence(db, 'reemit')!.flags).toEqual(['structured_reemit'])
  })

  it('feeds the receipt-carry policy, promotes after the agreed deliveries and says so in the run log', async () => {
    const agreed = { ...verified, evidenceFlags: ['carry_compare_agreed'], receiptCarry: { comparison: { result: 'agreed', planHash: 'plan-1' } } }
    const lines: string[] = []
    // Promotion by itself is the person's opt-in; without it the same deliveries are only measured.
    updateReceiptCarrySettings(db, { autoPromote: true })
    for (let index = 1; index <= 5; index += 1) {
      launch(`run-${index}`)
      await settleRunEvidence(db, `run-${index}`, { outcome: 'success', completion: agreed, log: line => lines.push(line), now: () => Date.parse('2026-12-02T00:00:00.000Z') })
    }
    expect(readReceiptCarryState(db)).toMatchObject({ settings: { mode: 'trusted' }, loops: { 'factory:implement': { agreed: 5, planHash: 'plan-1', lastRunId: 'run-5' } } })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('5 deliveries in a row agreed')
    // Settling the same run again (a replay after a restart) counts nothing twice.
    await settleRunEvidence(db, 'run-5', { outcome: 'success', completion: agreed })
    expect(readReceiptCarryState(db).loops['factory:implement']!.agreed).toBe(5)
    // One disagreement, on a failed run, sends the project back to compare.
    launch('red')
    await settleRunEvidence(db, 'red', { outcome: 'failed', log: line => lines.push(line), completion: { ok: false, verified: false, reasons: ['verification_failed'], evidenceFlags: ['carry_compare_disagreed'], receiptCarry: { comparison: { result: 'disagreed', planHash: 'plan-1' } } } })
    expect(readReceiptCarryState(db)).toMatchObject({ settings: { mode: 'compare' }, loops: { 'factory:implement': { agreed: 0, lastResult: 'disagreed' } } })
    expect(lines[1]).toContain('back to compare mode')
    expect(flagsOf('red')).toEqual([])
  })

  it('counts deliveries of different tickets toward the same trust when the configured plan is the same, and keeps both hashes on record', async () => {
    updateReceiptCarrySettings(db, { autoPromote: true })
    const lines: string[] = []
    for (let index = 1; index <= 5; index += 1) {
      launch(`ticket-${index}`)
      // Each ticket's proposals give the receipt another full plan hash; the configured checks are the same.
      await settleRunEvidence(db, `ticket-${index}`, { outcome: 'success', log: line => lines.push(line), completion: { ...verified, evidenceFlags: ['carry_compare_agreed'], receiptCarry: { comparison: { result: 'agreed', planHash: `full-${index}`, configuredPlanHash: 'configured-1' } } } })
    }
    expect(readReceiptCarryState(db)).toMatchObject({ settings: { mode: 'trusted' }, loops: { 'factory:implement': { agreed: 5, planHash: 'configured-1' } } })
    expect(lines.filter(line => line.includes('the verification plan changed'))).toEqual([])
    expect(lines.filter(line => line.includes('5 deliveries in a row agreed'))).toHaveLength(1)
    expect(readRunEvidence(db, 'ticket-5')!.carry).toMatchObject({ planHash: 'full-5', configuredPlanHash: 'configured-1' })
  })

  it('never throws into the settlement', async () => {
    const broken = { prepare: () => { throw new Error('database is closed') } } as unknown as DbInstance
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Nothing to write: the result is still reported. A flag that cannot be written is logged, never thrown.
    await expect(settleRunEvidence(broken, 'x', { outcome: 'success', completion: verified })).resolves.toMatchObject({ flags: [], verified: true })
    await expect(settleRunEvidence(broken, 'x', { outcome: 'success', completion: { ok: true, verified: false, reasons: [] } })).resolves.toEqual(emptyRunEvidence())
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

describe('evidenceStrength', () => {
  const run = (over: Partial<RunEvidence>): RunEvidence => ({ ...emptyRunEvidence(), success: true, verified: true, ...over })

  it('claims nothing for runs that recorded nothing', () => {
    expect(evidenceStrength([])).toBeNull()
    expect(evidenceStrength([null, undefined, emptyRunEvidence()])).toBeNull()
    // A failed attempt is not part of the delivery, whatever it recorded.
    expect(evidenceStrength([run({ success: false, verified: false, flags: ['flaky_pass'] })])).toBeNull()
    expect(evidenceStrength([run({}), run({ success: false, verified: false })])).toMatchObject({ level: 'full' })
    // A success that recorded no verification fact (an earlier build) is never counted as verified...
    expect(evidenceStrength([run({}), run({ verified: null })])).toBeNull()
    // ...but a relaxation another run of the delivery took is still said.
    expect(evidenceStrength([run({ flags: ['flaky_pass'] }), run({ verified: null })])).toMatchObject({ level: 'qualified', relaxations: ['flaky_pass'] })
  })

  it('says a full verification, an unverified one and a single relaxation in one sentence', () => {
    expect(evidenceStrength([run({})])).toMatchObject({ level: 'full', code: 'evidence.full', statement: 'The verification plan passed on the delivered tree.', relaxations: [], stacked: false })
    expect(evidenceStrength([run({}), run({ verified: false })])).toMatchObject({ level: 'unverified', stacked: false })
    expect(evidenceStrength([run({ flags: ['unverified'], verified: false })])).toMatchObject({ level: 'unverified', code: 'evidence.unverified', statement: 'Not verified here on the delivered tree.' })
    const flaky = evidenceStrength([run({ flags: ['flaky_pass'], flaky: [{ nodePath: 'verify', command: 'npm test' }] })])!
    expect(flaky).toMatchObject({ level: 'qualified', code: 'evidence.flakyPass', statement: '1 check passed on a re-run after a failure (flaky).', stacked: false, lines: [{ flag: 'flaky_pass', values: { count: 1 }, items: ['npm test'] }] })
    const carried = evidenceStrength([run({ flags: ['carried_receipt'], carry: { mode: 'trusted', carried: true, comparison: null, reason: 'artifact_tree_only', changeCount: 3 } })])!
    expect(carried.statement).toBe('The full verification passed before the archive; its receipt was carried to the delivered tree (only OpenSpec artifacts changed, 3 files); the suite did not run again after the archive.')
    expect(evidenceStrength([run({ flags: ['accepted_with_open_findings'], openFindings: ['a', 'b'], openFindingsOmitted: 1 })])!.statement).toBe('Delivered by the person\'s decision with 3 review findings still open.')
    expect(evidenceStrength([run({ flags: ['evidence_unread'] })])!.lines[0]!.code).toBe('evidence.unread')
    expect(evidenceStrength([run({ flags: ['dropped_check'] })])).toMatchObject({ level: 'qualified', code: 'evidence.droppedCheck', statement: 'A check the run\'s own plan proposed could not launch and was dropped by the person\'s decision; only the configured checks passed on the delivered tree.' })
    expect(evidenceStrength([run({ flags: ['structured_reemit'], reemitted: ['reviewer'] })])!.lines[0]).toMatchObject({ code: 'evidence.structuredReemit', items: ['reviewer'] })
  })

  it('says prominently when a delivery rests on more than one relaxation, across its runs', () => {
    const strength = evidenceStrength([
      run({ flags: ['flaky_pass'], flaky: [{ nodePath: 'verify', command: 'npm test' }, { nodePath: 'verify', command: 'npm run lint' }] }),
      run({ flags: ['carried_receipt'], carry: { mode: 'trusted', carried: true, comparison: null } }),
    ])!
    expect(strength).toMatchObject({ level: 'stacked', code: 'evidence.stacked', stacked: true, relaxations: ['flaky_pass', 'carried_receipt'] })
    expect(strength.statement).toMatch(/^This delivery rests on 2 relaxations at once: 2 checks passed on a re-run after a failure \(flaky\); the full verification passed before the archive/)
    expect(strength.lines.map(line => line.flag)).toEqual(['flaky_pass', 'carried_receipt'])
  })

  it('notes a carry comparison without calling it a relaxation', () => {
    const strength = evidenceStrength([run({ carry: { mode: 'compare', carried: false, comparison: 'agreed' } })])!
    expect(strength).toMatchObject({ level: 'full', relaxations: [], notes: ['receipt carry was only compared: the full verification after the archive agreed with it'] })
  })

  it('reads the strength of a delivery from its runs in the database', () => {
    launch('one')
    launch('two')
    recordRunEvidence(db, 'one', extractRunEvidence({ outcome: 'success', completion: verified }))
    finishLoopRun(db, 'two', { outcome: 'success', finishedAt: '2026-12-01T11:00:00.000Z', terminalFacts: { endNodeId: 'done-unverified', evidenceFlags: ['unverified'] } })
    finishLoopRun(db, 'one', { outcome: 'success', finishedAt: '2026-12-01T11:00:00.000Z' })
    expect(readEvidenceStrength(db, ['one'])).toMatchObject({ level: 'full' })
    expect(readEvidenceStrength(db, ['one', 'two', 'missing'])).toMatchObject({ level: 'unverified', relaxations: ['unverified'] })
    expect(readEvidenceStrength(db, ['missing'])).toBeNull()
  })
})
