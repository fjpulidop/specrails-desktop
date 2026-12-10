import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { archiveReverifyExpr, CHECKS_DECISION_NODES, configurableImplementGraph, DECISION_OPTIONS, IMPLEMENT_CHECKS_STOP_ENDS, IMPLEMENT_PERSON_STOP_END, INTERMITTENT_FIRST_EXPR, PERSON_DECISION_EXPR, PREFLIGHT_NEEDED_EXPR, DEVELOPER_SELF_REVIEW, ENVIRONMENT_REPAIR_EXPR, IMPLEMENT_FLAKY_PASS_NODES, IMPLEMENT_OPEN_FINDINGS_END, OPEN_FINDINGS_ELIGIBLE_EXPR, PERSON_DECISION_LIMIT, PLAN_REPAIR_LIMIT, READ_ROLE_RETRY, RECEIPT_CARRY_DEFAULT, REVIEWED_GREEN_EXPR, TRACE_NOT_COMPUTED, TRACE_REPAIR_LIMIT, UNBLOCK_LIMIT, UNREPRODUCED_REVERIFY_EXPR, UNSETTLED_RED_EXPR, VERIFICATION_PROPOSAL_RULE, pickedOption, supportsRequirementTrace, traceReturnExpr, TRACE_BUDGET_EXPR, REVERIFY_REQUEST_VARS, PERSON_REVERIFY_VARS, RECIPE_REVERIFY_VARS, IMPLEMENT_MAX_TRANSITIONS, IMPLEMENT_EXTENDED_MAX_TRANSITIONS, supportsRequestedReverify, supportsDeclaredUntestable, withReceiptCarryMode, type ImplementRecipeOptions } from './loop-implement-recipe'
import { BROWSER_PLAN_AVAILABLE, BROWSER_PLAN_UNAVAILABLE, BROWSER_REVIEW_UNAVAILABLE, HOST_BROWSER_PLAN_TOKEN, HOST_BROWSER_REVIEW_TOKEN } from './loop-host-facts'
import { factoryLoopsForCapabilities } from './loop-factory'
import { compileLoopToDefinition } from './loop-definition'
import { CORE_NODE_KINDS } from './loop-graph'
import { recipeBudgets, spentBudgetAt } from './lineage-budget'
import { CHECKS_STOP_ENDS, PERSON_STOP_END } from '../../delivery/runtime/run-continuation'
import { walkDefinition, type Script, type Step, type WalkState } from './__fixtures__/flow-spec-walk'

it('defines agent roles, schemas, decisions and approval as editable loop data without Core phases', () => {
  const graph = configurableImplementGraph()
  const turns = graph.nodes.filter(node => node.data?.kind === 'role-turn')
  expect(turns.map(node => node.data!.params!.roleId)).toEqual(['plan', 'build', 'build', 'assess', 'correct'])
  expect(turns.every(node => !('phase' in node.data!.params!))).toBe(true)
  expect(graph.nodes.some(node => ['implementation', 'implementation-step'].includes(String(node.data?.kind)))).toBe(false)
  expect(graph.config.journal).toBe('ledger-only')
  expect(graph.config.ticketScope).toBe('all')
  expect(graph.config.reviewerStepId).toBe('reviewer')
  expect(graph.nodes.find(node => node.id === 'approve')!.data!.params).toMatchObject({ bindCandidate: true, enabled: false })
  const definition = compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  expect(definition.roles.sort()).toEqual(['assess', 'build', 'correct', 'plan'])
  expect(definition.nodes.archive.params).toMatchObject({ requiresVerified: true })
})
it('ends on a deterministic OpenSpec archive rejection instead of cycling verify → review → archive', () => {
  const graph = configurableImplementGraph()
  const edge = (source: string, label: string) => graph.edges.find(item => item.source === source && item.label === label)?.target
  expect(edge('archive', 'failed')).toBe('archive-retry')
  const retry = graph.nodes.find(node => node.id === 'archive-retry')!
  expect(retry.data!.params!.expr).toBe('exists($outputs.archive.reason) && ($outputs.archive.reason == "unverified" || $outputs.archive.reason == "candidate_changed") && $vars.archiveRetries < 2')
  expect([edge('archive-retry', 'true'), edge('archive-retry', 'false')]).toEqual(['count-archive-retry', 'archive-failed'])
  expect(edge('count-archive-retry', 'next')).toBe('verify')
  expect(graph.nodes.find(node => node.id === 'count-archive-retry')!.data!.params).toEqual({ increment: { archiveRetries: 1 } })
  expect(graph.nodes.find(node => node.id === 'initialize-corrections')!.data!.params!.set).toMatchObject({ archiveRetries: 0 })
  expect(graph.nodes.find(node => node.id === 'archive-failed')!.data).toMatchObject({ outcome: 'failure', reason: expect.stringContaining('could not archive change {{run.changeId}}') })
  const definition = compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  expect(definition.nodes['archive-failed']).toMatchObject({ kind: 'end' })
})
it('bounds plan repairs after a failed OpenSpec validation instead of re-planning until the iteration budget runs out', () => {
  const graph = configurableImplementGraph()
  const edge = (source: string, label: string) => graph.edges.find(item => item.source === source && item.label === label)?.target
  const params = (id: string) => graph.nodes.find(node => node.id === id)!.data!.params
  expect(graph.edges.find(item => item.source === 'start')!.target).toBe('initialize-plan')
  expect(params('initialize-plan')).toEqual({ set: { planRepairs: 0, planRepairLimit: PLAN_REPAIR_LIMIT } })
  expect(edge('initialize-plan', 'next')).toBe('architect')
  expect(edge('validate', 'fail')).toBe('plan-repair-budget')
  // A plan the artifact contract refuses at freeze shares the same repair budget.
  expect(edge('freeze', 'fail')).toBe('plan-repair-budget')
  expect(params('plan-repair-budget')!.expr).toBe('$vars.planRepairs < $vars.planRepairLimit')
  expect([edge('plan-repair-budget', 'true'), edge('plan-repair-budget', 'false')]).toEqual(['count-plan-repair', 'plan-invalid'])
  expect(params('count-plan-repair')).toEqual({ increment: { planRepairs: 1 } })
  expect(edge('count-plan-repair', 'next')).toBe('architect')
  expect(graph.nodes.find(node => node.id === 'plan-invalid')!.data).toMatchObject({ outcome: 'failure', reason: expect.stringContaining('## Purpose') })
  // The architect learns that main specs are read-only and how to avoid a legacy one.
  expect(String(params('architect')!.prompt)).toContain('put these requirements in a delta for a new capability')
  const definition = compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  expect(definition.nodes['plan-invalid']).toMatchObject({ kind: 'end' })
})
it('uses configurable recipes only when Core advertises the generic capabilities', () => {
  const old = factoryLoopsForCapabilities({ engineV2: 1, workflowDefinitions: 1, implementationSteps: 1 }).find(loop => loop.id === 'factory:implement')!
  expect(old.graph.nodes.some(node => node.data?.kind === 'implementation-step')).toBe(true)
  const latest = factoryLoopsForCapabilities({ engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }).find(loop => loop.id === 'factory:implement')!
  expect(latest.graph.nodes.some(node => node.data?.kind === 'role-turn')).toBe(true)
  // Declared recipe roles follow the engine's built-in definitions until the user edits them.
  expect(latest.graph.config.agents!.roles!.build.prompt).toBe('inherit:developer')
})

