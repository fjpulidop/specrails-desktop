import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getJobEvents, initDb, type DbInstance } from '../../../db'
import { parseStoredDiagnosis } from '../../recovery'
import { CONTINUATION_EVENT } from './continuation-intents'
import { inPlaceEligible, terminalStopOf } from './loop-definition-execution'
import type { DefinitionLoopInvocation, DefinitionRuntimeResult } from './loop-definition-run'
import { LoopRunManager, type LoopExecutors, type LoopRunRequest } from './loop-run-manager'
import { getLoopRun } from './loop-runs-store'
import { recordRunContinuation } from './run-attempts'
import { unclassifiedStopCount } from './loop-run-settlement'

const probe = vi.hoisted(() => ({ resumable: true, recoverable: [{ attemptId: 'att-developer-2', nodePath: 'developer', scopeId: 'root' }] as Array<{ attemptId: string; nodePath: string; scopeId: string }> }))
vi.mock('./loop-definition-recovery', async () => ({
  ...await vi.importActual<object>('./loop-definition-recovery'),
  probeDefinitionRun: vi.fn(async (_ctx: unknown, runId: string) => ({ runId, engineVersion: 2, status: 'failed', resumable: probe.resumable, lease: null, recoverableSteps: probe.recoverable, pendingInterrupts: [], completion: null, coreRevision: 1, eventCursor: 1, probedAt: '' })),
}))

let db: DbInstance
beforeEach(() => { db = initDb(':memory:'); probe.resumable = true; vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}) })
afterEach(() => { db.close(); vi.restoreAllMocks() })

function request(runId = 'r1'): LoopRunRequest {
  return { runId, loopId: 'factory:implement', projectId: 'p1', cwd: '/repo', provider: 'codex', model: 'gpt', graph: { nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } }, { id: 'developer', type: 'core', position: { x: 0, y: 100 }, data: { kind: 'prompt', params: { prompt: 'x' } } },
    { id: 'end', type: 'core', position: { x: 0, y: 200 }, data: { kind: 'end', params: { outcome: 'success' } } }],
  edges: [{ id: 's', source: 'start', target: 'developer' }, { id: 'n', source: 'developer', target: 'end', label: 'next' }], config: { maxIterations: 5, timeoutMinutes: 0 } } } as unknown as LoopRunRequest
}
const done: DefinitionRuntimeResult = { text: 'done', runtimeStatus: 'succeeded', completion: { ok: true, verified: false, reasons: [] } }
// Core 5.21: a write turn that went silent is interrupted, retryable, and the host's to continue.
const interrupted = (code = 'idle_timeout', extra: Record<string, unknown> = {}): DefinitionRuntimeResult & { stop: unknown } => ({
  text: '', runtimeStatus: 'failed', failed: true, errorText: 'Agent produced no output for 900000 ms (idle timeout)',
  stop: { code, nodeId: 'developer', attempt: 2, retryable: true, actor: 'host', cause: code, ...extra },
})
const executors = (run: LoopExecutors['runDefinition']): LoopExecutors => ({ runDefinition: run, runAiStep: vi.fn(), runShell: vi.fn(), runDecider: vi.fn() })
const enabled = (on = true) => ({ inPlaceContinuation: () => ({ enabled: () => on }) }) as never

