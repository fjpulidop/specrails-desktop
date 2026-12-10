import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { builtinLoopDefaults } from './builtin-loops'
import { compileLoopToDefinition } from './loop-definition'
import { ADDRESS_EVERY_FINDING_RULE, COMPLETE_FINDINGS_RULE, DEFAULT_LOOP_EXPERIMENTS, FAILURE_SET_RULE, FOCUSED_CHECKS_RULE, FOCUSED_FIXER_RULE, FOCUSED_REVIEWER_RULE, LOOP_EXPERIMENTS, LOOP_EXPERIMENTS_ENV, loopExperiments, loopExperimentsLine, parseLoopExperiments, type LoopExperiment } from './loop-experiments'
import { factoryLoopsForCapabilities } from './loop-factory'
import { flowSpecGraph } from './loop-flow-spec-recipe'
import { validateLoopGraph, type LoopGraph } from './loop-graph'
import { configurableImplementGraph, DEVELOPER_FOCUSED_SELF_REVIEW, DEVELOPER_SELF_REVIEW, withReceiptCarryMode } from './loop-implement-recipe'
import { recipeCapabilitySets, validateDefinitionAgainstGeneration, type CoreGeneration } from './loop-recipe-core-compat'
import { walkDefinition, type Script, type Step, type WalkState } from './__fixtures__/flow-spec-walk'

const generation = JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.1.json'), 'utf8')) as CoreGeneration
const CORE = { ...generation.capabilities, verificationSummary: 1, verificationFailureSet: 1 }
const without = (...names: string[]): Record<string, number> => Object.fromEntries(Object.entries(CORE).filter(([name]) => !names.includes(name)))
const OLD = { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1, deriveChange: 1 }

const implement = (experiments: readonly LoopExperiment[] = [], capabilities: Record<string, number> = CORE): LoopGraph => configurableImplementGraph(capabilities, { experiments })
const flow = (experiments: readonly LoopExperiment[] = [], capabilities: Record<string, number> = CORE): LoopGraph => flowSpecGraph(capabilities, { experiments })
const RECIPES = [['Implement', implement], ['Intent → Spec', flow]] as const
const flowRoles = { deriver: { access: 'read' as const }, developer: { access: 'write' as const }, reviewer: { access: 'read' as const } }
const compile = (graph: LoopGraph) => compileLoopToDefinition(graph, { id: 'recipe', title: 'Recipe', provider: 'claude', constants: {}, roles: graph.config.agents?.roles ?? flowRoles, repositoryCount: 1, changeId: 'example' })
const params = (graph: LoopGraph, id: string): Record<string, unknown> => graph.nodes.find(node => node.id === id)!.data!.params!
const prompt = (graph: LoopGraph, id: string): string => String(params(graph, id).prompt)

afterEach(() => { vi.unstubAllEnvs() })

