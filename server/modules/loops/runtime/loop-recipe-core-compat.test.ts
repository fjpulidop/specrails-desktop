import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { flowSpecGraph } from './loop-flow-spec-recipe'
import { CORE_NODE_KINDS } from './loop-graph'
import { configurableImplementGraph } from './loop-implement-recipe'
import {
  checkRecipesAgainstGeneration, DEFINITION_ENGINE_CAPABILITIES, formatRecipeCompatIssue, IMPLEMENT_OPTIONS_RECIPE, recipeCapabilitySets, recipeCompatCases,
  validateDefinitionAgainstGeneration, validateRecipesWithCore, type CoreGeneration,
} from './loop-recipe-core-compat'

// What released Cores accept, recorded from their own CLI by scripts/snapshot-core-generation.mjs.
const directory = path.join(__dirname, '__fixtures__', 'core-generations')
const generations = readdirSync(directory).filter(file => /^core-\d+\.\d+\.\d+\.json$/.test(file))
  .map(file => JSON.parse(readFileSync(path.join(directory, file), 'utf8')) as CoreGeneration)
  .sort((left, right) => left.coreVersion.localeCompare(right.coreVersion, 'en', { numeric: true }))
const generation = (version: string): CoreGeneration => generations.find(candidate => candidate.coreVersion === version)!
const launch = { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'claude', constants: {}, roles: { reviewer: { access: 'read' as const } } }

/** What the Implement recipe opts into in loops phase 1, each behind its own capability. */
const PHASE1_CAPABILITIES = ['verificationBaseline', 'verificationFlakyConfirm', 'verificationReverify', 'requirementTrace', 'requirementTraceUntestable', 'receiptCarry', 'endStopCode', 'nodeRetryCodes'] as const

describe('recorded Core generations', () => {
  it('keeps the releases that bound each recipe: the first with role steps, the first with derive-change, the last before test evidence, the last before loops phase 1 and the first with it', () => {
    expect(generations.map(candidate => candidate.coreVersion)).toEqual(['6.2.0', '6.7.0', '6.12.2', '6.13.0', '6.13.1'])
    // 6.13.0 is the release Desktop pins: none of the phase-1 capabilities, so it must get exactly today's recipes.
    for (const name of PHASE1_CAPABILITIES) {
      expect(generation('6.13.0').capabilities, name).not.toHaveProperty(name)
      expect(generation('6.13.1').capabilities[name], name).toBe(1)
    }
    expect(generation('6.13.1').nodeKinds.map(piece => piece.kind)).toContain('requirement-trace')
    expect(generation('6.13.0').nodeKinds.map(piece => piece.kind)).not.toContain('requirement-trace')
    expect(generation('6.2.0').capabilities).toMatchObject({ ...DEFINITION_ENGINE_CAPABILITIES, workflowAgentSteps: 1 })
    expect(generation('6.2.0').capabilities).not.toHaveProperty('deriveChange')
    expect(generation('6.7.0').capabilities).toMatchObject({ deriveChange: 1, hostBlockers: 1, setupCommands: 1 })
    expect(generation('6.12.2').capabilities).toMatchObject({ deriveChange: 1, machineInstalls: 1, questionOptions: 1 })
    expect(generation('6.12.2').capabilities).not.toHaveProperty('hostTaskInline')
    for (const candidate of generations) {
      expect(candidate.nodeKinds.map(piece => piece.kind), candidate.coreVersion).toEqual(expect.arrayContaining(['role-turn', 'verify', 'openspec-archive', 'condition', 'assign', 'end']))
      expect(candidate.definitionSchema.additionalProperties, candidate.coreVersion).toBe(false)
    }
  })
})

