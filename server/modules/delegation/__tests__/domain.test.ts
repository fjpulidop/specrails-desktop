import { describe, expect, it } from 'vitest'
import {
  DELEGATION_DEFAULTS, DelegationError, isSettledStep, needsStatus, normalizeDelegationSettings, normalizeStepInput, parseStrategy, phaseOfNode,
  stepAttention, stepView, stepsToStart, transition, validateDelegationSettingsPatch,
  type DelegatedStepState, type StepEvent, SPEC_SYNC_BRIEF, SPEC_SYNC_STEP } from '../domain'
import { NOW, makeStep } from './fixtures'

const result = { verification: 'passed' as const, files: [], diffstat: { files: 0, additions: 0, deletions: 0 }, costByRole: {}, endNode: 'done' }
const integration = { outcome: 'clean' as const, strategy: 'auto' as const, files: ['a.ts'], at: NOW }

describe('delegated step state machine', () => {
  it('walks the happy path queued → integrated', () => {
    let step = makeStep()
    const events: StepEvent[] = [
      { type: 'prepare' },
      { type: 'prepared', baseSha: 'b'.repeat(40), branch: 'sr/p/step-s1', worktreePath: '/wt', runId: 'r1' },
      { type: 'verifying' },
      { type: 'fixing' },
      { type: 'verifying' },
      { type: 'run_succeeded', resultSha: 'c'.repeat(40), summary: 'done', result, costUsd: 0.5 },
      { type: 'integrate' },
      { type: 'integrated', integration },
    ]
    const states: DelegatedStepState[] = []
    for (const event of events) { step = transition(step, event, NOW); states.push(step.state) }
    expect(states).toEqual(['preparing', 'running', 'verifying', 'running', 'verifying', 'ready', 'integrating', 'integrated'])
    expect(step).toMatchObject({ runId: 'r1', resultSha: 'c'.repeat(40), integration, costUsd: 0.5, finishedAt: NOW })
  })

  it('refuses events a state does not take', () => {
    expect(() => transition(makeStep(), { type: 'integrate' }, NOW)).toThrow(DelegationError)
    expect(() => transition(makeStep({ state: 'integrated' }), { type: 'cancel' }, NOW)).toThrow(/cannot take "cancel"/)
    expect(() => transition(makeStep({ state: 'running' }), { type: 'retry' }, NOW)).toThrow(/illegal|cannot/)
  })

  it('holds on the budget and resumes, or fails, from the hold', () => {
    const held = transition(makeStep({ state: 'running' }), { type: 'budget_hold' }, NOW)
    expect(held).toMatchObject({ state: 'budget_exhausted', error: { code: 'budget_exhausted', spent: true } })
    expect(transition(held, { type: 'budget_resumed' }, NOW)).toMatchObject({ state: 'running', error: null })
    expect(transition(held, { type: 'run_failed', error: { code: 'run_stopped', message: 'x', spent: true } }, NOW).state).toBe('failed')
  })

  it('keeps a conflicting result until a strategy or a retry, and retry starts a fresh attempt', () => {
    const conflicts = transition(makeStep({ state: 'integrating', resultSha: 'c', baseSha: 'b', branch: 'x' }), { type: 'conflicts', integration: { ...integration, outcome: 'conflicts', conflicts: ['a.ts'] } }, NOW)
    expect(conflicts.state).toBe('conflicts')
    expect(transition(conflicts, { type: 'integrate' }, NOW).state).toBe('integrating')
    const retried = transition(conflicts, { type: 'retry' }, NOW)
    expect(retried).toMatchObject({ state: 'queued', attempt: 2, resultSha: null, branch: null, baseSha: null, integration: null })
  })

  it('a deferred integration stays ready and records what it waits for', () => {
    const step = transition(makeStep({ state: 'ready' }), { type: 'integration_deferred', integration: { outcome: 'deferred', strategy: 'auto', files: [], waitingFor: 'subagents', at: NOW } }, NOW)
    expect(step.state).toBe('ready')
    expect(stepView(step).next).toContain('no sub-agent is running')
  })

  it('accumulates slot wait in any state', () => {
    const step = transition(transition(makeStep(), { type: 'slot_wait', seconds: 1.26 }, NOW), { type: 'slot_wait', seconds: 2 }, NOW)
    expect(step.slotWaitS).toBe(3.3)
  })
})

describe('scheduling', () => {
  const at = (n: number) => `2026-12-12T10:00:0${n}.000Z`
  it('starts the oldest queued steps within the per-parent limit', () => {
    const steps = [
      makeStep({ id: 'a', state: 'running', createdAt: at(0) }),
      makeStep({ id: 'b', createdAt: at(3) }),
      makeStep({ id: 'c', createdAt: at(1) }),
      makeStep({ id: 'd', createdAt: at(2) }),
    ]
    expect(stepsToStart(steps, 3).map((step) => step.id)).toEqual(['c', 'd'])
    expect(stepsToStart(steps, 1)).toEqual([])
  })

  it('waits for needs to integrate and reports needs that never will', () => {
    const steps = [makeStep({ id: 'a', state: 'ready' }), makeStep({ id: 'b', needs: ['a'] }), makeStep({ id: 'c', needs: ['x'] })]
    expect(needsStatus(steps[1]!, steps)).toEqual({ ready: false, waitingFor: ['a'] })
    expect(needsStatus(steps[2]!, steps)).toEqual({ ready: false, dead: ['x'] })
    expect(stepsToStart(steps, 3)).toEqual([])
    steps[0] = makeStep({ id: 'a', state: 'integrated' })
    expect(stepsToStart(steps, 3).map((step) => step.id)).toEqual(['b'])
    steps[0] = makeStep({ id: 'a', state: 'failed' })
    expect(needsStatus(steps[1]!, steps)).toEqual({ ready: false, dead: ['a'] })
  })
})