describe('the switch', () => {
  it('reads known names in one order and reports the unknown ones once', () => {
    expect(parseLoopExperiments(undefined)).toEqual({ experiments: [], unknown: [] })
    expect(parseLoopExperiments(' failure-set, focused-checks,,focused-checks, turbo ')).toEqual({ experiments: ['focused-checks', 'failure-set'], unknown: ['turbo'] })
    const warn = vi.fn(), env = { [LOOP_EXPERIMENTS_ENV]: 'warp,failure-set' }
    expect([loopExperiments(CORE, env, warn), loopExperiments(CORE, env, warn)]).toEqual([['failure-set'], ['failure-set']])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('warp')
  })

  it('the measured rules are on by default with the Core they were measured on, and the variable replaces them', () => {
    expect(loopExperiments(CORE, {})).toEqual(DEFAULT_LOOP_EXPERIMENTS)
    for (const capabilities of [undefined, OLD, without('writeTurnRecovery')]) expect(loopExperiments(capabilities, {})).toEqual([])
    for (const off of ['', 'none']) expect(loopExperiments(CORE, { [LOOP_EXPERIMENTS_ENV]: off }), off).toEqual([])
    expect(loopExperiments(OLD, { [LOOP_EXPERIMENTS_ENV]: 'focused-checks' })).toEqual(['focused-checks'])
    vi.stubEnv(LOOP_EXPERIMENTS_ENV, undefined)
    const graph = (id: string, capabilities: Record<string, number>): LoopGraph => factoryLoopsForCapabilities(capabilities).find(loop => loop.id === id)!.graph
    expect(graph('factory:implement', CORE)).toEqual(implement(DEFAULT_LOOP_EXPERIMENTS))
    expect(graph('factory:flow-spec', CORE)).toEqual(flow(DEFAULT_LOOP_EXPERIMENTS))
    const older = without('writeTurnRecovery')
    expect(JSON.stringify(factoryLoopsForCapabilities(older))).toBe(JSON.stringify(factoryLoopsForCapabilities(older, [])))
  })

  it('without experiments every graph is byte for byte the recipe without the option', () => {
    for (const capabilities of [undefined, OLD, ...recipeCapabilitySets(CORE).map(set => set.capabilities)]) {
      expect(JSON.stringify(configurableImplementGraph(capabilities, { experiments: [] }))).toBe(JSON.stringify(configurableImplementGraph(capabilities)))
      expect(JSON.stringify(flowSpecGraph(capabilities, { experiments: [] }))).toBe(JSON.stringify(flowSpecGraph(capabilities)))
    }
    const plain = JSON.stringify(factoryLoopsForCapabilities(CORE, []))
    vi.stubEnv(LOOP_EXPERIMENTS_ENV, '')
    expect(JSON.stringify(factoryLoopsForCapabilities(CORE))).toBe(plain)
    for (const mark of ['"experiments"', 'review-evidence', 'reReview', 'failureSet', FOCUSED_CHECKS_RULE.trim(), COMPLETE_FINDINGS_RULE.trim()]) expect(plain).not.toContain(mark)
  })

  it('the variable reaches the loops a launch resolves, never a stored default', () => {
    vi.stubEnv(LOOP_EXPERIMENTS_ENV, 'focused-checks,convergent-review')
    for (const id of ['factory:implement', 'factory:flow-spec']) expect(factoryLoopsForCapabilities(CORE).find(loop => loop.id === id)!.graph.config.experiments, id).toEqual(['focused-checks', 'convergent-review'])
    for (const loop of builtinLoopDefaults(CORE)) expect(loop.graph.config.experiments, loop.id).toBeUndefined()
  })

  it('the graph carries the ones that changed it, for the run log and the scorecard', () => {
    for (const [name, build] of RECIPES) {
      expect(build(LOOP_EXPERIMENTS).config.experiments, name).toEqual(LOOP_EXPERIMENTS.filter(experiment => name === 'Implement' || experiment !== 'material-findings'))
      // The launch policy that sets the carry mode keeps them.
      expect(withReceiptCarryMode(build(['failure-set']), 'off').config.experiments, name).toEqual(['failure-set'])
      expect(loopExperimentsLine(build(['failure-set', 'focused-checks']))).toBe('[speed rules] This run uses: focused-checks, failure-set')
      expect(loopExperimentsLine(build())).toBeNull()
    }
  })

  it('an experiment the Core cannot serve changes nothing and is not recorded', () => {
    expect(implement(['convergent-review', 'failure-set', 'compact-evidence'], OLD)).toEqual(configurableImplementGraph(OLD))
    expect(flow(['failure-set', 'compact-evidence'], OLD)).toEqual(flowSpecGraph(OLD))
    for (const [, build] of RECIPES) {
      expect(build(['failure-set'], without('verificationFailureSet'))).toEqual(build([], without('verificationFailureSet')))
      for (const name of ['verificationSummary', 'verificationFlakyConfirm']) expect(build(['compact-evidence'], without(name))).toEqual(build([], without(name)))
    }
    expect(implement(['convergent-review', 'material-findings'], { ...CORE, reviewTriage: 1 })).toEqual(configurableImplementGraph({ ...CORE, reviewTriage: 1 }))
  })
})

