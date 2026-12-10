import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'v2-loop-decisions-test-token' }))
import express, { Router } from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { DbInstance } from '../../../db'
import { getJobEvents } from '../../../db'
import { compileLoopToDefinition } from '../../../modules/loops/runtime/loop-definition'
import { LoopRunManager, type LoopExecutors, type LoopRunRequest } from '../../../modules/loops/runtime/loop-run-manager'
import { FLOW_QUESTIONS } from '../../../modules/loops/runtime/loop-flow-spec-recipe'
import { DECISION_OPTIONS, IMPLEMENT_OPEN_FINDINGS_END } from '../../../modules/loops/runtime/loop-implement-recipe'
import { ACCEPTED_WITH_FINDINGS_ENDS, DELIVER_WITH_FINDINGS_OPTIONS, readRunEvidence, settleRunEvidence } from '../../../modules/loops/runtime/loop-run-evidence'
import { getLoopRun } from '../../../modules/loops/runtime/loop-runs-store'
import { registerJobsRoutes } from '../../../project-router-jobs'
import type { ProjectRoutesDeps } from '../../../project-router-helpers'
import { buildToolSpecs } from '../../tools/catalog'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { registerV2Surface } from '../index'
import { BUDGET_SPENT, SCOPE_DECISION, UNREPRODUCED_FAILURE, coreStandIn, pickedEnd, recipeQuestion, type CoreCall, type DecisionFixture } from './__fixtures__/loop-decisions'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CHECKS_DECISION_NODES, configurableImplementGraph } from '../../../modules/loops/runtime/loop-implement-recipe'
import { FLOW_ENVIRONMENT_QUESTION_NO_ROUND, FLOW_PROPOSAL_QUESTION_NO_ROUND, FLOW_SCOPE_QUESTION_NO_ROUND, flowSpecGraph } from '../../../modules/loops/runtime/loop-flow-spec-recipe'
import type { LoopGraph } from '../../../modules/loops/runtime/loop-graph'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'

/**
 * MCP parity for the decisions a loop asks the person instead of failing (the correction budget
 * is spent, work outside the approved scope, a failure that could not be reproduced).
 *
 * Each one is driven end to end with a definition fixture: the real Loop Manager runs the graph
 * against a stand-in for Core, the run pauses on Core's question interrupt, the question reaches
 * `specrails_inbox(list)` through the real inbox route with its choices and the recommended one,
 * the person's choice is sent with `specrails_inbox(answer | act)` or `specrails_runs(answer)`
 * through the app's real turn door, and the answer arrives at the paused run exactly as Core
 * takes it (`answer`, `optionId`, `interruptId`). The run then ends through the graph's own end.
 */

const DELIVER_WITH_FINDINGS_OPTION = DECISION_OPTIONS.deliver
const ACCEPTED_WITH_FINDINGS_END = IMPLEMENT_OPEN_FINDINGS_END

let h: Harness
let desktop: FakeDesktop
let client: Client
let db: DbInstance
let manager: LoopRunManager
let calls: CoreCall[]

const inbox = (args: Record<string, unknown>) => call(client, 'specrails_inbox', args)
const runs = (args: Record<string, unknown>) => call(client, 'specrails_runs', args)
const codeOf = (envelope: Record<string, any>) => envelope.error?.code ?? envelope.code
const writes = () => desktop.calls.filter((entry) => entry.method !== 'GET')

