import { describe, expect, it } from 'vitest'
import { configurableImplementGraph, DEVELOPER_SELF_REVIEW, ENVIRONMENT_REPAIR_EXPR, PLAN_REPAIR_LIMIT, UNBLOCK_LIMIT, VERIFICATION_PROPOSAL_RULE } from './loop-implement-recipe'
import { BROWSER_PLAN_AVAILABLE, BROWSER_PLAN_UNAVAILABLE, BROWSER_REVIEW_UNAVAILABLE, HOST_BROWSER_PLAN_TOKEN, HOST_BROWSER_REVIEW_TOKEN } from './loop-host-facts'
import { factoryLoopsForCapabilities } from './loop-factory'
import { compileLoopToDefinition } from './loop-definition'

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
