import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFrozenRuntimeHost, runAgentRuntimeControl, runAgentRuntimeInvocation } from '../../agent-runtime/runtime/agent-runtime-bridge'
import { resetCoreAgentRuntimeApiCache } from '../../agent-runtime/runtime/agent-runtime-loader'
import { deliveryVerificationCut, type DeliveryVerificationCut } from '../../delivery/runtime/delivery-verification-cut'
import { compileLoopToDefinition } from './loop-definition'
import type { DefinitionRunProbe } from './loop-definition-recovery'
import { CORE_NODE_KINDS } from './loop-graph'
import { configurableImplementGraph } from './loop-implement-recipe'

// A run that archived on a carried receipt, then a base merged into its worktree: the refresh forks
// the REAL Core run (SPECRAILS_CORE_SOURCE_DIR) at the cut Desktop computes, and the host's suite
// really runs on the merged candidate.
vi.mock('../../../core-node-runtime', () => ({ resolveCoreNodeRuntime: () => process.execPath }))
vi.mock('../../agent-runtime/runtime/agent-runtime-package', async importOriginal => {
  const original = await importOriginal<typeof import('../../agent-runtime/runtime/agent-runtime-package')>()
  return { ...original,
    prepareRetainedAgentRuntime: async () => {},
    retainAgentRuntime: (retained: string) => retained,
    resolveRetainedAgentRuntime: async () => path.join(core!, 'dist/agent-runtime/cli.js'),
  }
})

const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const advertised: Record<string, number> = core && existsSync(cli)
  ? (JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { capabilities: Record<string, number> }).capabilities
  : {}
const phase1 = ['verificationBaseline', 'verificationFlakyConfirm', 'requirementTrace', 'receiptCarry', 'endStopCode', 'nodeRetryCodes', 'questionOptions'].every(name => advertised[name] === 1)

type Event = Record<string, any>
let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'carried refresh ')))
  vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'))
  if (core) vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', path.join(core, 'dist/agent-runtime/index.js'))
  resetCoreAgentRuntimeApiCache()
  if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })

