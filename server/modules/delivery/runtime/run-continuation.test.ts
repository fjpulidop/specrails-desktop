import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, createJob, initDb, type DbInstance } from '../../../db'
import { compileLoopToDefinition, type CoreWorkflowDefinition } from '../../loops/runtime/loop-definition'
import { flowSpecGraph, FLOW_CHANGES_REQUESTED_END, FLOW_QUESTIONS, FLOW_TOTAL_ROUNDS } from '../../loops/runtime/loop-flow-spec-recipe'
import { configurableImplementGraph } from '../../loops/runtime/loop-implement-recipe'
import { createLoopRun } from '../../loops/runtime/loop-runs-store'
import { walkDefinition, type Script, type Step, type WalkResult, type WalkState } from '../../loops/runtime/__fixtures__/flow-spec-walk'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'
import type { FailureDiagnosis } from '../../recovery'
import { carryLineageBudgets, frozenRuntimeStateAvailable, normalizeContinueRemedy, planContinuation, stoppedStep, verificationJudgedBy, withProviderSwitch } from './run-continuation'

const frozen = vi.hoisted(() => ({ value: undefined as unknown, prepare: vi.fn() }))
vi.mock('../../loops/runtime/loop-runs-store', async () => ({ ...await vi.importActual<object>('../../loops/runtime/loop-runs-store'), readDefinitionRun: () => frozen.value }))
vi.mock('./incomplete-tasks-remedy', async () => ({ ...await vi.importActual<object>('./incomplete-tasks-remedy'), prepareIncompleteTasksFork: frozen.prepare }))

let db: DbInstance
beforeEach(() => {
  db = initDb(':memory:')
  frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: { developer: {}, verify: {}, reviewer: {} } } } }
  frozen.prepare.mockReset()
})

const probe = (scopes: DefinitionRunProbe['scopes'], patch: Partial<DefinitionRunProbe> = {}): DefinitionRunProbe => ({
  runId: 'run', engineVersion: 2, status: 'cancelled', resumable: false, lease: null, recoverableSteps: [], pendingInterrupts: [], completion: null,
  scopes, coreRevision: 1, eventCursor: 1, probedAt: '', ...patch,
})
const scope = (nodePath: string, status: string, visits = 1) => ({ nodePath, scopeId: 'root', kind: 'step', status, attemptId: `a-${nodePath}`, visits })
const diagnosis = (patch: Partial<FailureDiagnosis>): FailureDiagnosis => ({ kind: 'crash', confidence: 'high', phase: null, rounds: null, resetAt: null, detail: null, resumablePhase: null, blocker: null, source: 'core', ...patch })

