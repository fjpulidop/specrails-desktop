import Ajv2020 from 'ajv/dist/2020'
import type { ValidateFunction } from 'ajv'
import { compileLoopToDefinition, type CoreWorkflowDefinition } from './loop-definition'
import { factoryLoopsForCapabilities } from './loop-factory'
import { flowSpecGraph } from './loop-flow-spec-recipe'
import type { LoopGraph } from './loop-graph'
import { configurableImplementGraph } from './loop-implement-recipe'

/**
 * Version-skew guard for the built-in recipes (Implement and Intent → Spec).
 *
 * Core validates a definition against closed schemas: one param, node kind or
 * top-level field the installed Core does not know rejects the whole
 * definition, and every launch of that loop fails before its first step. A
 * recipe therefore adds anything newer than its baseline only behind the Core
 * capability that proves the installed Core accepts it. This module compiles
 * the recipes for a capability set and checks the result against a Core's own
 * schemas, two ways:
 *
 * - against a recorded Core generation (`__fixtures__/core-generations/`), in
 *   every test run, with no Core installed: what an OLDER Core accepts;
 * - against a real Core through its CLI (`workflows validate`), in the paired
 *   CI job and in `npm run check-core-compat`: what the bundled Core accepts.
 *
 * No I/O here: the caller supplies the recorded generation or the CLI runner.
 */

/** What one released Core accepts: recorded by `scripts/snapshot-core-generation.mjs` from that Core's own CLI. */
export interface CoreGeneration {
  coreVersion: string
  /** `runtime api` capabilities of that release. */
  capabilities: Record<string, number>
  /** `runtime workflows list`: the definition's own schema and every piece's closed params schema. */
  definitionSchema: Record<string, unknown>
  nodeKinds: Array<{ kind: string; paramsSchema: Record<string, unknown> }>
}

export interface RecipeCompatCase {
  /** The recipe and how it was selected, for example `factory:flow-spec` or `recipe:flow-spec`. */
  recipe: string
  /** Every capability set that compiles to this exact definition. */
  capabilitySets: string[]
  definition: CoreWorkflowDefinition
}

export interface RecipeCompatIssue {
  recipe: string
  capabilitySets: string[]
  /** JSON pointer inside the definition, as Core reports it (`/nodes/tag/params`). */
  path: string
  message: string
}

/** The capabilities without which Desktop runs no Core definition at all. */
export const DEFINITION_ENGINE_CAPABILITIES: Readonly<Record<string, number>> = { engineV2: 1, workflowDefinitions: 1 }

/**
 * The capability sets a recipe must compile validly for, given what a Core advertises:
 * everything it advertises, nothing beyond the definition engine, and everything but one
 * capability at a time (a gate that silently depends on another gate shows up there).
 */
export function recipeCapabilitySets(advertised: Record<string, number>): Array<{ label: string; capabilities: Record<string, number> }> {
  const sets = [{ label: 'advertised', capabilities: { ...advertised } }, { label: 'minimal', capabilities: { ...DEFINITION_ENGINE_CAPABILITIES } }]
  for (const key of Object.keys(advertised).sort()) {
    if (key in DEFINITION_ENGINE_CAPABILITIES) continue
    const capabilities = { ...advertised }
    delete capabilities[key]
    sets.push({ label: `without ${key}`, capabilities })
  }
  return sets
}

function compile(id: string, title: string, graph: LoopGraph): CoreWorkflowDefinition {
  return compileLoopToDefinition(graph, {
    id, title, provider: 'claude', constants: {}, repositoryCount: 1,
    ...(graph.config.agents ? { loopAgents: graph.config.agents } : {}),
    roles: { architect: { access: 'read' }, developer: { access: 'write' }, reviewer: { access: 'read' } },
    spec: { id: 1, title: 'Sample spec', description: 'Version-skew check' },
  })
}

/** The Implement recipe with the launch options that change its definition: the trusted receipt carry and the
 *  open-findings offer. On a Core without their capabilities it is the plain recipe. */
export const IMPLEMENT_OPTIONS_RECIPE = 'recipe:implement+options'

