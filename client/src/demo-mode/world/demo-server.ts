/**
 * The demo's server: the answers the app's Spec, mission and board calls get in a scene.
 *
 * It is asked before the static fixtures (`demo-api.ts`). A path it does not know is left to
 * them; a change the Spec rules refuse is answered with the same body the real routes give.
 */
import { SpecChainError } from '../../../../server/modules/specs/domain/spec-chain'
import { archivedSpec, isRailOver, newestFirst } from '../../../../server/modules/specs/domain/rail-archive'
import type { AgentConversation, AgentMessage } from '../../features/missions/lib/agent-api'
import { takesWhatIsAdded } from '../../features/missions/lib/mission-input'
import { PROVIDER_MODELS } from '../../features/providers/lib/provider-models'
import type { LocalTicket } from '../../types'
import { carefulOf, unanswered } from '../../../../server/modules/specs/domain/intent-card'
import { amend, boardStatus, closeSpec, discardSpec, decideAmendment, followCardMove, intentFromLegacy, restoreSpec, saveSpec, setRepositories, setRule, SpecRecordError, type AgreedNext, type BoardStatus, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { workspaceReadyNote } from '../../../../server/modules/workspace-setup/application'
import { agentSession } from './agent-session'
import { appRoutes, appWorld } from './app-world'
import { codeRoutes } from './code-world'
import { computerRoutes, computerWorld } from './computer-world'
import { historyWorld } from './history-world'
import { inboxNow } from './inbox-world'
import { intentWorld } from './intent-world'
import { broadcast } from './live'
import { jiraWorld } from './jira-world'
import { missionWorld, type TurnStage } from './mission-world'
import { onlyAnExample } from './not-in-the-demo'
import { DEMO_PROJECT, demoSpecRules } from './project'
import { buildWorld, deliver, DemoRefusal, RAIL_CAPACITY } from './build-world'
import { chainWorld } from './chain-world'
import { cloudRoutes } from './cloud-routes'
import { refuseIfElsewhere } from './cloud-turns'
import { cloudWorld } from './cloud-world'
import { computers } from './computers'
import { pluginsWorld } from './plugins-world'
import { projectWorld } from './project-world'
import type { Scene } from './scene'
import { serverCodeRoutes } from './server-code'
import { settingsRoutes, settingsWorld } from './settings-world'
import { cardOf } from './spec-seeds'
import { spendingFile } from './spending-export'
import { spendingWorld, spentOn, tokensWorth, type SpendingSeed } from './spending-world'
import { terminalRoutes, terminalWorld } from './terminal-world'
import { ticketList } from './ticket-list'
import { intentActions, recordView, specWorld, standingView, summarize } from './spec-world'

export interface DemoAnswer { status: number; body: unknown }
type Body = Record<string, unknown>
type Handler = (params: string[], body: Body, query: URLSearchParams) => unknown | Promise<unknown>
export type Route = [method: string, path: string, handler: Handler]

let scene: Scene | undefined
/** The cards in "Recently deleted", and since when. */
const deleted = new Map<number, string>()
/** What each mission changed of when its agent is reminded of its plan. */
const reminders = new Map<string, Body>()
let watching: (() => void) | undefined

const missing = (what: string): never => { throw new DemoRefusal(what, `${what} not found`, 404) }
const specOf = (id: string): SpecRecord => specWorld.get(Number(id)) ?? missing('spec_not_found')
const state = (record: SpecRecord) => ({ ...standingView(record, buildWorld.facts(record), buildWorld.standing(record)), ...(intentWorld.undoable(record) ? { undoable: true } : {}) })
/** A checker takes a moment: the app shows its own progress meanwhile. */
const thinking = (ms: number): Promise<void> => new Promise(resolve => { window.setTimeout(resolve, scenePace * ms) })
/** What the person asked for, once it has taken its time: it is still theirs. */
const soon = async <Result>(ms: number, act: () => Result): Promise<Result> => { await thinking(ms); return historyWorld.asPerson(act) }
let scenePace = 1
let asked = false

/** What a mission has consumed: plausible for its length, and it grows as the agent works. */
function usageOf(conversationId: string) {
  const { provider = 'claude', model: chosen } = missionWorld.get(conversationId) ?? {}, model = chosen ?? PROVIDER_MODELS[provider]?.[0]?.value ?? ''
  // Until the person asks for something nobody has worked: the words a mission opens with are the app's own.
  const rows = missionWorld.messages(conversationId), first = rows.findIndex(({ role }) => role === 'user')
  // An answer is many messages: the ones of a turn count once.
  const spoken = first < 0 ? 0 : new Set(rows.slice(first).filter(({ role }) => role === 'assistant').map(({ id, core_turn_id }) => core_turn_id ?? id)).size
  const record = specWorld.ofConversation(conversationId), build = record ? buildWorld.facts(record).usage : undefined
  const costUsd = Math.round((spoken * 0.09 + missionWorld.work(conversationId) * 0.03 + (build?.spentUsd ?? 0)) * 100) / 100
  const { tokens_in, tokens_out, tokens_cache_read, tokens_cache_create } = tokensWorth(costUsd, { provider, model })
  const tokens = { inputTokens: provider === 'codex' ? tokens_in! - tokens_cache_read! : tokens_in!, cacheReadTokens: tokens_cache_read!, cacheWriteTokens: tokens_cache_create!, outputTokens: tokens_out! }
  const processedTokens = tokens.inputTokens + tokens.cacheWriteTokens + tokens.outputTokens
  const windowTokens = 200_000, usedTokens = Math.min(windowTokens * 0.7, 18_000 + Math.round(costUsd * 38_000))
  const context = { usedTokens, windowTokens, percent: Math.round(usedTokens / windowTokens * 100), level: 'normal', model }
  return {
    conversationId, flowId: null, measuredAt: new Date().toISOString(),
    totals: { tokens, processedTokens, allTokens: processedTokens + tokens.cacheReadTokens, costUsd, costEstimated: false, unpricedTurns: 0 },
    mainContext: costUsd ? context : null, mainContextAgent: 'main',
    agents: costUsd ? [{ id: 'main', role: 'main', coreSessionId: null, parentId: null, flowId: null, description: null, agentType: null, planStep: null, provider, model, state: missionWorld.busy(conversationId) ? 'running' : 'idle',
      tokens, processedTokens, itemized: 'full', costUsd, costEstimated: false, context, toolUses: null, durationMs: null, startedAt: null }] : [],
    counts: { subagents: 0, running: 0, listed: costUsd ? 1 : 0 }, coverage: { tokens: 'complete', notes: [] }, billing: [{ provider, billing: 'plan', plan: null }], headline: 'tokens',
  }
}

/** A mission that a scene has only for the list: what was asked, and that there is nothing more in it. */
function example({ id, title, created_at }: AgentConversation): AgentMessage[] {
  const row = (role: 'user' | 'assistant', content: string): AgentMessage => ({ id: `${id}-${role}`, conversation_id: id, role, content, created_at, ...(role === 'user' ? { delivery_status: 'delivered' as const } : {}) })
  return title ? [row('user', title), row('assistant', onlyAnExample())] : []
}

/** The scene's cards, as the board shows them now: their column follows the state of their Spec. */
const tickets = () => allTickets().filter(({ id }) => !deleted.has(id))
const allTickets = () => (scene?.tickets ?? []).map(ticket => {
  const record = specWorld.get(ticket.id)
  const card = jiraWorld.follow(ticket)
  return record && specWorld.persisted(ticket.id) ? { ...card, title: record.title, status: boardStatus(record.state), updated_at: record.updatedAt } : card
})
const inProject = (projectId: string) => ({ id }: { id: number }): boolean => projectWorld.homeOf(id) === projectId

/** Cards that arrive from outside: the board learns of each one. */
function receive(projectId: string, cards: LocalTicket[]): void {
  scene = { ...scene!, tickets: [...scene!.tickets, ...cards] }
  for (const card of cards) {
    projectWorld.settle(card.id, projectId)
    specWorld.addCard(intentFromLegacy(card.id, card.created_at, { title: card.title, description: card.description, repositoryIds: card.repositoryIds }))
    broadcast({ type: 'ticket_created', projectId, ticket: card })
  }
}
/** A new Intent: a card appears in the project of its mission, and the panel in the mission. `home`: the project of one without a mission. */
function write(record: SpecRecord, home?: string): void {
  const projectId = record.conversationId ? missionWorld.get(record.conversationId)?.pinned_project_id : home
  if (projectId) projectWorld.settle(record.id, projectId)
  const card = cardOf(record, { status: 'draft', repositoryIds: record.repositoryIds })
  scene = { ...scene!, tickets: [...scene!.tickets, card] }
  specWorld.add(record)
  broadcast({ type: 'ticket_created', projectId: projectWorld.homeOf(record.id), ticket: card })
}
/** The agent presents an Intent: it is read at once, and the agent goes on when that is over. */
async function define(record: SpecRecord): Promise<void> {
  write(record)
  await intentWorld.read(record.id)
}
/** The agent of a mission hears the person. With a live build that is not ready it goes on; whatever else they say, the scene answers. */
async function answerPerson(conversationId: string, text: string, stage: TurnStage): Promise<void> {
  const { reply } = scene!, built = specWorld.ofConversation(conversationId)
  const answer = async (): Promise<void> => { if (typeof reply === 'string') await stage.say(reply); else await reply({ conversation: missionWorld.get(conversationId)!, text, stage, define }) }
  if (!built || !await buildWorld.goOn(built.id, text, stage, answer)) await answer()
}
function planReminder(conversationId: string) {
  const defaults = { planNudge: true, planStaleMinutes: 10 }, overrides = reminders.get(conversationId) ?? {}
  return { planReminder: { settings: { ...defaults, ...overrides }, overrides, defaults } }
}
/** What a mission may change of itself, from the names the API gives them. */
const missionPatch = (body: Body) => ({
  ...('title' in body ? { title: body.title as string | null } : {}), ...('favorite' in body ? { favorite: body.favorite === true } : {}), ...('model' in body ? { model: body.model as string | null } : {}),
  ...(typeof body.provider === 'string' ? { provider: body.provider } : {}), ...('pinnedProjectId' in body ? { pinned_project_id: body.pinnedProjectId as string | null } : {}), ...('reasoningEffort' in body ? { reasoning_effort: body.reasoningEffort as string | null } : {}),
})
/** Where the words looked for are in a text, with some of what is around them. */
function snippetOf(text: string, wanted: string) {
  const at = text.toLowerCase().indexOf(wanted), from = Math.max(0, at - 40), lead = from ? '…' : '', start = lead.length + at - from
  return at < 0 ? null : { text: `${lead}${text.slice(from, at + wanted.length + 80)}`, ranges: [[start, start + wanted.length]] }
}
/** The cards that `text` names, by their number, their title or what they say. */
function searchSpecs(list: LocalTicket[], text: string) {
  const wanted = text.trim().replace(/^#/, '').toLowerCase()
  return !wanted ? [] : list.flatMap(({ id, title, status, description }) => {
    const byNumber = String(id) === wanted, inTitle = snippetOf(title, wanted), snippet = byNumber ? null : inTitle ?? snippetOf(description, wanted)
    return byNumber || snippet ? [{ id, title, status, field: byNumber ? 'id' : inTitle ? 'title' : 'description', snippet }] : []
  })
}
/** The missions whose title or words contain `text`, title matches first. */
function search(text: string) {
  const wanted = text.trim().toLowerCase(), all = missionWorld.list()
  const inTitle = all.filter(({ title }) => title?.toLowerCase().includes(wanted))
  const inWords = all.filter(item => !inTitle.includes(item)).flatMap(conversation => {
    const row = missionWorld.messages(conversation.id).find(({ role, content }) => role !== 'system' && content.toLowerCase().includes(wanted))
    return row ? [{ conversation, match: 'content', messageId: row.id, snippet: snippetOf(row.content, wanted) }] : []
  })
  return wanted ? [...inTitle.map(conversation => ({ conversation, match: 'title', messageId: null, snippet: null })), ...inWords] : []
}
/** What it was going to do with a message is done: its agent has it already. */
const dispatched = (): never => { throw new DemoRefusal('already_dispatched', 'Message already dispatched') }
const planMessage = (conversationId: string, messageId: string): string => missionWorld.messages(conversationId).find(item => item.id === messageId)?.content ?? missing('message_not_found')

/** Thirty days in the trash, for cards and missions alike. */
const RETENTION_DAYS = 30
const purgeAt = (deletedAt: string): string => new Date(Date.parse(deletedAt) + RETENTION_DAYS * 86_400_000).toISOString()

const accept = (specs: readonly number[], { commands }: Body) => { buildWorld.accept(specs, Array.isArray(commands) ? commands.map(String) : []); return { commands: buildWorld.toAccept(specs) } }

const project = '/api/projects/[^/]+', ours = '/api/projects/([^/]+)', repository = `${ours}/repositories/([^/]+)`, ticket = `${project}/tickets/(\\d+)`, chains = `${project}/spec-chains`, mission = '/api/agent/conversations/([^/]+)'

const agreeing = (body: Body) => ({ then: body.then as AgreedNext, seen: body.seen, decided: body.decided === true })
const askedFor = (query: URLSearchParams): [then: AgreedNext, seen?: string] => [query.get('then') as AgreedNext, query.get('seen') ?? undefined]
/** What went with their yes that they may not have looked at. */
const wentWithIt = (records: readonly SpecRecord[]) => ({
  took: records.flatMap(({ id, openQuestions }) => openQuestions.filter(({ settledBy }) => settledBy === 'recommended').map(({ question, answer }) => ({ spec: id, question, answer }))),
  careful: records.flatMap(carefulOf), setAside: [],
})

/** The readings of an Auto Check that has started, until it ends. */
async function autoCheck(id: number): Promise<void> {
  do {
    if (specWorld.get(id)?.autoCheck?.state !== 'running') return
    intentActions.autoCheckPass(id)
    await thinking(2_400)
  } while (scene && specWorld.get(id) && intentActions.autoCheckSettle(id, scene.reader))
}

const routes: Route[] = [
  // ── The Spec and its Intent ──
  ['GET', `${ticket}/build/state`, ([id]) => state(specOf(id!))],
  ['GET', `${ticket}/record`, ([id]) => recordView(specOf(id!))],
  ['PUT', `${ticket}/record/intent`, ([id], body) => recordView(intentWorld.byHand(intentActions.edit(Number(id), body)))],
  ['PUT', `${ticket}/record/intent/item`, ([id], body) => recordView(intentWorld.byHand(intentActions.item(Number(id), body)))],
  ['GET', `${ticket}/record/agree`, ([id], _body, query) => intentWorld.foresee({ spec: specOf(id!).id }, ...askedFor(query))],
  ['POST', `${ticket}/record/agree`, ([id], body) => {
    const spec = Number(id), ask = agreeing(body), { then } = ask
    if (then !== 'save') chainWorld.mayStart(spec)
    const came = intentWorld.agree({ spec }, ask, (agreed) => {
      const full = then === 'alone' && buildWorld.working() >= RAIL_CAPACITY
      if (then !== 'save') { buildWorld.start(spec, then, undefined, { own: then === 'alone' }); chainWorld.started(spec) }
      return { agreed: specOf(id!).agreed, ...wentWithIt(agreed), ...(then === 'save' ? {} : { started: { mode: then, conversationId: specOf(id!).conversationId } }), ...(full ? { queued: true } : {}) }
    })
    return { ...recordView(specOf(id!)), ...came }
  }],
  ['POST', `${ticket}/record/undo`, ([id], { waiting }) => { const { id: spec } = specOf(id!); if (waiting === true) intentWorld.drop({ spec }); else intentWorld.undo(spec); return recordView(specOf(id!)) }],
  ['POST', `${ticket}/record/accept`, ([id], body) => recordView(intentActions.accept(Number(id), Array.isArray(body.ids) ? body.ids.map(String) : undefined))],
  ['POST', `${ticket}/record/marks/([^/]+)/dismiss`, ([id, mark]) => recordView(intentActions.dismiss(Number(id), mark!))],
  ['POST', `${ticket}/record/marks/([^/]+)/answer`, ([id, mark], body) => recordView(intentActions.answer(Number(id), mark!, body))],
  ['POST', `${ticket}/record/check`, async ([id]) => { await intentWorld.read(Number(id)); return recordView(specOf(id!)) }],
  ['POST', `${ticket}/record/auto-check`, ([id]) => {
    const record = intentActions.autoCheckStart(Number(id))
    void autoCheck(Number(id))
    return recordView(record)
  }],
  ['POST', `${ticket}/record/auto-check/stop`, ([id]) => recordView(intentActions.autoCheckStop(Number(id)))],
  ['POST', `${ticket}/record/save`, async ([id]) => {
    await intentWorld.read(Number(id))
    return { ...recordView(historyWorld.asPerson(() => specWorld.change(Number(id), saveSpec))), saved: true }
  }],
  ['POST', `${ticket}/record/discard`, ([id]) => recordView(specWorld.change(Number(id), discardSpec))],
  ['POST', `${ticket}/record/close`, ([id]) => recordView(specWorld.change(Number(id), closeSpec))],
  ['POST', `${ticket}/record/amendments`, ([id], body) => recordView(specWorld.change(Number(id), (record, now) => amend(record, { ...(body as unknown as Parameters<typeof amend>[1]), by: 'person' }, record.mode ?? 'live', now).record))],
  ['POST', `${ticket}/record/restore`, ([id]) => recordView(specWorld.change(Number(id), restoreSpec))],
  ['PUT', `${ticket}/record/repositories`, ([id], body) => recordView(specWorld.change(Number(id), (record, now) => setRepositories(record, (body.repositories as string[]) ?? [], now)))],
  ['PUT', `${ticket}/record/rules/([^/]+)`, ([id, rule], body) => recordView(specWorld.change(Number(id), (record, now) => setRule(record, rule!, body.value, now)))],
  ['POST', `${ticket}/record/amendments/([^/]+)/decide`, ([id, amendment], body) => recordView(specWorld.change(Number(id), (record, now) => decideAmendment(record, amendment!, body.accept === true, now)))],
  ['GET', `${ticket}/history`, ([id]) => historyWorld.view(specOf(id!).id)],
  ['GET', `${ticket}/history/([^/]+)`, ([id, change], _body, query) => historyWorld.preview(specOf(id!).id, change!, query.get('asNew') === '1')],
  // A new Intent is a card of the project of the Spec it comes from.
  ['POST', `${ticket}/history/([^/]+)/bring-back`, ([id, change], body) => historyWorld.bringBack(specOf(id!).id, change!, String(body.expect ?? ''), body.asNew === true, Math.max(...scene!.tickets.map(item => item.id), ...specWorld.all().map(item => item.id)) + 1, record => write(record, projectWorld.homeOf(Number(id))))],
  ['POST', `${ticket}/history/([^/]+)/forget`, ([id, change]) => { historyWorld.forget(specOf(id!).id, change!); return { forgotten: true } }],
  ['DELETE', `${ticket}/history`, ([id]) => { historyWorld.clear(specOf(id!).id); return { cleared: true } }],

  // ── Building and delivering ──
  // What another computer wrote runs on this one once the person has read it. Accepting answers with what is left.
  ['GET', `${ticket}/build/commands`, ([id]) => ({ commands: buildWorld.toAccept([specOf(id!).id]) })],
  ['POST', `${ticket}/build/commands/accept`, ([id], body) => accept([specOf(id!).id], body)],
  ['GET', `${chains}/([^/]+)/commands`, ([id]) => ({ commands: buildWorld.toAccept(chainWorld.leftOf(id!)) })],
  ['POST', `${chains}/([^/]+)/commands/accept`, ([id], body) => accept(chainWorld.leftOf(id!), body)],
  ['POST', `${ticket}/build/start`, ([id], body) => {
    chainWorld.mayStart(Number(id))
    intentWorld.starts(Number(id))
    const record = buildWorld.start(Number(id), body.mode === 'alone' ? 'alone' : 'live', typeof body.conversationId === 'string' ? body.conversationId : undefined)
    chainWorld.started(record.id)
    return { record, summary: summarize(record), created: true }
  }],
  ['POST', `${ticket}/build/verify`, async ([id]) => { await thinking(2_000); await buildWorld.verify(Number(id)); return { verification: state(specOf(id!)).verification } }],
  ['POST', `${ticket}/build/review`, async ([id]) => { await thinking(2_600); buildWorld.review(Number(id)); const { reviews } = specOf(id!); return { round: reviews[reviews.length - 1] } }],
  ['POST', `${ticket}/build/deliver`, async ([id], body) => {
    const { delivery } = await soon(1_800, () => deliver(Number(id), body.acceptOpenFindings === true))
    return { delivered: true, pullRequests: delivery!.pullRequests }
  }],
  ['POST', `${ticket}/build/stop-by-person`, ([id]) => { const record = buildWorld.stop(specOf(id!).id); return { record, summary: summarize(record) } }],
  ['POST', `${ticket}/build/take-back`, async ([id], body) => { const record = await soon(900, () => buildWorld.takeBack(Number(id), String(body.reason ?? ''))); return { record, summary: summarize(record) } }],
  ['GET', `${ticket}/build/merge`, ([id]) => ({ merge: buildWorld.merge(specOf(id!)) })],
  ['POST', `${ticket}/build/resolve`, async ([id]) => { await thinking(500); return { merge: buildWorld.resolve(Number(id)) } }],
  ['POST', `${ticket}/build/merge`, ([id]) => soon(1_200, () => buildWorld.confirmMerge(Number(id)))],

  // ── Chains ──
  ['GET', `${ours}/spec-chains`, ([id]) => ({ chains: chainWorld.views(id!) })],
  ['POST', chains, (_params, body) => ({ chain: chainWorld.create({ name: body.name, specs: body.specs, engine: body.engine, ...(typeof body.conversationId === 'string' ? { conversationId: body.conversationId } : {}) }) })],
  ['PUT', `${chains}/([^/]+)`, ([id], { name, specs, engine }) => ({ chain: chainWorld.change(id!, { ...(name !== undefined ? { name } : {}), ...(specs !== undefined ? { specs } : {}), ...(engine !== undefined ? { engine } : {}) }) })],
  ['DELETE', `${chains}/([^/]+)`, ([id]) => { chainWorld.dissolve(id!); return { dissolved: true } }],
  ['POST', `${chains}/([^/]+)/launch`, ([id], body) => ({ chain: chainWorld.launch(id!, { ...(body.rules ? { rules: body.rules as Body } : {}), ...(body.engine !== undefined ? { engine: body.engine } : {}) }) })],
  ['GET', `${chains}/([^/]+)/agree`, ([id], _body, query) => intentWorld.foresee({ chain: id! }, ...askedFor(query))],
  // Alone, one Spec after another. Here with them, its first Spec, and the others follow.
  ['POST', `${chains}/([^/]+)/agree`, ([id], body) => {
    const ask = agreeing(body), { then } = ask, { current, conversationId } = chainWorld.view(id!)
    const came = intentWorld.agree({ chain: id! }, ask, (agreed) => {
      if (then === 'live' && current !== undefined) { buildWorld.start(current, 'live', conversationId); chainWorld.started(current) }
      if (then === 'alone') chainWorld.launch(id!, {})
      const asks = then === 'live' ? chainWorld.intentsOf(id!).flatMap((spec) => unanswered(specOf(String(spec))).map(({ question }) => ({ spec, question }))) : []
      return { ...wentWithIt(agreed), ...(then === 'save' ? {} : { started: { mode: then, ...(then === 'live' ? { conversationId: specOf(String(current)).conversationId } : {}) } }), ...(asks.length ? { asks } : {}) }
    })
    return { chain: chainWorld.view(id!), ...came }
  }],
  ['POST', `${chains}/([^/]+)/undo`, ([id]) => { intentWorld.drop({ chain: id! }); return { chain: chainWorld.view(id!) } }],
  ['POST', `${chains}/([^/]+)/auto-check`, ([id]) => ({ chain: chainWorld.autoCheck(id!, async (spec) => { intentActions.autoCheckStart(spec); await autoCheck(spec) }) })],
  ['POST', `${chains}/([^/]+)/auto-check/stop`, ([id]) => ({ chain: chainWorld.stopAutoCheck(id!, (spec) => { intentActions.autoCheckStop(spec) }) })],
  ['POST', `${chains}/([^/]+)/hold`, ([id]) => ({ chain: chainWorld.hold(id!) })],
  ['POST', `${chains}/([^/]+)/discard`, ([id]) => ({ discarded: chainWorld.discard(id!) })],
  ['GET', `${chains}/([^/]+)/merge`, ([id]) => ({ merge: chainWorld.merge(id!) })],
  ['POST', `${chains}/([^/]+)/merge`, ([id]) => soon(1_200, () => chainWorld.confirmMerge(id!))],

  // ── The project's lists ──
  ['GET', `${ticket}/attachments`, () => ({ attachments: [] })],
  ['GET', ticket, ([id]) => ({ ticket: tickets().find(item => item.id === Number(id)) ?? missing('ticket_not_found'), revision: 1 })],
  // A card moved by hand: only the moves that mean something to its Spec are taken.
  ['PATCH', ticket, ([id], body) => {
    if (typeof body.status === 'string') specWorld.change(Number(id), (record, now) => followCardMove(record, body.status as BoardStatus, now))
    const { status: _status, ...rest } = body
    if (scene) scene = { ...scene, tickets: scene.tickets.map(item => item.id === Number(id) ? { ...item, ...rest } : item) }
    return { ticket: tickets().find(item => item.id === Number(id)) ?? missing('ticket_not_found'), revision: 1 }
  }],
  ['DELETE', ticket, ([id]) => {
    const { id: gone } = tickets().find(item => item.id === Number(id)) ?? missing('ticket_not_found')
    deleted.set(gone, new Date().toISOString())
    specWorld.delete(gone)
    broadcast({ type: 'ticket_deleted', projectId: projectWorld.homeOf(gone), ticketId: gone })
    return { ok: true, revision: 1, restorable: true }
  }],
  ['POST', `${ticket}/restore`, ([id]) => {
    const alreadyLive = !deleted.delete(Number(id))
    specWorld.undelete(Number(id))
    const back = tickets().find(item => item.id === Number(id)) ?? missing('ticket_not_found')
    if (!alreadyLive) broadcast({ type: 'ticket_created', projectId: projectWorld.homeOf(back.id), ticket: back })
    return { ok: true, ticket: back, revision: 1, alreadyLive }
  }],
  ['GET', `${ours}/tickets/trash`, ([id]) => ({
    items: allTickets().filter(inProject(id!)).flatMap(item => { const deletedAt = deleted.get(item.id); return deletedAt ? [{ ticket: item, deletedAt, purgeAt: purgeAt(deletedAt) }] : [] }), retentionDays: RETENTION_DAYS,
  })],
  ['DELETE', `${project}/tickets/trash/(\\d+)`, ([id]) => { if (scene) scene = { ...scene, tickets: scene.tickets.filter(item => item.id !== Number(id)) }; return { ok: true } }],
  ['GET', `${ours}/search/specs`, ([id], _body, query) => ({ results: searchSpecs(tickets().filter(inProject(id!)), query.get('q') ?? '').slice(0, Number(query.get('limit')) || undefined) })],
  ['GET', `${ours}/tickets`, ([id], _body, query) => { asked = true; return ticketList(tickets().filter(inProject(id!)), query) }],
  ['GET', `${ours}/spec-records`, ([id]) => ({ records: specWorld.all().filter(inProject(id!)).map(record => summarize(record)) })],
  ['GET', `${ours}/spec-rails/archived`, ([id]) => ({ archived: [...chainWorld.archived(id!), ...specWorld.all().filter(inProject(id!)).filter(record => isRailOver(record) && !chainWorld.holds(record.id)).map(archivedSpec)].sort(newestFirst) })],
  ['GET', `${ours}/spec-rails`, ([id]) => ({ rails: buildWorld.rails(id!), capacity: RAIL_CAPACITY })],
  ['GET', `${project}/conversations/([^/]+)/plan`, ([id]) => ({ chain: chainWorld.ofConversation(id!) })],
  ['GET', `${project}/conversations/([^/]+)/spec`, ([id]) => {
    const record = specWorld.ofConversation(id!)
    return record ? { id: record.id, state: record.state, summary: summarize(record) } : null
  }],

  // ── Projects and their repositories ──
  ['GET', '/api/projects', () => ({ projects: projectWorld.list() })],
  ['POST', '/api/projects', async (_params, body) => { await thinking(500); return projectWorld.add(body) }],
  ['PUT', '/api/projects/order', (_params, body) => { projectWorld.reorder((body.ids as string[]) ?? []); return { ok: true } }],
  ['PATCH', ours, ([id], body) => projectWorld.update(id!, body)],
  ['DELETE', ours, ([id]) => { projectWorld.remove(id!); return { ok: true } }],
  ['GET', `${ours}/repositories`, ([id]) => projectWorld.repositories(id!)],
  ['POST', `${ours}/repositories`, ([id], body) => projectWorld.addRepository(id!, body as unknown as Parameters<typeof projectWorld.addRepository>[1])],
  ['PATCH', repository, ([id, item], body) => projectWorld.updateRepository(id!, item!, body)],
  ['DELETE', repository, ([id, item]) => projectWorld.removeRepository(id!, item!)],
  ['GET', `${ours}/git`, ([id]) => projectWorld.git(id!)],
  ['GET', `${repository}/git`, ([id, item]) => projectWorld.git(id!, item)],
  ['POST', '/api/repositories/create', async (_params, body) => { await thinking(700); return projectWorld.make(String(body.destination ?? '')) }],
  ['POST', '/api/repositories/clone', async (_params, body) => { await thinking(1_800); return { path: String(body.destination ?? '') } }],
  ['POST', `${mission}/messages/([^/]+)/workspace-plan/preview`, async ([id, message], body) => { await thinking(500); return projectWorld.preview(planMessage(id!, message!), Number(body.proposalIndex ?? 0), body) }],
  ['POST', `${mission}/messages/([^/]+)/workspace-plan/apply`, async ([id, message], body) => {
    const proposalIndex = Number(body.proposalIndex ?? 0), applied = await projectWorld.apply(planMessage(id!, message!), proposalIndex, body, thinking)
    missionWorld.decide(id!, message!, { kind: 'workspace-plan', proposalIndex, status: 'accepted', config: { ...applied } })
    // The mission goes on in the project that was set up: Specrails tells its agent, in a turn of its own.
    missionWorld.update(id!, { pinned_project_id: applied.projectId })
    const queueId = `workspace:${message}:${proposalIndex}`, queued = missionWorld.busy(id!), note = workspaceReadyNote(applied)
    void missionWorld.automatic(id!, queueId, note, stage => answerPerson(id!, note, stage))
    return { applied, turn: { queueId, queued } }
  }],
  ['PATCH', `${mission}/messages/([^/]+)/intent`, ([id, message], body) => ({ message: missionWorld.decide(id!, message!, body as unknown as Parameters<typeof missionWorld.decide>[2]) ?? missing('message_not_found') })],

  ['GET', '/api/inbox', () => inboxNow()],

  // ── Jira ──
  ['GET', `${ours}/jira/connection`, ([id]) => jiraWorld.connection(id!)],
  ['POST', `${ours}/jira/test`, async () => { await thinking(1_100); return jiraWorld.test() }],
  ['POST', `${ours}/jira/discover-projects`, async (_params, body) => { await thinking(500); return jiraWorld.projects(String(body.query ?? '')) }],
  ['POST', `${ours}/jira/discover-statuses`, async () => { await thinking(500); return jiraWorld.statuses() }],
  ['GET', `${ours}/jira/statuses`, () => jiraWorld.statuses()],
  ['POST', `${ours}/jira/connect`, async ([id], body) => {
    await thinking(900)
    const answer = jiraWorld.connect(id!, body)
    // The first sync comes right after, as in the app.
    window.setTimeout(() => receive(id!, jiraWorld.sync(id!)), scenePace * 700)
    return answer
  }],
  ['PATCH', `${ours}/jira/connection`, ([id], body) => jiraWorld.change(id!, body)],
  ['DELETE', `${ours}/jira/connection`, ([id]) => jiraWorld.disconnect(id!)],
  ['POST', `${ours}/jira/sync`, async ([id]) => { await thinking(700); const cards = jiraWorld.sync(id!); receive(id!, cards); return { ok: true, upserted: cards.length } }],
  ['GET', `${ours}/jira/outbox`, () => ({ ops: [], counts: jiraWorld.outbox() })],
  ['GET', `${ours}/jira/specs/(\\d+)/details`, ([, id]) => jiraWorld.details(specWorld.get(Number(id)))],

  // ── Plugins ──
  ['GET', '/api/global-plugins/headroom', () => pluginsWorld.headroom()],
  ['POST', '/api/global-plugins/headroom/(install|uninstall)', async ([action]) => { await thinking(2_400); return pluginsWorld.installHeadroom(action === 'install') }],
  ['POST', '/api/global-plugins/headroom/(activate|deactivate)', async ([action], body) => { await thinking(900); return pluginsWorld.route(body.provider === 'codex' ? 'codex' : 'claude', action === 'activate') }],
  ['GET', '/api/global-plugins/tapflow', () => pluginsWorld.tapflow()],
  ['GET', `${ours}/plugins`, ([id]) => pluginsWorld.ofProject(id!)],
  ['GET', `${ours}/plugins/serena/preview-install`, () => pluginsWorld.preview()],
  ['POST', `${ours}/plugins/serena/install`, async ([id]) => { await thinking(1_600); return pluginsWorld.install(id!) }],

  // ── What each project has set ──
  ['GET', `${project}/spec-rules`, () => specWorld.projectRules()],
  ['PUT', `${project}/spec-rules/([^/]+)`, ([rule], body) => specWorld.projectRules(rule!, body.value)],
  ['GET', `${ours}/settings`, ([id]) => settingsWorld.settings(id!)],
  ['PATCH', `${ours}/settings`, ([id], body) => settingsWorld.change(id!, body)],
  ['GET', `${ours}/agent-runtime/config`, ([id]) => settingsWorld.checks(id!, projectWorld)],
  ['PUT', `${ours}/agent-runtime/config`, ([id], body) => settingsWorld.setChecks(id!, body, projectWorld)],
  ['GET', `${ours}/agent-instructions`, ([id]) => settingsWorld.instructions(id!)],
  ['PUT', `${ours}/agent-instructions`, ([id], body) => settingsWorld.setInstructions(id!, String(body.instructions ?? ''))],

  // ── The computer it runs on: one that has used Specrails for a while ──
  ['GET', '/api/onboarding/sample', () => ({ catalog: [{ id: 'tic-tac-toe', name: 'tic-tac-toe', specCount: 3 }], sample: null, defaultParentDir: '/Users/demo/Specrails Samples', launch: { ready: true, preset: { provider: 'claude', model: 'haiku', local: false }, localPreset: null } })],
  ['GET', `(?:/api/terminal-settings|${ours}/terminal-settings)`, () => ({ fontFamily: "'DM Mono', ui-monospace, Menlo, monospace", fontSize: 12, renderMode: 'auto', copyOnSelect: false, shellIntegrationEnabled: true, notifyOnCompletion: true, imageRendering: true, longCommandThresholdMs: 60_000, browserShortcutUrl: 'https://specrails.dev', quickScript: '' })],

  // ── Missions ──
  ['GET', '/api/agent/conversations', (_params, _body, query) => { const scope = query.get('archiveScope'); return { conversations: missionWorld.list().filter(item => scope === 'all' || (scope === 'archived') === !!item.archivedAt) } }],
  ['POST', '/api/agent/conversations', (_params, body) => ({ conversation: missionWorld.open(null, {
    projectId: typeof body.pinnedProjectId === 'string' ? body.pinnedProjectId : null, ...(body.opening ? { opening: String((body.opening as Body).text ?? '') } : {}),
  }) })],
  ['POST', '/api/agent/session-hosts', () => ({})],
  ['GET', '/api/agent/active-turns', () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: missionWorld.activeTurns().map(conversationId => ({ conversationId, ...missionWorld.live(conversationId) })), sessions: [] })],
  ['GET', '/api/agent/favorites', () => ({ conversationIds: missionWorld.list().filter(item => item.favorite).map(item => item.id) })],
  ['GET', '/api/agent/conversations/trash', (_params, _body, query) => ({
    items: missionWorld.trashed().filter(({ conversation }) => !query.get('projectId') || conversation.pinned_project_id === query.get('projectId'))
      .map(({ conversation, deletedAt }) => ({ conversation, deletedAt, purgeAt: purgeAt(deletedAt) })), retentionDays: RETENTION_DAYS,
  })],
  ['GET', '/api/agent/search', (_params, _body, query) => ({ results: search(query.get('q') ?? '') })],
  ['DELETE', mission, ([id], _body, query) => { if (!missionWorld.remove(id!, query.get('permanent') === '1')) missing('conversation_not_found'); return { ok: true } }],
  ['POST', `${mission}/restore`, ([id]) => ({ conversation: missionWorld.restore(id!) ?? missing('conversation_not_found') })],
  ['POST', `${mission}/archive`, ([id]) => ({ conversation: missionWorld.archive(id!) ?? missing('conversation_not_found') })],
  ['POST', `${mission}/unarchive`, ([id]) => ({ conversation: missionWorld.update(id!, { archivedAt: null }) ?? missing('conversation_not_found') })],
  ['POST', `${mission}/branch`, ([id], body) => ({ conversation: missionWorld.fork(id!, String(body.throughMessageId ?? '')) ?? missing('message_not_found') })],
  ['GET', mission, ([id]) => missionWorld.snapshot(id!) ?? missing('conversation_not_found')],
  ['PATCH', mission, ([id], body) => ({ conversation: missionWorld.update(id!, missionPatch(body)) ?? missing('conversation_not_found') })],
  ['GET', `${mission}/usage`, ([id]) => usageOf(id!)],
  ['GET', `${mission}/plan-reminder`, ([id]) => planReminder(id!)],
  ['PATCH', `${mission}/plan-reminder`, ([id], { reset, ...changes }) => { reminders.set(id!, reset ? {} : { ...reminders.get(id!), ...changes }); return planReminder(id!) }],
  ['GET', `${mission}/subagents`, () => ({ subagents: [], session: null })],
  ['GET', `${mission}/attachments`, () => ({ attachments: [] })],
  ['GET', `${mission}/files`, () => ({ scope: 'none', matches: [] })],
  ['POST', `${mission}/send`, ([id], body) => {
    if (!missionWorld.get(id!)) missing('conversation_not_found')
    return { accepted: true, ...missionWorld.person(id!, String(body.text ?? ''), typeof body.queueId === 'string' ? body.queueId : undefined, (stage, text) => answerPerson(id!, text, stage), undefined, body.deliveryMode === undefined ? takesWhatIsAdded(missionWorld.get(id!)!) : body.deliveryMode !== 'queue') }
  }],
  ['POST', `${mission}/abort`, ([id], body) => {
    // What another computer does is not stopped by this.
    const aborted = missionWorld.busy(id!) && !missionWorld.get(id!)!.elsewhere
    if (aborted) {
      missionWorld.abort(id!, { keepQueue: body.keepQueue === true })
      buildWorld.interrupted(id!)
    }
    return { aborted }
  }],
  ['POST', `${mission}/queue/([^/]+)/steer`, ([id, key]) => { if (!missionWorld.tellNow(id!, key!)) dispatched(); return { ok: true } }],
  ['PATCH', `${mission}/queue/([^/]+)`, ([id, key], body) => { if (!missionWorld.rewrite(id!, key!, String(body.text ?? ''))) dispatched(); return { ok: true } }],
  ['DELETE', `${mission}/queue/([^/]+)`, ([id, key]) => { if (!missionWorld.rewrite(id!, key!, null)) dispatched(); return { ok: true } }],

  // ── The cloud: the other computers of the person ──
  ...cloudRoutes,
]
/** What the work has cost, and its limits. */
const spendingRoutes: typeof routes = [
  ['GET', `${ours}/spending`, ([id], _body, query) => spendingWorld.spending(id!, query)],
  ['GET', `${ours}/invocations`, ([id], _body, query) => spendingWorld.invocations(id!, query)],
  ['GET', `${ours}/analytics/export`, ([id], _body, query) => spendingFile(id!, query)],
  ['GET', `${ours}/budget`, ([id]) => spendingWorld.today(id!)],
  ['GET', `${ours}/budget/caps`, ([id]) => spendingWorld.limits(id!)],
  ['PATCH', `${ours}/budget`, ([id], body) => { spendingWorld.setLimits(id!, body); return { ok: true } }],
  ['GET', '/api/budget', () => spendingWorld.today(null)],
  ['GET', '/api/budget/caps', () => spendingWorld.limits(null)],
  ['PATCH', '/api/budget', (_params, body) => { spendingWorld.setLimits(null, body); return { ok: true } }],
  ['GET', '/api/analytics', (_params, _body, query) => spendingWorld.everything(query)],
]
const compile = (list: typeof routes) => list.map(([method, path, handler]) => ({ method, pattern: new RegExp(`^${path}/?$`), handler }))
const compiled = compile([...spendingRoutes, ...computerRoutes, ...appRoutes, ...codeRoutes, ...terminalRoutes, ...settingsRoutes, ...serverCodeRoutes, ...routes])

