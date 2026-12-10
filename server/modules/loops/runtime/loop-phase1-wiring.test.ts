import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CORE_NODE_KINDS, validateLoopGraph } from './loop-graph'
import { supportsRequirementTrace } from './loop-implement-recipe'
import { flowSpecFeatures } from './loop-flow-spec-recipe'

// Loops phase 1 is built from pieces that each do nothing until a composition root hands them to
// the run: a recipe gate that reads a list, an option the manager only reads, a config key only the
// bridge sends. Each piece has its own behavioural test; this file pins the hand-over itself, so a
// piece cannot go back to being code nobody calls without a test saying so.
const ROOT = path.resolve(__dirname, '../../../..')
const source = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8')
const phase1 = (JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
const pinned = (JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.0.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities

describe('the requirement trace is a piece this Desktop can publish and launch', () => {
  it('knows the kind, so both recipes compile their trace for a Core that announces it and for no other', () => {
    expect(CORE_NODE_KINDS).toContain('requirement-trace')
    expect(supportsRequirementTrace(phase1)).toBe(true)
    expect(flowSpecFeatures(phase1).trace).toBe(true)
    // The pinned Core does not announce it: nothing changes there.
    expect(supportsRequirementTrace(pinned)).toBe(false)
    expect(flowSpecFeatures(pinned).trace).toBe(false)
  })

  it('accepts a graph that carries the piece', () => {
    const graph = { nodes: [
      { id: 'start', type: 'start' as const, position: { x: 0, y: 0 } },
      { id: 'trace', type: 'core' as const, position: { x: 0, y: 100 }, data: { kind: 'requirement-trace' as const, params: { change: '{{run.changeId}}' } } },
      { id: 'done', type: 'end' as const, position: { x: 0, y: 200 }, data: { outcome: 'success' as const } }],
    edges: [{ id: 'e1', source: 'start', target: 'trace' }, ...['clean', 'attention', 'gaps', 'incomplete', 'failed'].map(label => ({ id: `e-${label}`, source: 'trace', target: 'done', label }))],
    config: { maxIterations: 1, timeoutMinutes: 0 } }
    expect(validateLoopGraph(graph).errors.filter(error => error.code === 'INVALID_NODE')).toEqual([])
  })

  it('the client names the same kind (its graph model is a copy of the server\'s list)', () => {
    expect(source('client/src/features/loops/lib/loops-api.ts')).toContain("'requirement-trace'")
  })
})

describe('the composition hands each phase-1 piece to the run', () => {
  it('project loops: in-place continuation under the person\'s setting, and reading outputs back when replies may be re-emitted', () => {
    const loops = source('server/project-context-loops.ts')
    expect(loops).toMatch(/inPlaceContinuation:\s*\(\)\s*=>\s*\(\{\s*enabled:\s*\(\)\s*=>\s*getAutoContinueRuns\(deps\.desktopDb\)\s*\}\)/)
    expect(loops).toMatch(/evidenceOutputs:\s*async\s*\(\)\s*=>[^\n]*capabilities\?\.structuredReemit === 1/)
  })

  it('the runtime bridge sends the resilience switches with the config of every new run', () => {
    expect(source('server/modules/agent-runtime/runtime/agent-runtime-bridge.ts')).toMatch(/applyResilienceSwitches\(config, runtime\.api\?\.capabilities\)/)
  })

  it('the bridge hands Core\'s typed stop to the run, where the diagnosis reads it', () => {
    expect(source('server/modules/agent-runtime/runtime/agent-runtime-bridge.ts')).toContain('result?.stop !== undefined ? { stop: result.stop } : {}')
  })

  it('Continue tells the plan who is continuing and answers with the round it granted', () => {
    const router = source('server/project-router-loop-runs.ts')
    expect(router).toContain('planContinuation(c.db, runId, remedy, probe, diagnosis, { automatic: !!options.automatic })')
    expect(router).toContain("plan.mode === 'fork' && plan.grant ? { grant: plan.grant } : {}")
  })
})