// The Implement recipe's graph around verification and correction (kinds and ends as the frozen definition has them).
const IMPLEMENT_NODES: Record<string, unknown> = {
  developer: { kind: 'role-turn', ends: { failed: 'failed', invalid: 'failed', next: 'developer-blocker' } },
  'developer-blocker': { kind: 'condition', ends: { false: 'tasks', true: 'developer-blocked' } },
  'developer-blocked': { kind: 'end', params: { blockerFrom: 'developer', outcome: 'failure' } },
  tasks: { kind: 'artifact-contract', ends: { fail: 'failed', failed: 'failed', pass: 'verify' } },
  verify: { kind: 'verify', ends: { blocked: 'host-blocked', fail: 'correction-context', failed: 'failed', pass: 'reviewer' } },
  'host-blocked': { kind: 'end', params: { blockerFrom: 'verify', outcome: 'failure' } },
  'correction-context': { kind: 'condition', ends: { false: 'clear-review', true: 'capture-review' } },
  'clear-review': { kind: 'assign', ends: { failed: 'failed', next: 'correction-budget' } },
  'capture-review': { kind: 'assign', ends: { failed: 'failed', next: 'correction-budget' } },
  'initialize-corrections': { kind: 'assign', params: { set: { correctionAttempts: 0, correctionLimit: 3, implementationAttempts: 0, implementationLimit: 3 } }, ends: { failed: 'failed', next: 'developer' } },
  'correction-budget': { kind: 'condition', params: { expr: '$vars.correctionAttempts < $vars.correctionLimit' }, ends: { false: 'correction-exhausted', true: 'begin-correction' } },
  'correction-exhausted': { kind: 'end', params: { outcome: 'failure' } },
  'begin-correction': { kind: 'assign', params: { increment: { correctionAttempts: 1 } }, ends: { failed: 'failed', next: 'fixer' } },
  'implementation-budget': { kind: 'condition', params: { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, ends: { false: 'stall-kind', true: 'begin-implementation' } },
  'begin-implementation': { kind: 'assign', params: { increment: { implementationAttempts: 1 } }, ends: { failed: 'failed', next: 'developer' } },
  'stall-kind': { kind: 'condition', params: { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, ends: { true: 'implementation-exhausted', false: 'implementation-stalled' } },
  'implementation-exhausted': { kind: 'end', params: { outcome: 'failure' } },
  'implementation-stalled': { kind: 'end', params: { outcome: 'failure' } },
  fixer: { kind: 'role-turn', ends: { failed: 'failed', invalid: 'failed', next: 'correction-blocker' } },
  'correction-blocker': { kind: 'condition', ends: { false: 'correction-progress', true: 'fixer-blocked' } },
  'fixer-blocked': { kind: 'end', params: { blockerFrom: 'fixer', outcome: 'failure' } },
  'correction-progress': { kind: 'condition', ends: { false: 'correction-decided', true: 'tasks' } },
  'correction-decided': { kind: 'condition', ends: { false: 'correction-stalled', true: 'reviewer' } },
  'correction-stalled': { kind: 'end', params: { outcome: 'failure' } },
  reviewer: { kind: 'role-turn', ends: { failed: 'failed', invalid: 'failed', next: 'review-policy' } },
  'review-policy': { kind: 'condition', ends: { false: 'correction-context', true: 'archive' } },
  archive: { kind: 'openspec-archive', ends: { failed: 'archive-retry', next: 'done' } },
  'archive-retry': { kind: 'condition', ends: { false: 'archive-failed', true: 'verify' } },
  'archive-failed': { kind: 'end', params: { outcome: 'failure' } },
  failed: { kind: 'end', params: { outcome: 'failure' } },
  done: { kind: 'end', params: { outcome: 'success' } },
}
// The ledger of run d587300f as Core recorded it: every step succeeded, the run took `correction-stalled`.
const STALLED_RUN = ['developer', 'developer-blocker', 'tasks', 'verify', 'correction-context', 'clear-review', 'correction-budget', 'begin-correction', 'fixer', 'correction-blocker', 'correction-progress', 'correction-decided', 'correction-stalled']
  .map((nodePath) => ({ nodePath, scopeId: 'root', kind: 'step', status: 'succeeded', attemptId: `a-${nodePath}`, visits: 1 }))

describe('Continue: how a run goes on', () => {
  it('maps the older remedy id to Continue and rejects anything else', () => {
    expect(normalizeContinueRemedy('retry-with-browser')).toBe('continue')
    expect(normalizeContinueRemedy('continue')).toBe('continue')
    expect(normalizeContinueRemedy('continue-to-review')).toBe('continue-to-review')
    expect(normalizeContinueRemedy('retry')).toBeNull()
  })

  it('continues a stopped run from the step it stopped on, at its latest visit, in the same worktree', () => {
    const plan = planContinuation(db, 'run', 'continue', probe([scope('planner', 'succeeded'), scope('developer', 'cancelled', 2), scope('verify', 'pending')]), null)
    expect(plan).toEqual({ mode: 'fork', fromStep: 'developer', request: { requestId: expect.stringMatching(/^remedy-continue-/), fromNodePath: 'developer', scopeId: 'root', visit: 2 } })
  })

  it('prefers the step the diagnosis names, then an interrupted write', () => {
    const scopes = [scope('developer', 'failed'), scope('verify', 'failed', 3)]
    expect(planContinuation(db, 'run', 'continue', probe(scopes), diagnosis({ phase: 'verify' })).fromStep).toBe('verify')
    expect(stoppedStep(probe(scopes, { recoverableSteps: [{ attemptId: 'x', nodePath: 'verify', scopeId: 'root' }] }), null)).toEqual({ nodePath: 'verify', visit: 3 })
  })

  it('never forks from an end node: a host blocker continues from the step that reported it', () => {
    // The Implement recipe ends on `fixer-blocked` (kind end, blockerFrom fixer); forking there replayed the end.
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: { verify: {}, fixer: {}, 'fixer-blocked': { kind: 'end', params: { blockerFrom: 'fixer', outcome: 'failure' } }, done: { kind: 'end' } } } } }
    const scopes = [scope('verify', 'succeeded', 2), scope('fixer', 'succeeded', 1), scope('fixer-blocked', 'succeeded', 1)]
    const plan = planContinuation(db, 'run', 'continue', probe(scopes, { status: 'failed' }), diagnosis({ kind: 'environment', phase: 'fixer-blocked' }))
    expect(plan).toMatchObject({ mode: 'fork', fromStep: 'fixer', request: { fromNodePath: 'fixer', visit: 1 } })
    // An end with no reporter falls back to where the run stopped, never to the end itself.
    const fallback = [scope('verify', 'failed', 2), scope('done', 'failed', 1)]
    expect(planContinuation(db, 'run', 'continue', probe(fallback, { status: 'failed' }), diagnosis({ kind: 'environment', phase: 'done' })).fromStep).toBe('verify')
  })

  it('resumes a paused run in place', () => {
    frozen.value = { row: { status: 'paused' }, metadata: { definition: { nodes: {} } } }
    expect(planContinuation(db, 'run', 'continue', probe([], { status: 'paused', resumable: true }), diagnosis({ kind: 'provider_limit', resumablePhase: 'reviewer' }))).toEqual({ mode: 'resume', fromStep: 'reviewer' })
  })

  it('a person\'s Continue of a spent correction budget grants exactly one round, from the budget check (never a fresh budget)', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    const scopes = [scope('developer', 'succeeded', 1), scope('reviewer', 'succeeded', 4), scope('correction-budget', 'succeeded', 4), scope('begin-correction', 'succeeded', 3), scope('correction-exhausted', 'succeeded', 1)]
    // Read from the end node the diagnosis names, or from an older Core's words with the end in the ledger.
    for (const d of [diagnosis({ kind: 'blocked', phase: 'correction-exhausted', detail: 'Automatic corrections ran out. The reviewer still asks for: …' }), diagnosis({ kind: 'blocked', detail: 'Automatic correction limit reached (3/3).' })]) {
      const plan = planContinuation(db, 'run', 'continue', probe(scopes, { status: 'failed' }), d)
      // One round of room under the limit of 3: the check passes once, the next rejection ends the run again.
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'correction-budget', request: { fromNodePath: 'correction-budget', visit: 4, state: { $vars: { correctionAttempts: 2 } } },
        grant: { counter: 'correctionAttempts', rounds: 1, limit: 3, by: 'person' } })
    }
  })

  it('never extends a spent budget for an automatic continuation', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    const scopes = [scope('developer', 'succeeded', 3), scope('correction-budget', 'succeeded', 4), scope('correction-exhausted', 'succeeded', 1)]
    expect(() => planContinuation(db, 'run', 'continue', probe(scopes, { status: 'failed' }), diagnosis({ kind: 'blocked', phase: 'correction-exhausted' }), { automatic: true })).toThrow(/only a person can grant another round/)
    const exhausted = [scope('developer', 'succeeded', 3), scope('stall-kind', 'succeeded', 1), scope('implementation-exhausted', 'succeeded', 1)]
    expect(() => planContinuation(db, 'run', 'continue', probe(exhausted, { status: 'failed' }), diagnosis({ kind: 'blocked', phase: 'implementation-exhausted' }), { automatic: true })).toThrow(/implementationAttempts budget/)
  })

  it('reads the limit from the run\'s own ledger when the definition does not state it as a number', () => {
    const nodes = { ...IMPLEMENT_NODES, 'initialize-corrections': { kind: 'assign', params: { set: { correctionAttempts: 0, correctionLimit: '{{const:LIMIT}}' } }, ends: { next: 'developer' } } }
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes } } }
    const scopes = [{ ...scope('initialize-corrections', 'succeeded', 1), output: { vars: { correctionAttempts: 0, correctionLimit: 5 } } }, scope('correction-budget', 'succeeded', 6), scope('correction-exhausted', 'succeeded', 1)]
    const plan = planContinuation(db, 'run', 'continue', probe(scopes, { status: 'failed' }), diagnosis({ kind: 'blocked', phase: 'correction-exhausted' }))
    expect(plan).toMatchObject({ fromStep: 'correction-budget', request: { state: { $vars: { correctionAttempts: 4 } } }, grant: { limit: 5 } })
  })

  it('a correction stall (the fixer could not reproduce the failure) re-runs the same verification with the rounds already spent', () => {
    // Run d587300f (generala-dorada): verify failed on 4 Playwright tests, the fixer could not reproduce
    // them and changed nothing, and the run ended at `correction-stalled` with every step succeeded.
    // Core summarises it as "Automatic correction changed nothing." (the end node says "made no
    // candidate changes"); neither the developer rule nor the ledger matched, and Continue got a 409.
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    const stalled = diagnosis({ kind: 'blocked', phase: 'correction-stalled', detail: 'Automatic correction changed nothing. Fixer: Diagnosis: the 4 Playwright failures (menus.spec:105, …) did not reproduce…' })
    const completion = { ok: false, verified: false, reasons: ['Automatic correction made no candidate changes. Host verification is valid: false. … Fixer diagnosis: …', 'unverified'] }
    const expected = { mode: 'fork', fromStep: 'verify', request: { fromNodePath: 'verify', scopeId: 'root', visit: 1 } }
    const plain = planContinuation(db, 'run', 'continue', probe(STALLED_RUN, { status: 'failed', completion }), stalled)
    expect(plain).toMatchObject(expected)
    // Nothing is reset: without a recorded counter the fork keeps the state of its checkpoint.
    if (plain.mode !== 'fork') throw new Error('fork expected')
    expect(plain.request.state).toBeUndefined()
    // Read from any one signal: the end node, Core's new summary, an older Core's wording, or the end reason alone.
    for (const d of [diagnosis({ kind: 'blocked', phase: 'correction-stalled' }), diagnosis({ kind: 'blocked', detail: 'Automatic correction changed nothing.' }), diagnosis({ kind: 'blocked', detail: 'Automatic correction made no candidate changes.' })]) {
      expect(planContinuation(db, 'run', 'continue', probe(STALLED_RUN, { status: 'failed' }), d)).toMatchObject(expected)
    }
    expect(planContinuation(db, 'run', 'continue', probe(STALLED_RUN, { status: 'failed', completion }), diagnosis({ kind: 'blocked' }))).toMatchObject(expected)
    // At the latest verification visit.
    const twice = STALLED_RUN.map((s) => (s.nodePath === 'verify' ? { ...s, visits: 3 } : s))
    expect(planContinuation(db, 'run', 'continue', probe(twice, { status: 'failed' }), stalled)).toMatchObject({ fromStep: 'verify', request: { visit: 3 } })
    // The verification's checkpoint predates the stalled round: the rounds the ledger shows are carried, so the
    // round that changed nothing still counts (2 of 3 spent leaves one, never three).
    const counted = STALLED_RUN.map((s) => (s.nodePath === 'begin-correction' ? { ...s, visits: 2, output: { vars: { correctionAttempts: 2 } } } : s))
    expect(planContinuation(db, 'run', 'continue', probe(counted, { status: 'failed' }), stalled, { automatic: true })).toMatchObject({ fromStep: 'verify', request: { state: { $vars: { correctionAttempts: 2 } } } })
  })

  it('a spent implementation budget goes on with one more developer round and no counter reset', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    const scopes = [scope('developer', 'succeeded', 3), scope('begin-implementation', 'succeeded', 3), scope('stall-kind', 'succeeded', 1), scope('implementation-exhausted', 'succeeded', 1)]
    const plan = planContinuation(db, 'run', 'continue', probe(scopes, { status: 'failed' }), diagnosis({ kind: 'blocked', phase: 'implementation-exhausted', detail: 'Implementation attempt limit reached (3/3)' }))
    expect(plan).toMatchObject({ mode: 'fork', fromStep: 'developer', request: { fromNodePath: 'developer', visit: 3 }, grant: { counter: 'implementationAttempts', rounds: 1, by: 'person' } })
    if (plan.mode !== 'fork') throw new Error('fork expected')
    expect(plan.request.state).toBeUndefined()
    // A definition that states no budget (an older frozen run): the stall's words still find the developer.
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: { developer: {}, verify: {}, reviewer: {} } } } }
    const older = planContinuation(db, 'run', 'continue', probe([scope('developer', 'succeeded', 3), scope('fixer', 'failed')], { status: 'failed' }), diagnosis({ kind: 'blocked', detail: 'Implementation attempt limit reached (3/3)' }))
    expect(older).toMatchObject({ mode: 'fork', fromStep: 'developer', request: { fromNodePath: 'developer', visit: 3 } })
    if (older.mode !== 'fork') throw new Error('fork expected')
    expect(older.request.state).toBeUndefined()
  })

  it('goes on from a reviewer only on top of a passing verification, otherwise from the verification', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    const stopped = diagnosis({ kind: 'tool_inactivity', phase: 'reviewer', code: 'idle_timeout', retryable: true, actor: 'host' })
    const verified = { ...scope('verify', 'succeeded', 2), output: { valid: true, candidateHash: 'sha256:abc' } }
    const withReceipt = planContinuation(db, 'run', 'continue', probe([scope('developer', 'succeeded'), verified, scope('reviewer', 'failed', 2)], { status: 'failed' }), stopped)
    expect(withReceipt).toMatchObject({ fromStep: 'reviewer', request: { fromNodePath: 'reviewer', visit: 2 } })
    // No state patch: Core keeps the receipt of the candidate, and its own delivery gate still checks it.
    if (withReceipt.mode !== 'fork') throw new Error('fork expected')
    expect(withReceipt.request.state).toBeUndefined()
    // A verification that did not pass, or whose output is not on record, runs again first.
    for (const verify of [{ ...scope('verify', 'succeeded', 2), output: { valid: false, candidateHash: 'sha256:abc' } }, scope('verify', 'succeeded', 2), scope('verify', 'failed', 2)]) {
      expect(planContinuation(db, 'run', 'continue', probe([scope('developer', 'succeeded'), verify, scope('reviewer', 'failed', 2)], { status: 'failed' }), stopped)).toMatchObject({ fromStep: 'verify', request: { fromNodePath: 'verify', visit: 2 } })
    }
    // A stalled fixer is not a judge of a verified candidate: it goes on from itself.
    expect(planContinuation(db, 'run', 'continue', probe([scope('developer', 'succeeded'), scope('verify', 'succeeded', 2), scope('fixer', 'failed', 2)], { status: 'failed' }), diagnosis({ kind: 'tool_inactivity', phase: 'fixer' })).fromStep).toBe('fixer')
  })

  it('strips budget resets from the unfinished-tasks fork and keeps its other state', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    frozen.prepare.mockReturnValue({ requestId: 'remedy-retry-with-browser-abc', fromNodePath: 'developer', scopeId: 'root', visit: 2, state: { $vars: { implementationAttempts: 0, unblockAttempts: 0, lastImplementationHash: '' } } })
    const plan = planContinuation(db, 'run', 'continue', probe([], { status: 'failed' }), diagnosis({ kind: 'incomplete_tasks' }))
    expect(plan).toMatchObject({ mode: 'fork', fromStep: 'developer', request: { requestId: 'remedy-retry-with-browser-abc', state: { $vars: { lastImplementationHash: '' } } } })
    if (plan.mode !== 'fork') throw new Error('fork expected')
    expect(plan.request.state).toEqual({ $vars: { lastImplementationHash: '' } })
    // A fork whose whole patch was budget resets carries no state at all.
    expect(carryLineageBudgets({ requestId: 'r', fromNodePath: 'developer', state: { $vars: { correctionAttempts: 0 } } }, [])).toEqual({ requestId: 'r', fromNodePath: 'developer' })
    // The checks handed to a person keep their own state.
    frozen.prepare.mockReturnValue({ requestId: 'remedy-continue-to-review-abc', fromNodePath: 'tasks', scopeId: 'root', visit: 1, state: { $vars: { humanChecks: ['5.2 Visual review'] } } })
    expect(planContinuation(db, 'run', 'continue-to-review', probe([], { status: 'failed' }), diagnosis({ kind: 'incomplete_tasks' }))).toMatchObject({ request: { state: { $vars: { humanChecks: ['5.2 Visual review'] } } } })
  })

  it('continues unfinished tasks from the developer with the remedy\'s own request', () => {
    frozen.prepare.mockReturnValue({ requestId: 'remedy-retry-with-browser-abc', fromNodePath: 'developer', scopeId: 'root', visit: 2, state: { $vars: {} } })
    const plan = planContinuation(db, 'run', 'continue', probe([], { status: 'failed' }), diagnosis({ kind: 'incomplete_tasks' }))
    expect(frozen.prepare).toHaveBeenCalledWith(db, 'run', 'retry-with-browser', expect.anything())
    expect(plan).toMatchObject({ mode: 'fork', fromStep: 'developer', request: { requestId: 'remedy-retry-with-browser-abc' } })
  })

  describe('unfinished tasks and the budgets of the lineage', () => {
    // The Implement recipe's developer loop: implementation attempts, then unblock rounds, then the end.
    const TASK_NODES: Record<string, unknown> = {
      'initialize-corrections': { kind: 'assign', params: { set: { implementationAttempts: 0, implementationLimit: 3, unblockAttempts: 0, unblockLimit: 2 } }, ends: { next: 'developer', failed: 'failed' } },
      developer: { kind: 'role-turn', ends: { next: 'tasks', failed: 'failed' } },
      tasks: { kind: 'artifact-contract', ends: { pass: 'done', fail: 'implementation-budget', failed: 'failed' } },
      'implementation-budget': { kind: 'condition', params: { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, ends: { true: 'implementation-progress', false: 'unblock-budget' } },
      'implementation-progress': { kind: 'condition', params: { expr: '!exists($vars.lastImplementationHash) || $outputs.developer.candidateHash != $vars.lastImplementationHash' }, ends: { true: 'begin-implementation', false: 'unblock-budget' } },
      'begin-implementation': { kind: 'assign', params: { increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}' } }, ends: { next: 'developer', failed: 'failed' } },
      'unblock-budget': { kind: 'condition', params: { expr: '$vars.unblockAttempts < $vars.unblockLimit' }, ends: { true: 'count-unblock', false: 'stall-kind' } },
      'count-unblock': { kind: 'assign', params: { increment: { unblockAttempts: 1 } }, ends: { next: 'unblock', failed: 'failed' } },
      unblock: { kind: 'role-turn', ends: { next: 'unblock-tasks', failed: 'failed' } },
      'unblock-tasks': { kind: 'artifact-contract', ends: { pass: 'done', fail: 'unblock-budget', failed: 'failed' } },
      'stall-kind': { kind: 'condition', params: { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, ends: { true: 'implementation-exhausted', false: 'implementation-stalled' } },
      'implementation-exhausted': { kind: 'end', params: { outcome: 'failure' } },
      'implementation-stalled': { kind: 'end', params: { outcome: 'failure' } },
      failed: { kind: 'end', params: { outcome: 'failure' } },
      done: { kind: 'end', params: { outcome: 'success' } },
    }
    const REMEDY = { requestId: 'remedy-retry-with-browser-abc', fromNodePath: 'developer', scopeId: 'root', state: { $vars: { lastImplementationHash: '' } } }
    const counted = (nodePath: string, visits: number, vars: Record<string, number>) => ({ ...scope(nodePath, 'succeeded', visits), output: { vars } })
    /** A run as Core reports it after `implementation` developer rounds and `unblock` unblock rounds, at the end it took. */
    const ledger = (implementation: number, unblock: number, end: string, options: { outputs?: boolean; checked?: boolean } = {}) => {
      const outputs = options.outputs !== false
      const assign = (nodePath: string, visits: number, vars: Record<string, number>) => outputs ? counted(nodePath, visits, vars) : scope(nodePath, 'succeeded', visits)
      return probe([
        assign('initialize-corrections', 1, { implementationAttempts: 0, implementationLimit: 3, unblockAttempts: 0, unblockLimit: 2 }),
        scope('developer', 'succeeded', implementation + 1), scope('tasks', 'succeeded', implementation + 1),
        ...(options.checked === false ? [] : [scope('implementation-budget', 'succeeded', implementation + 1)]),
        ...(implementation ? [assign('begin-implementation', implementation, { implementationAttempts: implementation })] : []),
        ...(unblock ? [assign('count-unblock', unblock, { unblockAttempts: unblock }), scope('unblock', 'succeeded', unblock)] : []),
        scope('stall-kind', 'succeeded', 1), scope(end, 'succeeded', 1),
      ], { status: 'failed' })
    }
    const unfinished = (end: string) => diagnosis({ kind: 'incomplete_tasks', phase: end })
    beforeEach(() => { frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: TASK_NODES } } } })

    it('with room left, starts at the budget\'s own check with every counter as the run left it, for a person and for Specrails alike', () => {
      for (const automatic of [false, true]) {
        frozen.prepare.mockReturnValue({ ...REMEDY, visit: 2 })
        const plan = planContinuation(db, 'run', 'continue', ledger(1, 2, 'implementation-stalled'), unfinished('implementation-stalled'), { automatic })
        if (plan.mode !== 'fork') throw new Error('fork expected')
        // The check finds the room, the recipe's own count node counts the turn, then the developer runs.
        expect(plan).toEqual({ mode: 'fork', fromStep: 'developer', request: { requestId: REMEDY.requestId, fromNodePath: 'implementation-budget', scopeId: 'root', visit: 2,
          // The unblock rounds ran after the developer's last turn: without them in the request the fork would start a fresh unblock budget.
          state: { $vars: { lastImplementationHash: '', implementationAttempts: 1, unblockAttempts: 2 } } } })
      }
    })

    it('with the developer\'s budget spent, Specrails never goes on and a person grants exactly one developer turn', () => {
      frozen.prepare.mockReturnValue({ ...REMEDY, visit: 4 })
      const spent = ledger(3, 2, 'implementation-exhausted')
      expect(() => planContinuation(db, 'run', 'continue', spent, unfinished('implementation-exhausted'), { automatic: true })).toThrow(/implementationAttempts budget of this work is spent; only a person/)
      const plan = planContinuation(db, 'run', 'continue', spent, unfinished('implementation-exhausted'))
      // The counters stay spent: after the one turn the recipe's own checks find no room in either budget.
      expect(plan).toEqual({ mode: 'fork', fromStep: 'developer', grant: { counter: 'implementationAttempts', rounds: 1, limit: 3, by: 'person' },
        request: { requestId: REMEDY.requestId, fromNodePath: 'developer', scopeId: 'root', visit: 4, state: { $vars: { lastImplementationHash: '', implementationAttempts: 3, unblockAttempts: 2 } } } })
    })

    it('treats a budget it cannot read as spent: Specrails does not go on, a person\'s Continue is a grant', () => {
      frozen.prepare.mockReturnValue({ ...REMEDY, visit: 2 })
      const unread = ledger(1, 2, 'implementation-stalled', { outputs: false })
      expect(() => planContinuation(db, 'run', 'continue', unread, unfinished('implementation-stalled'), { automatic: true })).toThrow(/only a person/)
      expect(planContinuation(db, 'run', 'continue', unread, unfinished('implementation-stalled'))).toMatchObject({ fromStep: 'developer', grant: { counter: 'implementationAttempts', rounds: 1, limit: 3, by: 'person' }, request: { state: { $vars: { lastImplementationHash: '' } } } })
    })

    it('counts the turn itself when the run never reached the budget check, and only for a person', () => {
      frozen.prepare.mockReturnValue({ ...REMEDY, visit: 2 })
      const unchecked = ledger(1, 2, 'implementation-stalled', { checked: false })
      expect(() => planContinuation(db, 'run', 'continue', unchecked, unfinished('implementation-stalled'), { automatic: true })).toThrow(/cannot be counted from here; only a person/)
      const plan = planContinuation(db, 'run', 'continue', unchecked, unfinished('implementation-stalled'))
      expect(plan).toMatchObject({ fromStep: 'developer', request: { fromNodePath: 'developer', visit: 2, state: { $vars: { lastImplementationHash: '', implementationAttempts: 2, unblockAttempts: 2 } } } })
      if (plan.mode !== 'fork') throw new Error('fork expected')
      expect(plan.grant).toBeUndefined()
    })

    it('reads what a continued attempt was started with from its own fork request: Core\'s status never shows that patch', () => {
      // This attempt is a fork cut before every unblock round of its source, and it ran none itself: its
      // ledger shows the implementation attempts only. The unblock rounds are in the request it was forked with.
      createLoopRun(db, { id: 'source', projectId: 'project', loopId: 'factory:implement', iterationLimit: 12, startedAt: '2026-11-18T18:00:00Z' })
      db.prepare('INSERT INTO definition_fork_operations(project_id,source_run_id,request_id,child_run_id,request_json,adopted) VALUES (?,?,?,?,?,1)')
        .run('project', 'source', 'remedy-retry-with-browser-abc', 'run', JSON.stringify({ requestId: 'remedy-retry-with-browser-abc', fromNodePath: 'developer', scopeId: 'root', visit: 4, state: { $vars: { lastImplementationHash: '', implementationAttempts: 3, unblockAttempts: 2 } } }))
      frozen.prepare.mockReturnValue({ ...REMEDY, visit: 4 })
      const forked = ledger(3, 0, 'implementation-exhausted')
      expect(() => planContinuation(db, 'run', 'continue', forked, unfinished('implementation-exhausted'), { automatic: true })).toThrow(/only a person/)
      expect(planContinuation(db, 'run', 'continue', forked, unfinished('implementation-exhausted'))).toMatchObject({ fromStep: 'developer', grant: { counter: 'implementationAttempts', rounds: 1, limit: 3 },
        request: { state: { $vars: { lastImplementationHash: '', implementationAttempts: 3, unblockAttempts: 2 } } } })
      // Another run's request says nothing about this one.
      expect(planContinuation(db, 'other', 'continue', forked, unfinished('implementation-exhausted'))).toMatchObject({ request: { state: { $vars: { implementationAttempts: 3, unblockAttempts: 0 } } } })
    })

    it('a spent implementation budget under another diagnosis carries the counters to the developer\'s round as well', () => {
      const plan = planContinuation(db, 'run', 'continue', ledger(3, 2, 'implementation-exhausted'), diagnosis({ kind: 'blocked', phase: 'implementation-exhausted', detail: 'Implementation attempt limit reached (3/3)' }))
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'developer', grant: { counter: 'implementationAttempts', rounds: 1, limit: 3, by: 'person' },
        request: { fromNodePath: 'developer', visit: 4, state: { $vars: { implementationAttempts: 3, unblockAttempts: 2 } } } })
      expect(frozen.prepare).not.toHaveBeenCalled()
    })
  })

  it('refuses a running run and a ledger with no step to continue from', () => {
    expect(() => planContinuation(db, 'run', 'continue', probe([], { status: 'running' }), null)).toThrow(/still running/)
    expect(() => planContinuation(db, 'run', 'continue', probe([]), null)).toThrow(/no step/)
  })

  it('never strands a settled run whose steps all finished: it goes on from the work step its end reports', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: IMPLEMENT_NODES } } }
    // archive → archive-retry (condition) → archive-failed (end, no blockerFrom): re-run the archive.
    const archived = [...STALLED_RUN.filter((s) => s.nodePath !== 'correction-stalled'), scope('archive', 'succeeded'), scope('archive-retry', 'succeeded'), scope('archive-failed', 'succeeded')]
    expect(planContinuation(db, 'run', 'continue', probe(archived, { status: 'failed' }), diagnosis({ kind: 'spec_invalid', phase: 'archive-failed' }))).toMatchObject({ fromStep: 'archive', request: { fromNodePath: 'archive', visit: 1 } })
    // An end several work steps lead to (`failed`) goes on from the developer.
    const failed = [...STALLED_RUN.filter((s) => s.nodePath !== 'correction-stalled'), scope('failed', 'succeeded')]
    expect(planContinuation(db, 'run', 'continue', probe(failed, { status: 'failed' }), diagnosis({ kind: 'unknown', phase: 'failed' })).fromStep).toBe('developer')
    // With no developer, the last work step it ran; never a condition or an end.
    expect(stoppedStep(probe([scope('planner', 'succeeded'), scope('route', 'succeeded'), scope('failed', 'succeeded')]), null, { planner: {}, route: { kind: 'condition' }, failed: { kind: 'end' } })).toEqual({ nodePath: 'planner', visit: 1 })
  })
})

