import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { factoryLoopsForCapabilities, getFactoryLoop } from './loop-factory'
import { effectivePieceOutcomes, validateLoopGraph, type LoopGraph } from './loop-graph'
import {
  DELEGATED_STEP_ENDS, DELEGATED_STEP_ENVIRONMENT_RULE, DELEGATED_STEP_LOOP_ID, DELEGATED_STEP_ROLES, delegatedStepGraph, delegatedStepVerification, inertTemplateText, supportsDelegatedSteps,
  type DelegatedStepRecipeInput,
} from './loop-delegated-step-recipe'

const CAPS = { engineV2: 1, workflowDefinitions: 1 }
const base: DelegatedStepRecipeInput = {
  step: 'Add the export button',
  brief: 'Add a CSV export to the report page. Keep {{run.secret}} literal.',
  role: 'builder',
  files: ['src/report.ts'],
  verify: { kind: 'verifier' },
  instructions: { work: 'You implement one change.', check: 'You verify a change.' },
  engines: { work: { provider: 'inherit' }, check: { provider: 'codex', model: 'small', effort: 'low' } },
  capabilities: CAPS,
}

const OUTCOMES: Record<string, readonly string[]> = {
  assign: ['next', 'failed'],
  condition: ['true', 'false'],
  'role-turn': ['next', 'invalid', 'failed'],
  verify: ['pass', 'fail', 'failed'],
}

const route = (graph: LoopGraph, source: string, label: string) => graph.edges.find((edge) => edge.source === source && edge.label === label)?.target

function assertWired(graph: LoopGraph) {
  expect(validateLoopGraph(graph)).toMatchObject({ valid: true })
  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const node of graph.nodes.filter((candidate) => candidate.type === 'core')) {
    const kind = String(node.data?.kind)
    const labels = graph.edges.filter((edge) => edge.source === node.id).map((edge) => edge.label).sort()
    const expected = kind === 'verify' ? [...effectivePieceOutcomes({ kind: 'verify', outcomes: ['pass', 'fail', 'failed', 'blocked'] }, node.data?.params)] : [...OUTCOMES[kind]!]
    expect(labels, node.id).toEqual(expected.sort())
    for (const edge of graph.edges.filter((candidate) => candidate.source === node.id)) expect(ids.has(edge.target), `${node.id} → ${edge.target}`).toBe(true)
  }
}