/** The two recipes called directly, each with the capability a Core must advertise before Desktop offers it. */
const RECIPES: ReadonlyArray<{ recipe: string; title: string; requires: string; graph(capabilities: Record<string, number>): LoopGraph }> = [
  { recipe: 'recipe:implement', title: 'Implement', requires: 'workflowAgentSteps', graph: capabilities => configurableImplementGraph(capabilities) },
  { recipe: IMPLEMENT_OPTIONS_RECIPE, title: 'Implement', requires: 'workflowAgentSteps', graph: capabilities => configurableImplementGraph(capabilities, { carryReceipt: 'trusted', openFindingsDelivery: true }) },
  { recipe: 'recipe:flow-spec', title: 'Intent → Spec', requires: 'deriveChange', graph: flowSpecGraph },
]

/**
 * Every distinct definition Desktop can hand a Core that advertises `advertised`:
 * each factory loop as `factoryLoopsForCapabilities` selects it (the launch path), and
 * the two recipes called directly with the capability that turns them on kept in every
 * set, so their smallest form is checked too (the factory offers neither for the
 * `minimal` set). Identical definitions are checked once.
 */
export function recipeCompatCases(advertised: Record<string, number>): RecipeCompatCase[] {
  const cases = new Map<string, RecipeCompatCase>()
  const add = (recipe: string, label: string, title: string, graph: LoopGraph): void => {
    const definition = compile(recipe.replace(/^recipe:/, 'factory:'), title, graph)
    const key = recipe + '\n' + JSON.stringify(definition)
    const known = cases.get(key)
    if (known) known.capabilitySets.push(label)
    else cases.set(key, { recipe, capabilitySets: [label], definition })
  }
  for (const { label, capabilities } of recipeCapabilitySets(advertised)) {
    for (const factory of factoryLoopsForCapabilities(capabilities)) add(factory.id, label, factory.name, factory.graph)
    for (const { recipe, title, requires, graph } of RECIPES) {
      if (advertised[requires] === 1) add(recipe, label, title, graph({ ...capabilities, [requires]: 1 }))
    }
  }
  return [...cases.values()]
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The schema half of Core's definition validation, against a recorded generation: the
 * definition's shape, that every node kind exists, and every node's params against that
 * kind's closed schema. Routing, expressions and roles are Core's own code and are
 * checked only against a real Core (`validateRecipesWithCore`).
 */
export function validateDefinitionAgainstGeneration(definition: CoreWorkflowDefinition, generation: CoreGeneration): Array<{ path: string; message: string }> {
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false })
  const issues: Array<{ path: string; message: string }> = []
  // Desktop sends a draft: Core computes `version` (the content hash) itself, so its validator drops that requirement too.
  const required = generation.definitionSchema.required
  const shape = ajv.compile({ ...generation.definitionSchema, ...(Array.isArray(required) ? { required: required.filter(key => key !== 'version') } : {}) })
  if (!shape(definition)) for (const error of shape.errors ?? []) issues.push({ path: error.instancePath || '/', message: error.message ?? 'Invalid definition' })
  const validators = new Map<string, ValidateFunction>()
  for (const piece of generation.nodeKinds) validators.set(piece.kind, ajv.compile(piece.paramsSchema))
  const bodies: Array<[string, unknown]> = [['', definition], ...Object.entries(definition.components ?? {}).map(([id, body]): [string, unknown] => [`/components/${id}`, body])]
  for (const [prefix, body] of bodies) {
    if (!object(body) || !object(body.nodes)) continue
    for (const [id, node] of Object.entries(body.nodes)) {
      if (!object(node)) continue
      const path = `${prefix}/nodes/${id}`
      const validate = validators.get(String(node.kind))
      if (!validate) { issues.push({ path, message: `Piece ${String(node.kind)} is not implemented by Core ${generation.coreVersion}` }); continue }
      if (!validate(node.params ?? {})) for (const error of validate.errors ?? []) {
        const extra = object(error.params) && typeof error.params.additionalProperty === 'string' ? `: ${error.params.additionalProperty}` : ''
        issues.push({ path: `${path}/params${error.instancePath}`, message: (error.message ?? 'Invalid piece parameters') + extra })
      }
    }
  }
  return issues
}