describe('the step that judges a verified candidate', () => {
  it('is an agent turn reached from a verification\'s pass through routing nodes only', () => {
    expect(verificationJudgedBy('reviewer', IMPLEMENT_NODES)).toBe('verify')
    expect(verificationJudgedBy('fixer', IMPLEMENT_NODES)).toBeNull()
    expect(verificationJudgedBy('developer', IMPLEMENT_NODES)).toBeNull()
    // A requirement trace between the two computes and changes nothing.
    const traced = { ...IMPLEMENT_NODES, verify: { kind: 'verify', ends: { pass: 'trace', fail: 'correction-context' } }, trace: { kind: 'requirement-trace', ends: { clean: 'reviewer', gaps: 'developer' } } }
    expect(verificationJudgedBy('reviewer', traced)).toBe('verify')
    // A write step in between ends the chain: what follows judges another candidate.
    const rewritten = { ...IMPLEMENT_NODES, verify: { kind: 'verify', ends: { pass: 'polish' } }, polish: { kind: 'role-turn', ends: { next: 'reviewer' } } }
    expect(verificationJudgedBy('reviewer', rewritten)).toBeNull()
  })
})

describe('Continue with another provider (a run that settled on a usage limit)', () => {
  const offer = { providerId: 'codex', roles: ['developer', 'fixer'], targets: [{ provider: 'claude', model: 'haiku', effort: 'low' }], via: 'fork' as const }
  const choice = { provider: 'claude', model: 'haiku', effort: 'low' }
  it('forks from the same step as Continue, with the roles on the limited provider moved on the fork itself', () => {
    const plan = planContinuation(db, 'run', 'continue', probe([scope('developer', 'completed'), scope('fixer', 'failed', 2)]), diagnosis({ kind: 'provider_limit', phase: 'fixer' }))
    const switched = withProviderSwitch(plan, { runId: 'run', sequence: 1, offer, choice })
    expect(switched.plan).toMatchObject({ mode: 'fork', fromStep: 'fixer', request: { fromNodePath: 'fixer', scopeId: 'root', visit: 2 } })
    if (switched.plan.mode !== 'fork' || plan.mode !== 'fork') throw new Error('fork expected')
    // Its own fork request: a plain Continue's earlier request never conflicts with it.
    expect(switched.plan.request.requestId).toMatch(/^remedy-switch-[0-9a-f]{16}$/)
    expect(switched.plan.request.requestId).not.toBe(plan.request.requestId)
    expect(switched.routeOverrides).toEqual({ schemaVersion: 1, requestId: 'desktop-switch:run:1', reason: 'provider-limit', fromProvider: 'codex',
      routes: { developer: { provider: 'claude', model: 'haiku', effort: 'low' }, fixer: { provider: 'claude', model: 'haiku', effort: 'low' } },
      providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }] })
    expect(switched.plan.request.routeOverrides).toEqual(switched.routeOverrides)
  })
  it('an older retained Core (routeOverrides only) moves the routes on the fork\'s first resume instead', () => {
    const plan = planContinuation(db, 'run', 'continue', probe([scope('fixer', 'failed')]), diagnosis({ kind: 'provider_limit', phase: 'fixer' }))
    const switched = withProviderSwitch(plan, { runId: 'run', sequence: 2, offer: { ...offer, via: 'resume' }, choice })
    if (switched.plan.mode !== 'fork') throw new Error('fork expected')
    expect(switched.plan.request.routeOverrides).toBeUndefined()
    expect(switched.routeOverrides.requestId).toBe('desktop-switch:run:2')
  })
  it('a paused run resumes in place with the override', () => {
    frozen.value = { row: { status: 'paused' }, metadata: {} }
    const plan = planContinuation(db, 'run', 'continue', probe([], { status: 'paused' }), diagnosis({ kind: 'provider_limit', resumablePhase: 'developer' }))
    expect(withProviderSwitch(plan, { runId: 'run', sequence: 1, offer, choice })).toMatchObject({ plan: { mode: 'resume' }, routeOverrides: { routes: { developer: { provider: 'claude' } } } })
  })
})

