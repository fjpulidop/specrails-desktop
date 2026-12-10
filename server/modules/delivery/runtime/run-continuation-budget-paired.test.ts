import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'
import { configurableImplementGraph } from '../../loops/runtime/loop-implement-recipe'
import { createLoopRun, saveDefinitionRun, type LoopRunRequest } from '../../loops/runtime/loop-runs-store'
import { parseStoredDiagnosis, serializeDiagnosis } from '../../recovery'
import { planContinuation, type ContinuationPlan } from './run-continuation'

// Continue for unfinished tasks on the REAL Core engine and its REAL fork (SPECRAILS_CORE_SOURCE_DIR).
// A budget belongs to the lineage: what matters is not what a request says or what a display read
// reports, but how many developer and unblock turns the continued attempt really runs. Core cuts a
// fork before the visit it starts from, so a fork from the developer's latest turn starts with the
// state as it was before every unblock round. The runs below use the Implement recipe's own budget
// nodes (their expressions and increments are read from the recipe) around two prompt steps that
// never finish the tasks, the request is the one `planContinuation` builds from the stored run and
// Core's own status, and every agent turn the engine starts is counted.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const available = !!core && existsSync(cli)
const capabilities: Record<string, number> = available
  ? (JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { capabilities: Record<string, number> }).capabilities
  : {}
const timeout = process.platform === 'win32' ? 240_000 : 120_000
const roots: string[] = []
const databases: DbInstance[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }) })

const load = async <T>(relative: string): Promise<T> => await import(pathToFileURL(path.join(core!, 'dist', relative)).href) as T
interface Scope { nodePath: string; scopeId: string; kind: string; status: string; attemptId?: string | null; visits?: number; output?: unknown }
interface RunResult { state: { status: string } }
const UNBLOCK_LIMIT = 2

/** The Implement recipe's developer loop: its own budget checks and count nodes around two steps that leave the tasks unticked. */
function developerLoop(implementationLimit: number): Record<string, unknown> {
  const recipe = configurableImplementGraph(capabilities)
  const params = (id: string): Record<string, unknown> => {
    const found = recipe.nodes.find(node => node.id === id)?.data?.params as Record<string, unknown> | undefined
    expect(found, `the Implement recipe has no ${id} node`).toBeDefined()
    return found!
  }
  const expr = (id: string): string => String(params(id).expr)
  expect(expr('implementation-budget')).toBe('$vars.implementationAttempts < $vars.implementationLimit')
  expect(expr('unblock-budget')).toBe('$vars.unblockAttempts < $vars.unblockLimit')
  expect(params('begin-implementation').increment).toEqual({ implementationAttempts: 1 })
  expect(params('count-unblock').increment).toEqual({ unblockAttempts: 1 })
  const turn = (text: string, next: string) => ({ kind: 'prompt', params: { engine: { provider: 'fixture' }, access: 'read', text }, ends: { next, failed: null } })
  return {
    'initialize-corrections': { kind: 'assign', params: { set: { implementationAttempts: 0, implementationLimit, unblockAttempts: 0, unblockLimit: UNBLOCK_LIMIT } }, ends: { next: 'developer', failed: null } },
    developer: turn('DEVELOPER', 'implementation-budget'),
    'implementation-budget': { kind: 'condition', params: { expr: expr('implementation-budget') }, ends: { true: 'implementation-progress', false: 'unblock-budget' } },
    // The recipe compares the developer's candidate hash with the marker. This developer never changes the
    // candidate, so its hash is a constant: only a cleared marker (what Continue sets) reads as progress.
    'implementation-progress': { kind: 'condition', params: { expr: '!exists($vars.lastImplementationHash) || $vars.lastImplementationHash != "the-unchanged-candidate"' }, ends: { true: 'begin-implementation', false: 'unblock-budget' } },
    'begin-implementation': { kind: 'assign', params: { increment: params('begin-implementation').increment, set: { lastImplementationHash: 'the-unchanged-candidate' } }, ends: { next: 'developer', failed: null } },
    'unblock-budget': { kind: 'condition', params: { expr: expr('unblock-budget') }, ends: { true: 'count-unblock', false: 'stall-kind' } },
    'count-unblock': { kind: 'assign', params: { increment: params('count-unblock').increment }, ends: { next: 'unblock', failed: null } },
    unblock: turn('UNBLOCK', 'unblock-budget'),
    'stall-kind': { kind: 'condition', params: { expr: expr('stall-kind') }, ends: { true: 'implementation-exhausted', false: 'implementation-stalled' } },
    'implementation-exhausted': { kind: 'end', params: { outcome: 'failure', reason: 'Implementation attempt limit reached with approved tasks still incomplete' }, ends: {} },
    'implementation-stalled': { kind: 'end', params: { outcome: 'failure', reason: 'The developer made no changes while approved tasks are still incomplete' }, ends: {} },
  }
}

