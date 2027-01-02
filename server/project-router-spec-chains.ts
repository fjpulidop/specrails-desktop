// Chains of Specs: several saved Specs in order, launched at once and built one after
// another in one checkout, ending in one pull request. These routes are the person's:
// putting a chain together, launching it, holding it, dissolving it and merging what it delivered. Starting each
// Spec when its turn comes is the supervisor's (modules/harness/runtime/chain-build.ts).
//
// Answers: 200/201 done; 404 no such chain or Spec; 409 refused, with the reason.

import type { Request, Response } from 'express'
import { SpecChainError, type SpecChain } from './modules/specs/domain/spec-chain'
import { SpecRecordError } from './modules/specs/domain/spec-record'
import { SpecNotFoundError, type SpecChange } from './modules/specs/runtime/spec-records'
import { summaryOf } from './modules/harness/runtime/intent-shown'
import { chainOfConversation, chainView, chainViews, createChain, discardChain, dissolveChain, holdChainByPerson, launchChainByPerson, loadChain, updateChain } from './modules/harness/runtime/chain-service'
import { startPlanAutoCheck, stopPlanAutoCheck } from './modules/harness/runtime/plan-auto-check-service'
import { intentReaderDeps } from './intent-reader-deps'
import { commandsToAccept } from './modules/harness/runtime/launch-commands'
import { withTurn } from './modules/harness/runtime/start-build'
import { acceptShownCommands, answerMerge, envOfRequest, mergePortsFor } from './project-router-tickets-build'
import { stopFirst } from './project-router-tickets-shared'
import { chainMergeView, mergeChain, openChainPullRequest, resolveChain } from './modules/harness/runtime/spec-merge'
import { DEFAULT_WAIT_MS, chainJobs, startOrJoin } from './modules/harness/runtime/running-jobs'
import type { LocalTicket, SpecChainUpdatedMessage, SpecRecordUpdatedMessage, TicketUpdatedMessage } from './types'
import { bodyOf, type ProjectRoutesDeps } from './project-router-helpers'
import { changeAuthor, onlyPersonHere } from './caller'