describe('built-in recipes against every recorded Core generation', () => {
  it.each(generations.map(candidate => [candidate.coreVersion, candidate] as const))('Core %s accepts every recipe for what it advertises, for the minimal set and without each capability', (_version, candidate) => {
    expect(checkRecipesAgainstGeneration(candidate).map(formatRecipeCompatIssue)).toEqual([])
  })

  it('checks both recipes, as the factory selects them and on their own', () => {
    const cases = recipeCompatCases(generation('6.12.2').capabilities)
    const recipes = new Set(cases.map(candidate => candidate.recipe))
    expect([...recipes].sort()).toEqual(['factory:flow-spec', 'factory:implement', 'factory:mobile-test', 'factory:pr-ci', 'recipe:flow-spec', 'recipe:implement', IMPLEMENT_OPTIONS_RECIPE])
    // The advertised set and the minimal one are different definitions of each recipe.
    for (const recipe of ['recipe:flow-spec', 'recipe:implement']) {
      const own = cases.filter(candidate => candidate.recipe === recipe)
      expect(own.find(candidate => candidate.capabilitySets.includes('advertised'))!.definition, recipe).not.toEqual(own.find(candidate => candidate.capabilitySets.includes('minimal'))!.definition)
    }
    // Identical definitions are checked once and keep every capability set that compiles to them.
    expect(new Set(cases.map(candidate => candidate.recipe + JSON.stringify(candidate.definition))).size).toBe(cases.length)
    expect(cases.flatMap(candidate => candidate.capabilitySets)).toContain('without hostBlockers')
    // A Core without derive-change is never sent the Intent → Spec recipe.
    expect(recipeCompatCases(generation('6.2.0').capabilities).map(candidate => candidate.recipe)).not.toContain('recipe:flow-spec')
    expect(recipeCompatCases(generation('6.2.0').capabilities).map(candidate => candidate.recipe)).toContain('recipe:implement')
  })

  it('names the capability sets: advertised, minimal, and one without each capability outside the definition engine', () => {
    const sets = recipeCapabilitySets({ engineV2: 1, workflowDefinitions: 1, deriveChange: 1, hostBlockers: 1 })
    expect(sets.map(set => set.label)).toEqual(['advertised', 'minimal', 'without deriveChange', 'without hostBlockers'])
    expect(sets[1]!.capabilities).toEqual(DEFINITION_ENGINE_CAPABILITIES)
    expect(sets[3]!.capabilities).toEqual({ engineV2: 1, workflowDefinitions: 1, deriveChange: 1 })
  })

  // The failure this guard exists for: every hand-off to a Core between 6.7.0 and 6.12.2 ended at once with
  // "definition_invalid: /nodes/tag/params: must NOT have additional properties".
  it('rejects, for an older Core, the param the tag step may only send to a Core that advertises it', () => {
    for (const version of ['6.7.0', '6.12.2']) {
      const older = generation(version)
      const ungated = compileLoopToDefinition(flowSpecGraph({ ...older.capabilities, hostTaskInline: 1 }), launch)
      expect(validateDefinitionAgainstGeneration(ungated, older), version).toEqual([{ path: '/nodes/tag/params', message: 'must NOT have additional properties: artifacts' }])
      expect(validateDefinitionAgainstGeneration(compileLoopToDefinition(flowSpecGraph(older.capabilities), launch), older), version).toEqual([])
    }
  })

  it('reports an unknown piece, an unknown param of the implement recipe and a malformed definition', () => {
    const oldest = generation('6.2.0')
    expect(validateDefinitionAgainstGeneration(compileLoopToDefinition(flowSpecGraph({}), launch), oldest)).toContainEqual({ path: '/nodes/derive', message: 'Piece derive-change is not implemented by Core 6.2.0' })
    const graph = configurableImplementGraph(oldest.capabilities)
    const implement = compileLoopToDefinition(graph, { ...launch, id: 'factory:implement', title: 'Implement', loopAgents: graph.config.agents })
    expect(validateDefinitionAgainstGeneration(implement, oldest)).toEqual([])
    ;(implement.nodes.developer!.params as Record<string, unknown>).decisions = 'ask'
    expect(validateDefinitionAgainstGeneration(implement, oldest)).toEqual([{ path: '/nodes/developer/params', message: 'must NOT have additional properties: decisions' }])
    delete (implement.nodes.developer!.params as Record<string, unknown>).decisions
    expect(validateDefinitionAgainstGeneration({ ...implement, unknownField: true } as typeof implement, oldest)).toEqual([{ path: '/', message: 'must NOT have additional properties' }])
  })
})

