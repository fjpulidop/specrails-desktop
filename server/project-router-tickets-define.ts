// Defining a Spec over HTTP: the Intent that the agent of a mission or a client presents, having it read, saving it and
// Auto Check. Reading one outlives the request that asked for it: what is needed later is taken from it at once.

import type { Request, Response } from 'express'
import { attachmentManager } from './attachment-manager'
import { projectBases, whoLooks } from './build-base'
import { callerOf, changeAuthor } from './caller'
import { intentReaderDeps } from './intent-reader-deps'
import { listAgentMessages } from './modules/agents/runtime/agent-store'
import { cardNamed } from './modules/harness/domain/intent-input'
import { chainView } from './modules/harness/runtime/chain-service'
import { presentByAgent, type DefiningPorts, type PresentedFrom } from './modules/harness/runtime/define-service'
import { refuseDuringAutoCheck, startAutoCheck, stopAutoCheck } from './modules/harness/runtime/auto-check-service'
import { readNow, saveIntent, type ReadingPorts } from './modules/harness/runtime/intent-reading'
import { missionOf, presentIntent, standingOf, type IntentStanding, type Presented } from './modules/harness/runtime/intent-service'
import { sketchOf } from './modules/harness/runtime/intent-sketch'
import { presentPlanStep } from './modules/harness/runtime/plan-service'
import { onlyAsks } from './modules/missions/domain/person-yes'
import { answersFrom, personSaid, wholeMessage } from './modules/missions/runtime/person-messages'
import type { DefineInput } from './modules/specs/domain/intent-card'
import type { SpecChain } from './modules/specs/domain/spec-chain'
import type { Said, SpecRecord } from './modules/specs/domain/spec-record'
import { arrivalOf } from './modules/specs/runtime/spec-record-store'
import { loadSpec, type SpecChange, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import { typedOnCard } from './person-words'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { getProjectRepositories } from './project-repositories'
import { buildEnvOf, whyNotBuildable } from './project-router-tickets-build'
import { announceSpec, requireParsedTicketIdParam, specFailure as fail } from './project-router-tickets-shared'
import { specStateEffects } from './spec-state-effects'
import type { LocalTicket, SpecChainUpdatedMessage, TicketCreatedMessage } from './types'

/** What it shares with the other routes of a Spec's record. */
export interface RecordRoutes {
  envOf: (req: Request) => SpecRecordsEnv
  view: (req: Request, stored: SpecRecord, persisted: boolean) => object
}

/** Who reads the Intents of a project, and telling its windows of every change on the way. */
export function readingPortsOf({ ctx, registry }: ProjectRoutesDeps, req: Request, env: SpecRecordsEnv): ReadingPorts {
  const context = ctx(req)
  return { readerOf: record => intentReaderDeps(registry.desktopDb, context.project, record), onStep: change => announceSpec(context, env, change) }
}

export function registerDefiningRoutes(deps: ProjectRoutesDeps, { envOf, view }: RecordRoutes): void {
  const { router, ctx, ticketPath, registry } = deps
  const standing = (req: Request, { record, missing, marks, read, usage }: IntentStanding) => ({ ...view(req, record, true), missing, marks, read, ...(usage ? { usage } : {}) })
  /** The person's words that a call of their mission's agent brings, when they wrote them after an Intent was last put in front of them, or on its card, and which Intents are not of that mission. */
  const wordsIn = (req: Request, words: unknown): Pick<PresentedFrom, 'said' | 'isOutside'> => {
    const caller = callerOf(req), mission = caller.kind === 'agent' ? caller.mission : null, env = envOf(req)
    const isOutside = (record: SpecRecord): boolean => !mission || (missionOf(env, record) ?? mission) !== mission
    if (typeof words !== 'string' || !words.trim() || !mission) return { isOutside }
    return { isOutside, said: (record): Said | null => {
      const arrived = arrivalOf(env.projectHome, record.id), since = Math.max(answersFrom(record.wordedAt!), arrived ? Date.parse(arrived) : 0)
      const said = personSaid(registry.desktopDb, mission, since, words)
      // A question asks for no change: what is written after it is the agent's own.
      return said ? onlyAsks(wholeMessage(registry.desktopDb, said)) ? null : said : typedOnCard(env, record, words)
    } }
  }
  const picturesOf = (conversationId: string | undefined): NonNullable<SpecRecord['pictures']> => conversationId === undefined ? [] : [...new Set(listAgentMessages(registry.desktopDb, conversationId).flatMap(message => message.role === 'user' ? message.attachment_ids : []))].flatMap(id => {
    const file = attachmentManager.getAgentMeta(conversationId, id)
    return file?.mimeType.startsWith('image/') ? [{ id, name: file.filename }] : []
  })

  // POST /:projectId/spec-intents { conversationId?, by?, spec?, step?, steps?, plan?, words?, ...the Intent }: present the Intent a
  // conversation is defining. The first call opens its card on the board; later ones correct the same Intent. `step` (from 1)
  // makes it one step of the conversation's plan, several Intents built in order, each a card of its own; `steps` brings
  // several of them at once, and `plan` names that plan. What an agent presents (`by: 'agent'`) is read before it answers.
  router.post('/:projectId/spec-intents', async (req: Request, res: Response) => {
    // `check` asked for the reading when it was a step of its own.
    const { conversationId: named, by, spec, step, steps, plan, words, check: _check, ...input } = (req.body ?? {}) as Record<string, unknown>
    try {
      const context = ctx(req), { broadcast, ticketWatcher, project } = context, timestamp = (): string => new Date().toISOString()
      const env = buildEnvOf(context, ticketPath(req), registry.desktopDb, specStateEffects(context)), author = changeAuthor(req), conversationId = typeof named === 'string' && named ? named : undefined
      const onStored = (change: SpecChange, created: boolean): void => {
        if (created) {
          ticketWatcher.notifyDesktopWrite(change.revision)
          broadcast({ type: 'ticket_created', ticket: change.ticket as unknown as LocalTicket, projectId: project.id, timestamp: timestamp() } satisfies TicketCreatedMessage)
        }
        announceSpec(context, env, { ...change, cardChanged: !created && change.cardChanged })
      }
      const onPlan = (chain: SpecChain): void => { broadcast({ type: 'spec_chain_updated', projectId: project.id, chainId: chain.id, chain: chainView(env, chain), timestamp: timestamp() } satisfies SpecChainUpdatedMessage) }

      if (by === 'agent') {
        const ports: DefiningPorts = { ...readingPortsOf(deps, req, env), onStored, onPlan }
        const { records, intents, refused, chain, rest } = await presentByAgent(author, env, { ...(conversationId ? { conversationId } : {}), spec, intent: input as DefineInput, ...(step === undefined ? {} : { step }), ...(steps === undefined ? {} : { steps }), ...(plan === undefined ? {} : { plan }) }, { repositories: getProjectRepositories(project), gaps: () => projectBases(context).gaps({ by: whoLooks(req) }), pictures: picturesOf(conversationId), ...wordsIn(req, words) }, ports)
        if (!records.length) { res.status(409).json({ error: 'missing-field', detail: refused.map(({ reason }) => reason).join(' ') || 'There is no step in it.' }); return }
        const notBuildable = await whyNotBuildable(project, records[0]!)
        res.status(intents[0]!.created ? 201 : 200).json({ ...standing(req, standingOf(env, records[0]!)), created: intents[0]!.created, intents, refused, ...(rest ? { rest } : {}), ...(chain ? { plan: chainView(env, chain) } : {}), ...(notBuildable ? { notBuildable } : {}) })
        return
      }
      if ((step !== undefined || plan !== undefined) && !conversationId) { res.status(409).json({ error: 'missing-field', detail: 'A plan belongs to a conversation: step and plan need conversationId.' }); return }
      const presented: Presented & { chain?: SpecChain; chainChanged?: boolean } = step !== undefined || plan !== undefined ? presentPlanStep(author, env, conversationId!, step ?? 1, input as DefineInput, 'person', plan) : presentIntent(author, env, { ...(conversationId ? { conversationId } : {}), id: cardNamed(spec) }, input as DefineInput, 'person')
      const change = presented.change!, { chain } = presented
      if (!presented.created) void stopAutoCheck(env, change.record.id, 'edited')
      onStored(change, presented.created)
      if (chain && presented.chainChanged) onPlan(chain)
      res.status(presented.created ? 201 : 200).json({ ...standing(req, presented), created: presented.created, ...(chain ? { plan: chainView(env, chain) } : {}) })
    } catch (error) { fail(res, error, 'present') }
  })
  // GET /:projectId/tickets/:id/record/sketch: the page that shows how it will look. As text, for whoever asks to put it in a
  // closed frame: it is never served as a page of this address.
  router.get('/:projectId/tickets/:id/record/sketch', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), sketch = sketchOf(env.projectHome, loadSpec(env, id).record)
      if (!sketch) { res.status(404).json({ error: 'no-sketch', detail: 'This Spec has no sketch here.' }); return }
      res.json(sketch)
    } catch (error) { fail(res, error, 'show the sketch of') }
  })
  // POST /:projectId/tickets/:id/record/check: have what nobody read yet read now, and close its reading.
  router.post('/:projectId/tickets/:id/record/check', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), { readerOf, onStep } = readingPortsOf(deps, req, env)
      refuseDuringAutoCheck(env, id)
      res.json(standing(req, await readNow(env, id, readerOf(loadSpec(env, id).record), onStep)))
    } catch (error) { fail(res, error, 'check') }
  })
  // POST /:projectId/tickets/:id/record/save: the person saves the Intent as a Spec. What was not read yet is read first.
  router.post('/:projectId/tickets/:id/record/save', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), { readerOf, onStep } = readingPortsOf(deps, req, env)
      refuseDuringAutoCheck(env, id)
      const outcome = await saveIntent(changeAuthor(req), env, id, readerOf(loadSpec(env, id).record), onStep)
      onStep(outcome.change!)
      res.json({ ...standing(req, outcome), saved: true })
    } catch (error) { fail(res, error, 'save') }
  })
  // POST /:projectId/tickets/:id/record/auto-check: the person has the readings settled for them, up to the save. It answers at
  // once and goes on here; `record.autoCheck` says which reading it is on, and each step is told by `spec_record_updated`.
  router.post('/:projectId/tickets/:id/record/auto-check', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), { readerOf, onStep } = readingPortsOf(deps, req, env)
      res.status(202).json(view(req, startAutoCheck(changeAuthor(req), env, id, readerOf(loadSpec(env, id).record), onStep).record, true))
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
}