describe('re-running a stopped step in place', () => {
  it('continues a retryable interrupted write step once, in the same run, with recovery authorised and no new attempt', async () => {
    const calls: DefinitionLoopInvocation[] = []
    const run = vi.fn(async (input: DefinitionLoopInvocation) => { calls.push(input); return calls.length === 1 ? interrupted() : done })
    const result = await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
    expect(result.outcome).toBe('success')
    expect(run).toHaveBeenCalledTimes(2)
    // Same run, same node: a resume that authorises the interrupted attempt, never a fork.
    expect(calls[1]).toMatchObject({ runId: 'r1', resume: true, recover: ['att-developer-2'] })
    expect(getLoopRun(db, 'r1')).toMatchObject({ final_outcome: 'success', fork_of: null })
    const events = getJobEvents(db, 'r1')
    const record = events.filter(event => event.event_type === CONTINUATION_EVENT).map(event => JSON.parse(event.payload ?? '{}'))
    expect(record).toEqual([expect.objectContaining({ kind: 'in-place', code: 'idle_timeout', nodeId: 'developer' })])
    // The person reads what happened and why in the run's own log.
    const lines = events.filter(event => event.event_type === 'log').map(event => String(JSON.parse(event.payload ?? '{}').line ?? '')).join('\n')
    expect(lines).toContain('Agent produced no output for 900000 ms (idle timeout)')
    expect(lines).toMatch(/Specrails continued automatically: .*The developer step runs once more in this run \(no new attempt, no budget reset\)/)
  })

  it('does it once: a second stop settles the run with its typed cause', async () => {
    const before = unclassifiedStopCount()
    const run = vi.fn(async () => interrupted())
    const result = await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
    expect(result.outcome).toBe('failed')
    expect(run).toHaveBeenCalledTimes(2)
    const row = getLoopRun(db, 'r1')!
    expect(parseStoredDiagnosis(row.failure_diagnosis ?? null)).toMatchObject({ kind: 'tool_inactivity', confidence: 'high', phase: 'developer', code: 'idle_timeout', actor: 'host', retryable: true, classifiedBy: 'code' })
    // The terminal facts carry Core's code, never a guess.
    expect(row).toMatchObject({ failure_code: 'idle_timeout', failure_actor: 'host' })
    // A typed cause is not a defect.
    expect(unclassifiedStopCount()).toBe(before)
  })

  it('stays off unless the host says the person allows automatic continuation', async () => {
    for (const options of [undefined, enabled(false)]) {
      db.close(); db = initDb(':memory:')
      const run = vi.fn(async () => interrupted())
      const result = await new LoopRunManager(db, () => {}, executors(run), undefined, options).run(request())
      expect(result.outcome).toBe('failed')
      expect(run).toHaveBeenCalledTimes(1)
    }
  })

  it('never for a stop a person must act on, one Core calls not retryable, or one the provider must clear', async () => {
    const stops = [
      interrupted('provider_auth', { actor: 'person', retryable: false }),
      interrupted('idle_timeout', { retryable: false }),
      interrupted('provider_unavailable', { actor: 'provider' }),
      interrupted('verification_timeout'),
      interrupted('unknown'),
      { text: '', runtimeStatus: 'failed' as const, failed: true, errorText: 'boom' },
    ]
    for (const stop of stops) {
      db.close(); db = initDb(':memory:')
      const run = vi.fn(async () => stop as DefinitionRuntimeResult)
      await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
      expect(run, JSON.stringify((stop as { stop?: unknown }).stop ?? null)).toHaveBeenCalledTimes(1)
    }
  })

  it('respects the caps: a chain Specrails already continued, and a run Core cannot resume', async () => {
    // This attempt is itself an automatic continuation of another.
    const run = vi.fn(async () => interrupted())
    const manager = new LoopRunManager(db, () => {}, executors(run), undefined, enabled())
    const running = manager.run(request('r1'))
    recordRunContinuation(db, { runId: 'r1', sourceRunId: 'r0', remedy: 'continue', mode: 'fork', fromStep: 'developer', cause: 'crash', guidance: null, automatic: true })
    await running
    expect(run).toHaveBeenCalledTimes(1)

    db.close(); db = initDb(':memory:')
    probe.resumable = false
    const blocked = vi.fn(async () => interrupted())
    await new LoopRunManager(db, () => {}, executors(blocked), undefined, enabled()).run(request())
    expect(blocked).toHaveBeenCalledTimes(1)
    expect(getJobEvents(db, 'r1').filter(event => event.event_type === CONTINUATION_EVENT)).toEqual([])
  })

  it('reads the stop from Core\'s durable event when the result carries none', async () => {
    const calls: DefinitionLoopInvocation[] = []
    const run = vi.fn(async (input: DefinitionLoopInvocation) => {
      calls.push(input)
      if (calls.length > 1) return done
      input.onRuntimeEvent({ type: 'workflow-event', event: { id: 'r1:1', sequence: 1, runId: 'r1', type: 'step_started', nodePath: 'developer', visit: 1, attempt: 1, attemptId: 'a1', timestamp: '2026-12-09T10:00:00Z' } })
      input.onRuntimeEvent({ type: 'workflow-event', event: { id: 'r1:2', sequence: 2, runId: 'r1', type: 'workflow_failed', timestamp: '2026-12-09T10:20:00Z', error: { code: 'recover_required', message: 'interrupted write requires explicit recovery' },
        stop: { code: 'recover_required', nodeId: 'developer', retryable: true, actor: 'host' } } })
      return { text: '', runtimeStatus: 'failed' as const, failed: true, errorText: 'interrupted write requires explicit recovery' }
    })
    const result = await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
    expect(result.outcome).toBe('success')
    expect(calls[1]).toMatchObject({ resume: true, recover: ['att-developer-2'] })
  })

  it('a failure of the app\'s own run handling keeps its cause and its step, and is counted as a defect', async () => {
    const before = unclassifiedStopCount()
    const run = vi.fn(async (input: DefinitionLoopInvocation) => {
      input.onRuntimeEvent({ type: 'workflow-event', event: { id: 'r1:1', sequence: 1, runId: 'r1', type: 'step_started', nodePath: 'developer', visit: 1, attempt: 1, attemptId: 'a1', timestamp: '2026-12-09T10:00:00Z' } })
      // Core paused with nothing to answer: runDefinitionLoop throws.
      return { text: '', runtimeStatus: 'paused' as const, pendingInterrupts: [] }
    })
    const result = await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
    expect(result.outcome).toBe('failed')
    const row = getLoopRun(db, 'r1')!
    const diagnosis = parseStoredDiagnosis(row.failure_diagnosis ?? null)
    expect(diagnosis).toMatchObject({ kind: 'crash', confidence: 'high', phase: 'developer', code: 'engine_error', source: 'desktop', detail: expect.stringContaining('Core paused without an addressable interrupt') })
    expect(row.failure_code).toBe('engine_error')
    expect(unclassifiedStopCount()).toBe(before + 1)
    expect(getJobEvents(db, 'r1').filter(event => event.event_type === 'loop_defect').map(event => JSON.parse(event.payload ?? '{}'))).toEqual([expect.objectContaining({ defect: 'unclassified_stop', code: 'engine_error', step: 'developer' })])
  })

  it('a failure nobody can name is counted as a defect, with its run', async () => {
    const before = unclassifiedStopCount()
    const run = vi.fn(async () => ({ text: '', runtimeStatus: 'failed' as const, failed: true, errorText: 'something nobody has seen before' }))
    await new LoopRunManager(db, () => {}, executors(run), undefined, enabled()).run(request())
    expect(parseStoredDiagnosis(getLoopRun(db, 'r1')!.failure_diagnosis ?? null)).toMatchObject({ kind: 'unknown', confidence: 'low' })
    expect(unclassifiedStopCount()).toBe(before + 1)
  })
})