describe('the Implement recipe across loops phase 1', () => {
  const pinned = generation('6.13.0'), phase1 = generation('6.13.1')
  const kinds = CORE_NODE_KINDS as unknown as string[]
  let addedKind = false
  // The recipe compiles the trace only when the graph model lists the piece: check the definitions WITH it.
  beforeAll(() => { if (!kinds.includes('requirement-trace')) { kinds.push('requirement-trace'); addedKind = true } })
  afterAll(() => { if (addedKind) kinds.splice(kinds.indexOf('requirement-trace'), 1) })
  const implement = (capabilities: Record<string, number>, options?: Parameters<typeof configurableImplementGraph>[1]) => {
    const graph = configurableImplementGraph(capabilities, options)
    return compileLoopToDefinition(graph, { ...launch, id: 'factory:implement', title: 'Implement', loopAgents: graph.config.agents })
  }

  it('the first phase-1 Core accepts every recipe with the trace piece, for every capability set and both option sets', () => {
    expect(checkRecipesAgainstGeneration(phase1).map(formatRecipeCompatIssue)).toEqual([])
    const cases = recipeCompatCases(phase1.capabilities)
    const advertised = (recipe: string) => cases.find(candidate => candidate.recipe === recipe && candidate.capabilitySets.includes('advertised'))!.definition
    expect(advertised('recipe:implement').nodes).toHaveProperty('trace')
    expect(advertised('recipe:implement').nodes.archive!.params).toMatchObject({ carryReceipt: 'compare' })
    expect(advertised(IMPLEMENT_OPTIONS_RECIPE).nodes.archive!.params).toMatchObject({ carryReceipt: 'trusted' })
    expect(advertised(IMPLEMENT_OPTIONS_RECIPE).nodes).toHaveProperty('done-open-findings')
    // Each phase-1 capability is its own gate: taking one away changes the definition, and the result is still valid.
    for (const name of PHASE1_CAPABILITIES) {
      const capabilities = { ...phase1.capabilities }
      delete capabilities[name]
      expect(implement(capabilities), name).not.toEqual(implement(phase1.capabilities))
      expect(validateDefinitionAgainstGeneration(implement(capabilities, { carryReceipt: 'trusted', openFindingsDelivery: true }), phase1), name).toEqual([])
    }
    // Each phase-1 capability alone on top of the pinned set is valid too (a gate never needs another one's param).
    for (const name of PHASE1_CAPABILITIES) expect(validateDefinitionAgainstGeneration(implement({ ...pinned.capabilities, [name]: 1 }, { carryReceipt: 'trusted', openFindingsDelivery: true }), phase1), name).toEqual([])
  })

  it('the pinned Core gets the recipe of before, and would reject every phase-1 addition sent to it ungated', () => {
    expect(checkRecipesAgainstGeneration(pinned).map(formatRecipeCompatIssue)).toEqual([])
    expect(implement(pinned.capabilities, { carryReceipt: 'trusted', openFindingsDelivery: true })).toEqual(implement(pinned.capabilities))
    const issues = validateDefinitionAgainstGeneration(implement(phase1.capabilities, { openFindingsDelivery: true }), pinned)
    expect(issues).toEqual(expect.arrayContaining([
      { path: '/nodes/trace', message: 'Piece requirement-trace is not implemented by Core 6.13.0' },
      { path: '/nodes/trace-receipt', message: 'Piece requirement-trace is not implemented by Core 6.13.0' },
      { path: '/nodes/verify/params', message: 'must NOT have additional properties: flakyConfirm' },
      { path: '/nodes/verify/params', message: 'must NOT have additional properties: baselineFrom' },
      // A param behind its own capability: the pinned Core, and a Core that only confirms flaky checks, reject it.
      { path: '/nodes/verify/params', message: 'must NOT have additional properties: reverifyVars' },
      { path: '/nodes/baseline/params', message: 'must NOT have additional properties: baseline' },
      { path: '/nodes/archive/params', message: 'must NOT have additional properties: carryReceipt' },
      { path: '/nodes/stopped-by-person/params', message: 'must NOT have additional properties: stopCode' },
    ]))
    // `untestableFrom` rides on a piece the pinned Core does not have at all; on the Core that has the piece
    // it is sent only with its own capability.
    const withoutUntestable = { ...phase1.capabilities }
    delete withoutUntestable.requirementTraceUntestable
    expect(JSON.stringify(implement(withoutUntestable))).not.toContain('untestableFrom')
    expect(implement(phase1.capabilities).nodes.trace!.params).toMatchObject({ untestableFrom: 'developer' })
    const withoutReverify = { ...phase1.capabilities }
    delete withoutReverify.verificationReverify
    expect(JSON.stringify(implement(withoutReverify))).not.toContain('reverifyVars')
    expect(JSON.stringify(compileLoopToDefinition(flowSpecGraph(withoutReverify), launch))).not.toContain('reverifyVars')
    expect(compileLoopToDefinition(flowSpecGraph(phase1.capabilities), launch).nodes.check!.params).toMatchObject({ reverifyVars: ['environmentReverifyRequest'] })
    // The provider CLI retry codes are outside the pinned Core's enum.
    expect(issues.some(issue => issue.path.startsWith('/nodes/architect/retry/retryOn/'))).toBe(true)
  })
})