describe('factory:delegated-step', () => {
  it('needs only the workflow engine and is never listed or launchable from the gallery', () => {
    expect(supportsDelegatedSteps(CAPS)).toBe(true)
    expect(supportsDelegatedSteps({ engineV2: 1 })).toBe(false)
    expect(factoryLoopsForCapabilities({ ...CAPS, hostTasks: 1, deriveChange: 1 }).some((loop) => loop.id === DELEGATED_STEP_LOOP_ID)).toBe(false)
    expect(getFactoryLoop(DELEGATED_STEP_LOOP_ID, CAPS)).toBeUndefined()
  })

  it('builds, verifies with a verifier turn, fixes once, and wires every outcome', () => {
    const graph = delegatedStepGraph(base)
    assertWired(graph)
    const kinds = graph.nodes.filter((node) => node.type === 'core').map((node) => `${node.id}:${node.data?.kind}`)
    expect(kinds).toContain('work:role-turn')
    expect(kinds).toContain('check:role-turn')
    expect(kinds).toContain('fix:role-turn')
    expect(graph.config.agents?.roles?.[DELEGATED_STEP_ROLES.work]).toMatchObject({ provider: 'inherit', access: 'write', artifacts: 'none' })
    expect(graph.config.agents?.roles?.[DELEGATED_STEP_ROLES.check]).toMatchObject({ provider: 'codex', model: 'small', effort: 'low', access: 'read' })
    const fixBudget = graph.nodes.find((node) => node.id === 'init')!.data!.params as { set: Record<string, unknown> }
    expect(fixBudget.set).toMatchObject({ fixLimit: 1, environmentLimit: 1, roundLimit: 2, rounds: 0 })
    for (const end of [DELEGATED_STEP_ENDS.done, DELEGATED_STEP_ENDS.doneAfterFix, DELEGATED_STEP_ENDS.verificationFailed, DELEGATED_STEP_ENDS.workBlocked]) {
      expect(graph.nodes.some((node) => node.id === end && node.type === 'end'), end).toBe(true)
    }
    expect(graph.config.deliveryRequiresVerified).toBe(false)
  })

  it('uses the verify piece with the configured checks when asked', () => {
    const graph = delegatedStepGraph({ ...base, verify: { kind: 'configured' }, capabilities: { ...CAPS, hostBlockers: 1 } })
    assertWired(graph)
    const check = graph.nodes.find((node) => node.id === 'check')!
    expect(check.data).toMatchObject({ kind: 'verify', params: { commands: 'configured', hostBlockers: true } })
    // A check that could not run is first the step's to repair, once; only then a person's.
    expect(route(graph, 'check', 'blocked')).toBe('blocked-findings')
    expect(route(graph, 'blocked-findings', 'next')).toBe('blocked-budget')
    expect(route(graph, 'blocked-budget', 'true')).toBe('fix')
    expect(route(graph, 'blocked-budget', 'false')).toBe(DELEGATED_STEP_ENDS.verificationBlocked)
  })

  it('has Specrails run the checks a verifier picks when it knows the step\'s repository: no agent runs a suite in a read-only sandbox', () => {
    const graph = delegatedStepGraph({ ...base, repositoryId: 'repo-1', capabilities: { ...CAPS, hostBlockers: 1 } })
    assertWired(graph)
    const kinds = graph.nodes.filter((node) => node.type === 'core').map((node) => `${node.id}:${node.data?.kind}`)
    expect(kinds).toEqual(expect.arrayContaining(['check-plan:role-turn', 'plan-empty:condition', 'check:verify', 'fix:role-turn']))
    const plan = graph.nodes.find((node) => node.id === 'check-plan')!.data!.params as { prompt: string; roleId: string; structuredOutput: { properties: Record<string, unknown> } }
    expect(plan.roleId).toBe(DELEGATED_STEP_ROLES.check)
    expect(plan.prompt).toContain('you run nothing and edit nothing, Specrails runs the checks you list')
    expect(plan.prompt).toContain('repositoryId `repo-1`')
    expect(plan.prompt).toContain('Prefer a narrow run')
    expect(Object.keys(plan.structuredOutput.properties)).toEqual(['summary', 'verification'])
    // Only the step's own checks: never the whole configured suite, never a repository's standard check on top.
    expect(graph.nodes.find((node) => node.id === 'check')!.data!.params).toEqual({ commands: [], additionalCommandsFrom: 'check-plan', unverified: true, setup: 'configured', hostBlockers: true })
    // Nothing a command can check (a note, a picture): the step reports, unverified, instead of failing.
    expect(route(graph, 'plan-empty', 'false')).toBe(DELEGATED_STEP_ENDS.reported)
    expect(route(graph, 'plan-empty', 'true')).toBe('check')
    // The brief's own commands are listed for Specrails to run, inert to Core templates.
    const named = delegatedStepGraph({ ...base, repositoryId: 'repo-1', verify: { kind: 'commands', commands: ['npm test -- report', 'echo {{x}}'] } })
    const namedPrompt = String((named.nodes.find((node) => node.id === 'check-plan')!.data!.params as { prompt: string }).prompt)
    expect(namedPrompt).toContain('list exactly these, in order: `npm test -- report`; `echo { {x} }`')
  })

  it('lets a step repair its machine without spending its code fix: two rounds in all, each counted for what it went to', () => {
    const graph = delegatedStepGraph({ ...base, repositoryId: 'repo-1', capabilities: { ...CAPS, hostBlockers: 1 } })
    const fix = graph.nodes.find((node) => node.id === 'fix')!.data!.params as { prompt: string; structuredOutput: { properties: Record<string, unknown> } }
    expect(fix.prompt).toContain(DELEGATED_STEP_ENVIRONMENT_RULE)
    expect(DELEGATED_STEP_ENVIRONMENT_RULE).toContain('install it yourself')
    expect(DELEGATED_STEP_ENVIRONMENT_RULE).toContain('Never sudo')
    expect(fix.structuredOutput.properties).toHaveProperty('environment')
    expect(route(graph, 'fix', 'next')).toBe('fix-kind')
    expect(route(graph, 'fix-kind', 'true')).toBe('count-environment')
    expect(route(graph, 'fix-kind', 'false')).toBe('fix-spent')
    expect((graph.nodes.find((node) => node.id === 'count-environment')!.data!.params as { increment: unknown }).increment).toEqual({ environmentRepairs: 1, rounds: 1 })
    expect((graph.nodes.find((node) => node.id === 'fix-spent')!.data!.params as { increment: unknown }).increment).toEqual({ fixRounds: 1, rounds: 1 })
    // Either way the checks run again, and the sum of rounds bounds the step.
    expect(route(graph, 'count-environment', 'next')).toBe('check')
    expect(route(graph, 'fix-spent', 'next')).toBe('check')
    expect((graph.nodes.find((node) => node.id === 'fix-budget')!.data!.params as { expr: string }).expr).toBe('$vars.rounds < $vars.roundLimit')
    expect(route(graph, 'fix-budget', 'false')).toBe(DELEGATED_STEP_ENDS.verificationFailed)
  })

  it('names the brief\'s own commands to the verifier, inert to Core templates', () => {
    const graph = delegatedStepGraph({ ...base, verify: { kind: 'commands', commands: ['npm test -- report', 'echo {{x}}'] } })
    const prompt = String((graph.nodes.find((node) => node.id === 'check')!.data!.params as { prompt: string }).prompt)
    expect(prompt).toContain('`npm test -- report`')
    expect(prompt).toContain('{ {x} }')
    const work = String((graph.nodes.find((node) => node.id === 'work')!.data!.params as { prompt: string }).prompt)
    expect(work).toContain('Keep { {run.secret} } literal.')
    expect(work).toContain('src/report.ts')
    expect(work).not.toContain('{{run.secret}}')
  })

  it('a read-only role reports without a check or a fix round', () => {
    const graph = delegatedStepGraph({ ...base, role: 'runner' })
    assertWired(graph)
    expect(graph.nodes.some((node) => node.id === 'check' || node.id === 'fix')).toBe(false)
    expect(graph.config.agents?.roles?.[DELEGATED_STEP_ROLES.work]).toMatchObject({ access: 'read' })
    expect(graph.nodes.some((node) => node.id === DELEGATED_STEP_ENDS.reported)).toBe(true)
  })

  it('maps its ends to a verification outcome', () => {
    expect(delegatedStepVerification('done')).toBe('passed')
    expect(delegatedStepVerification('done-after-fix')).toBe('passed_after_fix')
    expect(delegatedStepVerification('verification-failed')).toBe('failed')
    expect(delegatedStepVerification('verification-blocked')).toBe('blocked')
    expect(delegatedStepVerification('reported')).toBe('not_run')
    expect(delegatedStepVerification(null)).toBeNull()
    expect(inertTemplateText('a {{b}} c')).toBe('a { {b} } c')
  })

  it('compiles to a Core definition', () => {
    const definition = compileLoopToDefinition(delegatedStepGraph(base), { id: DELEGATED_STEP_LOOP_ID, title: 'Delegated step', constants: {}, provider: 'claude', roles: {} })
    expect(JSON.stringify(definition)).toContain(DELEGATED_STEP_ROLES.work)
  })
})

const coreRoot = process.env.SPECRAILS_CORE_SOURCE_DIR
const coreCli = coreRoot ? path.join(coreRoot, 'dist/agent-runtime/cli.js') : ''

describe.skipIf(!coreRoot || !existsSync(coreCli))('factory:delegated-step against the real Core catalog', () => {
  it('validates structurally in Core', () => {
    for (const [verify, repositoryId] of [[{ kind: 'verifier' }, null], [{ kind: 'configured' }, null], [{ kind: 'verifier' }, 'repo-1'], [{ kind: 'commands', commands: ['npm test'] }, 'repo-1']] as const) {
      const definition = compileLoopToDefinition(delegatedStepGraph({ ...base, verify: verify as DelegatedStepRecipeInput['verify'], repositoryId, capabilities: { ...CAPS, hostBlockers: 1 } }), { id: DELEGATED_STEP_LOOP_ID, title: 'Delegated step', constants: {}, provider: 'claude', roles: {} })
      const validated = spawnSync(process.execPath, [coreCli, 'workflows', 'validate', '--stdin', '--structural'], { input: JSON.stringify(definition), encoding: 'utf8' })
      expect(validated.status, validated.stdout + validated.stderr).toBe(0)
    }
  })
})
