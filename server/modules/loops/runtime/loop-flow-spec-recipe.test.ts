import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileLoopToDefinition, type CoreWorkflowDefinition } from './loop-definition'
import { CORE_NODE_KINDS, validateLoopGraph } from './loop-graph'
import {
  FLOW_ARCHIVE_VERIFICATION_FAILED_END, FLOW_CHANGES_REQUESTED_END, FLOW_CHECK_REPAIRS, FLOW_CHECK_STALLED_END, FLOW_DELIVER_GUARD_EXPR, FLOW_DROPPED_CHECK_NODE, FLOW_ENVIRONMENT_BLOCKED_END, FLOW_EXTENDED_MAX_TRANSITIONS,
  FLOW_CHECK_ROUND_ROOM_EXPR, FLOW_ENVIRONMENT_QUESTION_NO_ROUND, FLOW_GRANT_ROOM_EXPR, FLOW_PROPOSAL_QUESTION_NO_ROUND, FLOW_GRANTED_ROUNDS, FLOW_OPEN_FINDINGS_END, FLOW_OPEN_FINDINGS_FLAG, FLOW_QUESTIONS, FLOW_READ_RETRY, FLOW_REVIEW_ROUNDS, FLOW_SCOPE_DECISION_END, FLOW_SCOPE_QUESTION_NO_ROUND, FLOW_SCOPE_QUESTIONS,
  FLOW_TOTAL_ROUNDS, FLOW_UNVERIFIED_END, flowCheckStuckExpr, flowSpecFeatures, flowSpecGraph, type FlowSpecOptions, FLOW_ARCHIVE_RETRIES, FLOW_ARCHIVE_RETRY_EXPR, FLOW_REVERIFY_REQUEST_VAR } from './loop-flow-spec-recipe'
import { READ_ROLE_RETRY, withReceiptCarryMode } from './loop-implement-recipe'
import { recipeBudgets, spentBudgetAt } from './lineage-budget'
import { ACCEPTED_WITH_FINDINGS_ENDS, DELIVER_WITH_FINDINGS_OPTIONS } from './loop-run-evidence'
import { recipeCapabilitySets, validateDefinitionAgainstGeneration, type CoreGeneration } from './loop-recipe-core-compat'
import { evaluateExpression, walkDefinition, type Evaluate, type Script, type Step, type WalkState } from './__fixtures__/flow-spec-walk'

// What the recipe offers a Core depends only on the capabilities that Core advertises. Three things are pinned here:
// a Core released before loops phase 1 receives the definition it always received (a recorded copy), every
// combination of capabilities compiles to a definition that is valid and never references a variable, an output
// or a node that does not exist, and each branch of the phase-1 routing goes where its design says.

/** The capabilities of Core 6.13.0, the release Desktop pins while phase 1 is in development (contract 5.18). */
const PINNED: Record<string, number> = {
  openRoles: 1, scopedRecovery: 1, efficientRoleExecution: 1, reproducibleVerification: 1, implementationEfficiencyMetrics: 1, compactAgentLoop: 1, configurableGuardrails: 1, compactOutputBudget: 1,
  roleThinkingControl: 1, repositoryScope: 1, engineV2: 1, workflowAgentSteps: 1, implementationSteps: 1, workflowDefinitions: 1, fanOut: 1, fork: 1, forkIdempotency: 1, steeringInbox: 1, hostBlockers: 1,
  setupCommands: 1, environmentFacts: 1, verificationSummary: 1, sessions: 1, flowSessions: 1, reviewBrief: 1, deriveChange: 1, architectClarifications: 1, specTrace: 1, baselineOnTouch: 1, rulesInventory: 1,
  pauseRuns: 1, failureClassification: 4, findingLocations: 1, hostTasks: 1, hostTaskInline: 1, unlimitedTurns: 1, humanTasks: 1, roleDecisions: 1, reviewTriage: 2, environmentRepairSignal: 1, machineInstalls: 1,
  questionOptions: 1, routeOverrides: 1, forkRouteOverrides: 1,
}
/** What contract 5.21 (loops phase 1) adds. */
const PHASE1_FLAGS: Record<string, number> = {
  stopRecord: 1, endStopCode: 1, nodeRetryCodes: 1, launchRetry: 1, structuredReemit: 1, toolIdleWindow: 1, schemaOnResume: 1, awakeTimeLimits: 1, limitReasons: 1, verificationFlakyConfirm: 1,
  verificationBaseline: 1, verificationFailureSet: 1, receiptCarry: 1, archiveBinding: 1, archiveAlreadyDoneFirst: 1, requirementTrace: 1,
  verificationReverify: 1, requirementTraceUntestable: 1,
}
const PHASE1: Record<string, number> = { ...PINNED, failureClassification: 5, ...PHASE1_FLAGS }
const without = (...names: string[]): Record<string, number> => Object.fromEntries(Object.entries(PHASE1).filter(([name]) => !names.includes(name)))

