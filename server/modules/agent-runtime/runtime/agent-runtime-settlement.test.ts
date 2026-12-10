import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { initDb, createJob, appendEvent, getJobEvents } from '../../../db'
import { RUN_EVIDENCE_EVENT, readEvidenceStrength, readRunEvidence } from '../../loops/runtime/loop-run-evidence'
import { createLoopRun, getLoopRun, parseLoopRunEvidenceFlags, setLoopRunEvidenceFlags, type LoopRunEvidenceFlag } from '../../loops/runtime/loop-runs-store'
import { createPrDelivery, transitionDecision, getPrDelivery } from '../../delivery/runtime/rail-pr-store'
import { readProjectScorecard } from '../../scorecard/adapters/sqlite'
import type { WsMessage } from '../../../types'
import { settleRuntimeContinuation } from './agent-runtime-settlement'
import { readCoreCompletion } from '../../../core-completion'
vi.mock('../../../core-completion', () => ({ readCoreCompletion: vi.fn(async () => ({
  change: 'notes', recordedAt: '2026-09-12T00:00:00Z',
  completion: { implementation: 'complete', validation: 'verified', archive: 'done', delivery: 'pending-host', reasons: [] },
  exceptions: [], checks: [], findings: [], phases: [],
})) }))

it.each([true, false])('reconciles only verified results (verified=%s), retaining failure history and usage', async valid => {
  const db = initDb(':memory:'), root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-settle-')))
  const contextPath = path.join(root, 'context.json')
  fs.writeFileSync(contextPath, JSON.stringify({ runId: 'run', repositories: [{ path: root }] }))
  createJob(db, { id: 'run', command: 'loop:implement', started_at: new Date().toISOString(), owner: 'loop' })
  db.prepare("UPDATE jobs SET status = 'failed', total_cost_usd = 9.39 WHERE id = 'run'").run()
  createPrDelivery(db, { id: 'delivery', railIndex: 3, loopId: 'implement', railKey: '3-implement', ticketIds: [4], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard' })
  transitionDecision(db, 'delivery', 'building', 'implementation_failed', { runIds: ['run'], branches: [{ runId: 'run', ticketId: 4, branch: 'feat/notes', succeeded: false, initialSha: 'a'.repeat(40), worktreePath: root }], implementationOutcome: 'failed', deliveryOutcome: 'blocked' })
  appendEvent(db, 'run', 0, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'main', kind: 'ai-step', template: '{{cmd:implement}}' }) })
  appendEvent(db, 'run', 1, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'main', status: 'failed', durationMs: 200 }) })
  const commit = vi.fn().mockResolvedValue({ clean: true, staged: true, committed: true, dirty: [] })
  const git = { run: vi.fn(async (args: string[]) => ({ code: 0, stdout: args[0] === 'branch' ? 'feat/notes' : 'b'.repeat(40), stderr: '' })) }
  const input = { db, projectId: 'p', runId: 'run', contextPath, cwd: root, env: {} }
  try {
    const action = settleRuntimeContinuation(input, { verify: () => ({ valid, reason: valid ? undefined : 'Stale receipt' }), git, commit })
    if (!valid) {
      await expect(action).rejects.toThrow('Stale receipt')
      expect(commit).not.toHaveBeenCalled()
      expect(getPrDelivery(db, 'delivery')?.decision).toBe('implementation_failed')
    } else {
      await action
      expect(getPrDelivery(db, 'delivery')).toMatchObject({ decision: 'on_review', implementation_outcome: 'succeeded', delivery_outcome: 'ready', status_detail: null, operation_token: null })
      expect(db.prepare("SELECT status,total_cost_usd FROM jobs WHERE id='run'").get()).toEqual({ status: 'completed', total_cost_usd: 9.39 })
      await settleRuntimeContinuation(input, { verify: () => ({ valid: true }), git, commit })
      expect(commit).toHaveBeenCalledTimes(1)
      expect(commit.mock.calls[0][2].split('\n')[0]).toBe('chore: recover follow-up (4)')
      expect(commit.mock.calls[0][2].split('\n\n')[1]).toBe('Run: run')
      const ends = db.prepare("SELECT payload FROM events WHERE job_id='run' AND event_type='loop_step_end' ORDER BY seq").all() as Array<{payload:string}>
      expect(ends.map(e => JSON.parse(e.payload).status)).toEqual(['failed', 'ok'])
      const completion = db.prepare("SELECT payload FROM events WHERE job_id='run' AND event_type='loop_completion' ORDER BY seq DESC LIMIT 1").get() as {payload:string}
      expect(JSON.parse(completion.payload).core).toEqual(await readCoreCompletion(input))
    }
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

describe('what a recovered success rests on', () => {
  const snapshot = (validation: 'verified' | 'with-exceptions') => ({
    change: 'notes', recordedAt: '2026-09-12T00:00:00Z',
    completion: { implementation: 'complete' as const, validation, archive: 'done' as const, delivery: 'pending-host' as const, reasons: [] },
    exceptions: [], checks: [], findings: [], phases: [],
  })
  /** A run that settled as failed, with its delivery waiting for recovery; `settle` runs the host's local settlement. */
  function recovered(flagsOfFailedAttempt: LoopRunEvidenceFlag[] = []) {
    const db = initDb(':memory:'), root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-settle-evidence-')))
    const contextPath = path.join(root, 'context.json')
    fs.writeFileSync(contextPath, JSON.stringify({ runId: 'run', repositories: [{ path: root }] }))
    createLoopRun(db, { id: 'run', projectId: 'p', loopId: 'implement', ticketIds: [4], iterationLimit: 12, startedAt: '2026-12-01T10:00:00.000Z' })
    createJob(db, { id: 'run', command: 'loop:implement', started_at: new Date().toISOString(), owner: 'loop' })
    db.prepare("UPDATE jobs SET status = 'failed' WHERE id = 'run'").run()
    db.prepare("UPDATE loop_runs SET status = 'completed', final_outcome = 'failed' WHERE id = 'run'").run()
    if (flagsOfFailedAttempt.length) setLoopRunEvidenceFlags(db, 'run', flagsOfFailedAttempt)
    createPrDelivery(db, { id: 'delivery', railIndex: 3, loopId: 'implement', railKey: '3-implement', ticketIds: [4], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard' })
    transitionDecision(db, 'delivery', 'building', 'implementation_failed', { runIds: ['run'], branches: [{ runId: 'run', ticketId: 4, branch: 'feat/notes', succeeded: false, initialSha: 'a'.repeat(40), worktreePath: root }], implementationOutcome: 'failed', deliveryOutcome: 'blocked' })
    const commit = vi.fn().mockResolvedValue({ clean: true, staged: true, committed: true, dirty: [] })
    const git = { run: vi.fn(async (args: string[]) => ({ code: 0, stdout: args[0] === 'branch' ? 'feat/notes' : 'b'.repeat(40), stderr: '' })) }
    const broadcasts: WsMessage[] = []
    const settle = (valid = true) => settleRuntimeContinuation({ db, projectId: 'p', runId: 'run', contextPath, cwd: root, env: {}, broadcast: message => broadcasts.push(message) }, { verify: () => ({ valid, reason: valid ? undefined : 'Stale receipt' }), git, commit })
    return { db, settle, broadcasts, close: () => { db.close(); fs.rmSync(root, { recursive: true, force: true }) } }
  }

  it('records a full verification when Core says verified: the recovered delivery is not left without a statement', async () => {
    const f = recovered()
    try {
      // The failed settlement recorded nothing: flags qualify a success only.
      expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: false, flags: [], verified: null })
      await f.settle()
      expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: true, flags: [], verified: true })
      expect(readEvidenceStrength(f.db, ['run'])).toMatchObject({ level: 'full', relaxations: [] })
    } finally { f.close() }
  })

  it('flags a success Core accepted with exceptions, and one whose completion cannot be read back, as not verified here', async () => {
    for (const completion of [snapshot('with-exceptions'), null]) {
      vi.mocked(readCoreCompletion).mockResolvedValueOnce(completion)
      const f = recovered()
      try {
        await f.settle()
        expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: true, flags: ['unverified'], verified: false })
        expect(parseLoopRunEvidenceFlags(getLoopRun(f.db, 'run')!.evidence_flags)).toEqual(['unverified'])
        expect(readEvidenceStrength(f.db, ['run'])).toMatchObject({ level: 'unverified', relaxations: ['unverified'] })
      } finally { f.close() }
    }
  })

  it('keeps a relaxation the failed attempt already recorded: it now qualifies the success', async () => {
    const f = recovered(['flaky_pass'])
    try {
      await f.settle()
      expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: true, flags: ['flaky_pass'], verified: true })
      expect(readEvidenceStrength(f.db, ['run'])).toMatchObject({ level: 'qualified', relaxations: ['flaky_pass'] })
      vi.mocked(readCoreCompletion).mockResolvedValueOnce(snapshot('with-exceptions'))
      await f.settle()
      expect(readEvidenceStrength(f.db, ['run'])).toMatchObject({ level: 'stacked', stacked: true, relaxations: ['flaky_pass', 'unverified'] })
    } finally { f.close() }
  })

  it('records nothing when the settlement is refused: a run that stays failed has no success to qualify', async () => {
    const f = recovered()
    try {
      await expect(f.settle(false)).rejects.toThrow('Stale receipt')
      expect(getJobEvents(f.db, 'run').filter(event => event.event_type === RUN_EVIDENCE_EVENT)).toEqual([])
      expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: false, flags: [] })
    } finally { f.close() }
  })

  /** The project scorecard, as the insights surface reads it from the same database. */
  const scorecard = (db: ReturnType<typeof initDb>) => readProjectScorecard(db, { nowMs: Date.parse('2026-12-02T00:00:00.000Z') }).total

  it('a recovered run that passed a check only on a re-run is flagged and is not a clean delivery in the scorecard', async () => {
    const f = recovered()
    try {
      // The failed attempt stepped through the recipe's flaky-pass record before it stopped.
      appendEvent(f.db, 'run', 0, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'record-flaky-pass', kind: 'assign' }) })
      appendEvent(f.db, 'run', 1, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'record-flaky-pass', status: 'ok', durationMs: 5 }) })
      appendEvent(f.db, 'run', 2, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 2, nodeId: 'main', kind: 'ai-step', template: '{{cmd:implement}}' }) })
      appendEvent(f.db, 'run', 3, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 2, nodeId: 'main', status: 'failed', durationMs: 200 }) })
      // While it is a failure nothing qualifies it and nothing was delivered.
      expect(parseLoopRunEvidenceFlags(getLoopRun(f.db, 'run')!.evidence_flags)).toEqual([])
      expect(scorecard(f.db).lineages).toMatchObject({ delivered: 0, deliveredClean: 0 })
      await f.settle()
      expect(getLoopRun(f.db, 'run')).toMatchObject({ status: 'completed', final_outcome: 'success' })
      expect(parseLoopRunEvidenceFlags(getLoopRun(f.db, 'run')!.evidence_flags)).toEqual(['flaky_pass'])
      expect(readRunEvidence(f.db, 'run')).toMatchObject({ success: true, flags: ['flaky_pass'], verified: true })
      const total = scorecard(f.db)
      expect(total.evidence).toMatchObject({ clean: 0, flagged: 1, byFlag: { flaky_pass: 1 }, cleanRate: 0 })
      expect(total.lineages).toMatchObject({ delivered: 1, deliveredClean: 0, cleanDeliveryRate: 0, deliveredByFlag: { flaky_pass: 1 } })
    } finally { f.close() }
  })

  it('a recovered run with nothing to qualify it is a clean delivery in the scorecard', async () => {
    const f = recovered()
    try {
      await f.settle()
      expect(parseLoopRunEvidenceFlags(getLoopRun(f.db, 'run')!.evidence_flags)).toEqual([])
      const total = scorecard(f.db)
      expect(total.evidence).toMatchObject({ clean: 1, flagged: 0, byFlag: {}, cleanRate: 1 })
      expect(total.lineages).toMatchObject({ delivered: 1, deliveredClean: 1, cleanDeliveryRate: 1, deliveredByFlag: {} })
    } finally { f.close() }
  })

  it('numbers the evidence record after the events of the settlement and broadcasts exactly what it appended, in order', async () => {
    const f = recovered()
    try {
      appendEvent(f.db, 'run', 0, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'main', kind: 'ai-step', template: '{{cmd:implement}}' }) })
      appendEvent(f.db, 'run', 1, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 1, nodeId: 'main', status: 'failed', durationMs: 200 }) })
      await f.settle()
      const stored = getJobEvents(f.db, 'run').map(event => ({ seq: event.seq, type: event.event_type }))
      expect(stored).toEqual([
        { seq: 0, type: 'loop_step' }, { seq: 1, type: 'loop_step_end' },
        { seq: 2, type: 'loop_step_end' }, { seq: 3, type: 'loop_completion' }, { seq: 4, type: 'log' }, { seq: 5, type: RUN_EVIDENCE_EVENT },
      ])
      const sent = f.broadcasts.filter((message): message is Extract<WsMessage, { type: 'event' }> => message.type === 'event').map(message => ({ seq: message.seq, type: message.event_type }))
      expect(sent).toEqual(stored.slice(2))
      // A second settlement of the same run appends after the first: no number is used twice.
      f.broadcasts.length = 0
      await f.settle()
      const again = getJobEvents(f.db, 'run').map(event => event.seq)
      expect(again).toEqual([...again.keys()])
      expect(new Set(again).size).toBe(again.length)
      expect(f.broadcasts.filter(message => message.type === 'event').map(message => (message as { seq?: number }).seq)).toEqual(again.slice(stored.length))
    } finally { f.close() }
  })
})
