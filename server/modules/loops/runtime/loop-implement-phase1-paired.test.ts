import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runAgentRuntimeInvocation } from '../../agent-runtime/runtime/agent-runtime-bridge'
import { resetCoreAgentRuntimeApiCache } from '../../agent-runtime/runtime/agent-runtime-loader'
import { compileLoopToDefinition } from './loop-definition'
import { CORE_NODE_KINDS } from './loop-graph'
import { CHECKS_DECISION_NODES, configurableImplementGraph, DECISION_OPTIONS, IMPLEMENT_FLAKY_PASS_NODES, PERSON_DECISION_LIMIT, PERSON_REVERIFY_VARS, RECIPE_REVERIFY_VARS, type ImplementRecipeOptions } from './loop-implement-recipe'

// The phase-1 Implement graph through the real bridge and a built Core checkout
// (SPECRAILS_CORE_SOURCE_DIR), with the fixture executor in place of a provider: the baseline
// before the architect, the requirement trace before verification, the receipt comparison across
// the archive, and the two decision questions answered the way Desktop answers any question
// (`--answer` + `--option`), including a resume that brings no answer.
vi.mock('../../../core-node-runtime', () => ({ resolveCoreNodeRuntime: () => process.execPath }))
vi.mock('../../agent-runtime/runtime/agent-runtime-package', async importOriginal => {
  const original = await importOriginal<typeof import('../../agent-runtime/runtime/agent-runtime-package')>()
  const selected = new Map<string, string>()
  return { ...original,
    prepareRetainedAgentRuntime: async () => {},
    retainAgentRuntime: (cli: string, contextPath: string) => { selected.set(contextPath, cli); return cli },
    resolveRetainedAgentRuntime: async (contextPath: string) => {
      const cli = selected.get(contextPath)
      if (!cli) throw new Error('Fixture runtime was never retained')
      return cli
    },
  }
})

const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const advertised: Record<string, number> = core && existsSync(cli)
  ? (JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { capabilities: Record<string, number> }).capabilities
  : {}
// Only a Core that has every phase-1 piece the graph routes through is exercised here.
const phase1 = ['verificationBaseline', 'verificationFlakyConfirm', 'requirementTrace', 'receiptCarry', 'endStopCode', 'nodeRetryCodes', 'questionOptions'].every(name => advertised[name] === 1)

type Event = Record<string, any>
let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'implement phase1 ')))
  vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'))
  if (core) vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', path.join(core, 'dist/agent-runtime/index.js'))
  resetCoreAgentRuntimeApiCache()
  // Until the graph model lists the piece, the recipe leaves the trace out: this pairing checks the graph WITH it.
  if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })

