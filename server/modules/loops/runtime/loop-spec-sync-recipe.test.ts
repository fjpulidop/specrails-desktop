import { describe, expect, it } from 'vitest'
import { REVIEW_SCHEMA } from './loop-flow-spec-recipe'
import { compileLoopToDefinition } from './loop-definition'
import { factoryLoopsForCapabilities, getFactoryLoop } from './loop-factory'
import { CORE_NODE_KINDS, validateLoopGraph, type LoopGraph } from './loop-graph'
import {
  PRE_HAND_OFF_ENVIRONMENT_EXPR, PRE_HAND_OFF_REPAIR_LEFT_EXPR,
  PRE_HAND_OFF_ENDS, PRE_HAND_OFF_LOOP_ID, PRE_REVIEW_GATE_EXPR, PRE_REVIEW_LIMIT, PRE_REVIEW_SCHEMA, SPEC_SYNC_ENDS, SPEC_SYNC_LOOP_ID, preHandOffChecksOf, preHandOffGraph, preHandOffNote, preHandOffReviewNote, preHandOffReviewOf, specHealthNote, specHealthOf, specSyncGraph,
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
    expect(note).toContain('2 test tags in the files this change touched cite a requirement that does not exist (correct the ones this change wrote; leave older ones alone)')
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

  it('ends with a review only when asked, the change was derived, and only once every requirement has a tagged test and the checks pass', () => {
    const graph = preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, review: true, capabilities: ALL })
    expect(validateLoopGraph(graph)).toMatchObject({ valid: true })
    expect(targets(graph, 'check')).toMatchObject({ pass: 'review-gate', fail: PRE_HAND_OFF_ENDS.failed })
    expect(params(graph, 'review-gate')).toEqual({ expr: PRE_REVIEW_GATE_EXPR })
    // A requirement still untested: the agent has work to do first, and that state is not reviewed.
    expect(targets(graph, 'review-gate')).toEqual({ true: 'review', false: PRE_HAND_OFF_ENDS.ready })
    // What it finds is a note, never the verdict of the checks: every outcome ends ready.
    expect(new Set(Object.values(targets(graph, 'review')))).toEqual(new Set([PRE_HAND_OFF_ENDS.ready]))
    const review = params(graph, 'review')
    expect(review.roleId).toBe('reviewer')
    for (const text of ['BEFORE the hand-off', 'the test must DEMONSTRATE the requirement', 'would still pass if the behaviour were removed or ignored', 'issues are BLOCKING only', 'Unrequested change:']) expect(String(review.prompt)).toContain(text)
    // Complete by construction: a line for EVERY requirement, not a free list of what stands out.
    expect(String(review.prompt)).toContain('Go through EVERY ADDED or MODIFIED requirement of the delta specs, one by one, none skipped')
    expect(String(review.prompt)).toContain('<capability>/<requirement-slug> | DEMONSTRATED or NOT DEMONSTRATED | <test file and test name> | <one sentence why>')
    expect((review.structuredOutput as { required: string[] }).required).toEqual(['approved', 'summary', 'issues', 'score', 'unrequested', 'followUps', 'requirements'])
    expect(review.structuredOutput).toEqual(PRE_REVIEW_SCHEMA)
    // The hand-off's own review schema is not touched.
    expect(Object.keys(REVIEW_SCHEMA.properties)).not.toContain('requirements')
    // Not asked for (a checkpoint), no derivation, or a Core with no trace: no review node at all.
    for (const input of [{ derive: true, review: false }, { derive: false, review: true }]) {
      expect(preHandOffGraph({ engine: { provider: 'inherit' }, capabilities: ALL, ...input }).nodes.some((node) => node.id === 'review'), JSON.stringify(input)).toBe(false)
    }
    expect(preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, review: true, capabilities: { ...ALL, requirementTrace: 0 } }).nodes.some((node) => node.id === 'review')).toBe(false)
    expect(JSON.stringify(compileLoopToDefinition(graph, { id: PRE_HAND_OFF_LOOP_ID, title: 'Pre-hand-off check', constants: {}, provider: 'claude', roles: { deriver: { access: 'read' }, reviewer: { access: 'read' } } }))).toContain('"reviewer"')
  })

  it('a second review of the same Intent only verifies what the first one found: a complete review every time never approves', () => {
    const first = String(params(preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, review: true, capabilities: ALL }), 'review').prompt)
    expect(first).toContain('Review completely, once')
    expect(first).not.toContain('RE-REVIEW')
    const again = String(params(preHandOffGraph({ engine: { provider: 'inherit' }, derive: true, review: true, previousIssues: ['tests/a.test.js: passes even if the clock is ignored', 'src/x.ts: keep {{run.secret}} literal'], capabilities: ALL }), 'review').prompt)
    expect(again).toContain('This is a RE-REVIEW. Your previous blocking issues were: (1) tests/a.test.js: passes even if the clock is ignored (2) src/x.ts: keep { {run.secret} } literal')
    expect(again).toContain('Raise a new blocking issue only for a defect a fix introduced')
    expect(again).not.toContain('Review completely, once')
    expect(PRE_REVIEW_LIMIT).toBe(2)
  })

  it('reads what the review said and turns its blocking issues into the note the agent acts on', () => {
    const review = preHandOffReviewOf({ candidateHash: 'c', structured: { approved: false, score: 74, summary: 'Two tests prove nothing.', issues: ['tests/a.test.js: passes even if the clock is ignored', '  ', 'tests/b.test.js: only matches text'], unrequested: [], followUps: ['more cases'] } })!
    expect(review).toEqual({ approved: false, score: 74, summary: 'Two tests prove nothing.', issues: ['tests/a.test.js: passes even if the clock is ignored', 'tests/b.test.js: only matches text'], unrequested: [], judged: 0, notDemonstrated: [] })
    // One line per requirement: how many it judged and which it found not demonstrated.
    const judged = preHandOffReviewOf({ structured: { approved: false, score: 70, summary: 's', issues: ['x'], unrequested: [], followUps: [], requirements: [
      'audio/board-pulse | NOT DEMONSTRATED | tests/synth.test.js pulse | passes with the clock ignored',
      'audio/energy-by-level | not demonstrated | tests/synth.test.js energy | only matches CSS text',
      'menus/theme-option | DEMONSTRATED | tests/themes.test.js stepping | asserts the saved value',
      '   ',
    ] } })!
    expect(judged).toMatchObject({ judged: 3, notDemonstrated: ['audio/board-pulse', 'audio/energy-by-level'] })
    expect(preHandOffReviewNote(review)).toBe("A review of the code and its tests found 2 things the hand-off's review would reject: (1) tests/a.test.js: passes even if the clock is ignored (2) tests/b.test.js: only matches text")
    // Approved with nothing to fix: nothing to tell.
    expect(preHandOffReviewNote(preHandOffReviewOf({ structured: { approved: true, score: 90, summary: 'ok', issues: [], unrequested: [], followUps: [] } })!)).toBeNull()
    // No review ran, or it ended without a verdict: none.
    for (const none of [undefined, null, {}, { structured: { summary: 'x' } }]) expect(preHandOffReviewOf(none)).toBeNull()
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

  it('repairs the machine itself when Core says a check failed for it, once, and says what it installed', () => {
    const graph = preHandOffGraph({ engine: { provider: 'inherit' }, derive: false, capabilities: { engineV2: 1, workflowDefinitions: 1, hostBlockers: 1, environmentRepairSignal: 1 } })
    const route = (source: string, label: string) => graph.edges.find((edge) => edge.source === source && edge.label === label)?.target
    // A failed or blocked check goes through the repair before its verdict stands; nobody has to be watching.
    expect(route('check', 'fail')).toBe('environment-gate')
    expect(route('check', 'blocked')).toBe('blocked-gate')
    expect((graph.nodes.find((node) => node.id === 'environment-gate')!.data!.params as { expr: string }).expr).toBe(`${PRE_HAND_OFF_ENVIRONMENT_EXPR} && ${PRE_HAND_OFF_REPAIR_LEFT_EXPR}`)
    expect(route('environment-gate', 'true')).toBe('environment-repair')
    expect(route('environment-gate', 'false')).toBe(PRE_HAND_OFF_ENDS.failed)
    expect(route('blocked-gate', 'false')).toBe(PRE_HAND_OFF_ENDS.blocked)
    const repair = graph.nodes.find((node) => node.id === 'environment-repair')!.data!.params as { prompt: string; roleId: string }
    // Its own role: it writes to the machine and never needs an OpenSpec change to exist.
    expect(graph.config.agents?.roles?.[repair.roleId]).toMatchObject({ access: 'write', artifacts: 'none', provider: 'inherit' })
    expect(repair.prompt).toContain('Never sudo')
    expect(repair.prompt).toContain('change no file of this worktree')
    // Whatever the turn did, the checks run again, once: the count bounds it.
    for (const outcome of ['next', 'invalid', 'failed']) expect(route('environment-repair', outcome)).toBe('environment-count')
    expect(route('environment-count', 'next')).toBe('check')
    // A Core that does not mark the machine's failures: as before, the verdict stands at once.
    const old = preHandOffGraph({ engine: { provider: 'inherit' }, derive: false, capabilities: { engineV2: 1, workflowDefinitions: 1, hostBlockers: 1 } })
    expect(old.edges.find((edge) => edge.source === 'check' && edge.label === 'fail')?.target).toBe(PRE_HAND_OFF_ENDS.failed)
    expect(old.nodes.some((node) => node.id === 'environment-repair')).toBe(false)
    // What it installed reaches the person and the agent, whatever the verdict.
    const passed = preHandOffChecksOf('pass', { commands: [{ command: 'x', exitCode: 0 }] }, undefined, { structured: { installed: ['Chromium for Playwright (playwright install chromium)', '', 7], summary: 's' } })!
    expect(passed.installed).toEqual(['Chromium for Playwright (playwright install chromium)'])
    expect(preHandOffNote(passed)).toBe('The hand-off checks pass (1 command). Specrails installed on this machine to run them: Chromium for Playwright (playwright install chromium).')
    expect(preHandOffChecksOf('pass', { commands: [] }, undefined, { structured: { installed: [] } })).not.toHaveProperty('installed')
  })

  it('shows the end of what a command printed when it failed and no failure could be named', () => {
    const printed = ['loading', '\u001b[31mERROR: Identifier "Hud" not declared\u001b[0m', '   at: suite:6660', '', 'ERROR: Identifier "Hud" not declared', '   at: suite:6660', 'ERROR: Identifier "Pad" not declared', '   at: suite:6662', ''].join('\n')
    const checks = preHandOffChecksOf('fail', { commands: [
      { command: 'tools/test.sh', args: [], exitCode: 1, durationMs: 1920, failureSummary: [], output: printed },
      // A named failure wins over the output; a command that passed shows nothing of it.
      { command: 'npm', args: ['test'], exitCode: 1, failureSummary: ['1 failed'], output: 'noise' },
      { command: 'npm', args: ['run', 'lint'], exitCode: 0, output: 'all good' },
      { command: 'make', exitCode: 2 },
    ] })!
    // Colour codes gone, blank and repeated lines dropped, oldest first.
    expect(checks.commands.map((command) => command.failures)).toEqual([
      ['loading', 'ERROR: Identifier "Hud" not declared', 'at: suite:6660', 'ERROR: Identifier "Pad" not declared', 'at: suite:6662'],
      ['1 failed'], [], [],
    ])
    expect(preHandOffNote(checks)).toContain('`tools/test.sh` fails: loading | ERROR: Identifier "Hud" not declared | at: suite:6660 | ERROR: Identifier "Pad" not declared | at: suite:6662')
    // A message a tool draws inside a frame keeps its words and loses the frame; lines of rules alone are dropped.
    const framed = ['Error: Executable doesn\'t exist at /cache/chromium', '╔══════════════╗', '║ Looks like the tool was just installed. ║', '║                ║', '║     tool install     ║', '╚══════════════╝', '', '----------------------------------------', 'Ran 4 tests in 0.922s', '', 'FAILED (errors=4)'].join('\n')
    expect(preHandOffChecksOf('fail', { commands: [{ command: 'x', exitCode: 1, output: framed }] })!.commands[0]!.failures).toEqual([
      'Error: Executable doesn\'t exist at /cache/chromium', 'Looks like the tool was just installed.', 'tool install', 'Ran 4 tests in 0.922s', 'FAILED (errors=4)',
    ])
    // Only the last lines of a long output, each cut to a readable length.
    const long = preHandOffChecksOf('fail', { commands: [{ command: 'x', exitCode: 1, output: [...Array.from({ length: 40 }, (_, index) => `line ${index}`), 'y'.repeat(500)].join('\n') }] })!
    expect(long.commands[0]!.failures).toHaveLength(6)
    expect(long.commands[0]!.failures[0]).toBe('line 35')
    expect(long.commands[0]!.failures[5]).toHaveLength(300)
  })
})