function launch(fixture: DecisionFixture, runId: string, again?: { option: string; detail: string }) {
  calls = []
  const executors = { runDefinition: coreStandIn(fixture, calls, undefined, again), runAiStep: vi.fn(), runShell: vi.fn(), runDecider: vi.fn() } as unknown as LoopExecutors
  manager = new LoopRunManager(db, () => {}, executors)
  const request = { runId, loopId: 'factory:implement', loopName: 'Implement', projectId: 'p1', cwd: '/repo', provider: 'claude', model: 'sonnet', ticketId: 7, graph: fixture.graph } as unknown as LoopRunRequest
  // The app's own routes a paused run is answered through, over the real manager.
  const router = Router()
  registerJobsRoutes({ router, ticketPath: () => undefined, ctx: () => ({
    db, project: { id: 'p1', slug: 'shop-api', path: '/repo', provider: 'claude', providers: ['claude'] }, loopRunManager: manager,
    queueManager: { getJobs: () => [], phasesForCommand: () => [], getInteractiveSettleMode: () => null, sendInteractiveTurn: () => false },
  }) } as unknown as ProjectRoutesDeps)
  const jobs = express().use('/api/projects', router)
  desktop.on('POST', /^\/projects\/p1\/jobs\/[^/]+\/messages$/, (req: express.Request, res: express.Response) => { jobs(req, res) })
  desktop.on('GET', new RegExp(`^/projects/p1/jobs/${runId}$`), (req: express.Request, res: express.Response) => { jobs(req, res) })
  desktop.on('GET', `/projects/p1/loop-runs/${runId}`, (_req: express.Request, res: express.Response) => { res.json({ loopRun: getLoopRun(db, runId) }) })
  // `POST /loop-runs/:id/resume` hands a paused resident run its answer through this manager call.
  desktop.on('POST', `/projects/p1/loop-runs/${runId}/resume`, (req: express.Request, res: express.Response) => {
    try { void manager.beginDefinitionResume(runId, req.body).catch(() => {}); res.status(202).json({ loopRunId: runId, resumed: true }) }
    catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : 'conflict' }) }
  })
  return manager.run(request)
}

async function paused(runId: string) { await vi.waitFor(() => expect(manager.isPaused(runId)).toBe(true)) }
const endOf = (runId: string) => getJobEvents(db, runId).filter((event) => event.event_type === 'loop_step_end').map((event) => (JSON.parse(event.payload) as { nodeId?: string }).nodeId).at(-1)

beforeEach(async () => {
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }] })
  desktop = await startDesktop(h)
  db = desktop.dbs.get('p1')!
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as typeof h.ctx.sessionState
  registerV2Surface(h.server, h.ctx, buildToolSpecs(), { inApp: false })
  client = await h.connect()
})
afterEach(async () => { manager?.shutdown(); await client.close(); await desktop.close() })

describe('the definition fixture', () => {
  it('uses the ids of the built-in recipes for the delivery with open findings', () => {
    expect(DELIVER_WITH_FINDINGS_OPTIONS).toEqual([DECISION_OPTIONS.deliver, FLOW_QUESTIONS.budget.deliver])
    expect(ACCEPTED_WITH_FINDINGS_ENDS).toContain(IMPLEMENT_OPEN_FINDINGS_END)
  })

  it('compiles to Core question nodes that carry the choices, the recommended one and the ones that end the run', () => {
    for (const fixture of [BUDGET_SPENT, SCOPE_DECISION, UNREPRODUCED_FAILURE]) {
      const definition = compileLoopToDefinition(fixture.graph, { constants: {}, provider: 'claude' }) as unknown as { nodes: Array<{ id: string; kind?: string; params?: Record<string, any>; next?: unknown }> }
      const question = JSON.stringify(definition)
      for (const option of fixture.options) expect(question).toContain(`"id":"${option.id}"`)
      expect(question).toContain(`"recommended":"${fixture.recommended}"`)
      expect(question).toContain(`"endsRun":${JSON.stringify(fixture.endsRun)}`)
      // Every choice has its own condition on the answer the person gave.
      for (const option of fixture.options) expect(question).toContain(`$outputs.${fixture.question}.response.optionId == \\"${option.id}\\"`)
    }
  })
})

