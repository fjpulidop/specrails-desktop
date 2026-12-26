// The Spec of a card: its record (criteria, decisions, amendments, proofs, review
// findings, rules) and the project's default rules. These routes are the person's:
// what they change is recorded as done by the person. An agent reaches a Spec only
// through its own tools, which never expose the rules.

import { specStateEffects } from './spec-state-effects'
import type { Request, Response } from 'express'
import { specModelCallRecorder } from './spec-model-calls'
import { acceptCriteria, amend, changeIntentItem, closeSpec, decideAmendment, answerMark, discardSpec, dismissMark, recordDecision, resolveRepositories, restoreSpec, setRepositories, setRule, type SpecRecord } from './modules/specs/domain/spec-record'
import { changeIntentPart, defineIntent } from './modules/specs/domain/intent-card'
import { changeSpec, loadSpec, specRules, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import { listSpecRecords, readProjectSpecRuleOverrides, readProjectSpecRules, readSpecDocument, writeProjectSpecRule } from './modules/specs/runtime/spec-record-store'
import { DEFAULT_SPEC_RULES } from './modules/specs/domain/spec-record'
import { projectHomeDir } from './install-config-path'
import { stopAutoCheck } from './modules/harness/runtime/auto-check-service'
import { afterTheirHand } from './modules/harness/runtime/intent-reading'
import { answerInAllSteps } from './modules/harness/runtime/plan-questions'
import { withDelivery } from './modules/harness/runtime/delivery-waiting'
import { shownIntent, summaryOf } from './modules/harness/runtime/intent-shown'
import { readingPortsOf, registerDefiningRoutes } from './project-router-tickets-define'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { announceSpec, requireParsedTicketIdParam, specFailure, stopFirst } from './project-router-tickets-shared'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { buildableRepositoriesOf, envOfRequest, repositoriesToShow } from './project-router-tickets-build'
import { callerOf, changeAuthor } from './caller'

export function registerTicketRecordRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, ticketPath, registry } = deps
  const envOf = (req: Request): SpecRecordsEnv => ({ projectHome: projectHomeDir(ctx(req).project.slug), ticketStorePath: ticketPath(req), noteModelCall: specModelCallRecorder(registry.desktopDb, ctx(req).project.id), onStateMoved: specStateEffects(ctx(req)), ownership: ownershipOf(ctx(req).project.id), repositories: () => buildableRepositoriesOf(ctx(req).project) })
  const fail = specFailure
  // `repositories`: the project's, in a project with several a Spec can be built in, so a screen can name and change them.
  const view = (req: Request, stored: SpecRecord, persisted: boolean, record = shownIntent(envOf(req), stored)) => ({ record, persisted, summary: withDelivery(envOfRequest(deps, req), ctx(req).project.id, record, summaryOf(envOf(req), record)), ...specRules(envOf(req), record), ...repositoriesToShow(ctx(req).project) })
  /** Applies a change the person made and answers with the Spec as it now stands. */
  const change = (req: Request, res: Response, what: string, apply: (record: SpecRecord, at: string) => SpecRecord, first?: typeof stopFirst): void => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), author = changeAuthor(req)
      first?.(ctx(req), env, author, id)
      const before = loadSpec(env, id).record, outcome = changeSpec(author, env, id, apply)
      // What they answered holds in every step of the plan that asks the same.
      for (const each of [{ ...outcome, before }, ...answerInAllSteps(author, env, before, outcome.record)]) {
        // The person's hand goes first: an Auto Check of this Intent stops where it is.
        void stopAutoCheck(env, each.record.id, 'edited')
        announceSpec(ctx(req), env, each)
        afterTheirHand(env, each.before, each.record, readingPortsOf(deps, req, env))
      }
      res.json(view(req, loadSpec(env, id).record, true))
    } catch (error) { fail(res, error, what) }
  }
  const text = (value: unknown): string => typeof value === 'string' ? value : ''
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
    try { res.json({ records: listSpecRecords(envOf(req).projectHome).map(record => summaryOf(envOf(req), record)) }) } catch (error) { fail(res, error, 'list') }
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
  // PUT /:projectId/tickets/:id/record/intent { title?, problem?, outcome?, criteria?, constraints?, outOfScope?, repositoryIds?, openQuestions?,
  // decisions?, found?, seeing?, completes?, later?, small?, careful?, keep?, drop?, by? }: any part of an Intent, as its agent presents
  // it. `by: 'agent'` marks the wording as an agent's: it then waits for the person to accept it.
  router.put('/:projectId/tickets/:id/record/intent', (req: Request, res: Response) => {
    const { by, ...input } = (req.body ?? {}) as Parameters<typeof defineIntent>[1] & { by?: unknown }
    change(req, res, 'edit', (record, at) => defineIntent(record, input, actor(by), at))
  })
  // PUT /:projectId/tickets/:id/record/intent/item: one part of an Intent, the rest untouched (for a caller that only holds a
  // rendering of the rest, like a phone). A question { question, asked?, option, chosen? | answer | delegated | open }, a decision
  // { decision, turn | instead | back }, a criterion { criterion, text?, kind?, shown? | remove } or a new one { text, kind? },
  // and the light way { small }. `asked`: the question as they see it, and `chosen` the words of the option they press,
  // refused when they are others by now.
  router.put('/:projectId/tickets/:id/record/intent/item', (req: Request, res: Response) => {
    const { by, ...item } = (req.body ?? {}) as Record<string, unknown>
    change(req, res, 'edit', (record, at) => by === 'agent' || callerOf(req).kind === 'agent' ? changeIntentItem(record, item, 'agent', at) : changeIntentPart(record, item, at))
  })
  // PUT /:projectId/tickets/:id/record/repositories { repositories }: the person says which repositories the Spec is built in,
  // by name or id, before its work starts.
  router.put('/:projectId/tickets/:id/record/repositories', (req: Request, res: Response) => {
    const named = (req.body as { repositories?: unknown } | undefined)?.repositories
    change(req, res, 'set the repositories of', (record, at) => setRepositories(record, resolveRepositories(named, buildableRepositoriesOf(ctx(req).project)), at))
  })
  registerDefiningRoutes(deps, { envOf, view })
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
  // POST /:projectId/tickets/:id/record/decisions { text, reason, criteria?, replaces?, beforePublishing? }: a decision the person takes. `replaces`: the ones that no longer hold with it.
  router.post('/:projectId/tickets/:id/record/decisions', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { text?: unknown; reason?: unknown; criteria?: unknown; replaces?: unknown; beforePublishing?: unknown }
    change(req, res, 'record a decision in', (record, at) => recordDecision(record, { text: text(body.text), reason: text(body.reason), by: 'person', ...(Array.isArray(body.criteria) ? { criteria: body.criteria.map(String) } : {}), ...(Array.isArray(body.replaces) ? { replaces: body.replaces.map(String) } : {}), ...(body.beforePublishing === true ? { beforePublishing: true } : {}) }, at).record)
  })
  // POST /:projectId/tickets/:id/record/amendments { change, criterionId?, text?, kind?, shown?, reason, replaces? }: the person amends; it applies at once.
  router.post('/:projectId/tickets/:id/record/amendments', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { change?: unknown; criterionId?: unknown; text?: unknown; kind?: unknown; shown?: unknown; reason?: unknown; replaces?: unknown }
    const kind = body.kind === 'judgement' ? 'judgement' : body.kind === 'checkable' ? 'checkable' : undefined
    if (body.change !== 'added' && body.change !== 'changed' && body.change !== 'retired') { res.status(400).json({ error: 'change must be added, changed or retired' }); return }
    const wanted = body.change
    change(req, res, 'amend', (record, at) => amend(record, { change: wanted, ...(typeof body.criterionId === 'string' ? { criterionId: body.criterionId } : {}), ...(typeof body.text === 'string' ? { text: body.text } : {}), ...(kind ? { kind } : {}), ...(typeof body.shown === 'string' ? { shown: body.shown } : {}), ...(Array.isArray(body.replaces) ? { replaces: body.replaces.map(String) } : {}), reason: text(body.reason), by: 'person' }, record.mode ?? 'live', at).record)
  })
  // POST /:projectId/tickets/:id/record/amendments/:amendmentId/decide { accept }: answer an amendment an agent asked for.
  router.post('/:projectId/tickets/:id/record/amendments/:amendmentId/decide', (req: Request, res: Response) => {
    const accept = (req.body as { accept?: unknown } | undefined)?.accept
    if (typeof accept !== 'boolean') { res.status(400).json({ error: 'accept must be true or false' }); return }
    change(req, res, 'decide an amendment of', (record, at) => decideAmendment(record, String(req.params.amendmentId), accept, at))
  })
  // POST /:projectId/tickets/:id/record/discard: the person discards the Spec. What is being built stops first, and its work stays where it is.
  router.post('/:projectId/tickets/:id/record/discard', (req: Request, res: Response) => { change(req, res, 'discard', (record, at) => discardSpec(record, at), stopFirst) })
  // POST /:projectId/tickets/:id/record/restore: a discarded Spec is taken up again.
  router.post('/:projectId/tickets/:id/record/restore', (req: Request, res: Response) => { change(req, res, 'restore', (record, at) => restoreSpec(record, at)) })
  // POST /:projectId/tickets/:id/record/close: a delivered Spec is over (its work was merged, or the person says it is in).
  router.post('/:projectId/tickets/:id/record/close', (req: Request, res: Response) => { change(req, res, 'close', (record, at) => closeSpec(record, at)) })
  // PUT /:projectId/tickets/:id/record/rules/:rule { value }: change a rule for this Spec (no value: back to the project's).
  router.put('/:projectId/tickets/:id/record/rules/:rule', (req: Request, res: Response) => {
    change(req, res, 'change a rule of', (record, at) => setRule(record, String(req.params.rule), (req.body as { value?: unknown } | undefined)?.value, at))
  })
}