describe('what each lever changes', () => {
  /** Ids of the nodes whose data differ from the plain recipe. */
  const changed = (build: typeof implement, experiment: LoopExperiment): string[] => {
    const plain = new Map(build().nodes.map(node => [node.id, JSON.stringify(node.data)]))
    return build([experiment]).nodes.filter(node => plain.get(node.id) !== JSON.stringify(node.data)).map(node => node.id).sort()
  }

  it('touches only the nodes it is about', () => {
    expect(changed(implement, 'focused-checks')).toEqual(['developer', 'fixer', 'reviewer', 'unblock'])
    expect(changed(flow, 'focused-checks')).toEqual(['fix', 'review'])
    expect(changed(implement, 'complete-findings')).toEqual(['fixer', 'reviewer'])
    expect(changed(flow, 'complete-findings')).toEqual(['fix', 'review'])
    expect(changed(implement, 'material-findings')).toEqual(['reviewer'])
    expect(changed(flow, 'material-findings')).toEqual([])
    expect(changed(implement, 'convergent-review')).toEqual(['capture-review', 'initialize-corrections', 'reviewer'])
    expect(changed(flow, 'convergent-review')).toEqual(['init', 'review', 'review-findings'])
    expect(changed(implement, 'failure-set')).toEqual(['fixer', 'verify'])
    expect(changed(flow, 'failure-set')).toEqual(['check', 'check-configured', 'fix'])
    expect(changed(implement, 'compact-evidence')).toEqual(['review-evidence', 'review-evidence-compact', 'review-evidence-full', 'reviewer'])
    expect(changed(flow, 'compact-evidence')).toEqual(['init', 'review', 'review-evidence', 'review-evidence-compact', 'review-evidence-full'])
  })

  it('focused-checks: no role is asked for the suite, and the self-review stays', () => {
    const graph = implement(['focused-checks'])
    expect(prompt(implement(), 'developer')).toContain(DEVELOPER_SELF_REVIEW)
    expect(prompt(graph, 'developer')).toContain(DEVELOPER_FOCUSED_SELF_REVIEW)
    expect(prompt(graph, 'developer')).toContain('for every scenario in the delta specs')
    for (const id of ['developer', 'unblock', 'fixer', 'reviewer']) expect(prompt(graph, id), id).not.toContain('run the configured checks again')
    for (const id of ['developer', 'unblock', 'fixer']) expect(prompt(graph, id), id).toContain(FOCUSED_CHECKS_RULE)
    expect(prompt(graph, 'fixer')).toContain(FOCUSED_FIXER_RULE)
    expect(prompt(graph, 'reviewer')).toContain(FOCUSED_REVIEWER_RULE)
    expect(prompt(flow(['focused-checks']), 'fix')).toContain(FOCUSED_CHECKS_RULE.trim())
    expect(prompt(flow(['focused-checks']), 'review')).toContain(FOCUSED_REVIEWER_RULE.trim())
    for (const rule of [FOCUSED_CHECKS_RULE, FOCUSED_REVIEWER_RULE]) expect(rule).toContain('takes precedence over any role definition')
  })

  it('complete-findings: every finding at once, and an answer for each', () => {
    expect(prompt(implement(['complete-findings']), 'reviewer')).toContain(COMPLETE_FINDINGS_RULE)
    expect(prompt(implement(['complete-findings']), 'fixer')).toContain(ADDRESS_EVERY_FINDING_RULE)
    expect(prompt(flow(['complete-findings']), 'review')).toContain(COMPLETE_FINDINGS_RULE.trim())
    expect(prompt(flow(['complete-findings']), 'fix')).toContain(ADDRESS_EVERY_FINDING_RULE.trim())
  })

  it('failure-set: on the verifications a correction follows, never on the others', () => {
    for (const [build, on, off, fixer] of [[implement, ['verify'], ['baseline', 'preflight', 'verify-archive'], 'fixer'], [flow, ['check', 'check-configured'], ['verify', 'verify-configured'], 'fix']] as const) {
      const graph = build(['failure-set'])
      for (const id of on) expect(params(graph, id), id).toMatchObject({ failureSet: 'complete' })
      for (const id of off) expect(params(graph, id), id).not.toHaveProperty('failureSet')
      expect(prompt(graph, fixer)).toContain(FAILURE_SET_RULE.trim())
    }
  })

  it('compact-evidence: every way into the review passes the choice, and the fixer keeps the whole evidence', () => {
    for (const [build, review, verify, fixer] of [[implement, 'reviewer', 'verify', 'fixer'], [flow, 'review', 'check', 'check-findings']] as const) {
      const graph = build(['compact-evidence'])
      expect(graph.edges.filter(edge => edge.target === review).map(edge => edge.source).sort()).toEqual(['review-evidence-compact', 'review-evidence-full'])
      expect(graph.edges.filter(edge => edge.target === 'review-evidence').map(edge => edge.source).sort()).toEqual(build().edges.filter(edge => edge.target === review).map(edge => edge.source).sort())
      expect(prompt(graph, review)).not.toContain(`{{outputs.${verify}}}`)
      expect(prompt(graph, review)).toContain('{{run.reviewEvidence}}')
      expect(JSON.stringify(params(graph, fixer))).toContain(`{{outputs.${verify}}}`)
    }
  })

  it('never changes a gate: the ends, the review policy, its schema and the verification before the archive', () => {
    for (const [name, build] of RECIPES) {
      const plain = build(), all = build(LOOP_EXPERIMENTS)
      const review = plain.config.reviewerStepId!
      for (const id of ['review-policy', 'archive', name === 'Implement' ? 'verify-archive' : 'verify']) expect(all.nodes.find(node => node.id === id)!.data, `${name} ${id}`).toEqual(plain.nodes.find(node => node.id === id)!.data)
      expect(params(all, review).structuredOutput, name).toEqual(params(plain, review).structuredOutput)
      expect(params(all, review).sessionContinuity, name).toBe('none')
      const ends = (graph: LoopGraph) => graph.nodes.filter(node => node.type === 'end' || node.data?.kind === 'end').map(node => [node.id, node.data])
      expect(ends(all), name).toEqual(ends(plain))
    }
  })
})