describe('recipes against a real Core through its CLI', () => {
  const capabilities = generation('6.12.2').capabilities
  const api = JSON.stringify({ type: 'runtime-api', apiVersion: 1, coreVersion: '6.12.2', capabilities })

  it('validates every case with the capabilities that Core advertises', async () => {
    const sent: string[] = []
    const result = await validateRecipesWithCore((args, input) => {
      if (args[0] === 'api') return api
      expect(args).toEqual(['workflows', 'validate', '--stdin', '--structural'])
      sent.push(input!)
      // A tool Core spawns may print a line before the reply.
      return 'notice\n' + JSON.stringify({ type: 'runtime-definition-validated', ok: true })
    })
    expect(result).toMatchObject({ checked: true, coreVersion: '6.12.2', capabilities, issues: [] })
    expect(result.cases).toBe(recipeCompatCases(capabilities).length)
    expect(sent.map(payload => JSON.parse(payload).id)).toEqual(expect.arrayContaining(['factory-implement', 'factory-flow-spec']))
    expect(sent).toHaveLength(result.cases)
  })

  it('reports what Core rejects, with the recipe and the capability sets that compile to it', async () => {
    const result = await validateRecipesWithCore(async (args, input) => {
      if (args[0] === 'api') return api
      const definition = JSON.parse(input!) as { nodes: Record<string, { params: Record<string, unknown> }> }
      return definition.nodes.tag?.params.stance === 'fixer'
        ? JSON.stringify({ type: 'runtime-definition-validated', ok: false, errors: [{ code: 'invalid_piece_params', path: '/nodes/tag/params', message: 'must NOT have additional properties' }] })
        : JSON.stringify({ type: 'runtime-definition-validated', ok: true })
    })
    expect(result.issues.length).toBeGreaterThan(0)
    expect(new Set(result.issues.map(issue => issue.recipe))).toEqual(new Set(['factory:flow-spec', 'recipe:flow-spec']))
    expect(result.issues.every(issue => issue.path === '/nodes/tag/params')).toBe(true)
    expect(formatRecipeCompatIssue(result.issues.find(issue => issue.capabilitySets.includes('advertised'))!)).toMatch(/^(factory|recipe):flow-spec \/nodes\/tag\/params: must NOT have additional properties \(capability sets: advertised/)
  })

  it('keeps a failure without structured errors and skips a Core with no definition engine', async () => {
    const failed = await validateRecipesWithCore(args => args[0] === 'api' ? api : JSON.stringify({ type: 'runtime-error', message: 'Unknown command' }))
    expect(failed.issues[0]).toMatchObject({ path: '/', message: 'Unknown command' })
    expect(failed.issues).toHaveLength(failed.cases)
    const legacy = await validateRecipesWithCore(args => { expect(args).toEqual(['api']); return JSON.stringify({ type: 'runtime-api', apiVersion: 1, coreVersion: '6.0.1', capabilities: { openRoles: 1 } }) })
    expect(legacy).toEqual({ checked: false, coreVersion: '6.0.1', capabilities: { openRoles: 1 }, cases: 0, issues: [] })
    await expect(validateRecipesWithCore(() => '[]')).rejects.toThrow('malformed reply')
  })

  it('abbreviates a long list of capability sets', () => {
    expect(formatRecipeCompatIssue({ recipe: 'factory:implement', path: '/nodes/a/params', message: 'bad', capabilitySets: ['a', 'b', 'c', 'd', 'e'] })).toBe('factory:implement /nodes/a/params: bad (capability sets: a, b, c and 2 more)')
  })
})
