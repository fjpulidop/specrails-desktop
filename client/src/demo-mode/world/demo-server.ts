/**
 * The demo's server: the answers the app's Spec, mission and board calls get in a scene.
 *
 * It is asked before the static fixtures (`demo-api.ts`). A path it does not know is left to
 * them; a change the Spec rules refuse is answered with the same body the real routes give.
 */
import { boardStatus, discardSpec, decideAmendment, restoreSpec, setRepositories, setRule, SpecRecordError, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { demoSpecRules } from '../fixtures/specs'
import { broadcast } from './live'
import { missionWorld } from './mission-world'
import { buildWorld, deliver, DemoRefusal } from './build-world'
import { DEMO_PROJECT } from './project'
import type { Scene } from './scene'
import { intentActions, recordView, specWorld, standingView, summarize } from './spec-world'

export interface DemoAnswer { status: number; body: unknown }
type Body = Record<string, unknown>
type Handler = (params: string[], body: Body, query: URLSearchParams) => unknown | Promise<unknown>

let scene: Scene | undefined
let watching: (() => void) | undefined

const missing = (what: string): never => { throw new DemoRefusal(what, `${what} not found`, 404) }
const specOf = (id: string): SpecRecord => specWorld.get(Number(id)) ?? missing('spec_not_found')
const state = (record: SpecRecord) => standingView(record, buildWorld.facts(record), buildWorld.standing(record))
/** A reader or a checker takes a moment: the app shows its own progress meanwhile. */
const thinking = (ms: number): Promise<void> => new Promise(resolve => { window.setTimeout(resolve, scenePace * ms) })
let scenePace = 1

/** What a mission has consumed: plausible for its length, and it grows as the agent works. */
function usageOf(conversationId: string) {
  const spoken = missionWorld.messages(conversationId).filter(row => row.role === 'assistant').length
  const record = specWorld.ofConversation(conversationId), build = record ? buildWorld.facts(record).usage : undefined
  const steps = spoken * 3 + missionWorld.work(conversationId)
  const outputTokens = steps * 640, cacheReadTokens = steps * 21_000, inputTokens = steps * 1_050, cacheWriteTokens = steps * 3_000
  const tokens = { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens }, processedTokens = inputTokens + cacheWriteTokens + outputTokens
  const costUsd = Math.round((spoken * 0.09 + (build?.spentUsd ?? 0)) * 100) / 100, model = 'claude-sonnet-5-5'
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
  return record ? { ...ticket, title: record.title, status: boardStatus(record.state), updated_at: record.updatedAt } : ticket
})

const project = '/api/projects/[^/]+', ticket = `${project}/tickets/(\\d+)`, mission = '/api/agent/conversations/([^/]+)'

