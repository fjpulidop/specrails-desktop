import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { factoryLoopsForCapabilities, getFactoryLoop } from './loop-factory'
import { effectivePieceOutcomes, validateLoopGraph, type LoopGraph } from './loop-graph'
import {
  DELEGATED_STEP_ENDS, DELEGATED_STEP_LOOP_ID, DELEGATED_STEP_ROLES, delegatedStepGraph, delegatedStepVerification, inertTemplateText, supportsDelegatedSteps,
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
    expect(fixBudget.set.fixLimit).toBe(1)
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
    expect(graph.edges.some((edge) => edge.source === 'check' && edge.label === 'blocked' && edge.target === DELEGATED_STEP_ENDS.verificationBlocked)).toBe(true)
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
    for (const verify of [{ kind: 'verifier' }, { kind: 'configured' }] as const) {
      const definition = compileLoopToDefinition(delegatedStepGraph({ ...base, verify }), { id: DELEGATED_STEP_LOOP_ID, title: 'Delegated step', constants: {}, provider: 'claude', roles: {} })
      const validated = spawnSync(process.execPath, [coreCli, 'workflows', 'validate', '--stdin', '--structural'], { input: JSON.stringify(definition), encoding: 'utf8' })
      expect(validated.status, validated.stdout + validated.stderr).toBe(0)
    }
  })
})
