import { describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { factoryLoopsForCapabilities, getFactoryLoop } from './loop-factory'
import { CORE_NODE_KINDS, validateLoopGraph, type LoopGraph } from './loop-graph'
import {
  PRE_HAND_OFF_ENDS, PRE_HAND_OFF_LOOP_ID, SPEC_SYNC_ENDS, SPEC_SYNC_LOOP_ID, preHandOffChecksOf, preHandOffGraph, preHandOffNote, specHealthNote, specHealthOf, specSyncGraph,
  supportsPreHandOff, supportsSpecSync,
} from './loop-spec-sync-recipe'

const CAPS = { engineV2: 1, workflowDefinitions: 1, deriveChange: 1, deriveAdopt: 1, requirementTrace: 1 }
// The trace piece is gated on this Desktop's own node-kind list as well as on Core's capability.
if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')

const targets = (graph: LoopGraph, source: string) => Object.fromEntries(graph.edges.filter((edge) => edge.source === source).map((edge) => [edge.label, edge.target]))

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

describe('factory:pre-hand-off', () => {
  const ALL = { ...CAPS, hostBlockers: 1, verificationFlakyConfirm: 1 }
  const params = (graph: LoopGraph, id: string) => graph.nodes.find((node) => node.id === id)?.data?.params as Record<string, unknown>

  it('needs only the workflow engine, and is never listed or launchable from the gallery', () => {
    expect(supportsPreHandOff({ engineV2: 1, workflowDefinitions: 1 })).toBe(true)
    expect(supportsPreHandOff({ engineV2: 1 })).toBe(false)
    expect(factoryLoopsForCapabilities(ALL).some((loop) => loop.id === PRE_HAND_OFF_LOOP_ID)).toBe(false)
    expect(getFactoryLoop(PRE_HAND_OFF_LOOP_ID, ALL)).toBeUndefined()
  })

  it('runs the hand-off\'s own first verification and nothing else when Specrails does not keep the spec', () => {
    const graph = preHandOffGraph({ engine: { provider: 'inherit' }, derive: false, capabilities: ALL })
    expect(validateLoopGraph(graph)).toMatchObject({ valid: true })
    expect(graph.nodes.filter((node) => node.type === 'core').map((node) => node.id)).toEqual(['init', 'check'])
    expect(params(graph, 'check')).toEqual({ commands: 'configured', setup: 'configured', hostBlockers: true, flakyConfirm: 'auto' })
    expect(targets(graph, 'check')).toEqual({ pass: PRE_HAND_OFF_ENDS.ready, fail: PRE_HAND_OFF_ENDS.failed, failed: PRE_HAND_OFF_ENDS.failed, blocked: PRE_HAND_OFF_ENDS.blocked })
    expect(graph.config).toMatchObject({ change: 'none', deliveryRequiresVerified: false })
    // No model anywhere: only assign and verify.
    expect(graph.nodes.filter((node) => node.type === 'core').map((node) => node.data?.kind)).toEqual(['assign', 'verify'])
  })

  it('with the scribe on it derives and traces first, runs the checks the derivation proposed too, and a derivation that fails never stops them', () => {
    const graph = preHandOffGraph({ engine: { provider: 'claude', model: 'haiku' }, derive: true, capabilities: ALL })
    expect(validateLoopGraph(graph)).toMatchObject({ valid: true })
    expect(params(graph, 'derive')).toMatchObject({ adopt: true, change: '{{run.changeId}}' })
    expect(targets(graph, 'derive')).toEqual({ pass: 'trace', fail: 'repair-guard' })
    expect(targets(graph, 'repair-guard')).toEqual({ true: 'repair-count', false: 'check' })
    expect(new Set(Object.values(targets(graph, 'trace')))).toEqual(new Set(['check']))
    expect(params(graph, 'check')).toMatchObject({ commands: 'configured', setup: 'configured', additionalCommandsFrom: 'derive' })
    expect(graph.config).toMatchObject({ change: 'new' })
    expect(graph.config.agents?.agents.architect).toEqual({ provider: 'claude', model: 'haiku' })
    // A Core that cannot keep the spec: the checks alone, whatever was asked.
    const old = preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, capabilities: { engineV2: 1, workflowDefinitions: 1 } })
    expect(old.nodes.filter((node) => node.type === 'core').map((node) => node.id)).toEqual(['init', 'check'])
    expect(params(old, 'check')).toEqual({ commands: 'configured', setup: 'configured' })
    expect(targets(old, 'check')).toEqual({ pass: PRE_HAND_OFF_ENDS.ready, fail: PRE_HAND_OFF_ENDS.failed, failed: PRE_HAND_OFF_ENDS.failed })
  })

  it('every end is a success of the run: a failing check is its result, not a failed step', () => {
    const graph = preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, capabilities: ALL })
    for (const end of Object.values(PRE_HAND_OFF_ENDS)) expect(graph.nodes.find((node) => node.id === end)!.data, end).toMatchObject({ outcome: 'success', requiresVerified: false })
    const definition = compileLoopToDefinition(graph, { id: PRE_HAND_OFF_LOOP_ID, title: 'Pre-hand-off check', constants: {}, provider: 'claude', roles: { deriver: { access: 'read' } } })
    expect(JSON.stringify(definition)).toContain('"verify"')
  })

  it('reads what the checks said: each command, whether it passed, and the lines that say why it did not', () => {
    const output = { valid: false, candidateHash: 'abc', summary: '1 of 2 commands failed', commands: [
      { command: 'npm', args: ['test'], exitCode: 0, durationMs: 1291, failureSummary: ['ignored'] },
      { command: 'npm', args: ['run', 'test:e2e'], exitCode: 1, durationMs: 85_774, failureSummary: ['Error: expect(locator).toBeVisible() failed', 'Error: element(s) not found'] },
    ] }
    const checks = preHandOffChecksOf('fail', output)!
    expect(checks).toEqual({ verdict: 'failed', candidateHash: 'abc', summary: '1 of 2 commands failed', uncovered: [], commands: [
      { repositoryId: null, command: 'npm test', ok: true, seconds: 1, failures: [] },
      { repositoryId: null, command: 'npm run test:e2e', ok: false, seconds: 86, failures: ['Error: expect(locator).toBeVisible() failed', 'Error: element(s) not found'] },
    ] })
    expect(preHandOffNote(checks)).toBe('The hand-off checks fail: `npm run test:e2e` fails: Error: expect(locator).toBeVisible() failed | Error: element(s) not found.')
    expect(preHandOffChecksOf('pass', { commands: [{ command: 'npm', args: ['test'], exitCode: 0 }] })).toMatchObject({ verdict: 'passed', commands: [{ ok: true, seconds: null }] })
    const blocked = preHandOffChecksOf('blocked', { valid: false, reason: 'No verification command to run', blocker: { reason: 'no verification command is configured' } })!
    expect(blocked).toMatchObject({ verdict: 'blocked', commands: [], summary: 'No verification command to run' })
    expect(preHandOffNote(blocked)).toBe('The hand-off checks could not run here: No verification command to run.')
    // A blocker in the output is a check that could not run, even when the outcome did not say so.
    expect(preHandOffChecksOf('fail', { valid: false, summary: 'No check covers web.', blocker: { reason: 'web has no check the run can execute' } })).toMatchObject({ verdict: 'blocked', summary: 'No check covers web.' })
    // Several repositories: each command keeps where it ran (named by Core, or told from its working directory),
    // the note for the agent says so, and a repository no check covers is listed.
    const multi = preHandOffChecksOf('fail', { commands: [
      { command: 'npm', args: ['test'], exitCode: 0, repositoryId: 'r-api' },
      { command: 'npm', args: ['test'], exitCode: 1, cwd: '/steps/web/packages/app', failureSummary: ['1 failed'] },
    ] }, (cwd) => (cwd.startsWith('/steps/web') ? 'r-web' : null))!
    expect(multi.commands.map((command) => [command.repositoryId, command.ok])).toEqual([['r-api', true], ['r-web', false]])
    expect(preHandOffNote(multi)).toBe('The hand-off checks fail: `npm test` (repository r-web) fails: 1 failed.')
    expect(preHandOffChecksOf('blocked', { summary: 'No check covers docs.', uncoveredRepositories: ['r-docs', 7], blocker: { reason: 'docs has no check' } })).toMatchObject({ verdict: 'blocked', uncovered: ['r-docs'] })
    expect(preHandOffChecksOf('pass', null)).toBeNull()
  })
})
