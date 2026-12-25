/**
 * The demo's server: the answers the app's Spec, mission and board calls get in a scene.
 *
 * It is asked before the static fixtures (`demo-api.ts`). A path it does not know is left to
 * them; a change the Spec rules refuse is answered with the same body the real routes give.
 */
import { SpecChainError } from '../../../../server/modules/specs/domain/spec-chain'
import type { LocalTicket } from '../../types'
import { carefulOf } from '../../../../server/modules/specs/domain/intent-card'
import { amend, boardStatus, closeSpec, discardSpec, decideAmendment, followCardMove, intentFromLegacy, restoreSpec, saveSpec, setRepositories, setRule, SpecRecordError, type AgreedNext, type BoardStatus, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { agentSession } from './agent-session'
import { historyWorld } from './history-world'
import { inboxNow } from './inbox-world'
import { intentWorld } from './intent-world'
import { broadcast } from './live'
import { jiraWorld } from './jira-world'
import { missionWorld } from './mission-world'
import { DEMO_PROJECT, demoSpecRules } from './project'
import { buildWorld, deliver, DemoRefusal, RAIL_CAPACITY } from './build-world'
import { chainWorld } from './chain-world'
import { pluginsWorld } from './plugins-world'
import { projectWorld } from './project-world'
import type { Scene, SceneTurn } from './scene'
import { settingsWorld } from './settings-world'
import { cardOf } from './spec-seeds'
import { spendingWorld, type SpendingSeed } from './spending-world'
import { ticketList } from './ticket-list'
import { intentActions, recordView, specWorld, standingView, summarize } from './spec-world'

export interface DemoAnswer { status: number; body: unknown }
type Body = Record<string, unknown>
type Handler = (params: string[], body: Body, query: URLSearchParams) => unknown | Promise<unknown>

let scene: Scene | undefined
let watching: (() => void) | undefined

const missing = (what: string): never => { throw new DemoRefusal(what, `${what} not found`, 404) }
const specOf = (id: string): SpecRecord => specWorld.get(Number(id)) ?? missing('spec_not_found')
const state = (record: SpecRecord) => ({ ...standingView(record, buildWorld.facts(record), buildWorld.standing(record)), ...(intentWorld.undoable(record) ? { undoable: true } : {}) })
/** A checker takes a moment: the app shows its own progress meanwhile. */
const thinking = (ms: number): Promise<void> => new Promise(resolve => { window.setTimeout(resolve, scenePace * ms) })
let scenePace = 1
let asked = false

/** What a mission has consumed: plausible for its length, and it grows as the agent works. */
function usageOf(conversationId: string) {
  const spoken = missionWorld.messages(conversationId).filter(row => row.role === 'assistant').length
  const record = specWorld.ofConversation(conversationId), build = record ? buildWorld.facts(record).usage : undefined
  const steps = spoken * 3 + missionWorld.work(conversationId)
  const outputTokens = steps * 640, cacheReadTokens = steps * 21_000, inputTokens = steps * 1_050, cacheWriteTokens = steps * 3_000
  const tokens = { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens }, processedTokens = inputTokens + cacheWriteTokens + outputTokens
  const costUsd = Math.round((spoken * 0.09 + (build?.spentUsd ?? 0)) * 100) / 100, model = 'claude-sonnet-5-6'
  const usedTokens = 18_000 + steps * 4_600, windowTokens = 200_000
  const context = { usedTokens, windowTokens, percent: Math.round(usedTokens / windowTokens * 100), level: 'normal', model }
  return {
    conversationId, flowId: null, measuredAt: new Date().toISOString(),
    totals: { tokens, processedTokens, allTokens: processedTokens + cacheReadTokens, costUsd, costEstimated: false, unpricedTurns: 0 },
    mainContext: spoken ? context : null, mainContextAgent: 'main',
    agents: spoken ? [{ id: 'main', role: 'main', coreSessionId: null, parentId: null, flowId: null, description: null, agentType: null, planStep: null, provider: 'claude', model, state: missionWorld.busy(conversationId) ? 'running' : 'idle',
      tokens, processedTokens, itemized: 'full', costUsd, costEstimated: false, context, toolUses: null, durationMs: null, startedAt: null }] : [],
    counts: { subagents: 0, running: 0, listed: spoken ? 1 : 0 }, coverage: { tokens: 'complete', notes: [] }, billing: [{ provider: 'claude', billing: 'plan', plan: null }], headline: 'tokens',
  }
}

/** The scene's cards, as the board shows them now: their column follows the state of their Spec. */
const tickets = () => (scene?.tickets ?? []).map(ticket => {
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
async function answerPerson(turn: SceneTurn): Promise<void> {
  const { reply } = scene!
  if (typeof reply === 'string') await turn.stage.say(reply); else await reply(turn)
}
/** What a mission may change of itself, from the names the API gives them. */
const missionPatch = (body: Body) => ({
  ...('title' in body ? { title: body.title as string | null } : {}), ...('favorite' in body ? { favorite: body.favorite === true } : {}), ...('model' in body ? { model: body.model as string | null } : {}),
  ...(typeof body.provider === 'string' ? { provider: body.provider } : {}), ...('pinnedProjectId' in body ? { pinned_project_id: body.pinnedProjectId as string | null } : {}), ...('reasoningEffort' in body ? { reasoning_effort: body.reasoningEffort as string | null } : {}),
})
/** The missions whose title or words contain `text`, title matches first. */
function search(text: string) {
  const wanted = text.trim().toLowerCase(), all = missionWorld.list()
  const inTitle = all.filter(({ title }) => title?.toLowerCase().includes(wanted))
  const inWords = all.filter(item => !inTitle.includes(item)).flatMap(conversation => {
    const row = missionWorld.messages(conversation.id).find(({ role, content }) => role !== 'system' && content.toLowerCase().includes(wanted))
    if (!row) return []
    const at = row.content.toLowerCase().indexOf(wanted), from = Math.max(0, at - 40), lead = from ? '…' : '', start = lead.length + at - from
    return [{ conversation, match: 'content', messageId: row.id, snippet: { text: `${lead}${row.content.slice(from, at + wanted.length + 80)}`, ranges: [[start, start + wanted.length]] } }]
  })
  return wanted ? [...inTitle.map(conversation => ({ conversation, match: 'title', messageId: null, snippet: null })), ...inWords] : []
}
const planMessage = (conversationId: string, messageId: string): string => missionWorld.messages(conversationId).find(item => item.id === messageId)?.content ?? missing('message_not_found')

const project = '/api/projects/[^/]+', ours = '/api/projects/([^/]+)', repository = `${ours}/repositories/([^/]+)`, ticket = `${project}/tickets/(\\d+)`, chains = `${project}/spec-chains`, mission = '/api/agent/conversations/([^/]+)'

const agreeing = (body: Body) => ({ then: body.then as AgreedNext, seen: body.seen, decided: body.decided === true })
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

const routes: Array<[method: string, path: string, handler: Handler]> = [
  // ── The Spec and its Intent ──
  ['GET', `${ticket}/build/state`, ([id]) => state(specOf(id!))],
  ['GET', `${ticket}/record`, ([id]) => recordView(specOf(id!))],
  ['PUT', `${ticket}/record/intent`, ([id], body) => recordView(intentWorld.byHand(intentActions.edit(Number(id), body)))],
  ['PUT', `${ticket}/record/intent/item`, ([id], body) => recordView(intentWorld.byHand(intentActions.item(Number(id), body)))],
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
  // Nothing in this world was written on another computer.
  ['GET', `${ticket}/build/commands`, () => ({ commands: [] })],
  ['GET', `${chains}/([^/]+)/commands`, () => ({ commands: [] })],
  ['POST', `${ticket}/build/start`, ([id], body) => {
    chainWorld.mayStart(Number(id))
    const record = buildWorld.start(Number(id), body.mode === 'alone' ? 'alone' : 'live', typeof body.conversationId === 'string' ? body.conversationId : undefined)
    chainWorld.started(record.id)
    return { record, summary: summarize(record), created: true }
  }],
  ['POST', `${ticket}/build/verify`, async ([id]) => { await thinking(2_000); await buildWorld.verify(Number(id)); return { verification: state(specOf(id!)).verification } }],
  ['POST', `${ticket}/build/review`, async ([id]) => { await thinking(2_600); buildWorld.review(Number(id)); const { reviews } = specOf(id!); return { round: reviews[reviews.length - 1] } }],
  ['POST', `${ticket}/build/deliver`, async ([id], body) => {
    await thinking(1_800)
    const { delivery } = deliver(Number(id), body.acceptOpenFindings === true)
    return { delivered: true, pullRequests: delivery!.pullRequests }
  }],
  ['POST', `${ticket}/build/take-back`, async ([id], body) => { await thinking(900); const record = buildWorld.takeBack(Number(id), String(body.reason ?? '')); return { record, summary: summarize(record) } }],
  ['GET', `${ticket}/build/merge`, ([id]) => ({ merge: buildWorld.merge(specOf(id!)) })],
  ['POST', `${ticket}/build/resolve`, async ([id]) => { await thinking(500); return { merge: buildWorld.resolve(Number(id)) } }],
  ['POST', `${ticket}/build/merge`, async ([id]) => { await thinking(1_200); return buildWorld.confirmMerge(Number(id)) }],

  // ── Chains ──
  ['GET', `${ours}/spec-chains`, ([id]) => ({ chains: chainWorld.views(id!) })],
  ['POST', chains, (_params, body) => ({ chain: chainWorld.create({ name: body.name, specs: body.specs, engine: body.engine, ...(typeof body.conversationId === 'string' ? { conversationId: body.conversationId } : {}) }) })],
  ['PUT', `${chains}/([^/]+)`, ([id], { name, specs, engine }) => ({ chain: chainWorld.change(id!, { ...(name !== undefined ? { name } : {}), ...(specs !== undefined ? { specs } : {}), ...(engine !== undefined ? { engine } : {}) }) })],
  ['DELETE', `${chains}/([^/]+)`, ([id]) => { chainWorld.dissolve(id!); return { dissolved: true } }],
  ['POST', `${chains}/([^/]+)/launch`, ([id], body) => ({ chain: chainWorld.launch(id!, { ...(body.rules ? { rules: body.rules as Body } : {}), ...(body.engine !== undefined ? { engine: body.engine } : {}) }) })],
  // A plan is built alone, one Spec after another.
  ['POST', `${chains}/([^/]+)/agree`, ([id], body) => {
    const ask = agreeing(body), isStarted = ask.then !== 'save'
    const came = intentWorld.agree({ chain: id! }, ask, (agreed) => { if (isStarted) chainWorld.launch(id!, {}); return { ...wentWithIt(agreed), ...(isStarted ? { started: { mode: 'alone' } } : {}) } })
    return { chain: chainWorld.view(id!), ...came }
  }],
  ['POST', `${chains}/([^/]+)/undo`, ([id]) => { intentWorld.drop({ chain: id! }); return { chain: chainWorld.view(id!) } }],
  ['POST', `${chains}/([^/]+)/auto-check`, ([id]) => ({ chain: chainWorld.autoCheck(id!, async (spec) => { intentActions.autoCheckStart(spec); await autoCheck(spec) }) })],
  ['POST', `${chains}/([^/]+)/auto-check/stop`, ([id]) => ({ chain: chainWorld.stopAutoCheck(id!, (spec) => { intentActions.autoCheckStop(spec) }) })],
  ['POST', `${chains}/([^/]+)/hold`, ([id]) => ({ chain: chainWorld.hold(id!) })],
  ['POST', `${chains}/([^/]+)/discard`, ([id]) => ({ discarded: chainWorld.discard(id!) })],
  ['GET', `${chains}/([^/]+)/merge`, ([id]) => ({ merge: chainWorld.merge(id!) })],
  ['POST', `${chains}/([^/]+)/merge`, async ([id]) => { await thinking(1_200); return chainWorld.confirmMerge(id!) }],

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
  ['GET', `${ours}/tickets`, ([id], _body, query) => { asked = true; return ticketList(tickets().filter(inProject(id!)), query) }],
  ['GET', `${ours}/spec-records`, ([id]) => ({ records: specWorld.all().filter(inProject(id!)).map(summarize) })],
  ['GET', `${ours}/spec-rails`, ([id]) => ({ rails: buildWorld.rails(id!), capacity: RAIL_CAPACITY })],
  ['GET', `${project}/conversations/([^/]+)/plan`, ([id]) => ({ chain: chainWorld.ofConversation(id!) })],
  ['GET', `${project}/conversations/([^/]+)/spec`, ([id]) => {
    const record = specWorld.ofConversation(id!) ?? missing('spec_not_found')
    return { id: record.id, state: record.state, summary: summarize(record) }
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
  ['POST', '/api/repositories/create', async (_params, body) => { await thinking(700); return { path: String(body.destination ?? '') } }],
  ['POST', '/api/repositories/clone', async (_params, body) => { await thinking(1_800); return { path: String(body.destination ?? '') } }],
  ['POST', `${mission}/messages/([^/]+)/workspace-plan/preview`, async ([id, message], body) => { await thinking(500); return projectWorld.preview(planMessage(id!, message!), Number(body.proposalIndex ?? 0), body) }],
  ['POST', `${mission}/messages/([^/]+)/workspace-plan/apply`, async ([id, message], body) => {
    const proposalIndex = Number(body.proposalIndex ?? 0), applied = await projectWorld.apply(planMessage(id!, message!), proposalIndex, body, thinking)
    missionWorld.decide(id!, message!, { kind: 'workspace-plan', proposalIndex, status: 'accepted', config: { ...applied } })
    return { applied }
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
  ['GET', `${ours}/settings`, ([id]) => settingsWorld.settings(id!)],
  ['PATCH', `${ours}/settings`, ([id], body) => settingsWorld.change(id!, body)],
  ['GET', `${ours}/agent-runtime/config`, ([id]) => settingsWorld.checks(id!, projectWorld)],
  ['PUT', `${ours}/agent-runtime/config`, ([id], body) => settingsWorld.setChecks(id!, body, projectWorld)],
  ['GET', `${ours}/agent-instructions`, ([id]) => settingsWorld.instructions(id!)],
  ['PUT', `${ours}/agent-instructions`, ([id], body) => settingsWorld.setInstructions(id!, String(body.instructions ?? ''))],

  ['GET', `${ours}/code/activity`, ([id], _body, query) => {
    const only = Number(query.get('ticketId')) || null
    return { entries: specWorld.all().filter(record => projectWorld.homeOf(record.id) === id && (!only || record.id === only)).flatMap(buildWorld.touched), nextCursor: null, truncated: false }
  }],

  // ── The computer it runs on: one that has used Specrails for a while, and is not busy ──
  ['GET', '/api/interface', () => ({ level: 'full', levelSource: 'app', baseline: 'existing', effective: 'full', concepts: { board: true, specs: true, rails: true }, revealed: [], hintsSeen: ['mission', 'spec', 'rail'] })],
  ['GET', '/api/attention-prefs', () => ({ enabled: true, categories: { question: true, review: true, failed: true, budget: true, done: true }, sound: false, dockBadge: true, mutedProjects: [] })],
  ['GET', '/api/cloud', () => ({ cloud: { enabled: false } })],
  ['GET', '/api/onboarding/sample', () => ({ catalog: [], sample: null, defaultParentDir: '/Users/demo/code', launch: { ready: false, reason: 'no_provider', preset: null, localPreset: null } })],
  ['GET', '/api/user-environment', () => ({ carry: true, providers: [] })],
  ['GET', '/api/resources', () => ({ measuredAt: Date.now(), supported: true, totals: { cpuPercent: 0, memoryBytes: 0, processCount: 0 }, categories: [], cpuCores: 10 })],
  ['GET', '/api/diagnostics/crashes', () => ({ notices: [] })],
  ['GET', `(?:/api/terminal-settings|${ours}/terminal-settings)`, () => ({ fontFamily: "'DM Mono', ui-monospace, Menlo, monospace", fontSize: 12, renderMode: 'auto', copyOnSelect: false, shellIntegrationEnabled: true, notifyOnCompletion: true, imageRendering: true, longCommandThresholdMs: 60_000, browserShortcutUrl: 'https://specrails.dev', quickScript: '' })],

  // ── Missions ──
  ['GET', '/api/agent/conversations', (_params, _body, query) => ({ conversations: missionWorld.list().filter(item => query.get('archiveScope') === 'archived' ? item.archivedAt : !item.archivedAt) })],
  ['POST', '/api/agent/conversations', (_params, body) => ({ conversation: missionWorld.open(null, {
    projectId: typeof body.pinnedProjectId === 'string' ? body.pinnedProjectId : null, ...(body.opening ? { opening: String((body.opening as Body).text ?? '') } : {}),
  }) })],
  ['GET', '/api/agent/active-turns', () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: missionWorld.activeTurns().map(conversationId => ({ conversationId, startedAt: new Date().toISOString() })), sessions: [] })],
  ['GET', '/api/agent/favorites', () => ({ conversationIds: missionWorld.list().filter(item => item.favorite).map(item => item.id) })],
  ['GET', '/api/agent/conversations/trash', (_params, _body, query) => ({
    items: missionWorld.trashed().filter(({ conversation }) => !query.get('projectId') || conversation.pinned_project_id === query.get('projectId'))
      .map(({ conversation, deletedAt }) => ({ conversation, deletedAt, purgeAt: new Date(Date.parse(deletedAt) + 30 * 86_400_000).toISOString() })), retentionDays: 30,
  })],
  ['GET', '/api/agent/search', (_params, _body, query) => ({ results: search(query.get('q') ?? '') })],
  ['DELETE', mission, ([id]) => { if (!missionWorld.remove(id!)) missing('conversation_not_found'); return { ok: true } }],
  ['POST', `${mission}/restore`, ([id]) => ({ conversation: missionWorld.restore(id!) ?? missing('conversation_not_found') })],
  ['GET', mission, ([id]) => missionWorld.snapshot(id!) ?? missing('conversation_not_found')],
  ['PATCH', mission, ([id], body) => ({ conversation: missionWorld.update(id!, missionPatch(body)) ?? missing('conversation_not_found') })],
  ['GET', `${mission}/usage`, ([id]) => usageOf(id!)],
  ['GET', `${mission}/subagents`, () => ({ subagents: [], session: null })],
  ['GET', `${mission}/attachments`, () => ({ attachments: [] })],
  ['GET', `${mission}/files`, () => ({ scope: 'none', matches: [] })],
  ['POST', `${mission}/send`, ([id], body) => {
    if (!missionWorld.get(id!)) missing('conversation_not_found')
    return { accepted: true, ...missionWorld.person(id!, String(body.text ?? ''), typeof body.queueId === 'string' ? body.queueId : undefined, stage => answerPerson({ conversation: missionWorld.get(id!)!, text: String(body.text ?? ''), stage, define })) }
  }],
]
/** Asked only in a scene that says what was spent: the others keep the fixtures. */
const spendingRoutes: typeof routes = [
  ['GET', `${ours}/spending`, ([id], _body, query) => spendingWorld.spending(id!, query)],
  ['GET', `${ours}/invocations`, ([id], _body, query) => spendingWorld.invocations(id!, query)],
  ['GET', `${ours}/budget/caps`, ([id]) => spendingWorld.limits(id!)],
  ['PATCH', `${ours}/budget`, (_params, body) => { spendingWorld.setLimits(body); return { ok: true } }],
  ['GET', '/api/budget/caps', () => spendingWorld.limits(null)],
  ['GET', '/api/analytics', (_params, _body, query) => spendingWorld.everything(query)],
]
const compile = (list: typeof routes) => list.map(([method, path, handler]) => ({ method, pattern: new RegExp(`^${path}/?$`), handler }))
const compiled = compile([...spendingRoutes, ...routes])

/** What a scene that says nothing about money has spent: on its own Specs and missions. */
function spendingOf({ projects = [DEMO_PROJECT], homes = {}, records, missions }: Scene): SpendingSeed {
  return {
    projects: projects.map(({ id, name }) => ({
      id, name, weight: 0.4,
      specs: records.filter(record => (homes[record.id] ?? DEMO_PROJECT.id) === id).map(({ id, title }) => ({ id, title })),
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
    missionWorld.reset({ pace: scenePace, onWork: conversationId => broadcast({ type: 'agent_usage', conversationId, usage: usageOf(conversationId) }) })
    projectWorld.reset(next)
    settingsWorld.reset()
    jiraWorld.reset(next.jira)
    pluginsWorld.reset()
    spendingWorld.reset(next.spending ?? spendingOf(next))
    intentWorld.reset(next, { pace: scenePace })
    for (const { conversation, messages } of next.missions) missionWorld.add(conversation, messages)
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
        return { status: 200, body: await historyWorld.asPerson(() => route.handler(match.slice(1).map(decodeURIComponent), body, searchParams)) }
      } catch (error) {
        if (error instanceof SpecRecordError) return { status: 409, body: { error: error.code, detail: error.message, details: error.details ?? [] } }
        if (error instanceof SpecChainError) return { status: error.code.startsWith('unknown') ? 404 : 409, body: { error: error.code, detail: error.message, details: error.details ?? [] } }
        if (error instanceof DemoRefusal) return { status: error.status, body: { error: error.code, detail: error.message, ...(error.needs ? { needs: error.needs } : {}) } }
        throw error
      }
    }
    return null
  },
}