describe('correction budget spent with the checks green', () => {
  it('lists the question with its choices, asks before delivering with open findings, and the answer reaches the run', async () => {
    const running = launch(BUDGET_SPENT, 'r-budget')
    await paused('r-budget')

    // The inbox: one question, its choices as a menu, the recommended one first, what each means.
    const list = await inbox({ action: 'list' })
    expect(list.envelope.data.items).toHaveLength(1)
    const [item] = list.envelope.data.items
    expect(item).toMatchObject({ ref: 'inbox:p1:question:r-budget', kind: 'question', status: 'needs_you', subject: 'run:shop-api/r-budget' })
    expect(item.choices.map((choice: { id: string }) => choice.id)).toEqual(['answer.one-more-round', `answer.${DELIVER_WITH_FINDINGS_OPTION}`, 'answer.stop', 'answer'])
    expect(item.choices[0]).toEqual({ id: 'answer.one-more-round', label: 'One more round', effect: 'Runs one more correction round on the open findings, then reviews again.', recommended: true })
    expect(item.choices[1]).toMatchObject({ label: 'Deliver with the open findings', effect: expect.stringContaining('accepted with open findings') })
    expect(item.choices[2]).toMatchObject({ id: 'answer.stop', endsRun: true })
    expect(item.choices.filter((choice: { recommended?: boolean }) => choice.recommended)).toHaveLength(1)

    // The card: the question, why it is asked, the open findings, and the confirmation fact of each offer.
    const detail = (await inbox({ action: 'open', ref: item.ref })).envelope
    expect(detail.data.question).toMatchObject({
      kind: 'question', text: expect.stringContaining('correction budget is spent'), why: 'Three correction rounds ran for this ticket.', detail: expect.stringContaining('The empty state has no test'),
      recommended: 'one-more-round', endsRun: ['stop'], mayEndRun: true,
      options: [{ id: 'one-more-round' }, { id: DELIVER_WITH_FINDINGS_OPTION, meaning: expect.stringContaining('open findings listed') }, { id: 'stop' }],
    })
    expect(detail.state).toMatchObject({ status: 'needs_you', recommended: 'answer.one-more-round', hold: { kind: 'question' } })
    const deliver = detail.state.offers.find((offer: { id: string }) => offer.id === `answer.${DELIVER_WITH_FINDINGS_OPTION}`)
    expect(deliver).toMatchObject({ needsConfirm: true, call: { tool: 'specrails_inbox', args: { action: 'answer', ref: item.ref, optionId: DELIVER_WITH_FINDINGS_OPTION } } })
    expect(detail.state.offers.find((offer: { id: string }) => offer.id === 'answer.one-more-round').needsConfirm).toBeUndefined()

    // Delivering with open findings is the person's act: nothing is sent before an explicit yes.
    const asked = await inbox({ action: 'answer', ref: item.ref, optionId: DELIVER_WITH_FINDINGS_OPTION })
    expect(codeOf(asked.envelope)).toBe('confirmation_required')
    expect(asked.envelope.error.preview).toMatchObject({ class: 'risky', effect: expect.stringContaining('review findings still open') })
    expect(writes()).toEqual([])
    expect(manager.isPaused('r-budget')).toBe(true)
    // A made-up token is refused too.
    expect((await inbox({ action: 'answer', ref: item.ref, optionId: DELIVER_WITH_FINDINGS_OPTION, confirm: 'not-a-token' })).isError).toBe(true)
    expect(writes()).toEqual([])

    const done = await inbox({ action: 'answer', ref: item.ref, optionId: DELIVER_WITH_FINDINGS_OPTION, confirm: asked.envelope.error.confirmToken })
    expect(done.envelope).toMatchObject({ ok: true, data: { delivered: true, via: 'live', run: 'run:shop-api/r-budget' } })
    expect(writes()).toEqual([{ method: 'POST', path: '/projects/p1/jobs/r-budget/messages', body: { text: 'Deliver with the open findings', interruptId: 'r-budget:interrupt:budget', optionId: DELIVER_WITH_FINDINGS_OPTION } }])

    // The paused run received the answer as Core takes it, and ended through the graph's own end.
    expect((await running).outcome).toBe('success')
    expect(calls).toEqual([{ resume: false }, { resume: true, answer: 'Deliver with the open findings', optionId: DELIVER_WITH_FINDINGS_OPTION, interruptId: 'r-budget:interrupt:budget' }])
    expect(endOf('r-budget')).toBe(ACCEPTED_WITH_FINDINGS_END)
    expect((await inbox({ action: 'list' })).envelope.data.items).toEqual([])

    // The settlement's evidence call marks the delivery, and every read of the run says so.
    await settleRunEvidence(db, 'r-budget', { outcome: 'success', completion: { ok: true, verified: true, reasons: [] },
      probe: async () => ({ status: 'succeeded', scopes: [{ nodePath: 'reviewer', kind: 'role-turn', status: 'succeeded', output: { structured: { approved: false, issues: ['The empty state has no test', '[advice] rename the helper'] } } }] }) })
    expect(readRunEvidence(db, 'r-budget')).toMatchObject({ flags: ['accepted_with_open_findings'], openFindings: ['The empty state has no test', '[advice] rename the helper'] })
    const read = await runs({ action: 'get', ref: 'run:shop-api/r-budget', view: 'detail', fields: ['verification'] })
    expect(read.envelope.data.evidence).toEqual({ flags: ['accepted_with_open_findings'], level: 'qualified', statement: 'Delivered by the person\'s decision with 2 review findings still open.' })
    expect(read.envelope.data.verification.basis).toMatchObject({ flags: ['accepted_with_open_findings'], openFindings: ['The empty state has no test', '[advice] rename the helper'] })
  })

  it('binds the confirmation to the question the person saw: a token from an earlier question of the same run never delivers the next one', async () => {
    // One more round brings the run back to the same question, with the same choices and OTHER findings.
    const running = launch(BUDGET_SPENT, 'r-twice', { option: 'one-more-round', detail: 'Open findings:\n- The retry loses the idempotency key' })
    await paused('r-twice')
    const ref = 'inbox:p1:question:r-twice', run = 'run:shop-api/r-twice'
    const deliverByInbox = (extra: Record<string, unknown> = {}) => inbox({ action: 'answer', ref, optionId: DELIVER_WITH_FINDINGS_OPTION, ...extra })
    const deliverByRun = (extra: Record<string, unknown> = {}) => runs({ action: 'answer', ref: run, optionId: DELIVER_WITH_FINDINGS_OPTION, ...extra })

    // Question 1: both doors ask first, and the preview shows the findings the yes would accept.
    const first = { inbox: await deliverByInbox(), run: await deliverByRun() }
    for (const asked of Object.values(first)) {
      expect(codeOf(asked.envelope)).toBe('confirmation_required')
      expect(asked.envelope.error.preview.effect).toContain('review findings still open')
      expect(asked.envelope.error.preview.effect).toContain('The empty state has no test')
    }
    // Asking again for the same question gives the same version: the binding is the question, not the moment.
    expect((await deliverByInbox()).envelope.error.preview.version).toBe(first.inbox.envelope.error.preview.version)

    // The person says no and asks for one more round instead; the run comes back with another finding.
    expect((await inbox({ action: 'answer', ref, optionId: 'one-more-round' })).envelope.ok).toBe(true)
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    await paused('r-twice')
    await vi.waitFor(async () => expect((await inbox({ action: 'open', ref })).envelope.data.question.detail).toContain('idempotency key'))
    const sentBefore = writes().length

    // The tokens of question 1 are stale for question 2, through either door: nothing reaches the run,
    // and the answer carries the preview of the question that waits now, with a token for it.
    for (const [door, resend] of [['inbox', deliverByInbox], ['run', deliverByRun]] as const) {
      const stale = await resend({ confirm: first[door].envelope.error.confirmToken })
      expect(codeOf(stale.envelope), door).toBe('stale')
      expect(stale.envelope.error.preview.version, door).not.toBe(first[door].envelope.error.preview.version)
      expect(stale.envelope.error.preview.effect, door).toContain('idempotency key')
      expect(stale.envelope.error.preview.effect, door).not.toContain('The empty state has no test')
      expect(stale.envelope.error.confirmToken, door).not.toBe(first[door].envelope.error.confirmToken)
    }
    expect(writes()).toHaveLength(sentBefore)
    expect(manager.isPaused('r-twice')).toBe(true)
    expect(calls).toHaveLength(2)

    // A yes to the question that waits now does deliver it, and the answer names that question.
    const second = await deliverByRun()
    expect(codeOf(second.envelope)).toBe('confirmation_required')
    const done = await deliverByRun({ confirm: second.envelope.error.confirmToken })
    expect(done.isError).toBe(false)
    expect((await running).outcome).toBe('success')
    expect(calls[2]).toMatchObject({ resume: true, optionId: DELIVER_WITH_FINDINGS_OPTION, interruptId: 'r-twice:interrupt:budget:2' })
    expect(endOf('r-twice')).toBe(ACCEPTED_WITH_FINDINGS_END)
  })

  it('takes the recommended choice without a confirmation, and a choice that ends the run ends it', async () => {
    const more = launch(BUDGET_SPENT, 'r-more')
    await paused('r-more')
    expect((await inbox({ action: 'answer', ref: 'inbox:p1:question:r-more', optionId: 'one-more-round' })).envelope).toMatchObject({ ok: true, data: { via: 'live' } })
    expect((await more).outcome).toBe('success')
    expect(calls[1]).toEqual({ resume: true, answer: 'One more round', optionId: 'one-more-round', interruptId: 'r-more:interrupt:budget' })
    expect(endOf('r-more')).toBe('another-round')

    const stopped = launch(BUDGET_SPENT, 'r-stop')
    await paused('r-stop')
    // The menu's own choice id names the option too.
    expect((await inbox({ action: 'answer', ref: 'inbox:p1:question:r-stop', optionId: 'answer.stop' })).envelope.ok).toBe(true)
    expect((await stopped).outcome).not.toBe('success')
    expect(calls[1]).toMatchObject({ optionId: 'stop', answer: 'Stop here' })
    expect(endOf('r-stop')).toBe('correction-exhausted')
    // A stop is not a delivery: nothing qualifies it.
    await settleRunEvidence(db, 'r-stop', { outcome: 'failed', completion: { ok: false, verified: true, reasons: ['Stopped by you with the correction budget spent.'] } })
    expect(readRunEvidence(db, 'r-stop')!.flags).toEqual([])
  })
})