/** One piece of work: a first attempt on the real engine, and Continue applied to its latest attempt as Desktop plans it. */
async function lineage(implementationLimit: number) {
  const pipeline = await load<{ validatePipelineContext(value: unknown): unknown }>('pipeline/pipeline-state.js')
  const { ExecutorRegistry } = await load<{ ExecutorRegistry: new () => { register(id: string, executor: unknown): unknown } }>('agent-runtime/executors.js')
  const { validateWorkflowDefinition } = await load<{ validateWorkflowDefinition(definition: unknown, pieces: unknown, roles: unknown): { ok: boolean; definition?: unknown; errors?: unknown } }>('agent-runtime/engine/definition-validator.js')
  const { validationPieceRegistry } = await load<{ validationPieceRegistry(): unknown }>('agent-runtime/engine/pieces/index.js')
  const { configuredRoles } = await load<{ configuredRoles(config: unknown): unknown }>('agent-runtime/engine/preflight.js')
  const runs = await load<{ createRun(input: Record<string, unknown>): Promise<RunResult>; resumeRun(directory: string, input: Record<string, unknown>): Promise<RunResult>; definitionRunDirectory(context: unknown): string }>('agent-runtime/engine/runs.js')
  const { forkRun } = await load<{ forkRun(directory: string, input: Record<string, unknown>): Promise<{ directory: string }> }>('agent-runtime/engine/fork.js')
  const { statusRun } = await load<{ statusRun(directory: string, compact: boolean): Promise<{ state: { status: string; scopes: Scope[] } }> }>('agent-runtime/engine/run-status.js')

  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'continue budget '))); roots.push(root)
  const repository = path.join(root, 'repo'), backlogRoot = path.join(root, 'backlog')
  mkdirSync(repository); mkdirSync(backlogRoot)
  execFileSync('git', ['init', '-q', repository]); writeFileSync(path.join(repository, 'source.txt'), 'x')
  const context = pipeline.validatePipelineContext({ schemaVersion: 1, runId: 'attempt-1', backlogRoot, artifactRoot: repository, artifactRepositoryId: 'repo', repositories: [{ id: 'repo', name: 'Repo', path: repository }],
    ownership: { git: 'host', backlog: 'host', worktrees: 'host' }, specs: [{ id: 1, title: 'Unfinished tasks', description: 'The tasks stay unticked' }] })
  const role = { provider: 'fixture' }
  const config = { schemaVersion: 1, enabled: true, providers: [], agents: { architect: role, developer: role, reviewer: role }, verification: [] }
  // Every agent turn the engine starts, in order, across every attempt.
  const turns: string[] = []
  const registry = () => { const created = new ExecutorRegistry(); created.register('fixture', { execute: async (request: { prompt: string }) => { turns.push(request.prompt.includes('UNBLOCK') ? 'unblock' : 'developer'); return { text: 'Tasks are still unticked', usage: { inputTokens: 1, outputTokens: 1, costUsd: null } } } }); return created }
  const nodes = developerLoop(implementationLimit)
  const validation = validateWorkflowDefinition({ schemaVersion: 1, id: 'continue-budget', title: 'Continue budget', journal: 'ledger-only', change: 'none', roles: [], maxTransitions: 80, entry: 'initialize-corrections', nodes }, validationPieceRegistry(), configuredRoles(config))
  expect(validation.ok, JSON.stringify(validation.errors)).toBe(true)

  const db = initDb(':memory:'); databases.push(db)
  const attempts: Array<{ runId: string; directory: string }> = []
  /** What Desktop keeps of one attempt: the stored run with its frozen definition, and the diagnosis of how it ended. */
  const store = async (runId: string, directory: string): Promise<DefinitionRunProbe> => {
    const status = await statusRun(directory, false)
    const end = status.state.scopes.find(scope => scope.kind === 'end')!.nodePath
    createLoopRun(db, { id: runId, projectId: 'project', loopId: 'factory:implement', iterationLimit: 12, startedAt: new Date().toISOString() })
    const request = { runId, projectId: 'project', loopId: 'factory:implement', cwd: repository, provider: 'fixture', model: 'fixture', graph: { nodes: [], edges: [], config: { maxIterations: 12, timeoutMinutes: 0 } } } as LoopRunRequest
    saveDefinitionRun(db, runId, { request, contextPath: path.join(directory, 'desktop-context.json'), definition: { nodes } })
    db.prepare('UPDATE loop_runs SET failure_diagnosis=? WHERE id=?').run(serializeDiagnosis({ kind: 'incomplete_tasks', confidence: 'high', phase: end, rounds: null, resetAt: null, detail: null, resumablePhase: null, blocker: null, incompleteTasks: ['4.1 A task nobody ticks'], source: 'desktop' }), runId)
    attempts.push({ runId, directory })
    return { runId, engineVersion: 2, status: status.state.status as DefinitionRunProbe['status'], resumable: false, lease: null, recoverableSteps: [], pendingInterrupts: [], completion: null,
      scopes: status.state.scopes.map(scope => ({ nodePath: scope.nodePath, scopeId: scope.scopeId, kind: scope.kind, status: scope.status, attemptId: scope.attemptId ?? null, visits: scope.visits, output: scope.output })), coreRevision: 1, eventCursor: 1, probedAt: '' }
  }
  const endOf = (probe: DefinitionRunProbe): string => probe.scopes!.find(scope => scope.kind === 'end')!.nodePath
  const count = (from: number) => ({ developer: turns.slice(from).filter(turn => turn === 'developer').length, unblock: turns.slice(from).filter(turn => turn === 'unblock').length })

  const first = await runs.createRun({ context, config, registry: registry(), definition: validation.definition })
  expect(first.state.status).toBe('failed')
  let latest = await store('attempt-1', runs.definitionRunDirectory(context))

  /** How Continue would go on from the latest attempt; throws what the route answers 409 with. */
  const plan = (automatic: boolean): ContinuationPlan & { mode: 'fork' } => {
    const { runId } = attempts.at(-1)!
    const stored = db.prepare('SELECT failure_diagnosis FROM loop_runs WHERE id = ?').get(runId) as { failure_diagnosis: string }
    const planned = planContinuation(db, runId, 'continue', latest, parseStoredDiagnosis(stored.failure_diagnosis), { automatic })
    if (planned.mode !== 'fork') throw new Error('A settled run continues as a fork')
    return planned
  }
  /** Applies that plan on Core: the fork it asks for, resumed to its end. Returns the turns that attempt ran and the end it took. */
  const apply = async (planned: ContinuationPlan & { mode: 'fork' }) => {
    const source = attempts.at(-1)!, runId = `attempt-${attempts.length + 1}`, before = turns.length
    const { requestId: _desktopOnly, ...request } = planned.request
    const fork = await forkRun(source.directory, { ...request, runId, registry: registry() })
    // The durable request Desktop keeps of every fork it asks for (`forkDefinitionRun`): the next Continue reads what this attempt started with.
    db.prepare('INSERT INTO definition_fork_operations(project_id,source_run_id,request_id,child_run_id,request_json) VALUES (?,?,?,?,?)').run('project', source.runId, planned.request.requestId, runId, JSON.stringify(planned.request))
    db.prepare('UPDATE definition_fork_operations SET result_json=?,adopted=1 WHERE source_run_id=? AND request_id=?').run(JSON.stringify({ loopRunId: runId, forkOf: source.runId }), source.runId, planned.request.requestId)
    const result = await runs.resumeRun(fork.directory, { registry: registry() })
    expect(result.state.status).toBe('failed')
    latest = await store(runId, fork.directory)
    return { ...count(before), end: endOf(latest) }
  }
  return { plan, apply, total: () => count(0), first: () => ({ ...count(0), end: endOf(latest) }) }
}