describe('whether a settled run still has the state Continue needs', () => {
  it('is available while its admission context is on disk, gone once it was removed, and unknown rows defer to the probe', () => {
    frozen.value = { row: { status: 'completed' }, metadata: { contextPath: __filename } }
    expect(frozenRuntimeStateAvailable(db, 'run')).toBe(true)
    frozen.value = { row: { status: 'completed' }, metadata: { contextPath: '/gone/.specrails/pipeline/run/desktop-context.json' } }
    expect(frozenRuntimeStateAvailable(db, 'run')).toBe(false)
    frozen.value = { row: { status: 'completed' }, metadata: {} }
    expect(frozenRuntimeStateAvailable(db, 'run')).toBe(true)
    frozen.value = undefined
    expect(frozenRuntimeStateAvailable(db, 'run')).toBe(true)
  })
})

// ─── The recipes a phase-1 Core really runs ─────────────────────────────────────────────────────
// The definitions are the ones the recipes compile for a Core with every phase-1 capability, the
// run is walked as Core's engine routes it, and its ledger (the probe) and its step events (the
// path) are what that walk produced. No hand-written node table: a recipe change that breaks the
// continuation fails here.
describe('Continue on the phase-1 recipes', () => {
  const capabilities = (JSON.parse(readFileSync(path.join(__dirname, '../../loops/runtime/__fixtures__/core-generations/core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
  const implementGraph = configurableImplementGraph(capabilities)
  const IMPLEMENT = compileLoopToDefinition(implementGraph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: implementGraph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  const FLOW = compileLoopToDefinition(flowSpecGraph(capabilities), { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'claude', constants: { VERIFY_IN_CI: '0' }, roles: { deriver: { access: 'read' as const }, developer: { access: 'write' as const }, reviewer: { access: 'read' as const } } })

  /** Freeze `definition` as the run's, record the walked path as its step events and build Core's ledger of it. */
  function settled(definition: CoreWorkflowDefinition, walk: WalkResult): DefinitionRunProbe {
    frozen.value = { row: { status: 'completed' }, metadata: { definition: { nodes: definition.nodes } } }
    createJob(db, { id: 'run', command: 'loop', owner: 'loop', started_at: '2026-12-09T10:00:00Z' })
    walk.path.forEach((node, index) => appendEvent(db, 'run', index, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index, kind: 'core', nodeId: node, nodePath: node }) }))
    const visits = new Map<string, number>()
    for (const node of walk.path) visits.set(node, (visits.get(node) ?? 0) + 1)
    return probe([...visits].map(([nodePath, count]) => {
      const node = definition.nodes[nodePath]!
      // An assign commits the variables it wrote; their final values are what the ledger last shows.
      const names = node.kind === 'assign' ? [...Object.keys((node.params.set ?? {}) as object), ...Object.keys((node.params.increment ?? {}) as object)] : []
      return { nodePath, scopeId: 'root', kind: node.kind, status: 'succeeded', attemptId: `a-${nodePath}`, visits: count, ...(names.length ? { output: { vars: Object.fromEntries(names.map(name => [name, walk.vars[name]])) } } : {}) }
    }), { status: 'failed' })
  }
  const blockedAt = (end: string) => diagnosis({ kind: 'blocked', phase: end, detail: 'The run ended at a recipe end.' })
  const aspects = { type_correctness: 90, pattern_adherence: 90, test_coverage: 90, security: 90, architectural_alignment: 90 }
  const answer = (optionId: string): Step => ({ outcome: 'next', output: { response: { answer: optionId, optionId } } })

  describe('Implement', () => {
    const current = (state: WalkState): string => String((state.$outputs.fixer as { candidateHash?: string } | undefined)?.candidateHash ?? (state.$outputs.developer as { candidateHash?: string }).candidateHash)
    const wrote = (candidateHash: string): Step => ({ outcome: 'next', output: { candidateHash, structured: { summary: 'Done.', incomplete: [] } } })
    const verified = (valid: boolean, extra: Record<string, unknown> = {}) => (state: WalkState): Step => ({ outcome: valid ? 'pass' : 'fail', output: { valid, candidateHash: current(state), receiptId: `r-${current(state)}`, noProgressCount: valid ? 0 : 1, summary: valid ? 'npm test (repo): exit 0' : 'npm test (repo): exit 1', ...extra } })
    const reviewed = (approved: boolean) => (state: WalkState): Step => ({ outcome: 'next', output: { candidateHash: current(state), structured: { approved, summary: approved ? 'Fine.' : 'Not yet.', issues: approved ? [] : ['src/a.ts: the empty state is not handled'], score: approved ? 90 : 60, aspects, brief: { humanChecks: [] } } } })
    const traced = (state: WalkState): Step => ({ outcome: 'clean', output: { status: 'clean', candidateHash: current(state), summary: 'Requirement trace: clean.' } })
    const changing = (): Script[string] => { let round = 1; return [() => wrote(`c${++round}`)] }
    const run = (script: Script) => walkDefinition(IMPLEMENT, {
      baseline: [{ outcome: 'pass', output: { valid: true, baseline: true, baselineNote: 'Green on the unchanged code.' } }],
      architect: [{ outcome: 'next', output: { structured: { confidence: 'high', question: '', verification: [] } } }], validate: [{ outcome: 'pass' }], freeze: [{ outcome: 'pass' }],
      developer: [wrote('c1')], tasks: [{ outcome: 'pass' }], trace: [traced], 'trace-receipt': [traced],
      verify: [verified(true)], reviewer: [reviewed(true)], fixer: changing(), ...script,
    })

    it('a spent correction budget with red checks: the person\'s Continue grants one fixer round, from the correction check', () => {
      // No question was asked on the way: the checks never went green.
      const walk = run({ verify: [verified(false)] })
      expect(walk.end).toBe('correction-exhausted')
      const plan = planContinuation(db, 'run', 'continue', settled(IMPLEMENT, walk), blockedAt('correction-exhausted'))
      // One round of room under the limit: the check passes once and the fixer runs. Never the developer, never a fresh budget.
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'correction-budget', request: { fromNodePath: 'correction-budget', visit: 4, state: { $vars: { correctionAttempts: 2 } } },
        grant: { counter: 'correctionAttempts', rounds: 1, limit: 3, by: 'person' } })
      // The fork really runs exactly one fixer round and ends at the same budget again when the checks stay red.
      const again = { ...walk.vars, ...(plan as { request: { state: { $vars: Record<string, unknown> } } }).request.state.$vars }
      expect(again.correctionAttempts as number).toBeLessThan(again.correctionLimit as number)
      expect((again.correctionAttempts as number) + 1).toBe(again.correctionLimit)
    })

    it('never extends it for an automatic continuation', () => {
      const walk = run({ verify: [verified(false)] })
      expect(() => planContinuation(db, 'run', 'continue', settled(IMPLEMENT, walk), blockedAt('correction-exhausted'), { automatic: true })).toThrow(/correctionAttempts budget of this work is spent; only a person can grant another round/)
    })

    it('grants against the limit the run really had when the person already granted a round inside it', () => {
      // Green checks, the reviewer keeps rejecting: the budget question, "one more round", and the
      // same result. The limit is 4 by then; the second question is answered with "stop".
      const walk = run({ reviewer: [reviewed(false)], 'review-decision': [answer('one-more-round'), answer('stop')] })
      expect(walk.end).toBe('stopped-by-person')
      expect(walk.vars).toMatchObject({ correctionAttempts: 4, correctionLimit: 4, personDecisions: 2 })
      const plan = planContinuation(db, 'run', 'continue', settled(IMPLEMENT, walk), blockedAt('stopped-by-person'))
      // Continuing a run the person stopped is their "one more round": 3 of 4, not 2 of the definition's 3.
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'correction-budget', request: { state: { $vars: { correctionAttempts: 3 } } }, grant: { counter: 'correctionAttempts', rounds: 1, limit: 4, by: 'person' } })
      expect(JSON.stringify(plan)).not.toContain('personDecisions')
    })

    it('a red check the person stopped on runs the same verification again, with the rounds spent, and only for a person', () => {
      // Red, the fixer changes nothing, the re-verification is red the same way: the question, and "stop".
      const walk = run({ fixer: [wrote('c1')], verify: [verified(false), verified(false, { noProgressCount: 2 })], 'checks-decision': [answer('stop')] })
      expect(walk.end).toBe('stopped-on-checks')
      const ledger = settled(IMPLEMENT, walk)
      const plan = planContinuation(db, 'run', 'continue', ledger, blockedAt('stopped-on-checks'))
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'verify', request: { fromNodePath: 'verify', visit: 2, state: { $vars: { correctionAttempts: 1 } } } })
      expect(plan).not.toHaveProperty('grant')
      expect(() => planContinuation(db, 'run', 'continue', ledger, blockedAt('stopped-on-checks'), { automatic: true })).toThrow(/only a person can continue it/)
    })
  })

  describe('Intent → Spec', () => {
    const pass = (candidateHash = 'c1'): Step => ({ outcome: 'pass', output: { valid: true, candidateHash, noProgressCount: 0, summary: 'npm test (repo): exit 0' } })
    const red = (summary: string): Step => ({ outcome: 'fail', output: { valid: false, candidateHash: 'c1', noProgressCount: 1, summary } })
    const review = (approved: boolean): Step => ({ outcome: 'next', output: { candidateHash: 'c1', structured: { approved, summary: 'Reviewed.', issues: approved ? [] : ['src/app.ts: the empty state is not handled'], followUps: [], score: 90, unrequested: [] } } })
    const traced: Step = { outcome: 'clean', output: { status: 'clean', clean: true, candidateHash: 'c1', summary: 'Requirement trace: clean.' } }
    const run = (script: Script) => walkDefinition(FLOW, {
      derive: [{ outcome: 'pass', output: { candidateHash: 'c1', derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }],
      tag: [{ outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Tagged.', incomplete: [] } } }],
      trace: [traced], 'trace-gate': [traced], 'trace-receipt': [traced], check: [pass()], review: [review(true)],
      fix: [{ outcome: 'next', output: { candidateHash: 'c2', structured: { summary: 'Fixed.', incomplete: [] } } }], ...script,
    })

    it('review rounds spent after an earlier check repair: the grant is a REVIEW round at the review check, never a rewind to the old check repair', () => {
      // One check repair, then the review rejects until its two rounds and the granted one are gone.
      const walk = run({ check: [red('npm test (repo): exit 1\n  one'), pass()], review: [review(false)], [FLOW_QUESTIONS.budget.nodes[0]]: [answer('more')] })
      expect(walk.end).toBe(FLOW_CHANGES_REQUESTED_END)
      expect(walk.vars).toMatchObject({ checkRepairs: 1, reviewRounds: 3, reviewRoundLimit: 3, roundsGranted: 1, correctionRounds: 4 })
      const plan = planContinuation(db, 'run', 'continue', settled(FLOW, walk), blockedAt(FLOW_CHANGES_REQUESTED_END))
      expect(plan).toMatchObject({ mode: 'fork', fromStep: 'review-budget', request: { fromNodePath: 'review-budget', state: { $vars: { reviewRounds: 2 } } }, grant: { counter: 'reviewRounds', rounds: 1, limit: 3, by: 'person' } })
      // The total cap still has room, so it is left as it is; no check-repair state is touched.
      expect((plan as { request: { state: { $vars: Record<string, unknown> } } }).request.state.$vars).toEqual({ reviewRounds: 2 })
    })

    it('at the total cap the one granted round really runs: the cap that gates it gets the same single round of room', () => {
      const walk = run({ check: [red('npm test (repo): exit 1\n  one'), red('npm test (repo): exit 1\n  two'), pass()], review: [review(false)], [FLOW_QUESTIONS.budget.nodes[0]]: [answer('more')] })
      expect(walk.end).toBe(FLOW_CHANGES_REQUESTED_END)
      expect(walk.vars).toMatchObject({ checkRepairs: 2, reviewRounds: 3, correctionRounds: FLOW_TOTAL_ROUNDS, totalRoundLimit: FLOW_TOTAL_ROUNDS })
      const plan = planContinuation(db, 'run', 'continue', settled(FLOW, walk), blockedAt(FLOW_CHANGES_REQUESTED_END))
      expect(plan).toMatchObject({ fromStep: 'review-budget', request: { state: { $vars: { reviewRounds: 2, correctionRounds: FLOW_TOTAL_ROUNDS - 1 } } }, grant: { counter: 'reviewRounds', rounds: 1 } })
    })

    it('a spent check-repair budget grants one check repair, at its own check', () => {
      const walk = run({ check: [red('npm test (repo): exit 1\n  one'), red('npm test (repo): exit 1\n  two'), red('npm test (repo): exit 1\n  three')] })
      expect(walk.end).toBe(FLOW_CHANGES_REQUESTED_END)
      expect(walk.vars).toMatchObject({ checkRepairs: 2, reviewRounds: 0 })
      const plan = planContinuation(db, 'run', 'continue', settled(FLOW, walk), blockedAt(FLOW_CHANGES_REQUESTED_END))
      expect(plan).toMatchObject({ fromStep: 'check-repair-budget', request: { state: { $vars: { checkRepairs: 1 } } }, grant: { counter: 'checkRepairs', rounds: 1, limit: 2, by: 'person' } })
    })
  })
})