describe('work outside the approved scope', () => {
  it('is answered from the inbox by offer id, and a free answer reaches the run as text', async () => {
    const keep = launch(SCOPE_DECISION, 'r-scope')
    await paused('r-scope')
    const { envelope } = await inbox({ action: 'list', view: 'detail' })
    const [item] = envelope.data.items
    expect(item.question).toMatchObject({ text: expect.stringContaining('CSV export'), why: 'The review found work outside the approved scope.', recommended: 'keep', endsRun: ['stop'] })
    expect(item.state.offers.map((offer: { id: string }) => offer.id)).toEqual(['answer.keep', 'answer.revert', 'answer.stop', 'answer', 'open'])
    expect(item.state.offers.every((offer: { needsConfirm?: boolean }) => offer.needsConfirm !== true)).toBe(true)
    // `act` runs the offer's own call.
    const acted = await inbox({ action: 'act', ref: item.ref, offerId: 'answer.keep' })
    expect(acted.envelope).toMatchObject({ ok: true, data: { delivered: true, via: 'live' } })
    expect((await keep).outcome).toBe('success')
    expect(calls[1]).toEqual({ resume: true, answer: 'Keep it as a requirement', optionId: 'keep', interruptId: 'r-scope:interrupt:scope' })
    expect(endOf('r-scope')).toBe('rederived')

    const free = launch(SCOPE_DECISION, 'r-free')
    await paused('r-free')
    expect((await inbox({ action: 'answer', ref: 'inbox:p1:question:r-free', answer: 'Keep the export but drop the UI button' })).envelope.ok).toBe(true)
    await free
    // No option id: the run gets the person's words and its conditions decide.
    expect(calls[1]).toEqual({ resume: true, answer: 'Keep the export but drop the UI button', interruptId: 'r-free:interrupt:scope' })
  })

  it('refuses a choice the question never offered and leaves the run waiting', async () => {
    const running = launch(SCOPE_DECISION, 'r-bad')
    await paused('r-bad')
    const refused = await inbox({ action: 'answer', ref: 'inbox:p1:question:r-bad', optionId: 'ship-it' })
    expect(refused.envelope.error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('keep, revert, stop') })
    expect(writes()).toEqual([])
    expect(manager.isPaused('r-bad')).toBe(true)
    expect(calls).toEqual([{ resume: false }])
    // The question is still there to answer.
    expect((await inbox({ action: 'answer', ref: 'inbox:p1:question:r-bad', optionId: 'revert' })).envelope.ok).toBe(true)
    expect((await running).outcome).toBe('success')
    expect(endOf('r-bad')).toBe('reverted')
  })
})

