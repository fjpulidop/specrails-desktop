import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { RUN_PORT_ENV_KEYS, runPortArea, runPortEnv, type RunPortLease } from '../../terminals/domain/run-ports'
import { compileLoopToDefinition } from './loop-definition'
import type { LoopGraph } from './loop-graph'
import { configurableImplementGraph, supportsBaselineFirst } from './loop-implement-recipe'

// The baseline of the Implement recipe on the REAL Core engine (SPECRAILS_CORE_SOURCE_DIR), run the way
// Desktop runs two tickets of one project: two worktrees of the same commit, each with its own port
// block in the environment (`runPortEnv`, what every process of a run receives), and one project store
// behind both (`<project>/.specrails`). The second run must find the first one's baseline: a port lease
// or a checkout path in the cache key makes every Desktop run a miss, and the suite then runs on
// unchanged code before every plan. Skipped for a Core without the baseline mode.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const capabilities: Record<string, number> = core && existsSync(cli)
  ? (JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { capabilities: Record<string, number> }).capabilities
  : {}
const baselineFirst = supportsBaselineFirst(capabilities)
const PORT_AREA = runPortArea()
const timeout = process.platform === 'win32' ? 240_000 : 120_000
const roots: string[] = []
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const load = async <T>(relative: string): Promise<T> => await import(pathToFileURL(path.join(core!, 'dist', relative)).href) as T
const git = (repository: string, ...args: string[]): string => execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()

interface Scope { nodePath: string; status?: string; output?: Record<string, unknown> }
interface RunResult { state: { status: string; scopes: Scope[] }; completion?: { ok: boolean; reasons: string[] } }

/**
 * The recipe's own baseline node (its params exactly as the recipe compiles them for this Core),
 * alone in a graph: start → baseline → end. Nothing else of the recipe is needed to read the cache.
 */
function baselineGraph(): LoopGraph {
  // The measuring mode: with `verificationBaselineCached` the recipe only restates a stored baseline.
  const recipe = configurableImplementGraph({ ...capabilities, verificationBaselineCached: 0 })
  const baseline = recipe.nodes.find(node => node.id === 'baseline')!
  expect(baseline.data?.params).toMatchObject({ commands: 'configured', baseline: true })
  // A baseline certifies nothing (it never installs a verified candidate), so the end that follows it does not ask for one.
  const end = (id: string, outcome: 'success' | 'failure') => ({ id, type: 'end' as const, position: { x: 0, y: 0 }, data: { outcome, ...(outcome === 'success' ? { requiresVerified: false } : {}) } })
  const outcomes = recipe.edges.filter(edge => edge.source === 'baseline').map(edge => String(edge.label))
  return {
    nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }, baseline, end('measured', 'success'), end('not-measured', 'failure')],
    edges: [{ id: 'e-start', source: 'start', target: 'baseline' }, ...outcomes.map(outcome => ({ id: `e-baseline-${outcome}`, source: 'baseline', target: outcome === 'pass' || outcome === 'fail' ? 'measured' : 'not-measured', label: outcome }))],
    config: { maxIterations: 2, maxTransitions: 10, timeoutMinutes: 0, aiStepTimeoutMinutes: 0, change: 'new', journal: 'ledger-only', deliveryRequiresVerified: false },
  } as LoopGraph
}

