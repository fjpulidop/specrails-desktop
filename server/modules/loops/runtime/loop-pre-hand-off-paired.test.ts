import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { DELEGATED_STEP_ENVIRONMENT_RULE } from './loop-delegated-step-recipe'
import { PRE_HAND_OFF_ENDS, PRE_HAND_OFF_LOOP_ID, PRE_HAND_OFF_REPAIR_ROLE, preHandOffGraph } from './loop-spec-sync-recipe'

// A pre-hand-off against the REAL Core engine: a check that fails because the machine lacks something
// is repaired by the pre-hand-off itself (nobody is watching: the person started it from the pill, or
// it is a checkpoint) and run again; a check that fails for the code is reported as it always was.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const coreMissing = !core || !existsSync(path.join(core, 'dist/agent-runtime/engine/runs.js'))
const timeout = process.platform === 'win32' ? 240_000 : 90_000
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const load = async <T>(relative: string): Promise<T> => await import(pathToFileURL(path.join(core!, 'dist', relative)).href) as T
function git(repository: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

async function run(options: { broken?: boolean; repair?: (machine: string) => Record<string, unknown> }) {
  const { validatePipelineContext } = await load<{ validatePipelineContext(value: unknown): unknown }>('pipeline/pipeline-state.js')
  const { ExecutorRegistry } = await load<{ ExecutorRegistry: new () => { register(id: string, executor: unknown): unknown } }>('agent-runtime/executors.js')
  const { createRun } = await load<{ createRun(input: Record<string, unknown>): Promise<{ state: { status: string; scopes: Array<{ nodePath: string; output?: unknown }> } }> }>('agent-runtime/engine/runs.js')
  const { definitionVersion } = await load<{ definitionVersion(definition: unknown): string }>('agent-runtime/engine/canonical-json.js')
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'pre hand off '))); roots.push(root)
  // `machine` stands for what lives outside the checkout: a tool the check needs and the machine may lack.
  const repository = path.join(root, 'repository'), backlog = path.join(root, 'backlog'), machine = path.join(root, 'machine')
  mkdirSync(repository); mkdirSync(backlog); mkdirSync(machine)
  git(repository, 'init', '-q')
  // The check says what it lacks the way real tools do (a missing module), or fails for the code.
  writeFileSync(path.join(repository, 'check.cjs'), options.broken
    ? 'console.error("AssertionError: expected 2 to equal 3"); process.exit(1)\n'
    : `if (!require('fs').existsSync(${JSON.stringify(path.join(machine, 'tool'))})) { console.error("ModuleNotFoundError: No module named 'tool'"); process.exit(1) }\n`)
  git(repository, 'add', '-A'); git(repository, 'commit', '-qm', 'base')
  const base = git(repository, 'rev-parse', 'HEAD')
  const context = validatePipelineContext({ schemaVersion: 1, runId: 'pre-hand-off-run', backlogRoot: backlog, artifactRoot: repository, artifactRepositoryId: 'repo',
    repositories: [{ id: 'repo', name: 'Repo', path: repository, baseSha: base }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' },
    specs: [{ id: 1, title: 'Work of an Intent', description: 'What the session built.' }] })
  const prompts: string[] = []
  const registry = new ExecutorRegistry()
  registry.register('fixture', { async execute(request: { role: string; prompt: string }) {
    prompts.push(request.prompt)
    return { text: JSON.stringify(options.repair ? options.repair(machine) : { installed: [], summary: 'Nothing to install.' }), usage: { inputTokens: 1, outputTokens: 1, costUsd: null } }
  } })
  const capabilities = { engineV2: 1, workflowDefinitions: 1, hostBlockers: 1, environmentRepairSignal: 1 }
  const graph = preHandOffGraph({ engine: { provider: 'inherit' }, derive: false, capabilities })
  const definition = compileLoopToDefinition(graph, { id: PRE_HAND_OFF_LOOP_ID, title: 'Pre-hand-off check', provider: 'fixture', constants: {}, roles: { [PRE_HAND_OFF_REPAIR_ROLE]: { access: 'write' } } })
  const role = { provider: 'fixture' }
  const config = { schemaVersion: 1, enabled: true, providers: [], agents: { architect: role, developer: role, reviewer: role }, verification: [{ repositoryId: 'repo', command: process.execPath, args: ['check.cjs'] }],
    roles: { [PRE_HAND_OFF_REPAIR_ROLE]: { provider: 'fixture', access: 'write', artifacts: 'none', prompt: 'You repair the machine.' } } }
  const result = await createRun({ context, config, definition: { ...definition, version: definitionVersion(definition) }, registry })
  return { result, prompts, path: result.state.scopes.map((item) => item.nodePath) }
}

it.skipIf(coreMissing)('a check that lacks something on this machine is repaired by the pre-hand-off and passes', async () => {
  const actual = await run({ repair: (machine) => { writeFileSync(path.join(machine, 'tool'), ''); return { installed: ['tool (install-tool)'], summary: 'Installed the tool.' } } })
  expect(actual.result.state.status).toBe('succeeded')
  expect(actual.path).toEqual(expect.arrayContaining(['check', 'environment-gate', 'environment-repair', 'environment-count', PRE_HAND_OFF_ENDS.ready]))
  expect(actual.path).not.toContain(PRE_HAND_OFF_ENDS.failed)
  // One turn, told the rule and shown what the check printed.
  expect(actual.prompts).toHaveLength(1)
  expect(actual.prompts[0]).toContain(DELEGATED_STEP_ENVIRONMENT_RULE)
  expect(actual.prompts[0]).toContain("No module named 'tool'")
}, timeout)

it.skipIf(coreMissing)('a repair that mends nothing leaves the verdict failed after one try, and a failure of the code asks for no repair at all', async () => {
  const unmended = await run({})
  expect(unmended.result.state.status).toBe('succeeded')
  expect(unmended.prompts).toHaveLength(1)
  expect(unmended.path).toEqual(expect.arrayContaining(['environment-repair', PRE_HAND_OFF_ENDS.failed]))
  const code = await run({ broken: true })
  expect(code.prompts).toHaveLength(0)
  expect(code.path).toEqual(expect.arrayContaining(['environment-gate', PRE_HAND_OFF_ENDS.failed]))
  expect(code.path).not.toContain('environment-repair')
}, timeout * 2)