/** Every recipe, for every capability set of a recorded Core generation, against that generation's schemas. */
export function checkRecipesAgainstGeneration(generation: CoreGeneration): RecipeCompatIssue[] {
  return recipeCompatCases(generation.capabilities).flatMap(({ recipe, capabilitySets, definition }) =>
    validateDefinitionAgainstGeneration(definition, generation).map(issue => ({ recipe, capabilitySets, ...issue })))
}

/** Runs one Core CLI command (`node <core>/dist/agent-runtime/cli.js ...args`) and returns its stdout, also when it exits 1. */
export type CoreCliRunner = (args: string[], input?: string) => string | Promise<string>

/** The last JSON line of a Core CLI reply (a tool Core spawns may print before it). */
function lastJson(output: string): Record<string, unknown> {
  const line = output.trim().split('\n').at(-1) ?? ''
  const value: unknown = JSON.parse(line)
  if (!object(value)) throw new Error('Core returned a malformed reply')
  return value
}

const CORE_VALIDATION_CONCURRENCY = 6

export interface CoreRecipeCheck {
  /** False when this Core has no definition engine: nothing to check. */
  checked: boolean
  coreVersion: string | null
  capabilities: Record<string, number>
  cases: number
  issues: RecipeCompatIssue[]
}

/**
 * Every recipe, for every capability set of a REAL Core, through the validator that Core
 * runs at launch (`workflows validate --stdin --structural`). The capabilities are the
 * ones that Core advertises, so this is what a hand-off or a launch would send it.
 */
export async function validateRecipesWithCore(run: CoreCliRunner): Promise<CoreRecipeCheck> {
  const api = lastJson(await run(['api']))
  const capabilities = object(api.capabilities) ? Object.fromEntries(Object.entries(api.capabilities).filter((entry): entry is [string, number] => typeof entry[1] === 'number')) : {}
  const coreVersion = typeof api.coreVersion === 'string' ? api.coreVersion : null
  if (Object.entries(DEFINITION_ENGINE_CAPABILITIES).some(([key, value]) => capabilities[key] !== value)) return { checked: false, coreVersion, capabilities, cases: 0, issues: [] }
  const cases = recipeCompatCases(capabilities)
  const issues: RecipeCompatIssue[] = []
  const check = async ({ recipe, capabilitySets, definition }: RecipeCompatCase): Promise<RecipeCompatIssue[]> => {
    const reply = lastJson(await run(['workflows', 'validate', '--stdin', '--structural'], JSON.stringify(definition)))
    if (reply.type === 'runtime-definition-validated' && reply.ok === true) return []
    const errors: unknown[] = Array.isArray(reply.errors) && reply.errors.length ? reply.errors : [{ path: '/', message: typeof reply.message === 'string' ? reply.message : `Core did not validate the definition: ${JSON.stringify(reply).slice(0, 400)}` }]
    return errors.map(error => ({ recipe, capabilitySets, path: object(error) && typeof error.path === 'string' ? error.path : '/', message: object(error) && typeof error.message === 'string' ? error.message : 'Invalid definition' }))
  }
  // Each validation is one short Core process: a few at a time when the runner is asynchronous.
  for (let index = 0; index < cases.length; index += CORE_VALIDATION_CONCURRENCY) {
    issues.push(...(await Promise.all(cases.slice(index, index + CORE_VALIDATION_CONCURRENCY).map(check))).flat())
  }
  return { checked: true, coreVersion, capabilities, cases: cases.length, issues }
}

/** One line per problem, naming the recipe, where, and the capability sets that compile to it. */
export function formatRecipeCompatIssue(issue: RecipeCompatIssue): string {
  const sets = issue.capabilitySets.length > 3 ? `${issue.capabilitySets.slice(0, 3).join(', ')} and ${issue.capabilitySets.length - 3} more` : issue.capabilitySets.join(', ')
  return `${issue.recipe} ${issue.path}: ${issue.message} (capability sets: ${sets})`
}