async function carriedRun() {
  const repository = path.join(root, 'repo'), backlog = path.join(root, 'backlog'), runs = path.join(root, 'suite-runs')
  mkdirSync(repository); mkdirSync(backlog)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repository, encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(path.join(repository, 'code.cjs'), 'module.exports = 1\n')
  git('add', '.'); git('commit', '-qm', 'baseline')
  const runtime = path.join(backlog, '.specrails/pipeline/carried'); mkdirSync(runtime, { recursive: true })
  const contextPath = path.join(runtime, 'desktop-context.json'), configPath = path.join(root, 'config.json')
  const specs = [{ id: 1, title: 'Return two', description: 'code.cjs returns two', repositoryIds: ['repo'], acceptanceCriteria: ['Function returns 2'] }]
  writeFileSync(contextPath, JSON.stringify({ schemaVersion: 1, runId: 'carried', backlogRoot: backlog, artifactRoot: repository, artifactRepositoryId: 'repo', repositories: [{ id: 'repo', name: 'Repo', path: repository }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' }, specs }))
  // The suite records each execution outside the repository: what "really ran" means here.
  writeFileSync(configPath, JSON.stringify({ schemaVersion: 1, enabled: true, providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }],
    agents: { architect: { provider: 'claude' }, developer: { provider: 'claude' }, reviewer: { provider: 'claude' } },
    verification: [{ repositoryId: 'repo', command: process.execPath, args: ['-e', `require("node:fs").appendFileSync(${JSON.stringify(runs)},"run\\n");if(require("./code.cjs")!==2)process.exit(9);console.log("actual value verified")`] }] }))
  const graph = configurableImplementGraph(advertised, { carryReceipt: 'trusted' })
  const events: Event[] = []
  const env = { ...process.env, SPECRAILS_GIT_AUTO: 'false', SPECRAILS_FACTORY_CORE: core, SPECRAILS_FACTORY_CALLS: path.join(root, 'calls.jsonl'), SPECRAILS_FACTORY_STALL: '0', SPECRAILS_FACTORY_BLOCK: '', SPECRAILS_FACTORY_ADDENDA: '[]',
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(process.cwd(), 'server/modules/loops/runtime/__fixtures__/factory-executor-preload.mjs')).href}` }
  const result = await runAgentRuntimeInvocation({ contextPath, cwd: repository, env, engineVersion: 2, configPath, change: 'paired-change', loopConfig: graph.config.agents!, timeoutMs: 150_000,
    onRuntimeEvent: (event: Event) => { events.push(event) },
    prepareDefinition: config => compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, spec: specs[0], roles: config.roles, loopAgents: config, repositoryCount: 1, changeId: 'paired-change' }) })
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'succeeded', completion: { ok: true, verified: true, evidenceFlags: expect.arrayContaining(['carried_receipt']) } })
  // The launcher pins the retained package next to the frozen context.
  writeFileSync(path.join(runtime, 'desktop-runtime-package.json'), '{}\n')
  const status = JSON.parse(execFileSync(process.execPath, [cli, 'status', '--context', contextPath], { cwd: repository, env: process.env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })) as { state: { scopes: NonNullable<DefinitionRunProbe['scopes']> } }
  const suiteRuns = () => readFileSync(runs, 'utf8').trim().split('\n').length
  const refresh = async (cut: DeliveryVerificationCut, childRunId: string) => {
    const child = await runAgentRuntimeControl({ kind: 'fork', runId: 'carried', childRunId, contextPath, cwd: repository, env, ...cut })
    const steps: string[] = []
    const host = readFrozenRuntimeHost(child.contextPath, env, childRunId)
    const outcome = await runAgentRuntimeInvocation({ ...host, contextPath: child.contextPath, engineVersion: 2, resume: true, timeoutMs: 120_000,
      onRuntimeEvent: (event: Event) => { if (event.type === 'workflow-event' && event.event.type === 'step_started' && event.event.runId === childRunId) steps.push(event.event.nodePath as string) } })
    return { outcome, steps }
  }
  return { repository, git, scopes: status.state.scopes, suiteRuns, refresh }
}

it.skipIf(!phase1).each([true, false])('really runs the suite on the refreshed candidate of a run that skipped it after the archive (the merged tree passes: %s)', async passes => {
  const run = await carriedRun()
  expect(run.scopes.some(scope => scope.nodePath === 'verify-archive')).toBe(false)
  const cut = deliveryVerificationCut('factory:implement', run.scopes)
  expect(cut).toMatchObject({ fromNodePath: 'archive-carried', scopeId: 'root', visit: 1, state: { $outputs: { archive: { archived: true, carried: false } } } })
  run.git('add', '-A'); run.git('commit', '-qm', 'Delivery')
  // The base merged in: the tree is no longer the one the receipt covered.
  writeFileSync(path.join(run.repository, 'code.cjs'), passes ? '// merged base\nmodule.exports = 2\n' : 'module.exports = 5\n')
  run.git('commit', '-qam', 'Merge the base')
  const before = run.suiteRuns()
  const { outcome } = await run.refresh(cut!, 'refreshed')
  expect(run.suiteRuns(), JSON.stringify(outcome).slice(0, 3000)).toBeGreaterThan(before)
  expect(outcome, JSON.stringify(outcome).slice(0, 3000)).toMatchObject({ runtimeStatus: passes ? 'succeeded' : 'failed', completion: { ok: passes, verified: passes } })
  // The delivery stands on its own receipt now, never on the carried one.
  expect((outcome.completion as { evidenceFlags?: string[] }).evidenceFlags ?? []).not.toContain('carried_receipt')
}, 300_000)

it.skipIf(!phase1)('runs the suite even when the tree is the carried one, and never certifies a changed tree without it', async () => {
  const run = await carriedRun()
  const cut = deliveryVerificationCut('factory:implement', run.scopes)!
  run.git('add', '-A'); run.git('commit', '-qm', 'Delivery')
  const first = run.suiteRuns()
  const same = await run.refresh(cut, 'same-tree')
  expect(run.suiteRuns()).toBeGreaterThan(first)
  expect(same.outcome, JSON.stringify(same.outcome).slice(0, 3000)).toMatchObject({ runtimeStatus: 'succeeded', completion: { verified: true } })
  // A fork that kept the archive's `carried: true` takes the carry's route; Core refuses it on another tree.
  writeFileSync(path.join(run.repository, 'code.cjs'), 'module.exports = 5\n')
  run.git('commit', '-qam', 'Merge the base')
  const before = run.suiteRuns()
  const naive = await run.refresh({ fromNodePath: cut.fromNodePath, scopeId: 'root', visit: cut.visit }, 'naive')
  expect(run.suiteRuns()).toBe(before)
  expect(naive.outcome).toMatchObject({ failed: true, completion: { ok: false, verified: false } })
}, 300_000)