/** The project and its runs: the main checkout holds the project store; every run works in its own worktree of it. */
async function project() {
  const { validatePipelineContext } = await load<{ validatePipelineContext(value: unknown): unknown }>('pipeline/pipeline-state.js')
  const { ExecutorRegistry } = await load<{ ExecutorRegistry: new () => { register(id: string, executor: unknown): unknown } }>('agent-runtime/executors.js')
  const runs = await load<{ createRun(input: Record<string, unknown>): Promise<RunResult>; definitionRunDirectory(context: unknown): string }>('agent-runtime/engine/runs.js')
  const { statusRun } = await load<{ statusRun(directory: string, compact: boolean): Promise<{ state: RunResult['state'] }> }>('agent-runtime/engine/run-status.js')
  const { definitionVersion } = await load<{ definitionVersion(definition: unknown): string }>('agent-runtime/engine/canonical-json.js')

  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'baseline cache '))); roots.push(root)
  const checkout = path.join(root, 'project'), executions = path.join(root, 'executions.log')
  mkdirSync(checkout)
  git(checkout, 'init', '-q')
  writeFileSync(path.join(checkout, 'code.cjs'), 'module.exports = 2\n')
  // The configured check leaves a line every time it really executes, with the port block it was given.
  writeFileSync(path.join(checkout, 'check.cjs'), 'if (require("./code.cjs") !== 2) process.exit(9)\nrequire("node:fs").appendFileSync(process.argv[2], `${process.env.SPECRAILS_RUN_PORT}\\n`)\n')
  writeFileSync(path.join(checkout, '.gitignore'), '.specrails/\n')
  git(checkout, 'add', '-A'); git(checkout, 'commit', '-qm', 'base')
  const worktree = (name: string): string => { const target = path.join(root, 'worktrees', name); git(checkout, 'worktree', 'add', '-q', '--detach', target, 'HEAD'); return realpathSync(target) }
  const config = { schemaVersion: 1, enabled: true, providers: [], agents: { architect: { provider: 'fixture' }, developer: { provider: 'fixture' }, reviewer: { provider: 'fixture' } },
    verification: [{ repositoryId: 'repo', command: process.execPath, args: ['check.cjs', executions] }] }
  const definition = compileLoopToDefinition(baselineGraph(), { id: 'baseline-cache', title: 'Baseline cache', provider: 'fixture', constants: {}, roles: {}, repositoryCount: 1, changeId: 'baseline-cache' })
  // No role turn runs before or inside a baseline: a provider call here would be a defect.
  const providerCalls: string[] = []
  const registry = () => { const created = new ExecutorRegistry(); created.register('fixture', { async execute(request: { role: string }) { providerCalls.push(request.role); throw new Error('The baseline must not call a provider') } }); return created }
  const portOf = (block: number): number => PORT_AREA.base + block * PORT_AREA.blockSize

  /** One run as Desktop launches it: its own worktree, its own run id, its own leased port block in the environment. */
  const run = async (runId: string, block: number, directory: string): Promise<Record<string, unknown>> => {
    const lease: RunPortLease = { worktreePath: directory, block, start: portOf(block), end: portOf(block) + PORT_AREA.blockSize - 1, leasedAt: 0 }
    vi.unstubAllEnvs()
    for (const key of ['PORT', ...RUN_PORT_ENV_KEYS]) vi.stubEnv(key, '')
    // Exactly the variables Desktop adds to a run's processes, PORT included (no PORT of the machine's own is set here).
    const leased = runPortEnv(lease, { ...process.env, PORT: undefined })
    expect(Object.keys(leased).sort()).toEqual(['PORT', ...RUN_PORT_ENV_KEYS].sort())
    for (const [key, value] of Object.entries(leased)) vi.stubEnv(key, value)
    const context = validatePipelineContext({ schemaVersion: 1, runId, backlogRoot: checkout, artifactRoot: directory, artifactRepositoryId: 'repo',
      repositories: [{ id: 'repo', name: 'Repo', path: directory }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' },
      specs: [{ id: 1, title: 'Anything', description: 'The baseline runs before any plan.' }] })
    const result = await runs.createRun({ context, config, definition: { ...definition, version: definitionVersion(definition) }, registry: registry(), change: 'baseline-cache' })
    expect(result.state.status, JSON.stringify(result.completion)).toBe('succeeded')
    const output = (await statusRun(runs.definitionRunDirectory(context), false)).state.scopes.find(scope => scope.nodePath === 'baseline')?.output
    expect(output, 'the baseline node committed no output').toBeDefined()
    return output!
  }
  const executed = (): string[] => existsSync(executions) ? readFileSync(executions, 'utf8').trim().split('\n').filter(Boolean) : []
  return { run, worktree, executed, providerCalls, portOf }
}

it.skipIf(!baselineFirst)('a run measures the unchanged code in its own worktree with its own port block, calls no provider, and keeps the result in the project store', async () => {
  const p = await project()
  const ticket = p.worktree('ticket-1')
  const first = await p.run('baseline-first-run', 3, ticket)
  expect(first).toMatchObject({ valid: true, baseline: true, baselineCache: 'stored', baselineFacts: { status: 'green', source: 'executed' } })
  const ranOnce = p.executed()
  expect(ranOnce.length).toBeGreaterThan(0)
  // The check really saw the first run's port block.
  expect(new Set(ranOnce)).toEqual(new Set([String(p.portOf(3))]))
  // Another run in the same worktree, under another run id and another port block: the stored facts
  // are stated again and no check runs. Neither the lease nor the run's own locations are in the key.
  const again = await p.run('baseline-second-run', 9, ticket)
  expect(again).toMatchObject({ valid: true, baseline: true, baselineCache: 'hit', baselineFacts: { status: 'green', source: 'cache' } })
  expect(again.baselineNote).toBe(first.baselineNote)
  expect(p.executed()).toEqual(ranOnce)
  // The cache is about the unchanged code: a worktree on another commit is measured, never served a stale result.
  const changed = p.worktree('ticket-3')
  writeFileSync(path.join(changed, 'extra.cjs'), 'module.exports = 3\n')
  git(changed, 'add', '-A'); git(changed, 'commit', '-qm', 'another base')
  const third = await p.run('baseline-third-run', 5, changed)
  expect(third).toMatchObject({ baselineCache: 'stored', baselineFacts: { source: 'executed' } })
  expect(p.executed().length).toBeGreaterThan(ranOnce.length)
  expect(p.providerCalls).toEqual([])
}, timeout)

// Two worktrees of the same commit share one baseline. Core keys the baseline on a path-free digest
// of what the checks read (`baselineInputIdentity`: every repository's id, commit, candidate files and
// git-ignored local files; both worktrees here are fresh, so they hold the same ones),
// so neither the checkout path nor the port lease of a run is part of it. Desktop gives every run its
// own worktree: without this the next ticket of a project would run the suite again on unchanged code.
it.skipIf(!baselineFirst)('the second run of a project finds the baseline the first one measured: another worktree of the same commit, another port block', async () => {
  const p = await project()
  const first = await p.run('baseline-ticket-one', 3, p.worktree('ticket-1'))
  expect(first).toMatchObject({ valid: true, baseline: true, baselineCache: 'stored', baselineFacts: { status: 'green', source: 'executed' } })
  const ranOnce = p.executed()
  expect(ranOnce.length).toBeGreaterThan(0)
  expect(new Set(ranOnce)).toEqual(new Set([String(p.portOf(3))]))
  const second = await p.run('baseline-ticket-two', 7, p.worktree('ticket-2'))
  expect(second).toMatchObject({ valid: true, baseline: true, baselineCache: 'hit', baselineFacts: { status: 'green', source: 'cache' } })
  // No check ran for the second ticket: nothing was executed with its port block.
  expect(p.executed()).toEqual(ranOnce)
  expect(p.providerCalls).toEqual([])
}, timeout)
