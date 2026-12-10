import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { appendEvent, createJob, initDb, type DbInstance } from '../../../db'
import { CONTINUATION_EVENT, inPlaceContinuationPayload } from './continuation-intents'
import { automaticContinuationsOf, lineageRunIds, readLineageBudget, recipeBudgets, spentBudgetAt, walkedSteps } from './lineage-budget'
import { configurableImplementGraph } from './loop-implement-recipe'
import { flowSpecGraph, FLOW_CHANGES_REQUESTED_END, FLOW_CHECK_REPAIRS, FLOW_CORRECTION_ROUNDS, FLOW_REVIEW_ROUNDS, FLOW_TOTAL_ROUNDS } from './loop-flow-spec-recipe'
import { compileLoopToDefinition } from './loop-definition'
import { createLoopRun, saveDefinitionRun } from './loop-runs-store'
import type { LoopRunRequest } from './loop-run-manager'
import { recordRunContinuation } from './run-attempts'

// The budget nodes of the Implement recipe as a frozen definition has them.
const NODES: Record<string, unknown> = {
  'initialize-corrections': { kind: 'assign', params: { set: { correctionAttempts: 0, correctionLimit: 3, implementationAttempts: 0, implementationLimit: 3, unblockAttempts: 0, unblockLimit: 2 } }, ends: { next: 'developer', failed: 'failed' } },
  developer: { kind: 'role-turn', ends: { next: 'implementation-budget' } },
  'implementation-budget': { kind: 'condition', params: { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, ends: { true: 'begin-implementation', false: 'unblock-budget' } },
  'begin-implementation': { kind: 'assign', params: { increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}' } }, ends: { next: 'developer', failed: 'failed' } },
  'unblock-budget': { kind: 'condition', params: { expr: '$vars.unblockAttempts < $vars.unblockLimit' }, ends: { true: 'count-unblock', false: 'stall-kind' } },
  'count-unblock': { kind: 'assign', params: { increment: { unblockAttempts: 1 } }, ends: { next: 'unblock', failed: 'failed' } },
  unblock: { kind: 'role-turn', ends: { next: 'developer' } },
  'stall-kind': { kind: 'condition', params: { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, ends: { true: 'implementation-exhausted', false: 'implementation-stalled' } },
  'implementation-exhausted': { kind: 'end', params: { outcome: 'failure' } },
  'implementation-stalled': { kind: 'end', params: { outcome: 'failure' } },
  'correction-budget': { kind: 'condition', params: { expr: '$vars.correctionAttempts < $vars.correctionLimit' }, ends: { true: 'begin-correction', false: 'correction-exhausted' } },
  'begin-correction': { kind: 'assign', params: { increment: { correctionAttempts: 1 } }, ends: { next: 'fixer', failed: 'failed' } },
  fixer: { kind: 'role-turn', ends: { next: 'verify' } },
  'correction-exhausted': { kind: 'end', params: { outcome: 'failure' } },
  // Not budgets of rounds: a compound check, and a limit nothing counts against.
  'trace-budget': { kind: 'condition', params: { expr: '$vars.traceRepairs < $vars.traceRepairLimit && $vars.implementationAttempts < $vars.implementationLimit' }, ends: { true: 'developer', false: 'verify' } },
  'idle-check': { kind: 'condition', params: { expr: '$vars.neverCounted < $vars.someLimit' }, ends: { true: 'developer', false: 'failed' } },
  failed: { kind: 'end', params: { outcome: 'failure' } },
}

describe('the budgets a definition declares', () => {
  it('reads each counter, its limit, the nodes that count a round and the end it takes when spent', () => {
    const budgets = recipeBudgets(NODES)
    expect(budgets.map((budget) => budget.counter)).toEqual(['correctionAttempts', 'implementationAttempts', 'unblockAttempts'])
    expect(budgets.find((budget) => budget.counter === 'correctionAttempts')).toEqual({
      counter: 'correctionAttempts', limitVar: 'correctionLimit', limit: 3, checkNode: 'correction-budget', countNodes: [{ node: 'begin-correction', by: 1 }],
      checks: ['correction-budget'], spentEnds: ['correction-exhausted'], checkSpentEnd: 'correction-exhausted', roundSteps: ['fixer'],
    })
    // The implementation budget is checked in one node and declared spent by another.
    expect(budgets.find((budget) => budget.counter === 'implementationAttempts')).toMatchObject({ limit: 3, checkNode: 'implementation-budget', checkSpentEnd: null, spentEnds: ['implementation-exhausted'], roundSteps: ['developer'] })
    expect(budgets.find((budget) => budget.counter === 'unblockAttempts')).toMatchObject({ limit: 2, spentEnds: [], roundSteps: ['unblock'] })
    expect(spentBudgetAt(NODES, 'correction-exhausted')?.counter).toBe('correctionAttempts')
    expect(spentBudgetAt(NODES, 'implementation-exhausted')?.counter).toBe('implementationAttempts')
    expect(spentBudgetAt(NODES, 'implementation-stalled')).toBeNull()
    expect(spentBudgetAt(NODES, null)).toBeNull()
    expect(recipeBudgets({})).toEqual([])
    expect(recipeBudgets({ odd: null, text: 'x', cond: { kind: 'condition' } })).toEqual([])
  })

  it('finds the budgets of the real Implement and Intent → Spec definitions, on the pinned Core and on one with every capability', () => {
    // The launch constant the Intent → Spec recipe reads with `hostBlockers`: without it the phase-1 graph does not compile.
    const launch = { runId: 'r', projectId: 'p1', cwd: '/repo', ticketIds: [1], changeId: 'change-1', constants: { VERIFY_IN_CI: '0' } } as never
    const phase1 = (JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
    const compiled = (capabilities: Record<string, number> | undefined) => ({
      implement: compileLoopToDefinition(configurableImplementGraph(capabilities), launch).nodes as Record<string, unknown>,
      flow: compileLoopToDefinition(flowSpecGraph(capabilities), launch).nodes as Record<string, unknown>,
    })
    const by = (nodes: Record<string, unknown>) => Object.fromEntries(recipeBudgets(nodes).map((budget) => [budget.counter, budget]))

    // A Core released before phase 1: one correction budget per recipe, each check straight to its end.
    const before = compiled(undefined)
    expect(by(before.implement).correctionAttempts).toMatchObject({ limit: 3, checkNode: 'correction-budget', checkSpentEnd: 'correction-exhausted', roundSteps: ['fixer'] })
    expect(by(before.flow).correctionRounds).toMatchObject({ limit: FLOW_CORRECTION_ROUNDS, checkNode: 'correction-budget', spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    expect(spentBudgetAt(before.flow, FLOW_CHANGES_REQUESTED_END)?.counter).toBe('correctionRounds')
    expect(spentBudgetAt(before.implement, 'correction-exhausted')?.counter).toBe('correctionAttempts')

    // Phase 1. Implement routes between the correction check and its end (green checks become a
    // question), and caps its questions with a literal: the correction budget still owns
    // `correction-exhausted`, and no question counter reads as a budget of rounds.
    const after = compiled(phase1)
    expect(Object.keys(by(after.implement)).sort()).toEqual(['correctionAttempts', 'implementationAttempts', 'planRepairs', 'traceRepairs', 'unblockAttempts'])
    // The trace returns are a budget of their own: two plain checks, their own count nodes, and no end
    // (a spent trace budget lets the run go on to verification and review). A return never counts as an
    // implementation attempt.
    expect(by(after.implement).traceRepairs).toMatchObject({ limit: 2, limitVar: 'traceRepairLimit', checkNode: 'trace-budget', checks: ['trace-budget', 'trace-receipt-budget'], spentEnds: [], checkSpentEnd: null,
      countNodes: [{ node: 'begin-receipt-trace-repair', by: 1 }, { node: 'begin-trace-repair', by: 1 }], roundSteps: ['developer'] })
    expect(by(after.implement).implementationAttempts.countNodes).toEqual([{ node: 'begin-implementation', by: 1 }])
    expect(by(after.implement).correctionAttempts).toMatchObject({ limit: 3, checkNode: 'correction-budget', checks: ['correction-budget'], spentEnds: ['correction-exhausted'], checkSpentEnd: 'correction-exhausted', roundSteps: ['fixer'] })
    expect(spentBudgetAt(after.implement, 'correction-exhausted')?.counter).toBe('correctionAttempts')
    for (const end of ['correction-stalled', 'checks-unresolved', 'stopped-on-checks', 'stopped-by-person']) expect(spentBudgetAt(after.implement, end), end).toBeNull()
    // Intent → Spec has three budgets behind one end: the end alone names none of them.
    expect(Object.keys(by(after.flow)).sort()).toEqual(['checkRepairs', 'correctionRounds', 'reviewRounds'])
    expect(by(after.flow).checkRepairs).toMatchObject({ limit: FLOW_CHECK_REPAIRS, checkNode: 'check-repair-budget', spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    expect(by(after.flow).reviewRounds).toMatchObject({ limit: FLOW_REVIEW_ROUNDS, checkNode: 'review-budget', spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    expect(by(after.flow).correctionRounds).toMatchObject({ limit: FLOW_TOTAL_ROUNDS, spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    expect(spentBudgetAt(after.flow, FLOW_CHANGES_REQUESTED_END)).toBeNull()
    expect(spentBudgetAt(after.flow, FLOW_CHANGES_REQUESTED_END, ['review-budget', 'budget-grant-left', FLOW_CHANGES_REQUESTED_END])?.counter).toBe('reviewRounds')
    expect(spentBudgetAt(after.flow, FLOW_CHANGES_REQUESTED_END, ['check-repair-budget', FLOW_CHANGES_REQUESTED_END])?.counter).toBe('checkRepairs')
  })

  it('names the spent budget by the last check on the path, and nothing when the path shows none', () => {
    // Two budgets close the same end; a question and routing lie between a check and that end.
    const nodes: Record<string, unknown> = {
      init: { kind: 'assign', params: { set: { a: 0, aLimit: 2, b: 0, bLimit: 1 } }, ends: { next: 'work' } },
      work: { kind: 'role-turn', ends: { next: 'a-check' } },
      'a-check': { kind: 'condition', params: { expr: '$vars.a < $vars.aLimit' }, ends: { true: 'count-a', false: 'green' } },
      green: { kind: 'condition', params: { expr: '$outputs.work.ok == true' }, ends: { true: 'ask', false: 'spent' } },
      ask: { kind: 'question', ends: { next: 'ask-stop' } },
      'ask-stop': { kind: 'condition', params: { expr: 'exists($outputs.ask.response.optionId)' }, ends: { true: 'stopped', false: 'spent' } },
      'count-a': { kind: 'assign', params: { increment: { a: 1 } }, ends: { next: 'b-check' } },
      'b-check': { kind: 'condition', params: { expr: '$vars.b < $vars.bLimit' }, ends: { true: 'count-b', false: 'spent' } },
      'count-b': { kind: 'assign', params: { increment: { b: 1 } }, ends: { next: 'work' } },
      spent: { kind: 'end', params: { outcome: 'failure' } },
      stopped: { kind: 'end', params: { outcome: 'failure' } },
    }
    const budgets = Object.fromEntries(recipeBudgets(nodes).map((budget) => [budget.counter, budget]))
    // Behind routing, yes; behind a question, another budget's check or a counted round, no.
    expect(budgets.a).toMatchObject({ checks: ['a-check'], spentEnds: ['spent'], checkSpentEnd: 'spent' })
    expect(budgets.b).toMatchObject({ checks: ['b-check'], spentEnds: ['spent'], checkSpentEnd: 'spent' })
    expect(spentBudgetAt(nodes, 'spent')).toBeNull()
    expect(spentBudgetAt(nodes, 'spent', ['init', 'work', 'a-check', 'count-a', 'b-check', 'spent'])).toMatchObject({ counter: 'b', checkNode: 'b-check', checkSpentEnd: 'spent' })
    expect(spentBudgetAt(nodes, 'spent', ['init', 'work', 'a-check', 'green', 'spent'])).toMatchObject({ counter: 'a', checkNode: 'a-check' })
    // The person's answer between the check and the end still names the budget the question was about.
    expect(spentBudgetAt(nodes, 'spent', ['work', 'a-check', 'green', 'ask', 'ask-stop', 'spent'])).toMatchObject({ counter: 'a' })
    // An end no budget owns, and a path that reaches a shared end from a work step.
    expect(spentBudgetAt(nodes, 'stopped', ['work', 'a-check', 'green', 'ask', 'ask-stop', 'stopped'])).toBeNull()
    expect(spentBudgetAt(nodes, 'spent', ['init', 'work', 'spent'])).toBeNull()
    // Only the path up to the end counts (a run records nothing after it, a caller may pass more).
    expect(spentBudgetAt(nodes, 'spent', ['a-check', 'green', 'spent', 'b-check'])).toMatchObject({ counter: 'a' })
  })

  it('reads the path a run took from its own step events, in order', () => {
    const db = initDb(':memory:')
    createLoopRun(db, { id: 'walked', projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement', railIndex: 0, ticketIds: [4], iterationLimit: 1, startedAt: '2026-11-20T10:00:00Z' })
    createJob(db, { id: 'walked', command: 'loop:factory:implement #4', owner: 'loop', started_at: '2026-11-20T10:00:00Z' })
    const order = ['developer', 'verify', 'correction-budget', 'correction-exhausted']
    order.forEach((node, index) => appendEvent(db, 'walked', index * 2, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index, kind: 'core', nodeId: node, nodePath: node }) }))
    appendEvent(db, 'walked', 99, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: 0, nodeId: 'developer' }) })
    expect(walkedSteps(db, 'walked')).toEqual(order)
    expect(walkedSteps(db, 'unknown')).toEqual([])
    expect(walkedSteps({ prepare: () => { throw new Error('no such table') } } as unknown as DbInstance, 'walked')).toEqual([])
  })
})

describe('what a lineage has spent', () => {
  let db: DbInstance
  let seq = 0
  beforeEach(() => { db = initDb(':memory:'); seq = 0 })

  function run(id: string, startedAt: string, forkOf?: string) {
    createLoopRun(db, { id, projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement', railIndex: 0, ticketIds: [4], iterationLimit: 1, startedAt })
    createJob(db, { id, command: 'loop:factory:implement #4', owner: 'loop', started_at: startedAt })
    saveDefinitionRun(db, id, { definition: { nodes: NODES }, request: { runId: id, projectId: 'p1', loopId: 'factory:implement', cwd: '/repo', provider: 'claude', model: 'sonnet', graph: { nodes: [], edges: [], config: { maxIterations: 1, timeoutMinutes: 0 } } } as LoopRunRequest })
    db.prepare("UPDATE loop_runs SET engine_version = 2, status = 'completed', final_outcome = 'failed', fork_of = ? WHERE id = ?").run(forkOf ?? null, id)
    if (forkOf) db.prepare('UPDATE loop_runs SET lineage_id = (SELECT COALESCE(lineage_id, id) FROM loop_runs WHERE id = ?), attempt_number = (SELECT COUNT(*) FROM loop_runs WHERE lineage_id = (SELECT COALESCE(lineage_id, id) FROM loop_runs WHERE id = ?)) + 1 WHERE id = ?').run(forkOf, forkOf, id)
  }
  const steps = (runId: string, ...nodes: string[]) => { for (const node of nodes) appendEvent(db, runId, seq++, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: seq, kind: 'core', title: node, nodeId: node, nodePath: node }) }) }

  it('adds up the rounds every attempt ran: three attempts never read as three fresh budgets', () => {
    // The measured chain: one ticket, three attempts, three correction rounds each.
    run('root', '2026-11-20T10:00:00Z')
    steps('root', 'developer', 'begin-implementation', 'developer', 'begin-correction', 'fixer', 'begin-correction', 'fixer', 'begin-correction', 'fixer')
    run('fork-1', '2026-11-20T11:00:00Z', 'root')
    steps('fork-1', 'begin-correction', 'fixer', 'begin-correction', 'fixer', 'begin-correction', 'fixer')
    run('fork-2', '2026-11-20T12:00:00Z', 'fork-1')
    steps('fork-2', 'begin-correction', 'fixer', 'count-unblock', 'unblock')
    recordRunContinuation(db, { runId: 'fork-1', sourceRunId: 'root', remedy: 'continue', mode: 'fork', fromStep: 'correction-budget', cause: 'blocked', guidance: null, automatic: false })
    recordRunContinuation(db, { runId: 'fork-2', sourceRunId: 'fork-1', remedy: 'continue', mode: 'fork', fromStep: 'verify', cause: 'blocked', guidance: null, automatic: true })

    expect(lineageRunIds(db, 'fork-2')).toEqual(['root', 'fork-1', 'fork-2'])
    expect(readLineageBudget(db, 'fork-2')).toEqual({
      attempts: 3,
      budgets: [
        // Seven rounds against a limit of three, one of them a round the person granted.
        { counter: 'correctionAttempts', spent: 7, limit: 3, granted: 1 },
        { counter: 'implementationAttempts', spent: 1, limit: 3, granted: 0 },
        { counter: 'unblockAttempts', spent: 1, limit: 2, granted: 0 },
      ],
      automaticContinuations: 1,
    })
    // An earlier attempt reads only what had been spent up to it.
    expect(readLineageBudget(db, 'root')).toMatchObject({ attempts: 1, budgets: expect.arrayContaining([{ counter: 'correctionAttempts', spent: 3, limit: 3, granted: 0 }]), automaticContinuations: 0 })
    expect(readLineageBudget(db, 'fork-1')).toMatchObject({ attempts: 2, budgets: expect.arrayContaining([{ counter: 'correctionAttempts', spent: 6, limit: 3, granted: 1 }]) })
  })

  it('counts a step re-run in place as an automatic continuation of the lineage', () => {
    run('root', '2026-11-20T10:00:00Z')
    appendEvent(db, 'root', seq++, { event_type: CONTINUATION_EVENT, source: 'stdout', payload: JSON.stringify(inPlaceContinuationPayload({ code: 'idle_timeout', nodeId: 'reviewer' })) })
    expect(automaticContinuationsOf(db, ['root'])).toBe(1)
    expect(automaticContinuationsOf(db, [])).toBe(0)
  })

  it('a relaunch of the same work joins the lineage; an unknown run and a definition without budgets read as nothing', () => {
    run('first', '2026-11-20T10:00:00Z')
    steps('first', 'begin-correction')
    // A fresh launch of the same loop for the same ticket, after a failure: the same piece of work.
    run('again', '2026-11-20T13:00:00Z')
    steps('again', 'begin-correction', 'begin-correction')
    expect(lineageRunIds(db, 'again')).toEqual(['first', 'again'])
    expect(readLineageBudget(db, 'again')?.budgets.find((budget) => budget.counter === 'correctionAttempts')).toMatchObject({ spent: 3 })
    expect(readLineageBudget(db, 'missing')).toBeNull()
    createLoopRun(db, { id: 'custom', projectId: 'p1', loopId: 'custom', loopName: 'Custom', railIndex: 0, ticketIds: [], iterationLimit: 1, startedAt: '2026-11-20T14:00:00Z' })
    expect(readLineageBudget(db, 'custom')).toBeNull()
  })
})
