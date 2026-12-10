import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import type { DefinitionRunProbe } from './loop-definition-recovery'
import { CORE_NODE_KINDS } from './loop-graph'
import { deliveryVerificationCut } from '../../delivery/runtime/delivery-verification-cut'
import { FLOW_SUMMARY_FILE, flowSpecFeatures, flowSpecGraph, type FlowSpecOptions } from './loop-flow-spec-recipe'

// An Intent → Spec hand-off that archived on a carried receipt, refreshed on a base that moved, on
// the REAL Core engine (SPECRAILS_CORE_SOURCE_DIR) with deterministic executors: the fork Desktop
// asks for really runs the suite. The Implement recipe's half is loop-carried-refresh-paired.test.ts.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const capabilities: Record<string, number> = core && existsSync(cli)
  ? (JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { capabilities: Record<string, number> }).capabilities
  : {}
if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')
const features = flowSpecFeatures(capabilities)
const notPhase1 = !(features.typedEnds && features.decisions && features.environmentBranch && features.trace && features.carry)
const timeout = process.platform === 'win32' ? 240_000 : 120_000
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const load = async <T>(relative: string): Promise<T> => await import(pathToFileURL(path.join(core!, 'dist', relative)).href) as T
const git = (repository: string, ...args: string[]): string => execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
const write = (file: string, content: string): void => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content) }

interface Interrupt { id: string; kind: string; nodePath?: string; request?: Record<string, unknown> }
interface RunResult { state: { status: string; pendingInterrupts?: Interrupt[]; scopes: NonNullable<DefinitionRunProbe['scopes']> }; completion?: { ok: boolean; verified?: boolean; reasons: string[]; evidenceFlags?: string[]; stopCode?: string } }
interface Verdict { approved: boolean; issues: string[]; unrequested: string[] }

