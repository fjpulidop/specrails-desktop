import { describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { factoryLoopsForCapabilities, getFactoryLoop } from './loop-factory'
import { CORE_NODE_KINDS, validateLoopGraph } from './loop-graph'
import { SPEC_SYNC_ENDS, SPEC_SYNC_LOOP_ID, specHealthNote, specHealthOf, specSyncGraph, supportsSpecSync } from './loop-spec-sync-recipe'

const CAPS = { engineV2: 1, workflowDefinitions: 1, deriveChange: 1, deriveAdopt: 1, requirementTrace: 1 }
// The trace piece is gated on this Desktop's own node-kind list as well as on Core's capability.
if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')

const targets = (graph: ReturnType<typeof specSyncGraph>, source: string) => Object.fromEntries(graph.edges.filter((edge) => edge.source === source).map((edge) => [edge.label, edge.target]))

describe('factory:spec-sync', () => {
  it('needs the Core that keeps a content record, and is never listed or launchable from the gallery', () => {
    expect(supportsSpecSync(CAPS)).toBe(true)
    for (const missing of ['engineV2', 'workflowDefinitions', 'deriveChange', 'deriveAdopt']) expect(supportsSpecSync({ ...CAPS, [missing]: 0 }), missing).toBe(false)
    expect(supportsSpecSync(undefined)).toBe(false)
    expect(factoryLoopsForCapabilities(CAPS).some((loop) => loop.id === SPEC_SYNC_LOOP_ID)).toBe(false)
    expect(getFactoryLoop(SPEC_SYNC_LOOP_ID, CAPS)).toBeUndefined()
  })

  it('derives with adopt, repairs once, traces, and verifies or reviews nothing', () => {
    const graph = specSyncGraph({ engine: { provider: 'inherit' }, capabilities: CAPS })
    expect(validateLoopGraph(graph)).toMatchObject({ valid: true })
    const derive = graph.nodes.find((node) => node.id === 'derive')!
    expect(derive.data).toMatchObject({ kind: 'derive-change', params: { change: '{{run.changeId}}', summaryPath: 'flow-summary.md', adopt: true } })
    expect(targets(graph, 'derive')).toEqual({ pass: 'trace', fail: 'repair-guard' })
    expect(targets(graph, 'repair-guard')).toEqual({ true: 'repair-count', false: SPEC_SYNC_ENDS.failed })
    expect(targets(graph, 'repair-count')).toMatchObject({ next: 'derive' })
    // The trace reports; no outcome of it fails the sync.
    expect(new Set(Object.values(targets(graph, 'trace')))).toEqual(new Set([SPEC_SYNC_ENDS.synced]))
    expect(graph.nodes.filter((node) => node.type === 'core').map((node) => node.data?.kind)).not.toEqual(expect.arrayContaining(['verify', 'role-turn', 'openspec-archive']))
    expect(graph.nodes.find((node) => node.id === SPEC_SYNC_ENDS.synced)!.data).toMatchObject({ outcome: 'success', requiresVerified: false })
    expect(graph.nodes.find((node) => node.id === SPEC_SYNC_ENDS.failed)!.data).toMatchObject({ outcome: 'failure' })
    // One change, named like the hand-off's: the run owns it.
    expect(graph.config).toMatchObject({ change: 'new', deliveryRequiresVerified: false })
  })

  it('goes without the trace on a Core that has none', () => {
    const graph = specSyncGraph({ engine: { provider: 'inherit' }, capabilities: { ...CAPS, requirementTrace: 0 } })
    expect(graph.nodes.some((node) => node.id === 'trace')).toBe(false)
    expect(targets(graph, 'derive')).toEqual({ pass: SPEC_SYNC_ENDS.synced, fail: 'repair-guard' })
  })

  it('runs the derivation on the scribe\'s engine when the person chose one, else on the mission\'s', () => {
    expect(specSyncGraph({ engine: { provider: 'inherit' }, capabilities: CAPS }).config.agents?.agents.architect).toEqual({ provider: 'inherit' })
    expect(specSyncGraph({ engine: { provider: 'claude', model: 'haiku', effort: 'low' }, capabilities: CAPS }).config.agents?.agents.architect).toEqual({ provider: 'claude', model: 'haiku', effort: 'low' })
  })

  it('compiles to a Core definition with the deriver role', () => {
    const definition = compileLoopToDefinition(specSyncGraph({ engine: { provider: 'inherit' }, capabilities: CAPS }), { id: SPEC_SYNC_LOOP_ID, title: 'Spec sync', constants: {}, provider: 'claude', roles: { deriver: { access: 'read' } } })
    expect(JSON.stringify(definition)).toContain('"derive-change"')
    expect(JSON.stringify(definition)).toContain('"adopt":true')
  })
})

describe('spec health', () => {
  const derive = { change: 'dunes', adopted: false, derivation: { files: 40, explained: 39, unexplainedFiles: ['docs/NOTES.md'], decisions: 12, decisionsAccounted: 10, unaccountedDecisions: [{ id: 'D-004', text: 'gates do not save' }, { id: 'D-009', text: 'bats take turns' }], requirementsAdded: 6, requirementsModified: 2 } }
  const trace = { requirements: { touched: 8, tagged: 5, untested: [{ id: 'route/gates', name: 'Gates' }, { id: 'route/bats', name: 'Bats' }, { id: 'cart/ride', name: 'Ride' }] }, counts: { unknownTagsChanged: 2 } }

  it('reads the figures of a sync from its derive and trace outputs', () => {
    expect(specHealthOf({ derive, trace })).toEqual({
      change: 'dunes', adopted: false,
      files: { changed: 40, explained: 39, unexplained: ['docs/NOTES.md'] },
      decisions: { total: 12, accounted: 10, missing: [{ id: 'D-004', text: 'gates do not save' }, { id: 'D-009', text: 'bats take turns' }] },
      requirements: { added: 6, modified: 2, touched: 8, tagged: 5, untested: [{ id: 'route/gates', name: 'Gates' }, { id: 'route/bats', name: 'Bats' }, { id: 'cart/ride', name: 'Ride' }], unknownTags: 2 },
    })
  })

  it('is tolerant: no derivation is no health, and a missing trace is missing figures, never zeros', () => {
    expect(specHealthOf({})).toBeNull()
    expect(specHealthOf({ derive: { change: 'x' } })).toBeNull()
    const bare = specHealthOf({ derive: { change: 'x', adopted: true, derivation: { files: 3, explained: 3, unexplainedFiles: [] } } })!
    expect(bare).toMatchObject({ adopted: true, decisions: { total: 0, accounted: 0, missing: [] }, requirements: { touched: null, tagged: null, untested: [], unknownTags: null } })
    expect(specHealthNote(bare)).toBeNull()
  })

  it('says in one line what the spec still misses, naming the ids the agent must act on', () => {
    const note = specHealthNote(specHealthOf({ derive, trace })!)!
    expect(note).toContain('3 requirements with no tagged test (route/gates, route/bats, cart/ride)')
    expect(note).toContain('2 test tags naming no requirement')
    expect(note).toContain('2 decisions the spec does not record yet (D-004, D-009)')
    expect(note).toContain('1 changed file the spec does not explain')
    expect(note.split('\n')).toHaveLength(1)
  })
})