describe('a failure that could not be reproduced', () => {
  it('shows on the run with its choices and is answered with specrails_runs(answer)', async () => {
    const running = launch(UNREPRODUCED_FAILURE, 'r-flaky')
    await paused('r-flaky')
    const read = await runs({ action: 'get', ref: 'run:shop-api/r-flaky' })
    expect(read.envelope.data.question).toMatchObject({
      kind: 'question', text: expect.stringContaining('could not reproduce'), recommended: 'verify-again', endsRun: ['stop'],
      options: [{ id: 'verify-again', label: 'Run the checks again', meaning: expect.stringContaining('whole verification once more') }, { id: 'fix-anyway' }, { id: 'stop' }],
    })
    expect(read.envelope.state).toMatchObject({ status: 'needs_you', hold: { kind: 'question' } })
    expect(read.envelope.state.offers.map((offer: { id: string }) => offer.id)).toContain('answer')

    // No choice given: the question comes back as a menu, the recommended choice first, nothing sent.
    const menu = (await runs({ action: 'answer', ref: 'run:shop-api/r-flaky' })).envelope
    expect(menu.data.choices.map((choice: { id: string }) => choice.id)).toEqual(['verify-again', 'fix-anyway', 'stop'])
    expect(menu.data.choices[0]).toMatchObject({ recommended: true, effect: 'Runs the whole verification once more on the unchanged code.' })
    expect(writes()).toEqual([])

    const bad = await runs({ action: 'answer', ref: 'run:shop-api/r-flaky', optionId: 'ignore-it' })
    expect(codeOf(bad.envelope)).toBe('invalid_input')
    expect(writes()).toEqual([])

    const answered = await runs({ action: 'answer', ref: 'run:shop-api/r-flaky', optionId: 'verify-again' })
    expect(answered.isError).toBe(false)
    expect(writes()).toEqual([{ method: 'POST', path: '/projects/p1/loop-runs/r-flaky/resume', body: { answer: 'Run the checks again', interruptId: 'r-flaky:interrupt:unreproduced', optionId: 'verify-again' } }])
    expect((await running).outcome).toBe('success')
    expect(calls[1]).toEqual({ resume: true, answer: 'Run the checks again', optionId: 'verify-again', interruptId: 'r-flaky:interrupt:unreproduced' })
    expect(endOf('r-flaky')).toBe('verified-again')
  })
})

