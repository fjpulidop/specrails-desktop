import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { DELEGATED_STEP_ENDS, DELEGATED_STEP_ENVIRONMENT_RULE, DELEGATED_STEP_LOOP_ID, DELEGATED_STEP_ROLES, delegatedStepGraph } from './loop-delegated-step-recipe'

// A delegated step against the REAL Core engine, with deterministic local executors: the verifier only
// picks the checks, Core runs them on the host, and a check that fails because the machine lacks
// something is repaired by the step itself before it counts as a defect.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const coreMissing = !core || !existsSync(path.join(core, 'dist/agent-runtime/engine/runs.js'))
const timeout = process.platform === 'win32' ? 240_000 : 90_000
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const load = async <T>(relative: string): Promise<T> => await import(pathToFileURL(path.join(core!, 'dist', relative)).href) as T
function git(repository: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}
function write(file: string, content: string): void { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content) }

interface Turn { role: string; prompt: string }
type Reply = Record<string, unknown>
async function run(script: { plan: Reply; fixes?: Array<(tools: { machine: string; repository: string }) => Reply> }) {
  const { validatePipelineContext } = await load<{ validatePipelineContext(value: unknown): unknown }>('pipeline/pipeline-state.js')
  const { ExecutorRegistry } = await load<{ ExecutorRegistry: new () => { register(id: string, executor: unknown): unknown } }>('agent-runtime/executors.js')
  const { createRun } = await load<{ createRun(input: Record<string, unknown>): Promise<{ state: { status: string; scopes: Array<{ nodePath: string }>; $vars?: Record<string, unknown> }; completion?: { ok: boolean; reasons: string[]; endNodeId?: string } }> }>('agent-runtime/engine/runs.js')
  const { definitionVersion } = await load<{ definitionVersion(definition: unknown): string }>('agent-runtime/engine/canonical-json.js')
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'delegated step '))); roots.push(root)
  // `machine` stands for what lives outside the checkout: a tool the check needs and the machine may lack.
  const repository = path.join(root, 'repository'), backlog = path.join(root, 'backlog'), machine = path.join(root, 'machine')
  mkdirSync(repository); mkdirSync(backlog); mkdirSync(machine)
  git(repository, 'init', '-q')
  write(path.join(repository, 'src/report.cjs'), 'module.exports = () => "csv"\n')
  // The step's check: it needs the machine's tool, and says how to get it when it is missing.
  write(path.join(repository, 'check.cjs'), `const fs = require('fs'); if (!fs.existsSync(${JSON.stringify(path.join(machine, 'tool'))})) { console.error('Error: the tool is not installed. Run: install-tool'); process.exit(1) }\nif (require('./src/report.cjs')() !== 'csv') process.exit(1)\n`)
  git(repository, 'add', '-A'); git(repository, 'commit', '-qm', 'base')
  const base = git(repository, 'rev-parse', 'HEAD')
  const context = validatePipelineContext({ schemaVersion: 1, runId: 'delegated-step-run', backlogRoot: backlog, artifactRoot: repository, artifactRepositoryId: 'repo',
    repositories: [{ id: 'repo', name: 'Repo', path: repository, baseSha: base }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' }, specs: [{ id: 1, title: 'Add the export', description: 'A delegated step of a mission.' }] })
  const turns: Turn[] = []
  let fixes = 0
  const registry = new ExecutorRegistry()
  registry.register('fixture', { async execute(request: { role: string; prompt: string }) {
    turns.push({ role: request.role, prompt: request.prompt })
    const usage = { inputTokens: 1, outputTokens: 1, costUsd: null }
    if (request.prompt.includes('You choose how to verify it')) return { text: JSON.stringify(script.plan), usage }
    if (request.prompt.includes('The verification of this step failed')) return { text: JSON.stringify(script.fixes![fixes++]!({ machine, repository })), usage }
    return { text: JSON.stringify({ summary: 'Added the export.', files: ['src/report.cjs'], checks: [] }), usage }
  } })
  const graph = delegatedStepGraph({
    step: 'Add the export', brief: 'Add a CSV export.', role: 'builder', files: ['src/report.cjs'], verify: { kind: 'verifier' }, repositoryId: 'repo',
    instructions: { work: 'You implement one change.', check: 'You verify a change.' }, engines: { work: { provider: 'inherit' }, check: { provider: 'inherit' } },
    capabilities: { engineV2: 1, workflowDefinitions: 1, hostBlockers: 1 },
  })
  const roles = { [DELEGATED_STEP_ROLES.work]: { access: 'write' as const }, [DELEGATED_STEP_ROLES.check]: { access: 'read' as const } }
  const definition = compileLoopToDefinition(graph, { id: DELEGATED_STEP_LOOP_ID, title: 'Delegated step', provider: 'fixture', constants: {}, roles })
  const published = { ...definition, version: definitionVersion(definition) }
  const role = { provider: 'fixture' }
  // The step's two roles, as Desktop configures them at launch (the graph names them, the runtime configuration holds them).
  const config = { schemaVersion: 1, enabled: true, providers: [], agents: { architect: role, developer: role, reviewer: role }, verification: [],
    roles: { [DELEGATED_STEP_ROLES.work]: { provider: 'fixture', access: 'write', artifacts: 'none', prompt: 'You implement one change.' }, [DELEGATED_STEP_ROLES.check]: { provider: 'fixture', access: 'read', artifacts: 'none', prompt: 'You verify a change.' } } }
  const result = await createRun({ context, config, definition: published, registry })
  return { result, turns, path: result.state.scopes.map((scope) => scope.nodePath), machine, repository }
}
const CHECK = { summary: 'The export has one check.', verification: [{ repositoryId: 'repo', command: process.execPath, args: ['check.cjs'] }] }

it.skipIf(coreMissing)('Specrails runs the checks the verifier picked, and the step repairs its machine without spending its code fix', async () => {
  const actual = await run({
    plan: CHECK,
    fixes: [({ machine }) => { writeFileSync(path.join(machine, 'tool'), ''); return { summary: 'Installed the tool with install-tool.', files: [], checks: [], environment: true } }],
  })
  expect(actual.result.state.status, JSON.stringify(actual.result.completion)).toBe('succeeded')
  // The verifier chose and ran nothing; the engine ran the check, the step installed what it lacked, the engine ran it again.
  expect(actual.turns.map((turn) => turn.role)).toEqual([DELEGATED_STEP_ROLES.work, DELEGATED_STEP_ROLES.check, DELEGATED_STEP_ROLES.work])
  expect(actual.path).toEqual(expect.arrayContaining(['check-plan', 'plan-empty', 'check', 'check-findings', 'fix-budget', 'fix', 'fix-kind', 'count-environment', DELEGATED_STEP_ENDS.doneAfterFix]))
  expect(actual.path).not.toContain('fix-spent')
  const fix = actual.turns[2]!.prompt
  // The fixer is told the rule, and reads what the tool itself printed.
  expect(fix).toContain(DELEGATED_STEP_ENVIRONMENT_RULE)
  expect(fix).toContain('the tool is not installed. Run: install-tool')
}, timeout)

it.skipIf(coreMissing)('a defect is fixed in the code and counted as such; when the checks keep failing the step ends failed after its two rounds', async () => {
  const passes = await run({
    plan: CHECK,
    fixes: [
      ({ machine }) => { writeFileSync(path.join(machine, 'tool'), ''); return { summary: 'Installed the tool.', files: [], checks: [], environment: true } },
    ],
  })
  expect(passes.result.state.status).toBe('succeeded')
  // Nothing is ever repaired: an environment round, then a code round, then no round is left.
  const fails = await run({
    plan: CHECK,
    fixes: [
      () => ({ summary: 'Tried to install the tool.', files: [], checks: [], environment: true }),
      // A real change to the code (a candidate verified three times unchanged is stopped by the engine itself), which does not make the check pass.
      ({ repository }) => { writeFileSync(path.join(repository, 'src/report.cjs'), 'module.exports = () => "csv" // again\n'); return { summary: 'Changed the export.', files: ['src/report.cjs'], checks: [] } },
    ],
  })
  expect(fails.result.state.status).not.toBe('succeeded')
  expect(fails.turns.filter((turn) => turn.prompt.includes('The verification of this step failed'))).toHaveLength(2)
  expect(fails.path).toEqual(expect.arrayContaining(['count-environment', 'fix-spent', DELEGATED_STEP_ENDS.verificationFailed]))
}, timeout * 2)

it.skipIf(coreMissing)('a step nothing can check by a command reports what it did instead of failing', async () => {
  const actual = await run({ plan: { summary: 'Only a note changed: nothing to run.', verification: [] } })
  expect(actual.result.state.status, JSON.stringify(actual.result.completion)).toBe('succeeded')
  expect(actual.path).toEqual(expect.arrayContaining(['check-plan', 'plan-empty', DELEGATED_STEP_ENDS.reported]))
  expect(actual.path).not.toContain('check')
}, timeout)