const routes: Array<[method: string, path: string, handler: Handler]> = [
  // ── The Spec and its Intent ──
  ['GET', `${ticket}/build/state`, ([id]) => state(specOf(id!))],
  ['GET', `${ticket}/record`, ([id]) => recordView(specOf(id!))],
  ['PUT', `${ticket}/record/intent`, ([id], body) => recordView(intentActions.edit(Number(id), body))],
  ['POST', `${ticket}/record/accept`, ([id], body) => recordView(intentActions.accept(Number(id), Array.isArray(body.ids) ? body.ids.map(String) : undefined))],
  ['POST', `${ticket}/record/marks/([^/]+)/dismiss`, ([id, mark]) => recordView(intentActions.dismiss(Number(id), mark!))],
  ['POST', `${ticket}/record/marks/([^/]+)/answer`, ([id, mark], body) => recordView(intentActions.answer(Number(id), mark!, body))],
  ['POST', `${ticket}/record/check`, async ([id]) => { await thinking(2_400); return recordView(intentActions.check(Number(id), scene!.reader)) }],
  ['POST', `${ticket}/record/save`, async ([id]) => {
    if (state(specOf(id!)).unread) await thinking(2_400)
    return { ...recordView(intentActions.save(Number(id), scene!.reader)), saved: true }
  }],
  ['POST', `${ticket}/record/discard`, ([id]) => recordView(specWorld.change(Number(id), discardSpec))],
  ['POST', `${ticket}/record/restore`, ([id]) => recordView(specWorld.change(Number(id), restoreSpec))],
  ['PUT', `${ticket}/record/repositories`, ([id], body) => recordView(specWorld.change(Number(id), (record, now) => setRepositories(record, (body.repositories as string[]) ?? [], now)))],
  ['PUT', `${ticket}/record/rules/([^/]+)`, ([id, rule], body) => recordView(specWorld.change(Number(id), (record, now) => setRule(record, rule!, body.value, now)))],
  ['POST', `${ticket}/record/amendments/([^/]+)/decide`, ([id, amendment], body) => recordView(specWorld.change(Number(id), (record, now) => decideAmendment(record, amendment!, body.accept === true, now)))],

  // ── Building and delivering ──
  ['POST', `${ticket}/build/start`, ([id], body) => {
    const record = buildWorld.start(Number(id), body.mode === 'alone' ? 'alone' : 'live', typeof body.conversationId === 'string' ? body.conversationId : undefined)
    return { record, summary: summarize(record), created: true }
  }],
  ['POST', `${ticket}/build/verify`, async ([id]) => { await thinking(2_000); await buildWorld.verify(Number(id)); return { verification: state(specOf(id!)).verification } }],
  ['POST', `${ticket}/build/review`, async ([id]) => { await thinking(2_600); buildWorld.review(Number(id)); const { reviews } = specOf(id!); return { round: reviews[reviews.length - 1] } }],
  ['POST', `${ticket}/build/deliver`, async ([id], body) => {
    await thinking(1_800)
    const { delivery } = deliver(Number(id), body.acceptOpenFindings === true)
    return { delivered: true, pullRequests: delivery!.pullRequests }
  }],
  ['GET', `${ticket}/build/merge`, ([id]) => ({ merge: buildWorld.merge(specOf(id!)) })],
  ['POST', `${ticket}/build/merge`, async ([id]) => { await thinking(1_200); return buildWorld.confirmMerge(Number(id)) }],

  // ── The project's lists ──
  ['GET', ticket, ([id]) => ({ ticket: tickets().find(item => item.id === Number(id)) ?? missing('ticket_not_found'), revision: 1 })],
  ['GET', `${project}/tickets`, () => ({ tickets: tickets(), revision: 1 })],
  ['GET', `${project}/spec-records`, () => ({ records: specWorld.all().map(summarize) })],
  ['GET', `${project}/spec-rails`, () => ({ rails: buildWorld.rails(), capacity: 2 })],
  ['GET', `${project}/spec-chains`, () => ({ chains: [] })],
  ['GET', `${project}/conversations/([^/]+)/plan`, () => ({ chain: null })],
  ['GET', `${project}/conversations/([^/]+)/spec`, ([id]) => {
    const record = specWorld.ofConversation(id!) ?? missing('spec_not_found')
    return { id: record.id, state: record.state, summary: summarize(record) }
  }],

  // ── Missions ──
  ['GET', '/api/agent/conversations', (_params, _body, query) => ({ conversations: missionWorld.list().filter(item => query.get('archiveScope') === 'archived' ? item.archivedAt : !item.archivedAt) })],
  ['GET', '/api/agent/active-turns', () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: missionWorld.activeTurns().map(conversationId => ({ conversationId, startedAt: new Date().toISOString() })), sessions: [] })],
  ['GET', '/api/agent/favorites', () => ({ conversationIds: missionWorld.list().filter(item => item.favorite).map(item => item.id) })],
  ['GET', mission, ([id]) => missionWorld.snapshot(id!) ?? missing('conversation_not_found')],
  ['PATCH', mission, ([id], body) => ({ conversation: missionWorld.update(id!, body) ?? missing('conversation_not_found') })],
  ['GET', `${mission}/usage`, ([id]) => usageOf(id!)],
  ['GET', `${mission}/subagents`, () => ({ subagents: [], session: null })],
  ['GET', `${mission}/attachments`, () => ({ attachments: [] })],
  ['GET', `${mission}/files`, () => ({ scope: 'none', matches: [] })],
  ['POST', `${mission}/send`, ([id], body) => {
    if (!missionWorld.get(id!)) missing('conversation_not_found')
    return { accepted: true, ...missionWorld.person(id!, String(body.text ?? ''), typeof body.queueId === 'string' ? body.queueId : undefined, async stage => { await stage.say(scene!.reply) }) }
  }],
]
const compiled = routes.map(([method, path, handler]) => ({ method, pattern: new RegExp(`^${path}/?$`), handler }))

export const demoServer = {
  /** Puts a scene on: its missions, Specs and cards replace whatever was there. */
  open(next: Scene, options: { pace?: number } = {}): void {
    watching?.()
    scene = next
    scenePace = options.pace ?? 1
    missionWorld.reset({ pace: scenePace, onWork: conversationId => broadcast({ type: 'agent_usage', conversationId, usage: usageOf(conversationId) }) })
    for (const { conversation, messages } of next.missions) missionWorld.add(conversation, messages)
    specWorld.reset(next.records, demoSpecRules)
    buildWorld.reset(next.builds)
    // Whatever changes a Spec, the open screens learn it as they do from the server.
    watching = specWorld.onChange(record => {
      broadcast({ type: 'spec_record_updated', projectId: DEMO_PROJECT.id, ticketId: record.id, summary: summarize(record) })
      const card = tickets().find(item => item.id === record.id)
      if (card) broadcast({ type: 'ticket_updated', projectId: DEMO_PROJECT.id, ticket: card })
    })
  },
  get scene(): Scene | undefined { return scene },
  /** The answer to one call, or null when it is not one the world knows. */
  async answer(method: string, url: string, body: Body): Promise<DemoAnswer | null> {
    if (!scene) return null
    const { pathname, searchParams } = new URL(url, window.location.origin)
    for (const route of compiled) {
      const match = route.method === method ? route.pattern.exec(pathname) : null
      if (!match) continue
      try {
        return { status: 200, body: await route.handler(match.slice(1).map(decodeURIComponent), body, searchParams) }
      } catch (error) {
        if (error instanceof SpecRecordError) return { status: 409, body: { error: error.code, detail: error.message, details: error.details ?? [] } }
        if (error instanceof DemoRefusal) return { status: error.status, body: { error: error.code, detail: error.message } }
        throw error
      }
    }
    return null
  },
}