describe('every question the built-in recipes ask', () => {
  // The recipes as they compile for the first Core with every phase-1 capability, with the open-findings option on.
  const capabilities = (JSON.parse(readFileSync(path.join(__dirname, '../../../modules/loops/runtime/__fixtures__/core-generations/core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
  const implement = configurableImplementGraph(capabilities, { openFindingsDelivery: true })
  const flow = flowSpecGraph(capabilities, { openFindingsDelivery: true })
  const choiceQuestions = (graph: LoopGraph): string[] => graph.nodes.filter(node => node.data?.kind === 'question' && Array.isArray(node.data.params?.options)).map(node => node.id)
  const optionIds = (graph: LoopGraph, id: string): string[] => (graph.nodes.find(node => node.id === id)!.data!.params!.options as Array<{ id: string }>).map(option => option.id)

  it('are the ones this suite answers: a new question must be added here', () => {
    expect(choiceQuestions(implement).sort()).toEqual([...CHECKS_DECISION_NODES, 'review-decision', 'review-decision-deliverable'].sort())
    expect(choiceQuestions(flow).sort()).toEqual([FLOW_QUESTIONS.scope.node, FLOW_SCOPE_QUESTION_NO_ROUND, FLOW_QUESTIONS.environment.node, FLOW_ENVIRONMENT_QUESTION_NO_ROUND, FLOW_QUESTIONS.proposal.node, FLOW_PROPOSAL_QUESTION_NO_ROUND, FLOW_QUESTIONS.stuck.node, ...FLOW_QUESTIONS.budget.nodes].sort())
    // The option ids a client answers with are the recipes' own.
    expect(optionIds(implement, CHECKS_DECISION_NODES[0])).toEqual([DECISION_OPTIONS.correct, DECISION_OPTIONS.verify, DECISION_OPTIONS.stop])
    expect(optionIds(implement, CHECKS_DECISION_NODES[1])).toEqual([DECISION_OPTIONS.correct, DECISION_OPTIONS.verify, DECISION_OPTIONS.stop])
    expect(optionIds(flow, FLOW_QUESTIONS.scope.node)).toEqual([FLOW_QUESTIONS.scope.keep, FLOW_QUESTIONS.scope.revert, FLOW_QUESTIONS.scope.stop])
    expect(optionIds(flow, FLOW_SCOPE_QUESTION_NO_ROUND)).toEqual([FLOW_QUESTIONS.scope.keep, FLOW_QUESTIONS.scope.stop])
    expect(optionIds(flow, FLOW_QUESTIONS.environment.node)).toEqual([FLOW_QUESTIONS.environment.retry, FLOW_QUESTIONS.environment.fix, FLOW_QUESTIONS.environment.stop])
    expect(optionIds(flow, FLOW_QUESTIONS.proposal.node)).toEqual([FLOW_QUESTIONS.proposal.drop, FLOW_QUESTIONS.proposal.fix, FLOW_QUESTIONS.proposal.stop])
    expect(optionIds(flow, FLOW_QUESTIONS.stuck.node)).toEqual([FLOW_QUESTIONS.stuck.again, FLOW_QUESTIONS.stuck.stop])
    // With no correction round left the same questions are asked without the choice the run could not carry out.
    expect(optionIds(flow, FLOW_ENVIRONMENT_QUESTION_NO_ROUND)).toEqual([FLOW_QUESTIONS.environment.retry, FLOW_QUESTIONS.environment.stop])
    expect(optionIds(flow, FLOW_PROPOSAL_QUESTION_NO_ROUND)).toEqual([FLOW_QUESTIONS.proposal.drop, FLOW_QUESTIONS.proposal.stop])
  })

  const cases = [...choiceQuestions(implement).map(id => ['Implement', implement, id] as const), ...choiceQuestions(flow).map(id => ['Intent → Spec', flow, id] as const)]
  it.each(cases)('%s: %s is listed with its choices and every one of them reaches the run by its option id', async (_recipe, graph, question) => {
    const fixture = recipeQuestion(graph, question)
    for (const [index, option] of fixture.options.entries()) {
      const runId = `q-${question}-${index}`
      const running = launch(fixture, runId)
      await paused(runId)
      const ref = `inbox:p1:question:${runId}`
      // Read through both doors: the inbox card and the run itself carry the same choices, with what each means.
      const card = (await inbox({ action: 'open', ref })).envelope
      expect(card.data.question).toMatchObject({ kind: 'question', endsRun: fixture.endsRun, options: fixture.options.map(choice => ({ id: choice.id, meaning: expect.any(String) })) })
      expect(card.state.offers.map((offer: { id: string }) => offer.id)).toEqual([...fixture.options.map(choice => `answer.${choice.id}`), 'answer', 'open'])
      const read = (await runs({ action: 'get', ref: `run:shop-api/${runId}` })).envelope
      expect(read.data.question.options.map((choice: { id: string }) => choice.id)).toEqual(fixture.options.map(choice => choice.id))
      expect(read.state).toMatchObject({ status: 'needs_you', hold: { kind: 'question' } })
      // Answer by option id, alternating the two doors; a delivery with open findings asks first (the person's own act).
      const answer = index % 2 === 0 ? (extra: Record<string, unknown> = {}) => runs({ action: 'answer', ref: `run:shop-api/${runId}`, optionId: option.id, ...extra }) : (extra: Record<string, unknown> = {}) => inbox({ action: 'answer', ref, optionId: option.id, ...extra })
      let sent = await answer()
      if (DELIVER_WITH_FINDINGS_OPTIONS.includes(option.id)) {
        expect(codeOf(sent.envelope), option.id).toBe('confirmation_required')
        expect(manager.isPaused(runId)).toBe(true)
        sent = await answer({ confirm: sent.envelope.error.confirmToken })
      }
      expect(sent.isError, `${question}/${option.id}`).toBe(false)
      await running
      expect(calls[1], `${question}/${option.id}`).toMatchObject({ resume: true, optionId: option.id, interruptId: `${runId}:interrupt:${question}` })
      expect(endOf(runId), `${question}/${option.id}`).toBe(pickedEnd(option.id))
      manager.shutdown()
    }
  })
})