// The trace piece is gated on this Desktop's own node-kind list as well as on Core's capability. Recorded
// before the list is completed for the rest of this file, so the routing tests cover the whole recipe either way.
const traceKindKnown = (CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')
const traceBefore = flowSpecFeatures(PHASE1).trace
if (!traceKindKnown) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')

const roles = { deriver: { access: 'read' as const }, developer: { access: 'write' as const }, reviewer: { access: 'read' as const } }
const launch = { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'claude', constants: {}, roles }
const compile = (capabilities?: Record<string, number>, options?: FlowSpecOptions): CoreWorkflowDefinition => compileLoopToDefinition(flowSpecGraph(capabilities, options), launch)
const OPTION_SETS: Array<[string, FlowSpecOptions]> = [['defaults', {}], ['open findings', { openFindingsDelivery: true }], ['trusted carry', { carryReceipt: 'trusted' }], ['no carry', { carryReceipt: 'off' }]]

const fixtures = path.join(__dirname, '__fixtures__')
const legacy = JSON.parse(readFileSync(path.join(fixtures, 'flow-spec-legacy-definitions.json'), 'utf8')) as Record<'minimal' | 'hostBlockers' | 'testEvidence' | 'both', CoreWorkflowDefinition>
const legacyFor = (capabilities: Record<string, number>): CoreWorkflowDefinition =>
  legacy[capabilities.hostBlockers === 1 ? (capabilities.hostTaskInline === 1 ? 'both' : 'hostBlockers') : capabilities.hostTaskInline === 1 ? 'testEvidence' : 'minimal']
const generations = readdirSync(path.join(fixtures, 'core-generations')).filter(file => /^core-\d+\.\d+\.\d+\.json$/.test(file))
  .map(file => JSON.parse(readFileSync(path.join(fixtures, 'core-generations', file), 'utf8')) as CoreGeneration)

describe('a Core released before loops phase 1', () => {
  it('receives, capability for capability, the definition it received before', () => {
    expect(compile(undefined)).toEqual(legacy.minimal)
    expect(compile({ hostBlockers: 1 })).toEqual(legacy.hostBlockers)
    expect(compile({ hostTaskInline: 1 })).toEqual(legacy.testEvidence)
    expect(compile({ hostBlockers: 1, hostTaskInline: 1 })).toEqual(legacy.both)
  })

  it('keeps that definition for everything Core 6.13.0 advertises, and for that set without any one capability', () => {
    for (const { label, capabilities } of recipeCapabilitySets(PINNED)) expect(compile(capabilities), label).toEqual(legacyFor(capabilities))
    // Options that only mean something to a phase-1 Core change nothing for an older one.
    for (const [label, options] of OPTION_SETS) expect(compile(PINNED, options), label).toEqual(legacy.both)
  })

  it('keeps it for every recorded Core generation without the phase-1 capabilities', () => {
    const older = generations.filter(generation => generation.capabilities.deriveChange === 1 && generation.capabilities.endStopCode !== 1)
    expect(older.length).toBeGreaterThan(0)
    for (const generation of older) {
      for (const { label, capabilities } of recipeCapabilitySets(generation.capabilities)) {
        const definition = compile({ ...capabilities, deriveChange: 1 })
        expect(definition, `${generation.coreVersion} ${label}`).toEqual(legacyFor(capabilities))
        expect(validateDefinitionAgainstGeneration(definition, generation), `${generation.coreVersion} ${label}`).toEqual([])
      }
    }
  })

  it('turns nothing of phase 1 on', () => {
    expect(flowSpecFeatures(PINNED)).toEqual({ hostBlockers: true, testEvidence: true, typedEnds: false, decisions: false, environmentBranch: false, proposalDrop: false, fingerprint: false, flakyConfirm: false, requestedReverify: false, archiveRetry: false, adopt: false, trace: false, carry: false, readRetry: false, deliver: false })
    expect(flowSpecFeatures(PINNED, { openFindingsDelivery: true, carryReceipt: 'trusted' })).toEqual(flowSpecFeatures(PINNED))
  })
})

describe('what each capability turns on', () => {
  it('reads every feature from the capability that proves it', () => {
    expect(flowSpecFeatures(PHASE1)).toEqual({ hostBlockers: true, testEvidence: true, typedEnds: true, decisions: true, environmentBranch: true, proposalDrop: true, fingerprint: true, flakyConfirm: true, requestedReverify: true, archiveRetry: true, adopt: false, trace: true, carry: true, readRetry: true, deliver: false })
    expect(flowSpecFeatures({ ...PHASE1, deriveAdopt: 1 }).adopt).toBe(true)
    expect(flowSpecFeatures(PHASE1, { openFindingsDelivery: true }).deliver).toBe(true)
    // The phase-1 routing as a whole waits for typed ends: the questions and budgets of a Core without them stay off.
    expect(flowSpecFeatures(without('endStopCode'))).toMatchObject({ typedEnds: false, decisions: false, environmentBranch: false, proposalDrop: false, fingerprint: false, flakyConfirm: true, trace: true, carry: true, readRetry: true })
    expect(flowSpecFeatures(without('questionOptions'))).toMatchObject({ typedEnds: true, decisions: false, environmentBranch: true, proposalDrop: false, fingerprint: true })
    expect(flowSpecFeatures(without('verificationSummary'))).toMatchObject({ typedEnds: true, decisions: false, fingerprint: false, proposalDrop: false })
    expect(flowSpecFeatures(without('environmentRepairSignal'))).toMatchObject({ decisions: true, environmentBranch: false, proposalDrop: false })
    expect(flowSpecFeatures(without('verificationFlakyConfirm')).flakyConfirm).toBe(false)
    // The requested re-verification has its own capability, and needs the question that makes the request.
    expect(flowSpecFeatures(without('verificationFlakyConfirm')).requestedReverify).toBe(true)
    for (const name of ['verificationReverify', 'questionOptions', 'environmentRepairSignal', 'endStopCode']) expect(flowSpecFeatures(without(name)).requestedReverify, name).toBe(false)
    expect(flowSpecFeatures(without('endStopCode')).archiveRetry).toBe(false)
    expect(flowSpecFeatures(without('requirementTrace'))).toMatchObject({ trace: false, deliver: false })
    expect(flowSpecFeatures(without('requirementTrace'), { openFindingsDelivery: true }).deliver).toBe(false)
    expect(flowSpecFeatures(without('receiptCarry')).carry).toBe(false)
    expect(flowSpecFeatures(PHASE1, { carryReceipt: 'off' }).carry).toBe(false)
    expect(flowSpecFeatures(without('nodeRetryCodes')).readRetry).toBe(false)
  })

  it('offers the trace piece only when this Desktop knows the node kind', () => {
    // A recipe with a node kind the graph model does not list would be refused before Core ever saw it.
    expect(traceBefore).toBe(traceKindKnown)
  })

  it('names the open-findings end and its choice as the run evidence and the confirmation read them', () => {
    // Settlement labels a run that ended there, and every surface that answers for the person confirms that choice first.
    expect(ACCEPTED_WITH_FINDINGS_ENDS).toContain(FLOW_OPEN_FINDINGS_END)
    expect(DELIVER_WITH_FINDINGS_OPTIONS).toContain(FLOW_QUESTIONS.budget.deliver)
    expect(FLOW_OPEN_FINDINGS_FLAG).toBe('accepted_with_open_findings')
  })
})

/** Every capability set of a phase-1 Core, with every option set. */
const CASES = recipeCapabilitySets(PHASE1).flatMap(({ label, capabilities }) => OPTION_SETS.map(([name, options]) => ({ label: `${label}, ${name}`, capabilities: { ...capabilities, deriveChange: 1 }, options })))

describe('every capability set of a phase-1 Core', () => {
  it('compiles to a valid graph whose edges, variables and outputs all exist', () => {
    for (const { label, capabilities, options } of CASES) {
      const graph = flowSpecGraph(capabilities, options)
      expect(validateLoopGraph(graph).errors, label).toEqual([])
      const definition = compileLoopToDefinition(graph, launch)
      const ids = new Set(Object.keys(definition.nodes))
      const initialised = new Set(Object.keys((definition.nodes.init!.params.set ?? {}) as Record<string, unknown>))
      for (const [id, node] of Object.entries(definition.nodes)) {
        for (const [outcome, target] of Object.entries(node.ends)) expect(ids.has(String(target)), `${label}: ${id}.${outcome} -> ${String(target)}`).toBe(true)
        const text = JSON.stringify(node.params)
        // Core fails a node that interpolates a variable nobody set: every one is initialised by `init`.
        for (const match of text.matchAll(/\{\{run\.([A-Za-z][A-Za-z0-9_-]*)\}\}/g)) expect(initialised.has(match[1]!) || match[1] === 'changeId', `${label}: ${id} reads {{run.${match[1]}}}`).toBe(true)
        for (const match of text.matchAll(/\$vars\.([A-Za-z0-9_]+)/g)) expect(initialised.has(match[1]!), `${label}: ${id} reads $vars.${match[1]}`).toBe(true)
        for (const match of text.matchAll(/(?:\{\{outputs\.|\$outputs\.)([A-Za-z][A-Za-z0-9_-]*)/g)) expect(ids.has(match[1]!), `${label}: ${id} reads the output of ${match[1]}`).toBe(true)
        if (node.kind === 'assign') {
          const set = Object.keys((node.params.set ?? {}) as object), increment = Object.keys((node.params.increment ?? {}) as object)
          expect(set.filter(name => increment.includes(name)), `${label}: ${id}`).toEqual([])
          for (const name of increment) expect(typeof (definition.nodes.init!.params.set as Record<string, unknown>)[name], `${label}: ${id} increments ${name}`).toBe('number')
        }
      }
      // A definition with nothing of phase 1 keeps its transition budget; any other gets room for its own loops.
      const features = flowSpecFeatures(capabilities, options)
      const extended = features.typedEnds || features.flakyConfirm || features.trace || features.carry || features.readRetry
      expect(definition.maxTransitions, label).toBe(extended ? FLOW_EXTENDED_MAX_TRANSITIONS : 100)
    }
  })

  it('compiles a definition a recorded phase-1 Core accepts', () => {
    const phase1 = generations.filter(generation => generation.capabilities.endStopCode === 1)
    for (const generation of phase1) {
      for (const { label, capabilities } of recipeCapabilitySets(generation.capabilities)) {
        for (const [name, options] of OPTION_SETS) expect(validateDefinitionAgainstGeneration(compile({ ...capabilities, deriveChange: 1 }, options), generation), `${generation.coreVersion} ${label}, ${name}`).toEqual([])
      }
    }
  })

  it('asks every question with choices Core accepts and an answer for each of them', () => {
    for (const { label, capabilities, options } of CASES) {
      const definition = compile(capabilities, options)
      for (const [id, node] of Object.entries(definition.nodes)) {
        if (node.kind !== 'question') continue
        const params = node.params as { text: string; why: string; options: Array<{ id: string; label: string; meaning: string }>; endsRun: string[] }
        expect(params.why.length, `${label}: ${id}`).toBeLessThanOrEqual(600)
        expect(params.options.length, `${label}: ${id}`).toBeGreaterThanOrEqual(2)
        expect(params.options.length, `${label}: ${id}`).toBeLessThanOrEqual(6)
        for (const option of params.options) {
          expect(option.id, `${label}: ${id}`).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/)
          expect(option.label.length, `${label}: ${id}`).toBeLessThanOrEqual(80)
          expect(option.meaning.length, `${label}: ${id}`).toBeLessThanOrEqual(300)
        }
        // The one choice that ends the run is always there, and it is the route of any other answer too.
        expect(params.endsRun, `${label}: ${id}`).toEqual(['stop'])
        expect(params.options.map(option => option.id), `${label}: ${id}`).toContain('stop')
        // Every other choice has its own route.
        for (const option of params.options) if (option.id !== 'stop') expect(definition.nodes[`${id}-${option.id}`]?.kind, `${label}: ${id} ${option.id}`).toBe('condition')
      }
    }
  })

  it('has no question without the capabilities to ask it, and no deliver choice without the option', () => {
    for (const capabilities of [without('questionOptions'), without('endStopCode'), without('verificationSummary')]) expect(Object.values(compile(capabilities).nodes).filter(node => node.kind === 'question')).toEqual([])
    const questions = (options?: FlowSpecOptions) => Object.entries(compile(PHASE1, options).nodes).filter(([, node]) => node.kind === 'question').map(([id]) => id).sort()
    expect(questions()).toEqual(['budget-question', 'check-stuck-question', 'environment-question', FLOW_ENVIRONMENT_QUESTION_NO_ROUND, 'proposal-question', FLOW_PROPOSAL_QUESTION_NO_ROUND, 'scope-question', FLOW_SCOPE_QUESTION_NO_ROUND])
    expect(questions({ openFindingsDelivery: true })).toEqual(['budget-question', 'budget-question-deliver', 'check-stuck-question', 'deliver-question', 'environment-question', FLOW_ENVIRONMENT_QUESTION_NO_ROUND, 'proposal-question', FLOW_PROPOSAL_QUESTION_NO_ROUND, 'scope-question', FLOW_SCOPE_QUESTION_NO_ROUND])
    expect(JSON.stringify(compile(PHASE1))).not.toContain('requirementIssues')
    expect(compile(PHASE1).nodes[FLOW_OPEN_FINDINGS_END]).toBeUndefined()
  })
})

describe('the whole phase-1 recipe', () => {
  it('routes as recorded: every node, its kind and where each outcome goes', () => {
    // A change to the routing shows here as a changed line; prompts and params are pinned by the tests around this one.
    const table = (definition: CoreWorkflowDefinition): string[] => Object.entries(definition.nodes).map(([id, node]) =>
      `${id} [${node.kind}${node.kind === 'end' ? ` ${String(node.params.outcome)}${node.params.stopCode ? ` ${String(node.params.stopCode)}` : ''}` : ''}]${Object.entries(node.ends).map(([outcome, target]) => ` ${outcome}→${String(target)}`).join('')}`)
    expect(table(compile(PHASE1))).toMatchSnapshot('everything a phase-1 Core advertises')
    // What the open-findings option adds to it, and nothing else.
    const base = new Set(table(compile(PHASE1)))
    expect(table(compile(PHASE1, { openFindingsDelivery: true })).filter(line => !base.has(line))).toMatchSnapshot('added by the open-findings option')
  })
})

describe('params a Core must advertise', () => {
  const full = compile(PHASE1)

  it('confirms a red check once on the unchanged candidate, on every verification', () => {
    for (const id of ['check', 'check-configured', 'verify', 'verify-configured']) expect(full.nodes[id]!.params, id).toMatchObject({ flakyConfirm: 'auto' })
    const off = compile(without('verificationFlakyConfirm'))
    for (const id of ['check', 'check-configured', 'verify', 'verify-configured']) expect(off.nodes[id]!.params, id).not.toHaveProperty('flakyConfirm')
    // The reviewer reads a flaky pass as a note; the fixer reads an intermittent test as its work.
    expect(String(full.nodes.review!.params.prompt)).toContain('it is a note, never an issue and never a reason to reject')
    expect(String(full.nodes.fix!.params.prompt)).toContain('making it deterministic (never deleting or skipping it) is the correction')
    expect(String(off.nodes.review!.params.prompt)).not.toContain('flakyNote')
  })

  it('retries a dropped provider turn on the read node only', () => {
    expect(full.nodes.review!.retry).toEqual({ ...FLOW_READ_RETRY })
    // One list for the read turns of both recipes. An outage is NOT retried by the node: Core's CLI
    // executor already waits it out (15 s, 45 s), and a node retry on top multiplied that wait.
    expect(FLOW_READ_RETRY).toEqual({ ...READ_ROLE_RETRY, retryOn: [...READ_ROLE_RETRY.retryOn] })
    expect(FLOW_READ_RETRY.retryOn).toEqual(['idle_timeout', 'provider_request_error', 'provider_execution_error', 'incomplete_response'])
    expect(FLOW_READ_RETRY.maxAttempts).toBe(2)
    // Core never re-runs a write node through `retry`: asking for it there would promise what does not happen.
    for (const id of ['derive', 'tag', 'fix']) expect(full.nodes[id]!.retry, id).toBeUndefined()
    expect(compile(without('nodeRetryCodes')).nodes.review!.retry).toBeUndefined()
  })

  it('names why each failure end exists, only for a Core that reads it', () => {
    const codes = Object.fromEntries(Object.entries(full.nodes).filter(([, node]) => node.kind === 'end' && node.params.outcome === 'failure').map(([id, node]) => [id, node.params.stopCode]))
    expect(codes).toEqual({
      failed: undefined, [FLOW_ARCHIVE_VERIFICATION_FAILED_END]: 'verification_failed', [FLOW_CHANGES_REQUESTED_END]: 'budget_stop', [FLOW_SCOPE_DECISION_END]: 'scope_decision', [FLOW_CHECK_STALLED_END]: 'verification_failed', [FLOW_ENVIRONMENT_BLOCKED_END]: 'host_blocker',
      'host-blocked': 'host_blocker', 'host-blocked-archive': 'host_blocker', 'host-blocked-archive-configured': 'host_blocker',
    })
    expect(full.nodes['host-blocked']!.params).toMatchObject({ blockerFrom: 'check' })
    expect(JSON.stringify(compile(without('endStopCode')))).not.toContain('stopCode')
    // The success ends keep their verification requirement.
    expect(full.nodes.done!.params).toEqual({ outcome: 'success', requiresVerified: true })
    expect(full.nodes[FLOW_UNVERIFIED_END]!.params).toMatchObject({ outcome: 'success', requiresVerified: false })
  })

  it('archives in compare mode unless the launch says otherwise', () => {
    expect(full.nodes.archive!.params).toMatchObject({ carryReceipt: 'compare', requiresVerified: true, allowArchived: true })
    expect(full.nodes.archive!.ends).toEqual({ next: 'archive-carried', failed: 'archive-retry' })
    expect(compile(PHASE1, { carryReceipt: 'trusted' }).nodes.archive!.params).toMatchObject({ carryReceipt: 'trusted' })
    for (const definition of [compile(PHASE1, { carryReceipt: 'off' }), compile(without('receiptCarry'))]) {
      expect(definition.nodes.archive!.params).toEqual({ change: '{{run.changeId}}', allowArchived: true, requiresVerified: true })
      expect(definition.nodes['archive-carried']).toBeUndefined()
    }
    // The archive that delivers without local verification never carries anything.
    expect(full.nodes['archive-unverified']!.params).toEqual({ change: '{{run.changeId}}', allowArchived: true })
    // The launcher sets the project's mode on the built graph, with the same helper as for Implement.
    const trusted = compileLoopToDefinition(withReceiptCarryMode(flowSpecGraph(PHASE1), 'trusted'), launch)
    expect(trusted.nodes.archive!.params).toMatchObject({ carryReceipt: 'trusted' })
    expect(compileLoopToDefinition(withReceiptCarryMode(flowSpecGraph(PINNED), 'trusted'), launch)).toEqual(legacy.both)
  })

  it('declares its budgets as plain counters the lineage reader can name', () => {
    const budgets = Object.fromEntries(recipeBudgets(full.nodes).map(budget => [budget.counter, budget]))
    expect(budgets.checkRepairs).toMatchObject({ limitVar: 'checkRepairLimit', limit: FLOW_CHECK_REPAIRS, checkNode: 'check-repair-budget', countNodes: [{ node: 'begin-check-repair', by: 1 }], spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    expect(budgets.reviewRounds).toMatchObject({ limitVar: 'reviewRoundLimit', limit: FLOW_REVIEW_ROUNDS, checkNode: 'review-budget', countNodes: [{ node: 'begin-review-round', by: 1 }] })
    expect(budgets.correctionRounds).toMatchObject({ limitVar: 'totalRoundLimit', limit: FLOW_TOTAL_ROUNDS, spentEnds: [FLOW_CHANGES_REQUESTED_END] })
    // A revert the person asked for is a round of its own under the total cap; it spends no review round.
    expect(budgets.correctionRounds!.countNodes.map(count => count.node).sort()).toEqual(['begin-check-repair', 'begin-review-round', 'scope-revert'])
    expect(budgets.reviewRounds!.countNodes.map(count => count.node)).toEqual(['begin-review-round'])
    // The check that only decides whether a revert can be OFFERED leads to a question, never to an end.
    expect(budgets.correctionRounds!.checks.sort()).toEqual(['check-total-budget', 'review-total-budget', 'scope-revert-room'])
    // One end closes three budgets: which one ran out is read from the path the run took.
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END)).toBeNull()
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END, ['review', 'review-policy', 'review-findings', 'scope-gate', 'review-budget', 'budget-grant-left', FLOW_CHANGES_REQUESTED_END])).toMatchObject({ counter: 'reviewRounds', checkNode: 'review-budget', checkSpentEnd: FLOW_CHANGES_REQUESTED_END })
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END, ['check', 'check-findings', 'check-progress', 'check-repair-budget', FLOW_CHANGES_REQUESTED_END])).toMatchObject({ counter: 'checkRepairs', checkNode: 'check-repair-budget' })
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END, ['check-repair-budget', 'check-total-budget', FLOW_CHANGES_REQUESTED_END])).toMatchObject({ counter: 'correctionRounds', checkNode: 'check-total-budget' })
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END, ['review-budget', 'review-total-budget', FLOW_CHANGES_REQUESTED_END])).toMatchObject({ counter: 'correctionRounds', checkNode: 'review-total-budget' })
    // The person's own answer at the budget question still names the budget the question was about.
    expect(spentBudgetAt(full.nodes, FLOW_CHANGES_REQUESTED_END, ['review-budget', 'budget-grant-left', 'budget-question', 'budget-question-more', FLOW_CHANGES_REQUESTED_END])).toMatchObject({ counter: 'reviewRounds' })
    // A stop at the scope question spent no budget.
    expect(spentBudgetAt(full.nodes, FLOW_SCOPE_DECISION_END, ['review', 'review-policy', 'review-findings', 'scope-gate', 'scope-budget', 'count-scope-question', 'scope-revert-room', 'scope-question', 'scope-question-keep', 'scope-question-revert', FLOW_SCOPE_DECISION_END])).toBeNull()
    expect(FLOW_TOTAL_ROUNDS).toBe(FLOW_CHECK_REPAIRS + FLOW_REVIEW_ROUNDS + FLOW_GRANTED_ROUNDS)
  })
})

