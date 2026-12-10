import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent, createJob, initDb, type DbInstance } from '../../../db'
import { readLineageBudget } from '../../loops/runtime/lineage-budget'
import { createLoopRun, saveDefinitionRun, type LoopRunRequest } from '../../loops/runtime/loop-runs-store'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'
import { parseStoredDiagnosis, serializeDiagnosis } from '../../recovery'
import { IncompleteTasksRemedyError, prepareIncompleteTasksFork } from './incomplete-tasks-remedy'
import { planContinuation } from './run-continuation'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

/** The budget nodes of the Implement recipe, as a frozen definition has them. */
const BUDGET_NODES = {
  'initialize-corrections': { kind: 'assign', params: { set: { implementationAttempts: 0, implementationLimit: 3, unblockAttempts: 0, unblockLimit: 2 } }, ends: { next: 'developer', failed: 'failed' } },
  'implementation-budget': { kind: 'condition', params: { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, ends: { true: 'begin-implementation', false: 'unblock-budget' } },
  'begin-implementation': { kind: 'assign', params: { increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}' } }, ends: { next: 'developer', failed: 'failed' } },
  'unblock-budget': { kind: 'condition', params: { expr: '$vars.unblockAttempts < $vars.unblockLimit' }, ends: { true: 'count-unblock', false: 'stall-kind' } },
  'count-unblock': { kind: 'assign', params: { increment: { unblockAttempts: 1 } }, ends: { next: 'unblock', failed: 'failed' } },
  'stall-kind': { kind: 'condition', params: { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, ends: { true: 'implementation-exhausted', false: 'implementation-stalled' } },
  'implementation-exhausted': { kind: 'end', params: { outcome: 'failure' } },
  'implementation-stalled': { kind: 'end', params: { outcome: 'failure' } },
  failed: { kind: 'end', params: { outcome: 'failure' } },
}

function fixture(options: { tagged: boolean; kind?: string; unblocked?: boolean; budgets?: boolean }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'remedy-')); dirs.push(root)
  const pipeline = path.join(root, '.specrails', 'pipeline', 'run-1'), worktree = path.join(root, 'wt')
  fs.mkdirSync(pipeline, { recursive: true }); fs.mkdirSync(path.join(worktree, 'openspec', 'changes', 'runtime-abc'), { recursive: true })
  fs.writeFileSync(path.join(pipeline, 'desktop-context.json'), JSON.stringify({ runId: 'run-1', artifactRoot: worktree }))
  fs.writeFileSync(path.join(pipeline, 'agent-runtime-request.json'), JSON.stringify({ change: 'runtime-abc' }))
  const tasks = path.join(worktree, 'openspec', 'changes', 'runtime-abc', 'tasks.md')
  fs.writeFileSync(tasks, '- [x] 1.1 Build it\n- [ ] 4.1 README: visual-review note\n')
  const db: DbInstance = initDb(':memory:')
  createLoopRun(db, { id: 'run-1', projectId: 'project', loopId: 'factory:implement', iterationLimit: 12, startedAt: '2026-11-18T18:00:00Z' })
  const request: LoopRunRequest = { runId: 'run-1', projectId: 'project', loopId: 'factory:implement', cwd: worktree, provider: 'claude', model: 'sonnet',
    graph: { nodes: [], edges: [], config: { maxIterations: 12, timeoutMinutes: 0 } } }
  const nodes = { developer: { params: {} }, tasks: { params: {} }, unblock: { params: { prompt: options.tagged ? 'add the [human] tag right after its task number' : 'tick it in tasks.md' } }, ...(options.budgets ? BUDGET_NODES : {}) }
  saveDefinitionRun(db, 'run-1', { request, contextPath: path.join(pipeline, 'desktop-context.json'), definition: { nodes } })
  db.prepare('UPDATE loop_runs SET failure_diagnosis=? WHERE id=?').run(serializeDiagnosis({ kind: (options.kind ?? 'incomplete_tasks') as never, confidence: 'high', phase: 'implementation-stalled', rounds: null, resetAt: null,
    detail: null, resumablePhase: null, blocker: null, incompleteTasks: ['4.1 README: visual-review note'], source: 'desktop' }), 'run-1')
  const scopes = [{ nodePath: 'developer', scopeId: 'root', kind: 'role-turn', status: 'succeeded', attemptId: 'a', visits: 2 }, { nodePath: 'tasks', scopeId: 'root', kind: 'artifact-contract', status: 'succeeded', attemptId: 'b', visits: 2 },
    ...(options.unblocked ? [{ nodePath: 'unblock-tasks', scopeId: 'root', kind: 'artifact-contract', status: 'succeeded', attemptId: 'c', visits: 1 }] : [])]
  const probe = { runId: 'run-1', engineVersion: 2, status: 'failed', resumable: false, lease: null, recoverableSteps: [], pendingInterrupts: [], completion: null, scopes, coreRevision: 1, eventCursor: 1, probedAt: '' } as DefinitionRunProbe
  return { db, probe, tasks }
}

describe('incomplete tasks remedies', () => {
  it('continue to review: tags what is left on a Core that understands the tag, then re-checks tasks where the run last did', () => {
    const f = fixture({ tagged: true, unblocked: true })
    const request = prepareIncompleteTasksFork(f.db, 'run-1', 'continue-to-review', f.probe)
    expect(request).toMatchObject({ fromNodePath: 'unblock-tasks', scopeId: 'root', visit: 1, state: { $vars: { humanChecks: ['4.1 README: visual-review note'] } } })
    expect(fs.readFileSync(f.tasks, 'utf8')).toBe('- [x] 1.1 Build it\n- [ ] 4.1 [human] README: visual-review note\n')
    // Idempotent per run and remedy: a second click forks once.
    expect(prepareIncompleteTasksFork(f.db, 'run-1', 'continue-to-review', f.probe).requestId).toBe(request.requestId)
  })
  it('continue to review on an older Core ticks the task and keeps it in humanChecks', () => {
    const f = fixture({ tagged: false })
    expect(prepareIncompleteTasksFork(f.db, 'run-1', 'continue-to-review', f.probe)).toMatchObject({ fromNodePath: 'tasks', visit: 2, state: { $vars: { humanChecks: ['4.1 README: visual-review note'] } } })
    expect(fs.readFileSync(f.tasks, 'utf8')).toContain('- [x] 4.1 README: visual-review note')
  })
  it('retry with the browser restarts the developer, edits nothing and resets no budget of the lineage', () => {
    const f = fixture({ tagged: true })
    const request = prepareIncompleteTasksFork(f.db, 'run-1', 'retry-with-browser', f.probe)
    expect(request).toMatchObject({ fromNodePath: 'developer', visit: 2 })
    // Only the progress marker: the implementation and unblock attempts the run spent are carried by the fork.
    expect(request.state).toEqual({ $vars: { lastImplementationHash: '' } })
    expect(fs.readFileSync(f.tasks, 'utf8')).toContain('- [ ] 4.1 README')
  })
  it('the fork that retries starts with the budgets the lineage spent: the counters go with the request, at the budget\'s own check', () => {
    const f = fixture({ tagged: true, budgets: true })
    // What the run spent before it stalled: two implementation attempts and one unblock.
    createJob(f.db, { id: 'run-1', command: 'loop:factory:implement #4', owner: 'loop', started_at: '2026-11-18T18:00:00Z' })
    const walked = ['developer', 'begin-implementation', 'developer', 'begin-implementation', 'developer', 'count-unblock', 'unblock']
    walked.forEach((node, seq) => appendEvent(f.db, 'run-1', seq, { event_type: 'loop_step', source: 'stdout', payload: JSON.stringify({ index: seq, kind: 'core', title: node, nodeId: node, nodePath: node }) }))
    f.db.prepare("UPDATE loop_runs SET status = 'completed', final_outcome = 'failed' WHERE id = 'run-1'").run()
    const spent = [{ counter: 'implementationAttempts', spent: 2, limit: 3, granted: 0 }, { counter: 'unblockAttempts', spent: 1, limit: 2, granted: 0 }]
    expect(readLineageBudget(f.db, 'run-1')).toMatchObject({ attempts: 1, budgets: spent })
    // The same run as Core's own status reports it: each assign's committed output holds the value it wrote.
    const step = (nodePath: string, kind: string, visits: number, vars?: Record<string, number>) => ({ nodePath, scopeId: 'root', kind, status: 'succeeded', attemptId: `a-${nodePath}`, visits, ...(vars ? { output: { vars } } : {}) })
    const probe = { ...f.probe, status: 'failed', scopes: [
      step('initialize-corrections', 'assign', 1, { implementationAttempts: 0, implementationLimit: 3, unblockAttempts: 0, unblockLimit: 2 }),
      step('developer', 'role-turn', 3), step('tasks', 'artifact-contract', 3), step('implementation-budget', 'condition', 3),
      step('begin-implementation', 'assign', 2, { implementationAttempts: 2 }), step('count-unblock', 'assign', 1, { unblockAttempts: 1 }),
    ] } as DefinitionRunProbe

    // The whole path a Continue takes, on the real stored run.
    const stored = f.db.prepare('SELECT failure_diagnosis FROM loop_runs WHERE id = ?').get('run-1') as { failure_diagnosis: string }
    for (const automatic of [false, true]) {
      const plan = planContinuation(f.db, 'run-1', 'continue', probe, parseStoredDiagnosis(stored.failure_diagnosis), { automatic })
      if (plan.mode !== 'fork') throw new Error('fork expected')
      // Room is left (2 of 3): the fork starts at the budget's own check, which counts the developer's turn.
      expect(plan).toMatchObject({ fromStep: 'developer', request: { fromNodePath: 'implementation-budget', scopeId: 'root', visit: 3 } })
      expect(plan.grant).toBeUndefined()
      // Core cuts the fork before that visit: the counters are stated as the run left them, never reset and never raised.
      expect(plan.request.state).toEqual({ $vars: { lastImplementationHash: '', implementationAttempts: 2, unblockAttempts: 1 } })
      expect(JSON.stringify(plan.request)).not.toMatch(/Limit/)
    }

    // The attempt that fork starts reads the lineage's budget, not a fresh one.
    createLoopRun(f.db, { id: 'run-2', projectId: 'project', loopId: 'factory:implement', iterationLimit: 12, startedAt: '2026-11-18T19:00:00Z' })
    saveDefinitionRun(f.db, 'run-2', { request: { runId: 'run-2', projectId: 'project', loopId: 'factory:implement', cwd: '/repo', provider: 'claude', model: 'sonnet', graph: { nodes: [], edges: [], config: { maxIterations: 12, timeoutMinutes: 0 } } } as LoopRunRequest, definition: { nodes: BUDGET_NODES } })
    f.db.prepare("UPDATE loop_runs SET fork_of = 'run-1', lineage_id = 'run-1', attempt_number = 2 WHERE id = 'run-2'").run()
    expect(readLineageBudget(f.db, 'run-2')).toMatchObject({ attempts: 2, budgets: spent })
  })
  it('refuses another diagnosis or a run that is still active', () => {
    const other = fixture({ tagged: true, kind: 'tests_failed' })
    expect(() => prepareIncompleteTasksFork(other.db, 'run-1', 'continue-to-review', other.probe)).toThrow(IncompleteTasksRemedyError)
    const live = fixture({ tagged: true })
    expect(() => prepareIncompleteTasksFork(live.db, 'run-1', 'retry-with-browser', { ...live.probe, status: 'running' })).toThrow(/Only a failed run/)
  })
})