describe('host blockers', () => {
  const paired = { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1, hostBlockers: 1, setupCommands: 1 }
  const compile = (graph: ReturnType<typeof configurableImplementGraph>) => compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  it('opts both verify nodes into host blockers and routes blocked to a dedicated end with the structured blocker', () => {
    const graph = configurableImplementGraph(paired)
    const definition = compile(graph)
    for (const id of ['verify', 'verify-archive']) {
      expect(definition.nodes[id].params).toMatchObject({ commands: 'configured', additionalCommandsFrom: 'architect', setup: 'configured', hostBlockers: true })
      expect(definition.nodes[id].ends).toMatchObject({ blocked: id === 'verify' ? 'host-blocked' : 'host-blocked-archive' })
    }
    expect(definition.nodes['host-blocked'].params).toMatchObject({ outcome: 'failure', blockerFrom: 'verify', reason: expect.stringContaining('Host blocker ({{outputs.verify.blocker.kind}}): {{outputs.verify.blocker.reason}}. Required action: {{outputs.verify.blocker.requiredAction}}') })
    expect(definition.nodes['host-blocked-archive'].params).toMatchObject({ blockerFrom: 'verify-archive' })
    expect(definition.nodes['fixer-blocked'].params).toMatchObject({ outcome: 'failure', blockerFrom: 'fixer', reason: expect.stringContaining('Fixer reported a host blocker ({{outputs.fixer.structured.blocker.kind}})') })
    expect(factoryLoopsForCapabilities(paired).find(loop => loop.id === 'factory:implement')!.graph.nodes.some(node => node.id === 'host-blocked')).toBe(true)
  })
  it('routes a fixer-declared blocker to its kind check before the progress check, on every Core generation', () => {
    for (const capabilities of [paired, { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }]) {
      const definition = compile(configurableImplementGraph(capabilities))
      expect(definition.nodes.fixer.ends.next).toBe('correction-blocker')
      expect(definition.nodes['correction-blocker'].params.expr).toBe('exists($outputs.fixer.structured.blocker) && $outputs.fixer.structured.blocker != null')
      expect(definition.nodes['correction-blocker'].ends).toEqual({ true: 'fixer-blocker-kind', false: 'correction-progress' })
      expect(definition.nodes['correction-progress'].ends).toEqual({ true: 'tasks', false: 'correction-environment' })
      expect(definition.nodes['correction-environment'].ends).toEqual({ true: 'mark-environment-reverify', false: 'correction-stalled' })
      const schema = definition.nodes.fixer.params.structuredOutput as { required: string[]; properties: { blocker: { properties: { kind: { enum: string[] } }; required: string[] } } }
      expect(schema.required).toEqual(['summary', 'incomplete'])
      expect(schema.properties.blocker.properties.kind.enum).toEqual(['network', 'credential', 'environment-variable', 'toolchain', 'setup', 'environment', 'scope'])
      expect(schema.properties.blocker.required).toEqual(['kind', 'requiredAction'])
      expect(definition.nodes.developer.params.structuredOutput).toMatchObject({ properties: { blocker: expect.any(Object) } })
    }
    for (const id of ['developer', 'fixer']) expect(compile(configurableImplementGraph(paired)).nodes[id].params.verificationProposalsFrom).toBe('architect')
  })
  it('bounds the developer loop: incomplete tasks retry only with progress and budget', () => {
    for (const capabilities of [paired, { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }]) {
      const definition = compile(configurableImplementGraph(capabilities))
      expect(definition.nodes.developer.ends.next).toBe('developer-blocker')
      expect(definition.nodes.developer.params.prompt).toContain('return the structured blocker')
      expect(definition.nodes['developer-blocker'].ends).toEqual({ true: 'developer-blocker-kind', false: 'tasks' })
      // Incomplete tasks never route straight back to the developer.
      expect(definition.nodes.tasks.ends).toMatchObject({ pass: 'verify', fail: 'implementation-budget' })
      expect(definition.nodes['initialize-corrections'].params).toMatchObject({ set: { implementationAttempts: 0, implementationLimit: 3 } })
      expect(definition.nodes['implementation-budget'].ends).toEqual({ true: 'implementation-progress', false: 'unblock-budget' })
      expect(definition.nodes['implementation-progress'].params.expr).toBe('!exists($vars.lastImplementationHash) || $outputs.developer.candidateHash != $vars.lastImplementationHash')
      expect(definition.nodes['implementation-progress'].ends).toEqual({ true: 'begin-implementation', false: 'unblock-budget' })
      expect(definition.nodes['begin-implementation'].params).toMatchObject({ increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}' } })
      expect(definition.nodes['begin-implementation'].ends).toMatchObject({ next: 'developer' })
      for (const end of ['implementation-stalled', 'implementation-exhausted']) expect(definition.nodes[end].params).toMatchObject({ outcome: 'failure', reason: expect.stringContaining('{{outputs.unblock.structured.incomplete}}') })
      expect(definition.nodes['developer-blocked'].params).toMatchObject({ outcome: 'failure', reason: expect.stringContaining('{{outputs.developer.structured.blocker.requiredAction}}') })
    }
    expect(compile(configurableImplementGraph(paired)).nodes['developer-blocked'].params).toMatchObject({ blockerFrom: 'developer' })
  })
  it('never fails on a resolvable stall: unblock turns with the run tools come first', () => {
    for (const capabilities of [paired, { ...paired, humanTasks: 1 }, { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }]) {
      const definition = compile(configurableImplementGraph(capabilities))
      const ends = (id: string) => definition.nodes[id].ends
      expect(definition.nodes['initialize-corrections'].params).toMatchObject({ set: { unblockAttempts: 0, unblockLimit: UNBLOCK_LIMIT, humanChecks: expect.any(String) } })
      expect(UNBLOCK_LIMIT).toBe(2)
      expect(definition.nodes['unblock-budget'].params.expr).toBe('$vars.unblockAttempts < $vars.unblockLimit')
      expect(ends('unblock-budget')).toEqual({ true: 'count-unblock', false: 'stall-kind' })
      expect(ends('count-unblock')).toMatchObject({ next: 'unblock' })
      // The unblock turn is a write turn of the developer role with the developer's own account and the tools.
      expect(definition.nodes.unblock.params).toMatchObject({ roleId: 'build' })
      const prompt = String(definition.nodes.unblock.params.prompt)
      for (const text of ['{{outputs.developer.structured.incomplete}}', '{{outputs.developer.structured.summary}}', '$SPECRAILS_BROWSE', 'install it', '$PORT']) expect(prompt).toContain(text)
      expect(ends('unblock')).toMatchObject({ next: 'unblock-blocker' })
      expect(ends('unblock-blocker')).toEqual({ true: 'unblock-blocked', false: 'unblock-tasks' })
      // Finished (or only human checks left) → host verification → reviewer → delivery; never failed.
      expect(definition.nodes['unblock-tasks'].params).toMatchObject({ action: 'check', requireCompletedTasks: true })
      expect(ends('unblock-tasks')).toMatchObject({ pass: 'capture-human-checks', fail: 'unblock-budget' })
      expect(definition.nodes['capture-human-checks'].params).toEqual({ set: { humanChecks: '{{outputs.unblock.structured.humanChecks}}' } })
      expect(ends('capture-human-checks')).toMatchObject({ next: 'verify' })
      expect(ends('stall-kind')).toEqual({ true: 'implementation-exhausted', false: 'implementation-stalled' })
      // The reviewer hands the remaining checks to the person instead of rejecting for them.
      const reviewer = definition.nodes.reviewer.params
      expect(String(reviewer.prompt)).toContain('{{run.humanChecks}}')
      expect(String(reviewer.prompt)).toContain('brief.humanChecks')
      expect((reviewer.structuredOutput as { properties: Record<string, unknown> }).properties.brief).toMatchObject({ required: ['humanChecks'] })
      // A reviewer that omits the brief (a terse model, an older fixture) still reviews: the brief is advisory, never a schema failure.
      expect((reviewer.structuredOutput as { required: string[] }).required).not.toContain('brief')
      for (const id of ['developer', 'fixer', 'unblock']) expect(String(definition.nodes[id].params.prompt)).toContain('$SPECRAILS_BROWSE')
      expect(String(definition.nodes.architect.params.prompt)).toContain('completable AND checkable by the run itself')
    }
  })
  it('lets write roles ask the person a decision only on a Core that advertises roleDecisions', () => {
    const asking = compile(configurableImplementGraph({ ...paired, roleDecisions: 1 }))
    for (const id of ['developer', 'unblock', 'fixer']) expect(asking.nodes[id].params).toMatchObject({ decisions: 'ask' })
    for (const id of ['architect', 'reviewer']) expect(asking.nodes[id].params).not.toHaveProperty('decisions')
    const older = compile(configurableImplementGraph(paired))
    for (const id of ['developer', 'unblock', 'fixer']) expect(older.nodes[id].params).not.toHaveProperty('decisions')
  })
  it('sends an unchanged candidate back to review when the fixer settled a decision with the person (bench5)', () => {
    const asking = compile(configurableImplementGraph({ ...paired, roleDecisions: 1 }))
    expect(asking.nodes['correction-progress'].ends).toMatchObject({ true: 'tasks', false: 'correction-environment' })
    expect(asking.nodes['correction-environment'].ends).toMatchObject({ true: 'mark-environment-reverify', false: 'correction-decided' })
    expect(asking.nodes['correction-decided'].params).toEqual({ expr: 'exists($outputs.fixer.decisions) && $outputs.fixer.decisions.length > 0' })
    expect(asking.nodes['correction-decided'].ends).toMatchObject({ true: 'reviewer', false: 'correction-stalled' })
    const older = compile(configurableImplementGraph(paired))
    expect(older.nodes['correction-environment'].ends).toMatchObject({ false: 'correction-stalled' })
    expect(older.nodes).not.toHaveProperty('correction-decided')
  })
  it('verifies an unchanged candidate again once when the fixer repaired the environment (bench5 D7), within the correction budget', () => {
    const definition = compile(configurableImplementGraph(paired))
    expect(definition.nodes['correction-environment'].params).toEqual({ expr: ENVIRONMENT_REPAIR_EXPR })
    expect(ENVIRONMENT_REPAIR_EXPR).toContain('$outputs.verify.valid == false')
    expect(ENVIRONMENT_REPAIR_EXPR).toContain('$outputs.verify.environmentFailure == true')
    expect(ENVIRONMENT_REPAIR_EXPR).toContain('matches($outputs.fixer.structured.environmentRepair, /\\S/)')
    expect(ENVIRONMENT_REPAIR_EXPR).toContain('$vars.environmentReverified != $outputs.verify.candidateHash')
    expect(definition.nodes['mark-environment-reverify']).toMatchObject({ kind: 'assign', params: { set: { environmentReverified: '{{outputs.verify.candidateHash}}' } }, ends: { next: 'verify' } })
    // The re-verification goes through the ordinary failure path: its correction is counted again.
    expect(definition.nodes.verify.ends).toMatchObject({ fail: 'correction-context' })
    const fixer = definition.nodes.fixer.params as { prompt: string; structuredOutput: { properties: Record<string, unknown>; required: string[] } }
    expect(fixer.structuredOutput.properties).toHaveProperty('environmentRepair')
    expect(fixer.structuredOutput.required).not.toContain('environmentRepair')
    expect(fixer.prompt).toContain('environmentRepair')
    expect(definition.nodes.developer.params.structuredOutput).not.toMatchObject({ properties: { environmentRepair: expect.anything() } })
  })
  it('asks the reviewer to mark advice and out-of-scope findings only on a Core with reviewTriage 2', () => {
    expect(String(compile(configurableImplementGraph({ ...paired, reviewTriage: 2 })).nodes.reviewer.params.prompt)).toContain('`[advice] `')
    for (const reviewTriage of [undefined, 1]) expect(String(compile(configurableImplementGraph({ ...paired, ...(reviewTriage ? { reviewTriage } : {}) })).nodes.reviewer.params.prompt)).not.toContain('[advice]')
  })
  it('offers planner choices and approval rejection only on a Core that advertises questionOptions', () => {
    const structured = compile(configurableImplementGraph({ ...paired, questionOptions: 1 }))
    expect(structured.nodes.clarify.params).toMatchObject({ asker: 'architect', optionsFrom: 'architect', endsRun: ['not-here'] })
    expect(String(structured.nodes.architect.params.prompt)).toContain('questionOptions')
    expect((structured.nodes.architect.params.structuredOutput as { properties: Record<string, unknown>; required: string[] }).properties).toHaveProperty('questionOptions')
    expect((structured.nodes.architect.params.structuredOutput as { required: string[] }).required).not.toContain('questionOptions')
    expect(structured.nodes['approval-policy'].ends).toMatchObject({ false: 'rejected' })
    expect(String(structured.nodes.rejected.params.reason)).toContain('{{outputs.approve.response.reason}}')
    const older = compile(configurableImplementGraph(paired))
    expect(older.nodes.clarify.params).toEqual({ text: '{{outputs.architect.structured.question}}' })
    expect(String(older.nodes.architect.params.prompt)).not.toContain('questionOptions')
    expect(older.nodes['approval-policy'].ends).toMatchObject({ false: 'failed' })
    expect(older.nodes).not.toHaveProperty('rejected')
  })
  it('asks the person once for a machine-wide install only on a Core that advertises machineInstalls', () => {
    const asking = compile(configurableImplementGraph({ ...paired, verificationSummary: 1, machineInstalls: 1 }))
    for (const id of ['developer', 'unblock', 'fixer']) {
      expect(asking.nodes[id].params).toMatchObject({ machineInstalls: 'ask' })
      expect(JSON.stringify(asking.nodes[id].params.structuredOutput)).toContain('"install"')
      expect(String(asking.nodes[id].params.prompt)).toContain('return the structured blocker with kind toolchain, the failing command, the exact install command as install')
    }
    for (const id of ['verify', 'baseline']) expect(asking.nodes[id].params).toMatchObject({ machineInstalls: 'ask', hostBlockers: true })
    for (const id of ['architect', 'reviewer']) expect(asking.nodes[id].params).not.toHaveProperty('machineInstalls')
    // A blocker that still names an install (the person kept it for themselves) ends the run instead of another verification.
    for (const id of ['developer-blocker-kind', 'fixer-blocker-kind', 'unblock-blocker']) expect(String(asking.nodes[id].params.expr)).toMatch(/matches\(\$outputs\.(developer|fixer|unblock)\.structured\.blocker\.install, \/\\S\/\)/)
    const older = compile(configurableImplementGraph(paired))
    for (const id of ['developer', 'unblock', 'fixer', 'verify']) expect(older.nodes[id].params).not.toHaveProperty('machineInstalls')
    expect(JSON.stringify(older.nodes.developer.params.structuredOutput)).not.toContain('"install"')
    expect(String(older.nodes['developer-blocker-kind'].params.expr)).not.toContain('install')
  })
  it('asks for [human] tasks only from a Core whose contract understands them', () => {
    const tagged = compile(configurableImplementGraph({ ...paired, humanTasks: 1 }))
    expect(String(tagged.nodes.architect.params.prompt)).toContain('[human]')
    expect(String(tagged.nodes.unblock.params.prompt)).toContain('add the [human] tag')
    expect(String(tagged.nodes.developer.params.prompt)).toContain('never tick it')
    // An older Core would count a tagged task as unfinished work: design.md and the run's own list carry them.
    const older = compile(configurableImplementGraph(paired))
    expect(String(older.nodes.architect.params.prompt)).not.toContain('[human]')
    expect(String(older.nodes.architect.params.prompt)).toContain('## Human checks')
    expect(String(older.nodes.unblock.params.prompt)).toContain('tick it in tasks.md and list it under humanChecks')
    expect(String(older.nodes.reviewer.params.prompt)).toContain('design.md `## Human checks`')
  })
  it('ends on a blocker only when it needs the person or the host confirms it', () => {
    for (const capabilities of [paired, { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }]) {
      const nodes = compile(configurableImplementGraph(capabilities)).nodes
      expect(nodes.developer.params.prompt).toContain('A failing test, a test you cannot make pass, a missing tool or browser, or unexpected browser or tool behaviour is NOT a host blocker')
      // Credentials, network and variables still end the run at once.
      expect(nodes['developer-blocker-kind'].params.expr).toBe('$outputs.developer.structured.blocker.kind == "credential" || $outputs.developer.structured.blocker.kind == "network" || $outputs.developer.structured.blocker.kind == "environment-variable"')
      // Anything else runs the host's own verification: failures go to the fixer, passes to the reviewer.
      expect(nodes['developer-blocker-kind'].ends).toEqual({ true: 'developer-blocked', false: 'verify' })
      expect(nodes.verify.ends).toMatchObject({ pass: 'reviewer', fail: 'correction-context' })
      // The fixer follows the same rule: a stale or unreproduced blocker cannot end the run unchecked.
      expect(nodes['correction-blocker'].ends).toEqual({ true: 'fixer-blocker-kind', false: 'correction-progress' })
      expect(nodes['fixer-blocker-kind'].params.expr).toBe('$outputs.fixer.structured.blocker.kind == "credential" || $outputs.fixer.structured.blocker.kind == "network" || $outputs.fixer.structured.blocker.kind == "environment-variable"')
      expect(nodes['fixer-blocker-kind'].ends).toEqual({ true: 'fixer-blocked', false: 'verify' })
      for (const role of ['developer', 'fixer']) expect(nodes[role].params.prompt).toContain('Report only a blocker you reproduced in this turn')
      expect(nodes.fixer.params.prompt).not.toContain('the host ends the run with your required action')
    }
    // A host precondition the verification hits still ends as a host blocker.
    expect(compile(configurableImplementGraph(paired)).nodes.verify.ends).toMatchObject({ blocked: 'host-blocked' })
  })
  it('tells the architect that tasks never edit frozen artifacts and gates are not invented', () => {
    const prompt = compile(configurableImplementGraph(paired)).nodes.architect.params.prompt as string
    expect(prompt).toContain('never write a task that edits or records evidence in them')
    expect(prompt).toContain('Do not invent prerequisites or gates the workflow does not run')
    expect(prompt).toContain('is a question with low confidence, not a task or a gate')
    expect(prompt).toContain('propose at least one minimal command that exercises the changed code')
    // triage-c: a "checked by hand on a physical Android phone" criterion paused the run at clarify.
    expect(prompt).toContain('A criterion that only a person can check by hand (a physical device, taste, a real account) follows the human-check rule above and is never a question')
    expect(prompt).not.toContain('A criterion no command can prove is a question')
  })
  it('verifies the unchanged code before the developer when Core summarizes verification', () => {
    const withSummary = compile(configurableImplementGraph({ ...paired, verificationSummary: 1 })).nodes
    expect(withSummary['initialize-corrections'].ends).toMatchObject({ next: 'baseline' })
    expect(withSummary.baseline).toMatchObject({ kind: 'verify', params: { commands: 'configured', setup: 'configured', hostBlockers: true } })
    // Failures only inform the roles; a broken setup or host precondition ends before a write role runs.
    expect(withSummary.baseline.ends).toEqual({ pass: 'record-baseline', fail: 'record-baseline', failed: 'baseline-unavailable', blocked: 'host-blocked-baseline' })
    expect(withSummary['host-blocked-baseline'].params).toMatchObject({ outcome: 'failure', blockerFrom: 'baseline' })
    expect(withSummary['record-baseline']).toMatchObject({ kind: 'assign', params: { set: { baselineSummary: '{{outputs.baseline.summary}}' } }, ends: { next: 'developer' } })
    // A baseline that could not execute has no output: the roles still get a summary instead of a
    // missing-output crash in the developer turn.
    expect(withSummary['baseline-unavailable']).toMatchObject({ kind: 'assign', params: { set: { baselineSummary: expect.stringMatching(/^unavailable: /) } }, ends: { next: 'developer' } })
    for (const role of ['developer', 'fixer', 'reviewer', 'unblock']) {
      expect(withSummary[role].params.prompt).toContain('{{run.baselineSummary}}')
      expect(withSummary[role].params.prompt).not.toContain('outputs.baseline')
    }
    // Without the summary (or host blockers) the shape is unchanged.
    const without = compile(configurableImplementGraph(paired)).nodes
    expect(without).not.toHaveProperty('baseline')
    expect(without['initialize-corrections'].ends).toMatchObject({ next: 'developer' })
    for (const role of ['developer', 'fixer', 'reviewer']) expect(without[role].params.prompt).not.toContain('outputs.baseline')
  })
  it('ties acceptance criteria to the verification that proves them', () => {
    const nodes = compile(configurableImplementGraph(paired)).nodes
    expect(nodes.architect.params.prompt).toContain('Tie every acceptance criterion to the check that proves it')
    expect(nodes.architect.params.prompt).toContain('never plan to record that evidence by hand')
    // A canvas game's plan checked "page text contains Score": it can never pass, the score is drawn on the canvas.
    expect(nodes.architect.params.prompt).toContain('page text never contains what it draws')
    expect(nodes.architect.params.prompt).toContain('--eval of state the code exposes for tests')
    expect(nodes.reviewer.params.prompt).toContain('name in issues the test the developer must add to a check the host already runs')
    // Asking for a command the host never runs deadlocked runs: the fixer had nothing to change.
    expect(nodes.reviewer.params.prompt).toContain('A command outside the host plan')
    expect(nodes.reviewer.params.prompt).toContain('is never an issue the developer can close')
    // A Tauri run hit the correction limit asking to delete the Cargo.lock cargo regenerates and to amend design.md.
    expect(nodes.reviewer.params.prompt).toContain('never ask to delete or revert it')
    expect(nodes.reviewer.params.prompt).toContain('which are frozen')
  })
  it('compiles the pre-blocker shape when the installed Core does not advertise hostBlockers', () => {
    const definition = compile(configurableImplementGraph({ engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 }))
    for (const id of ['verify', 'verify-archive']) {
      expect(definition.nodes[id].params).toEqual({ commands: 'configured', additionalCommandsFrom: 'architect' })
      expect(definition.nodes[id].ends).not.toHaveProperty('blocked')
    }
    for (const id of ['developer', 'fixer']) expect(definition.nodes[id].params).not.toHaveProperty('verificationProposalsFrom')
    expect(definition.nodes).not.toHaveProperty('host-blocked')
    expect(definition.nodes['fixer-blocked'].params).not.toHaveProperty('blockerFrom')
    expect(definition.nodes['developer-blocked'].params).not.toHaveProperty('blockerFrom')
    expect(compile(configurableImplementGraph())).toEqual(definition)
  })
})
it('ends the run when the person declines the ticket for this repository instead of asking the same question again', () => {
  const graph = configurableImplementGraph()
  const edge = (source: string, label: string) => graph.edges.find(item => item.source === source && item.label === label)?.target
  const params = (id: string) => graph.nodes.find(node => node.id === id)!.data!.params
  expect(edge('architect', 'next')).toBe('plan-declined')
  expect(params('plan-declined')!.expr).toBe('$outputs.architect.structured.confidence == "declined"')
  expect([edge('plan-declined', 'true'), edge('plan-declined', 'false')]).toEqual(['declined', 'confidence'])
  expect((params('architect')!.structuredOutput as { properties: { confidence: { enum: string[] } } }).properties.confidence.enum).toContain('declined')
  expect(String(params('architect')!.prompt)).toContain('return confidence declined')
  // Never plan a publish/deploy, nor a rewrite onto a toolchain that is not installed.
  expect(String(params('architect')!.prompt)).toContain('Publishing or deploying')
  expect(String(params('architect')!.prompt)).toContain('cannot be verified here: ask with low confidence')
  expect(String(params('architect')!.prompt)).toContain('never invent it')
  expect(graph.nodes.find(node => node.id === 'declined')!.data).toMatchObject({ outcome: 'failure', reason: expect.stringContaining('Not implemented: the person declined this ticket') })
  const definition = compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  expect(definition.nodes['declined']).toMatchObject({ kind: 'end' })
})

it('has the developer check its own tests against every planned scenario and error case before it reports', () => {
  const graph = configurableImplementGraph()
  const prompt = (id: string) => String(graph.nodes.find(node => node.id === id)!.data!.params!.prompt)
  expect(prompt('developer')).toContain(DEVELOPER_SELF_REVIEW)
  expect(prompt('developer').indexOf(DEVELOPER_SELF_REVIEW)).toBeLessThan(prompt('developer').indexOf('Report summary and incomplete task descriptions.'))
  expect(DEVELOPER_SELF_REVIEW).toContain('every scenario in the delta specs')
  expect(DEVELOPER_SELF_REVIEW).toContain('run the configured checks again')
})

describe('browser tool as a per-run fact', () => {
  // Capability sets of the Core generations a Desktop may be paired with, oldest first.
  const generations: Record<string, Record<string, number> | undefined> = {
    unknown: undefined,
    'agent steps only': { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1 },
    'host blockers': { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1, hostBlockers: 1, setupCommands: 1 },
    current: { engineV2: 1, workflowDefinitions: 1, workflowAgentSteps: 1, hostBlockers: 1, setupCommands: 1, verificationSummary: 1, humanTasks: 1, questionOptions: 1, reviewTriage: 2, machineInstalls: 1, roleDecisions: 1, unlimitedTurns: 1 },
  }
  const compile = (capabilities: Record<string, number> | undefined, browserToolAvailable?: boolean) => {
    const graph = configurableImplementGraph(capabilities)
    return compileLoopToDefinition(graph, { id: 'implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example',
      ...(browserToolAvailable === undefined ? {} : { hostFacts: { browserToolAvailable } }) })
  }
  const prompt = (definition: ReturnType<typeof compile>, id: string) => String(definition.nodes[id].params.prompt)

  it('keeps the recipe itself free of the fact: the graph names it with host tokens', () => {
    const graph = configurableImplementGraph(generations.current)
    const raw = (id: string) => String(graph.nodes.find(node => node.id === id)!.data!.params!.prompt)
    expect(raw('architect')).toContain(HOST_BROWSER_PLAN_TOKEN)
    expect(raw('architect')).not.toContain('the headless browser tool the developer has')
    expect(raw('reviewer')).toContain(HOST_BROWSER_REVIEW_TOKEN)
  })

  for (const [name, capabilities] of Object.entries(generations)) {
    it(`tells the architect the developer has the tool when the run has it (Core: ${name})`, () => {
      for (const definition of [compile(capabilities, true), compile(capabilities)]) {
        expect(prompt(definition, 'architect')).toContain(BROWSER_PLAN_AVAILABLE)
        expect(prompt(definition, 'architect')).not.toContain('NO headless browser tool')
        expect(prompt(definition, 'reviewer')).not.toContain('had no headless browser tool')
        expect(prompt(definition, 'reviewer')).toContain('a browser-tool screenshot). brief.humanChecks is empty when none.')
      }
    })
    it(`plans visual checks for the person when the run has no tool (Core: ${name})`, () => {
      const definition = compile(capabilities, false)
      const architect = prompt(definition, 'architect')
      expect(architect).toContain(BROWSER_PLAN_UNAVAILABLE)
      // Nothing may still promise the tool or tell the architect to plan work that needs it.
      expect(architect).not.toContain('the headless browser tool the developer has')
      expect(architect).not.toContain('browser-tool screenshot')
      expect(architect).not.toContain('--eval')
      // The human-check rule the text points at follows it, in the form this Core's contract accepts:
      // a [human] task is never required by the tasks gate; an older Core gets no task at all.
      const rule = capabilities?.humanTasks === 1 ? 'write it as `- [ ] N.M [human] <the check>`; it is never required to be ticked' : 'is never a task: list it in design.md under `## Human checks`'
      expect(architect).toContain(rule)
      expect(architect.indexOf(rule)).toBeGreaterThan(architect.indexOf(BROWSER_PLAN_UNAVAILABLE))
      if (capabilities?.humanTasks !== 1) expect(architect).not.toContain('[human]')
      // The reviewer must not send such a human check back as work the run could have done.
      expect(prompt(definition, 'reviewer')).toContain(BROWSER_REVIEW_UNAVAILABLE.trim())
      // The write roles were already conditional on the variable.
      for (const id of ['developer', 'unblock', 'fixer']) expect(prompt(definition, id)).toContain('use the headless browser tool when $SPECRAILS_BROWSE is set')
    })
    it(`compiles the same valid definition shape with and without the tool (Core: ${name})`, () => {
      const [withTool, withoutTool, unknown] = [compile(capabilities, true), compile(capabilities, false), compile(capabilities)]
      expect(unknown).toEqual(withTool)
      expect(Object.keys(withoutTool.nodes)).toEqual(Object.keys(withTool.nodes))
      for (const [id, node] of Object.entries(withTool.nodes)) {
        expect(withoutTool.nodes[id].kind).toBe(node.kind)
        expect(withoutTool.nodes[id].ends).toEqual(node.ends)
        // Only the two prompts that state the fact differ.
        if (id !== 'architect' && id !== 'reviewer') expect(withoutTool.nodes[id].params).toEqual(node.params)
      }
      // No host token survives compilation: Core never sees one.
      for (const definition of [withTool, withoutTool]) expect(JSON.stringify(definition)).not.toContain('{{host:')
    })
  }
})

it('tells the architect not to propose a verification command the host plan already runs', () => {
  const graph = configurableImplementGraph()
  const prompt = String(graph.nodes.find(node => node.id === 'architect')!.data!.params!.prompt)
  expect(prompt).toContain(VERIFICATION_PROPOSAL_RULE)
  expect(VERIFICATION_PROPOSAL_RULE).toContain('Never propose a command the host verification already runs')
  // It qualifies the proposal guidance, so it sits between it and the reply contract.
  expect(prompt.indexOf(VERIFICATION_PROPOSAL_RULE)).toBeGreaterThan(prompt.indexOf('host verification needs a command to run'))
  expect(prompt.indexOf(VERIFICATION_PROPOSAL_RULE)).toBeLessThan(prompt.indexOf('Return confidence'))
})

describe('loops phase 1', () => {
  const generation = (version: string) => (JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', `core-${version}.json`), 'utf8')) as { capabilities: Record<string, number> }).capabilities
  // The Core release Desktop pins today, and the first Core with every phase-1 capability.
  const pinned = generation('6.13.0'), full = generation('6.13.1')
  const PHASE1_CAPABILITIES = ['verificationBaseline', 'verificationFlakyConfirm', 'verificationReverify', 'requirementTrace', 'requirementTraceUntestable', 'receiptCarry', 'endStopCode', 'nodeRetryCodes'] as const
  const PHASE1_NODES = ['trace-budget', 'trace-receipt-budget', 'verify-red', 'record-red-receipt', 'request-person-reverify', 'checks-decision-intermittent-verify', 'trace', 'trace-gaps', 'begin-trace-repair', 'trace-receipt', 'record-trace', 'trace-unavailable', 'trace-receipt-gaps', 'begin-receipt-trace-repair', 'verify-flaky', 'record-flaky-pass', 'record-flaky-pass-archive', 'archive-flaky',
    'archive-reverify', 'mark-archive-reverify', 'archive-verification-failed', 'verify-unsettled', 'correction-unreproduced', 'mark-unreproduced-reverify', 'budget-reviewed-green', 'review-decision-budget', 'stall-reviewed-green', 'stall-decision-budget',
    'count-review-decision', 'grant-correction', 'review-decision', 'review-decision-stop', 'open-findings-eligible', 'review-decision-deliverable', 'review-decision-deliverable-stop', 'review-decision-deliverable-deliver', 'accept-open-findings',
    'checks-decision-budget', 'count-checks-decision', 'checks-decision', 'checks-decision-stop', 'checks-decision-verify', 'grant-checks-correction',
    'preflight-gate', 'preflight', 'host-blocked-preflight', 'verify-intermittent', 'mark-intermittent-correction', 'checks-decision-kind', 'checks-decision-intermittent', 'checks-decision-intermittent-stop', 'archive-carried', 'delivery-kind', 'stopped-by-person', 'stopped-on-checks', 'checks-unresolved', IMPLEMENT_OPEN_FINDINGS_END]
  const kinds = CORE_NODE_KINDS as unknown as string[]
  let addedKind = false
  // The trace is compiled only when this Desktop's graph model lists the piece; these tests exercise the graph WITH it.
  beforeAll(() => { if (!kinds.includes('requirement-trace')) { kinds.push('requirement-trace'); addedKind = true } })
  afterAll(() => { if (addedKind) kinds.splice(kinds.indexOf('requirement-trace'), 1) })
  const compile = (capabilities: Record<string, number> | undefined, options?: ImplementRecipeOptions) => {
    const graph = configurableImplementGraph(capabilities, options)
    return compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  }
  const without = (capabilities: Record<string, number>, ...names: string[]) => Object.fromEntries(Object.entries(capabilities).filter(([name]) => !names.includes(name)))

  /** Static integrity of a graph: nothing a node names can be missing when the run reaches it by construction. */
  function integrityIssues(graph: ReturnType<typeof configurableImplementGraph>): string[] {
    const issues: string[] = [], ids = new Set(graph.nodes.map(node => node.id))
    if (ids.size !== graph.nodes.length) issues.push('duplicate node id')
    for (const edge of graph.edges) if (!ids.has(edge.source) || !ids.has(edge.target)) issues.push(`dangling edge ${edge.id}`)
    const reached = new Set<string>(['start'])
    for (let grew = true; grew;) { grew = false; for (const edge of graph.edges) if (reached.has(edge.source) && !reached.has(edge.target)) { reached.add(edge.target); grew = true } }
    for (const id of ids) if (!reached.has(id)) issues.push(`unreachable ${id}`)
    const assigned = new Set<string>(['changeId'])
    for (const node of graph.nodes) if (node.data?.kind === 'assign') for (const group of ['set', 'increment']) for (const name of Object.keys((node.data.params?.[group] ?? {}) as object)) assigned.add(name)
    // Counters must hold a number before the first increment: set by one of the two initializers.
    const initialized = new Set(['initialize-plan', 'initialize-corrections'].flatMap(id => Object.keys((graph.nodes.find(node => node.id === id)!.data!.params!.set ?? {}) as object)))
    for (const node of graph.nodes) {
      const text = JSON.stringify(node.data ?? {})
      for (const match of text.matchAll(/\{\{run\.([A-Za-z][A-Za-z0-9_-]*)\}\}/g)) if (!assigned.has(match[1]!)) issues.push(`${node.id}: run variable ${match[1]} is never assigned`)
      for (const match of text.matchAll(/\$vars\.([A-Za-z0-9_-]+)/g)) if (!assigned.has(match[1]!)) issues.push(`${node.id}: $vars.${match[1]} is never assigned`)
      for (const match of text.matchAll(/(?:\{\{outputs\.|\$outputs\.)([A-Za-z][A-Za-z0-9_-]*)/g)) if (!ids.has(match[1]!)) issues.push(`${node.id}: output of unknown node ${match[1]}`)
      if (node.data?.kind === 'assign') for (const name of Object.keys((node.data.params?.increment ?? {}) as object)) if (!initialized.has(name)) issues.push(`${node.id}: counter ${name} has no initial value`)
      // A question always waits for the person: static options, no default route.
      if (node.data?.kind === 'question' && node.id !== 'clarify') {
        const params = node.data.params as { options: Array<{ id: string }>; endsRun: string[]; recommended?: string }
        if (params.options.length < 2 || !params.endsRun.every(id => params.options.some(option => option.id === id))) issues.push(`${node.id}: malformed options`)
      }
    }
    return issues
  }

  it('compiles exactly the graph of before for the pinned Core and every older one, whatever the options', () => {
    for (const capabilities of [undefined, generation('6.2.0'), generation('6.7.0'), generation('6.12.2'), pinned]) {
      const definition = compile(capabilities)
      for (const id of PHASE1_NODES) expect(definition.nodes, id).not.toHaveProperty(id)
      for (const id of ['verify', 'verify-archive', 'baseline']) for (const param of ['flakyConfirm', 'baseline', 'baselineFrom', 'failureSet', 'reverifyVars', 'personReverifyVars']) if (definition.nodes[id]) expect(definition.nodes[id].params, id).not.toHaveProperty(param)
      expect(definition.nodes.archive.params).not.toHaveProperty('carryReceipt')
      expect(definition.nodes.archive.ends).toEqual({ next: 'verify-archive', failed: 'archive-retry' })
      expect(Object.values(definition.nodes).filter(node => node.retry)).toEqual([])
      expect(Object.values(definition.nodes).filter(node => node.kind === 'end').every(node => !('stopCode' in node.params))).toBe(true)
      // The baseline (when this Core has one) still runs after the plan, with the architect's proposals.
      expect(definition.nodes['initialize-plan'].ends).toMatchObject({ next: 'architect' })
      expect(definition.nodes['correction-budget'].ends).toEqual({ true: 'begin-correction', false: 'correction-exhausted' })
      expect(definition.nodes.verify.ends).toMatchObject({ pass: 'reviewer', fail: 'correction-context' })
      expect(definition.nodes.fixer.params.prompt).toContain('Any other unchanged correction stops this run even when host checks pass.')
      expect(JSON.stringify(definition.nodes.reviewer.params.structuredOutput)).not.toContain('requirementIssues')
      expect(JSON.stringify(definition.nodes.developer.params.structuredOutput)).not.toContain('untestable')
      expect(JSON.stringify(definition)).not.toContain('untestableFrom')
      expect(JSON.stringify(definition)).not.toContain('redReceipt')
      // The ceiling of node visits of the graph these Cores always ran.
      expect(definition.maxTransitions).toBe(IMPLEMENT_MAX_TRANSITIONS)
      // No option reaches a Core that cannot run it.
      expect(compile(capabilities, { carryReceipt: 'trusted', openFindingsDelivery: true })).toEqual(definition)
      expect(integrityIssues(configurableImplementGraph(capabilities))).toEqual([])
    }
    expect(pinned).toMatchObject({ questionOptions: 1, verificationSummary: 1, hostBlockers: 1 })
    for (const name of PHASE1_CAPABILITIES) expect(pinned).not.toHaveProperty(name)
    for (const name of PHASE1_CAPABILITIES) expect(full[name]).toBe(1)
  })

  it('keeps every reference resolvable for each capability alone, for all of them and without each one', () => {
    const sets: Array<Record<string, number>> = [full, ...PHASE1_CAPABILITIES.map(name => ({ ...pinned, [name]: 1 })), ...Object.keys(full).map(name => without(full, name))]
    for (const capabilities of sets) for (const options of [undefined, { carryReceipt: 'trusted' as const, openFindingsDelivery: true }, { carryReceipt: 'off' as const }]) {
      const graph = configurableImplementGraph(capabilities, options)
      expect(integrityIssues(graph), JSON.stringify(Object.keys(full).filter(name => !(name in capabilities)))).toEqual([])
      expect(() => compile(capabilities, options)).not.toThrow()
    }
  })

  it('leaves the trace out while this Desktop graph model does not list the piece', () => {
    const index = kinds.indexOf('requirement-trace')
    kinds.splice(index, 1)
    try {
      expect(supportsRequirementTrace(full)).toBe(false)
      const definition = compile(full, { openFindingsDelivery: true })
      for (const id of ['trace', 'trace-receipt', 'open-findings-eligible', IMPLEMENT_OPEN_FINDINGS_END]) expect(definition.nodes).not.toHaveProperty(id)
      expect(definition.nodes.tasks.ends).toMatchObject({ pass: 'verify' })
      expect(String(definition.nodes.reviewer.params.prompt)).not.toContain('traceSummary')
      expect(integrityIssues(configurableImplementGraph(full, { openFindingsDelivery: true }))).toEqual([])
    } finally { kinds.splice(index, 0, 'requirement-trace') }
    expect(supportsRequirementTrace(full)).toBe(true)
    expect(supportsRequirementTrace(pinned)).toBe(false)
  })

  describe('baseline first (verificationBaseline)', () => {
    it('lets a write turn the provider cut go on, and only where Core can', () => {
      for (const id of ['developer', 'unblock', 'fixer']) {
        expect((compile(full).nodes[id] as { retry?: unknown }).retry).toEqual({ writes: 'continue', maxAttempts: 2, backoffMs: 5000 })
        expect(compile({ ...full, writeTurnRecovery: 0 }).nodes[id]).not.toHaveProperty('retry')
      }
    })

    it('runs the configured checks before the architect and ends on a host blocker before any role turn', () => {
      const nodes = compile(full).nodes
      expect(nodes['initialize-plan'].ends).toMatchObject({ next: 'baseline' })
      // Configured checks only: no architect proposal can run on the unchanged code.
      expect(nodes.baseline.params).toEqual({ commands: 'configured', setup: 'configured', hostBlockers: true, machineInstalls: 'ask', baseline: true, baselineRun: 'cached' })
      expect(compile({ ...full, verificationBaselineCached: 0 }).nodes.baseline.params).not.toHaveProperty('baselineRun')
      expect(nodes.baseline.ends).toEqual({ pass: 'record-baseline', fail: 'record-baseline', failed: 'baseline-unavailable', blocked: 'host-blocked-baseline' })
      expect(nodes['host-blocked-baseline'].params).toMatchObject({ outcome: 'failure', blockerFrom: 'baseline' })
      for (const id of ['record-baseline', 'baseline-unavailable']) expect(nodes[id].ends).toMatchObject({ next: 'architect' })
      expect(nodes['record-baseline'].params).toEqual({ set: { baselineSummary: '{{outputs.baseline.baselineNote}}' } })
      // What only the plan can show is still checked before the developer (see the preflight tests below).
      expect(nodes['initialize-corrections'].ends).toMatchObject({ next: 'preflight-gate' })
      // No role turn can be reached from the start without passing the baseline.
      const graph = configurableImplementGraph(full)
      const turns = new Set(graph.nodes.filter(node => node.data?.kind === 'role-turn').map(node => node.id))
      const reached = new Set(['start'])
      for (let grew = true; grew;) { grew = false; for (const edge of graph.edges) if (reached.has(edge.source) && edge.source !== 'baseline' && !reached.has(edge.target)) { reached.add(edge.target); grew = true } }
      expect([...reached].filter(id => turns.has(id))).toEqual([])
      expect(reached.has('baseline')).toBe(true)
    })
    it('gives the roles Core\'s classification as context that never waives a failure', () => {
      const nodes = compile(full).nodes
      for (const role of ['developer', 'fixer', 'unblock']) {
        const prompt = String(nodes[role].params.prompt)
        expect(prompt).toContain('(context only, it waives nothing): {{run.baselineSummary}}')
        expect(prompt).toContain('The run still needs every check green.')
        expect(prompt).toContain('Anything else a check fails, also inside a check that was already red, is this change\'s to fix.')
        expect(prompt).not.toContain('outputs.baseline')
      }
      expect(String(nodes.reviewer.params.prompt)).toContain('The baseline is context only: it never excuses a failing check or an unmet requirement.')
      expect(String(nodes.architect.params.prompt)).not.toContain('baselineSummary')
      // The certifying verifications place each failure against the baseline; they never run in baseline mode.
      for (const id of ['verify', 'verify-archive']) {
        expect(nodes[id].params).toMatchObject({ baselineFrom: 'baseline', additionalCommandsFrom: 'architect' })
        expect(nodes[id].params).not.toHaveProperty('baseline')
      }
    })
    it('keeps the baseline after the plan on a Core without the baseline mode', () => {
      const nodes = compile(without(full, 'verificationBaseline')).nodes
      expect(nodes['initialize-plan'].ends).toMatchObject({ next: 'architect' })
      expect(nodes['initialize-corrections'].ends).toMatchObject({ next: 'baseline' })
      expect(nodes.baseline.params).not.toHaveProperty('baseline')
      expect(nodes.baseline.params).toMatchObject({ additionalCommandsFrom: 'architect' })
      expect(nodes['record-baseline']).toMatchObject({ params: { set: { baselineSummary: '{{outputs.baseline.summary}}' } }, ends: { next: 'developer' } })
      expect(nodes.verify.params).not.toHaveProperty('baselineFrom')
    })
  })

  describe('flaky confirmation and the unreproduced re-verification (verificationFlakyConfirm)', () => {
    const confirmOnly = without(full, 'verificationReverify')
    it('turns confirmation on for the certifying verifications only and records a pass on re-run', () => {
      const nodes = compile(full).nodes
      for (const id of ['verify', 'verify-archive']) expect(nodes[id].params).toMatchObject({ flakyConfirm: 'auto' })
      expect(nodes.baseline.params).not.toHaveProperty('flakyConfirm')
      // A red result is recorded first on a Core that honours a requested re-verification, then routed as before.
      expect(nodes.verify.ends).toMatchObject({ pass: 'verify-flaky', fail: 'verify-red', failed: 'failed', blocked: 'host-blocked' })
      expect(nodes['verify-red'].ends).toEqual({ true: 'verify-unsettled', false: 'record-red-receipt' })
      expect(nodes['record-red-receipt'].ends).toMatchObject({ next: 'verify-unsettled' })
      expect(compile(confirmOnly).nodes.verify.ends).toMatchObject({ pass: 'verify-flaky', fail: 'verify-unsettled', failed: 'failed', blocked: 'host-blocked' })
      expect(nodes['verify-flaky']).toMatchObject({ params: { expr: 'exists($outputs.verify.flaky)' }, ends: { true: 'record-flaky-pass', false: 'trace-receipt' } })
      expect(nodes['record-flaky-pass']).toMatchObject({ kind: 'assign', params: { set: { flakyNote: '{{outputs.verify.flakyNote}}' } }, ends: { next: 'trace-receipt' } })
      expect(IMPLEMENT_FLAKY_PASS_NODES).toEqual(['record-flaky-pass', 'record-flaky-pass-archive'])
      expect(nodes['initialize-corrections'].params).toMatchObject({ set: { flakyNote: 'none' } })
      // A note for the person, never a defect.
      expect(String(nodes.reviewer.params.prompt)).toContain('(a note for the person; never an issue to fix and never a reason to reject): {{run.flakyNote}}')
      expect(String(nodes.fixer.params.prompt)).toContain('is intermittent and yours to make deterministic')
    })
    it('verifies an unchanged candidate once more instead of ending as a stalled correction', () => {
      const nodes = compile(full).nodes
      expect(nodes['correction-environment'].ends).toMatchObject({ false: 'correction-decided' })
      expect(nodes['correction-decided'].ends).toEqual({ true: 'reviewer', false: 'correction-unreproduced' })
      expect(nodes['correction-unreproduced']).toMatchObject({ params: { expr: UNREPRODUCED_REVERIFY_EXPR }, ends: { true: 'mark-unreproduced-reverify', false: 'stall-reviewed-green' } })
      // Once per candidate, only after a RED verification, and never on top of an environment re-verification.
      expect(UNREPRODUCED_REVERIFY_EXPR).toContain('$outputs.verify.valid == false')
      expect(UNREPRODUCED_REVERIFY_EXPR).toContain('$vars.unreproducedReverified != $outputs.verify.candidateHash')
      expect(UNREPRODUCED_REVERIFY_EXPR).toContain('$vars.environmentReverified != $outputs.verify.candidateHash')
      expect(nodes['mark-unreproduced-reverify']).toMatchObject({ kind: 'assign', params: { set: { unreproducedReverified: '{{outputs.verify.candidateHash}}', unreproducedReceipt: '{{outputs.verify.receiptId}}' } }, ends: { next: 'verify' } })
      expect(String(nodes.fixer.params.prompt)).toContain('change nothing and say exactly what you ran; the host verifies the unchanged candidate once more')
      // Without roleDecisions the unchanged candidate goes straight to the same check.
      expect(compile(without(full, 'roleDecisions')).nodes['correction-environment'].ends).toMatchObject({ false: 'correction-unreproduced' })
    })
    it('sends the same failure again, or an intermittent test of the change, to the person and not to a failure end', () => {
      // A Core that confirms flaky checks but does not honour a requested re-verification.
      const nodes = compile(confirmOnly).nodes
      expect(nodes['verify-unsettled']).toMatchObject({ params: { expr: UNSETTLED_RED_EXPR }, ends: { true: 'checks-decision-budget', false: 'verify-intermittent' } })
      // An intermittent test of the change goes to the fixer first, once per candidate, inside the budget.
      expect(nodes['verify-intermittent']).toMatchObject({ params: { expr: INTERMITTENT_FIRST_EXPR }, ends: { true: 'mark-intermittent-correction', false: 'correction-context' } })
      expect(nodes['mark-intermittent-correction']).toMatchObject({ kind: 'assign', params: { set: { intermittentCorrected: '{{outputs.verify.candidateHash}}' } }, ends: { next: 'correction-context' } })
      expect(UNSETTLED_RED_EXPR).toContain('exists($outputs.verify.intermittent) && exists($vars.intermittentCorrected) && $vars.intermittentCorrected == $outputs.verify.candidateHash')
      expect(UNSETTLED_RED_EXPR).toContain('$vars.unreproducedReverified == $outputs.verify.candidateHash')
      expect(UNSETTLED_RED_EXPR).toContain('$outputs.verify.noProgressCount >= 2')
      expect(nodes['checks-decision-budget']).toMatchObject({ params: { expr: PERSON_DECISION_EXPR }, ends: { true: 'count-checks-decision', false: 'checks-unresolved' } })
      expect(nodes['count-checks-decision']).toMatchObject({ params: { increment: { personDecisions: 1 } }, ends: { next: 'checks-decision-kind' } })
      expect(nodes['checks-decision-kind']).toMatchObject({ params: { expr: 'exists($outputs.verify.intermittent)' }, ends: { true: 'checks-decision-intermittent', false: 'checks-decision' } })
      expect(CHECKS_DECISION_NODES).toEqual(['checks-decision', 'checks-decision-intermittent'])
      // "Run the checks again" is never offered for an intermittent test of the change: a third
      // verification of the same code fails whatever it prints, so the option would be a trap.
      const intermittent = nodes['checks-decision-intermittent'].params as { text: string; why: string; options: Array<{ id: string }>; endsRun: string[]; recommended?: string }
      expect(intermittent.options.map(option => option.id)).toEqual(['correct-again', 'stop'])
      expect(intermittent).not.toHaveProperty('recommended')
      expect(intermittent.why).toContain('Running the checks again cannot settle it')
      expect(nodes['checks-decision-intermittent-stop']).toMatchObject({ params: { expr: pickedOption('checks-decision-intermittent', 'stop') }, ends: { true: 'stopped-on-checks', false: 'grant-checks-correction' } })
      const question = nodes['checks-decision'].params as { text: string; options: Array<{ id: string }>; endsRun: string[]; recommended?: string }
      expect(question.options.map(option => option.id)).toEqual(['correct-again', 'verify-again', 'stop'])
      // No option delivers a change whose checks fail, and none is pre-selected.
      expect(question.options.map(option => option.id)).not.toContain(DECISION_OPTIONS.deliver)
      expect(question).not.toHaveProperty('recommended')
      expect(question.endsRun).toEqual(['stop'])
      // Both receipts.
      expect(question.text).toContain('receipt {{outputs.verify.receiptId}}')
      expect(question.text).toContain('receipt {{run.unreproducedReceipt}}')
      expect(nodes['checks-decision'].ends).toEqual({ next: 'checks-decision-stop' })
      expect(nodes['checks-decision-stop']).toMatchObject({ params: { expr: pickedOption('checks-decision', 'stop') }, ends: { true: 'stopped-on-checks', false: 'checks-decision-verify' } })
      expect(nodes['checks-decision-verify']).toMatchObject({ params: { expr: pickedOption('checks-decision', 'verify-again') }, ends: { true: 'verify', false: 'grant-checks-correction' } })
      expect(nodes['grant-checks-correction']).toMatchObject({ params: { increment: { correctionLimit: 1 } }, ends: { next: 'begin-correction' } })
      for (const id of ['stopped-on-checks', 'checks-unresolved']) expect(nodes[id]).toMatchObject({ kind: 'end', params: { outcome: 'failure', stopCode: 'verification_failed' }, ends: {} })
      // A red unchanged correction that was already verified again goes to the same question.
      expect(nodes['stall-reviewed-green'].ends).toMatchObject({ false: 'checks-decision-budget' })
    })
    it('verifies a red archived candidate once more and otherwise ends with a typed verification failure', () => {
      const nodes = compile(full).nodes
      expect(nodes['verify-archive'].ends).toEqual({ pass: 'archive-flaky', fail: 'archive-reverify', failed: 'failed', blocked: 'host-blocked-archive' })
      expect(nodes['archive-flaky'].ends).toEqual({ true: 'record-flaky-pass-archive', false: 'done' })
      expect(nodes['record-flaky-pass-archive']).toMatchObject({ params: { set: { flakyNote: '{{outputs.verify-archive.flakyNote}}' } }, ends: { next: 'done' } })
      expect(nodes['archive-reverify']).toMatchObject({ params: { expr: archiveReverifyExpr('verify-archive', 'archiveReverified') }, ends: { true: 'mark-archive-reverify', false: 'archive-verification-failed' } })
      // Once per candidate, and never when Core already settled the red result inside the visit.
      expect(archiveReverifyExpr('verify-archive', 'archiveReverified')).toContain('!exists($vars.archiveReverified) || $vars.archiveReverified != $outputs.verify-archive.candidateHash')
      expect(archiveReverifyExpr('verify-archive', 'archiveReverified')).toContain('$outputs.verify-archive.flakyConfirmation.status == "confirmed"')
      expect(archiveReverifyExpr('verify-archive', 'archiveReverified')).toContain('$outputs.verify-archive.flakyConfirmation.reason == "change-owned-test"')
      expect(nodes['mark-archive-reverify']).toMatchObject({ params: { set: { archiveReverified: '{{outputs.verify-archive.candidateHash}}' } }, ends: { next: 'verify-archive' } })
      expect(nodes['archive-verification-failed']).toMatchObject({ kind: 'end', params: { outcome: 'failure', stopCode: 'verification_failed' } })
      // No write role is reachable after the archive: nothing changed after the review can be delivered.
      const graph = configurableImplementGraph(full, { carryReceipt: 'trusted', openFindingsDelivery: true })
      const reached = new Set(['archive-carried', 'verify-archive'])
      for (let grew = true; grew;) { grew = false; for (const edge of graph.edges) if (reached.has(edge.source) && !reached.has(edge.target)) { reached.add(edge.target); grew = true } }
      expect(graph.nodes.filter(node => reached.has(node.id) && ['role-turn', 'question', 'approval'].includes(String(node.data?.kind))).map(node => node.id)).toEqual([])
    })
    it('keeps the stalled end and plain routes on a Core without confirmation', () => {
      // With the requested re-verification alone the red result is recorded and then takes the same plain route.
      const recorded = compile(without(full, 'verificationFlakyConfirm')).nodes
      expect(recorded.verify.ends).toMatchObject({ pass: 'trace-receipt', fail: 'verify-red' })
      expect(recorded['verify-red'].ends).toEqual({ true: 'correction-context', false: 'record-red-receipt' })
      expect(recorded['record-red-receipt'].ends).toMatchObject({ next: 'correction-context' })
      const nodes = compile(without(full, 'verificationFlakyConfirm', 'verificationReverify')).nodes
      for (const id of ['verify-flaky', 'correction-unreproduced', 'verify-unsettled', 'checks-decision', 'archive-reverify', 'archive-verification-failed']) expect(nodes).not.toHaveProperty(id)
      expect(nodes.verify.ends).toMatchObject({ pass: 'trace-receipt', fail: 'correction-context' })
      expect(nodes['verify-archive'].ends).toMatchObject({ pass: 'done', fail: 'failed' })
      // Green findings are still a question; a red unchanged correction is still the stalled end.
      expect(nodes['correction-decided'].ends).toMatchObject({ false: 'stall-reviewed-green' })
      expect(nodes['stall-reviewed-green'].ends).toEqual({ true: 'stall-decision-budget', false: 'correction-stalled' })
      expect(String(nodes.fixer.params.prompt)).toContain('Any other unchanged correction stops this run even when host checks pass.')
    })
  })

  describe('requirement trace gate (requirementTrace)', () => {
    it('traces after the tasks check and before verification, and returns gaps to the developer within a bounded budget', () => {
      const nodes = compile(full).nodes
      expect(nodes.tasks.ends).toMatchObject({ pass: 'trace', fail: 'implementation-budget' })
      expect(nodes['capture-human-checks'].ends).toMatchObject({ next: 'trace' })
      expect(nodes.trace).toMatchObject({ kind: 'requirement-trace', params: { change: '{{run.changeId}}' } })
      // Attention and an incomplete trace are never sent back to the author; an execution error never fails the run.
      expect(nodes.trace.ends).toEqual({ clean: 'verify', attention: 'verify', incomplete: 'verify', gaps: 'trace-gaps', failed: 'verify' })
      // Only for a candidate the developer was not already sent back for, and within the trace budget alone.
      expect(nodes['trace-gaps']).toMatchObject({ params: { expr: traceReturnExpr('trace') }, ends: { true: 'trace-budget', false: 'verify' } })
      expect(traceReturnExpr('trace')).toBe('$outputs.trace.status == "gaps" && (!exists($vars.lastTraceHash) || $vars.lastTraceHash != $outputs.trace.candidateHash)')
      expect(nodes['trace-budget']).toMatchObject({ kind: 'condition', params: { expr: TRACE_BUDGET_EXPR }, ends: { true: 'begin-trace-repair', false: 'verify' } })
      expect(TRACE_BUDGET_EXPR).toBe('$vars.traceRepairs < $vars.traceRepairLimit')
      // A return spends the trace budget only (never an implementation attempt), and carries the exact list.
      expect(nodes['begin-trace-repair']).toMatchObject({ kind: 'assign', params: { set: { lastTraceHash: '{{outputs.trace.candidateHash}}', traceGaps: '{{outputs.trace.summary}}' } }, ends: { next: 'developer' } })
      expect(nodes['begin-trace-repair'].params.increment).toEqual({ traceRepairs: 1 })
      expect(nodes['initialize-corrections'].params).toMatchObject({ set: { traceRepairs: 0, traceRepairLimit: TRACE_REPAIR_LIMIT, traceGaps: 'none', traceSummary: TRACE_NOT_COMPUTED } })
      expect(TRACE_REPAIR_LIMIT).toBe(2)
      expect(String(nodes.developer.params.prompt)).toContain('gaps to close before anything else (it says none when there are none): {{run.traceGaps}}')
      expect(String(nodes.developer.params.prompt)).toContain('never an empty or skipped test')
      // A return for unticked tasks does not replay an old gap list.
      expect(nodes['begin-implementation'].params).toMatchObject({ set: { traceGaps: 'none' } })
    })
    it('traces again against the receipt after a passing verification and hands the result to the reviewer, never as proof', () => {
      const nodes = compile(full).nodes
      expect(nodes['trace-receipt']).toMatchObject({ kind: 'requirement-trace', params: { change: '{{run.changeId}}', mode: 'receipt' } })
      expect(nodes['trace-receipt'].ends).toEqual({ clean: 'record-trace', attention: 'record-trace', incomplete: 'record-trace', gaps: 'record-trace', failed: 'trace-unavailable' })
      expect(nodes['record-trace']).toMatchObject({ params: { set: { traceSummary: '{{outputs.trace-receipt.summary}}' } }, ends: { next: 'trace-receipt-gaps' } })
      expect(nodes['trace-receipt-gaps']).toMatchObject({ params: { expr: traceReturnExpr('trace-receipt') }, ends: { true: 'trace-receipt-budget', false: 'reviewer' } })
      expect(nodes['trace-receipt-budget']).toMatchObject({ kind: 'condition', params: { expr: TRACE_BUDGET_EXPR }, ends: { true: 'begin-receipt-trace-repair', false: 'reviewer' } })
      expect(nodes['begin-receipt-trace-repair']).toMatchObject({ params: { set: { lastTraceHash: '{{outputs.trace-receipt.candidateHash}}', traceGaps: '{{outputs.trace-receipt.summary}}' } }, ends: { next: 'developer' } })
      expect(nodes['begin-receipt-trace-repair'].params.increment).toEqual({ traceRepairs: 1 })
      // A trace that could not run, and a candidate whose verification failed, are "not computed": never clean.
      expect(nodes['trace-unavailable']).toMatchObject({ params: { set: { traceSummary: TRACE_NOT_COMPUTED } }, ends: { next: 'reviewer' } })
      expect(nodes['clear-review'].params).toMatchObject({ set: { traceSummary: TRACE_NOT_COMPUTED } })
      expect(TRACE_NOT_COMPUTED).toContain('check the requirement tags and their tests yourself')
      const prompt = String(nodes.reviewer.params.prompt)
      expect(prompt).toContain('{{run.traceSummary}}')
      expect(prompt).toContain('A tag proves that a test claims a requirement, never that it demonstrates it')
      expect(prompt).toContain('When it is incomplete, truncated, not analysed or not computed, check the tags and their tests yourself and never read it as clean.')
      expect(prompt).not.toContain('outputs.trace')
    })
  })

  describe('receipt carry across the archive (receiptCarry)', () => {
    it('compares by default: the verification after the archive still runs', () => {
      const nodes = compile(full).nodes
      expect(RECEIPT_CARRY_DEFAULT).toBe('compare')
      expect(nodes.archive.params).toMatchObject({ carryReceipt: 'compare', allowArchived: true, requiresVerified: true, reviewedCandidate: '{{outputs.reviewer.candidateHash}}', approvedCandidate: '{{outputs.approve.candidateHash}}' })
      expect(nodes.archive.ends).toEqual({ next: 'archive-carried', failed: 'archive-retry' })
      // `carried` is true only for an eligible TRUSTED carry; an already archived change has no such field.
      expect(nodes['archive-carried']).toMatchObject({ params: { expr: 'exists($outputs.archive.carried) && $outputs.archive.carried == true' }, ends: { true: 'done', false: 'verify-archive' } })
      expect(nodes.done.params).toEqual({ outcome: 'success', requiresVerified: true })
    })
    it('lets the launcher choose the mode, also on an already built graph', () => {
      for (const mode of ['off', 'compare', 'trusted'] as const) expect(compile(full, { carryReceipt: mode }).nodes.archive.params).toMatchObject({ carryReceipt: mode })
      const graph = configurableImplementGraph(full)
      const trusted = withReceiptCarryMode(graph, 'trusted')
      expect(trusted.nodes.find(node => node.id === 'archive')!.data!.params).toMatchObject({ carryReceipt: 'trusted' })
      expect(trusted).toEqual(configurableImplementGraph(full, { carryReceipt: 'trusted' }))
      // The input graph is not modified, and a graph built for a Core without the capability is returned as it is.
      expect(graph.nodes.find(node => node.id === 'archive')!.data!.params).toMatchObject({ carryReceipt: 'compare' })
      const older = configurableImplementGraph(pinned)
      expect(withReceiptCarryMode(older, 'trusted')).toEqual(older)
    })
  })

  describe('decisions instead of failure ends', () => {
    const edge = (nodes: ReturnType<typeof compile>['nodes'], id: string) => nodes[id].ends
    it('asks the person when the budget is spent with green checks, and keeps the failure end for red checks', () => {
      const nodes = compile(full).nodes
      expect(edge(nodes, 'correction-budget')).toEqual({ true: 'begin-correction', false: 'budget-reviewed-green' })
      // Green means: host verification valid on the very candidate the reviewer judged.
      expect(nodes['budget-reviewed-green']).toMatchObject({ params: { expr: REVIEWED_GREEN_EXPR }, ends: { true: 'review-decision-budget', false: 'correction-exhausted' } })
      expect(REVIEWED_GREEN_EXPR).toBe('$outputs.verify.valid == true && exists($outputs.reviewer.candidateHash) && $outputs.reviewer.candidateHash == $outputs.verify.candidateHash')
      expect(nodes['correction-context'].params).toEqual({ expr: REVIEWED_GREEN_EXPR })
      expect(nodes['correction-exhausted']).toMatchObject({ kind: 'end', params: { outcome: 'failure' } })
      // A hard cap per lineage: the counter is a run variable, which forks and continues keep.
      // The cap is a literal: `counter < $vars.limit` is how a recipe declares a budget of ROUNDS a
      // Continue may extend, and a question to the person is not one (lineage-budget.ts reads that shape).
      expect(nodes['review-decision-budget']).toMatchObject({ params: { expr: PERSON_DECISION_EXPR }, ends: { true: 'count-review-decision', false: 'correction-exhausted' } })
      expect(PERSON_DECISION_EXPR).toBe(`$vars.personDecisions < ${PERSON_DECISION_LIMIT}`)
      expect(nodes['initialize-corrections'].params).toMatchObject({ set: { personDecisions: 0 } })
      expect((nodes['initialize-corrections'].params.set as Record<string, unknown>)).not.toHaveProperty('personDecisionLimit')
      expect(PERSON_DECISION_LIMIT).toBe(3)
      expect(nodes['count-review-decision']).toMatchObject({ params: { increment: { personDecisions: 1 } }, ends: { next: 'review-decision' } })
    })
    it('offers one more round or stop, with no way to deliver, and routes every other answer to one more round', () => {
      const nodes = compile(full).nodes
      const question = nodes['review-decision'].params as { text: string; why: string; options: Array<{ id: string; label: string; meaning: string }>; recommended: string; endsRun: string[] }
      expect(nodes['review-decision'].kind).toBe('question')
      expect(question.options.map(option => option.id)).toEqual(['one-more-round', 'stop'])
      expect(question).toMatchObject({ recommended: 'one-more-round', endsRun: ['stop'] })
      for (const option of question.options) { expect(option.label.split(' ').length).toBeLessThanOrEqual(6); expect(option.meaning).toMatch(/\.$/) }
      expect(question.text).toContain('{{outputs.reviewer.structured.issues}}')
      expect(question.why).toContain('nothing is delivered or discarded until you choose')
      expect(edge(nodes, 'review-decision')).toEqual({ next: 'review-decision-stop' })
      expect(nodes['review-decision-stop']).toMatchObject({ params: { expr: 'exists($outputs.review-decision.response.optionId) && $outputs.review-decision.response.optionId == "stop"' }, ends: { true: 'stopped-by-person', false: 'grant-correction' } })
      expect(nodes['grant-correction']).toMatchObject({ params: { increment: { correctionLimit: 1 } }, ends: { next: 'begin-correction' } })
      expect(nodes['stopped-by-person']).toMatchObject({ kind: 'end', params: { outcome: 'failure', stopCode: 'policy_end', reason: expect.stringContaining('{{run.latestReview}}') }, ends: {} })
      // The only success ends are the verified delivery; nothing in the default graph delivers open findings.
      expect(Object.entries(nodes).filter(([, node]) => node.kind === 'end' && node.params.outcome === 'success').map(([id]) => id)).toEqual(['done'])
      for (const id of ['open-findings-eligible', 'review-decision-deliverable', 'accept-open-findings', 'delivery-kind', IMPLEMENT_OPEN_FINDINGS_END]) expect(nodes).not.toHaveProperty(id)
      expect(JSON.stringify(nodes.reviewer.params.structuredOutput)).not.toContain('requirementIssues')
    })
    it('asks about an unchanged correction of green findings instead of ending stalled', () => {
      const nodes = compile(full).nodes
      expect(nodes['stall-reviewed-green']).toMatchObject({ params: { expr: REVIEWED_GREEN_EXPR }, ends: { true: 'stall-decision-budget', false: 'checks-decision-budget' } })
      expect(nodes['stall-decision-budget'].ends).toEqual({ true: 'count-review-decision', false: 'correction-stalled' })
      // The ends Desktop's continuation keys on are still there for a spent decision budget.
      for (const id of ['correction-stalled', 'correction-exhausted', 'implementation-exhausted', 'implementation-stalled']) expect(nodes[id]).toMatchObject({ kind: 'end', params: { outcome: 'failure' } })
    })
    it('offers delivery with open findings only when enabled, only under the strict guard, and marks the delivery', () => {
      const nodes = compile(full, { openFindingsDelivery: true }).nodes
      expect(nodes['count-review-decision'].ends).toMatchObject({ next: 'open-findings-eligible' })
      expect(nodes['open-findings-eligible']).toMatchObject({ params: { expr: OPEN_FINDINGS_ELIGIBLE_EXPR }, ends: { true: 'review-decision-deliverable', false: 'review-decision' } })
      // The guard, on top of green checks on the reviewed candidate: a typed empty list (a missing one is
      // not empty), security at its threshold, and a clean receipt trace of this same candidate.
      expect(OPEN_FINDINGS_ELIGIBLE_EXPR).toBe('exists($outputs.reviewer.structured.requirementIssues) && $outputs.reviewer.structured.requirementIssues.length == 0 && $outputs.reviewer.structured.aspects.security >= 75'
        + ' && exists($outputs.trace-receipt.status) && $outputs.trace-receipt.status == "clean" && exists($outputs.trace-receipt.candidateHash) && $outputs.trace-receipt.candidateHash == $outputs.verify.candidateHash')
      // The question is reached only after the green check (both entries), never from a red verification.
      const graph = configurableImplementGraph(full, { openFindingsDelivery: true })
      expect(graph.edges.filter(item => item.target === 'count-review-decision').map(item => item.source).sort()).toEqual(['review-decision-budget', 'stall-decision-budget'])
      expect(graph.edges.filter(item => item.target === 'review-decision-budget' || item.target === 'stall-decision-budget').map(item => `${item.source}:${item.label}`).sort()).toEqual(['budget-reviewed-green:true', 'stall-reviewed-green:true'])
      const question = nodes['review-decision-deliverable'].params as { options: Array<{ id: string }>; recommended: string; endsRun: string[] }
      expect(question.options.map(option => option.id)).toEqual(['one-more-round', 'deliver-open-findings', 'stop'])
      // Never the recommended choice, and only the explicit click delivers.
      expect(question.recommended).toBe('one-more-round')
      expect(nodes['review-decision-deliverable-stop'].ends).toEqual({ true: 'stopped-by-person', false: 'review-decision-deliverable-deliver' })
      expect(nodes['review-decision-deliverable-deliver']).toMatchObject({ params: { expr: pickedOption('review-decision-deliverable', 'deliver-open-findings') }, ends: { true: 'accept-open-findings', false: 'grant-correction' } })
      expect(graph.edges.filter(item => item.target === 'accept-open-findings').map(item => `${item.source}:${item.label}`)).toEqual(['review-decision-deliverable-deliver:true'])
      // The acceptance still passes the approval, the archive binding and the verification after it.
      expect(nodes['accept-open-findings']).toMatchObject({ params: { set: { openFindingsAccepted: true, openFindingsCandidate: '{{outputs.verify.candidateHash}}', openFindings: '{{outputs.reviewer.structured.issues}}' } }, ends: { next: 'approve' } })
      expect(nodes['archive-flaky'].ends).toMatchObject({ false: 'delivery-kind' })
      expect(nodes['archive-carried'].ends).toMatchObject({ true: 'delivery-kind' })
      expect(nodes['delivery-kind']).toMatchObject({ params: { expr: 'exists($vars.openFindingsAccepted) && $vars.openFindingsAccepted == true' }, ends: { true: IMPLEMENT_OPEN_FINDINGS_END, false: 'done' } })
      expect(IMPLEMENT_OPEN_FINDINGS_END).toBe('done-open-findings')
      expect(nodes[IMPLEMENT_OPEN_FINDINGS_END]).toMatchObject({ kind: 'end', params: { outcome: 'success', requiresVerified: true, reason: expect.stringMatching(/^accepted_with_open_findings: /) } })
      expect(graph.edges.filter(item => item.target === IMPLEMENT_OPEN_FINDINGS_END).map(item => `${item.source}:${item.label}`)).toEqual(['delivery-kind:true'])
      // The reviewer types its findings; the list is optional so a reply without it is never "none".
      const schema = nodes.reviewer.params.structuredOutput as { properties: Record<string, unknown>; required: string[] }
      expect(schema.properties).toHaveProperty('requirementIssues')
      expect(schema.required).not.toContain('requirementIssues')
      expect(String(nodes.reviewer.params.prompt)).toContain('In requirementIssues repeat, word for word, every entry of issues that an approved task, a requirement, a scenario, an acceptance criterion or a failing check needs resolved')
      // Without the trace the guard cannot be computed, so the option does not exist.
      const untraced = compile(without(full, 'requirementTrace'), { openFindingsDelivery: true }).nodes
      for (const id of ['open-findings-eligible', 'review-decision-deliverable', IMPLEMENT_OPEN_FINDINGS_END]) expect(untraced).not.toHaveProperty(id)
    })
    it('keeps the failure ends on a Core without clickable options, typed ends or the verification summary', () => {
      for (const name of ['questionOptions', 'endStopCode', 'verificationSummary']) {
        const nodes = compile(without(full, name)).nodes
        for (const id of ['review-decision', 'checks-decision', 'stopped-by-person', 'budget-reviewed-green', 'stall-reviewed-green', 'verify-unsettled']) expect(nodes, `${name}: ${id}`).not.toHaveProperty(id)
        expect(nodes['correction-budget'].ends, name).toEqual({ true: 'begin-correction', false: 'correction-exhausted' })
      }
      // Without typed ends, an end that would carry a code is the plain end node.
      const plain = compile(without(full, 'endStopCode')).nodes
      expect(plain['archive-verification-failed'].params).toEqual({ outcome: 'failure', reason: expect.any(String) })
      expect(Object.values(plain).some(node => node.kind === 'end' && 'stopCode' in node.params)).toBe(false)
    })
  })

  describe('engine retry of read role turns (nodeRetryCodes)', () => {
    it('retries the architect and the reviewer as fresh turns, and no write turn as one', () => {
      const nodes = compile(full).nodes
      for (const id of ['architect', 'reviewer']) expect(nodes[id].retry).toEqual({ maxAttempts: 2, backoffMs: 5000, retryOn: ['idle_timeout', 'provider_request_error', 'provider_execution_error', 'incomplete_response'] })
      // An outage is the CLI executor's own wait (15 s, 45 s): a node retry on top multiplied it by the attempts.
      expect(READ_ROLE_RETRY.retryOn).not.toContain('provider_unavailable')
      // A write turn goes on with what it left (`writes: 'continue'`), under Core's own list of codes.
      for (const id of ['developer', 'unblock', 'fixer']) expect(nodes[id].retry).toEqual({ writes: 'continue', maxAttempts: 2, backoffMs: 5000 })
      // A failed start is the executor's retry, never a node's: Core rejects the code here.
      expect(READ_ROLE_RETRY.retryOn).not.toContain('launch_failed')
      expect(READ_ROLE_RETRY.retryOn).not.toContain('output_limit')
      expect(Object.values(compile(without(without(full, 'nodeRetryCodes'), 'writeTurnRecovery')).nodes).filter(node => node.retry)).toEqual([])
      // Two compilations never share the retry list.
      expect(configurableImplementGraph(full).nodes.find(node => node.id === 'architect')!.data!.retry!.retryOn).not.toBe(configurableImplementGraph(full).nodes.find(node => node.id === 'architect')!.data!.retry!.retryOn)
    })
  })
})

// ─── Phase-1 routing, walked ────────────────────────────────────────────────────────────────────
// The compiled definition is walked the way Core's engine routes it (conditions evaluated, assigns
// applied, every interpolated variable and output required to exist), with the work steps scripted.
describe('loops phase 1: the routes a run really takes', () => {
  const full = (JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
  const definition = (options?: ImplementRecipeOptions) => {
    const graph = configurableImplementGraph(full, options)
    return compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
  }
  const aspects = { type_correctness: 90, pattern_adherence: 90, test_coverage: 90, security: 90, architectural_alignment: 90 }
  const green = (candidateHash = 'c1', extra: Record<string, unknown> = {}): Step => ({ outcome: 'pass', output: { valid: true, candidateHash, receiptId: `r-${candidateHash}`, noProgressCount: 0, summary: 'npm test (repo): exit 0', ...extra } })
  const red = (candidateHash = 'c1', extra: Record<string, unknown> = {}): Step => ({ outcome: 'fail', output: { valid: false, candidateHash, receiptId: `r-${candidateHash}-red`, noProgressCount: 1, summary: 'npm test (repo): exit 1\n  expected 2 to be 3', ...extra } })
  const approved = (candidateHash = 'c1'): Step => ({ outcome: 'next', output: { candidateHash, structured: { approved: true, summary: 'Fine.', issues: [], score: 90, aspects, brief: { humanChecks: [] } } } })
  const rejected = (candidateHash = 'c1'): Step => ({ outcome: 'next', output: { candidateHash, structured: { approved: false, summary: 'Not yet.', issues: ['src/a.ts: the empty state is not handled'], score: 60, aspects, brief: { humanChecks: [] } } } })
  const wrote = (candidateHash: string): Step => ({ outcome: 'next', output: { candidateHash, structured: { summary: 'Done.', incomplete: [] } } })
  const traced = (candidateHash = 'c1'): Step => ({ outcome: 'clean', output: { status: 'clean', candidateHash, summary: 'Requirement trace: clean.' } })
  const answer = (optionId?: string): Step => ({ outcome: 'next', output: { response: optionId ? { answer: optionId, optionId } : { answer: 'I am not sure' } } })
  const planned = (verification: unknown[] = []): Step => ({ outcome: 'next', output: { structured: { confidence: 'high', question: '', verification } } })
  /** The candidate the latest write step left: what a verification or a trace of "the current tree" reports. */
  const current = (state: WalkState): string => String((state.$outputs.fixer as { candidateHash?: string } | undefined)?.candidateHash ?? (state.$outputs.developer as { candidateHash?: string }).candidateHash)
  const HAPPY: Script = {
    baseline: [{ outcome: 'pass', output: { valid: true, baseline: true, baselineNote: 'Every configured check passes on the unchanged code.' } }],
    architect: [planned()], validate: [{ outcome: 'pass' }], freeze: [{ outcome: 'pass' }],
    preflight: [green('base')],
    developer: [wrote('c1')], tasks: [{ outcome: 'pass' }],
    trace: [state => traced(current(state))], 'trace-receipt': [state => traced(current(state))],
    verify: [state => green(current(state))],
    reviewer: [state => approved(current(state))],
    fixer: [state => wrote(current(state))],
    approve: [{ outcome: 'next', output: { candidateHash: 'c1', response: { approved: true } } }],
    archive: [{ outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }],
    'verify-archive': [green('a1')],
  }
  const run = (script: Script, options?: ImplementRecipeOptions) => walkDefinition(definition(options), { ...HAPPY, ...script })
  /** The same recipe for a Core that confirms flaky checks but does not honour a requested re-verification. */
  const confirmOnly = Object.fromEntries(Object.entries(full).filter(([name]) => name !== 'verificationReverify'))
  const runOn = (capabilities: Record<string, number>, script: Script) => {
    const graph = configurableImplementGraph(capabilities)
    return walkDefinition(compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' }), { ...HAPPY, ...script })
  }
  /** A fixer that changes the candidate on every round. */
  const fixing = (): Script[string] => { let round = 1; return [() => wrote(`c${++round}`)] }

  it('a clean run: the baseline before the architect, no preflight when the plan adds nothing to it, one suite before and one after the archive', () => {
    const result = run({})
    expect(result.path.slice(0, 5)).toEqual(['initialize-plan', 'baseline', 'record-baseline', 'architect', 'plan-declined'])
    expect(result.path.slice(result.path.indexOf('initialize-corrections'), result.path.indexOf('developer') + 1)).toEqual(['initialize-corrections', 'preflight-gate', 'developer'])
    expect(result.visits('preflight')).toBe(0)
    expect([result.visits('verify'), result.visits('verify-archive')]).toEqual([1, 1])
    expect(result.end).toBe('done')
  })

  describe('the preflight of the plan (what the baseline cannot see is still found before the developer)', () => {
    const blocked: Step = { outcome: 'blocked', output: { valid: false, blocker: { kind: 'toolchain', reason: 'cargo: command not found', requiredAction: 'Install the Rust toolchain' } } }

    const skippedBaseline: Step = { outcome: 'pass', output: { valid: true, baseline: true, skipped: true, baselineNote: 'No check is configured for this project.' } }

    it('is not run where checks are configured, whatever the plan proposes and whether the baseline was measured', () => {
      const proposals = planned([{ repositoryId: 'repo', command: 'npm', args: ['run', 'test:unit'] }])
      for (const baseline of [undefined, { outcome: 'pass', output: { valid: false, baseline: true, skipped: true, notMeasured: true, baselineNote: 'not run' } } as Step]) {
        const result = run({ architect: [proposals], ...(baseline ? { baseline: [baseline] } : {}) })
        expect(result.visits('preflight')).toBe(0)
        expect(result.end).toBe('done')
      }
    })

    it('ends on a host blocker of a proposed command before any write role spends a turn', () => {
      const result = run({ baseline: [skippedBaseline], architect: [planned([{ repositoryId: 'repo', command: 'cargo', args: ['test'] }])], preflight: [blocked] })
      expect(result.path.slice(-4)).toEqual(['initialize-corrections', 'preflight-gate', 'preflight', 'host-blocked-preflight'])
      expect(result.visits('developer')).toBe(0)
      expect(result.completion).toMatchObject({ outcome: 'failure', blockerFrom: 'preflight' })
      expect(String(result.completion.reason)).toContain('cargo: command not found')
      // The whole plan, on the unchanged code, with the host's setup: what the baseline ran after the plan before phase 1.
      expect(result.params.preflight![0]).toEqual({ commands: 'configured', additionalCommandsFrom: 'architect', setup: 'configured', hostBlockers: true, machineInstalls: 'ask' })
    })

    it('runs for a project that configures no check at all, whose baseline is a clean skip', () => {
      const noPlan: Step = { outcome: 'blocked', output: { valid: false, blocker: { kind: 'setup', reason: 'no verification command is configured for this project and the plan proposed none', requiredAction: 'Configure a check' } } }
      const result = run({ baseline: [skippedBaseline], preflight: [noPlan] })
      expect(result.end).toBe('host-blocked-preflight')
      expect(result.visits('developer')).toBe(0)
    })

    it('never fails the run for a proposal that is red on the unchanged code: the test it runs does not exist yet', () => {
      for (const outcome of ['pass', 'fail', 'failed']) {
        const result = run({ baseline: [skippedBaseline], architect: [planned([{ repositoryId: 'repo', command: 'node', args: ['--test', 'new.test.js'] }])], preflight: [{ outcome, output: { valid: outcome === 'pass', candidateHash: 'base', summary: 'node --test new.test.js (repo): exit 1' } }] })
        expect(result.visits('preflight'), outcome).toBe(1)
        expect(result.end, outcome).toBe('done')
      }
    })
  })

  it('a correction that turns a check red keeps the findings of the review before it in front of the fixer', () => {
    const result = run({ verify: [green('c1'), red('c2'), state => green(current(state))], reviewer: [rejected('c1'), HAPPY.reviewer![0]!], fixer: [wrote('c2'), wrote('c3')] })
    const between = result.path.slice(result.path.indexOf('capture-review'))
    expect(between).toContain('clear-review')
    expect(String(result.vars.lastFindings)).toContain('the empty state is not handled')
    expect(String(result.vars.latestReview)).toContain('Findings of the last review, made on an earlier candidate')
    expect(result.end).toBe('done')
  })

  describe('an intermittent test of the change', () => {
    const intermittent = (candidateHash = 'c1'): Step => red(candidateHash, { noProgressCount: 2, intermittent: [{ command: 'npm', scope: 're-verify' }], reason: 'A test this change added failed and then passed on the same unchanged candidate' })

    it('goes to the fixer first, inside the correction budget, and reaches no question when the fixer makes it deterministic', () => {
      // Red, the fixer changes nothing, the re-verification passes on a test the change owns (intermittent),
      // the fixer then repairs it and everything is green.
      const result = run({ verify: [red(), intermittent(), state => green(current(state))], fixer: [wrote('c1'), wrote('c2')] })
      const second = result.path.lastIndexOf('fixer')
      expect(result.path.slice(result.path.indexOf('mark-unreproduced-reverify'), second + 1)).toEqual(['mark-unreproduced-reverify', 'verify', 'verify-red', 'verify-unsettled', 'verify-intermittent', 'mark-intermittent-correction', 'correction-context', 'clear-review', 'correction-budget', 'begin-correction', 'fixer'])
      expect(result.visits('fixer')).toBe(2)
      expect(result.vars).toMatchObject({ correctionAttempts: 2, personDecisions: 0, intermittentCorrected: 'c1' })
      for (const question of CHECKS_DECISION_NODES) expect(result.visits(question)).toBe(0)
      expect(String(result.params.fixer![1]!.prompt)).toContain('intermittent and yours to make deterministic')
      expect(result.end).toBe('done')
    })

    it('asks the person only after the fixer could not settle it, and never offers "run the checks again" on a Core that cannot honour the request', () => {
      const run = (script: Script) => runOn(confirmOnly, script)
      const result = run({ verify: [red(), intermittent()], fixer: [wrote('c1')], 'checks-decision-intermittent': [answer('stop')] })
      expect(result.visits('fixer')).toBe(2)
      expect(result.visits('verify')).toBe(2)
      expect(result.visits('checks-decision')).toBe(0)
      expect((result.params['checks-decision-intermittent']![0]!.options as Array<{ id: string }>).map(option => option.id)).toEqual(['correct-again', 'stop'])
      expect(result.end).toBe('stopped-on-checks')
      expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'verification_failed' })
      // "Correct once more" (and any free answer) is one more fixer round, never a third verification of the same code.
      const again = run({ verify: [red(), intermittent()], fixer: [wrote('c1')], 'checks-decision-intermittent': [answer('correct-again'), answer(), answer('stop')] })
      expect(again.visits('verify')).toBe(2)
      expect(again.visits('fixer')).toBe(4)
      expect(again.visits('checks-decision-intermittent')).toBe(3)
      expect(again.end).toBe('stopped-on-checks')
      // The cap of questions ends at the typed end.
      const capped = run({ verify: [red(), intermittent()], fixer: [wrote('c1')], 'checks-decision-intermittent': [answer('correct-again')] })
      expect(capped.visits('checks-decision-intermittent')).toBe(PERSON_DECISION_LIMIT)
      expect(capped.end).toBe('checks-unresolved')
    })

    it('still spends the budget: with no round left it ends as the spent budget, never as a question skipped', () => {
      // Three rounds that changed the candidate and stayed red, then the intermittent result on the fourth candidate.
      const result = run({ fixer: [wrote('c2'), wrote('c3'), wrote('c4'), wrote('c4')], verify: [red('c1'), red('c2'), red('c3'), red('c4'), intermittent('c4')] })
      // The fourth red has no round left: the budget end, before any re-verification could happen.
      expect(result.end).toBe('correction-exhausted')
      expect(result.vars.correctionAttempts).toBe(3)
    })
  })

  describe('the same failure again on unchanged code', () => {
    const again = (): Step => red('c1', { noProgressCount: 2 })

    it('asks with the option to run the checks again, and says what a third identical failure means on a Core that cannot honour the request', () => {
      const result = runOn(confirmOnly, { verify: [red(), again(), state => green(current(state))], fixer: [wrote('c1')], 'checks-decision': [answer('verify-again')] })
      expect(result.visits('checks-decision-intermittent')).toBe(0)
      const question = result.params['checks-decision']![0]! as { options: Array<{ id: string; meaning: string }> }
      expect(question.options.map(option => option.id)).toEqual(['correct-again', 'verify-again', 'stop'])
      expect(question.options[1]!.meaning).toContain('If it fails the same way again, the run ends as failed verification')
      expect(result.path.slice(result.path.indexOf('checks-decision'), result.path.indexOf('checks-decision') + 4)).toEqual(['checks-decision', 'checks-decision-stop', 'checks-decision-verify', 'verify'])
      expect(result.visits('fixer')).toBe(1)
      expect(result.end).toBe('done')
    })
  })

  describe('a re-verification the recipe asks for (verificationReverify)', () => {
    const nodes = definition().nodes
    const requestOf = (state: WalkState, name: string): unknown => state.$vars[name]
    /** A red visit with its own receipt id, as Core gives every execution. */
    const redReceipt = (receiptId: string, extra: Record<string, unknown> = {}): Step => red('c1', { receiptId, ...extra })

    it('names the request variables on the certifying verification of the candidate only, behind its own capability', () => {
      expect(supportsRequestedReverify(full)).toBe(true)
      expect(supportsRequestedReverify(confirmOnly)).toBe(false)
      // Who asked travels with the request: only the person's own variable is declared as a person's.
      expect(nodes.verify.params).toMatchObject({ flakyConfirm: 'auto', reverifyVars: ['environmentReverifyRequest'], personReverifyVars: ['personReverifyRequest'] })
      expect([...PERSON_REVERIFY_VARS, ...RECIPE_REVERIFY_VARS].sort()).toEqual([...REVERIFY_REQUEST_VARS].sort())
      expect([...REVERIFY_REQUEST_VARS]).toEqual(['personReverifyRequest', 'environmentReverifyRequest'])
      for (const id of ['verify-archive', 'baseline', 'preflight']) for (const param of ['reverifyVars', 'personReverifyVars']) expect(nodes[id].params, id).not.toHaveProperty(param)
      // Every red result of `verify` records its receipt; an intermittent visit (green receipt) keeps the red one, as Core does.
      expect(nodes['verify-red']).toMatchObject({ kind: 'condition', params: { expr: 'exists($outputs.verify.intermittent)' }, ends: { true: 'verify-unsettled', false: 'record-red-receipt' } })
      expect(nodes['record-red-receipt']).toMatchObject({ kind: 'assign', params: { set: { redReceipt: '{{outputs.verify.receiptId}}', redChecks: '{{run.redChecks}}; {{outputs.verify.summary}}' } }, ends: { next: 'verify-unsettled' } })
      // The reviewer reads them: a repair a red check needed is never unrequested work.
      expect(nodes.reviewer.params.prompt).toContain('failed on earlier candidates of this run, in order: {{run.redChecks}}')
      expect(nodes['initialize-corrections'].params).toMatchObject({ set: { redReceipt: 'none' } })
      // The two requests: the environment repair and the person's own "run the checks again".
      expect(nodes['mark-environment-reverify'].params).toEqual({ set: { environmentReverified: '{{outputs.verify.candidateHash}}', unreproducedReceipt: '{{outputs.verify.receiptId}}', environmentReverifyRequest: '{{run.redReceipt}}' } })
      expect(nodes['request-person-reverify']).toMatchObject({ kind: 'assign', params: { set: { personReverifyRequest: '{{run.redReceipt}}', personReverifyCandidate: '{{outputs.verify.candidateHash}}' } }, ends: { next: 'verify' } })
      // Only the person's answer reaches the node that sets the person's variable.
      expect(Object.entries(nodes).filter(([, node]) => Object.values(node.ends ?? {}).includes('request-person-reverify')).map(([id]) => id).sort()).toEqual(['checks-decision-intermittent-verify', 'checks-decision-verify'])
      expect(Object.entries(nodes).filter(([, node]) => JSON.stringify(node.params).includes('personReverifyRequest') && node.kind === 'assign').map(([id]) => id)).toEqual(['request-person-reverify'])
      expect(nodes['checks-decision-verify'].ends).toEqual({ true: 'request-person-reverify', false: 'grant-checks-correction' })
      // The automatic re-verification of a failure the fixer did not reproduce is NOT a request: a pass
      // there on a test the change owns stays intermittent.
      expect(JSON.stringify(nodes['mark-unreproduced-reverify'].params)).not.toContain('ReverifyRequest')
      // Without the capability nothing of it reaches Core, whatever else it announces.
      const off = compileLoopToDefinition(configurableImplementGraph(confirmOnly), { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: configurableImplementGraph(confirmOnly).config.agents!.roles, repositoryCount: 1, changeId: 'example' })
      expect(JSON.stringify(off)).not.toContain('reverifyVars')
      expect(JSON.stringify(off)).not.toContain('ReverifyVars')
      expect(JSON.stringify(off)).not.toContain('personReverifyCandidate')
      expect(JSON.stringify(off)).not.toContain('redReceipt')
      for (const id of ['verify-red', 'record-red-receipt', 'request-person-reverify', 'checks-decision-intermittent-verify']) expect(off.nodes).not.toHaveProperty(id)
      expect(off.nodes['mark-environment-reverify'].params).toEqual({ set: { environmentReverified: '{{outputs.verify.candidateHash}}', unreproducedReceipt: '{{outputs.verify.receiptId}}' } })
    })

    it('the person asks for the checks again: the same failure comes back to the question, bounded, and never ends as no progress', () => {
      const requests: unknown[] = []
      // Core does not count a requested identical failure: noProgressCount stays at 2 and it says so.
      const requestedRed = (receiptId: string) => (state: WalkState): Step => { requests.push(requestOf(state, 'personReverifyRequest')); return redReceipt(receiptId, { noProgressCount: 2, reverify: { requested: true, counted: false, requests: requests.length, limit: 3 } }) }
      const result = run({ verify: [redReceipt('r1'), redReceipt('r2', { noProgressCount: 2 }), requestedRed('r3'), requestedRed('r4'), requestedRed('r5')], fixer: [wrote('c1')], 'checks-decision': [answer('verify-again')] })
      // Each request names the red result it sends back: the latest one, a new id every time.
      expect(requests).toEqual(['r2', 'r3', 'r4'])
      expect(result.visits('checks-decision')).toBe(PERSON_DECISION_LIMIT)
      expect(result.visits('fixer')).toBe(1)
      expect(result.visits('verify')).toBe(5)
      expect(result.end).toBe('checks-unresolved')
      expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'verification_failed' })
      const question = result.params['checks-decision']![0]! as { options: Array<{ id: string; meaning: string }> }
      expect(question.options.map(option => option.id)).toEqual(['correct-again', 'verify-again', 'stop'])
      expect(question.options[1]!.meaning).toContain('the same failure brings this question back')
      expect(question.options[1]!.meaning).not.toContain('the run ends as failed verification')
      expect(result.path.slice(result.path.indexOf('checks-decision'), result.path.indexOf('checks-decision') + 5)).toEqual(['checks-decision', 'checks-decision-stop', 'checks-decision-verify', 'request-person-reverify', 'verify'])
    })

    it('the person asks for the checks again and they pass: delivered, marked as a pass on a re-run', () => {
      const requestedPass = (state: WalkState): Step => green('c1', { receiptId: 'r3', flaky: [{ command: 'npm', scope: 're-verify', reason: 'requested' }], flakyNote: 'npm test passed when verified again on request', flakyConfirmation: { status: 'passed-on-reverify', requested: true, firstReceiptId: requestOf(state, 'personReverifyRequest') }, evidenceFlags: ['flaky_pass'] })
      const result = run({ verify: [redReceipt('r1'), redReceipt('r2', { noProgressCount: 2 }), requestedPass], fixer: [wrote('c1')], 'checks-decision': [answer('verify-again')] })
      expect(result.params.verify![2]).toMatchObject({ reverifyVars: ['environmentReverifyRequest'], personReverifyVars: ['personReverifyRequest'] })
      expect(result.vars).toMatchObject({ personReverifyRequest: 'r2', redReceipt: 'r2', flakyNote: 'npm test passed when verified again on request' })
      // Never silent: the run steps through the node that flags the delivery.
      expect(result.visits(IMPLEMENT_FLAKY_PASS_NODES[0])).toBe(1)
      expect(result.end).toBe('done')
    })

    it('offers the checks again for an intermittent test too, and requests with the RED receipt, not the green one of the intermittent visit', () => {
      const intermittent: Step = red('c1', { receiptId: 'g2', noProgressCount: 2, intermittent: [{ command: 'npm', scope: 're-verify' }], reason: 'A test this change added failed and then passed on the same unchanged candidate' })
      let request: unknown
      const requestedPass = (state: WalkState): Step => { request = requestOf(state, 'personReverifyRequest'); return green('c1', { receiptId: 'r3', flaky: [{ command: 'npm', scope: 're-verify', reason: 'requested' }], flakyNote: 'requested', flakyConfirmation: { status: 'passed-on-reverify', requested: true, ownedTest: true } }) }
      const result = run({ verify: [redReceipt('r1'), intermittent, requestedPass], fixer: [wrote('c1')], 'checks-decision-intermittent': [answer('verify-again')] })
      const question = result.params['checks-decision-intermittent']![0]! as { why: string; options: Array<{ id: string }>; endsRun: string[] }
      expect(question.options.map(option => option.id)).toEqual(['correct-again', 'verify-again', 'stop'])
      expect(question.endsRun).toEqual(['stop'])
      expect(question.why).toContain('a pass is then delivered marked as passed on a re-run you asked for')
      // The fixer still saw the intermittent test first, inside the budget.
      expect(result.visits('fixer')).toBe(2)
      expect(result.path.slice(result.path.indexOf('checks-decision-intermittent'), result.path.indexOf('checks-decision-intermittent') + 5)).toEqual(['checks-decision-intermittent', 'checks-decision-intermittent-stop', 'checks-decision-intermittent-verify', 'request-person-reverify', 'verify'])
      expect(request).toBe('r1')
      expect(result.visits(IMPLEMENT_FLAKY_PASS_NODES[0])).toBe(1)
      expect(result.end).toBe('done')
      // Any other answer is still one more correction round, and "stop" still ends at the typed end.
      const corrected = run({ verify: [redReceipt('r1'), intermittent], fixer: [wrote('c1')], 'checks-decision-intermittent': [answer(), answer('stop')] })
      expect(corrected.visits('checks-decision-intermittent')).toBe(2)
      expect(corrected.visits('request-person-reverify')).toBe(0)
      expect(corrected.end).toBe('stopped-on-checks')
    })

    it('an environment repair sends the red result back as a request, once per candidate', () => {
      let request: unknown
      const repaired: Step = { outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Installed the missing tool.', incomplete: [], environmentRepair: 'npm ci in the worktree' } } }
      const result = run({ verify: [redReceipt('r1'), state => { request = requestOf(state, 'environmentReverifyRequest'); return green('c1') }], fixer: [repaired] })
      expect(result.path.slice(result.path.indexOf('correction-environment'), result.path.indexOf('correction-environment') + 3)).toEqual(['correction-environment', 'mark-environment-reverify', 'verify'])
      expect(request).toBe('r1')
      expect(result.vars).toMatchObject({ environmentReverified: 'c1', environmentReverifyRequest: 'r1' })
      expect(result.vars).not.toHaveProperty('personReverifyRequest')
      expect(result.end).toBe('done')
    })

    it('an environment repair the fixer only declares never waives the rule for a test this change owns', () => {
      // The red result was not the environment's by Core's own reading; the fixer changed nothing and says it
      // repaired something. The request that follows is the recipe's, so Core keeps the rule: the test of the
      // change that now passes is intermittent (still a failure), goes to the fixer and then to the person.
      const claimed: Step = { outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Could not reproduce.', incomplete: [], environmentRepair: 're-ran npm install' } } }
      const seen: Array<Record<string, unknown>> = []
      const intermittent = (state: WalkState): Step => { seen.push({ ...state.$vars }); return red('c1', { receiptId: 'g2', noProgressCount: 2, intermittent: [{ command: 'npm', scope: 're-verify', reason: 'requested', requestedBy: 'recipe' }], intermittentReason: 'change-owned-test', reason: 'A test this change added failed and then passed on the same unchanged candidate' }) }
      const result = run({ verify: [redReceipt('r1'), intermittent], fixer: [claimed], 'checks-decision-intermittent': [answer('stop')] })
      expect(result.path.slice(result.path.indexOf('correction-environment'), result.path.indexOf('correction-environment') + 3)).toEqual(['correction-environment', 'mark-environment-reverify', 'verify'])
      // What Core is told on that visit: a request of the recipe, and no request of a person.
      expect(seen[0]).toMatchObject({ environmentReverifyRequest: 'r1' })
      expect(seen[0]).not.toHaveProperty('personReverifyRequest')
      expect(result.params.verify![1]).toMatchObject({ reverifyVars: ['environmentReverifyRequest'], personReverifyVars: ['personReverifyRequest'] })
      // Nothing is delivered on it: no flaky-pass record, no review, no archive.
      for (const node of [IMPLEMENT_FLAKY_PASS_NODES[0], 'reviewer', 'approve', 'archive']) expect(result.visits(node), node).toBe(0)
      expect(result.path).toContain('mark-intermittent-correction')
      expect(result.visits('fixer')).toBe(2)
      expect(result.visits('checks-decision-intermittent')).toBe(1)
      expect(result.end).toBe('stopped-on-checks')
    })

    it('the person asks for the checks again after an environment failure: the same failure comes back to the question, with no correction round nobody asked for', () => {
      // Core classed the failure as the environment's; the unreproduced re-verification never ran on this route,
      // and a requested identical failure keeps Core's count at 1.
      const environmentRed = (receiptId: string, extra: Record<string, unknown> = {}): Step => redReceipt(receiptId, { environmentFailure: true, noProgressCount: 1, ...extra })
      const requested = (receiptId: string, requests: number): Step => environmentRed(receiptId, { reverify: { requested: true, counted: false, requests, limit: 3 } })
      const result = run({ verify: [environmentRed('r1'), requested('r2', 1), requested('r3', 2), requested('r4', 3), requested('r5', 3)], fixer: [wrote('c1')], 'checks-decision': [answer('verify-again')] })
      expect(result.path).toContain('mark-environment-reverify')
      expect(result.visits('mark-unreproduced-reverify')).toBe(0)
      // One fixer round before the first question and one after it found nothing to change; no round after any
      // "Run the checks again".
      expect(result.visits('checks-decision')).toBe(PERSON_DECISION_LIMIT)
      expect(result.visits('request-person-reverify')).toBe(PERSON_DECISION_LIMIT)
      expect(result.visits('fixer')).toBe(2)
      expect(result.vars).toMatchObject({ correctionAttempts: 2, personDecisions: PERSON_DECISION_LIMIT, personReverifyCandidate: 'c1' })
      // The question names the receipt from before the automatic re-verification, never the placeholder.
      expect(String(result.params['checks-decision']![0]!.text)).toContain('Verification before the re-run: receipt r1.')
      const first = result.path.indexOf('request-person-reverify')
      expect(result.path.slice(first, first + 8)).toEqual(['request-person-reverify', 'verify', 'verify-red', 'record-red-receipt', 'verify-unsettled', 'checks-decision-budget', 'count-checks-decision', 'checks-decision-kind'])
      expect(result.end).toBe('checks-unresolved')
      expect(result.path).not.toContain('correction-exhausted')
      // The same holds when the only sign of the environment was the fixer's own declaration.
      const declared: Step = { outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Reinstalled.', incomplete: [], environmentRepair: 'npm ci' } } }
      const plainRequested = (receiptId: string, requests: number): Step => redReceipt(receiptId, { noProgressCount: 1, reverify: { requested: true, counted: false, requests, limit: 3 } })
      const claimed = run({ verify: [redReceipt('r1'), plainRequested('r2', 1), plainRequested('r3', 2), plainRequested('r4', 3)], fixer: [declared], 'checks-decision': [answer('verify-again'), answer('verify-again'), answer('stop')] })
      expect(claimed.visits('fixer')).toBe(2)
      expect(claimed.visits('checks-decision')).toBe(3)
      expect(claimed.end).toBe('stopped-on-checks')
    })

    it('a different failure after the person\'s request, or a failure of another candidate, is not taken for the answer to it', () => {
      const environmentRed = (receiptId: string, extra: Record<string, unknown> = {}): Step => redReceipt(receiptId, { environmentFailure: true, noProgressCount: 1, ...extra })
      // The checks failed another way on the requested visit (Core reports no `reverify`): that is a new failure for the fixer.
      const other = run({ verify: [environmentRed('r1'), environmentRed('r2', { reverify: { requested: true, counted: false, requests: 1, limit: 3 } }), redReceipt('r3'), state => green(current(state))], fixer: [wrote('c1'), wrote('c1'), wrote('c2')], 'checks-decision': [answer('verify-again')] })
      expect(other.visits('checks-decision')).toBe(1)
      expect(other.visits('fixer')).toBe(3)
      expect(other.end).toBe('done')
      // The request named candidate c1: a later red result of c2 that Core marks as a requested repeat (the environment
      // request of c2) is the recipe's own, and goes through the ordinary routes.
      const later = run({ verify: [environmentRed('r1'), environmentRed('r2', { reverify: { requested: true, counted: false, requests: 1, limit: 3 } }), environmentRed('r3', { reverify: { requested: true, counted: false, requests: 2, limit: 3 } }),
        red('c2', { receiptId: 'r4', environmentFailure: true }), red('c2', { receiptId: 'r5', environmentFailure: true, reverify: { requested: true, counted: false, requests: 1, limit: 3 } })],
      fixer: [wrote('c1'), wrote('c1'), wrote('c2'), wrote('c2')], 'checks-decision': [answer('verify-again'), answer('correct-again')] })
      expect(later.vars).toMatchObject({ personReverifyCandidate: 'c1', personDecisions: 2 })
      expect(later.visits('checks-decision')).toBe(2)
      // The last red result of c2 takes the ordinary route (here the spent budget), not the question.
      expect(later.path.slice(later.path.lastIndexOf('verify-unsettled'), later.path.lastIndexOf('verify-unsettled') + 3)).toEqual(['verify-unsettled', 'verify-intermittent', 'correction-context'])
      expect(later.end).toBe('correction-exhausted')
    })
  })

  describe('the ceiling of node visits (Core counts every visit, and a Continue inherits the count)', () => {
    const refused = (reason: string): Step => ({ outcome: 'failed', output: { reason } })
    const gaps = (state: WalkState): Step => ({ outcome: 'gaps', output: { status: 'gaps', candidateHash: current(state), summary: 'Requirement trace: gaps.' } })
    /** Every bounded budget of the recipe spent in one run, each through its longest route, and the run still delivers. */
    const everything = (): Script => {
      let build = 0, fix = 0
      const flakyGreen = (state: WalkState): Step => green(current(state), { flaky: [{ command: 'npm' }], flakyNote: 'npm test passed on a re-run' })
      return {
        architect: [planned([{ repositoryId: 'repo', command: 'node', args: ['--check', 'a.js'] }])],
        // Two plan repairs.
        validate: [{ outcome: 'fail' }, { outcome: 'fail' }, { outcome: 'pass' }],
        // Three implementation attempts and two unblock turns before the tasks are ticked.
        developer: [() => wrote(`d${++build}`)],
        tasks: [{ outcome: 'fail' }, { outcome: 'fail' }, { outcome: 'fail' }, { outcome: 'fail' }, { outcome: 'pass' }],
        unblock: [{ outcome: 'next', output: { candidateHash: 'u1', structured: { summary: 'Finished.', incomplete: [], humanChecks: [] } } }],
        'unblock-tasks': [{ outcome: 'fail' }, { outcome: 'pass' }],
        // Trace gaps that never close: both trace returns, then the gap checks of every later round.
        trace: [gaps], 'trace-receipt': [gaps],
        verify: [flakyGreen],
        // Six rejected reviews (three rounds, then the three the person grants), then approval.
        reviewer: [...Array.from({ length: 6 }, () => (state: WalkState) => rejected(current(state))), state => approved(current(state))],
        fixer: [() => wrote(`f${++fix}`)],
        'review-decision': [answer('one-more-round')],
        // Two archives refused as unverified: each is verified, traced, reviewed and approved again.
        archive: [refused('unverified'), refused('unverified'), { outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }],
        // The archived candidate is red once and passes on the second verification.
        'verify-archive': [red('a1'), green('a1', { flaky: [{ command: 'npm' }], flakyNote: 'npm test passed on a re-run' })],
      }
    }
    /** How many rounds granted by a Continue, each up to its delivery, must still fit after such a run. */
    const CONTINUE_ROOM = 12

    it('leaves room for every budget spent in one run and for the Continues a person grants after it', () => {
      const ceiling = definition().maxTransitions
      expect(ceiling).toBe(IMPLEMENT_EXTENDED_MAX_TRANSITIONS)
      const result = walkDefinition(definition(), { ...HAPPY, ...everything() }, undefined, 10_000)
      expect(result.end).toBe('done')
      expect(result.vars).toMatchObject({ planRepairs: 2, implementationAttempts: 3, unblockAttempts: 2, traceRepairs: 2, correctionAttempts: 6, correctionLimit: 6, personDecisions: 3, archiveRetries: 2 })
      expect([result.visits('preflight'), result.visits('fixer'), result.visits('archive'), result.visits('verify-archive')]).toEqual([0, 6, 3, 2])
      // One granted round up to its delivery: from the grant to the end, with an archive that needs no retry.
      const round = result.path.slice(result.path.lastIndexOf('grant-correction'), result.path.indexOf('archive')).length + result.path.slice(result.path.lastIndexOf('archive')).length
      // The run uses well under half of the ceiling, and the rest holds many granted rounds.
      expect(result.path.length * 2).toBeLessThan(ceiling)
      expect(result.path.length + CONTINUE_ROOM * round).toBeLessThan(ceiling)
      // The walker itself stops such a run at the ceiling the pinned graph keeps: the old number was too low for this graph.
      expect(result.path.length).toBeGreaterThan(IMPLEMENT_MAX_TRANSITIONS)
    })

    it('a run that spent its corrections can still be continued: the granted round reaches the delivery inside the ceiling', () => {
      // The always-rejected run of the review: it ends with the question cap reached.
      const spent = walkDefinition(definition(), { ...HAPPY, ...everything(), reviewer: [state => rejected(current(state))] }, undefined, 10_000)
      expect(spent.end).toBe('correction-exhausted')
      const ceiling = definition().maxTransitions
      const granted = everything()
      const delivered = walkDefinition(definition(), { ...HAPPY, ...granted }, undefined, 10_000)
      const round = delivered.path.slice(delivered.path.lastIndexOf('grant-correction'), delivered.path.indexOf('archive')).length + delivered.path.slice(delivered.path.lastIndexOf('archive')).length
      expect(spent.path.length + CONTINUE_ROOM * round).toBeLessThan(ceiling)
    })
  })

  describe('delivery with open findings across an archive that sends the run back (option on)', () => {
    const open: ImplementRecipeOptions = { openFindingsDelivery: true }
    const refused = (reason: string): Step => ({ outcome: 'failed', output: { reason } })
    const archived: Step = { outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }
    /** A rejection the guard lets the person accept: no finding a requirement needs. */
    const acceptable = (state: WalkState): Step => ({ outcome: 'next', output: { candidateHash: current(state), structured: { approved: false, summary: 'A nicer name.', issues: ['src/a.ts: rename tmp'], requirementIssues: [], score: 60, aspects, brief: { humanChecks: [] } } } })
    const fixingFrom = (start: number): Script[string] => { let round = start; return [() => wrote(`c${++round}`)] }

    it('keeps the acceptance for the same verified candidate: no new round on findings the person already accepted', () => {
      const result = run({ reviewer: [acceptable], fixer: fixingFrom(1), 'review-decision-deliverable': [answer('deliver-open-findings')], archive: [refused('unverified'), archived] }, open)
      expect(result.visits('review-decision-deliverable')).toBe(1)
      expect(result.visits('fixer')).toBe(3)
      const retry = result.path.indexOf('count-archive-retry')
      expect(result.path.slice(retry, retry + 12).filter(node => !['verify-flaky', 'record-trace', 'trace-receipt-gaps', 'trace-receipt-budget'].includes(node))).toEqual(['count-archive-retry', 'verify', 'trace-receipt', 'reviewer', 'open-findings-standing', 'open-findings-same-candidate', 'approve', 'approval-policy', 'archive'])
      expect(result.vars).toMatchObject({ openFindingsAccepted: true, openFindingsCandidate: 'c4', personDecisions: 1 })
      expect(result.end).toBe(IMPLEMENT_OPEN_FINDINGS_END)
      expect(String(result.completion.reason)).toContain('src/a.ts: rename tmp')
    })

    it('a candidate that changed since the acceptance is judged from scratch, and a clean delivery is never labelled with the old answer', () => {
      // The archive refuses because the candidate moved (c4 became c5): the reviewer now approves it.
      const moved = (hash: string) => (): Step => green(hash)
      const result = run({ reviewer: [acceptable, acceptable, acceptable, acceptable, () => approved('c5')], fixer: fixingFrom(1), 'review-decision-deliverable': [answer('deliver-open-findings')],
        verify: [state => green(current(state)), state => green(current(state)), state => green(current(state)), state => green(current(state)), moved('c5')], 'trace-receipt': [state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), () => traced('c5')],
        approve: [{ outcome: 'next', output: { candidateHash: 'c4', response: { approved: true } } }], archive: [refused('candidate_changed'), archived] }, open)
      expect(result.path).toContain('clear-open-findings')
      expect(result.vars.openFindingsAccepted).toBe(false)
      expect(result.end).toBe('done')
      // The same, with a reviewer that still rejects the changed candidate: the person is asked again, never skipped.
      const again = run({ reviewer: [acceptable, acceptable, acceptable, acceptable, () => ({ outcome: 'next', output: { candidateHash: 'c5', structured: { approved: false, summary: 'Still.', issues: ['src/b.ts: other'], requirementIssues: [], score: 60, aspects, brief: { humanChecks: [] } } } })], fixer: fixingFrom(1),
        'review-decision-deliverable': [answer('deliver-open-findings'), answer('stop')],
        verify: [state => green(current(state)), state => green(current(state)), state => green(current(state)), state => green(current(state)), moved('c5')], 'trace-receipt': [state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), () => traced('c5')],
        archive: [refused('candidate_changed'), archived] }, open)
      expect(again.visits('review-decision-deliverable')).toBe(2)
      expect(again.end).toBe('stopped-by-person')
    })

    it('one more round after the acceptance withdraws it: the corrected and approved change is a clean delivery', () => {
      // Accept, the archive is refused as unverified on a candidate that moved, the person then asks for a round.
      const result = run({ reviewer: [acceptable, acceptable, acceptable, acceptable, () => ({ outcome: 'next', output: { candidateHash: 'c5', structured: { approved: false, summary: 'Still.', issues: ['src/b.ts: other'], requirementIssues: [], score: 60, aspects, brief: { humanChecks: [] } } } }), state => approved(current(state))],
        fixer: [() => wrote('c2'), () => wrote('c3'), () => wrote('c4'), () => wrote('c6')],
        'review-decision-deliverable': [answer('deliver-open-findings'), answer('one-more-round')],
        verify: [state => green(current(state)), state => green(current(state)), state => green(current(state)), state => green(current(state)), () => green('c5'), state => green(current(state))],
        'trace-receipt': [state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), state => traced(current(state)), () => traced('c5'), state => traced(current(state))],
        archive: [refused('candidate_changed'), archived] }, open)
      expect(result.visits('fixer')).toBe(4)
      expect(result.vars.openFindingsAccepted).toBe(false)
      expect(result.end).toBe('done')
    })
  })

  describe('the requirement-trace gate: its own budget, never an implementation attempt', () => {
    const gaps = (candidateHash: string, summary = 'Requirement trace: 1 requirement has no tagged test: auth/login.'): Step => ({ outcome: 'gaps', output: { status: 'gaps', candidateHash, summary } })
    /** A developer that changes the candidate on every turn. */
    const developing = (): Script[string] => { let turn = 0; return [() => wrote(`d${++turn}`)] }

    it('returns a gap to the developer within the trace budget, then goes on to verification and review: a trace never ends the run', () => {
      const result = run({ developer: developing(), trace: [state => gaps(current(state))] })
      // The first candidate and one more per return; the third trace finds the budget spent and the run goes on.
      expect(result.visits('developer')).toBe(1 + TRACE_REPAIR_LIMIT)
      expect(result.visits('trace')).toBe(1 + TRACE_REPAIR_LIMIT)
      expect(result.path.slice(result.path.lastIndexOf('trace'), result.path.lastIndexOf('trace') + 4)).toEqual(['trace', 'trace-gaps', 'trace-budget', 'verify'])
      expect(result.vars).toMatchObject({ traceRepairs: TRACE_REPAIR_LIMIT, traceRepairLimit: TRACE_REPAIR_LIMIT, implementationAttempts: 0, lastTraceHash: 'd2' })
      // The developer received the exact list.
      expect(String(result.params.developer![1]!.prompt)).toContain('auth/login')
      expect(result.visits('verify')).toBe(1)
      expect(result.end).toBe('done')
    })

    it('does not repeat a return that changed nothing', () => {
      const result = run({ trace: [gaps('c1')] })
      expect(result.visits('developer')).toBe(2)
      expect(result.path.slice(result.path.lastIndexOf('trace'), result.path.lastIndexOf('trace') + 3)).toEqual(['trace', 'trace-gaps', 'verify'])
      expect(result.vars).toMatchObject({ traceRepairs: 1, implementationAttempts: 0 })
      expect(result.end).toBe('done')
    })

    it('leaves the implementation budget whole: unfinished tasks after two trace returns still get every implementation attempt, and the end says what it counted', () => {
      const unfinished: Step = { outcome: 'next', output: { structured: { summary: 'Could not finish.', incomplete: ['4.1 wire the form'], humanChecks: [] } } }
      const result = run({
        developer: developing(),
        trace: [state => gaps(current(state))],
        // Complete for the two candidates the trace sent back, unticked tasks from then on.
        tasks: [{ outcome: 'pass' }, { outcome: 'pass' }, { outcome: 'fail' }],
        unblock: [unfinished], 'unblock-tasks': [{ outcome: 'fail' }],
      })
      expect(result.vars).toMatchObject({ traceRepairs: TRACE_REPAIR_LIMIT, implementationAttempts: 3, implementationLimit: 3, unblockAttempts: UNBLOCK_LIMIT })
      // One first turn, two trace returns, three implementation attempts.
      expect(result.visits('developer')).toBe(1 + TRACE_REPAIR_LIMIT + 3)
      expect(result.end).toBe('implementation-exhausted')
      expect(String(result.completion.reason)).toContain('Implementation attempt limit reached (3/3)')
      const nodes = definition().nodes as Record<string, unknown>
      expect(spentBudgetAt(nodes, result.end, result.path)).toMatchObject({ counter: 'implementationAttempts' })
    })

    it('a tagged test no passing command reached is returned once after a green verification, and is the reviewer\'s to judge when the developer cannot close it', () => {
      const undemonstrated = (candidateHash: string): Step => gaps(candidateHash, 'Requirements whose tagged tests did not pass in receipt r-c1: - auth/login (no verification command runs its tagged test)')
      // Closed by the developer: one more turn, verified and traced again, clean.
      const closed = run({ developer: [wrote('c1'), wrote('c2')], 'trace-receipt': [undemonstrated('c1'), state => traced(current(state))] })
      expect(closed.path.slice(closed.path.indexOf('trace-receipt'), closed.path.indexOf('trace-receipt') + 6)).toEqual(['trace-receipt', 'record-trace', 'trace-receipt-gaps', 'trace-receipt-budget', 'begin-receipt-trace-repair', 'developer'])
      expect(String(closed.params.developer![1]!.prompt)).toContain('no verification command runs its tagged test')
      expect(closed.vars).toMatchObject({ traceRepairs: 1, implementationAttempts: 0 })
      expect([closed.visits('developer'), closed.visits('verify'), closed.visits('reviewer')]).toEqual([2, 2, 1])
      expect(closed.end).toBe('done')
      // Not closed (the developer changed nothing): no second return for the same candidate; the reviewer reads the list.
      const open = run({ 'trace-receipt': [undemonstrated('c1')] })
      expect(open.visits('developer')).toBe(2)
      expect(open.vars).toMatchObject({ traceRepairs: 1, implementationAttempts: 0 })
      expect(open.path.slice(open.path.lastIndexOf('trace-receipt'), open.path.lastIndexOf('trace-receipt') + 4)).toEqual(['trace-receipt', 'record-trace', 'trace-receipt-gaps', 'reviewer'])
      expect(String(open.params.reviewer![0]!.prompt)).toContain('no verification command runs its tagged test')
      // With the budget spent before verification, the receipt trace returns nothing either.
      const spent = run({ developer: developing(), trace: [state => gaps(current(state)), state => gaps(current(state)), state => traced(current(state))], 'trace-receipt': [state => undemonstrated(current(state))] })
      expect(spent.vars.traceRepairs).toBe(TRACE_REPAIR_LIMIT)
      expect(spent.path.slice(spent.path.lastIndexOf('trace-receipt'), spent.path.lastIndexOf('trace-receipt') + 5)).toEqual(['trace-receipt', 'record-trace', 'trace-receipt-gaps', 'trace-receipt-budget', 'reviewer'])
      expect(spent.end).toBe('done')
    })

    it('reads the developer\'s own untestable declarations where Core announces it, and such a requirement is not a gap', () => {
      const nodes = definition().nodes
      expect(supportsDeclaredUntestable(full)).toBe(true)
      for (const id of ['trace', 'trace-receipt']) expect(nodes[id].params, id).toMatchObject({ untestableFrom: 'developer' })
      const schema = nodes.developer.params.structuredOutput as { required: string[]; properties: Record<string, unknown> }
      expect(schema.required).toEqual(['summary', 'incomplete'])
      expect(schema.properties.untestable).toEqual({ type: 'array', maxItems: 50, items: { type: 'object', properties: { requirement: { type: 'string' }, reason: { type: 'string' } }, required: ['requirement', 'reason'], additionalProperties: false } })
      expect(String(nodes.developer.params.prompt)).toContain('declare it in untestable as {requirement: "<capability>/<requirement-slug>", reason}')
      // Core reports a declared requirement as `attention`: straight on to verification, no return, no budget spent.
      const declared: Step = { outcome: 'attention', output: { status: 'attention', candidateHash: 'c1', summary: 'Requirements with no test that the author declared untestable: - docs/readme (Readme): only documentation.' } }
      const result = run({ developer: [{ outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Done.', incomplete: [], untestable: [{ requirement: 'docs/readme', reason: 'only documentation' }] } } }], trace: [declared], 'trace-receipt': [declared] })
      expect(result.visits('developer')).toBe(1)
      expect(result.vars).toMatchObject({ traceRepairs: 0 })
      // The reviewer reads the claim as the author's, with the rest of the trace.
      expect(String(result.params.reviewer![0]!.prompt)).toContain('the author declared untestable')
      expect(result.end).toBe('done')
      // A Core with the trace but without that capability gets neither the param nor the schema field.
      const older = Object.fromEntries(Object.entries(full).filter(([name]) => name !== 'requirementTraceUntestable'))
      const graph = configurableImplementGraph(older)
      const before = compileLoopToDefinition(graph, { id: 'factory:implement', title: 'Implement', provider: 'claude', constants: {}, roles: graph.config.agents!.roles, repositoryCount: 1, changeId: 'example' })
      expect(supportsDeclaredUntestable(older)).toBe(false)
      expect(JSON.stringify(before)).not.toContain('untestable')
      expect(String(before.nodes.developer.params.prompt)).toContain('say so in your summary instead of inventing one')
    })
  })

  describe('an archive Core refuses because the candidate is not the verified one', () => {
    const refused = (reason: string): Step => ({ outcome: 'failed', output: { reason } })
    const archived: Step = { outcome: 'next', output: { archived: true, carried: false, candidateHash: 'a1' } }

    it('is verified and reviewed again before the next archive attempt, never a dead end', () => {
      for (const reason of ['unverified', 'candidate_changed']) {
        const result = run({ archive: [refused(reason), archived] })
        expect(result.path.slice(result.path.indexOf('archive'), result.path.indexOf('archive') + 4), reason).toEqual(['archive', 'archive-retry', 'count-archive-retry', 'verify'])
        // A fresh verification, a fresh trace against it, a fresh review and a fresh approval of that candidate.
        expect([result.visits('verify'), result.visits('trace-receipt'), result.visits('reviewer'), result.visits('approve'), result.visits('archive')], reason).toEqual([2, 2, 2, 2, 2])
        expect(result.visits('fixer'), reason).toBe(0)
        expect(result.vars.archiveRetries, reason).toBe(1)
        expect(result.end, reason).toBe('done')
      }
    })

    it('goes through the correction rounds when the fresh verification fails, and ends typed when the archive keeps refusing', () => {
      const corrected = run({ archive: [refused('candidate_changed'), archived], verify: [state => green(current(state)), red('c1'), state => green(current(state))], fixer: [wrote('c2')] })
      expect(corrected.visits('fixer')).toBe(1)
      expect(corrected.end).toBe('done')
      const refusing = run({ archive: [refused('unverified')] })
      expect(refusing.visits('archive')).toBe(3)
      expect(refusing.vars.archiveRetries).toBe(2)
      expect(refusing.end).toBe('archive-failed')
      // An OpenSpec rejection repeats identically: it ends at once.
      const rejected = run({ archive: [{ outcome: 'failed', output: {} }] })
      expect(rejected.visits('archive')).toBe(1)
      expect(rejected.end).toBe('archive-failed')
    })
  })

  describe('a red verification of the archived candidate', () => {
    it('is verified once more, unless Core already settled it inside the visit', () => {
      const twice = run({ 'verify-archive': [red('a1')] })
      expect(twice.path.slice(-6)).toEqual(['verify-archive', 'archive-reverify', 'mark-archive-reverify', 'verify-archive', 'archive-reverify', 'archive-verification-failed'])
      for (const flakyConfirmation of [{ status: 'confirmed', sameFailingSet: true }, { status: 'not-eligible', reason: 'change-owned-test' }, { status: 'not-eligible', reason: 'ownership-unknown' }]) {
        const result = run({ 'verify-archive': [red('a1', { flakyConfirmation })] })
        expect(result.path.slice(-3), JSON.stringify(flakyConfirmation)).toEqual(['verify-archive', 'archive-reverify', 'archive-verification-failed'])
        expect(result.visits('verify-archive')).toBe(1)
      }
      for (const flakyConfirmation of [{ status: 'not-eligible', reason: 'no-flake-signal' }, { status: 'skipped', reason: 'deadline' }, { status: 'inconclusive' }]) {
        expect(run({ 'verify-archive': [red('a1', { flakyConfirmation })] }).visits('verify-archive'), JSON.stringify(flakyConfirmation)).toBe(2)
      }
    })
  })

  describe('which budget a run spent, read from the path it took', () => {
    const nodes = definition().nodes as Record<string, unknown>

    it('declares rounds as budgets and questions as a cap that is not one', () => {
      const budgets = Object.fromEntries(recipeBudgets(nodes).map(budget => [budget.counter, budget]))
      expect(Object.keys(budgets).sort()).toEqual(['correctionAttempts', 'implementationAttempts', 'planRepairs', 'traceRepairs', 'unblockAttempts'])
      // The trace returns are their own budget; no end closes it, so no Continue ever grants a trace round.
      expect(budgets.traceRepairs).toMatchObject({ limit: TRACE_REPAIR_LIMIT, checkNode: 'trace-budget', checks: ['trace-budget', 'trace-receipt-budget'], spentEnds: [], checkSpentEnd: null })
      expect(budgets.implementationAttempts!.countNodes.map(counted => counted.node)).toEqual(['begin-implementation'])
      // The correction check no longer leads straight to an end: the end behind its routing is still its own.
      expect(budgets.correctionAttempts).toMatchObject({ limit: 3, checkNode: 'correction-budget', checks: ['correction-budget'], spentEnds: ['correction-exhausted'], checkSpentEnd: 'correction-exhausted', roundSteps: ['fixer'] })
      expect(budgets.implementationAttempts).toMatchObject({ checkNode: 'implementation-budget', checkSpentEnd: null, spentEnds: ['implementation-exhausted'] })
      expect(budgets).not.toHaveProperty('personDecisions')
    })

    it('a run that spent its corrections with red checks names the correction budget, at its own check', () => {
      const result = run({ fixer: fixing(), verify: [state => red(current(state))] })
      expect(result.end).toBe('correction-exhausted')
      expect(result.visits('fixer')).toBe(3)
      for (const question of ['review-decision', ...CHECKS_DECISION_NODES]) expect(result.visits(question)).toBe(0)
      expect(spentBudgetAt(nodes, result.end, result.path)).toMatchObject({ counter: 'correctionAttempts', checkNode: 'correction-budget', checkSpentEnd: 'correction-exhausted' })
      expect(spentBudgetAt(nodes, result.end)).toMatchObject({ counter: 'correctionAttempts' })
    })

    it('an end the person or the question cap reached is nobody\'s spent budget', () => {
      for (const end of ['correction-stalled', IMPLEMENT_PERSON_STOP_END, ...IMPLEMENT_CHECKS_STOP_ENDS, 'archive-verification-failed', 'failed']) expect(spentBudgetAt(nodes, end), end).toBeNull()
      // Green checks, the reviewer keeps rejecting, the person says stop at the question.
      const stopped = run({ fixer: fixing(), reviewer: [state => rejected(current(state))], 'review-decision': [answer('stop')] })
      expect(stopped.end).toBe(IMPLEMENT_PERSON_STOP_END)
      expect(spentBudgetAt(nodes, stopped.end, stopped.path)).toBeNull()
      // The ids the continuation maps are the recipe's own.
      expect(PERSON_STOP_END).toBe(IMPLEMENT_PERSON_STOP_END)
      expect([...CHECKS_STOP_ENDS]).toEqual([...IMPLEMENT_CHECKS_STOP_ENDS])
      for (const end of [IMPLEMENT_PERSON_STOP_END, ...IMPLEMENT_CHECKS_STOP_ENDS]) expect((nodes[end] as { kind: string }).kind, end).toBe('end')
    })
  })
})