// ─── Routing ────────────────────────────────────────────────────────────────────────────────────

const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const coreExpressions = core ? path.join(core, 'dist/agent-runtime/engine/expressions.js') : ''
const evaluators: Array<[string, { evaluate: Evaluate }]> = [['the grammar copy', { evaluate: evaluateExpression }]]
// The same scenarios with Core's own expression parser, when a built Core is at hand.
const coreEvaluator = { evaluate: evaluateExpression }
if (core && existsSync(coreExpressions)) evaluators.push(['Core\'s parser', coreEvaluator])
beforeAll(async () => {
  if (!core || !existsSync(coreExpressions)) return
  const { parseExpression } = await import(pathToFileURL(coreExpressions).href) as { parseExpression(source: string): { evaluate(state: WalkState): unknown } }
  coreEvaluator.evaluate = (expr, state) => Boolean(parseExpression(expr).evaluate(state))
})

const REJECTED = 'src/app.ts: the empty state is not handled'
const UNREQUESTED = 'Unrequested change: src/credits.ts: a credits screen'
const pass = (candidateHash = 'c1'): Step => ({ outcome: 'pass', output: { valid: true, candidateHash, noProgressCount: 0, summary: 'npm test (repo): exit 0', commands: [] } })
const red = (summary: string, extra: Record<string, unknown> = {}): Step => ({ outcome: 'fail', output: { valid: false, candidateHash: 'c1', receiptId: 'r-red', noProgressCount: 1, summary, commands: [], ...extra } })
const environmental = (extra: Record<string, unknown> = {}): Step => red('cargo test surface_windows (repo): exit 101\n  error: could not find `tauri` in registry', { environmentFailure: true, ...extra })
const review = (verdict: Partial<{ approved: boolean; issues: string[]; unrequested: string[]; requirementIssues: string[] }> = {}, candidateHash = 'c1'): Step =>
  ({ outcome: 'next', output: { candidateHash, structured: { approved: true, summary: 'Reviewed.', issues: [], followUps: [], score: 90, unrequested: [], requirementIssues: [], ...verdict } } })
const rejected = (verdict: Parameters<typeof review>[0] = {}): Step => review({ approved: false, issues: [REJECTED], ...verdict })
const answer = (optionId?: string): Step => ({ outcome: 'next', output: { response: optionId ? { answer: optionId, optionId } : { answer: 'Let me think about it' } } })
const trace = (status = 'clean', candidateHash = 'c1'): Step => ({ outcome: status, output: { status, clean: status === 'clean', candidateHash, summary: `Requirement trace: ${status}.` } })
const derived = (verification: unknown[] = []): Step => ({ outcome: 'pass', output: { candidateHash: 'c1', derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification } } })
const PROPOSAL = { repositoryId: 'repo', command: 'cargo', args: ['test', 'surface_windows'] }
/** A hand-off in which everything works the first time. */
const HAPPY: Script = {
  derive: [derived()],
  tag: [{ outcome: 'next', output: { candidateHash: 'c1', structured: { summary: 'Tagged.', incomplete: [] } } }],
  trace: [trace()], 'trace-gate': [trace()], 'trace-receipt': [trace()],
  check: [pass()], 'check-configured': [pass()],
  review: [review()],
  fix: [{ outcome: 'next', output: { candidateHash: 'c2', structured: { summary: 'Fixed.', incomplete: [] } } }],
  archive: [{ outcome: 'next', output: { change: 'c', archived: true, carried: false, candidateHash: 'a1', carry: { mode: 'compare', eligible: true, reason: 'artifact_tree_only' } } }],
  'archive-unverified': [{ outcome: 'next', output: { change: 'c', archived: true } }],
  verify: [pass('a1')], 'verify-configured': [pass('a1')],
}