describe.skipIf(!available)('Continue for unfinished tasks never runs a turn outside the budgets of the lineage', () => {
  it('with room left, Specrails\' own continuation runs what the implementation budget still allows and no unblock round at all', async () => {
    const work = await lineage(2)
    // The first attempt: the developer, one counted retry, both unblock rounds, then the stall.
    expect(work.first()).toEqual({ developer: 2, unblock: UNBLOCK_LIMIT, end: 'implementation-stalled' })
    const planned = work.plan(true)
    expect(planned.grant).toBeUndefined()
    // One implementation attempt was left: the continued attempt runs exactly that one, counted by the recipe.
    expect(await work.apply(planned)).toEqual({ developer: 1, unblock: 0, end: 'implementation-exhausted' })
    // The lineage ran the first developer turn plus its limit, and the unblock limit: not one turn more.
    expect(work.total()).toEqual({ developer: 1 + 2, unblock: UNBLOCK_LIMIT })
    // Both budgets are spent now: Specrails never goes on by itself.
    expect(() => work.plan(true)).toThrow(/budget of this work is spent; only a person/)
    expect(work.total()).toEqual({ developer: 3, unblock: UNBLOCK_LIMIT })
  }, timeout)

  it('with the budgets spent, each Continue of a person grants exactly one developer turn and no unblock round', async () => {
    const work = await lineage(1)
    expect(work.first()).toEqual({ developer: 2, unblock: UNBLOCK_LIMIT, end: 'implementation-exhausted' })
    expect(() => work.plan(true)).toThrow(/implementationAttempts budget of this work is spent; only a person/)
    for (let granted = 1; granted <= 3; granted += 1) {
      const planned = work.plan(false)
      expect(planned.grant).toEqual({ counter: 'implementationAttempts', rounds: 1, limit: 1, by: 'person' })
      expect(await work.apply(planned)).toEqual({ developer: 1, unblock: 0, end: 'implementation-exhausted' })
      expect(work.total()).toEqual({ developer: 2 + granted, unblock: UNBLOCK_LIMIT })
      // A granted round never reopens the budget for Specrails.
      expect(() => work.plan(true)).toThrow(/only a person/)
    }
  }, timeout)
})
