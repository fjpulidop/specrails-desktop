// The Spec of a card: its record (criteria, decisions, amendments, proofs, review
// findings, rules) and the project's default rules. These routes are the person's:
// what they change is recorded as done by the person. An agent reaches a Spec only
// through its own tools, which never expose the rules.

import { specStateEffects } from './spec-state-effects'
import type { Request, Response } from 'express'
import { specModelCallRecorder } from './spec-model-calls'
import type { Ticket } from './modules/specs/runtime/ticket-store'
import { SpecRecordError, acceptCriteria, amend, changeIntentItem, closeSpec, decideAmendment, answerMark, discardSpec, dismissMark, proposeIntent, recordDecision, resolveRepositories, restoreSpec, setRepositories, setRule, type SpecRecord } from './modules/specs/domain/spec-record'
import { SpecNotFoundError, changeSpec, loadSpec, specRules, summarizeSpec, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import { listSpecRecords, readProjectSpecRuleOverrides, readProjectSpecRules, readSpecDocument, writeProjectSpecRule } from './modules/specs/runtime/spec-record-store'
import { DEFAULT_SPEC_RULES } from './modules/specs/domain/spec-record'
import { projectHomeDir } from './install-config-path'
import { refuseDuringAutoCheck, shownAutoCheck, startAutoCheck, stopAutoCheck } from './modules/harness/runtime/auto-check-service'
import { HarnessFailure, checkIntent, presentIntent, saveIntent, type IntentStanding, type ReaderDeps } from './modules/harness/runtime/intent-service'
import { runPureModel } from './modules/harness/runtime/pure-model'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import { PROVIDER_DEFAULT_MODEL } from './modules/specs/runtime/spec-models'
import { requireParsedTicketIdParam } from './project-router-tickets-shared'
import type { LocalTicket, SpecRecordUpdatedMessage, TicketCreatedMessage, TicketUpdatedMessage } from './types'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { SpecChainError, type SpecChain } from './modules/specs/domain/spec-chain'
import { chainView } from './modules/harness/runtime/chain-service'
import { presentPlanStep } from './modules/harness/runtime/plan-service'
import { buildableRepositoriesOf, buildEnvOf, repositoriesToShow } from './project-router-tickets-build'
import type { SpecChainUpdatedMessage } from './types'

export function registerTicketRecordRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, ticketPath, registry } = deps
  const envOf = (req: Request): SpecRecordsEnv => ({ projectHome: projectHomeDir(ctx(req).project.slug), ticketStorePath: ticketPath(req), noteModelCall: specModelCallRecorder(registry.desktopDb, ctx(req).project.id), onStateMoved: specStateEffects(ctx(req)), repositories: () => buildableRepositoriesOf(ctx(req).project) })
  const fail = (res: Response, error: unknown, what: string): void => {
    if (error instanceof SpecNotFoundError) { res.status(404).json({ error: 'spec_not_found' }); return }
    if (error instanceof HarnessFailure) { res.status(502).json({ error: 'specrails_failure', detail: error.message }); return }
    if (error instanceof SpecRecordError || error instanceof SpecChainError) { res.status(error.code.startsWith('unknown') ? 404 : 409).json({ error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}) }); return }
    console.error(`[project-router] spec record ${what} error:`, error)
    res.status(500).json({ error: `Failed to ${what} the spec record` })
  }
  // `repositories`: the project's, in a project with several a Spec can be built in, so a screen can name and change them.
  const view = (req: Request, stored: SpecRecord, persisted: boolean, record = shownAutoCheck(envOf(req), stored)) => ({ record, persisted, summary: summarizeSpec(record), ...specRules(envOf(req), record), ...repositoriesToShow(ctx(req).project) })
  const announce = (req: Request, record: SpecRecord, ticket: Ticket, revision: number, cardChanged: boolean): void => {
    const { broadcast, ticketWatcher, project } = ctx(req)
    const timestamp = new Date().toISOString()
    if (cardChanged) {
      ticketWatcher.notifyDesktopWrite(revision)
      const card: TicketUpdatedMessage = { type: 'ticket_updated', ticket: ticket as unknown as LocalTicket, projectId: project.id, timestamp }
      broadcast(card)
    }
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: record.id, summary: summarizeSpec(record), timestamp }
    broadcast(message)
  }
  const broadcastRecord = (req: Request, record: SpecRecord): void => {
    const { broadcast, project } = ctx(req)
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: record.id, summary: summarizeSpec(record), timestamp: new Date().toISOString() }
    broadcast(message)
  }
  /** Applies a change the person made and answers with the Spec as it now stands. */
  const change = (req: Request, res: Response, what: string, apply: (record: SpecRecord, at: string) => SpecRecord): void => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const outcome = changeSpec(envOf(req), id, apply)
      // The person's hand goes first: an Auto Check of this Intent stops where it is.
      stopAutoCheck(envOf(req), id, 'edited')
      announce(req, outcome.record, outcome.ticket, outcome.revision, outcome.cardChanged)
      res.json(view(req, outcome.record, true))
    } catch (error) { fail(res, error, what) }
  }
  const text = (value: unknown): string => typeof value === 'string' ? value : ''
  /** The reader runs with the provider and model of the conversation that defines the Intent, or the project's. */
  const readerDeps = (req: Request, record: SpecRecord): ReaderDeps => {
    const { project } = ctx(req)
    const conversation = record.conversationId ? getAgentConversation(registry.desktopDb, record.conversationId) : undefined
    const provider = conversation?.provider ?? (project as { provider?: string }).provider ?? 'claude'
    return { runModel: runPureModel, projectId: project.id, project: { slug: project.slug, path: project.path }, provider, model: conversation?.model ?? PROVIDER_DEFAULT_MODEL[provider] ?? 'sonnet' }
  }
  const standing = (req: Request, outcome: IntentStanding) => ({ ...view(req, outcome.record, true), missing: outcome.missing, marks: outcome.marks, read: outcome.read, ...(outcome.usage ? { usage: outcome.usage } : {}) })
  const actor = (value: unknown): 'agent' | 'person' => value === 'agent' ? 'agent' : 'person'

  // GET /:projectId/spec-rules: the rules every Spec of this project starts with.
  router.get('/:projectId/spec-rules', (req: Request, res: Response) => {
    const home = envOf(req).projectHome
    res.json({ rules: readProjectSpecRules(home), changed: Object.keys(readProjectSpecRuleOverrides(home)), defaults: DEFAULT_SPEC_RULES })
  })
  // PUT /:projectId/spec-rules/:rule { value }: change one for the project (no value: back to the built-in one).
  router.put('/:projectId/spec-rules/:rule', (req: Request, res: Response) => {
    try {
      const home = envOf(req).projectHome
      res.json({ rules: writeProjectSpecRule(home, String(req.params.rule), (req.body as { value?: unknown } | undefined)?.value), changed: Object.keys(readProjectSpecRuleOverrides(home)), defaults: DEFAULT_SPEC_RULES })
    } catch (error) { fail(res, error, 'change the rules of') }
  })
  // GET /:projectId/spec-records: one summary per Spec that has a record.
  router.get('/:projectId/spec-records', (req: Request, res: Response) => {
    try { res.json({ records: listSpecRecords(envOf(req).projectHome).map(record => summarizeSpec(shownAutoCheck(envOf(req), record))) }) } catch (error) { fail(res, error, 'list') }
  })
  // GET /:projectId/tickets/:id/record: the Spec of a card.
  router.get('/:projectId/tickets/:id/record', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try { const { record, persisted } = loadSpec(envOf(req), id); res.json(view(req, record, persisted)) } catch (error) { fail(res, error, 'read') }
  })
  // GET /:projectId/tickets/:id/record/document: the same Spec as a readable document.
  router.get('/:projectId/tickets/:id/record/document', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const document = readSpecDocument(envOf(req).projectHome, id)
    if (document === undefined) { res.status(404).json({ error: 'spec_has_no_record' }); return }
    res.type('text/markdown').send(document)
  })
  // PUT /:projectId/tickets/:id/record/intent { title?, problem?, outcome?, criteria?, constraints?, outOfScope?, repositoryIds?, openQuestions?, by? }
  // `by: 'agent'` marks the wording as an agent's: it then waits for the person to accept it.
  router.put('/:projectId/tickets/:id/record/intent', (req: Request, res: Response) => {
    const { by, ...input } = (req.body ?? {}) as Parameters<typeof proposeIntent>[1] & { by?: unknown }
    change(req, res, 'edit', (record, at) => proposeIntent(record, input, actor(by), at))
  })
  // PUT /:projectId/tickets/:id/record/intent/item { criterion?, text?, kind?, remove?, question?, answer?, delegated?, by? }:
  // one part of an Intent, the rest untouched (for a caller that only holds a rendering of the rest, like a phone).
  router.put('/:projectId/tickets/:id/record/intent/item', (req: Request, res: Response) => {
    const { by, ...item } = (req.body ?? {}) as Record<string, unknown>
    change(req, res, 'edit', (record, at) => changeIntentItem(record, item, actor(by), at))
  })
  // PUT /:projectId/tickets/:id/record/repositories { repositories }: the person says which repositories the Spec is built in,
  // by name or id, before its work starts.
  router.put('/:projectId/tickets/:id/record/repositories', (req: Request, res: Response) => {
    const named = (req.body as { repositories?: unknown } | undefined)?.repositories
    change(req, res, 'set the repositories of', (record, at) => setRepositories(record, resolveRepositories(named, buildableRepositoriesOf(ctx(req).project)), at))
  })
  // POST /:projectId/spec-intents { conversationId?, by?, spec?, step?, plan?, ...the Intent }: present the Intent a conversation is defining.
  // The first call opens its card on the board; later ones correct the same Intent. `step` (from 1) makes it one step of the
  // conversation's plan: several Intents built in order, each a card of its own; `plan` names that plan.
  router.post('/:projectId/spec-intents', (req: Request, res: Response) => {
    const { conversationId, by, spec, step, plan, ...input } = (req.body ?? {}) as Parameters<typeof proposeIntent>[1] & { conversationId?: unknown; by?: unknown; spec?: unknown; step?: unknown; plan?: unknown }
    try {
      const { broadcast, ticketWatcher, project } = ctx(req)
      const planned = step !== undefined || plan !== undefined
      if (planned && !(typeof conversationId === 'string' && conversationId)) { res.status(409).json({ error: 'missing-field', detail: 'A plan belongs to a conversation: step and plan need conversationId.' }); return }
      const buildEnv = buildEnvOf(project, ticketPath(req), registry.desktopDb, specStateEffects(ctx(req)))
      // `spec`: an existing card taken up as the Intent of this conversation.
      const outcome: IntentStanding & { created: boolean; chain?: SpecChain; chainChanged?: boolean } = planned
        ? presentPlanStep(buildEnv, conversationId as string, step ?? 1, input, actor(by), plan)
        : presentIntent(envOf(req), { ...(typeof conversationId === 'string' && conversationId ? { conversationId } : {}), ...(Number.isSafeInteger(spec) ? { id: spec as number } : {}) }, input, actor(by))
      const change = outcome.change!
      if (!outcome.created) stopAutoCheck(envOf(req), change.record.id, 'edited')
      if (outcome.created) {
        ticketWatcher.notifyDesktopWrite(change.revision)
        const created: TicketCreatedMessage = { type: 'ticket_created', ticket: change.ticket as unknown as LocalTicket, projectId: project.id, timestamp: new Date().toISOString() }
        broadcast(created)
      }
      announce(req, change.record, change.ticket, change.revision, !outcome.created && change.cardChanged)
      const planView = outcome.chain ? chainView(buildEnv, outcome.chain) : undefined
      if (planView && outcome.chainChanged) broadcast({ type: 'spec_chain_updated', projectId: project.id, chainId: planView.id, chain: planView, timestamp: new Date().toISOString() } satisfies SpecChainUpdatedMessage)
      res.status(outcome.created ? 201 : 200).json({ ...standing(req, outcome), created: outcome.created, ...(planView ? { plan: planView } : {}) })
    } catch (error) { fail(res, error, 'present') }
  })
  // POST /:projectId/tickets/:id/record/check: put what changed in front of the fresh reader.
  router.post('/:projectId/tickets/:id/record/check', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req)
      refuseDuringAutoCheck(env, id)
      const outcome = await checkIntent(env, id, readerDeps(req, loadSpec(env, id).record))
      if (outcome.change) announce(req, outcome.change.record, outcome.change.ticket, outcome.change.revision, outcome.change.cardChanged)
      res.json(standing(req, outcome))
    } catch (error) { fail(res, error, 'check') }
  })
  // POST /:projectId/tickets/:id/record/save: the person saves the Intent as a Spec. What was not read yet is read first.
  router.post('/:projectId/tickets/:id/record/save', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req)
      refuseDuringAutoCheck(env, id)
      const outcome = await saveIntent(env, id, readerDeps(req, loadSpec(env, id).record))
      announce(req, outcome.change!.record, outcome.change!.ticket, outcome.change!.revision, outcome.change!.cardChanged)
      res.json({ ...standing(req, outcome), saved: true })
    } catch (error) {
      // A refused save still stored what the reader marked: the card has to show it.
      if (error instanceof SpecRecordError && error.code === 'not-sufficient') {
        try { const current = loadSpec(envOf(req), id); if (current.persisted) broadcastRecord(req, current.record) } catch { /* the refusal below is the answer */ }
      }
      fail(res, error, 'save')
    }
  })
  // POST /:projectId/tickets/:id/record/auto-check: the person has the readings settled for them, up to the save. It answers at
  // once and goes on here; `record.autoCheck` says which reading it is on, and each step is told by `spec_record_updated`.
  router.post('/:projectId/tickets/:id/record/auto-check', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req)
      const started = startAutoCheck(env, id, readerDeps(req, loadSpec(env, id).record), step => announce(req, step.record, step.ticket, step.revision, step.cardChanged))
      res.status(202).json(view(req, started.record, true))
    } catch (error) { fail(res, error, 'auto-check') }
  })
  // POST /:projectId/tickets/:id/record/auto-check/stop: the person stops it. What it settled so far stays.
  router.post('/:projectId/tickets/:id/record/auto-check/stop', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req)
      await stopAutoCheck(env, id, 'person')
      const { record, persisted } = loadSpec(env, id)
      res.json(view(req, record, persisted))
    } catch (error) { fail(res, error, 'stop the auto-check of') }
  })
  // POST /:projectId/tickets/:id/record/accept { ids? }: the person accepts the wording of criteria (all when omitted).
  router.post('/:projectId/tickets/:id/record/accept', (req: Request, res: Response) => {
    const ids = (req.body as { ids?: unknown } | undefined)?.ids
    change(req, res, 'accept criteria of', (record, at) => acceptCriteria(record, Array.isArray(ids) ? ids.map(String) : undefined, at))
  })
  // POST /:projectId/tickets/:id/record/marks/:markId/answer { answer } | { delegated: true }: the person answers a question
  // the reader asked, or leaves it to the agent; it becomes one of the Intent's open questions, settled.
  router.post('/:projectId/tickets/:id/record/marks/:markId/answer', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { answer?: unknown; delegated?: unknown }
    change(req, res, 'answer a mark of', (record, at) => answerMark(record, String(req.params.markId), body, at))
  })
  // POST /:projectId/tickets/:id/record/marks/:markId/dismiss: "it is fine as it is".
  router.post('/:projectId/tickets/:id/record/marks/:markId/dismiss', (req: Request, res: Response) => {
    change(req, res, 'dismiss a mark of', (record, at) => dismissMark(record, String(req.params.markId), at))
  })
  // POST /:projectId/tickets/:id/record/decisions { text, reason, criteria? }: a decision the person takes.
  router.post('/:projectId/tickets/:id/record/decisions', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { text?: unknown; reason?: unknown; criteria?: unknown }
    change(req, res, 'record a decision in', (record, at) => recordDecision(record, { text: text(body.text), reason: text(body.reason), by: 'person', ...(Array.isArray(body.criteria) ? { criteria: body.criteria.map(String) } : {}) }, at).record)
  })
  // POST /:projectId/tickets/:id/record/amendments { change, criterionId?, text?, kind?, reason }: the person amends; it applies at once.
  router.post('/:projectId/tickets/:id/record/amendments', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { change?: unknown; criterionId?: unknown; text?: unknown; kind?: unknown; reason?: unknown }
    const kind = body.kind === 'judgement' ? 'judgement' : body.kind === 'checkable' ? 'checkable' : undefined
    if (body.change !== 'added' && body.change !== 'changed' && body.change !== 'retired') { res.status(400).json({ error: 'change must be added, changed or retired' }); return }
    const wanted = body.change
    change(req, res, 'amend', (record, at) => amend(record, { change: wanted, ...(typeof body.criterionId === 'string' ? { criterionId: body.criterionId } : {}), ...(typeof body.text === 'string' ? { text: body.text } : {}), ...(kind ? { kind } : {}), reason: text(body.reason), by: 'person' }, record.mode ?? 'live', at).record)
  })
  // POST /:projectId/tickets/:id/record/amendments/:amendmentId/decide { accept }: answer an amendment an agent asked for.
  router.post('/:projectId/tickets/:id/record/amendments/:amendmentId/decide', (req: Request, res: Response) => {
    const accept = (req.body as { accept?: unknown } | undefined)?.accept
    if (typeof accept !== 'boolean') { res.status(400).json({ error: 'accept must be true or false' }); return }
    change(req, res, 'decide an amendment of', (record, at) => decideAmendment(record, String(req.params.amendmentId), accept, at))
  })
  // POST /:projectId/tickets/:id/record/discard: the person discards the Spec. Its work stays where it is.
  router.post('/:projectId/tickets/:id/record/discard', (req: Request, res: Response) => { change(req, res, 'discard', (record, at) => discardSpec(record, at)) })
  // POST /:projectId/tickets/:id/record/restore: a discarded Spec is taken up again.
  router.post('/:projectId/tickets/:id/record/restore', (req: Request, res: Response) => { change(req, res, 'restore', (record, at) => restoreSpec(record, at)) })
  // POST /:projectId/tickets/:id/record/close: a delivered Spec is over (its work was merged, or the person says it is in).
  router.post('/:projectId/tickets/:id/record/close', (req: Request, res: Response) => { change(req, res, 'close', (record, at) => closeSpec(record, at)) })
  // PUT /:projectId/tickets/:id/record/rules/:rule { value }: change a rule for this Spec (no value: back to the project's).
  router.put('/:projectId/tickets/:id/record/rules/:rule', (req: Request, res: Response) => {
    change(req, res, 'change a rule of', (record, at) => setRule(record, String(req.params.rule), (req.body as { value?: unknown } | undefined)?.value, at))
  })
}