describe.each(evaluators)('routing, with %s', (_name, evaluator) => {
  const walk = (script: Script, capabilities: Record<string, number> = PHASE1, options?: FlowSpecOptions) => walkDefinition(compile(capabilities, options), { ...HAPPY, ...script }, (expr, state) => evaluator.evaluate(expr, state))
  /** The walk without the question in front of the check (`check-unchanged`), which has its own tests below: the routes read as the steps that do work. */
  const run = (...args: Parameters<typeof walk>) => { const result = walk(...args); return { ...result, path: result.path.filter(node => node !== 'check-unchanged'), visits: result.visits } }
  const prompt = (result: ReturnType<typeof run>, node: string, visit = -1): string => String(result.params[node]!.at(visit)!.prompt ?? result.params[node]!.at(visit)!.feedback)

  it('a clean hand-off: tag, trace, check, trace with the receipt, review, archive, the second run of the checks', () => {
    const result = run({})
    expect(result.path).toEqual(['init', 'derive', 'tag-gate', 'tag', 'tag-report', 'trace', 'check', 'trace-receipt', 'review', 'review-policy', 'archive-gate', 'archive', 'archive-carried', 'verify-plan', 'verify', 'done'])
    expect(result.completion).toEqual({ outcome: 'success', requiresVerified: true })
    expect(result.params['trace-receipt']![0]).toEqual({ change: 'the-change', mode: 'receipt' })
  })

  it('without the phase-1 capabilities it routes as before: a failing check and a rejected review share two rounds', () => {
    const result = run({ check: [environmental(), pass()], review: [rejected(), rejected()] }, PINNED)
    expect(result.path.filter(node => ['check', 'review', 'fix'].includes(node))).toEqual(['check', 'fix', 'check', 'review', 'fix', 'check', 'review'])
    expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
    expect(result.completion).not.toHaveProperty('stopCode')
  })

  describe('receipt carry', () => {
    it('compare certifies nothing: the checks run again after the archive', () => {
      expect(run({}).visits('verify')).toBe(1)
    })

    it('trusted skips the second run only when Core carried the receipt', () => {
      const carried = run({ archive: [{ outcome: 'next', output: { change: 'c', archived: true, carried: true, candidateHash: 'a1' } }] }, PHASE1, { carryReceipt: 'trusted' })
      expect(carried.path.slice(-4)).toEqual(['archive-gate', 'archive', 'archive-carried', 'done'])
      expect(carried.visits('verify') + carried.visits('verify-configured')).toBe(0)
      // An ineligible carry, an archive that was already done, and an output without the field all run the checks.
      for (const output of [{ change: 'c', archived: true, carried: false, carry: { eligible: false, reason: 'command_reads_artifact_tree' } }, { change: 'c', archived: true, skipped: true }, { change: 'c', archived: true }]) {
        const ran = run({ archive: [{ outcome: 'next', output }] }, PHASE1, { carryReceipt: 'trusted' })
        expect(ran.path.slice(-4)).toEqual(['archive-carried', 'verify-plan', 'verify', 'done'])
      }
    })

    it('a red second run is verified once more, then ends the run: nothing is corrected after the review approved', () => {
      const result = run({ verify: [red('npm test (repo): exit 1', { candidateHash: 'a1' })] })
      expect(result.path.slice(-6)).toEqual(['verify', 'verify-again', 'verify-mark', 'verify', 'verify-again', FLOW_ARCHIVE_VERIFICATION_FAILED_END])
      expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'verification_failed' })
      expect(result.visits('fix')).toBe(0)
      // A pass on that second verification delivers; Core records it as a flaky pass in the node's own output.
      const flaky = run({ verify: [red('npm test (repo): exit 1', { candidateHash: 'a1' }), { outcome: 'pass', output: { valid: true, candidateHash: 'a1', flaky: [{ command: 'npm', scope: 're-verify' }], evidenceFlags: ['flaky_pass'] } }] })
      expect(flaky.path.slice(-5)).toEqual(['verify', 'verify-again', 'verify-mark', 'verify', 'done'])
      // The same after a dropped proposed check, on the configured checks.
      const configured = run({ derive: [derived([PROPOSAL])], check: [environmental()], [FLOW_QUESTIONS.proposal.node]: [answer('drop')], 'verify-configured': [red('npm test (repo): exit 1', { candidateHash: 'a1' })] })
      expect(configured.path.slice(-6)).toEqual(['verify-configured', 'verify-configured-again', 'verify-configured-mark', 'verify-configured', 'verify-configured-again', FLOW_ARCHIVE_VERIFICATION_FAILED_END])
    })

    it('does not run the suite again when Core already settled the red result inside the visit', () => {
      // Core ran the plan again and the failure reproduced, or it refused because the failing test is
      // this change's (a later pass would be `intermittent`, still a failure): a second visit cannot
      // change the result, so the run ends without spending another suite.
      for (const flakyConfirmation of [{ status: 'confirmed', sameFailingSet: true }, { status: 'not-eligible', reason: 'change-owned-test' }, { status: 'not-eligible', reason: 'ownership-unknown' }]) {
        const result = run({ verify: [red('npm test (repo): exit 1', { candidateHash: 'a1', flakyConfirmation })] })
        expect(result.path.slice(-3), JSON.stringify(flakyConfirmation)).toEqual(['verify', 'verify-again', FLOW_ARCHIVE_VERIFICATION_FAILED_END])
        expect(result.visits('verify')).toBe(1)
      }
      // A red result Core did not confirm (no flaky signature, a skipped or inconclusive confirmation) is still verified once more.
      for (const flakyConfirmation of [{ status: 'not-eligible', reason: 'no-flake-signal' }, { status: 'skipped', reason: 'deadline' }, { status: 'inconclusive' }]) {
        expect(run({ verify: [red('npm test (repo): exit 1', { candidateHash: 'a1', flakyConfirmation })] }).visits('verify'), JSON.stringify(flakyConfirmation)).toBe(2)
      }
    })

    it('without flaky confirmation a red second run ends the run at once, as before: an unrecorded pass on a re-run is not a pass', () => {
      const result = run({ verify: [red('npm test (repo): exit 1')] }, without('verificationFlakyConfirm'))
      expect(result.path.slice(-2)).toEqual(['verify', 'failed'])
      expect(compile(without('verificationFlakyConfirm')).nodes[FLOW_ARCHIVE_VERIFICATION_FAILED_END]).toBeUndefined()
    })

    it('a delivery left to CI archives without a carry and without the second run', () => {
      const blocked: Step = { outcome: 'blocked', output: { valid: false, candidateHash: 'c1', summary: 'No check covers repo.', blocker: { kind: 'setup', reason: 'no check', requiredAction: 'Add a check' } } }
      const result = walkDefinition(compileLoopToDefinition(flowSpecGraph(PHASE1), { ...launch, constants: { VERIFY_IN_CI: '1' } }), { ...HAPPY, check: [blocked] }, (expr, state) => evaluator.evaluate(expr, state))
      expect(result.path.slice(-5)).toEqual(['review', 'review-policy', 'archive-gate', 'archive-unverified', FLOW_UNVERIFIED_END])
      // Without that choice a check that cannot run ends naming the action to take.
      const stopped = run({ check: [blocked] })
      expect(stopped.end).toBe('host-blocked')
      expect(stopped.completion).toMatchObject({ stopCode: 'host_blocker', blockerFrom: 'check' })
    })
  })

  it('tells the tag step to correct tags that cite a requirement that does not exist, with the Core that traces them', () => {
    expect(String(run({}, { ...PHASE1, deriveAdopt: 1 }).params.tag![0]!.prompt)).toContain('cites a requirement that does not exist')
    expect(String(run({}).params.tag![0]!.prompt)).not.toContain('cites a requirement that does not exist')
  })

  describe('the tag step on a change that was adopted as it stood', () => {
    const ADOPT = { ...PHASE1, deriveAdopt: 1 }
    const adopted: Step = { outcome: 'pass', output: { candidateHash: 'c1', adopted: true, movedFiles: 0, derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }

    it('does not run in the first round when the host traces a tagged test to every requirement: straight to the checks', () => {
      const result = walk({ derive: [adopted] }, ADOPT)
      expect(result.path.slice(0, 8)).toEqual(['init', 'derive', 'tag-gate', 'tag-adopted', 'trace-gate', 'tag-skipped', 'check-unchanged', 'check'])
      expect(result.path).not.toContain('tag')
      // No earlier receipt in this run: the checks run, and the hand-off ends verified as always.
      expect(result.path.join(' ')).toContain('check trace-receipt review review-policy')
      expect(result.completion).toEqual({ outcome: 'success', requiresVerified: true })
      expect(result.visits.tag ?? 0).toBe(0)
    })

    it('still runs when the trace finds a requirement with no tagged test, or cannot be computed', () => {
      for (const status of ['gaps', 'incomplete', 'failed']) {
        const result = walk({ derive: [adopted], 'trace-gate': [trace(status)] }, ADOPT)
        expect(result.path.slice(0, 8), status).toEqual(['init', 'derive', 'tag-gate', 'tag-adopted', 'trace-gate', 'tag', 'tag-report', 'trace'])
      }
    })

    it('asks the trace too when the change was only brought up to date and no file moved (a decision stated after the last pre-hand-off)', () => {
      const updated: Step = { outcome: 'pass', output: { candidateHash: 'c1', adopted: false, movedFiles: 0, derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }
      expect(walk({ derive: [updated] }, ADOPT).path.slice(0, 6)).toEqual(['init', 'derive', 'tag-gate', 'tag-adopted', 'trace-gate', 'tag-skipped'])
      // A requirement that update added has no test yet: the trace sends the round to the tag step.
      expect(walk({ derive: [updated], 'trace-gate': [trace('gaps')] }, ADOPT).path.slice(3, 6)).toEqual(['tag-adopted', 'trace-gate', 'tag'])
    })

    it('runs as before when the change was derived in this run (its ids are new), and on a Core that cannot adopt', () => {
      const fresh = walk({}, ADOPT)
      expect(fresh.path.slice(0, 6)).toEqual(['init', 'derive', 'tag-gate', 'tag-adopted', 'tag', 'tag-report'])
      const moved = walk({ derive: [{ outcome: 'pass', output: { candidateHash: 'c1', adopted: false, movedFiles: 3, derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }] }, ADOPT)
      expect(moved.path.slice(3, 5)).toEqual(['tag-adopted', 'tag'])
      // Derived in this run for the first time: Core reports no moved-file count at all.
      const first = walk({ derive: [{ outcome: 'pass', output: { candidateHash: 'c1', adopted: false, movedFiles: null, derivation: { unexplainedFiles: [] }, structured: { confidence: 'high', verification: [] } } }] }, ADOPT)
      expect(first.path.slice(3, 5)).toEqual(['tag-adopted', 'tag'])
      const old = walk({ derive: [adopted] })
      expect(old.path).not.toContain('tag-adopted')
      expect(old.path.slice(0, 4)).toEqual(['init', 'derive', 'tag-gate', 'tag'])
    })
  })

  it('asks Core to adopt a change derived before only when Core can', () => {
    expect(run({}, { ...PHASE1, deriveAdopt: 1 }).params.derive![0]).toMatchObject({ adopt: true })
    expect(run({}).params.derive![0]).not.toHaveProperty('adopt')
    expect(run({}, PINNED).params.derive![0]).not.toHaveProperty('adopt')
  })

  describe('a correction round that changed no code', () => {
    const fixed = (candidateHash: string): Step => ({ outcome: 'next', output: { candidateHash, structured: { summary: 'Nothing to change in the code.', incomplete: [] } } })

    it('goes to the review on the receipt the checks already gave this candidate: the suite does not run again', () => {
      // The finding was about the artifacts: the fixer touches no code, the deriver rewrites the specs.
      const result = walk({ review: [rejected(), review()], fix: [fixed('c1')] })
      expect(result.path.join(' ')).toContain('fix fix-progress derive tag-gate trace-gate tag-skipped check-unchanged trace-receipt review')
      expect(result.visits('check')).toBe(1)
      expect(result.visits('review')).toBe(2)
      expect(result.end).toBe('done')
    })

    it('runs the checks whenever the fixer or the deriver left another candidate', () => {
      const changed = walk({ review: [rejected(), review()] })
      expect(changed.path.join(' ')).toContain('tag-skipped check-unchanged check trace-receipt review')
      expect(changed.visits('check')).toBe(2)
      // The fixer changed nothing, but the candidate the deriver left is not the one that was checked.
      const drifted = walk({ review: [rejected(), review()], fix: [fixed('c1')], derive: [derived(), { ...derived(), output: { ...(derived().output as object), candidateHash: 'c9' } }] })
      expect(drifted.visits('check')).toBe(2)
    })

    it('never carries a check that failed, and asks nothing on the first round', () => {
      // A red check whose repair changed nothing must run again: its receipt is not a pass.
      const red1 = walk({ check: [red('npm test (repo): exit 1'), pass()], fix: [fixed('c1')] })
      expect(red1.path.join(' ')).toContain('tag-skipped check-unchanged check')
      expect(red1.visits('check')).toBe(2)
      const first = walk({})
      expect(first.path.slice(0, 7)).toEqual(['init', 'derive', 'tag-gate', 'tag', 'tag-report', 'trace', 'check'])
    })

    it('always runs the checks after the tag step ran: that step edits test files after the deriver reported its candidate', () => {
      const result = walk({ review: [rejected(), review()], fix: [fixed('c1')], 'trace-gate': [trace('gaps')] })
      expect(result.path.join(' ')).toContain('trace-gate tag tag-report trace check trace-receipt review')
      expect(result.visits('check')).toBe(2)
    })

    it('a Core without the trace piece has no such question: the check runs every round', () => {
      const result = walk({ review: [rejected(), review()], fix: [fixed('c1')] }, without('requirementTrace'))
      expect(result.path).not.toContain('check-unchanged')
      expect(result.visits('check')).toBe(2)
    })
  })

  describe('the tag step on later rounds', () => {
    const laterRound = (gate: string) => run({ review: [rejected(), review()], 'trace-gate': [trace(gate)] })

    it('does not run again when the host traced a tagged test to every requirement', () => {
      for (const status of ['clean', 'attention']) {
        const result = laterRound(status)
        expect(result.visits('tag'), status).toBe(1)
        expect(result.path.join(' ')).toContain('fix fix-progress derive tag-gate trace-gate tag-skipped check trace-receipt review')
        // The reviewer is told the step did not run and why.
        expect(prompt(result, 'review')).toContain('The tag step did not run in this round')
        expect(result.end).toBe('done')
      }
    })

    it('runs again when the trace reports a gap, and when the trace could not be computed', () => {
      for (const status of ['gaps', 'incomplete', 'failed']) {
        const result = laterRound(status)
        expect(result.visits('tag'), status).toBe(2)
        expect(result.path.join(' ')).toContain('derive tag-gate trace-gate tag tag-report trace check')
      }
    })

    it('the first round always tags, whatever the trace then says, and no trace outcome fails or repeats anything', () => {
      for (const status of ['clean', 'attention', 'gaps', 'incomplete', 'failed']) {
        const result = run({ trace: [trace(status)], 'trace-receipt': [trace(status)] })
        expect(result.path.slice(0, 9), status).toEqual(['init', 'derive', 'tag-gate', 'tag', 'tag-report', 'trace', 'check', 'trace-receipt', 'review'])
        expect(result.end, status).toBe('done')
      }
    })

    it('a tag turn that ends invalid still reaches the trace and the check', () => {
      const result = run({ tag: [{ outcome: 'invalid' }] })
      expect(result.path.slice(2, 6)).toEqual(['tag-gate', 'tag', 'trace', 'check'])
    })

    it('without the trace piece the step runs every round, as before', () => {
      const result = run({ review: [rejected(), review()] }, without('requirementTrace'))
      expect(result.visits('tag')).toBe(2)
      expect(result.path).not.toContain('trace')
    })
  })

  describe('a check that fails on the environment', () => {
    it('asks the person and never starts a correction round by itself', () => {
      const result = run({ check: [environmental(), pass()], [FLOW_QUESTIONS.environment.node]: [answer('retry')] })
      expect(result.path.slice(6, 13)).toEqual(['check', 'check-environment', 'proposal-gate', 'environment-budget', 'environment-round-room', 'environment-question', 'environment-question-retry'])
      expect(result.visits('fix')).toBe(0)
      expect(result.visits('derive')).toBe(1)
      expect(result.end).toBe('done')
      expect(String(result.params['environment-question']![0]!.text)).toContain('could not find `tauri` in registry')
    })

    it('ends blocked on the environment when the retry fails the same way, when the person stops, and on any other answer', () => {
      for (const [script, label] of [
        [{ check: [environmental()], [FLOW_QUESTIONS.environment.node]: [answer('retry')] }, 'retry fails'],
        [{ check: [environmental()], [FLOW_QUESTIONS.environment.node]: [answer('stop')] }, 'stop'],
        [{ check: [environmental()], [FLOW_QUESTIONS.environment.node]: [answer()] }, 'free answer'],
      ] as Array<[Script, string]>) {
        const result = run(script)
        expect(result.end, label).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
        expect(result.completion, label).toMatchObject({ outcome: 'failure', stopCode: 'host_blocker' })
        expect(result.visits('fix'), label).toBe(0)
        expect(result.visits('environment-question'), label).toBe(1)
      }
    })

    it('goes to the fixer only when the person says the failure is a defect of the change', () => {
      const result = run({ check: [environmental(), pass()], [FLOW_QUESTIONS.environment.node]: [answer('fix')] })
      expect(result.visits('fix')).toBe(1)
      expect(result.vars).toMatchObject({ checkRepairs: 1, reviewRounds: 0, correctionRounds: 1 })
      expect(prompt(result, 'fix')).toContain('the person decided the failure is a defect of the change, not of the environment')
      // The correction round is the person's choice: the no-progress stop does not ask again first.
      expect(result.path).not.toContain('check-progress')
    })

    it('without questions it ends blocked on the environment at once', () => {
      const result = run({ check: [environmental()] }, without('questionOptions'))
      expect(result.path.slice(-3)).toEqual(['check', 'check-environment', FLOW_ENVIRONMENT_BLOCKED_END])
      expect(result.visits('fix')).toBe(0)
    })

    it('a failure Core did not mark as the environment is a check repair', () => {
      const result = run({ check: [red('npm test (repo): exit 1'), pass()] })
      expect(result.path.slice(6, 13)).toEqual(['check', 'check-environment', 'check-findings', 'check-progress', 'check-repair-budget', 'check-total-budget', 'begin-check-repair'])
      expect(result.visits('fix')).toBe(1)
    })
  })

  describe('the retry after the person repaired the environment (verificationReverify)', () => {
    it('names the request variable on the check, and only where the question that makes the request exists', () => {
      const nodes = compile(PHASE1).nodes
      expect(nodes.check!.params).toMatchObject({ reverifyVars: [FLOW_REVERIFY_REQUEST_VAR] })
      expect(FLOW_REVERIFY_REQUEST_VAR).toBe('environmentReverifyRequest')
      // The recipe's own request: it keeps the failure out of Core's no-progress count and lifts no rule.
      expect(JSON.stringify(compile(PHASE1))).not.toContain('personReverifyVars')
      for (const id of ['check-configured', 'verify', 'verify-configured']) expect(nodes[id]!.params, id).not.toHaveProperty('reverifyVars')
      expect(nodes['count-environment-retry']!.params).toEqual({ increment: { environmentRetries: 1 }, set: { environmentReverifyRequest: '{{outputs.check.receiptId}}' } })
      for (const name of ['verificationReverify', 'questionOptions', 'environmentRepairSignal', 'endStopCode']) {
        const off = compile(without(name))
        expect(JSON.stringify(off), name).not.toContain('reverifyVars')
        expect(JSON.stringify(off), name).not.toContain(FLOW_REVERIFY_REQUEST_VAR)
      }
      expect(compile(without('verificationReverify')).nodes['count-environment-retry']!.params).toEqual({ increment: { environmentRetries: 1 } })
    })

    it('sends back the red result the person saw: Core reads the retry as requested', () => {
      let request: unknown
      const result = run({ check: [environmental({ receiptId: 'r-env-1' }), state => { request = state.$vars[FLOW_REVERIFY_REQUEST_VAR]; return pass() }], [FLOW_QUESTIONS.environment.node]: [answer('retry')] })
      expect(request).toBe('r-env-1')
      expect((result.params.check![1] as { reverifyVars: string[] }).reverifyVars).toEqual([FLOW_REVERIFY_REQUEST_VAR])
      expect(result.visits('fix')).toBe(0)
      expect(result.end).toBe('done')
      // The same failure on the requested visit is the answer to the request: the run ends blocked on the environment, typed, never as no progress.
      const again = run({ check: [environmental({ receiptId: 'r-env-1' }), environmental({ receiptId: 'r-env-2', reverify: { requested: true, counted: false, requests: 1, limit: 3 } })], [FLOW_QUESTIONS.environment.node]: [answer('retry')] })
      expect(again.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
      expect(again.completion).toMatchObject({ outcome: 'failure', stopCode: 'host_blocker' })
    })
  })

  describe('an archive Core refuses because the candidate is not the verified one', () => {
    const refused = (reason?: string): Step => ({ outcome: 'failed', output: reason ? { reason } : {} })

    it('is checked and reviewed again before the next archive attempt: an already archived change that changed is never a dead end', () => {
      for (const reason of ['unverified', 'candidate_changed']) {
        const result = run({ archive: [refused(reason), HAPPY.archive![0]!] })
        expect(result.path.slice(result.path.indexOf('archive'), result.path.indexOf('archive') + 4), reason).toEqual(['archive', 'archive-retry', 'count-archive-retry', 'check'])
        expect([result.visits('check'), result.visits('trace-receipt'), result.visits('review'), result.visits('archive')], reason).toEqual([2, 2, 2, 2])
        // No derivation and no fixer round is spent on it.
        expect([result.visits('derive'), result.visits('fix')], reason).toEqual([1, 0])
        expect(result.vars.archiveRetries, reason).toBe(1)
        expect(result.end, reason).toBe('done')
      }
      expect(FLOW_ARCHIVE_RETRY_EXPR).toBe('exists($outputs.archive.reason) && ($outputs.archive.reason == "unverified" || $outputs.archive.reason == "candidate_changed") && $vars.archiveRetries < 2')
    })

    it('a fresh check that fails goes to the correction rounds, and a fresh review that rejects to the review rounds', () => {
      const failing = run({ archive: [refused('unverified'), HAPPY.archive![0]!], check: [pass(), red('npm test (repo): exit 1'), pass()] })
      expect(failing.visits('fix')).toBe(1)
      expect(failing.vars).toMatchObject({ checkRepairs: 1, reviewRounds: 0 })
      expect(failing.end).toBe('done')
      const rejecting = run({ archive: [refused('unverified'), HAPPY.archive![0]!], review: [review(), rejected(), review()] })
      expect(rejecting.visits('fix')).toBe(1)
      expect(rejecting.vars).toMatchObject({ checkRepairs: 0, reviewRounds: 1 })
      expect(rejecting.end).toBe('done')
    })

    it('is bounded, and any other archive failure still ends the run at once', () => {
      const refusing = run({ archive: [refused('unverified')] })
      expect(refusing.visits('archive')).toBe(1 + FLOW_ARCHIVE_RETRIES)
      expect(refusing.end).toBe('failed')
      const rejected = run({ archive: [refused()] })
      expect(rejected.visits('archive')).toBe(1)
      expect(rejected.end).toBe('failed')
      // A Core released before phase 1 keeps the route it had.
      expect(compile(PINNED).nodes.archive!.ends).toMatchObject({ failed: 'failed' })
      expect(compile(PINNED).nodes['archive-retry']).toBeUndefined()
    })
  })

  describe('a proposed check that cannot launch', () => {
    const proposed: Script = { derive: [derived([PROPOSAL])] }

    it('is the person\'s to drop once the configured checks pass alone; the reviewer is told and the archived candidate is verified the same way', () => {
      const result = run({ ...proposed, check: [environmental()], [FLOW_QUESTIONS.proposal.node]: [answer('drop')] })
      expect(result.path.slice(6, 17)).toEqual(['check', 'check-environment', 'proposal-gate', 'check-configured', 'proposal-decided', 'proposal-round-room', 'proposal-question', 'proposal-question-drop', 'drop-proposals', 'use-configured', 'trace-receipt'])
      expect(String(result.params['proposal-question']![0]!.text)).toContain('cargo test surface_windows')
      expect(prompt(result, 'review')).toContain('The person dropped a check the derivation proposed because it could not launch in this worktree')
      expect(prompt(result, 'review')).toContain('raise an issue naming the test to add to a configured check')
      expect(result.path.slice(-3)).toEqual(['verify-plan', 'verify-configured', 'done'])
      expect(result.visits('verify')).toBe(0)
      expect(result.visits('fix')).toBe(0)
      expect(result.params['check-configured']![0]).not.toHaveProperty('additionalCommandsFrom')
      expect(result.params.check![0]).toMatchObject({ additionalCommandsFrom: 'derive' })
    })

    it('stays dropped on later rounds without asking again, while it is the same failure', () => {
      const result = run({ ...proposed, check: [environmental()], [FLOW_QUESTIONS.proposal.node]: [answer('drop')], review: [rejected(), review()] })
      expect(result.visits('proposal-question')).toBe(1)
      expect(result.visits('check-configured')).toBe(2)
      expect(result.vars).toMatchObject({ proposalsDropped: 1, droppedCheckFailure: 'cargo test surface_windows (repo): exit 101\n  error: could not find `tauri` in registry' })
      expect(result.visits(FLOW_DROPPED_CHECK_NODE)).toBe(2)
      expect(result.end).toBe('done')
    })

    it('asks again when a later round fails on another proposed check, or on the same one differently: a drop never covers a failure the person did not see', () => {
      // Round 2: the deriver proposes another command, which fails on an import the change broke
      // (Core reads "Cannot find module" as the environment too). The configured checks do not cover it.
      const other = red('node --test new.test.js (repo): exit 1\n  Error: Cannot find module \'./renamed\'', { environmentFailure: true })
      const result = run({ ...proposed, check: [environmental(), other, pass()], [FLOW_QUESTIONS.proposal.node]: [answer('drop'), answer('fix')], review: [rejected(), review()] })
      expect(result.visits('proposal-question')).toBe(2)
      expect(String(result.params['proposal-question']![1]!.text)).toContain('Cannot find module')
      // The person called the second one a defect: it reached the fixer instead of being delivered.
      expect(prompt(result, 'fix')).toContain('the person decided the failure is a defect of the change')
      expect(result.visits('fix')).toBe(2)
      // Answering "drop" again records the failure that is dropped now.
      const droppedTwice = run({ ...proposed, check: [environmental(), other], [FLOW_QUESTIONS.proposal.node]: [answer('drop')], review: [rejected(), review()] })
      expect(droppedTwice.visits('proposal-question')).toBe(2)
      expect(String(droppedTwice.vars.droppedCheckFailure)).toContain('Cannot find module')
      expect(droppedTwice.end).toBe('done')
    })

    it('goes to the environment question when the configured checks alone are no plan at all (a project that configures none): never an end blaming a missing configuration', () => {
      // The proposal was the only check: `verify` with the configured commands alone answers `blocked`.
      const noPlan: Step = { outcome: 'blocked', output: { valid: false, candidateHash: 'c1', blocker: { kind: 'setup', reason: 'no verification command is configured for this project and the plan proposed none', requiredAction: 'Add a check' } } }
      const retried = run({ ...proposed, check: [environmental(), pass()], 'check-configured': [noPlan], [FLOW_QUESTIONS.environment.node]: [answer('retry')] })
      expect(retried.path.slice(6, 14)).toEqual(['check', 'check-environment', 'proposal-gate', 'check-configured', 'environment-budget', 'environment-round-room', 'environment-question', 'environment-question-retry'])
      expect(retried.visits('proposal-question')).toBe(0)
      expect(retried.visits('fix')).toBe(0)
      expect(retried.end).toBe('done')
      // Still broken after the one retry, or the person stops: the typed environment end, with the real cause.
      for (const script of [{ [FLOW_QUESTIONS.environment.node]: [answer('retry')] }, { [FLOW_QUESTIONS.environment.node]: [answer('stop')] }]) {
        const blocked = run({ ...proposed, check: [environmental()], 'check-configured': [noPlan], ...script })
        expect(blocked.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
        expect(blocked.completion).toMatchObject({ outcome: 'failure', stopCode: 'host_blocker' })
      }
      expect(compile(PHASE1).nodes['host-blocked-configured']).toBeUndefined()
      expect(compile(PHASE1).nodes['check-configured']!.ends).toMatchObject({ blocked: 'environment-budget' })
    })

    it('is never dropped for the person: a correction when they call it a defect, the end when they stop or answer otherwise', () => {
      const fixed = run({ ...proposed, check: [environmental(), pass()], [FLOW_QUESTIONS.proposal.node]: [answer('fix')] })
      expect(fixed.visits('fix')).toBe(1)
      expect(fixed.vars.proposalsDropped).toBe(0)
      expect(fixed.path.slice(-2)).toEqual(['verify', 'done'])
      for (const reply of [answer('stop'), answer()]) {
        const stopped = run({ ...proposed, check: [environmental()], [FLOW_QUESTIONS.proposal.node]: [reply] })
        expect(stopped.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
        expect(stopped.vars.proposalsDropped).toBe(0)
      }
    })

    it('is not offered when the configured checks fail too: their assertions go to the fixer, their environment to the person', () => {
      const assertions = run({ ...proposed, check: [environmental(), pass()], 'check-configured': [red('npm test (repo): exit 1\n  expected 2 to be 3')] })
      expect(assertions.visits('proposal-question')).toBe(0)
      expect(assertions.visits('fix')).toBe(1)
      expect(prompt(assertions, 'fix')).toContain('Host verification of the configured checks failed for the current candidate')
      const environment = run({ ...proposed, check: [environmental()], 'check-configured': [environmental()], [FLOW_QUESTIONS.environment.node]: [answer('stop')] })
      expect(environment.visits('proposal-question')).toBe(0)
      expect(environment.visits('environment-question')).toBe(1)
      expect(environment.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
    })

    it('is never offered for a failing assertion', () => {
      const result = run({ ...proposed, check: [red('cargo test surface_windows (repo): exit 101\n  assertion failed'), pass()] })
      expect(result.visits('check-configured')).toBe(0)
      expect(result.visits('proposal-question')).toBe(0)
      expect(result.visits('fix')).toBe(1)
    })
  })

  describe('separate budgets', () => {
    it('check repairs do not spend review rounds', () => {
      const result = run({
        check: [red('npm test: 3 failed'), red('npm test: 1 failed'), pass()],
        review: [rejected(), rejected(), rejected()],
        'budget-question': [answer('stop')],
      })
      expect(result.visits('fix')).toBe(FLOW_CHECK_REPAIRS + FLOW_REVIEW_ROUNDS)
      expect(result.vars).toMatchObject({ checkRepairs: 2, reviewRounds: 2, correctionRounds: 4 })
      expect(result.visits('budget-question')).toBe(1)
      expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
    })

    it('checks still red when their budget is spent end the run with a typed failure, never a question', () => {
      const result = run({ check: [red('npm test: 3 failed'), red('npm test: 2 failed'), red('npm test: 1 failed')] })
      expect(result.visits('fix')).toBe(FLOW_CHECK_REPAIRS)
      expect(result.path.slice(-3)).toEqual(['check-progress', 'check-repair-budget', FLOW_CHANGES_REQUESTED_END])
      expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'budget_stop' })
      expect(Object.keys(result.params).filter(node => node.endsWith('-question'))).toEqual([])
    })

    it('the total cap stops a run whose counters a continuation reset', () => {
      const definition = compile(PHASE1)
      ;(definition.nodes.init!.params.set as Record<string, unknown>).correctionRounds = FLOW_TOTAL_ROUNDS
      const result = walkDefinition(definition, { ...HAPPY, review: [rejected()] }, (expr, state) => evaluator.evaluate(expr, state))
      expect(result.path.slice(-3)).toEqual(['review-budget', 'review-total-budget', FLOW_CHANGES_REQUESTED_END])
      expect(result.visits('fix')).toBe(0)
    })
  })

  describe('a check that makes no progress', () => {
    it('asks instead of repeating a correction that changed nothing: the same summary after a repair', () => {
      const result = run({ check: [red('npm test: 3 failed'), red('npm test: 3 failed')], [FLOW_QUESTIONS.stuck.node]: [answer('stop')] })
      expect(result.visits('fix')).toBe(1)
      expect(result.path.slice(-5)).toEqual(['check-progress', 'check-stuck-room', 'check-stuck-question', 'check-stuck-question-again', FLOW_CHECK_STALLED_END])
      expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'verification_failed' })
      expect(String(result.completion.reason)).toContain('npm test: 3 failed')
    })

    it('asks when Core counted the same failure twice on the unchanged candidate, an intermittent test of the change included', () => {
      const intermittent = red('npm test: 1 failed', { noProgressCount: 2, reason: 'A test this change added, modified or tagged failed and then passed on the same unchanged candidate', intermittent: [{ command: 'npm', args: ['test'] }] })
      const result = run({ check: [intermittent, pass()], [FLOW_QUESTIONS.stuck.node]: [answer('again')] })
      expect(result.path.slice(6, 14)).toEqual(['check', 'check-environment', 'check-findings', 'check-progress', 'check-stuck-room', 'check-stuck-question', 'check-stuck-question-again', 'check-repair-budget'])
      // The fixer receives both executions and is told what an intermittent test needs.
      expect(prompt(result, 'fix')).toContain('"intermittent":[')
      expect(result.end).toBe('done')
    })

    it('a different failure, or the same one after a review round, is progress', () => {
      const different = run({ check: [red('npm test: 3 failed'), red('npm test: 1 failed'), pass()] })
      expect(different.visits('check-stuck-question')).toBe(0)
      // A (fixed), a review round, then A again: the review round started from a passing check.
      const regressed = run({ check: [red('npm test: 3 failed'), pass(), red('npm test: 3 failed'), pass()], review: [rejected(), review()] })
      expect(regressed.visits('check-stuck-question')).toBe(0)
      expect(regressed.end).toBe('done')
    })

    it('one more try is still bounded by the check-repair budget, and is not offered once that budget is spent', () => {
      const result = run({ check: [red('npm test: 3 failed')], [FLOW_QUESTIONS.stuck.node]: [answer('again')] })
      expect(result.visits('fix')).toBe(FLOW_CHECK_REPAIRS)
      // Asked once, while a repair was left. The second time the same failure comes back with the budget spent:
      // nothing is asked, and the budget's own check ends the run (so a Continue grants exactly that round).
      expect(result.visits(FLOW_QUESTIONS.stuck.node)).toBe(1)
      expect(result.path.slice(-4)).toEqual(['check-progress', 'check-stuck-room', 'check-repair-budget', FLOW_CHANGES_REQUESTED_END])
      expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
      expect(spentBudgetAt(compile(PHASE1).nodes, result.end, result.path)).toMatchObject({ counter: 'checkRepairs', checkNode: 'check-repair-budget' })
      const option = (result.params[FLOW_QUESTIONS.stuck.node]![0]!.options as Array<{ id: string; meaning: string }>).find(item => item.id === 'again')!
      expect(option.meaning).not.toContain('when the budget still has one')
    })

    it('is not asked at the total cap either: a round the cap refuses is never offered', () => {
      // One check repair, two review rounds and the granted one, then a revert: the cap of five is reached with a check repair unspent.
      const flagged = rejected({ issues: [UNREQUESTED], unrequested: [UNREQUESTED] })
      const result = run({ check: [red('npm test: 3 failed'), pass(), pass(), pass(), pass(), red('npm test: 1 failed', { noProgressCount: 2 })], review: [rejected(), rejected(), rejected(), flagged], 'budget-question': [answer('more')], [FLOW_QUESTIONS.scope.node]: [answer('revert')] })
      expect(result.vars).toMatchObject({ checkRepairs: 1, correctionRounds: FLOW_TOTAL_ROUNDS })
      expect(result.visits(FLOW_QUESTIONS.stuck.node)).toBe(0)
      expect(result.path.slice(-5)).toEqual(['check-progress', 'check-stuck-room', 'check-repair-budget', 'check-total-budget', FLOW_CHANGES_REQUESTED_END])
    })
    it('without questions it ends at the typed stalled end; without the summary only Core\'s count stops it', () => {
      const result = run({ check: [red('npm test: 3 failed'), red('npm test: 3 failed')] }, without('questionOptions'))
      expect(result.path.slice(-2)).toEqual(['check-progress', FLOW_CHECK_STALLED_END])
      expect(flowCheckStuckExpr(false)).not.toContain('summary')
      expect(compile(without('verificationSummary')).nodes['check-progress']!.params.expr).toBe(flowCheckStuckExpr(false))
      expect(compile(PHASE1).nodes['check-progress']!.params.expr).toBe(flowCheckStuckExpr(true))
    })
  })

  describe('a correction round is offered only when the run can carry it out', () => {
    const flagged = rejected({ issues: [UNREQUESTED], unrequested: [UNREQUESTED] })
    const optionIds = (result: ReturnType<typeof run>, node: string, visit = -1): string[] => (result.params[node]!.at(visit)!.options as Array<{ id: string }>).map(option => option.id)
    /** The routing conditions are not budget checks: the lineage reader keeps naming the budgets by their own nodes. */
    it('checks the room with routing conditions, and leaves the budgets\' own checks as they were', () => {
      const nodes = compile(PHASE1).nodes
      expect(FLOW_CHECK_ROUND_ROOM_EXPR).toBe('$vars.checkRepairs < $vars.checkRepairLimit && $vars.correctionRounds < $vars.totalRoundLimit')
      expect(FLOW_GRANT_ROOM_EXPR).toBe(`$vars.roundsGranted < ${FLOW_GRANTED_ROUNDS} && $vars.correctionRounds < $vars.totalRoundLimit`)
      for (const id of ['environment-round-room', 'proposal-round-room', 'check-stuck-room']) expect(nodes[id]!.params.expr, id).toBe(FLOW_CHECK_ROUND_ROOM_EXPR)
      expect(nodes['budget-grant-left']!.params.expr).toBe(FLOW_GRANT_ROOM_EXPR)
      const budgets = recipeBudgets(nodes)
      expect(budgets.find(budget => budget.counter === 'checkRepairs')!.checks).toEqual(['check-repair-budget'])
      expect(budgets.find(budget => budget.counter === 'reviewRounds')!.checks).toEqual(['review-budget'])
      expect(budgets.find(budget => budget.counter === 'correctionRounds')!.checks.sort()).toEqual(['check-total-budget', 'review-total-budget', 'scope-revert-room'])
      // Every route into a question that offers a round passes its room check first.
      const into = (target: string) => Object.entries(nodes).filter(([, node]) => Object.values(node.ends ?? {}).includes(target)).map(([id]) => id).sort()
      expect(into(FLOW_QUESTIONS.environment.node)).toEqual(['environment-round-room'])
      expect(into(FLOW_QUESTIONS.proposal.node)).toEqual(['proposal-round-room'])
      expect(into(FLOW_QUESTIONS.stuck.node)).toEqual(['check-stuck-room'])
      expect(into('budget-question')).toEqual(['budget-grant-left'])
      // And the variants without a round offer none.
      for (const id of [FLOW_ENVIRONMENT_QUESTION_NO_ROUND, FLOW_PROPOSAL_QUESTION_NO_ROUND]) {
        const params = nodes[id]!.params as { options: Array<{ id: string }>; why: string }
        expect(params.options.map(option => option.id), id).not.toContain('fix')
        expect(params.why, id).toContain('no correction round left')
      }
    })

    it('the extra review round is not offered at the total cap: the run ends there, and a Continue grants the round the cap has no room for', () => {
      // Two review rounds, then three reverts the person asked for: five rounds, the cap, with the grant unused.
      const result = run({ review: [rejected(), rejected(), flagged, flagged, flagged, rejected()], [FLOW_QUESTIONS.scope.node]: [answer('revert')] })
      expect(result.vars).toMatchObject({ reviewRounds: 2, correctionRounds: FLOW_TOTAL_ROUNDS, roundsGranted: 0 })
      expect(result.visits('budget-question')).toBe(0)
      expect(result.visits('grant-round')).toBe(0)
      expect(result.path.slice(-3)).toEqual(['review-budget', 'budget-grant-left', FLOW_CHANGES_REQUESTED_END])
      // The spent budget is the review rounds, at their own check: the continuation gives the cap behind it the same single round.
      expect(spentBudgetAt(compile(PHASE1).nodes, result.end, result.path)).toMatchObject({ counter: 'reviewRounds', checkNode: 'review-budget' })
      // The same with two check repairs, two review rounds and one revert.
      const mixed = run({ check: [red('npm test: 3 failed'), red('npm test: 1 failed'), pass()], review: [rejected(), rejected(), flagged, rejected()], [FLOW_QUESTIONS.scope.node]: [answer('revert')] })
      expect(mixed.vars).toMatchObject({ checkRepairs: 2, reviewRounds: 2, correctionRounds: FLOW_TOTAL_ROUNDS, roundsGranted: 0 })
      expect(mixed.visits('budget-question')).toBe(0)
      expect(mixed.end).toBe(FLOW_CHANGES_REQUESTED_END)
    })

    it('with room the extra round is offered and really runs', () => {
      const result = run({ review: [rejected(), rejected(), rejected(), review()], 'budget-question': [answer('more')] })
      expect(optionIds(result, 'budget-question')).toEqual(['more', 'stop'])
      expect(result.path.slice(result.path.indexOf('grant-round'), result.path.indexOf('grant-round') + 4)).toEqual(['grant-round', 'review-total-budget', 'begin-review-round', 'fix'])
      expect(result.end).toBe('done')
    })

    it('an environment failure with the check repairs spent: retry or back to Intent, never "correct it"', () => {
      // Two different assertion failures spend the check repairs; the third failure is the environment's.
      const result = run({ check: [red('npm test: 3 failed'), red('npm test: 1 failed'), environmental(), pass()], [FLOW_ENVIRONMENT_QUESTION_NO_ROUND]: [answer('retry')] })
      expect(result.vars).toMatchObject({ checkRepairs: 2, environmentRetries: 1 })
      expect(result.visits(FLOW_QUESTIONS.environment.node)).toBe(0)
      expect(optionIds(result, FLOW_ENVIRONMENT_QUESTION_NO_ROUND)).toEqual(['retry', 'stop'])
      expect(result.path.slice(result.path.indexOf('environment-budget'), result.path.indexOf('environment-budget') + 5)).toEqual(['environment-budget', 'environment-round-room', FLOW_ENVIRONMENT_QUESTION_NO_ROUND, `${FLOW_ENVIRONMENT_QUESTION_NO_ROUND}-retry`, 'count-environment-retry'])
      expect(String(result.params[FLOW_ENVIRONMENT_QUESTION_NO_ROUND]![0]!.text)).toContain('could not find `tauri` in registry')
      expect(result.end).toBe('done')
      // Any other answer, "fix" typed by hand included, ends blocked on the environment: never a round the budget refuses.
      for (const reply of [answer('stop'), answer(), answer('fix')]) {
        const stopped = run({ check: [red('npm test: 3 failed'), red('npm test: 1 failed'), environmental()], [FLOW_ENVIRONMENT_QUESTION_NO_ROUND]: [reply] })
        expect(stopped.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
        expect(stopped.visits('fix')).toBe(FLOW_CHECK_REPAIRS)
        expect(stopped.path).not.toContain('environment-findings')
      }
    })

    it('with a check repair left the environment question still offers the correction, and it runs', () => {
      const result = run({ check: [red('npm test: 3 failed'), environmental(), pass()], [FLOW_QUESTIONS.environment.node]: [answer('fix')] })
      expect(optionIds(result, FLOW_QUESTIONS.environment.node)).toEqual(['retry', 'fix', 'stop'])
      expect(result.path.slice(result.path.indexOf('environment-findings'), result.path.indexOf('environment-findings') + 5)).toEqual(['environment-findings', 'check-repair-budget', 'check-total-budget', 'begin-check-repair', 'fix'])
      expect(result.vars).toMatchObject({ checkRepairs: 2 })
      expect(result.end).toBe('done')
    })

    it('a proposed check that cannot launch with the check repairs spent: drop it or back to Intent', () => {
      const proposed: Script = { derive: [derived([PROPOSAL])] }
      const result = run({ ...proposed, check: [red('npm test: 3 failed'), red('npm test: 1 failed'), environmental()], [FLOW_PROPOSAL_QUESTION_NO_ROUND]: [answer('drop')] })
      expect(result.visits(FLOW_QUESTIONS.proposal.node)).toBe(0)
      expect(optionIds(result, FLOW_PROPOSAL_QUESTION_NO_ROUND)).toEqual(['drop', 'stop'])
      expect(result.path.slice(result.path.indexOf('proposal-round-room'), result.path.indexOf('proposal-round-room') + 5)).toEqual(['proposal-round-room', FLOW_PROPOSAL_QUESTION_NO_ROUND, `${FLOW_PROPOSAL_QUESTION_NO_ROUND}-drop`, 'drop-proposals', 'use-configured'])
      expect(result.vars).toMatchObject({ proposalsDropped: 1 })
      expect(result.end).toBe('done')
      for (const reply of [answer('stop'), answer(), answer('fix')]) {
        const stopped = run({ ...proposed, check: [red('npm test: 3 failed'), red('npm test: 1 failed'), environmental()], [FLOW_PROPOSAL_QUESTION_NO_ROUND]: [reply] })
        expect(stopped.end).toBe(FLOW_ENVIRONMENT_BLOCKED_END)
        expect(stopped.path).not.toContain('environment-findings')
      }
    })
  })

  describe('unrequested changes', () => {
    const flagged = rejected({ issues: [UNREQUESTED], unrequested: [UNREQUESTED] })

    it('keep: the spec is derived again with the decision and reviewed again; no fixer round is counted', () => {
      const result = run({ review: [flagged, review()], [FLOW_QUESTIONS.scope.node]: [answer('keep')] })
      expect(result.path.slice(8, 18)).toEqual(['review', 'review-policy', 'review-findings', 'scope-gate', 'scope-budget', 'count-scope-question', 'scope-revert-room', 'scope-question', 'scope-question-keep', 'scope-keep'])
      expect(result.visits('fix')).toBe(0)
      expect(result.visits('derive')).toBe(2)
      expect(result.visits('review')).toBe(2)
      expect(result.vars).toMatchObject({ correctionRounds: 0, checkRepairs: 0, reviewRounds: 0, scopeQuestions: 1 })
      expect(prompt(result, 'derive')).toContain('KEEP as requirements (requested scope from now on; never unrequested, never to be reverted): ["Unrequested change: src/credits.ts: a credits screen"]')
      expect(prompt(result, 'review')).toContain('Scope decisions so far (empty when none): Scope decision of the person in this run: KEEP as requirements')
      expect(result.end).toBe('done')
    })

    it('revert: one bounded round of its own removes exactly them, and spends no review round', () => {
      const result = run({ review: [flagged, review()], [FLOW_QUESTIONS.scope.node]: [answer('revert')] })
      expect(result.visits('fix')).toBe(1)
      expect(result.path.slice(15, 20)).toEqual(['scope-question', 'scope-question-keep', 'scope-question-revert', 'scope-revert', 'fix'])
      expect(result.vars).toMatchObject({ correctionRounds: 1, reviewRounds: 0, checkRepairs: 0 })
      expect(prompt(result, 'fix')).toContain('Scope decision of the person in this run: REVERT exactly these changes and nothing else: ["Unrequested change: src/credits.ts: a credits screen"]')
      expect(prompt(result, 'fix')).toContain('The one exception is a change the person decided to revert during this run')
      expect(result.end).toBe('done')
    })

    it('revert is carried out even when the review rounds are spent: the person\'s decision is not answered with another question', () => {
      // Two review rounds and the granted one are gone; the next review lists an unrequested change.
      const result = run({ review: [rejected(), rejected(), rejected(), flagged, review()], 'budget-question': [answer('more')], [FLOW_QUESTIONS.scope.node]: [answer('revert')] })
      expect(result.visits('budget-question')).toBe(1)
      expect(result.visits(FLOW_QUESTIONS.scope.node)).toBe(1)
      expect(result.visits('fix')).toBe(4)
      expect(prompt(result, 'fix')).toContain('REVERT exactly these changes and nothing else')
      expect(result.vars).toMatchObject({ reviewRounds: 3, roundsGranted: 1, correctionRounds: 4 })
      expect(result.end).toBe('done')
    })

    it('revert is not offered when no correction round is left under the hard cap: keep or back to Intent, never a promise the run cannot keep', () => {
      // Two check repairs, two review rounds and the granted round: the cap of five is reached.
      const spent: Script = { check: [red('npm test (repo): exit 1\n  one'), red('npm test (repo): exit 1\n  two'), pass()], review: [rejected(), rejected(), rejected(), flagged, review()], 'budget-question': [answer('more')] }
      const kept = run({ ...spent, [FLOW_SCOPE_QUESTION_NO_ROUND]: [answer('keep')] })
      expect(kept.vars.correctionRounds).toBe(FLOW_TOTAL_ROUNDS)
      expect(kept.visits(FLOW_QUESTIONS.scope.node)).toBe(0)
      expect(kept.params[FLOW_SCOPE_QUESTION_NO_ROUND]![0]!.options).toEqual([expect.objectContaining({ id: 'keep' }), expect.objectContaining({ id: 'stop' })])
      expect(String(kept.params[FLOW_SCOPE_QUESTION_NO_ROUND]![0]!.why)).toContain('no correction round left')
      expect(kept.visits('fix')).toBe(FLOW_TOTAL_ROUNDS)
      expect(kept.end).toBe('done')
      for (const reply of [answer('stop'), answer('revert'), answer()]) {
        const stopped = run({ ...spent, [FLOW_SCOPE_QUESTION_NO_ROUND]: [reply] })
        expect(stopped.end).toBe(FLOW_SCOPE_DECISION_END)
        expect(stopped.visits('fix')).toBe(FLOW_TOTAL_ROUNDS)
      }
    })

    it('stop, or any other answer, ends at the scope decision: nothing reverted, no round spent', () => {
      for (const reply of [answer('stop'), answer()]) {
        const result = run({ review: [flagged], [FLOW_QUESTIONS.scope.node]: [reply] })
        expect(result.end).toBe(FLOW_SCOPE_DECISION_END)
        expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'scope_decision' })
        expect(result.visits('fix')).toBe(0)
      }
    })

    it('asks a bounded number of times', () => {
      const result = run({ review: [flagged], [FLOW_QUESTIONS.scope.node]: [answer('keep')] })
      expect(result.visits('scope-question')).toBe(FLOW_SCOPE_QUESTIONS)
      expect(result.path.slice(-2)).toEqual(['scope-budget', FLOW_SCOPE_DECISION_END])
    })

    it('a decision stays with the run: later findings carry it to the fixer and the deriver', () => {
      const result = run({ review: [flagged, rejected(), review()], [FLOW_QUESTIONS.scope.node]: [answer('keep')] })
      expect(prompt(result, 'fix')).toContain('"issues":["src/app.ts: the empty state is not handled"]')
      expect(prompt(result, 'fix')).toContain('Scope decision of the person in this run: KEEP as requirements')
      expect(prompt(result, 'derive')).toContain('Scope decision of the person in this run: KEEP as requirements')
    })

    it('without questions the run ends for the person to decide, as before', () => {
      const result = run({ review: [flagged] }, without('questionOptions'))
      expect(result.path.slice(-2)).toEqual(['scope-gate', FLOW_SCOPE_DECISION_END])
    })
  })

  describe('the review budget spent with the checks passing', () => {
    const spent = [rejected(), rejected(), rejected()]

    it('asks: one more round, once', () => {
      const result = run({ review: [...spent, review()], 'budget-question': [answer('more')] })
      expect(result.visits('fix')).toBe(FLOW_REVIEW_ROUNDS + FLOW_GRANTED_ROUNDS)
      expect(result.vars).toMatchObject({ roundsGranted: 1, reviewRoundLimit: 3, reviewRounds: 3 })
      expect(result.end).toBe('done')
      // The granted round spent too: there is no second grant, so the run ends with the findings.
      const again = run({ review: [rejected()], 'budget-question': [answer('more')] })
      expect(again.visits('budget-question')).toBe(1)
      expect(again.path.slice(-3)).toEqual(['review-budget', 'budget-grant-left', FLOW_CHANGES_REQUESTED_END])
    })

    it('stop, or any other answer, ends with the findings', () => {
      for (const reply of [answer('stop'), answer(), answer('deliver')]) {
        const result = run({ review: spent, 'budget-question': [reply] })
        expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
        expect(result.completion).toMatchObject({ outcome: 'failure', stopCode: 'budget_stop' })
        expect(String(result.completion.reason)).toContain('the empty state is not handled')
      }
    })

    it('without questions it ends with the findings, as before', () => {
      const result = run({ review: spent }, without('questionOptions'))
      expect(result.path.slice(-2)).toEqual(['review-budget', FLOW_CHANGES_REQUESTED_END])
    })
  })

  describe('delivering with open findings', () => {
    const open = { openFindingsDelivery: true }
    const artifactOnly = rejected({ issues: ['design.md: the blast radius misses src/app.ts'], requirementIssues: [] })
    const deliver: Script = { 'budget-question-deliver': [answer('deliver')], 'deliver-question': [answer('deliver')], 'budget-question': [answer('stop')] }

    it('is the person\'s choice, under the guard, and ends at its own labelled success', () => {
      const result = run({ review: [artifactOnly], ...deliver }, PHASE1, open)
      expect(result.path.slice(-13)).toEqual(['budget-grant-left', 'budget-deliverable', 'budget-question-deliver', 'budget-question-deliver-more', 'budget-question-deliver-deliver', 'accept-open-findings', 'archive-gate', 'archive', 'archive-carried', 'verify-plan', 'verify', 'done-kind', FLOW_OPEN_FINDINGS_END])
      expect(result.end).toBe(FLOW_OPEN_FINDINGS_END)
      // Still archived with the verified candidate and verified again: only the review verdict is the person's.
      expect(result.completion).toMatchObject({ outcome: 'success', requiresVerified: true })
      expect(String(result.completion.reason)).toMatch(/^accepted_with_open_findings: delivered by the person's decision with review findings still open: .*blast radius misses/)
      expect(result.visits('fix')).toBe(FLOW_REVIEW_ROUNDS)
    })

    it('is not offered when a finding is about a requirement, when the trace is not clean, or when the checks did not pass on the reviewed candidate', () => {
      const cases: Array<[string, Script]> = [
        ['a requirement finding', { review: [rejected({ requirementIssues: [REJECTED] })] }],
        ['no classification from the reviewer', { review: [{ outcome: 'next', output: { candidateHash: 'c1', structured: { approved: false, summary: 'No.', issues: [REJECTED], followUps: [], score: 40, unrequested: [] } } }] }],
        ['a trace gap', { review: [artifactOnly], 'trace-receipt': [trace('gaps')] }],
        ['an incomplete trace', { review: [artifactOnly], 'trace-receipt': [trace('incomplete')] }],
        ['weakened tests', { review: [artifactOnly], 'trace-receipt': [trace('attention')] }],
        ['a trace of another candidate', { review: [artifactOnly], 'trace-receipt': [trace('clean', 'c0')] }],
        ['a review of another candidate', { review: [{ ...artifactOnly, output: { ...(artifactOnly.output as object), candidateHash: 'c9' } }] }],
      ]
      for (const [label, script] of cases) {
        const result = run({ ...script, ...deliver }, PHASE1, open)
        expect(result.visits('budget-question-deliver') + result.visits('deliver-question'), label).toBe(0)
        expect(result.visits('budget-question'), label).toBe(1)
        expect(result.end, label).toBe(FLOW_CHANGES_REQUESTED_END)
      }
    })

    it('is not offered when the check could not run and was left to CI', () => {
      const blocked: Step = { outcome: 'blocked', output: { valid: false, candidateHash: 'c1', summary: 'No check covers repo.', blocker: { kind: 'setup', reason: 'no check', requiredAction: 'Add a check' } } }
      const result = walkDefinition(compileLoopToDefinition(flowSpecGraph(PHASE1, open), { ...launch, constants: { VERIFY_IN_CI: '1' } }), { ...HAPPY, check: [blocked], review: [artifactOnly], ...deliver }, (expr, state) => evaluator.evaluate(expr, state))
      expect(result.visits('budget-question-deliver')).toBe(0)
      expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
    })

    it('after the granted round the choice is deliver or stop', () => {
      const result = run({ review: [artifactOnly], 'budget-question-deliver': [answer('more')], 'deliver-question': [answer('deliver')] }, PHASE1, open)
      expect(result.visits('budget-question-deliver')).toBe(1)
      expect(result.visits('deliver-question')).toBe(1)
      expect(result.end).toBe(FLOW_OPEN_FINDINGS_END)
      const stopped = run({ review: [artifactOnly], 'budget-question-deliver': [answer('more')], 'deliver-question': [answer('stop')] }, PHASE1, open)
      expect(stopped.end).toBe(FLOW_CHANGES_REQUESTED_END)
    })

    it('an approved review still ends at the plain success', () => {
      expect(run({}, PHASE1, open).path.slice(-2)).toEqual(['done-kind', 'done'])
    })

    it('asks the reviewer which findings are about a requirement, and requires the list', () => {
      const definition = compile(PHASE1, open)
      expect((definition.nodes.review!.params.structuredOutput as { required: string[] }).required).toContain('requirementIssues')
      expect(String(definition.nodes.review!.params.prompt)).toContain('When in doubt, include the issue.')
      expect(definition.nodes['budget-deliverable']!.params.expr).toBe(FLOW_DELIVER_GUARD_EXPR)
      expect(definition.nodes['budget-deliverable-final']!.params.expr).toBe(FLOW_DELIVER_GUARD_EXPR)
    })
  })

  it('every scripted branch above ends within the transition budget, at an end the recipe names', () => {
    // The longest run the counters allow: every budget, the grant and every scope question spent.
    const flagged = rejected({ issues: [UNREQUESTED], unrequested: [UNREQUESTED] })
    const result = run({
      check: [red('a'), red('b'), pass()],
      review: [flagged, flagged, flagged, rejected()],
      [FLOW_QUESTIONS.scope.node]: [answer('keep')],
      'budget-question': [answer('more')],
    })
    expect(result.end).toBe(FLOW_CHANGES_REQUESTED_END)
    expect(result.vars).toMatchObject({ checkRepairs: 2, reviewRounds: 3, roundsGranted: 1, scopeQuestions: 3, correctionRounds: FLOW_TOTAL_ROUNDS })
    expect(result.path.length).toBeLessThan(FLOW_EXTENDED_MAX_TRANSITIONS / 2)
  })
})
