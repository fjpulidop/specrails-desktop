import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { CORE_NODE_KINDS } from './loop-graph'
import { FLOW_QUESTIONS, FLOW_SUMMARY_FILE, FLOW_UNREQUESTED_PREFIX, flowSpecFeatures, flowSpecGraph, type FlowSpecOptions } from './loop-flow-spec-recipe'

// The phase-1 Intent → Spec recipe on the REAL Core engine (SPECRAILS_CORE_SOURCE_DIR), with
// deterministic local executors in place of the providers: the trace piece, the archive in compare
// mode, a question the person answers and the run that continues from it, and a proposed check that
// cannot launch. Skipped for a Core without the phase-1 capabilities, which never receives this graph.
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
interface RunResult { state: { status: string; pendingInterrupts?: Interrupt[]; scopes: Array<{ nodePath: string; kind: string; status?: string; output?: Record<string, unknown> }> }; completion?: { ok: boolean; verified?: boolean; reasons: string[]; evidenceFlags?: string[]; stopCode?: string } }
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
  const resume = (interrupt: Interrupt, optionId: string): Promise<RunResult> => runs.resumeRun(directory, { registry, answers: { [interrupt.id]: { answer: optionId, optionId } } })
  /** The committed output of a node's latest visit, from Core's full status (the compact one carries none). */
  const outputOf = async (node: string): Promise<Record<string, unknown> | undefined> => {
    const { statusRun } = await load<{ statusRun(directory: string, compact: boolean): Promise<{ state: RunResult['state'] }> }>('agent-runtime/engine/run-status.js')
    return (await statusRun(directory, false)).state.scopes.find(scope => scope.nodePath === node)?.output
  }
  return { first, resume, requests, repository, outputOf }
}

const visited = (result: RunResult): string[] => result.state.scopes.map(scope => scope.nodePath)
const pending = (result: RunResult): Interrupt => {
  expect(result.state.status, JSON.stringify(result.completion)).toBe('paused')
  expect(result.state.pendingInterrupts).toHaveLength(1)
  return result.state.pendingInterrupts![0]!
}

it.skipIf(notPhase1)('a clean hand-off runs the trace before the check and with its receipt, archives in compare mode and still runs the checks again', async () => {
  const actual = await scenario({ review: () => ({ approved: true, issues: [], unrequested: [] }) })
  expect(actual.first.state.status, JSON.stringify(actual.first.completion)).toBe('succeeded')
  expect(actual.requests.map(request => request.role)).toEqual(['deriver', 'developer', 'reviewer'])
  const nodes = visited(actual.first)
  for (const node of ['tag-gate', 'tag', 'trace', 'check', 'trace-receipt', 'review', 'archive', 'archive-carried', 'verify', 'done']) expect(nodes, node).toContain(node)
  // The host's trace found the tagged test, before the checks and again with the receipt that reached it.
  expect(await actual.outputOf('trace')).toMatchObject({ mode: 'static', status: 'clean' })
  expect(await actual.outputOf('trace-receipt')).toMatchObject({ mode: 'receipt', status: 'clean' })
  // Core hands the reviewer the trace of the candidate under review.
  expect(actual.requests[2]!.prompt).toContain('Requirement trace (host-computed)')
  // Compare certifies nothing: the archive did not carry, the second run happened, and the completion says how the comparison went.
  expect(await actual.outputOf('archive')).toMatchObject({ archived: true, carried: false, carry: { mode: 'compare' } })
  expect(await actual.outputOf('verify')).toMatchObject({ valid: true })
  expect(actual.first.completion).toMatchObject({ ok: true, verified: true })
  expect((actual.first.completion!.evidenceFlags ?? []).filter(flag => flag.startsWith('carry_compare_'))).toHaveLength(1)
}, timeout)

