// What only the person decides about a Spec, in one gesture: agreeing to its Intent, with its building when they say so,
// taking that back, and sending something of the card to the agent of its mission. Their window, their phone and their own
// assistant say what they had in front (`seen`); the agent of the mission brings the words they wrote instead (`words`).

import type { Request, Response } from 'express'
import { callerOf, changeAuthor, onlyPerson, onlyPersonOrTheirWords } from './caller'
import { agreeByPerson, foreseeAgreement, type AgreeForeseen, type AgreeOutcome } from './modules/harness/runtime/agree-service'
import { agreementsOf } from './modules/harness/runtime/agreements-of-mission'
import { chainOf, chainRecords, chainView, loadChain } from './modules/harness/runtime/chain-service'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { askAgent } from './modules/harness/runtime/intent-reading'
import { shownIntent, summaryOf } from './modules/harness/runtime/intent-shown'
import { keptAgreement } from './modules/harness/runtime/kept-agreements'
import { isUndoable, undoAgreement, undoPlan } from './modules/harness/runtime/undo-service'
import { PERSON } from './modules/specs/domain/spec-history'
import type { Buildable } from './modules/specs/domain/spec-ownership'
import { SPEC_LIMITS, clean, openMarks, refuse, type AgreedNext, type AgreedVia, type SpecRecord } from './modules/specs/domain/spec-record'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { loadSpec, specRules, type SpecChange } from './modules/specs/runtime/spec-records'
import { agreeHostOf, undoPortsOf, type ActingFor } from './person-acts-host'
import { aboutAgreeing, aboutUndoing, missionsOf, theirWords, type TheirWords, type WordsAbout } from './person-words'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { buildEnvOf, repositoriesToShow } from './project-router-tickets-build'
import { announceSpec, requireParsedTicketIdParam, specFailure } from './project-router-tickets-shared'
import { intentReaderDeps } from './intent-reader-deps'
import { checkoutLooks } from './spec-checkout-release'
import { specStateEffects } from './spec-state-effects'

const NEXT: readonly unknown[] = ['live', 'alone', 'save'] satisfies AgreedNext[]
const VIA: Partial<Record<ReturnType<typeof callerOf>['kind'], AgreedVia>> = { window: 'app', phone: 'companion', mcp: 'mcp', agent: 'words' }