/** An Intent worktree: a base commit, then the Intent's work (code, its tagged test and, optionally, a check script that cannot launch). */
async function scenario(input: { review: (prompt: string, turn: number) => Verdict; brokenProposal?: boolean; options?: FlowSpecOptions }) {
  const { validatePipelineContext, pipelineStateDirectory } = await load<{ validatePipelineContext(value: unknown): unknown; pipelineStateDirectory(context: unknown): string }>('pipeline/pipeline-state.js')
  const { ExecutorRegistry } = await load<{ ExecutorRegistry: new () => { register(id: string, executor: unknown): unknown } }>('agent-runtime/executors.js')
  const { OpenSpecTools } = await load<{ OpenSpecTools: new (binding: unknown) => { execute(input: Record<string, unknown>): Promise<unknown> } }>('agent-runtime/openspec.js')
  const runs = await load<{ createRun(input: Record<string, unknown>): Promise<RunResult>; resumeRun(directory: string, options: Record<string, unknown>): Promise<RunResult>; definitionRunDirectory(context: unknown): string }>('agent-runtime/engine/runs.js')
  const { definitionVersion } = await load<{ definitionVersion(definition: unknown): string }>('agent-runtime/engine/canonical-json.js')
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'flow phase1 '))); roots.push(root)
  const repository = path.join(root, 'repository'), backlog = path.join(root, 'backlog')
  mkdirSync(repository); mkdirSync(backlog)
  git(repository, 'init', '-q')
  write(path.join(repository, 'src/rules.cjs'), 'module.exports = { categories: 11 }\n')
  git(repository, 'add', '-A'); git(repository, 'commit', '-qm', 'base')
  const base = git(repository, 'rev-parse', 'HEAD')
  write(path.join(repository, 'src/rules.cjs'), 'module.exports = { categories: 12 }\n')
  write(path.join(repository, 'src/rules.test.cjs'), '// spec: generala-match/twelve-categories\nconst r = require("./rules.cjs"); if (r.categories !== 12) process.exit(1)\n')
  // A check that cannot launch here: what a missing toolchain prints, and its exit code.
  if (input.brokenProposal) write(path.join(repository, 'scripts/smoke.cjs'), 'console.error("sh: 1: surface-toolchain: command not found"); process.exit(127)\n')
  git(repository, 'add', '-A'); git(repository, 'commit', '-qm', 'intent work')
  const files = ['src/rules.cjs', 'src/rules.test.cjs', ...(input.brokenProposal ? ['scripts/smoke.cjs'] : [])]
  const context = validatePipelineContext({ schemaVersion: 1, runId: 'flow-phase1-run', backlogRoot: backlog, artifactRoot: repository, artifactRepositoryId: 'repo',
    repositories: [{ id: 'repo', name: 'Repo', path: repository, baseSha: base }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' },
    specs: [{ id: 11, title: 'Twelve categories', description: 'Each player has twelve categories.' }] })
  write(path.join(pipelineStateDirectory(context), FLOW_SUMMARY_FILE), 'The person asked for twelve categories.\n')
  const requests: Array<{ role: string; prompt: string }> = []
  const registry = new ExecutorRegistry()
  registry.register('fixture', { async execute(request: { role: string; prompt: string; openspec?: unknown }) {
    requests.push({ role: request.role, prompt: request.prompt })
    const usage = { inputTokens: 1, outputTokens: 1, costUsd: null }
    if (request.role === 'reviewer') return { text: JSON.stringify({ summary: 'Reviewed', score: 90, followUps: [], ...input.review(request.prompt, requests.filter(previous => previous.role === 'reviewer').length) }), usage }
    if (request.role === 'developer') return { text: JSON.stringify({ summary: 'Every requirement already has a tagged test.', incomplete: [] }), usage }
    const tools = new OpenSpecTools(request.openspec)
    await tools.execute({ action: 'load_skill' })
    await tools.execute({ action: 'new' })
    const artifacts: Array<[string, string, string]> = [
      ['proposal', 'proposal.md', '## Why\nThe person asked for twelve categories.\n## What Changes\nTwelve categories.\n## Capabilities\n### New Capabilities\n- generala-match: twelve categories.\n## Impact\nRules.\n'],
      ['design', 'design.md', '## Context\nDerived from the diff.\n## Blast radius\n' + files.map(file => `- \`${file}\`: changed in the Intent`).join('\n') + '\n## Rejected alternatives\nNone recorded.\n## Non-Goals\n- None.\n## Assumptions\n- None.\n'],
      ['specs', 'specs/generala-match/spec.md', '## ADDED Requirements\n### Requirement: Twelve categories\nEach player SHALL have twelve categories.\n#### Scenario: Count\n- **WHEN** a match starts\n- **THEN** there are twelve categories\n'],
      ['tasks', 'tasks.md', '- [x] 1. Twelve categories\n  - Evidence: src/rules.cjs, src/rules.test.cjs\n' + (input.brokenProposal ? '- [x] 2. Smoke script\n  - Evidence: scripts/smoke.cjs\n' : '')],
    ]
    for (const [artifact, file, content] of artifacts) {
      await tools.execute({ action: 'instructions', artifact })
      await tools.execute({ action: 'write_artifact', path: file, content })
    }
    // Without a configured check the proposal is the plan; with one, the deriver adds the repository's own script.
    const verification = input.brokenProposal ? [{ repositoryId: 'repo', command: 'node', args: ['scripts/smoke.cjs'] }] : [{ repositoryId: 'repo', command: process.execPath, args: ['src/rules.test.cjs'] }]
    return { text: JSON.stringify({ confidence: 'high', verification }), usage }
  } })
  const roles = { deriver: { access: 'read' as const }, developer: { access: 'write' as const }, reviewer: { access: 'read' as const } }
  const definition = compileLoopToDefinition(flowSpecGraph(capabilities, input.options), { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'fixture', constants: {}, roles, changeId: 'twelve-categories' })
  const role = { provider: 'fixture' }
  const config = { schemaVersion: 1, enabled: true, providers: [], agents: { architect: role, developer: role, reviewer: role },
    verification: input.brokenProposal ? [{ repositoryId: 'repo', command: process.execPath, args: ['src/rules.test.cjs'] }] : [] }
  const directory = runs.definitionRunDirectory(context)
  const first = await runs.createRun({ context, config, definition: { ...definition, version: definitionVersion(definition) }, registry, change: 'twelve-categories' })
  // The compact state carries no outputs; Desktop's own probe reads the full one.
  const { statusRun } = await load<{ statusRun(directory: string, compact: boolean): Promise<{ state: RunResult['state'] }> }>('agent-runtime/engine/run-status.js')
  const scopes = (await statusRun(directory, false)).state.scopes
  const { forkRun } = await load<{ forkRun(directory: string, options: Record<string, unknown>): Promise<{ directory: string }> }>('agent-runtime/engine/fork.js')
  const fork = async (runId: string, cut: object): Promise<RunResult> => runs.resumeRun((await forkRun(directory, { ...cut, runId, registry })).directory, { registry })
  return { first, scopes, requests, repository, fork }
}


it.skipIf(notPhase1).each([true, false])('verifies the refreshed hand-off that carried its receipt across the archive (the merged tree passes: %s)', async passes => {
  const actual = await scenario({ review: () => ({ approved: true, issues: [], unrequested: [] }), options: { carryReceipt: 'trusted' } })
  expect(actual.first.state.status, JSON.stringify(actual.first.completion)).toBe('succeeded')
  expect(actual.first.completion).toMatchObject({ ok: true, verified: true, evidenceFlags: ['carried_receipt'] })
  expect(actual.first.state.scopes.some(scope => scope.nodePath === 'verify')).toBe(false)
  const cut = deliveryVerificationCut('factory:flow-spec', actual.scopes)
  expect(cut).toMatchObject({ fromNodePath: 'archive-carried', state: { $outputs: { archive: { archived: true, carried: false } } } })
  // The merged base: the same rule kept, or broken by work the hand-off never saw.
  write(path.join(actual.repository, 'src/rules.cjs'), passes ? '// merged base\nmodule.exports = { categories: 12 }\n' : 'module.exports = { categories: 10 }\n')
  const requests = actual.requests.length
  const refreshed = await actual.fork('flow-refreshed', cut!)
  expect(refreshed.state.scopes.map(scope => scope.nodePath)).toContain('verify')
  expect(refreshed.completion, JSON.stringify(refreshed)).toMatchObject({ ok: passes, verified: passes })
  expect(refreshed.completion!.evidenceFlags ?? []).not.toContain('carried_receipt')
  // No model turn was spent on it.
  expect(actual.requests).toHaveLength(requests)
}, timeout)