describe('reading', () => {
  it('settles when nothing more happens without the orchestrator', () => {
    expect(isSettledStep({ state: 'ready', integrate: 'auto' })).toBe(false)
    expect(isSettledStep({ state: 'ready', integrate: 'manual' })).toBe(true)
    for (const state of ['integrated', 'conflicts', 'failed', 'budget_exhausted', 'cancelled'] as const) expect(isSettledStep({ state, integrate: 'auto' }), state).toBe(true)
    expect(stepAttention({ state: 'conflicts', integrate: 'auto' })).toBe('review')
    expect(stepAttention({ state: 'failed', integrate: 'auto' })).toBe('failed')
    expect(stepAttention({ state: 'budget_exhausted', integrate: 'auto' })).toBe('budget')
    expect(stepAttention({ state: 'running', integrate: 'auto' })).toBeNull()
  })

  it('maps run nodes to the verifying phase', () => {
    expect(phaseOfNode('check')).toBe('verifying')
    expect(phaseOfNode('verdict')).toBe('verifying')
    expect(phaseOfNode('fix')).toBe('running')
    expect(phaseOfNode('init')).toBeNull()
  })
})

describe('input and settings', () => {
  it('normalizes a step with defaults and refuses unsafe input', () => {
    const input = normalizeStepInput({ step: '  Add   export ', brief: 'Build it', files: ['./src/a.ts', 'src/a.ts'], verify: ['npm test'] }, DELEGATION_DEFAULTS)
    expect(input).toEqual({ planStep: 'Add export', brief: 'Build it', role: 'builder', files: ['src/a.ts'], verify: { kind: 'commands', commands: ['npm test'] }, budgetUsd: null, needs: [], integrate: 'auto' })
    expect(normalizeStepInput({ step: 'x', brief: 'y', verify: 'configured', budgetUsd: 3, integrate: 'manual', role: 'runner' }, { ...DELEGATION_DEFAULTS, defaultBudgetUsd: 1 }))
      .toMatchObject({ verify: { kind: 'configured' }, budgetUsd: 3, integrate: 'manual', role: 'runner' })
    expect(normalizeStepInput({ step: 'x', brief: 'y' }, { ...DELEGATION_DEFAULTS, defaultBudgetUsd: 1, autoIntegrate: false })).toMatchObject({ budgetUsd: 1, integrate: 'manual' })
    for (const bad of [{ step: '', brief: 'y' }, { step: 'x', brief: '' }, { step: 'x', brief: 'y', files: ['../out'] }, { step: 'x', brief: 'y', files: ['/etc/passwd'] },
      { step: 'x', brief: 'y', role: 'admin' }, { step: 'x', brief: 'y', budgetUsd: 0 }, { step: 'x', brief: 'y', verify: 'maybe' }, { step: 'x', brief: 'y', needs: ['a b'] }]) {
      expect(() => normalizeStepInput(bad, DELEGATION_DEFAULTS), JSON.stringify(bad)).toThrow(DelegationError)
    }
    // A spec sync carries no task of the orchestrator's: its step and brief default; any other role still needs both.
    expect(normalizeStepInput({ role: 'scribe' }, DELEGATION_DEFAULTS)).toMatchObject({ role: 'scribe', planStep: SPEC_SYNC_STEP, brief: SPEC_SYNC_BRIEF, integrate: 'auto' })
    expect(normalizeStepInput({ role: 'scribe', step: 'Spec now' }, DELEGATION_DEFAULTS).planStep).toBe('Spec now')
    expect(normalizeStepInput({ role: 'preflight' }, DELEGATION_DEFAULTS)).toMatchObject({ role: 'preflight', planStep: 'Pre-hand-off check', integrate: 'auto' })
    expect(() => normalizeStepInput({ role: 'verifier' }, DELEGATION_DEFAULTS)).toThrow(DelegationError)
    expect(parseStrategy(undefined)).toBe('auto')
    expect(() => parseStrategy('force')).toThrow(/strategy/)
  })

  it('reads stored settings tolerantly and validates a patch strictly', () => {
    expect(normalizeDelegationSettings(null)).toEqual({ maxConcurrentSteps: 3, defaultBudgetUsd: null, autoIntegrate: true, preHandOffCheck: true, preHandOffReview: false })
    // The review of a pre-hand-off is off until turned on.
    expect(normalizeDelegationSettings({ preHandOffReview: true }).preHandOffReview).toBe(true)
    expect(validateDelegationSettingsPatch({ preHandOffReview: true })).toEqual({ preHandOffReview: true })
    expect(() => validateDelegationSettingsPatch({ preHandOffReview: 1 })).toThrow(/preHandOffReview/)
    expect(normalizeDelegationSettings({ preHandOffCheck: false }).preHandOffCheck).toBe(false)
    expect(validateDelegationSettingsPatch({ preHandOffCheck: false })).toEqual({ preHandOffCheck: false })
    expect(() => validateDelegationSettingsPatch({ preHandOffCheck: 'no' })).toThrow(/preHandOffCheck/)
    expect(normalizeDelegationSettings({ maxConcurrentSteps: 99, defaultBudgetUsd: -1, autoIntegrate: 'yes' })).toEqual(DELEGATION_DEFAULTS)
    expect(validateDelegationSettingsPatch({ maxConcurrentSteps: 2, defaultBudgetUsd: null })).toEqual({ maxConcurrentSteps: 2, defaultBudgetUsd: null })
    expect(() => validateDelegationSettingsPatch({ maxConcurrentSteps: 0 })).toThrow(/maxConcurrentSteps/)
    expect(() => validateDelegationSettingsPatch({ other: 1 })).toThrow(/Unknown/)
  })
})