export function registerTicketAgreeRoutes({ router, ctx, ticketPath, registry }: ProjectRoutesDeps): void {
  const bodyOf = (req: Request): Record<string, unknown> => req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}
  const missionOf = (req: Request): string | undefined => { const caller = callerOf(req); return caller.kind === 'agent' && caller.mission ? caller.mission : undefined }
  /** Who acts, and where. With their words, it is them. */
  const actingFor = (req: Request): ActingFor => {
    const context = ctx(req)
    return { context, env: buildEnvOf(context, ticketPath(req), registry.desktopDb, specStateEffects(context)), desktopDb: registry.desktopDb, author: missionOf(req) ? PERSON : changeAuthor(req) }
  }
  const wordsIn = (req: Request, { env }: ActingFor, missions: Parameters<typeof theirWords>[4], about: WordsAbout): TheirWords | undefined => callerOf(req).kind === 'agent' ? theirWords(registry.desktopDb, env, req, bodyOf(req).words, missions, about) : undefined
  const view = async ({ context, env }: ActingFor, id: number) => {
    const { record: stored, persisted } = loadSpec(env, id), record = shownIntent(env, stored)
    return { record, persisted, summary: summaryOf(env, record), ...specRules(env, record), ...repositoriesToShow(context.project), ...(await isUndoable(env, record, checkoutLooks(context.agentAudit)) ? { undoable: true } : {}), kept: keptAgreement(env, { spec: id }) }
  }

  const agreeing = async (req: Request, acting: ActingFor, item: Buildable, records: readonly SpecRecord[], missions: Parameters<typeof theirWords>[4]): Promise<{ outcome: AgreeOutcome; words?: TheirWords }> => {
    const { then, seen, decided, engine } = bodyOf(req), words = wordsIn(req, acting, missions, aboutAgreeing(acting.env, records))
    if (!NEXT.includes(then)) refuse('missing-field', 'then is live, alone or save.')
    const last = records.find(({ agreed }) => agreed)?.agreed
    // It is saved with that message already: it does not ask for its building too.
    if (words && last?.then === 'save' && last.said?.messageId === words.said.messageId && then !== 'save') refuse('person-only', 'What they wrote only asked to save it. Ask them whether to build it.')
    const outcome = await agreeByPerson(acting.author, acting.env, item, {
      then: then as AgreedNext, via: VIA[callerOf(req).kind] ?? 'app', later: callerOf(req).kind !== 'window', ...(typeof seen === 'string' && seen ? { seen } : {}), ...(words ? { said: words.said } : {}),
      ...(decided === true ? { decided: true } : {}), ...(engine === undefined ? {} : { engine }),
    }, agreeHostOf(acting, registry, id => loadChain(acting.env, id)))
    return { outcome, ...(words ? { words } : {}) }
  }
  /** What a yes would take with it, for whoever has to ask the person first. */
  const foreseen = (req: Request, item: Buildable): AgreeForeseen => {
    const { then, seen } = req.query, acting = actingFor(req)
    if (!NEXT.includes(then)) refuse('missing-field', 'then is live, alone or save.')
    return foreseeAgreement(acting.env, item, { then: then as AgreedNext, ...(typeof seen === 'string' && seen ? { seen } : {}) }, agreeHostOf(acting, registry, id => loadChain(acting.env, id)))
  }
  const told = ({ outcome: { started, queued, notStarted, kept, took, careful, setAside }, words }: Awaited<ReturnType<typeof agreeing>>) => ({
    ...(started ? { started } : {}), ...(queued ? { queued } : {}), ...(notStarted ? { notStarted } : {}), ...(kept ? { kept } : {}), took, careful, setAside, ...(words ? { message: words.message } : {}),
  })
  /** Only whoever heard them knows which of the Intents of a mission their words are about. */
  const refuseSeveral = (env: BuildEnv, id: number, mission: string): void => {
    const others = listSpecRecords(env.projectHome).filter(record => record.id !== id && record.state === 'intent' && record.conversationId === mission && !chainOf(env, record.id))
    if (others.length) refuse('missing-field', `This mission has ${others.length + 1} Intents nobody agreed to yet: say in spec which one their words are about, and ask them when it is not plain.`, [loadSpec(env, id).record, ...others].map(record => `${record.id}: ${record.title}`))
  }

  // GET /:projectId/conversations/:conversationId/agreements → { yes: [{ spec | chain, title }], undo? }: what the person can
  // be talking about when they agree in a mission, and what they agreed to last there.
  router.get('/:projectId/conversations/:conversationId/agreements', (req: Request, res: Response) => {
    try { res.json(agreementsOf(actingFor(req).env, String(req.params.conversationId))) } catch (error) { specFailure(res, error, 'find what they agree to of') }
  })
  // GET /:projectId/tickets/:id/record/agree?then=&seen= → { version, specs, took, careful, setAside, needs?, unread? }: what
  // their yes would be to and what would go with it. Refused as the yes would be; nothing is done.
  router.get('/:projectId/tickets/:id/record/agree', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try { res.json(foreseen(req, { spec: id })) } catch (error) { specFailure(res, error, 'look at agreeing to') }
  })
  // POST /:projectId/tickets/:id/record/agree { then: live | alone | save, seen, decided?, engine? } | { then, words, named? }:
  // the person agrees to the Intent as it stands: accepted, saved and, with live or alone, started. 409 `to-decide` with
  // `needs` when something has to be decided first (nothing was done; the same again with `decided`), `changed-since` when it
  // is not the one they had in front. `kept`: it is being read, and it goes on by itself once it is.
  router.post('/:projectId/tickets/:id/record/agree', onlyPersonOrTheirWords, async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const acting = actingFor(req), { env } = acting, { record } = loadSpec(env, id), mission = missionOf(req)
      if (mission && record.state === 'intent' && bodyOf(req).named !== true) refuseSeveral(env, id, mission)
      const agreed = await agreeing(req, acting, { spec: id }, [record], missionsOf(env, record)), now = await view(acting, id)
      res.json({ ...now, ...(now.record.agreed ? { agreed: now.record.agreed } : {}), ...told(agreed) })
    } catch (error) { specFailure(res, error, 'agree to') }
  })
  // POST /:projectId/tickets/:id/record/undo {} | { words }: the person takes back what they have just said, while nothing
  // was built: an Intent again, or a saved Spec when only its start came apart from their yes. A yes that waits stops waiting.
  router.post('/:projectId/tickets/:id/record/undo', onlyPersonOrTheirWords, async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const acting = actingFor(req), { env } = acting, { record } = loadSpec(env, id), mission = missionOf(req)
      if (record.state !== 'intent' || keptAgreement(env, { spec: id })) wordsIn(req, acting, missionsOf(env, record), aboutUndoing(env, [record]))
      await undoAgreement(acting.author, env, id, undoPortsOf(acting), mission ? { mission } : {})
      res.json(await view(acting, id))
    } catch (error) { specFailure(res, error, 'undo') }
  })
  // POST /:projectId/tickets/:id/record/ask-agent { mark } | { text, question? | decision? }: the person sends the agent of its
  // mission a mark of the reader to settle, or what they want of the card: of one of its questions, or of a decision.
  router.post('/:projectId/tickets/:id/record/ask-agent', onlyPerson, (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const { context, env } = actingFor(req), { record } = loadSpec(env, id)
      if (record.state !== 'intent') refuse('not-an-intent', 'It is no longer an Intent: ask for a change of it in its mission.')
      const asked = askedOf(record, bodyOf(req))
      const ports = { readerOf: (read: SpecRecord) => intentReaderDeps(registry.desktopDb, context.project, read), onStep: (change: SpecChange) => announceSpec(context, env, change) }
      if (!askAgent(env, id, ports, asked)) refuse('invalid-state', 'The mission it was defined in takes no messages here, so there is no agent to send it to.')
      res.json({ asked: true })
    } catch (error) { specFailure(res, error, 'send to its agent something of') }
  })

  // GET /:projectId/spec-chains/:chainId/agree?then=&seen=: the same of a whole plan.
  router.get('/:projectId/spec-chains/:chainId/agree', (req: Request, res: Response) => {
    try { res.json(foreseen(req, { chain: String(req.params.chainId) })) } catch (error) { specFailure(res, error, 'look at agreeing to') }
  })
  // POST /:projectId/spec-chains/:chainId/agree { then: alone | save, seen, decided?, engine? } | { then, words }: the same for
  // all the Intents of a plan at once, which is then launched. All of them are saved, or none.
  router.post('/:projectId/spec-chains/:chainId/agree', onlyPersonOrTheirWords, async (req: Request, res: Response) => {
    try {
      const acting = actingFor(req), { env } = acting, id = String(req.params.chainId), chain = loadChain(env, id)
      const agreed = await agreeing(req, acting, { chain: id }, chainRecords(env, chain).map(({ record }) => record), [chain.conversationId])
      res.json({ chain: chainView(env, loadChain(env, id)), ...told(agreed) })
    } catch (error) { specFailure(res, error, 'agree to') }
  })
  // POST /:projectId/spec-chains/:chainId/undo {} | { words }: the whole plan as it was before they agreed to it, or before it
  // was launched when that came apart. Refused, and nothing changes, when one of its steps has work already.
  router.post('/:projectId/spec-chains/:chainId/undo', onlyPersonOrTheirWords, async (req: Request, res: Response) => {
    try {
      const acting = actingFor(req), { env } = acting, id = String(req.params.chainId), chain = loadChain(env, id), records = chainRecords(env, chain).map(({ record }) => record), mission = missionOf(req)
      if (keptAgreement(env, { chain: id }) || records.some(({ state }) => state !== 'intent')) wordsIn(req, acting, [chain.conversationId], aboutUndoing(env, records))
      const undone = await undoPlan(acting.author, env, id, undoPortsOf(acting), mission ? { mission } : {})
      res.json({ chain: chainView(env, undone.chain) })
    } catch (error) { specFailure(res, error, 'undo') }
  })
}

/** What they want of its agent: a mark to settle, or words of theirs, about one part of the card when they say which. */
function askedOf(record: SpecRecord, { mark, text, question, decision, asked }: Record<string, unknown>): { mark?: string; text?: string } {
  if (mark !== undefined) {
    if (!openMarks(record).some(({ id }) => id === mark)) refuse('changed-since', 'That mark is not there any more.')
    return { mark: mark as string }
  }
  const about = question === undefined ? decision === undefined ? '' : record.decisions.find(({ id }) => id === decision)?.text : record.openQuestions[question as number]?.question
  if (about === undefined || (asked !== undefined && question !== undefined && asked !== about)) refuse('changed-since', 'What they ask about is not there any more.')
  const wants = clean(text ?? '', SPEC_LIMITS.text, 'What they ask for')
  if (!wants && !about) refuse('missing-field', 'Say what to ask its agent for: { mark } or { text }, with question or decision when it is about one.')
  return { text: about ? `About "${about}": ${wants || 'they leave it to you to settle.'}` : wants }
}