describe('every lever, alone and together, on every capability set', () => {
  const sets: LoopExperiment[][] = [...LOOP_EXPERIMENTS.map(name => [name]), [...LOOP_EXPERIMENTS]]

  it('is a valid graph, and the recorded Core generation accepts it', () => {
    // Each lever alone for what that Core advertises; all of them for every capability set.
    for (const [index, { label, capabilities }] of recipeCapabilitySets(generation.capabilities).entries()) for (const experiments of index === 0 ? sets : sets.slice(-1)) {
      for (const [name, graph] of [['Implement', implement(experiments, { ...capabilities, workflowAgentSteps: 1 })], ['Intent → Spec', flow(experiments, { ...capabilities, deriveChange: 1 })]] as const) {
        const where = `${name}, ${label}, ${experiments.join('+')}`
        expect(validateLoopGraph(graph).errors, where).toEqual([])
        // `config.experiments` is Desktop's own: the definition never mentions it.
        const definition = compile(graph)
        expect(JSON.stringify(definition), where).not.toContain('"experiments"')
        expect(validateDefinitionAgainstGeneration(definition, generation), where).toEqual([])
      }
    }
  }, 60_000)

  const root = process.env.SPECRAILS_CORE_SOURCE_DIR
  const cli = process.env.SPECRAILS_CORE_BIN ?? (root ? path.join(root, 'dist', 'agent-runtime', 'cli.js') : '')
  it.skipIf(!cli.endsWith('cli.js') || !existsSync(cli))('the paired Core accepts it', () => {
    const run = (args: string[], input = ''): Record<string, unknown> => {
      let output: string
      try { output = execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, OPENSPEC_TELEMETRY: '0' } }) }
      catch (error) { output = String((error as { stdout?: string }).stdout) }
      return JSON.parse(output.trim().split('\n').at(-1)!) as Record<string, unknown>
    }
    const capabilities = run(['api']).capabilities as Record<string, number>
    for (const experiments of sets) for (const [name, build] of RECIPES) {
      const graph = build(experiments, capabilities)
      expect(graph.config.experiments, `${name} ${experiments.join('+')}`).toEqual(experiments)
      expect(run(['workflows', 'validate', '--stdin', '--structural'], JSON.stringify(compile(graph))), `${name} ${experiments.join('+')}`).toMatchObject({ type: 'runtime-definition-validated', ok: true })
    }
  }, 120_000)
})