describe('the pure rules', () => {
  const failed = { runtimeStatus: 'failed' as const, completion: undefined, failure: undefined }
  const stop = { code: 'idle_timeout', nodeId: 'reviewer', retryable: true, actor: 'host' }
  it('is eligible only for a failed run without a durable completion, a host stop Core calls retryable, once', () => {
    expect(inPlaceEligible({ result: failed, stop, alreadyUsed: false, enabled: true })).toEqual({ code: 'idle_timeout', nodeId: 'reviewer' })
    expect(inPlaceEligible({ result: failed, stop, alreadyUsed: true, enabled: true })).toBeNull()
    expect(inPlaceEligible({ result: failed, stop, alreadyUsed: false, enabled: false })).toBeNull()
    expect(inPlaceEligible({ result: { ...failed, runtimeStatus: 'blocked' }, stop, alreadyUsed: false, enabled: true })).toBeNull()
    expect(inPlaceEligible({ result: { ...failed, completion: { ok: false, verified: false, reasons: ['x'] } }, stop, alreadyUsed: false, enabled: true })).toBeNull()
    expect(inPlaceEligible({ result: failed, stop: undefined, alreadyUsed: false, enabled: true })).toBeNull()
    // The typed fields may travel on the failure record instead (classification 5).
    expect(inPlaceEligible({ result: { ...failed, failure: { kind: 'tool_inactivity', confidence: 'high', code: 'idle_timeout', nodeId: 'fixer', retryable: true, actor: 'host' } }, stop: undefined, alreadyUsed: false, enabled: true })).toEqual({ code: 'idle_timeout', nodeId: 'fixer' })
    for (const code of ['total_timeout', 'output_limit', 'invalid_role_output', 'workflow_protocol', 'lease_lost', 'recover_required']) expect(inPlaceEligible({ result: failed, stop: { ...stop, code }, alreadyUsed: false, enabled: true }), code).not.toBeNull()
    for (const code of ['provider_execution_error', 'provider_unavailable', 'launch_failed', 'verification_timeout', 'retry_exhausted', 'engine_error', 'unknown', 'recipe_end']) expect(inPlaceEligible({ result: failed, stop: { ...stop, code }, alreadyUsed: false, enabled: true }), code).toBeNull()
  })
  it('a stop Specrails asked for is the person\'s, whatever signal carried it', () => {
    const signal = { code: 'cancelled_by_signal', nodeId: 'developer', retryable: false, actor: 'host' }
    expect(terminalStopOf({ runtimeStatus: 'cancelled', stop: signal }, undefined, true)).toMatchObject({ code: 'cancelled_by_person', actor: 'person', retryable: false })
    // Nobody in Specrails asked: it stays an outside signal.
    expect(terminalStopOf({ runtimeStatus: 'cancelled', stop: signal }, undefined, false)).toBe(signal)
    // The result's own stop wins over the one seen on the event stream; without either there is none.
    expect(terminalStopOf({ runtimeStatus: 'failed', stop: { code: 'idle_timeout' } }, { code: 'unknown' }, false)).toEqual({ code: 'idle_timeout' })
    expect(terminalStopOf({ runtimeStatus: 'failed' }, { code: 'lease_lost' }, false)).toEqual({ code: 'lease_lost' })
    expect(terminalStopOf({ runtimeStatus: 'failed' }, undefined, false)).toBeUndefined()
    expect(terminalStopOf({ runtimeStatus: 'failed', stop: 'nonsense' }, undefined, false)).toBeUndefined()
  })
})