export function registerSpecChainRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, registry } = deps
  const envOf = (req: Request) => envOfRequest(deps, req)
  const fail = (res: Response, error: unknown, what: string): void => {
    if (error instanceof SpecNotFoundError) { res.status(404).json({ error: 'spec_not_found' }); return }
    if (error instanceof SpecChainError || error instanceof SpecRecordError) { res.status(error.code.startsWith('unknown') ? 404 : 409).json({ error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}) }); return }
    console.error(`[project-router] spec chain ${what} error:`, error)
    res.status(500).json({ error: `Failed to ${what} the chain` })
  }
  /** Tells whoever shows chains that this one changed; `gone` when it was dissolved. */
  const announce = (req: Request, chain: SpecChain, gone = false): void => {
    const { broadcast, project } = ctx(req)
    const message: SpecChainUpdatedMessage = { type: 'spec_chain_updated', projectId: project.id, chainId: chain.id, chain: gone ? null : chainView(envOf(req), chain), timestamp: new Date().toISOString() }
    broadcast(message)
  }
  const announceSpec = (req: Request, change: SpecChange): void => {
    const { broadcast, ticketWatcher, project } = ctx(req)
    const timestamp = new Date().toISOString()
    if (change.cardChanged) {
      ticketWatcher.notifyDesktopWrite(change.revision)
      const card: TicketUpdatedMessage = { type: 'ticket_updated', ticket: change.ticket as unknown as LocalTicket, projectId: project.id, timestamp }
      broadcast(card)
    }
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: change.record.id, summary: summaryOf(envOf(req), change.record), timestamp }
    broadcast(message)
  }
  const chainId = (req: Request): string => String(req.params.chainId)

  // GET /:projectId/spec-chains: every chain of the project, with each of its Specs and how far it is.
  router.get('/:projectId/spec-chains', (req: Request, res: Response) => {
    try { res.json({ chains: chainViews(envOf(req)) }) } catch (error) { fail(res, error, 'list') }
  })
  // GET /:projectId/conversations/:conversationId/plan: the chain a conversation planned, or null.
  router.get('/:projectId/conversations/:conversationId/plan', (req: Request, res: Response) => {
    try {
      const env = envOf(req), chain = chainOfConversation(env, String(req.params.conversationId))
      res.json({ chain: chain ? chainView(env, chain) : null })
    } catch (error) { fail(res, error, 'read') }
  })
  // GET /:projectId/spec-chains/:chainId
  router.get('/:projectId/spec-chains/:chainId', (req: Request, res: Response) => {
    try { const env = envOf(req); res.json({ chain: chainView(env, loadChain(env, chainId(req))) }) } catch (error) { fail(res, error, 'read') }
  })
  // POST /:projectId/spec-chains { name, specs: [id…], conversationId?, engine?: { provider, model?, effort? } }
  router.post('/:projectId/spec-chains', (req: Request, res: Response) => {
    try {
      const input = bodyOf(req)
      const chain = createChain(envOf(req), { name: input.name, specs: input.specs, engine: input.engine, ...(typeof input.conversationId === 'string' && input.conversationId ? { conversationId: input.conversationId } : {}) })
      announce(req, chain)
      res.status(201).json({ chain: chainView(envOf(req), chain) })
    } catch (error) { fail(res, error, 'create') }
  })
  // PUT /:projectId/spec-chains/:chainId { name?, specs?, engine? }: only what is sent changes. `specs` is the whole order.
  router.put('/:projectId/spec-chains/:chainId', (req: Request, res: Response) => {
    try {
      const input = bodyOf(req)
      const chain = updateChain(envOf(req), chainId(req), { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.specs !== undefined ? { specs: input.specs } : {}), ...(input.engine !== undefined ? { engine: input.engine } : {}) })
      announce(req, chain)
      res.json({ chain: chainView(envOf(req), chain) })
    } catch (error) { fail(res, error, 'change') }
  })
  // GET /:projectId/spec-chains/:chainId/commands: what building it here would run that was written elsewhere and is not accepted on this computer.
  router.get('/:projectId/spec-chains/:chainId/commands', (req: Request, res: Response) => {
    try { res.json({ commands: commandsToAccept(envOf(req), { chain: chainId(req) }) }) } catch (error) { fail(res, error, 'read the commands of') }
  })
  // POST /:projectId/spec-chains/:chainId/commands/accept { commands: [hash…] }: the person accepts the ones they were shown. It answers with what is left.
  router.post('/:projectId/spec-chains/:chainId/commands/accept', onlyPersonHere, (req: Request, res: Response) => {
    try { res.json({ commands: acceptShownCommands(ctx(req), envOf(req), { chain: chainId(req) }, req.body) }) } catch (error) { fail(res, error, 'accept the commands of') }
  })
  // POST /:projectId/spec-chains/:chainId/launch { rules?: { <rule>: value }, engine? }: from here on each Spec starts when
  // the one before it has finished. `rules` are set on every Spec that has not started.
  router.post('/:projectId/spec-chains/:chainId/launch', async (req: Request, res: Response) => {
    // Its Specs are built with nobody present: a chain is not launched while a spending limit is used up.
    const spent = ctx(req).dailyBudgetRejection?.()
    if (spent) { res.status(409).json(spent); return }
    try {
      const input = bodyOf(req)
      const rules = input.rules && typeof input.rules === 'object' && !Array.isArray(input.rules) ? input.rules as Record<string, unknown> : undefined
      const env = envOf(req), id = chainId(req)
      loadChain(env, id)
      const author = changeAuthor(req), launched = await withTurn(env, { chain: id }, () => {
        const { state } = loadChain(env, id)
        if (author.via === 'schedule' && (state === 'running' || state === 'done')) throw new SpecRecordError('invalid-state', `The chain is ${state}.`)
        return launchChainByPerson(author, env, id, { ...(rules ? { rules } : {}), ...(input.engine !== undefined ? { engine: input.engine } : {}) })
      })
      for (const change of launched.changes) announceSpec(req, change)
      announce(req, launched.chain)
      res.json({ chain: chainView(env, launched.chain) })
    } catch (error) { fail(res, error, 'launch') }
  })
  // POST /:projectId/spec-chains/:chainId/auto-check: the person has every Intent of the plan settled and saved for them, one
  // after another. It answers at once and goes on here; `chain.autoCheck` says which one it is on. It never launches the chain.
  router.post('/:projectId/spec-chains/:chainId/auto-check', (req: Request, res: Response) => {
    // It reads many Intents with nobody present: not while a spending limit is used up.
    const spent = ctx(req).dailyBudgetRejection?.()
    if (spent) { res.status(409).json(spent); return }
    try {
      const env = envOf(req)
      const { chain } = startPlanAutoCheck(env, chainId(req), { readerOf: record => intentReaderDeps(registry.desktopDb, ctx(req).project, record), onStep: change => announceSpec(req, change), onMove: moved => announce(req, moved) })
      res.status(202).json({ chain: chainView(env, chain) })
    } catch (error) { fail(res, error, 'auto-check') }
  })
  // POST /:projectId/spec-chains/:chainId/auto-check/stop: the person stops it. What it saved or settled stays.
  router.post('/:projectId/spec-chains/:chainId/auto-check/stop', async (req: Request, res: Response) => {
    try { const env = envOf(req); res.json({ chain: chainView(env, await stopPlanAutoCheck(env, chainId(req))) }) } catch (error) { fail(res, error, 'stop the auto-check of') }
  })
  // POST /:projectId/spec-chains/:chainId/hold: no further Spec starts until it is launched again.
  // GET /:projectId/spec-chains/:chainId/merge: once every Spec of it finished, whether what they delivered can be merged now.
  router.get('/:projectId/spec-chains/:chainId/merge', async (req: Request, res: Response) => {
    try { res.json({ merge: await chainMergeView(envOf(req), chainId(req), mergePortsFor(ctx(req).project, registry.desktopDb)) }) } catch (error) { fail(res, error, 'read the merge of') }
  })
  // POST /:projectId/spec-chains/:chainId/merge: the person merges it; its Specs are closed.
  router.post('/:projectId/spec-chains/:chainId/merge', async (req: Request, res: Response) => {
    try {
      const env = envOf(req), id = chainId(req), ports = mergePortsFor(ctx(req).project, registry.desktopDb)
      const wait = bodyOf(req).waitMs
      const answer = await startOrJoin(`${chainJobs(ctx(req).project.id, id)}merge`, () => mergeChain(env, id, ports), typeof wait === 'number' && Number.isFinite(wait) && wait >= 0 ? wait : DEFAULT_WAIT_MS)
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs }); return }
      answerMerge(res, answer.value, change => announceSpec(req, change))
      announce(req, loadChain(env, id))
    } catch (error) { fail(res, error, 'merge') }
  })
  // POST /:projectId/spec-chains/:chainId/pull-request: the pull request its Specs share is opened, when it could not be.
  router.post('/:projectId/spec-chains/:chainId/pull-request', async (req: Request, res: Response) => {
    try {
      const env = envOf(req), id = chainId(req), ports = mergePortsFor(ctx(req).project, registry.desktopDb)
      const wait = bodyOf(req).waitMs
      const answer = await startOrJoin(`${chainJobs(ctx(req).project.id, id)}pull-request`, () => openChainPullRequest(env, id, ports), typeof wait === 'number' && Number.isFinite(wait) && wait >= 0 ? wait : DEFAULT_WAIT_MS)
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs }); return }
      for (const change of answer.value.changes) announceSpec(req, change)
      res.json({ merge: answer.value.view })
    } catch (error) { fail(res, error, 'open the pull request of') }
  })
  // POST /:projectId/spec-chains/:chainId/resolve: the agent of the Spec that delivered last puts the shared pull request right.
  router.post('/:projectId/spec-chains/:chainId/resolve', async (req: Request, res: Response) => {
    try {
      const env = envOf(req), id = chainId(req)
      const merge = await resolveChain(env, ctx(req).project.id, id, mergePortsFor(ctx(req).project, registry.desktopDb))
      announce(req, loadChain(env, id))
      res.json({ merge })
    } catch (error) { fail(res, error, 'resolve') }
  })
  router.post('/:projectId/spec-chains/:chainId/hold', (req: Request, res: Response) => {
    try { const chain = holdChainByPerson(envOf(req), chainId(req)); announce(req, chain); res.json({ chain: chainView(envOf(req), chain) }) } catch (error) { fail(res, error, 'hold') }
  })
  // POST /:projectId/spec-chains/:chainId/discard: the person gives the chain up; its Specs not closed are discarded and the chain is forgotten.
  router.post('/:projectId/spec-chains/:chainId/discard', (req: Request, res: Response) => {
    try {
      const env = envOf(req), author = changeAuthor(req)
      const { chain, changes } = discardChain(author, env, chainId(req), spec => { stopFirst(ctx(req), env, author, spec) })
      for (const change of changes) announceSpec(req, change)
      announce(req, chain, true)
      res.json({ discarded: changes.map(change => change.record.id) })
    } catch (error) { fail(res, error, 'discard') }
  })
  // DELETE /:projectId/spec-chains/:chainId: the chain is forgotten; its Specs stay as they are.
  router.delete('/:projectId/spec-chains/:chainId', (req: Request, res: Response) => {
    try { const chain = dissolveChain(envOf(req), chainId(req)); announce(req, chain, true); res.json({ dissolved: true }) } catch (error) { fail(res, error, 'dissolve') }
  })
}