// ─── Routes ─────────────────────────────────────────────────────────────────────────────────────

const FINDING = 'src/a.ts: the empty state is not handled'
const COUNTS = { commands: 1, passed: 1, failed: 0, notRun: 0 }
const green = (candidateHash: string, extra: Record<string, unknown> = {}): Step => ({ outcome: 'pass', output: { valid: true, candidateHash, receiptId: `r-${candidateHash}`, noProgressCount: 0, summary: 'npm test (repo): exit 0', counts: COUNTS, commands: [{ command: 'npm', output: 'A-LONG-LOG' }], ...extra } })
const red = (candidateHash: string): Step => ({ outcome: 'fail', output: { valid: false, candidateHash, receiptId: `r-${candidateHash}-red`, noProgressCount: 1, summary: 'npm test (repo): exit 1', counts: { ...COUNTS, passed: 0, failed: 1 }, commands: [{ command: 'npm', output: 'A-LONG-LOG' }] } })
const traced = (candidateHash: string): Step => ({ outcome: 'clean', output: { status: 'clean', candidateHash, summary: 'Requirement trace: clean.' } })

describe('Implement with every lever on', () => {
  const aspects = { type_correctness: 90, pattern_adherence: 90, test_coverage: 90, security: 90, architectural_alignment: 90 }
  const current = (state: WalkState): string => String((state.$outputs.fixer as { candidateHash?: string } | undefined)?.candidateHash ?? (state.$outputs.developer as { candidateHash?: string }).candidateHash)
  const verdict = (approved: boolean) => (state: WalkState): Step => ({ outcome: 'next', output: { candidateHash: current(state), structured: { approved, summary: approved ? 'Fine.' : 'Not yet.', issues: approved ? [] : [FINDING], score: approved ? 90 : 60, aspects, brief: { humanChecks: [] } } } })
  const wrote = (candidateHash: string, extra: Record<string, unknown> = {}): Step => ({ outcome: 'next', output: { candidateHash, structured: { summary: 'Done.', incomplete: [] }, ...extra } })
  const HAPPY: Script = {
    baseline: [{ outcome: 'pass', output: { valid: true, baseline: true, baselineNote: 'Green.' } }],
    architect: [{ outcome: 'next', output: { structured: { confidence: 'high', question: '', verification: [] } } }], validate: [{ outcome: 'pass' }], freeze: [{ outcome: 'pass' }],
    developer: [wrote('c1')], tasks: [{ outcome: 'pass' }],
    trace: [state => traced(current(state))], 'trace-receipt': [state => traced(current(state))],
    verify: [state => green(current(state))], reviewer: [verdict(true)],
    approve: [{ outcome: 'next', output: { candidateHash: 'c1', response: { approved: true } } }],
    archive: [{ outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }], 'verify-archive': [green('a1')],
  }
  const run = (script: Script = {}) => walkDefinition(compile(implement(LOOP_EXPERIMENTS)), { ...HAPPY, ...script })
  const reviews = (result: ReturnType<typeof run>): string[] => result.params.reviewer!.map(entry => String(entry.prompt))

  it('a clean run verifies, reviews and verifies again, and its one review is no re-review', () => {
    const result = run()
    expect([result.end, result.visits('verify'), result.visits('reviewer'), result.visits('verify-archive')]).toEqual(['done', 1, 1, 1])
    expect(reviews(result)[0]).not.toContain('This is a re-review')
    expect(reviews(result)[0]).toContain('every check of the host plan passed on candidate c1 (receipt r-c1; commands: {"commands":1,"passed":1,"failed":0,"notRun":0}')
    expect(reviews(result)[0]).not.toContain('A-LONG-LOG')
  })

  it('the second review reads the first one\'s findings and their candidate, also after a red verification in between', () => {
    let round = 1
    const result = run({ reviewer: [verdict(false), verdict(true)], fixer: [() => wrote(`c${++round}`)], verify: [green('c1'), red('c2'), green('c3')] })
    expect([result.end, result.visits('reviewer'), result.visits('fixer')]).toEqual(['done', 2, 2])
    expect(reviews(result)[1]).toContain(`This is a re-review. An earlier review rejected candidate c1; its findings were: ["${FINDING}"] Its summary: Not yet.`)
    // The fixer still receives the whole failing evidence.
    expect(String(result.params.fixer![1]!.prompt)).toContain('A-LONG-LOG')
  })

  it('a verification that is more than a plain pass reaches the reviewer whole', () => {
    expect(reviews(run({ verify: [green('c1', { flaky: [{ command: 'npm test' }], flakyNote: 'npm test passed on a re-run' })] }))[0]).toContain('A-LONG-LOG')
    // A Core output without the counts is handed over as before instead of failing the node.
    expect(reviews(run({ verify: [green('c1', { counts: undefined })] }))[0]).toContain('A-LONG-LOG')
  })

  it('a decision the fixer settled goes back to review with the evidence of now, not of an earlier pass', () => {
    const result = run({ verify: [red('c1')], fixer: [wrote('c1', { decisions: [{ question: 'Keep it?', answer: 'Yes' }] })] , reviewer: [state => { expect(state.$vars.reviewEvidence).toContain('"valid":false'); return { outcome: 'invalid' } }] })
    expect([result.end, result.visits('reviewer')]).toEqual(['failed', 1])
  })
})