/** What a scene that says nothing about money has spent: on its own Specs and missions. */
function spendingOf({ projects = [DEMO_PROJECT], homes = {}, records, past, missions }: Scene): SpendingSeed {
  return {
    projects: projects.map(({ id, name }) => ({
      id, name, weight: 0.4,
      specs: spentOn(records.filter(record => (homes[record.id] ?? DEMO_PROJECT.id) === id), past),
      missions: missions.flatMap(({ conversation }) => conversation.pinned_project_id === id && conversation.title ? [conversation.title] : []),
    })),
  }
}

export const demoServer = {
  /** Puts a scene on: its missions, Specs and cards replace whatever was there. */
  open(next: Scene, options: { pace?: number } = {}): void {
    watching?.()
    scene = next
    scenePace = options.pace ?? 1
    asked = false
    computers.reset(cloudWorld.places(next.cloud))
    missionWorld.reset({ pace: scenePace, onWork: conversationId => broadcast({ type: 'agent_usage', conversationId, usage: usageOf(conversationId) }) })
    projectWorld.reset(next)
    settingsWorld.reset()
    computerWorld.reset()
    appWorld.reset({ phone: next.phone, session: next.session !== undefined })
    terminalWorld.reset()
    deleted.clear()
    reminders.clear()
    jiraWorld.reset(next.jira)
    pluginsWorld.reset()
    spendingWorld.reset(next.spending ?? spendingOf(next), cloudWorld.isShared)
    intentWorld.reset(next, { pace: scenePace })
    for (const { conversation, messages } of next.missions) missionWorld.add(conversation, messages.length ? messages : example(conversation))
    specWorld.reset(next.records, demoSpecRules)
    buildWorld.reset(next.builds, { pace: scenePace, shared: chainWorld.shared, ...(next.past ? { past: next.past } : {}) })
    chainWorld.reset(next.chains ?? [], { pace: scenePace })
    historyWorld.reset(next.records)
    next.defines?.(define)
    agentSession.reset(next.session, { pace: scenePace, ...(next.language ? { language: next.language } : {}) })
    // Whatever changes a Spec, the open screens learn it as they do from the server.
    watching = specWorld.onChange(record => {
      historyWorld.follow(record)
      broadcast({ type: 'spec_record_updated', projectId: projectWorld.homeOf(record.id), ticketId: record.id, summary: summarize(record) })
      const card = tickets().find(item => item.id === record.id)
      if (card) broadcast({ type: 'ticket_updated', projectId: projectWorld.homeOf(record.id), ticket: card })
    })
    cloudWorld.reset(next.cloud, { pace: scenePace, answer: answerPerson })
  },
  get scene(): Scene | undefined { return scene },
  /** A screen of a project has asked for its cards: the app is past its first moments. */
  get asked(): boolean { return asked },
  /** The answer to one call, or null when it is not one the world knows. */
  async answer(method: string, url: string, body: Body): Promise<DemoAnswer | null> {
    if (!scene) return null
    const { pathname, searchParams } = new URL(url, window.location.origin)
    for (const route of compiled) {
      const match = route.method === method ? route.pattern.exec(pathname) : null
      if (!match) continue
      try {
        refuseIfElsewhere(method, pathname, body)
        return { status: 200, body: await historyWorld.asPerson(() => route.handler(match.slice(1).map(decodeURIComponent), body, searchParams)) }
      } catch (error) {
        if (error instanceof SpecRecordError) return { status: 409, body: { error: error.code, detail: error.message, details: error.details ?? [] } }
        if (error instanceof SpecChainError) return { status: error.code.startsWith('unknown') ? 404 : 409, body: { error: error.code, detail: error.message, details: error.details ?? [] } }
        // The routes of a mission give the reason as their `error`, those of a Spec its code.
        if (error instanceof DemoRefusal) return { status: error.status, body: { ...(pathname.startsWith('/api/agent/') ? { error: error.message, code: error.code } : { error: error.code, detail: error.message }), ...error.more } }
        throw error
      }
    }
    return null
  },
}