it.skipIf(notPhase1)('an unrequested change pauses the run with the three choices; "keep" derives and reviews again without a fixer round', async () => {
  const flagged = `${FLOW_UNREQUESTED_PREFIX} src/rules.cjs: a twelfth category nobody asked for`
  const actual = await scenario({ review: (_prompt, turn) => turn === 1 ? { approved: false, issues: [flagged], unrequested: [flagged] } : { approved: true, issues: [], unrequested: [] } })
  const interrupt = pending(actual.first)
  expect(interrupt).toMatchObject({ kind: 'question' })
  const request = JSON.stringify(actual.first.state.pendingInterrupts)
  for (const option of [FLOW_QUESTIONS.scope.keep, FLOW_QUESTIONS.scope.revert, FLOW_QUESTIONS.scope.stop]) expect(request).toContain(`"id":"${option}"`)
  expect(request).toContain('a twelfth category nobody asked for')
  const resumed = await actual.resume(interrupt, FLOW_QUESTIONS.scope.keep)
  expect(resumed.state.status, JSON.stringify(resumed.completion)).toBe('succeeded')
  // Derived twice, reviewed twice; the developer only ever ran the tag step.
  expect(actual.requests.filter(request => request.role === 'deriver')).toHaveLength(2)
  expect(actual.requests.filter(request => request.role === 'reviewer')).toHaveLength(2)
  for (const request of actual.requests.filter(request => request.role === 'developer')) expect(request.prompt).toContain('Tag the existing tests of OpenSpec change')
  expect(visited(resumed)).not.toContain('fix')
  // The decision reached the second derivation and the second review.
  expect(actual.requests.filter(request => request.role === 'deriver')[1]!.prompt).toContain('KEEP as requirements')
  expect(actual.requests.filter(request => request.role === 'reviewer')[1]!.prompt).toContain('Scope decision of the person in this run: KEEP as requirements')
}, timeout)

it.skipIf(notPhase1)('"stop" at the scope question ends the run as the person\'s scope decision, with its typed stop code', async () => {
  const flagged = `${FLOW_UNREQUESTED_PREFIX} src/rules.cjs: a twelfth category nobody asked for`
  const actual = await scenario({ review: () => ({ approved: false, issues: [flagged], unrequested: [flagged] }) })
  const resumed = await actual.resume(pending(actual.first), FLOW_QUESTIONS.scope.stop)
  expect(resumed.state.status).toBe('failed')
  expect(resumed.completion).toMatchObject({ ok: false, stopCode: 'scope_decision' })
  expect(visited(resumed)).not.toContain('fix')
}, timeout)

it.skipIf(notPhase1 || process.platform === 'win32')('a proposed check that cannot launch asks the person; dropped, the configured checks gate the change before and after the archive', async () => {
  const actual = await scenario({ brokenProposal: true, review: () => ({ approved: true, issues: [], unrequested: [] }) })
  const interrupt = pending(actual.first)
  // Core classed the failure as the environment's, and the configured check passed alone on the same candidate.
  expect(await actual.outputOf('check')).toMatchObject({ valid: false, environmentFailure: true })
  expect(await actual.outputOf('check-configured')).toMatchObject({ valid: true })
  const request = JSON.stringify(actual.first.state.pendingInterrupts)
  for (const option of [FLOW_QUESTIONS.proposal.drop, FLOW_QUESTIONS.proposal.fix, FLOW_QUESTIONS.proposal.stop]) expect(request).toContain(`"id":"${option}"`)
  expect(request).toContain('scripts/smoke.cjs')
  // No model turn was spent on it: the reviewer has not run and no fixer did.
  expect(actual.requests.map(entry => entry.role)).toEqual(['deriver', 'developer'])
  const resumed = await actual.resume(interrupt, FLOW_QUESTIONS.proposal.drop)
  expect(resumed.state.status, JSON.stringify(resumed.completion)).toBe('succeeded')
  expect(actual.requests.map(entry => entry.role)).toEqual(['deriver', 'developer', 'reviewer'])
  expect(actual.requests[2]!.prompt).toContain('The person dropped a check the derivation proposed because it could not launch in this worktree')
  const nodes = visited(resumed)
  expect(nodes).toContain('verify-configured')
  expect(nodes).not.toContain('verify')
  expect(nodes).not.toContain('fix')
  expect(resumed.completion).toMatchObject({ ok: true, verified: true })
}, timeout)