describe('Intent → Spec with every lever on', () => {
  const review = (approved: boolean, candidateHash: string): Step => ({ outcome: 'next', output: { candidateHash, structured: { approved, summary: approved ? 'Fine.' : 'Not yet.', issues: approved ? [] : [FINDING], followUps: [], score: 90, unrequested: [] } } })
  const HAPPY: Script = {
    derive: [{ outcome: 'pass', output: { candidateHash: 'c1', derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }],
    tag: [{ outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Tagged.', incomplete: [] } } }],
    trace: [traced('c1')], 'trace-gate': [traced('c1')], 'trace-receipt': [traced('c1')],
    check: [green('c1')], review: [review(true, 'c1')], fix: [{ outcome: 'next', output: { candidateHash: 'c2', structured: { summary: 'Fixed.', incomplete: [] } } }],
    archive: [{ outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }], verify: [green('a1')],
    'archive-unverified': [{ outcome: 'next', output: { archived: true } }],
  }
  const run = (script: Script = {}, constants: Record<string, string> = {}) => walkDefinition(compileLoopToDefinition(flow(LOOP_EXPERIMENTS), { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'claude', constants, roles: flowRoles }), { ...HAPPY, ...script })
  const reviews = (result: ReturnType<typeof run>): string[] => result.params.review!.map(entry => String(entry.prompt))

  it('a clean hand-off is reviewed once, on the summary of its checks', () => {
    const result = run()
    expect([result.end, result.visits('check'), result.visits('review'), result.visits('verify')]).toEqual(['done', 1, 1, 1])
    expect(reviews(result)[0]).toContain('every check of the host plan passed on candidate c1')
    expect(reviews(result)[0]).not.toContain('This is a re-review')
  })

  it('a round that only repaired a check is still followed by a first review; a rejected review by a re-review', () => {
    const repaired = run({ check: [red('c1'), green('c2')] })
    expect([repaired.end, repaired.visits('fix'), repaired.visits('review')]).toEqual(['done', 1, 1])
    expect(reviews(repaired)[0]).not.toContain('This is a re-review')
    const rejected = run({ review: [review(false, 'c1'), review(true, 'c2')], check: [green('c1'), green('c2')] })
    expect([rejected.end, rejected.visits('review')]).toEqual(['done', 2])
    expect(reviews(rejected)[1]).toContain(`An earlier review rejected candidate c1; its findings were: ["${FINDING}"]`)
    expect(reviews(rejected)[1]).toContain('list it in followUps')
  })

  it('checks left to CI, whose output has no summary, reach the reviewer whole', () => {
    const blocked: Step = { outcome: 'blocked', output: { reason: 'A setup command failed', blocker: { kind: 'setup', reason: 'npm ci failed', requiredAction: 'Fix it' } } }
    const result = run({ check: [blocked] }, { VERIFY_IN_CI: '1' })
    expect(result.end).toBe('done-unverified')
    expect(reviews(result)[0]).toContain('npm ci failed')
  })
})