function pairing(options: ImplementRecipeOptions = {}, check?: string) {
  const repository = path.join(root, 'repo'), backlog = path.join(root, 'backlog')
  mkdirSync(repository); mkdirSync(backlog)
  expect(spawnSync('git', ['init', '-q', repository]).status).toBe(0)
  writeFileSync(path.join(repository, 'code.cjs'), 'module.exports = 1\n')
  expect(spawnSync('git', ['-C', repository, 'add', '.']).status).toBe(0)
  expect(spawnSync('git', ['-C', repository, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline']).status).toBe(0)
  const runtime = path.join(backlog, '.specrails/pipeline/phase1'); mkdirSync(runtime, { recursive: true })
  const contextPath = path.join(runtime, 'desktop-context.json'), configPath = path.join(root, 'config.json'), callsFile = path.join(root, 'calls.jsonl')
  const specs = [{ id: 1, title: 'Return two', description: 'code.cjs returns two', repositoryIds: ['repo'], acceptanceCriteria: ['Function returns 2'] }]
  writeFileSync(contextPath, JSON.stringify({ schemaVersion: 1, runId: 'phase1', backlogRoot: backlog, artifactRoot: repository, artifactRepositoryId: 'repo', repositories: [{ id: 'repo', name: 'Repo', path: repository }], ownership: { git: 'host', backlog: 'host', worktrees: 'host' }, specs }))
  writeFileSync(configPath, JSON.stringify({ schemaVersion: 1, enabled: true, providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }],
    agents: { architect: { provider: 'claude' }, developer: { provider: 'claude' }, reviewer: { provider: 'claude' } },
    verification: [{ repositoryId: 'repo', command: process.execPath, args: ['-e', check ?? 'if(require("./code.cjs")!==2)process.exit(9);console.log("actual value verified")'] }] }))
  const graph = configurableImplementGraph(advertised, options)
  const events: Event[] = []
  const env = { ...process.env, SPECRAILS_GIT_AUTO: 'false', SPECRAILS_FACTORY_CORE: core, SPECRAILS_FACTORY_CALLS: callsFile, SPECRAILS_FACTORY_STALL: '0', SPECRAILS_FACTORY_BLOCK: '', SPECRAILS_FACTORY_ADDENDA: '[]',
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(process.cwd(), 'server/modules/loops/runtime/__fixtures__/factory-executor-preload.mjs')).href}` }
  const shared = { contextPath, cwd: repository, env, engineVersion: 2 as const, onRuntimeEvent: (event: Event) => { events.push(event) }, timeoutMs: 150_000 }
  return {
    graph, events, repository,
    start: () => runAgentRuntimeInvocation({ ...shared, configPath, change: 'paired-change', loopConfig: graph.config.agents!,
      prepareDefinition: config => compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, spec: specs[0], roles: config.roles, loopAgents: config, repositoryCount: 1, changeId: 'paired-change' }) }),
    resume: (answer?: { interruptId: string; answer: string; optionId?: string }) => runAgentRuntimeInvocation({ ...shared, resume: true, ...(answer ?? {}) }),
    calls: () => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Event) : [],
    steps: () => events.filter(event => event.type === 'workflow-event' && event.event.type === 'step_started').map(event => event.event.nodePath as string),
  }
}

it.skipIf(!phase1)('runs the baseline before the architect, traces before verification and compares the receipt across the archive', async () => {
  const run = pairing()
  const result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'succeeded', completion: { ok: true, verified: true } })
  const steps = run.steps()
  // No model turn before the host knows the unchanged code and its environment.
  expect(steps.indexOf('baseline')).toBeGreaterThan(-1)
  expect(steps.indexOf('baseline')).toBeLessThan(steps.indexOf('architect'))
  expect(run.calls()[0]).toMatchObject({ role: 'plan' })
  // The fixture change tags no test: the trace sends it back to the developer before any verification,
  // and only once, because the second candidate is the same one (no progress, no second return).
  expect(steps.indexOf('trace')).toBeLessThan(steps.indexOf('verify'))
  expect(steps.filter(step => step === 'begin-trace-repair')).toHaveLength(1)
  expect(run.calls().map(call => call.role)).toEqual(['plan', 'build', 'build', 'assess'])
  expect(run.calls()[2]!.prompt).toContain('Host requirement trace of your last candidate')
  expect(run.calls()[2]!.prompt).not.toContain('{{run.traceGaps}}')
  expect(run.calls()[1]!.prompt).toContain('gaps to close before anything else (it says none when there are none): none')
  // The developer reads what is known of the unchanged code as context that waives nothing: Core's classification of
  // the red baseline, or, where the recipe asks Core only for a stored one, that none was measured.
  expect(run.calls()[1]!.prompt).toContain('Baseline of the configured checks on the unchanged code')
  expect(run.calls()[1]!.prompt).toMatch(advertised.verificationBaselineCached === 1 ? /were not run on the unchanged code/ : /fails on the unchanged code, twice in a row \(pre-existing/)
  // The reviewer reads the receipt-mode trace of the candidate it reviews.
  expect(steps.indexOf('trace-receipt')).toBeGreaterThan(steps.indexOf('verify'))
  expect(steps.indexOf('trace-receipt')).toBeLessThan(steps.indexOf('reviewer'))
  const review = String(run.calls()[3]!.prompt)
  expect(review).toContain('Requirement trace computed by the host for this candidate against the verification receipt:')
  expect(review).toContain('never that it demonstrates it')
  expect(review).not.toContain('{{run.')
  expect(review).toContain('passed only on a re-run of the same unchanged code during this run (a note for the person; never an issue to fix and never a reason to reject): none')
  // Compare mode certifies nothing: the verification after the archive ran, and the completion says what the comparison found.
  expect(steps).toEqual(expect.arrayContaining(['archive', 'archive-carried', 'verify-archive', 'done']))
  expect(steps.indexOf('verify-archive')).toBeGreaterThan(steps.indexOf('archive-carried'))
  const flags = (result.completion as { evidenceFlags?: string[] }).evidenceFlags ?? []
  expect(flags.filter(flag => flag.startsWith('carry_compare_'))).toHaveLength(1)
  expect(flags).not.toContain('carried_receipt')
  for (const marker of IMPLEMENT_FLAKY_PASS_NODES) expect(steps).not.toContain(marker)
}, 240_000)

it.skipIf(!phase1)('asks the person when the correction budget is spent with green checks, keeps the question across a resume without an answer, and obeys the choice', async () => {
  // The reviewer always rejects; each fixer round changes the candidate and the checks stay green.
  vi.stubEnv('SPECRAILS_FACTORY_REVIEW_MODE', 'churn')
  const run = pairing()
  let result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  expect(run.steps()).not.toContain('correction-exhausted')
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(3)
  expect(result.pendingInterrupts).toHaveLength(1)
  const question = result.pendingInterrupts![0]! as Event
  expect(question).toMatchObject({ kind: 'question', nodePath: 'review-decision' })
  const request = question.value as Event
  expect((request.options as Array<{ id: string }>).map(option => option.id)).toEqual([DECISION_OPTIONS.round, DECISION_OPTIONS.stop])
  expect(request).toMatchObject({ recommended: DECISION_OPTIONS.round, endsRun: [DECISION_OPTIONS.stop] })
  expect(String(request.prompt)).toContain('every host check passes on the current candidate and the reviewer still has open findings')
  expect(String(request.prompt)).toContain('Required canvas fallback is missing.')
  expect(String(request.prompt)).not.toContain('{{')
  // A resume that brings no answer leaves the same question waiting: nothing is chosen for the person.
  result = await run.resume()
  expect(result).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  expect(result.pendingInterrupts!.map(item => item.id)).toEqual([question.id])
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(3)
  // One more round: exactly one more fixer turn, then the same decision again (a new question).
  result = await run.resume({ interruptId: question.id, answer: 'One more correction round', optionId: DECISION_OPTIONS.round })
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(4)
  const again = result.pendingInterrupts![0]! as Event
  expect(again).toMatchObject({ kind: 'question', nodePath: 'review-decision' })
  expect(again.id).not.toBe(question.id)
  // Stop: a typed end that names the person's decision, never a delivery.
  result = await run.resume({ interruptId: again.id, answer: 'Stop here', optionId: DECISION_OPTIONS.stop })
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: true, runtimeStatus: 'failed', completion: { ok: false, stopCode: 'policy_end' } })
  expect(run.steps()).toContain('stopped-by-person')
  expect(run.steps()).not.toContain('archive')
  expect(String(result.errorText)).toContain('Stopped by the person')
}, 420_000)

it.skipIf(!phase1)('verifies an unreproduced failure once more and asks the person when the same failure returns', async () => {
  // The developer leaves the check red and the fixer changes nothing.
  vi.stubEnv('SPECRAILS_FACTORY_CORRECT', '1')
  vi.stubEnv('SPECRAILS_FACTORY_NOOP', '1')
  const run = pairing()
  let result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  const steps = run.steps()
  expect(steps.filter(step => step === 'verify')).toHaveLength(2)
  expect(steps).toEqual(expect.arrayContaining(['correction-unreproduced', 'mark-unreproduced-reverify', 'verify-unsettled', 'checks-decision']))
  expect(steps).not.toContain('correction-stalled')
  expect(steps).not.toContain('reviewer')
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(1)
  const question = result.pendingInterrupts![0]! as Event
  expect(question).toMatchObject({ kind: 'question', nodePath: 'checks-decision' })
  const request = question.value as Event
  expect((request.options as Array<{ id: string }>).map(option => option.id)).toEqual([DECISION_OPTIONS.correct, DECISION_OPTIONS.verify, DECISION_OPTIONS.stop])
  // Both receipts are named, and none is the placeholder.
  expect(String(request.prompt)).toMatch(/Latest verification \(receipt [^)\s]+\): /)
  expect(String(request.prompt)).toMatch(/Verification before the re-run: receipt (?!none)\S+/)
  expect(String(request.prompt)).not.toContain('{{')
  result = await run.resume({ interruptId: question.id, answer: 'Stop here', optionId: DECISION_OPTIONS.stop })
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: true, runtimeStatus: 'failed', completion: { ok: false, verified: false, stopCode: 'verification_failed' } })
  expect(run.steps()).toContain('stopped-on-checks')
  expect(run.steps()).not.toContain('archive')
}, 300_000)

// Core `verificationReverify`: the person's "run the checks again" reaches Core as a requested
// re-verification of the red result the run sends back. Without the request Core ends the third
// identical failure itself (`verification_no_progress`, a bare failed run); with it the same failure
// comes back to the person, bounded by the recipe's cap of questions, and ends at the typed end.
it.skipIf(!phase1 || advertised.verificationReverify !== 1)('runs the checks again at the person\'s request without ending as no progress: the same failure returns to the question, then to the typed end', async () => {
  vi.stubEnv('SPECRAILS_FACTORY_CORRECT', '1')
  vi.stubEnv('SPECRAILS_FACTORY_NOOP', '1')
  const run = pairing()
  expect(run.graph.nodes.find(node => node.id === 'verify')!.data!.params).toMatchObject({ reverifyVars: [...RECIPE_REVERIFY_VARS], personReverifyVars: [...PERSON_REVERIFY_VARS] })
  let result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  // A resume replays the run's earlier events to its listener: each step is counted once, by its event id.
  const started = (node: string): number => new Set(run.events.filter(event => event.type === 'workflow-event' && event.event.type === 'step_started' && event.event.nodePath === node).map(event => String(event.event.id))).size
  const verifications = () => started('verify')
  expect(verifications()).toBe(2)
  const asked: string[] = []
  // The cap of questions is three: each "run the checks again" is one more verification of the same code.
  for (let round = 1; round <= PERSON_DECISION_LIMIT; round++) {
    const question = result.pendingInterrupts![0]! as Event
    expect(question, `question ${round}`).toMatchObject({ kind: 'question', nodePath: 'checks-decision' })
    expect(asked).not.toContain(question.id)
    asked.push(question.id as string)
    expect(((question.value as Event).options as Array<{ id: string }>).map(option => option.id)).toEqual([DECISION_OPTIONS.correct, DECISION_OPTIONS.verify, DECISION_OPTIONS.stop])
    result = await run.resume({ interruptId: question.id, answer: 'Run the checks again', optionId: DECISION_OPTIONS.verify })
    expect(verifications(), `verifications after request ${round}`).toBe(2 + round)
    expect(started('request-person-reverify')).toBe(round)
    // Core answered the request: a plain `fail`, never the terminal no-progress stop.
    expect(JSON.stringify(result), `request ${round}`).not.toContain('verification_no_progress')
    if (round < PERSON_DECISION_LIMIT) expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  }
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: true, runtimeStatus: 'failed', completion: { ok: false, verified: false, stopCode: 'verification_failed' } })
  expect(run.steps()).toContain('checks-unresolved')
  // No model turn was spent on any of it, and nothing was delivered.
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(1)
  expect(run.steps()).not.toContain('archive')
}, 420_000)

// The quality floor of a requested re-verification: who asked decides what a pass means. The change adds a
// test of its own that fails once and then passes on the same code (a race). The fixer changes nothing and
// only DECLARES an environment repair, so the recipe verifies again with its own request: Core must keep
// the rule (intermittent, still a failure), the fixer gets the test, and nothing is delivered. Only the
// person's own "Run the checks again" lifts the rule, and the delivery then says it passed on a re-run.
it.skipIf(!phase1 || advertised.verificationReverify !== 1)('never delivers an intermittent test of the change on the fixer\'s word that it repaired the environment; only the person\'s own request does, and marked', async () => {
  const marker = path.join(root, 'flake-marker')
  vi.stubEnv('SPECRAILS_FACTORY_OWNED_FLAKE', marker)
  // Any value but `install` makes the fixer report an environment repair without touching anything.
  vi.stubEnv('SPECRAILS_FACTORY_ENV_REPAIR', 'declared-only')
  const run = pairing({}, 'if(require("./code.cjs")!==2)process.exit(9);if(require("node:fs").existsSync("./flaky.test.cjs"))require("./flaky.test.cjs");console.log("actual value verified")')
  let result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  const started = (node: string): number => new Set(run.events.filter(event => event.type === 'workflow-event' && event.event.type === 'step_started' && event.event.nodePath === node).map(event => String(event.event.id))).size
  expect(existsSync(marker)).toBe(true)
  // The red result, the recipe's own re-verification after the declared repair, and no third one.
  expect(started('verify')).toBe(2)
  expect(started('mark-environment-reverify')).toBe(1)
  expect(started('mark-unreproduced-reverify')).toBe(0)
  // The second verification passed every command, and Core still answered `fail`: the test is intermittent.
  const verifications = run.events.filter(event => event.type === 'workflow-event' && event.event.type === 'step_succeeded' && event.event.nodePath === 'verify')
  expect(verifications.at(-1)!.event.outcome).toBe('fail')
  expect(started('mark-intermittent-correction')).toBe(1)
  // Nothing was certified or delivered on it.
  for (const node of [IMPLEMENT_FLAKY_PASS_NODES[0], 'reviewer', 'approve', 'archive']) expect(started(node), node).toBe(0)
  // The fixer was given the intermittent test once more, and then the person is asked.
  expect(run.calls().filter(call => call.role === 'correct')).toHaveLength(2)
  expect(String(run.calls().filter(call => call.role === 'correct').at(-1)!.prompt)).toContain('intermittent')
  const question = result.pendingInterrupts![0]! as Event
  expect(question).toMatchObject({ kind: 'question', nodePath: CHECKS_DECISION_NODES[1] })
  expect(((question.value as Event).options as Array<{ id: string }>).map(option => option.id)).toEqual([DECISION_OPTIONS.correct, DECISION_OPTIONS.verify, DECISION_OPTIONS.stop])
  // The person's own request: the same code passes, and the pass is on record as one that was asked for.
  result = await run.resume({ interruptId: question.id, answer: 'Run the checks again', optionId: DECISION_OPTIONS.verify })
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'succeeded', completion: { ok: true, verified: true } })
  expect(started('request-person-reverify')).toBe(1)
  expect(started('verify')).toBe(3)
  expect(started(IMPLEMENT_FLAKY_PASS_NODES[0])).toBe(1)
  expect(started('archive')).toBe(1)
  const review = String(run.calls().filter(call => call.role === 'assess').at(-1)!.prompt)
  expect(review).toContain('passed only on a re-run of the same unchanged code during this run')
  expect(review).not.toContain('never a reason to reject): none')
}, 420_000)

it.skipIf(!phase1)('skips the verification after the archive only for a trusted, eligible carry, and the completion says the delivery stands on a carried receipt', async () => {
  const run = pairing({ carryReceipt: 'trusted' })
  const result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'succeeded', completion: { ok: true, verified: true } })
  const steps = run.steps()
  expect(steps).toEqual(expect.arrayContaining(['verify', 'reviewer', 'archive', 'archive-carried', 'done']))
  // The fixture archive only moves OpenSpec artifacts and no check reads them: the carry is eligible.
  expect(steps).not.toContain('verify-archive')
  expect((result.completion as { evidenceFlags?: string[] }).evidenceFlags).toContain('carried_receipt')
}, 240_000)

it.skipIf(!phase1)('never offers delivery with open findings when the guard does not hold, even with the option on', async () => {
  // The reviewer rejects without a typed requirementIssues list and the fixture change has trace gaps:
  // both halves of the guard fail closed, so the person is offered one more round or stop, nothing else.
  vi.stubEnv('SPECRAILS_FACTORY_REVIEW_MODE', 'churn')
  const run = pairing({ openFindingsDelivery: true })
  let result = await run.start()
  expect(result, JSON.stringify(result).slice(0, 3000)).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  expect(run.steps()).toContain('open-findings-eligible')
  const question = result.pendingInterrupts![0]! as Event
  expect(question).toMatchObject({ kind: 'question', nodePath: 'review-decision' })
  expect(((question.value as Event).options as Array<{ id: string }>).map(option => option.id)).toEqual([DECISION_OPTIONS.round, DECISION_OPTIONS.stop])
  // An answer that names the option the question did not offer is refused by Core.
  const forced = await run.resume({ interruptId: question.id, answer: 'Deliver with findings listed', optionId: DECISION_OPTIONS.deliver })
  expect(forced).toMatchObject({ failed: true, errorText: expect.stringContaining('not one the question offered') })
  expect(run.steps()).not.toContain('accept-open-findings')
  expect(run.steps()).not.toContain('archive')
  // The refused answer changed nothing: the same question still waits.
  result = await run.resume()
  expect(result).toMatchObject({ failed: false, runtimeStatus: 'paused' })
  expect(result.pendingInterrupts!.map(item => item.id)).toEqual([question.id])
}, 420_000)
