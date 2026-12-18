import fs from 'fs'
import { specIntentOf } from '../../../modules/specs/domain/intent'
import { phoneSpec } from './mission-phone-spec'
import { asRecord, clip } from '../core/text'
import { launchForecast, scaledCost, turnCostFromLedger } from '../core/forecast'
import path from 'path'
import { randomUUID } from 'crypto'
import { z } from 'zod'
import { defineTool, type PreviewInput, type V2ActionDef, type V2CallContext } from '../core/registry'
import { F, WRITE_FIELDS, optionsOf, resolveFields } from '../core/views'
import { waitMsOf as boundedWaitMs } from '../core/bus'
import { V2ToolError, isV2Result, oneLine, result } from '../core/envelope'
import { decodeCursor, encodeCursor, pageOf } from '../core/cursor'
import { formatRef, parseRef, type Ref } from '../core/refs'
import { neutralize, untrusted } from '../core/untrusted'
import { shortHash } from '../core/canonical'
import { approxTokens } from '../core/size-guard'
import { choicesFromState, type ChoicePoint } from '../core/choices'
import type { DecisionState } from '../core/decision-state'
import { apiCall } from '../../tools/types'
import { railsSnapshot } from './runs'
import { loadOrGenerateToken } from '../../../auth'
import { FLOW_SPEC_LOOP_ID, type IntentSession } from '../../../modules/intent'
import type { ProjectRow } from '../../../desktop-db'
import type { WsMessage } from '../../../types'
import { MOBILE_MISSION_LIST_MAX, missionSnapshot, mobileAttachmentView, mobileMissionList, snapshotSince, type SentSnapshot } from '../../../modules/missions/runtime/mobile-view'
import { parseMissionPlanRow } from '../../../modules/missions/runtime/mission-plan'
import {
  coerceFlowOffer, coerceRailLaunch, type RailLaunchProposal, intentDraftOf, openLimit, parseCardId, projectCards, projectIntentState, projectMissionState, replyFor,
  type MessageLike, type MissionCard, type MissionDeliveryHoldFacts, type MissionFacts,
} from '../projectors/mission-state'

/**
 * WP7. `specrails_missions`: missions (the app's agent conversations), their
 * cards, queue, attachments and sub-agents, Intent sessions, and the legacy
 * per-project Explore chats. Thin over the routes the app itself uses:
 * `/api/agent/*` (agent-chat-router.ts), `/api/projects/:id/flow/*` (Intent
 * HTTP adapter, all 14 routes), `/api/projects/:id/chat/*`, the mission
 * resources and background-process routes, and the rails/CI routes a card's
 * own button calls. The server keeps every rule (archive-before-delete, live
 * missions, queue dispatch, Intent transitions).
 *
 * Refs: `mission:<conversationId>`, `intent:<project>/<flowId>` (a mission ref
 * also addresses its open Intent), `chat:<conversationId>` with `project`.
 * Mission text (messages, replies, titles, card prose, sub-agent output) is
 * model or person text: every such field is listed in `untrusted`.
 */

type Row = Record<string, unknown>
const record = asRecord
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(record) : []
const str = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const excerpt = (value: unknown, max = 200) => neutralize(oneLine(typeof value === 'string' ? value : '', max))
const minute = (iso: unknown) => typeof iso === 'string' ? iso.replace(/:\d\d(\.\d+)?Z$/, 'Z') : iso
const enc = encodeURIComponent

const MISSION_SECTIONS = ['messages', 'queue', 'cards', 'subagents', 'attachments', 'intent', 'links', 'resources', 'processes', 'plan', 'roles'] as const
const MESSAGE_CHARS = 2_000
/** `message` reads one message whole, up to this. */
const FULL_MESSAGE_CHARS = 40_000
/** The mission's reply is the conversation itself: it arrives whole, not as an excerpt. */
const REPLY_CHARS = 16_000
/** Room for a whole reply in the conversational actions (send, create with a goal, Intent's opening, a card reply). */
const CONVERSE_TOKENS = 6_000
const DEFAULT_MESSAGES = 10
const MESSAGES_BUDGET_SUMMARY = 800
const MESSAGES_BUDGET_DETAIL = 5_000
// A turn often takes 20–45 s: waiting the full window settles most of them in one call.
const WAIT_DEFAULT_MS = 45_000
const WAIT_MAX_MS = 45_000
const ATTACH_PATH_MAX = 25 * 1024 * 1024
const ATTACH_INLINE_MAX = 5 * 1024 * 1024
const SELECTION_CHARS = 8_000
const LIVE_CHARS = 600
const SETTLE_POLLS = 60
const SETTLE_POLL_MS = 125
const AGENT = '/agent/conversations'

// ── Targets ─────────────────────────────────────────────────────────────────

/** A mission ref, or an Intent ref (its mission: an Intent session is a mission's conversation). */
async function missionId(ctx: V2CallContext, args: Row): Promise<{ id: string; ref: Ref }> {
  if (parseRef(args.ref)?.kind === 'intent') {
    const target = ctx.v2.target(args, 'intent')
    const flow = record(record(await apiCall(ctx, 'GET', `/projects/${enc(target.project!.id)}/flow/${enc(target.id)}`)).flow)
    const id = typeof flow.conversationId === 'string' ? flow.conversationId : null
    if (!id) throw new V2ToolError('not_found', `No mission found for ${target.ref}.`)
    return { id, ref: formatRef('mission', id) }
  }
  const target = ctx.v2.target(args, 'mission')
  return { id: target.id, ref: target.ref }
}

const missionRef = (id: string) => formatRef('mission', id)

/** A mission an external MCP client creates is marked as such (Desktop shows where it came from). */
function mcpOrigin(ctx: V2CallContext): Row {
  const session = ctx.sessionState
  if (ctx.firstPartyAgent || session.external !== true) return {}
  let client: string | null = null
  try { client = session.clientName?.() ?? null } catch { /* unknown client */ }
  return { origin: 'mcp', ...(client ? { originClient: client } : {}) }
}

/** A mission must not message, stop or question itself (it would loop on its own turn). */
function refuseSelf(ctx: V2CallContext, id: string): void {
  if (ctx.firstPartyAgent && ctx.originConversationId === id) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.self'))
}

function projectOfPin(ctx: V2CallContext, pin: unknown): ProjectRow | null {
  if (typeof pin !== 'string') return null
  return ctx.v2.projects().find((row) => row.id === pin) ?? null
}

interface MissionRead {
  conversation: Row; messages: MessageLike[]; pending: Row[]; live: Row; session: Row | null; limitContinueAt: string | null
  /** The delivery supervisor's view (what holds the input, the last heal); absent on an older server. */
  supervisor: Row | null
  /** Autonomy that survives limits (defaults unless the mission changed them); absent on an older server. */
  autonomy: Row | null
}

/** The agent runs a turn it started on its own (no Desktop turn): `live.background` of the mission route. */
const agentTurnOf = (read: MissionRead) => read.live.isStreaming !== true && !!read.live.background && typeof read.live.background === 'object'

/** The supervisor's hold as the state's facts (null when nothing holds the input). */
function deliveryHoldOf(read: MissionRead): MissionDeliveryHoldFacts | null {
  const hold = record(read.supervisor?.hold)
  const kind = hold.kind
  if (kind !== 'input_waiting' && kind !== 'behind_agent_turn' && kind !== 'stuck') return null
  return { kind, since: str(hold.since), ...(typeof hold.queued === 'number' ? { queued: hold.queued } : {}) }
}

/** The mission's wait for its provider's network as the state's facts (null: it does not wait). */
function networkWaitOf(read: MissionRead): MissionFacts['networkWait'] {
  const wait = record(read.supervisor?.networkWait)
  if (!wait.key || typeof wait.since !== 'string' || typeof wait.deadline !== 'string') return null
  const mode = wait.mode === 'auto' || wait.mode === 'retry_once' || wait.mode === 'manual' ? wait.mode : 'manual'
  return { mode, paused: wait.paused === true, since: wait.since, deadline: wait.deadline, nextProbeAt: str(wait.nextProbeAt), provider: String(wait.provider ?? ''), queued: typeof wait.queued === 'number' ? wait.queued : 0 }
}

/** The compact supervisor view `get` returns (null when nothing holds the input and nothing was healed). */
function supervisorView(read: MissionRead): Row | null {
  const supervisor = record(read.supervisor)
  const hold = record(supervisor.hold)
  const heal = record(supervisor.lastHeal)
  const auto = record(supervisor.autoContinue)
  const plan = planNudgeView(supervisor.plan)
  const view: Row = {
    ...(hold.kind ? { hold: { kind: hold.kind, ...(hold.stage ? { stage: hold.stage } : {}), since: minute(hold.since), ...(typeof hold.queued === 'number' && hold.queued ? { queued: hold.queued } : {}) } } : {}),
    ...(heal.action ? { lastHeal: { action: heal.action, at: minute(heal.at), ...(heal.detail ? { detail: clip(String(heal.detail), 300) } : {}) } } : {}),
    ...(auto.pending === true ? { autoContinuePending: { reason: auto.reason ?? null } } : {}),
    ...(plan ? { plan } : {}),
    ...(networkWaitOf(read) ? { networkWait: (() => { const wait = record(supervisor.networkWait); return { mode: wait.mode, ...(wait.paused === true ? { paused: true } : {}), since: minute(wait.since), until: minute(wait.deadline), ...(wait.nextProbeAt ? { nextProbe: minute(wait.nextProbeAt) } : {}), provider: wait.provider, ...(typeof wait.reason === 'string' ? { reason: clip(wait.reason, 200) } : {}), ...(typeof wait.queued === 'number' && wait.queued ? { queued: wait.queued } : {}) } })() } : {}),
  }
  return Object.keys(view).length ? view : null
}

/**
 * The stale-plan reminder as the supervisor view shows it: the plan is stale,
 * a reminder waits (for its 15-minute cap or for a running turn), the last one
 * sent (steps by number). Null when there is nothing to say.
 */
function planNudgeView(value: unknown): Row | null {
  const nudge = record(value)
  const hold = record(nudge.hold)
  const last = record(nudge.last)
  const view: Row = {
    ...(nudge.stale === true ? { stale: true } : {}),
    ...(hold.waitsOn ? { reminderHeld: { waitsOn: hold.waitsOn, reasons: hold.reasons, steps: hold.steps, ...(hold.until ? { until: minute(hold.until) } : {}) } } : {}),
    ...(last.at ? { lastReminder: { at: minute(last.at), reasons: last.reasons, steps: last.steps } } : {}),
  }
  return Object.keys(view).length ? view : null
}

/**
 * The mission's effective plan as MCP shows it: the agent's steps with the
 * Specrails overlay (each step's effective status, the agent's own when it
 * differs, the helpers linked to it), who changed it last (`source`) and
 * whether it is stale. `full` lists every step; otherwise the finished ones
 * are only counted.
 */
function planView(value: unknown, options: { stale: boolean; full: boolean }): Row | null {
  const plan = parseMissionPlanRow({ kind: 'mission-plan', v: 2, ...record(value) })
  if (!plan) return null
  const done = plan.steps.filter((step) => step.status === 'completed').length
  const steps = plan.steps.flatMap((step, index) => options.full || step.status !== 'completed' ? [{
    id: step.id, n: index + 1, step: excerpt(step.content, 240), status: step.status,
    ...(step.agentStatus ? { agentStatus: step.agentStatus } : {}),
    ...(step.helpers?.length ? { helpers: step.helpers.map((helper) => ({ kind: helper.kind, id: helper.id, state: helper.state, ...(helper.label ? { label: excerpt(helper.label, 60) } : {}), ...(helper.ref ? { ref: helper.ref } : {}) })) } : {}),
  }] : [])
  return {
    ...(plan.title ? { title: plan.title } : {}), done, total: plan.steps.length, source: plan.source,
    ...(options.stale ? { stale: true } : {}), steps, at: plan.at, ...(plan.agentAt ? { agentAt: plan.agentAt } : {}),
  }
}

/** The latest plan row in the mission's messages (the open plan rides `get` and `intent_get`), or null when finished or absent. */
function openPlanOf(read: MissionRead): Row | null {
  for (let index = read.messages.length - 1; index >= 0; index--) {
    const message = read.messages[index]!
    if (message.role !== 'system' || !message.content.includes('"mission-plan"')) continue
    const plan = parseMissionPlanRow(message.content)
    if (!plan) continue
    if (plan.steps.every((step) => step.status === 'completed')) return null
    return planView(plan, { stale: record(record(read.supervisor).plan).stale === true, full: false })
  }
  return null
}

const PLAN_MARKS = ['/data/plan/title', '/data/plan/steps/*/step', '/data/plan/steps/*/helpers/*/label'] as const

/**
 * The compact autonomy view `get` returns, only when there is something to say:
 * the mission's settings were changed, or it continued on its own in the last
 * 24 h. The defaults need no configuration and cost no tokens.
 */
function autonomyView(read: MissionRead): Row | null {
  const autonomy = record(read.autonomy)
  const settings = record(autonomy.settings)
  if (!Object.keys(settings).length) return null
  const overrides = record(autonomy.overrides)
  const continues = Array.isArray(autonomy.continues) ? autonomy.continues : []
  if (!Object.keys(overrides).length && !continues.length) return null
  return { ...settings, applies: autonomy.applies === true, continuesToday: continues.length, ...(Object.keys(overrides).length ? { changed: Object.keys(overrides) } : {}) }
}

/** The mission's route body as this tool reads it. */
function missionRead(body: Row): MissionRead {
  return {
    conversation: record(body.conversation),
    messages: rows(body.messages).map((message) => ({
      id: String(message.id), role: String(message.role), content: typeof message.content === 'string' ? message.content : '',
      intents: Array.isArray(message.intents) ? message.intents as MessageLike['intents'] : [], created_at: String(message.created_at ?? ''),
      ...(Array.isArray(message.attachment_ids) && message.attachment_ids.length ? { attachments: message.attachment_ids.length } : {}),
    })) as MessageLike[],
    pending: rows(body.pendingMessages),
    live: record(body.live),
    session: body.session ? record(body.session) : null,
    limitContinueAt: str(body.limitContinueAt),
    supervisor: body.supervisor ? record(body.supervisor) : null,
    autonomy: body.autonomy ? record(body.autonomy) : null,
  }
}

/** The running sub-agents and the newest finished are enough here (it shows the newest 25). */
const RECENT_SUBAGENTS = '?subagents=recent'

async function readMission(ctx: V2CallContext, id: string): Promise<MissionRead> {
  return missionRead(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}${RECENT_SUBAGENTS}`)))
}

function missionState(ctx: V2CallContext, id: string, read: MissionRead, cards: MissionCard[], flow?: { ref: Ref; state: string; session?: IntentSession } | null): DecisionState {
  const row = projectOfPin(ctx, read.conversation.pinned_project_id)
  return ctx.v2.state(projectMissionState({
    ref: missionRef(id), conversationId: id, updatedAt: String(read.conversation.updated_at ?? ''), archived: Boolean(read.conversation.archivedAt),
    busy: read.live.isStreaming === true, agentTurn: agentTurnOf(read), deliveryHold: deliveryHoldOf(read), networkWait: networkWaitOf(read), queued: read.pending.length, cards, limitContinueAt: read.limitContinueAt,
    limit: openLimit(read.messages), projectSlug: row?.slug ?? null, flow: flow ?? null,
  }))
}

/** `options.autonomy` of `update`: the PATCH body of the mission's autonomy (validated here, clamped by the server). */
function autonomyPatch(ctx: V2CallContext, value: unknown): Row {
  const raw = record(value)
  if (raw.reset === true) return { reset: true }
  const patch: Row = {}
  if (typeof raw.autoContinue === 'boolean') patch.autoContinue = raw.autoContinue
  if (typeof raw.planNudge === 'boolean') patch.planNudge = raw.planNudge
  for (const key of ['maxAutoContinuesPerDay', 'backgroundMaxHours', 'planStaleMinutes'] as const) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.autonomy_invalid'))
    patch[key] = raw[key]
  }
  if (!Object.keys(patch).length) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.autonomy_invalid'))
  return patch
}

/** The lean row every mission listing returns. */
function missionItem(ctx: V2CallContext, conversation: Row, live: { running: Set<string>; background: Set<string> }): Row {
  const id = String(conversation.id)
  const row = projectOfPin(ctx, conversation.pinned_project_id)
  const usage = record(conversation.contextUsage)
  return {
    ref: missionRef(id),
    title: str(conversation.title) ?? null,
    ...(row ? { project: row.slug } : {}),
    provider: conversation.provider ?? null,
    ...(conversation.model ? { model: conversation.model } : {}),
    ...(conversation.reasoning_effort ? { effort: conversation.reasoning_effort } : {}),
    status: live.running.has(id) ? 'running' : live.background.has(id) ? 'background' : 'idle',
    ...(conversation.archivedAt ? { archived: true } : {}),
    ...(conversation.favorite === true ? { favorite: true } : {}),
    ...(typeof usage.percent === 'number' ? { contextPct: usage.percent } : {}),
    updated: minute(conversation.updated_at),
  }
}

async function liveSets(ctx: V2CallContext): Promise<{ running: Set<string>; background: Set<string> }> {
  const turns = record(await apiCall(ctx, 'GET', '/agent/active-turns'))
  return {
    running: new Set(rows(turns.turns).map((turn) => String(turn.conversationId))),
    background: new Set(rows(turns.sessions).filter((session) => session.residentPhase !== 'idle' || Number(session.liveSubagents) > 0).map((session) => String(session.conversationId))),
  }
}

const brief = (card: MissionCard): Row => ({ id: card.id, kind: card.kind, ...(card.decisions ? { decisions: card.decisions } : {}), ...(card.decided ? { decided: card.decided } : {}) })

function messageView(message: MessageLike & { attachments?: number }): Row {
  if (message.role === 'system') {
    let kind = 'system'
    try { kind = String(record(JSON.parse(message.content)).kind ?? 'system') } catch { /* plain system row */ }
    return { id: message.id, role: 'system', card: kind, at: minute(message.created_at) }
  }
  // A long message is cut here; `message` (options.message=<id>) reads it whole.
  const truncated = message.content.length > MESSAGE_CHARS
  return { id: message.id, role: message.role, at: minute(message.created_at), text: neutralize(clip(message.content, MESSAGE_CHARS)), ...(truncated ? { truncated: true, chars: message.content.length } : {}), ...(message.attachments ? { attachments: message.attachments } : {}) }
}

/** Runs, specs and deliveries the mission's cards name. */
function linksOf(cards: readonly MissionCard[], slug: string | null, flowTicket?: number | null): Row {
  if (!slug) return {}
  const runs = new Set<string>(); const specs = new Set<number>(); const deliveries = new Set<string>()
  for (const card of cards) {
    for (const id of Array.isArray(card.data.runIds) ? card.data.runIds : []) if (typeof id === 'string') runs.add(id)
    if (typeof card.data.runId === 'string') runs.add(card.data.runId)
    for (const id of Array.isArray(card.data.ticketIds) ? card.data.ticketIds : []) if (typeof id === 'number') specs.add(id)
    if (typeof card.data.ticketId === 'number') specs.add(card.data.ticketId)
    for (const key of ['prDeliveryId', 'deliveryId']) if (typeof card.data[key] === 'string') deliveries.add(card.data[key] as string)
  }
  if (typeof flowTicket === 'number') specs.add(flowTicket)
  return {
    ...(runs.size ? { runs: [...runs].slice(-20).map((id) => formatRef('run', id, slug)) } : {}),
    ...(specs.size ? { specs: [...specs].slice(-20).map((id) => formatRef('spec', id, slug)) } : {}),
    ...(deliveries.size ? { deliveries: [...deliveries].slice(-20).map((id) => formatRef('delivery', id, slug)) } : {}),
  }
}

// ── Messages paging ─────────────────────────────────────────────────────────

/**
 * Newest messages first page (default 10), older on the cursor; or, with
 * `options.after`, every message after that one (oldest first) — the
 * continuation of a `send` that returned before the reply.
 */
function pageMessages(args: Row, id: string, messages: readonly MessageLike[], budgetTokens?: number): { items: Row[]; page: { cursor: string | null; total: number; truncated: boolean } } {
  const key = `m:${id}`
  const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, args.limit), 100) : DEFAULT_MESSAGES
  const after = str(optionsOf(args).after)
  if (after) {
    const index = messages.findIndex((message) => message.id === after)
    if (index < 0) throw new V2ToolError('not_found', `No message ${after} in this mission.`)
    const tail = messages.slice(index + 1)
    const { items, page } = pageOf(tail, { cursor: args.cursor, limit, key: `${key}:a:${after}`, defaultLimit: DEFAULT_MESSAGES })
    return { items: items.map(messageView), page }
  }
  const state = decodeCursor(args.cursor, key)
  const fromEnd = state?.offset ?? 0
  const end = Math.max(0, messages.length - fromEnd)
  // Newest first, within the view's token budget (so the size guard never cuts the newest messages).
  const budget = budgetTokens ?? MESSAGES_BUDGET_SUMMARY
  const views: Row[] = []
  let used = 0
  for (let i = end - 1; i >= Math.max(0, end - limit); i--) {
    const view = messageView(messages[i])
    used += approxTokens(JSON.stringify(view)) + 1
    if (used > budget && views.length) break
    views.unshift(view)
  }
  const start = end - views.length
  const slice = views
  return {
    items: slice,
    page: { cursor: start > 0 ? encodeCursor({ offset: fromEnd + slice.length, path: '/messages', key }) : null, total: messages.length, truncated: start > 0 },
  }
}

// ── Waiting for a reply ─────────────────────────────────────────────────────

interface Settled { status: 'replied' | 'failed' | 'pending'; messageId?: string; text?: string; error?: string }

function waitMsOf(args: Row): number {
  const raw = optionsOf(args).waitMs
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return WAIT_DEFAULT_MS
  return Math.min(Math.max(0, Math.floor(raw)), WAIT_MAX_MS)
}

/**
 * Starts a turn and waits (bounded) for its settling event. The listener is
 * attached before the request so a fast reply is never missed. A queued input
 * settles on the first reply after it starts (`agent_input_started` with its
 * queueId); the current turn's reply does not count.
 */
async function sendAndWait(ctx: V2CallContext, conversationId: string, start: () => Promise<Row>, options: { waitMs: number; queueId: string | null; done: string[]; failed: string[]; started?: string[]; waitsFor?: () => boolean }): Promise<{ response: Row; settled: Settled }> {
  let response: Row | null = null
  let started = false
  let resolve: ((settled: Settled) => void) | null = null
  const settledPromise = new Promise<Settled>((done) => { resolve = done })
  const early: WsMessage[] = []
  const handle = (msg: WsMessage) => {
    const m = msg as unknown as Row
    if (m.conversationId !== conversationId) return
    if (response === null) { early.push(msg); return }
    if (!started && (options.started ?? []).includes(String(m.type)) && m.queueId === options.queueId) { started = true; return }
    if (!started) return
    if (options.done.includes(String(m.type)) && typeof m.fullText === 'string') resolve?.({ status: 'replied', ...(typeof m.messageId === 'string' ? { messageId: m.messageId } : {}), text: m.fullText })
    else if (options.failed.includes(String(m.type))) resolve?.({ status: 'failed', error: String(m.error ?? 'failed') })
  }
  const unsubscribe = options.waitMs > 0 && ctx.eventBus?.onMessage ? ctx.eventBus.onMessage(handle) : null
  try {
    response = await start()
    // The same text within seconds is the message already admitted: follow that one.
    if (typeof response.duplicateOf === 'string') options.queueId = response.duplicateOf
    started = response.queued !== true
    for (const msg of early.splice(0)) handle(msg)
    if (!unsubscribe || options.waitsFor?.() === false) return { response, settled: { status: 'pending' } }
    let timer: NodeJS.Timeout | undefined
    const settled = await Promise.race([settledPromise, new Promise<Settled>((done) => { timer = setTimeout(() => done({ status: 'pending' }), options.waitMs) })])
    clearTimeout(timer)
    return { response, settled }
  } finally {
    unsubscribe?.()
  }
}

// ── Cost forecast ───────────────────────────────────────────────────────────

/**
 * The band of this mission's own provider-reported turn costs (last 10, at
 * least 3 billed turns in agent_invocations, estimates left out): median to max. Null = unknown,
 * which the confirmation protocol treats as above the threshold.
 */
export function missionForecast(ctx: V2CallContext, conversationId: string): [number, number] | null {
  // agent_invocations (desktop DB): the mission's provider-billed turns, newest first.
  return turnCostFromLedger(ctx.desktopDb,
    "SELECT total_cost_usd AS cost FROM agent_invocations WHERE conversation_id = ? AND surface = 'agent-chat' AND status = 'success' AND total_cost_usd_estimated = 0 AND total_cost_usd > 0 ORDER BY started_at DESC LIMIT 10",
    [conversationId], { minSamples: 3, low: 'median' })
}

/** A new mission's first turn: the machine's recent mission turns (no history of its own yet). */
export function newMissionForecast(ctx: V2CallContext): [number, number] | null {
  return turnCostFromLedger(ctx.desktopDb,
    "SELECT total_cost_usd AS cost FROM agent_invocations WHERE surface = 'agent-chat' AND status = 'success' AND total_cost_usd_estimated = 0 AND total_cost_usd > 0 ORDER BY started_at DESC LIMIT 10",
    [], { minSamples: 3, low: 'median' })
}

async function spendPreview(ctx: V2CallContext, args: Row, effectKey: string): Promise<PreviewInput> {
  const { id, ref } = await missionId(ctx, args)
  const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`)).conversation)
  return {
    effect: ctx.v2.t(effectKey, { title: str(conversation.title) ?? ref }),
    refs: [ref],
    version: `m${shortHash({ p: conversation.provider, m: conversation.model, e: conversation.reasoning_effort, a: conversation.archivedAt ?? null })}`,
    cost: { forecastUsd: missionForecast(ctx, id), runs: 1 },
  }
}

// ── Attachments ─────────────────────────────────────────────────────────────

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.csv': 'text/csv', '.html': 'text/html', '.log': 'text/plain',
}

async function readUpload(ctx: V2CallContext, args: Row): Promise<{ buffer: Buffer; name: string; type: string }> {
  const options = optionsOf(args)
  const file = String(options.file)
  let buffer: Buffer
  let name: string
  if (typeof options.base64 === 'string') {
    buffer = Buffer.from(options.base64, 'base64')
    name = path.basename(file)
    if (buffer.length > ATTACH_INLINE_MAX) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.file_too_large', { max: 5 }))
  } else {
    const resolved = path.resolve(file.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'))
    const stat = await fs.promises.stat(resolved).catch(() => null)
    if (!stat?.isFile()) throw new V2ToolError('not_found', ctx.v2.t('missions.error.file_missing', { file }))
    if (stat.size > ATTACH_PATH_MAX) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.file_too_large', { max: 25 }))
    buffer = await fs.promises.readFile(resolved)
    name = path.basename(resolved)
  }
  const type = typeof options.mimeType === 'string' ? options.mimeType : MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
  return { buffer, name, type }
}

async function upload(ctx: V2CallContext, id: string, file: { buffer: Buffer; name: string; type: string }): Promise<Row> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.type }), file.name)
  const timeout = AbortSignal.timeout(60_000)
  const res = await fetch(`http://127.0.0.1:${ctx.desktopPort}/api${AGENT}/${enc(id)}/attachments`, {
    method: 'POST', headers: { Authorization: `Bearer ${loadOrGenerateToken()}` }, body: form, signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
  })
  const body = record(await res.json().catch(() => ({})))
  if (!res.ok) throw new V2ToolError(res.status === 404 ? 'not_found' : 'invalid_input', `Upload refused (${res.status}): ${str(body.error) ?? 'unknown error'}`)
  return record(body.attachment)
}

const attachmentView = (a: Row): Row => ({ attachmentId: a.id, name: a.filename ?? a.name, type: a.mimeType ?? a.mimetype, size: a.size })

// ── Intent ──────────────────────────────────────────────────────────────────

interface IntentTarget { row: ProjectRow; flowId: string; ref: Ref; flow: IntentSession }

const flowBase = (row: ProjectRow) => `/projects/${enc(row.id)}/flow`
const intentRef = (row: ProjectRow, flowId: string) => formatRef('intent', flowId, row.slug)

/** An `intent:` ref, or a mission ref (its open or latest Intent, project from the pin or `project`). */
async function intentTarget(ctx: V2CallContext, args: Row): Promise<IntentTarget> {
  const parsed = parseRef(args.ref)
  if (parsed?.kind === 'intent') {
    const target = ctx.v2.target(args, 'intent')
    const flow = record(record(await apiCall(ctx, 'GET', `${flowBase(target.project!)}/${enc(target.id)}`)).flow) as unknown as IntentSession
    return { row: target.project!, flowId: target.id, ref: target.ref, flow }
  }
  const { id } = ctx.v2.target(args, 'mission', ['mission', 'intent'])
  const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`)).conversation)
  const row = projectOfPin(ctx, conversation.pinned_project_id) ?? ctx.v2.project(args)
  const flow = record(await apiCall(ctx, 'GET', `${flowBase(row)}/by-conversation/${enc(id)}`)).flow
  if (!flow) throw new V2ToolError('not_found', ctx.v2.t('missions.error.no_intent', { mission: missionRef(id) }), { next: [{ tool: 'specrails_missions', args: { action: 'intent_start', ref: missionRef(id) }, why: 'Start an Intent session in this mission.' }] })
  const session = record(flow) as unknown as IntentSession
  return { row, flowId: session.id, ref: intentRef(row, session.id), flow: session }
}

function intentView(target: IntentTarget): Row {
  const flow = target.flow
  return {
    ref: target.ref, mission: missionRef(flow.conversationId), state: flow.state,
    ...(flow.step ? { step: flow.step } : {}),
    ...(flow.branch ? { branch: flow.branch } : {}),
    // A multi-repository Intent: every other repository's worktree (same branch) and the merge order.
    ...(flow.companions?.length ? { repositories: [flow.repositoryId ?? `primary-${target.row.id}`, ...flow.companions.map((companion) => companion.repositoryId)] } : {}),
    ...(flow.launchOrder?.length ? { launchOrder: flow.launchOrder } : {}),
    ...(flow.ticketId ? { spec: formatRef('spec', flow.ticketId, target.row.slug) } : {}),
    ...(flow.deliveryId ? { delivery: formatRef('delivery', flow.deliveryId, target.row.slug) } : {}),
    ...(typeof flow.railIndex === 'number' ? { rail: formatRef('rail', flow.railIndex, target.row.slug) } : {}),
    ...(flow.specOrigin ? { specOrigin: flow.specOrigin } : {}),
    ...(flow.returnBriefing ? { returnBriefing: neutralize(clip(flow.returnBriefing, 1_200)) } : {}),
    updated: minute(flow.updatedAt),
  }
}

function intentState(ctx: V2CallContext, target: IntentTarget, busy?: boolean): DecisionState {
  return ctx.v2.state(projectIntentState(target.flow, { intent: target.ref, mission: missionRef(target.flow.conversationId) }, { now: new Date().toISOString(), ...(busy !== undefined ? { busy } : {}) }))
}

/** The tail of the running turn's streamed text (what the app shows live), or null. */
function liveTail(live: Row): string | null {
  const text = typeof live.streamingText === 'string' ? live.streamingText.trim() : ''
  return text ? neutralize(text.length > LIVE_CHARS ? `…${text.slice(-LIVE_CHARS)}` : text) : null
}

/**
 * What the Intent is doing now, read in one call: the running turn (and its
 * streamed tail), the agent's last reply with its pending choice, and the
 * preview apps it started (their URLs open in any browser).
 */
async function intentProgress(ctx: V2CallContext, target: IntentTarget): Promise<{ data: Row; busy: boolean; marks: string[] }> {
  if (!target.flow.conversationId) return { data: {}, busy: false, marks: [] }
  const read = await readMission(ctx, target.flow.conversationId).catch(() => null)
  const data: Row = {}
  const marks: string[] = []
  const busy = read?.live.isStreaming === true
  if (read) {
    const tail = busy ? liveTail(read.live) : null
    data.turn = { running: busy, ...(busy && read.live.startedAt ? { started: minute(read.live.startedAt) } : {}), ...(read.pending.length ? { queued: read.pending.length } : {}), ...(tail ? { live: tail } : {}) }
    if (tail) marks.push('/data/turn/live')
    const last = [...read.messages].reverse().find((message) => message.role === 'assistant')
    if (last) { data.lastReply = { id: last.id, at: minute(last.created_at), text: neutralize(clip(last.content, 800)) }; marks.push('/data/lastReply/text') }
    const pending = projectCards(read.messages, { busy, provider: String(read.conversation.provider ?? 'claude') }).filter((card) => card.pending)
    if (pending.length) data.pendingCards = pending.map(brief)
    // The effective plan while open: steps in progress, in review or blocked, their helpers, the stale flag.
    const plan = openPlanOf(read)
    if (plan) { data.plan = plan; marks.push(...PLAN_MARKS) }
  }
  try {
    const processes = rows(record(await apiCall(ctx, 'GET', `/projects/${enc(target.row.id)}/background-processes?chatId=${enc(target.flow.conversationId)}`)).processes)
    const apps = processes.filter((p) => String(p.flowId ?? '') === target.flowId && p.status === 'running')
      .map((p) => ({ pid: p.pid, command: neutralize(clip(String(p.command ?? ''), 200)), ...(Array.isArray(p.appUrls) && p.appUrls.length ? { appUrls: p.appUrls } : p.appUrl ? { appUrls: [p.appUrl] } : {}) }))
    if (apps.length) { data.apps = apps; marks.push('/data/apps/*/command') }
  } catch { /* processes are best effort */ }
  return { data, busy, marks }
}

async function intentResult(ctx: V2CallContext, target: IntentTarget, flowValue: unknown, summaryKey: string, extra: Row = {}, progress?: { busy: boolean; marks: string[] }): Promise<unknown> {
  const flow = record(flowValue)
  const session = (flow.id ? flow : target.flow) as unknown as IntentSession
  const next: IntentTarget = session.id && session.id !== target.flowId
    ? { row: target.row, flowId: session.id, ref: intentRef(target.row, session.id), flow: session }
    : { ...target, flow: session }
  const state = intentState(ctx, next, progress?.busy)
  return result({ ...intentView(next), ...extra }, {
    summary: ctx.v2.t(summaryKey, { ref: next.ref, state: state.label }),
    refs: { intent: next.ref, mission: missionRef(next.flow.conversationId) },
    state,
    untrusted: untrusted('/data/returnBriefing', ...(progress?.marks ?? [])),
  })
}

/**
 * Cost of an Intent step (core forecast helpers): `turn` reopens the mission's
 * agent session (its own billed turns), `launch` starts a rail run (the
 * project's launch forecast for the loop, implement by default).
 */
/** What the person calls an Intent: its spec's title, else its mission's, else the ref. */
async function intentName(ctx: V2CallContext, target: IntentTarget): Promise<string> {
  const quoted = (value: unknown) => typeof value === 'string' && value.trim() ? `«${clip(neutralize(value.trim()), 80)}»` : null
  try {
    if (target.flow.ticketId) {
      const ticket = record(record(await apiCall(ctx, 'GET', `/projects/${enc(target.row.id)}/tickets/${target.flow.ticketId}`)).ticket)
      const title = quoted(ticket.title)
      if (title) return title
    }
    if (target.flow.conversationId) {
      const title = quoted(record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(target.flow.conversationId)}`)).conversation).title)
      if (title) return title
    }
  } catch { /* the ref still names it */ }
  return target.ref
}

/** The Intent's repositories (from its diff) with no verification command configured or detected, by name. Never throws. */
async function repositoriesWithoutChecks(ctx: V2CallContext, row: ProjectRow, repositories: Row[]): Promise<string[]> {
  if (!repositories.length) return []
  try {
    const base = `/projects/${enc(row.id)}/agent-runtime`
    const [config, suggestions] = await Promise.all([
      apiCall(ctx, 'GET', `${base}/config`).then(record).catch(() => ({} as Row)),
      apiCall(ctx, 'GET', `${base}/verification-suggestions`).then(record),
    ])
    const covered = new Set([...rows(record(config.config).verification), ...rows(suggestions.suggestions)].map((check) => str(check.repositoryId)).filter(Boolean))
    const names = new Map(rows(suggestions.repositories).map((repository) => [str(repository.id), str(repository.name)]))
    return repositories.filter((repository) => str(repository.repositoryId) && !covered.has(str(repository.repositoryId)!))
      .map((repository) => str(repository.name) ?? names.get(str(repository.repositoryId)) ?? str(repository.repositoryId)!)
  } catch {
    return []
  }
}

async function intentPreview(ctx: V2CallContext, args: Row, effectKey: string, spend: 'turn' | 'launch' | null, resolved?: IntentTarget): Promise<PreviewInput> {
  const target = resolved ?? await intentTarget(ctx, args)
  const options = optionsOf(args)
  const launch = spend === 'launch' ? await launchForecast(ctx, target.row, { loopId: str(options.loopId) ?? FLOW_SPEC_LOOP_ID, provider: str(args.provider) ?? str(options.provider) }) : null
  const forecastUsd = spend === 'turn' ? missionForecast(ctx, target.flow.conversationId) : spend === 'launch' ? scaledCost(launch, 1) : null
  return {
    effect: ctx.v2.t(effectKey, { ref: await intentName(ctx, target), branch: target.flow.branch ?? '—' }),
    refs: [target.ref],
    version: intentState(ctx, target).version,
    ...(spend ? { cost: { forecastUsd, runs: 1, ...(launch?.basis === 'similar' ? { basis: 'similar' as const } : {}) } } : {}),
  }
}

function railIndexOf(ctx: V2CallContext, value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  const parsed = parseRef(value)
  if (parsed?.kind === 'rail' && /^\d+$/.test(parsed.id)) return Number(parsed.id)
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.rail_required'), { next: [{ tool: 'specrails_rails', args: { action: 'list' }, why: 'Pick a free rail.' }] })
}

/**
 * The rail an Intent hands off to: the one asked for, else the app's own pick
 * (the first free rail that carries no other spec), else a new rail (created
 * only by the handler; the preview says "a new rail").
 */
async function handOffRail(ctx: V2CallContext, target: IntentTarget, asked: unknown, opts: { create: boolean }): Promise<{ index: number | null }> {
  if (asked !== undefined && asked !== null && asked !== '') return { index: railIndexOf(ctx, asked) }
  const snapshot = record(await railsSnapshot(ctx, target.row))
  const free = rows(snapshot.rails).find((rail) => rail.availability === 'free'
    && (!Array.isArray(rail.ticketIds) || rail.ticketIds.length === 0 || (rail.ticketIds.length === 1 && Number(rail.ticketIds[0]) === target.flow.ticketId)))
  if (free && Number.isSafeInteger(Number(free.railIndex))) return { index: Number(free.railIndex) }
  if (!opts.create) return { index: null }
  const created = record(record(await apiCall(ctx, 'POST', `/projects/${enc(target.row.id)}/rails`, {})).rail)
  const index = Number(created.railIndex)
  if (!Number.isSafeInteger(index) || index < 0) throw new V2ToolError('conflict', ctx.v2.t('missions.error.rail_required'), { next: [{ tool: 'specrails_rails', args: { action: 'list' }, why: 'Pick a free rail.' }] })
  return { index }
}

// ── Cards ───────────────────────────────────────────────────────────────────

async function cardOf(ctx: V2CallContext, args: Row): Promise<{ id: string; ref: Ref; read: MissionRead; cards: MissionCard[]; card: MissionCard; row: ProjectRow | null }> {
  const { id, ref } = await missionId(ctx, args)
  const read = await readMission(ctx, id)
  const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, provider: String(read.conversation.provider ?? 'claude') })
  const wanted = parseCardId(args.cardId)
  const card = wanted ? cards.find((item) => item.id === args.cardId) : undefined
  if (!card) throw new V2ToolError('not_found', ctx.v2.t('missions.error.card_unknown', { card: String(args.cardId) }), { next: [{ tool: 'specrails_missions', args: { action: 'get', ref, fields: ['cards'] }, why: 'The mission cards and their ids.' }] })
  if (!card.pending || !(card.decisions ?? []).includes(String(args.decision))) {
    if (card.kind === 'pr_decision') {
      const row = projectOfPin(ctx, read.conversation.pinned_project_id)
      throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_delivery'), row && typeof card.data.prDeliveryId === 'string' ? { next: [{ tool: 'specrails_deliveries', args: { action: 'get', ref: formatRef('delivery', card.data.prDeliveryId, row.slug) }, why: 'Decide the delivery.' }] } : {})
    }
    throw new V2ToolError('conflict', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: (card.decisions ?? []).join(', ') || '—' }))
  }
  return { id, ref, read, cards, card, row: projectOfPin(ctx, read.conversation.pinned_project_id) }
}

/** Every decision but dismiss starts AI work (a reply turn, a launch, an Intent, a CI run). */
const isSpendDecision = (args: Row) => !['dismiss', 'assign'].includes(String(args.decision))

function proposalOf(read: MissionRead, card: MissionCard): unknown {
  const message = read.messages.find((item) => item.id === card.messageId)
  const re = new RegExp('```' + card.kind + '[^\\S\\n]*\\n([\\s\\S]*?)\\n[^\\S\\n]*```', 'g')
  const blocks = [...(message?.content ?? '').matchAll(re)].map((match) => { try { return JSON.parse(match[1]) } catch { return null } })
  return blocks.filter((block) => block !== null)[Number(card.id.split(':').pop())]
}

async function recordDecision(ctx: V2CallContext, id: string, card: MissionCard, body: Row): Promise<void> {
  await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/messages/${enc(card.messageId)}/intent`, { kind: card.kind, proposalIndex: Number(card.id.split(':').pop()), ...body })
}

/** The person's choices on a workspace plan (options.include, options.destinations, options.projectName), as the card sends them. */
function workspaceChoices(args: Row): Row {
  const options = optionsOf(args)
  const include = Array.isArray(options.include) ? options.include.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0) : undefined
  const destinations = options.destinations && typeof options.destinations === 'object' && !Array.isArray(options.destinations)
    ? Object.fromEntries(Object.entries(options.destinations as Row).filter(([, value]) => typeof value === 'string'))
    : undefined
  return { ...(include ? { include } : {}), ...(destinations ? { destinations } : {}), ...(str(options.projectName) ? { projectName: str(options.projectName) } : {}) }
}

const workspacePlanPath = (id: string, card: MissionCard) => `${AGENT}/${enc(id)}/messages/${enc(card.messageId)}/workspace-plan`

/** What approving a workspace plan would do, per repository (the app's own preview). */
async function workspacePreview(ctx: V2CallContext, id: string, card: MissionCard, args: Row): Promise<Row> {
  return record(record(await apiCall(ctx, 'POST', `${workspacePlanPath(id, card)}/preview`, { proposalIndex: Number(card.id.split(':').pop()), ...workspaceChoices(args) })).preview)
}

/** Approve: clone/create what is missing, create or extend the project, pin the mission, tell the agent (a turn). */
async function decideWorkspacePlan(ctx: V2CallContext, args: Row, id: string, ref: Ref, card: MissionCard): Promise<unknown> {
  const decision = String(args.decision)
  if (decision === 'dismiss') {
    await recordDecision(ctx, id, card, { status: 'dismissed' })
    return result({ mission: ref, card: card.id, decision }, { summary: ctx.v2.t('missions.summary.card_dismissed', { card: card.id, mission: ref }), refs: { mission: ref } })
  }
  if (decision !== 'approve') throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: 'approve, dismiss' }))
  // Clones can take minutes: the app route holds the request until every clone and registration settled.
  const applied = record(record(await apiCall(ctx, 'POST', `${workspacePlanPath(id, card)}/apply`, { proposalIndex: Number(card.id.split(':').pop()), ...workspaceChoices(args) }, { timeoutMs: 20 * 60_000 })).applied)
  const projectId = String(applied.projectId)
  await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}`, { pinnedProjectId: projectId })
  const repositories = (Array.isArray(applied.repositories) ? applied.repositories : []).map(record)
  const list = repositories.map((repository) => ctx.v2.t('missions.reply.workspace_repository', { name: String(repository.name), id: String(repository.repositoryId), path: String(repository.path) })).join('; ')
  const vars = { project: String(applied.projectName), projectId, repositories: list }
  const reply = `${ctx.v2.t(applied.created === true ? 'missions.reply.workspace_created' : 'missions.reply.workspace_extended', vars)}${typeof applied.specId === 'number' ? ` ${ctx.v2.t('missions.reply.workspace_spec', { id: applied.specId })}` : ''}`
  const row = ctx.registry.getProjectRow(projectId)
  const projectRefValue = row ? formatRef('project', row.slug) : null
  // The agent continues from the person's reply, exactly as after the card in the app.
  const sent = await sendMessage(ctx, { ref, message: reply, options: optionsOf(args) }, { skipSelf: true })
  if (!isV2Result(sent)) return sent
  return result({ ...(sent.data as Row), workspace: { project: projectRefValue, projectId, created: applied.created === true, repositories: repositories.map((repository) => ({ name: repository.name, repositoryId: repository.repositoryId, path: repository.path, action: repository.action })) } }, {
    ...sent,
    summary: `${ctx.v2.t('missions.summary.workspace_ready', { project: String(applied.projectName) })} ${sent.summary ?? ''}`.trim(),
    refs: { ...(sent.refs ?? {}), mission: ref, ...(projectRefValue ? { project: projectRefValue } : {}) },
  })
}

/**
 * The person's edits to a rail-launch card before Play, as the card's controls make them: rail (index, rail
 * ref or "new" + options.railName), specs (options.specIds), loop (options.loopId, mode loop) or mode, engine
 * (provider / model / effort), profile (options.profile), repositories (options.repositoryIds), target PR
 * (options.targetPr).
 */
function launchOverrides(ctx: V2CallContext, proposal: RailLaunchProposal, args: Row): RailLaunchProposal {
  const options = optionsOf(args)
  const next: RailLaunchProposal = { ...proposal }
  if (options.rail !== undefined) {
    if (options.rail === 'new') { next.railIndex = null; next.newRail = { name: str(options.railName) ?? null } }
    else { next.railIndex = railIndexOf(ctx, options.rail); next.newRail = null }
  }
  if (Array.isArray(options.specIds)) {
    const ids = options.specIds.map((value) => { const parsed = parseRef(value); return Number(parsed?.kind === 'spec' ? parsed.id : value) }).filter((n) => Number.isSafeInteger(n) && n > 0)
    if (!ids.length) throw new V2ToolError('invalid_input', 'options.specIds needs at least one spec (ref or number).')
    next.ticketIds = ids
  }
  if (str(options.loopId)) { next.loopId = str(options.loopId)!; next.mode = 'loop' }
  if (options.mode === 'implement' || options.mode === 'loop') next.mode = options.mode
  if (next.mode === 'implement') next.loopId = null
  // The engine may come top-level (the documented place) or inside options, where agents also put it.
  const engine = (key: 'provider' | 'model' | 'effort') => str(args[key]) ?? str(options[key])
  if (engine('provider')) next.aiEngine = engine('provider')!
  if (engine('model')) next.model = engine('model')!
  if (engine('effort')) next.reasoningEffort = engine('effort')!
  if (str(options.profile)) next.profileName = str(options.profile)!
  if (Array.isArray(options.repositoryIds)) next.repositoryIds = options.repositoryIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
  if (options.targetPr !== undefined) next.targetPrNumber = Number.isSafeInteger(Number(options.targetPr)) && Number(options.targetPr) > 0 ? Number(options.targetPr) : null
  if (options.baseBranch !== undefined) next.baseBranch = str(options.baseBranch)
  return next
}

async function decideCard(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { id, ref, read, card, row } = await cardOf(ctx, args)
  refuseSelf(ctx, id)
  const decision = String(args.decision)
  const done = (key: string, data: Row, refs: Record<string, Ref> = {}) => result({ mission: ref, card: card.id, decision, ...data }, { summary: ctx.v2.t(key, { card: card.id, mission: ref }), refs: { mission: ref, ...refs } })
  const needRow = () => {
    if (row) return row
    // Home: the way out is the mission's own workspace plan (it creates or picks the project and pins the mission).
    throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.no_pin', { mission: ref }), {
      next: [{ tool: 'specrails_missions', args: { action: 'send', ref, message: ctx.v2.t('missions.reply.prepare_workspace') }, why: ctx.v2.t('missions.next.prepare_workspace') }],
    })
  }

  if (card.kind === 'intent-draft' && decision === 'explore') {
    // The card's Explore: an Intent session from this intent (its placeholder spec carries it), as the app starts it.
    const project = needRow()
    const message = read.messages.find((item) => item.id === card.messageId)
    const draft = message ? intentDraftOf(message.content) : null
    if (!draft?.ready) throw new V2ToolError('conflict', ctx.v2.t('missions.error.card_unreadable', { card: card.id }))
    // The Intent (its spec and intent.md) keeps the English copy of a card written in another language.
    const kept = specIntentOf(draft)
    const flow = record(record(await apiCall(ctx, 'POST', flowBase(project), { conversationId: id, idea: kept.intent.problem, intent: kept.intent, ...(kept.title ? { title: kept.title } : {}), ...(draft.repositoryIds?.length ? { repositoryIds: draft.repositoryIds } : draft.repositoryId ? { repositoryId: draft.repositoryId } : {}) })).flow) as unknown as IntentSession
    return intentResult(ctx, { row: project, flowId: flow.id, ref: intentRef(project, flow.id), flow }, flow, 'missions.summary.intent_started')
  }
  if (card.kind === 'options' || card.kind === 'intent-draft') {
    const reply = replyFor(card, decision)
    if (!reply) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: (card.decisions ?? []).join(', ') }))
    return sendMessage(ctx, { ...args, ref, message: reply })
  }
  if (card.kind === 'spec-draft') {
    // The card's Create: the app persists the draft of that message (from-draft; the intent gate and the
    // Contract Layer apply as in the window) and records it on the message.
    const project = needRow()
    const created = record(await apiCall(ctx, 'POST', `/projects/${enc(project.id)}/tickets/from-draft`, { agentDraft: { missionId: id, messageId: card.messageId } }))
    const ticketId = Number(record(created.ticket).id)
    if (!Number.isSafeInteger(ticketId) || ticketId <= 0) throw new V2ToolError('internal', 'The spec was not created.')
    const spec = formatRef('spec', ticketId, project.slug)
    return result({ mission: ref, card: card.id, decision, spec, next: { cardId: card.id.replace(/:spec-draft:0$/, ':spec-created:0'), decisions: ['assign', 'dismiss'] } }, {
      summary: ctx.v2.t('missions.summary.spec_created', { spec, mission: ref }), refs: { mission: ref, spec },
    })
  }
  if (card.kind === 'spec-created') {
    const status = decision === 'assign' ? 'assigned' : 'dismissed'
    await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/messages/${enc(card.messageId)}/intent`, { kind: 'spec-created-followup', proposalIndex: 0, status, decision: status })
    if (status === 'dismissed') return done('missions.summary.card_dismissed', {})
    // Assign opens the window's launch card for the new spec: decide it with launch (edits in options) or dismiss.
    const fresh = await readMission(ctx, id)
    const launch = projectCards(fresh.messages, { busy: false, provider: String(fresh.conversation.provider ?? 'claude') }).find((item) => item.kind === 'rail-launch' && item.messageId === card.messageId && item.data.fromSpecDraft === true && item.pending)
    return result({ mission: ref, card: card.id, decision, ...(launch ? { next: { cardId: launch.id, decisions: launch.decisions } } : {}) }, {
      summary: ctx.v2.t('missions.summary.spec_assigned', { mission: ref, card: launch?.id ?? '' }), refs: { mission: ref },
    })
  }
  if (card.kind === 'rail-launch') {
    if (decision === 'dismiss') { await recordDecision(ctx, id, card, { status: 'dismissed' }); return done('missions.summary.card_dismissed', {}) }
    const project = needRow()
    const written = coerceRailLaunch(card.data.fromSpecDraft === true
      ? { ticketIds: card.data.ticketIds, ...(Array.isArray(card.data.repositoryIds) ? { repositoryIds: card.data.repositoryIds } : {}) }
      : proposalOf(read, card))
    if (!written) throw new V2ToolError('conflict', ctx.v2.t('missions.error.card_unreadable', { card: card.id }))
    const proposal = launchOverrides(ctx, written, args)
    const name = proposal.newRail?.name ?? proposal.railName
    const engine = proposal.aiEngine ? { aiEngine: proposal.aiEngine } : {}
    const launchBody: Row = {
      mode: proposal.mode, originConversationId: id, originSurface: 'agent-chat', ...engine,
      ...(proposal.loopId ? { loopId: proposal.loopId } : {}),
      ...(proposal.model ? { model: proposal.model } : {}),
      ...(proposal.reasoningEffort ? { reasoning_effort: proposal.reasoningEffort } : {}),
      ...(proposal.profileName ? { profileName: proposal.profileName } : {}),
      ...(proposal.repositoryIds ? { repositoryIds: proposal.repositoryIds } : {}),
      ...(proposal.targetPrNumber ? { targetPrNumber: proposal.targetPrNumber } : {}),
      ...(proposal.baseBranch ? { baseBranch: proposal.baseBranch } : {}),
    }
    // One door with runs(launch): assign + launch atomically (a refused launch restores the rails it touched).
    const launched = record(await apiCall(ctx, 'POST', `/projects/${enc(project.id)}/rails/launch-specs`, {
      specIds: proposal.ticketIds, ...(proposal.railIndex !== null ? { railIndex: proposal.railIndex } : {}), ...(name ? { railName: name } : {}), ...launchBody,
    }))
    if (typeof launched.railIndex !== 'number') throw new V2ToolError('internal', 'The rail launch answered without a rail.')
    const railIndex = launched.railIndex
    const runIds = (Array.isArray(launched.loopRunIds) && launched.loopRunIds.length ? launched.loopRunIds : Array.isArray(launched.jobIds) && launched.jobIds.length ? launched.jobIds : launched.jobId ? [launched.jobId] : []).filter((x): x is string => typeof x === 'string')
    const prDeliveryId = typeof launched.prDeliveryId === 'string' ? launched.prDeliveryId : null
    await recordDecision(ctx, id, card, { status: 'launched', railIndex, runIds, prDeliveryId, config: { ...launchBody, ticketIds: proposal.ticketIds, railName: name ?? null } })
    const runRefs = runIds.map((runId) => formatRef('run', runId, project.slug))
    return result({ mission: ref, card: card.id, decision, rail: formatRef('rail', railIndex, project.slug), runs: runRefs, ...(prDeliveryId ? { delivery: formatRef('delivery', prDeliveryId, project.slug) } : {}) }, {
      summary: ctx.v2.t('missions.summary.card_launched', { count: runRefs.length, specs: proposal.ticketIds.map((t) => `#${t}`).join(', ') }),
      refs: { mission: ref, rail: formatRef('rail', railIndex, project.slug), ...(runRefs[0] ? { run: runRefs[0] } : {}) },
    })
  }
  if (card.kind === 'flow-offer') {
    const offer = coerceFlowOffer(proposalOf(read, card))
    if (!offer) throw new V2ToolError('conflict', ctx.v2.t('missions.error.card_unreadable', { card: card.id }))
    if (decision === 'dismiss') { await recordDecision(ctx, id, card, { status: 'dismissed', chosenMode: null }); return done('missions.summary.card_dismissed', {}) }
    if (decision === 'implement') {
      await recordDecision(ctx, id, card, { status: 'accepted', chosenMode: 'implement', ...(offer.ticketId ? { config: { ticketId: offer.ticketId } } : {}) })
      const reply = offer.ticketId ? ctx.v2.t('missions.reply.implement_existing', { id: offer.ticketId }) : ctx.v2.t('missions.reply.implement')
      // The reply is the person's answer to the offer (a new turn): it rides the normal send.
      return sendMessage(ctx, { ref, message: reply, options: optionsOf(args) }, { skipSelf: true })
    }
    const project = needRow()
    const flow = record(record(await apiCall(ctx, 'POST', flowBase(project), { conversationId: id, idea: offer.idea, ...(offer.ticketId ? { ticketId: offer.ticketId } : {}), ...(offer.title ? { title: offer.title } : {}), ...(offer.repositoryId ? { repositoryId: offer.repositoryId } : {}) })).flow) as unknown as IntentSession
    await recordDecision(ctx, id, card, { status: 'accepted', chosenMode: 'flow', config: { flowId: flow.id, ...(offer.ticketId ? { ticketId: offer.ticketId } : {}) } })
    return intentResult(ctx, { row: project, flowId: flow.id, ref: intentRef(project, flow.id), flow }, flow, 'missions.summary.intent_started')
  }
  if (card.kind === 'workspace-plan') return decideWorkspacePlan(ctx, args, id, ref, card)
  if (card.kind === 'pr-ci-offer') {
    const project = needRow()
    const rails = `/projects/${enc(project.id)}/rails`
    const admission = str(card.data.admissionId)
    const delivery = str(card.data.prDeliveryId)
    if (decision === 'dismiss') {
      if (admission) await apiCall(ctx, 'POST', `${rails}/pr-ci/admissions/${enc(admission)}/dismiss`)
      else await apiCall(ctx, 'POST', `${rails}/pr-ci-offer/dismiss`, { prDeliveryId: delivery })
      return done('missions.summary.card_dismissed', {})
    }
    const started = record(admission
      ? await apiCall(ctx, 'POST', `${rails}/pr-ci/admissions/${enc(admission)}/start`)
      : await apiCall(ctx, 'POST', `${rails}/${Number(card.data.railIndex)}/pr-ci`, { prDeliveryId: delivery, originConversationId: id }))
    const runId = str(started.runId) ?? str(Array.isArray(started.loopRunIds) ? started.loopRunIds[0] : null)
    const run = runId ? formatRef('run', runId, project.slug) : null
    return result({ mission: ref, card: card.id, decision, ...(run ? { run } : {}) }, { summary: ctx.v2.t('missions.summary.ci_started', { mission: ref }), refs: { mission: ref, ...(run ? { run } : {}) } })
  }
  throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: '—' }))
}

/** A pending card as a menu (its decisions, recommended first); the person's own words go to the agent as a message. */
async function cardPoint(ctx: V2CallContext, args: Row): Promise<ChoicePoint | null> {
  const { id, ref } = await missionId(ctx, args)
  const read = await readMission(ctx, id)
  const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, provider: String(read.conversation.provider ?? 'claude') })
  const card = cards.find((item) => item.id === args.cardId && item.pending)
  if (!card || card.kind === 'pr_decision') return null
  const state = missionState(ctx, id, read, cards)
  const choices = choicesFromState(state, (offer) => offer.call.args.action === 'card_decide' && offer.call.args.cardId === card.id)
  const title = neutralize(String(read.conversation.title ?? ''))
  return {
    question: oneLine(title ? `${title} — ${state.hold?.reason ?? state.label}` : state.hold?.reason ?? state.label, 300), choices,
    other: { call: { tool: 'specrails_missions', args: { action: 'send', ref } }, field: 'message', title: ctx.v2.t('core.choose.other_message') },
  }
}

/** The launch edits a card_decide call carries, or null when it launches the card as written. */
function launchEdits(args: Row): Row | null {
  const options = optionsOf(args)
  const edits: Row = {}
  for (const key of ['provider', 'model', 'effort'] as const) if (str(args[key]) ?? str(options[key])) edits[key] = str(args[key]) ?? str(options[key])
  for (const key of ['rail', 'railName', 'specIds', 'loopId', 'mode', 'profile', 'repositoryIds', 'targetPr', 'baseBranch'] as const) if (options[key] !== undefined) edits[key] = options[key]
  return Object.keys(edits).length ? edits : null
}

/** What a launch changes from its card, in the person's words; what stays as proposed is not repeated. */
function launchEditsText(ctx: V2CallContext, card: MissionCard, edits: Row): string {
  const t = (key: string, vars: Record<string, string | number> = {}) => ctx.v2.t(`missions.preview.edit_${key}`, vars)
  const changed = (value: unknown, proposed: unknown) => value !== undefined && String(value) !== String(proposed ?? '')
  const parts: string[] = []
  if (edits.rail === 'new' && (str(edits.railName) || typeof card.data.railIndex === 'number')) parts.push(str(edits.railName) ? t('rail_named', { name: str(edits.railName)! }) : t('rail_new'))
  else if (edits.rail !== undefined && edits.rail !== 'new') {
    const index = railIndexOf(ctx, edits.rail)
    if (changed(index, card.data.railIndex)) parts.push(t('rail', { rail: index + 1 }))
  }
  if (str(edits.loopId) ? changed(edits.loopId, card.data.loopId) : edits.mode === 'loop' && changed(edits.mode, card.data.mode ?? 'implement')) parts.push(t('loop'))
  else if (edits.mode === 'implement' && changed(edits.mode, card.data.mode ?? 'implement')) parts.push(t('implement'))
  if (changed(edits.provider, card.data.aiEngine)) parts.push(String(edits.provider))
  if (changed(edits.model, card.data.model)) parts.push(t('model', { value: String(edits.model) }))
  if (changed(edits.effort, card.data.reasoningEffort)) parts.push(t('effort', { value: String(edits.effort) }))
  if (changed(edits.profile, card.data.profileName)) parts.push(t('profile', { value: String(edits.profile) }))
  if (Array.isArray(edits.repositoryIds) && edits.repositoryIds.length) parts.push(t('repositories', { count: edits.repositoryIds.length }))
  if (Number(edits.targetPr) > 0 && changed(edits.targetPr, card.data.targetPrNumber)) parts.push(t('target_pr', { number: Number(edits.targetPr) }))
  if (str(edits.baseBranch) && changed(edits.baseBranch, card.data.baseBranch)) parts.push(t('base', { branch: str(edits.baseBranch)! }))
  return parts.length ? ctx.v2.t('missions.preview.card_launch_edits', { edits: parts.join(' · ') }) : ''
}

async function cardPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref, read, card } = await cardOf(ctx, args)
  // The yes is to this card as it stands, not to the mission around it: a
  // title arriving, a plan step or another message does not void it.
  const decided = { card: card.id, data: card.data, decisions: card.decisions ?? [] }
  // The mission by its title, as the person knows it.
  const mission = excerpt(read.conversation.title, 80) ? `“${excerpt(read.conversation.title, 80)}”` : ref
  if (card.kind === 'workspace-plan') {
    const preview = await workspacePreview(ctx, id, card, args)
    const project = record(preview.project)
    const lines = (Array.isArray(preview.repositories) ? preview.repositories : []).map(record).filter((repository) => repository.selected === true).map((repository) => {
      const action = record(repository.action)
      return ctx.v2.t(`missions.preview.workspace_${String(action.kind)}`, { name: String(repository.name), path: String(action.destination ?? action.path ?? ''), reason: String(action.message ?? action.reason ?? '') })
    })
    if (preview.canApply !== true) throw new V2ToolError('conflict', `${ctx.v2.t('missions.error.workspace_blocked')} ${lines.join(' ')}`.trim())
    return {
      effect: `${ctx.v2.t(project.mode === 'create' ? 'missions.preview.workspace_create' : 'missions.preview.workspace_extend', { project: String(project.name ?? project.projectId ?? ''), mission })} ${lines.join(' ')}`.trim(),
      refs: [ref],
      version: `w${shortHash({ ...decided, choices: workspaceChoices(args) })}`,
      // Approving also starts the agent's next turn (it continues from the set-up workspace).
      cost: { forecastUsd: missionForecast(ctx, id), runs: 1 },
    }
  }
  const explore = card.kind === 'intent-draft' && String(args.decision) === 'explore'
  const kind = explore ? 'flow-offer' : card.kind === 'options' || card.kind === 'intent-draft' ? 'reply' : card.kind
  // A launch with edits: the preview names them and the token binds them (a token for one set cannot launch another).
  const edits = card.kind === 'rail-launch' ? launchEdits(args) : null
  const specIds = Array.isArray(edits?.specIds) ? edits.specIds as unknown[] : Array.isArray(card.data.ticketIds) ? card.data.ticketIds as unknown[] : []
  const effect = ctx.v2.t(`missions.preview.card_${kind.replace(/-/g, '_')}`, { mission, decision: String(args.decision), title: String(card.data.title ?? ''), specs: specIds.map((t) => `#${String(t).replace(/^.*\//, '')}`).join(', ') })
  return {
    effect: edits ? `${effect} ${launchEditsText(ctx, card, edits)}`.trim() : effect,
    refs: [ref],
    version: `c${shortHash({ ...decided, edits })}`,
    cost: { forecastUsd: !explore && (card.kind === 'options' || card.kind === 'intent-draft') ? missionForecast(ctx, id) : null, runs: 1 },
  }
}

// ── Actions ─────────────────────────────────────────────────────────────────

async function sendMessage(ctx: V2CallContext, rawArgs: Row, flags: { skipSelf?: boolean } = {}): Promise<unknown> {
  const args = rawArgs
  const { id, ref } = await missionId(ctx, args)
  if (!flags.skipSelf) refuseSelf(ctx, id)
  const options = optionsOf(args)
  const text = str(args.message)
  if (!text) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.message_required'))
  const deliveryMode = options.deliveryMode ?? args.deliveryMode
  if (deliveryMode !== undefined && !['queue', 'steer', 'interrupt'].includes(String(deliveryMode))) throw new V2ToolError('invalid_input', 'options.deliveryMode must be queue, steer or interrupt.')
  const queueId = str(options.queueId) ?? `mcp-${randomUUID()}`
  const attachmentIds = Array.isArray(options.attachmentIds) ? options.attachmentIds.filter((x): x is string => typeof x === 'string') : []
  const { response, settled } = await sendAndWait(ctx, id, async () => record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/send`, {
    text, queueId, ...(deliveryMode ? { deliveryMode } : {}), ...(attachmentIds.length ? { attachments: { ids: attachmentIds } } : {}),
    // The person writes from their own client: the turn tells the agent, so it names MCP actions, never app buttons.
    // The Companion is the app on a phone (external: false): it shows the same cards, so no MCP surface.
    ...(ctx.firstPartyAgent || ctx.sessionState.external !== true ? {} : { surface: 'mcp' }),
    // The session language (or the app's): the mission writes its intent card in it.
    language: ctx.v2.lang,
  })), { waitMs: waitMsOf(args), queueId, done: ['agent_done', 'agent_turn_done'], failed: ['agent_error'], started: ['agent_input_started', 'agent_dequeued'] })
  return turnResult(ctx, id, ref, response, settled, { queueId: str(response.duplicateOf) ?? queueId })
}

/**
 * What a mission turn the caller started came to (send, a created mission's first turn, Intent's
 * opening turn): the reply as untrusted text, and the mission's own pending choices (its option
 * chips and cards) as the state's offers, so the person picks from what the mission proposed.
 */
async function turnResult(ctx: V2CallContext, id: string, ref: Ref, response: Row, settled: Settled, extra: { queueId?: string; keys?: { replied?: string; working?: string }; vars?: Row } = {}): Promise<unknown> {
  const queueId = extra.queueId
  const sent = record(response.message)
  const after = str(sent.id)
  const data: Row = {
    ref, ...(queueId ? { queueId } : {}), accepted: response.accepted === true, queued: response.queued === true,
    ...(response.duplicate ? { duplicate: true } : {}),
    status: settled.status === 'replied' ? 'replied' : settled.status === 'failed' ? 'failed' : response.queued ? 'queued' : 'running',
    ...(settled.text !== undefined ? { reply: { ...(settled.messageId ? { messageId: settled.messageId } : {}), text: neutralize(clip(settled.text, REPLY_CHARS)) } } : {}),
    ...(settled.error ? { error: excerpt(settled.error, 400) } : {}),
    ...(after ? { after } : {}),
  }
  // The reply arrives a moment before the turn settles: wait for that (bounded), so the fresh
  // state carries the reply's chips as decidable cards (an Intent's options, a launch card…).
  let state: DecisionState | undefined
  if (settled.status === 'replied') {
    let read = await readMission(ctx, id).catch(() => null)
    for (let i = 0; read && read.live.isStreaming === true && i < SETTLE_POLLS; i++) {
      await new Promise((done) => setTimeout(done, SETTLE_POLL_MS))
      read = await readMission(ctx, id).catch(() => null)
    }
    if (read) {
      const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, provider: String(read.conversation.provider ?? 'claude') })
      const pending = cards.filter((card) => card.pending)
      if (pending.length) data.pendingCards = pending.map(brief)
      const row = projectOfPin(ctx, read.conversation.pinned_project_id)
      const flow = row ? await missionFlow(ctx, row, id) : null
      state = missionState(ctx, id, read, cards, flow && row ? { ref: intentRef(row, flow.id), state: flow.state, session: flow } : null)
    }
  }
  const summary = settled.status === 'replied'
    ? ctx.v2.t(extra.keys?.replied ?? 'missions.summary.replied', { mission: ref, reply: excerpt(settled.text, 200), ...extra.vars })
    : settled.status === 'failed' ? ctx.v2.t('missions.summary.turn_failed', { mission: ref, error: excerpt(settled.error, 160) })
      : ctx.v2.t(response.queued ? (response.heldForNetwork ? 'missions.summary.queued_network' : 'missions.summary.queued') : extra.keys?.working ?? 'missions.summary.working', { mission: ref, ...extra.vars })
  return result(data, { summary, refs: { mission: ref }, ...(state ? { state } : {}), untrusted: untrusted('/data/reply/text', '/data/error') })
}

/**
 * What a mission's settled turn said, for a wake-up that should not need a `get`: its last reply
 * (whole, untrusted) and the choices still open on it. Null when there is no reply to show.
 */
export async function missionTurnDigest(ctx: V2CallContext, conversationId: string): Promise<Row | null> {
  const read = await readMission(ctx, conversationId).catch(() => null)
  if (!read || read.live.isStreaming === true) return null
  const last = [...read.messages].reverse().find((message) => message.role === 'assistant')
  if (!last) return null
  const pending = projectCards(read.messages, { busy: false, provider: String(read.conversation.provider ?? 'claude') }).filter((card) => card.pending)
  return { reply: { messageId: last.id, at: minute(last.created_at), text: neutralize(clip(last.content, REPLY_CHARS)) }, ...(pending.length ? { pendingCards: pending.map(brief) } : {}) }
}

/** The mission's open (or latest) Intent, or null (never throws: Intent may be unavailable here). */
async function missionFlow(ctx: V2CallContext, row: ProjectRow, id: string): Promise<IntentSession | null> {
  try { return (record(await apiCall(ctx, 'GET', `${flowBase(row)}/by-conversation/${enc(id)}`)).flow ?? null) as IntentSession | null } catch { return null }
}

/** `options.view: "mobile"`: the Companion's conversation screen (see mobileMission). */
const isMobileView = (args: Row) => optionsOf(args).view === 'mobile'

/** The last snapshot sent to each phone session, per mission (the newest few). */
const sentSnapshots = new WeakMap<object, Map<string, SentSnapshot>>()
const SENT_SNAPSHOTS_MAX = 8

/** The cards a phone decides on, newest last: what it needs to draw the decision where it belongs. */
const mobileCards = (cards: readonly MissionCard[]): Row[] => cards.filter((card) => card.kind !== 'options' && (card.pending || card.kind === 'spec-draft' || card.kind === 'spec-created' || card.kind === 'rail-launch')).slice(-40)
  .map((card) => ({ ...brief(card), messageId: card.messageId, pending: card.pending, data: card.data }))

/**
 * The Companion's conversation screen, read on every live hint while a turn
 * streams: the mission's own mobile DTO (missionSnapshot, the one the legacy
 * phone route answers), straight from the app's route. A named `project` must
 * be the mission's pin (the phone's screen is a project's).
 *
 * `options.cards: "all"` adds what the screen decides from (the cards that
 * wait, with their facts) and the mission's state and next steps, so one call
 * draws the whole screen. `options.base` is the `snapshotId` of the read the
 * phone already has: only what changed since is sent.
 */
async function mobileMission(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { id, ref } = await missionId(ctx, args)
  const options = optionsOf(args)
  const rich = options.cards === 'all'
  const body = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}${RECENT_SUBAGENTS}`))
  if (args.project !== undefined && args.project !== null && record(body.conversation).pinned_project_id !== ctx.v2.project(args).id) {
    throw new V2ToolError('not_found', ctx.v2.t('missions.error.not_in_project', { mission: ref }))
  }
  let view: Row = missionSnapshot(body, (attachmentId) => mobileAttachmentView(id, attachmentId), { rich })
  let state: DecisionState | undefined
  if (rich) {
    const read = missionRead(body)
    const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, provider: String(read.conversation.provider ?? 'claude') })
    const row = projectOfPin(ctx, read.conversation.pinned_project_id)
    const flow = row ? await missionFlow(ctx, row, id) : null
    const flowRef = flow && row ? intentRef(row, flow.id) : null
    state = missionState(ctx, id, read, cards, flow && flowRef ? { ref: flowRef, state: flow.state, session: flow } : null)
    // The header's usage pill: the figure, who did the work and the main agent's memory (the sheet reads `usage`).
    let usage: Row | null = null
    try { usage = phoneUsage(usageView(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/usage?limit=0`)))) } catch { usage = null }
    // The Scribe pill: where the Intent's living spec stands, while the Intent is open (what the server already holds: no fresh check).
    let spec: Row | null = null
    if (flow && row && (flow.state === 'active' || flow.state === 'paused')) {
      try { spec = phoneSpec(record(await apiCall(ctx, 'GET', `${flowBase(row)}/${enc(flow.id)}/spec`)).spec) } catch { spec = null }
    }
    view = { ...view, cards: mobileCards(cards), intent: flow && flowRef ? { ref: flowRef, state: flow.state, ...(spec ? { spec } : {}) } : null, limitContinueAt: read.limitContinueAt, ...(usage ? { usage } : {}) }
    const session = ctx.sessionState as object
    const sent = sentSnapshots.get(session) ?? new Map<string, SentSnapshot>()
    sentSnapshots.set(session, sent)
    const since = snapshotSince(view, sent.get(id), options.base)
    sent.delete(id)
    sent.set(id, since.sent)
    while (sent.size > SENT_SNAPSHOTS_MAX) sent.delete(sent.keys().next().value as string)
    view = since.view
  }
  return result(view, {
    // The snapshot holds its own budget (480 KB of text, 200 messages), as the phone's screen always had:
    // the size guard would cut the newest end of the transcript. Another client gets the guard.
    ...(ctx.sessionState.companion === true ? { bounded: true as const } : {}),
    refs: { mission: ref },
    ...(state ? { state } : {}),
    untrusted: untrusted('/data/conversation/title', '/data/messages/*/content', '/data/messages/*/card', '/data/pendingMessages/*/text', '/data/live/streamingText', '/data/live/background/text', '/data/cards/*/data', '/data/plan/title', '/data/plan/steps/*/content', '/data/subagents/*/description'),
  })
}

/** The mission's effective helpers, compact: per role its model and effort (null = the mission's). */
async function missionRoles(ctx: V2CallContext, id: string): Promise<Row | null> {
  try {
    const body = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/roles`))
    const resolved = record(body.roles)
    return {
      routing: resolved.routing ?? 'inherit',
      useMissionModel: resolved.useMissionModel === true,
      differs: resolved.differs === true,
      supported: resolved.supported === true,
      roles: rows(resolved.roles).map((role) => ({ role: role.id, name: role.name, enabled: role.enabled !== false, model: role.inherits ? 'mission' : role.model ?? 'default', effort: role.inherits ? 'mission' : role.effort ?? 'default', source: role.source })),
      ...(body.roleRouting ? { override: body.roleRouting } : {}),
    }
  } catch {
    return null
  }
}

async function getMission(ctx: V2CallContext, args: Row): Promise<unknown> {
  if (isMobileView(args)) return mobileMission(ctx, args)
  const { id, ref } = await missionId(ctx, args)
  const read = await readMission(ctx, id)
  const conversation = read.conversation
  const row = projectOfPin(ctx, conversation.pinned_project_id)
  const busy = read.live.isStreaming === true
  const cards = projectCards(read.messages, { busy, provider: String(read.conversation.provider ?? 'claude') })
  const sections = resolveFields(args, MISSION_SECTIONS)
  // Intent mark: the mission's open Intent (project-scoped; only for a pinned mission).
  const flow = row && (sections.includes('intent') || sections.length === 0) ? await missionFlow(ctx, row, id) : null
  const flowRef = flow && row ? intentRef(row, flow.id) : null
  const state = missionState(ctx, id, read, cards, flow && flowRef ? { ref: flowRef, state: flow.state, session: flow } : null)
  const live = new Set(busy ? [id] : [])
  const agentTurn = agentTurnOf(read)
  const supervisor = supervisorView(read)
  const autonomy = autonomyView(read)
  const openPlan = sections.includes('plan') ? null : openPlanOf(read)
  const pendingCards = cards.filter((card) => card.pending)
  const lastReply = [...read.messages].reverse().find((message) => message.role === 'assistant')
  const data: Row = {
    ...missionItem(ctx, conversation, { running: live, background: new Set(agentTurn ? [id] : []) }),
    ...(agentTurn ? { agentTurn: true } : {}),
    ...(busy && read.live.startedAt ? { turnStarted: read.live.startedAt } : {}),
    ...(busy && liveTail(read.live) ? { live: liveTail(read.live) } : {}),
    ...(read.pending.length ? { queued: read.pending.length } : {}),
    messages: read.messages.length,
    ...(lastReply ? { lastReply: { id: lastReply.id, at: minute(lastReply.created_at), text: neutralize(clip(lastReply.content, sections.includes('messages') ? 600 : 800)) } } : {}),
    ...(pendingCards.length ? { pendingCards: pendingCards.map(brief) } : {}),
    ...(flow && flowRef ? { intent: { ref: flowRef, state: flow.state } } : {}),
    ...(read.limitContinueAt ? { limitContinueAt: read.limitContinueAt } : {}),
    ...(supervisor ? { supervisor } : {}),
    ...(autonomy ? { autonomy } : {}),
    ...(openPlan ? { plan: openPlan } : {}),
    ...(conversation.forkSource ? { forkedFrom: missionRef(String(record(conversation.forkSource).conversationId)) } : {}),
  }
  // Helpers (agent-roles): shown by default only when they run on another model than the
  // mission (nothing new in the default `inherit` routing); `fields: ["roles"]` always.
  const roles = await missionRoles(ctx, id)
  if (roles && (sections.includes('roles') || roles.differs)) data.helpers = roles
  const marks = ['/data/title', '/data/lastReply/text', '/data/live', ...(openPlan ? PLAN_MARKS : [])]
  let page
  if (sections.includes('messages') || str(optionsOf(args).after)) {
    const paged = pageMessages(args, id, read.messages, ctx.v2.view === 'detail' ? MESSAGES_BUDGET_DETAIL : MESSAGES_BUDGET_SUMMARY)
    data.messageList = paged.items
    page = paged.page
    marks.push('/data/messageList/*/text')
  }
  if (sections.includes('queue')) { data.queue = read.pending.map((item) => ({ queueId: item.queueId, text: neutralize(clip(String(item.text ?? ''), 600)), mode: item.deliveryMode, at: minute(item.timestamp) })); marks.push('/data/queue/*/text') }
  if (sections.includes('cards')) { data.cards = cards.slice(-20).map((card) => ({ ...brief(card), at: minute(card.at), data: card.data })); marks.push('/data/cards/*/data') }
  if (sections.includes('links')) data.links = linksOf(cards, row?.slug ?? null, flow?.ticketId)
  if (sections.includes('intent') && flow && row && flowRef) data.intent = intentView({ row, flowId: flow.id, ref: flowRef, flow })
  if (sections.includes('subagents')) {
    const subs = rows(record(read.session).subagents)
    data.subagents = subs.slice(-25).map(subagentView)
    marks.push('/data/subagents/*/description', '/data/subagents/*/result')
  }
  if (sections.includes('attachments')) {
    data.attachments = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/attachments`)).attachments).map(attachmentView)
    marks.push('/data/attachments/*/name')
  }
  if (row && sections.includes('resources')) {
    try {
      const res = record(await apiCall(ctx, 'GET', `/projects/${enc(row.id)}/missions/${enc(id)}/resources`))
      data.resources = { supported: res.supported, totals: res.totals, processes: rows(res.entries).length, ...(res.worktree ? { worktree: record(res.worktree).path } : {}) }
    } catch { data.resources = null }
  }
  if (row && sections.includes('processes')) {
    const processes = rows(record(await apiCall(ctx, 'GET', `/projects/${enc(row.id)}/background-processes?chatId=${enc(id)}`)).processes)
    data.processes = processes.slice(0, 20).map((p) => ({ pid: p.pid, command: neutralize(clip(String(p.command ?? ''), 200)), status: p.status, ...(p.flowId ? { intent: intentRef(row, String(p.flowId)) } : {}), ...(Array.isArray(p.appUrls) && p.appUrls.length ? { appUrls: p.appUrls } : p.appUrl ? { appUrls: [p.appUrl] } : {}), ...(p.startedAt ? { started: minute(p.startedAt) } : {}) }))
    marks.push('/data/processes/*/command')
  }
  if (sections.includes('plan')) {
    // The effective plan (the mission's Plan pill): every step, its helpers, the source and the stale flag.
    const plan = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/plan`)).plan)
    data.plan = planView(plan, { stale: plan.stale === true, full: true })
    marks.push(...PLAN_MARKS)
  }
  const summary = ctx.v2.t(busy || agentTurn ? 'missions.summary.get_running' : 'missions.summary.get', {
    title: excerpt(conversation.title, 80) || ref, status: state.label, count: read.messages.length, cards: pendingCards.length,
  })
  return result(data, { summary, refs: { mission: ref, ...(row ? { project: formatRef('project', row.slug) } : {}), ...(flowRef ? { intent: flowRef } : {}) }, state, ...(page ? { page } : {}), untrusted: untrusted(...marks) })
}

function subagentView(node: Row): Row {
  return {
    subagentId: node.subagentId, description: excerpt(node.description, 200), phase: node.phase,
    ...(node.agentType ? { type: node.agentType } : {}),
    ...(node.resultSummary ? { result: neutralize(clip(String(node.resultSummary), 800)) } : {}),
    ...(record(node.delegated).driver ? { provider: record(node.delegated).driver, model: record(node.delegated).model } : {}),
    ...(node.startedAt ? { started: minute(node.startedAt) } : {}),
  }
}

async function listMissions(ctx: V2CallContext, args: Row): Promise<unknown> {
  if (isMobileView(args)) return mobileMissions(ctx, args)
  const filter = record(args.filter)
  // v1: projectId / includeArchived.
  const projectSel = filter.project ?? args.projectId ?? args.project
  const archived = filter.archived ?? (args.includeArchived === true ? 'all' : undefined)
  const scope = archived === true ? 'archived' : archived === 'all' ? 'all' : 'active'
  const [listed, live] = await Promise.all([apiCall(ctx, 'GET', `${AGENT}?archiveScope=${scope}`), liveSets(ctx)])
  let conversations = rows(record(listed).conversations)
  if (projectSel !== undefined && projectSel !== null) {
    if (projectSel === 'home' || projectSel === false) conversations = conversations.filter((c) => !c.pinned_project_id)
    else { const pin = ctx.v2.project({ project: projectSel }); conversations = conversations.filter((c) => c.pinned_project_id === pin.id) }
  }
  if (filter.pinned === true) conversations = conversations.filter((c) => !!c.pinned_project_id)
  if (filter.favorite === true) conversations = conversations.filter((c) => c.favorite === true)
  let items = conversations.map((c) => missionItem(ctx, c, live))
  if (filter.active === true || args.action === 'active') items = items.filter((item) => item.status !== 'idle')
  items.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || String(b.updated ?? '').localeCompare(String(a.updated ?? '')))
  const running = items.filter((item) => item.status === 'running').length
  const { items: shown, page } = pageOf(items, { cursor: args.cursor, limit: args.limit, key: shortHash({ scope, projectSel: projectSel ?? null, f: filter }) })
  return result({ items: shown }, {
    summary: items.length ? ctx.v2.t('missions.summary.list', { count: items.length, running }) : ctx.v2.t('missions.summary.list_empty'),
    page, untrusted: untrusted('/data/items/*/title'),
  })
}

/**
 * The Companion's mission list (`options.view: "mobile"`): one project's active
 * missions, newest first, each with the header the phone shows (engine,
 * permission level, the context ring) and whether a turn runs. The project is
 * queried before the limit (`limit`, default 100).
 */
async function mobileMissions(ctx: V2CallContext, args: Row): Promise<unknown> {
  const filter = record(args.filter)
  const row = ctx.v2.project({ project: filter.project ?? args.project })
  const limit = typeof args.limit === 'number' && Number.isSafeInteger(args.limit) ? Math.min(Math.max(1, args.limit), MOBILE_MISSION_LIST_MAX) : 100
  const live = await liveSets(ctx)
  const { conversations, truncated } = mobileMissionList(ctx.desktopDb, row.id, limit, live.running)
  const items = conversations.map((conversation) => ({ ref: missionRef(String(conversation.id)), ...conversation }))
  const running = conversations.filter((conversation) => conversation.isStreaming === true).length
  return result({ items, truncated }, {
    summary: items.length ? ctx.v2.t('missions.summary.list', { count: items.length, running }) : ctx.v2.t('missions.summary.list_empty'),
    untrusted: untrusted('/data/items/*/title'),
  })
}

/**
 * The permission level a new mission starts at, as the person picks it in the
 * Companion's New mission sheet (`options.tierLevel` 0–3). Anywhere else the
 * level is the app's default for new missions: an MCP client never sets it.
 */
function companionTierLevel(ctx: V2CallContext, args: Row): number | null {
  const level = optionsOf(args).tierLevel
  if (level === undefined) return null
  if (ctx.sessionState.companion !== true || ctx.firstPartyAgent) throw new V2ToolError('unauthorized', 'A new mission starts at the permission level set in the app (Settings ▸ Missions); options.tierLevel is the Companion\'s own New mission choice.')
  if (typeof level !== 'number' || ![0, 1, 2, 3].includes(level)) throw new V2ToolError('invalid_input', 'options.tierLevel must be 0, 1, 2 or 3.')
  return level
}

async function lifecycle(ctx: V2CallContext, args: Row, method: 'POST' | 'DELETE', suffix: string, key: string, body?: unknown): Promise<unknown> {
  const { id, ref } = await missionId(ctx, args)
  const res = record(await apiCall(ctx, method, `${AGENT}/${enc(id)}${suffix}`, body))
  const conversation = record(res.conversation)
  return result({ ref, ...(conversation.id ? { archived: Boolean(conversation.archivedAt) } : {}), ...(res.restorable ? { restorable: true } : {}) }, { summary: ctx.v2.t(key, { mission: ref }), refs: { mission: ref } })
}

async function purgePreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref } = await missionId(ctx, args)
  const trash = rows(record(await apiCall(ctx, 'GET', `${AGENT}/trash`)).items).map((item) => record(item.conversation)).find((c) => c.id === id)
  const conversation = trash ?? record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`).catch(() => ({}))).conversation)
  if (!conversation.id) throw new V2ToolError('not_found', `${ref} does not exist.`)
  return { effect: ctx.v2.t('missions.preview.purge', { title: excerpt(conversation.title, 80) || ref }), refs: [ref], version: `p${shortHash({ u: conversation.updated_at, d: conversation.deleted_at ?? null, a: conversation.archivedAt ?? null })}` }
}

async function attachmentPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref } = await missionId(ctx, args)
  const attachmentId = String(optionsOf(args).attachmentId)
  const hit = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/attachments`)).attachments).find((a) => a.id === attachmentId)
  if (!hit) throw new V2ToolError('not_found', ctx.v2.t('missions.error.attachment_unknown', { id: attachmentId }))
  return { effect: ctx.v2.t('missions.preview.detach', { name: excerpt(hit.filename ?? hit.name, 120), mission: ref }), refs: [ref], version: `a${shortHash({ id: attachmentId, size: hit.size })}` }
}

// ── Legacy Explore chats (per project) ──────────────────────────────────────

function chatTarget(ctx: V2CallContext, args: Row): { row: ProjectRow; id: string; ref: Ref } {
  const target = ctx.v2.target(args, 'chat')
  const row = ctx.v2.project(args)
  return { row, id: target.id, ref: target.ref }
}
const chatBase = (row: ProjectRow) => `/projects/${enc(row.id)}/chat/conversations`

async function chatGet(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, id, ref } = chatTarget(ctx, args)
  const body = record(await apiCall(ctx, 'GET', `${chatBase(row)}/${enc(id)}`))
  const conversation = record(body.conversation)
  const messages = rows(body.messages).map((m) => ({ id: String(m.id ?? ''), role: String(m.role ?? ''), content: String(m.content ?? ''), created_at: String(m.created_at ?? '') })) as MessageLike[]
  const paged = pageMessages(args, `chat:${id}`, messages)
  const draft = conversation.kind === 'explore' ? record(await apiCall(ctx, 'GET', `${chatBase(row)}/${enc(id)}/spec-draft`).catch(() => ({}))) : {}
  return result({
    ref, project: row.slug, title: conversation.title ?? null, kind: conversation.kind ?? null, model: conversation.model ?? null, messageList: paged.items,
    ...(draft.draft ? { specDraft: { ready: draft.ready === true, title: record(draft.draft).title ?? null } } : {}),
  }, {
    summary: ctx.v2.t('missions.summary.chat_get', { title: excerpt(conversation.title, 80) || ref, count: messages.length }),
    refs: { chat: ref, project: formatRef('project', row.slug) }, page: paged.page,
    untrusted: untrusted('/data/title', '/data/messageList/*/text', '/data/specDraft'),
  })
}

async function chatSend(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, id, ref } = chatTarget(ctx, args)
  const options = optionsOf(args)
  const text = str(args.message)
  if (!text) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.message_required'))
  const { settled } = await sendAndWait(ctx, id, async () => {
    await apiCall(ctx, 'POST', `${chatBase(row)}/${enc(id)}/messages`, { text, ...(options.lightweight !== undefined ? { lightweight: options.lightweight === true } : {}), ...(typeof options.maxTurns === 'number' ? { maxTurns: options.maxTurns } : {}), ...(options.attachments ? { attachments: options.attachments } : {}) })
    return { accepted: true }
  }, { waitMs: waitMsOf(args), queueId: null, done: ['chat_done'], failed: ['chat_error'] })
  return result({ ref, status: settled.status === 'replied' ? 'replied' : settled.status === 'failed' ? 'failed' : 'running', ...(settled.text !== undefined ? { reply: { text: neutralize(clip(settled.text, REPLY_CHARS)) } } : {}), ...(settled.error ? { error: excerpt(settled.error, 400) } : {}) }, {
    summary: settled.status === 'replied' ? ctx.v2.t('missions.summary.replied', { mission: ref, reply: excerpt(settled.text, 200) }) : settled.status === 'failed' ? ctx.v2.t('missions.summary.turn_failed', { mission: ref, error: excerpt(settled.error, 160) }) : ctx.v2.t('missions.summary.working', { mission: ref }),
    refs: { chat: ref }, untrusted: untrusted('/data/reply/text', '/data/error'),
  })
}

// ── The tool ────────────────────────────────────────────────────────────────

/**
 * intent_add_repository / intent_launch_order from an in-app Intent agent: its
 * own Intent only (from its capability, never another mission's), without ref,
 * and at any permission level inside that active Intent (it already writes in
 * those worktrees). Any other caller names the mission or Intent by ref.
 */
function ownIntentArgs(ctx: V2CallContext, args: Row): Row {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) {
    if (args.ref === undefined) throw new V2ToolError('invalid_input', 'ref is required (the mission or Intent).')
    return args
  }
  const own = missionRef(ctx.originConversationId)
  if (args.ref !== undefined && args.ref !== own && args.ref !== ctx.originConversationId) throw new V2ToolError('unauthorized', 'An in-app agent changes only its own Intent: omit ref.')
  return { ...args, ref: own }
}
const ownIntentTierException = (ctx: V2CallContext): boolean => {
  if (!ctx.firstPartyAgent || !ctx.originConversationId || !ctx.requestProjectId) return false
  try {
    const project = ctx.registry.getContext(ctx.requestProjectId) as { flow?: { getByConversation(id: string): { state: string } | null } } | undefined
    return project?.flow?.getByConversation(ctx.originConversationId)?.state === 'active'
  } catch {
    return false
  }
}

const read: V2ActionDef = { tier: 'read', required: ['ref'] }
const write: V2ActionDef = { tier: 'write', required: ['ref'] }
/** Reading a cost is `read`; rebuilding its split from the journals writes derived rows (local, no provider call). */
const costTier = (args: Row): 'read' | 'write' => optionsOf(args).rebuild === true ? 'write' : 'read'
const COST_REBUILD_WAIT_MS = 20_000
const spend: V2ActionDef = { tier: 'ai-spawn', confirm: 'costly', required: ['ref'] }
/**
 * Talking to a mission (a message, a side question, answering its option): a turn, like typing in the
 * app, which never asks. Costly work of its own (launches, Intent, hand-off, renew) keeps `spend`.
 */
const converse: V2ActionDef = { tier: 'ai-spawn', confirm: null, required: ['ref'], maxTokens: CONVERSE_TOKENS }
/** Card decisions that start work of their own (a rail, Intent, CI repair): confirmed like a launch. */
// create: the Contract Layer (AI) runs on the new spec, as the card's Create does.
const LAUNCH_DECISIONS = new Set(['launch', 'implement', 'intent', 'start', 'explore', 'delegate', 'create'])

const simpleIntent = (path: string, key: string): V2ActionDef['handler'] => async (ctx, args) => {
  const target = await intentTarget(ctx, args)
  const flow = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/${enc(target.flowId)}/${path}`)).flow
  return intentResult(ctx, target, flow, key)
}

/** WP7. Missions (agent conversations), Intent sessions and legacy Explore chats. */
export const missionsTool = defineTool({
  name: 'specrails_missions',
  title: 'Missions',
  description: 'Missions: create, send, ask, queue, attachments, subagents, cards; intent_*; chat_* legacy.',
  owner: 'WP7',
  v1Aliases: [['text', 'message'], ['question', 'message']],
  fields: {
    ...WRITE_FIELDS,
    fields: F.fields(MISSION_SECTIONS),
    message: z.string(),
    query: z.string(),
    title: z.string(),
    provider: z.string(),
    model: z.string().describe('update: "default" (also effort) = the provider\'s default'),
    effort: z.string(),
    cardId: z.string().describe('card_decide'),
    decision: z.string().describe('card_decide: the card option'),
    filter: F.filter.describe('list: project, archived, pinned'),
  },
  actions: {
    list: { tier: 'read', doc: 'Missions, running first. filter.project (or "home"), filter.archived (true | "all"), filter.active, filter.pinned, filter.favorite. options.view:"mobile" (Companion): one project\'s active missions, newest first, with tier_level, contextUsage and isStreaming.', handler: listMissions },
    search: {
      tier: 'read', required: ['query'], doc: 'Full-text search over titles and messages.',
      handler: async (ctx, args) => {
        const limit = typeof args.limit === 'number' ? Math.min(args.limit, 50) : 20
        const hits = rows(record(await apiCall(ctx, 'GET', `/agent/search?q=${enc(String(args.query))}&limit=${limit}`)).results)
        const items = hits.map((hit) => {
          const conversation = record(hit.conversation)
          const snippet = record(hit.snippet)
          // Its project, as every listing names it (a client opens the mission in it).
          const row = projectOfPin(ctx, conversation.pinned_project_id)
          return { ref: missionRef(String(conversation.id)), title: conversation.title ?? null, ...(row ? { project: row.slug } : {}), match: hit.match, ...(hit.messageId ? { messageId: hit.messageId } : {}), ...(snippet.text ? { snippet: excerpt(snippet.text, 240) } : {}) }
        })
        return result({ items }, { summary: ctx.v2.t('missions.summary.search', { count: items.length, query: excerpt(args.query, 60) }), untrusted: untrusted('/data/items/*/title', '/data/items/*/snippet') })
      },
    },
    message: {
      ...read, maxTokens: 12_000,
      doc: 'One message of the mission whole (options.message=<id> from get messages, where long ones are truncated; default the last reply), up to 40 000 characters.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const read = await readMission(ctx, id)
        const wanted = str(optionsOf(args).message)
        const message = wanted ? read.messages.find((item) => item.id === wanted) : [...read.messages].reverse().find((item) => item.role === 'assistant')
        if (!message) throw new V2ToolError('not_found', ctx.v2.t('missions.error.no_messages', { mission: ref }))
        const text = clip(message.content, FULL_MESSAGE_CHARS)
        return result({ mission: ref, id: message.id, role: message.role, at: minute(message.created_at), text: neutralize(text), chars: message.content.length, ...(message.content.length > FULL_MESSAGE_CHARS ? { truncated: true } : {}) }, {
          summary: ctx.v2.t('missions.summary.message', { mission: ref, chars: message.content.length }), refs: { mission: ref }, untrusted: untrusted('/data/text'),
        })
      },
    },
    get: { ...read, doc: 'One mission: state, last reply, pending cards, the open plan (steps not done: effective status, the agent\'s own when it differs, helpers per step, source, stale; supervisor.plan: a held or last reminder to update it). fields: messages (newest first; cursor pages older; options.after=<messageId> reads what followed), queue, cards, subagents, attachments, intent, links (runs/specs/deliveries), resources, processes (dev servers and preview app URLs), plan (every step). options.view:"mobile" (Companion): the conversation screen as the phone renders it (last 200 messages whole, receipts, queue, live reply, plan, sub-agents; options.cards:"all" adds every card and the next steps; options.base=<snapshotId> sends only what changed).', handler: getMission },
    create: {
      // With the person's message it starts working in the same call (a turn: the send's tier and confirmation).
      tier: (args) => str(args.message) ? 'ai-spawn' : 'write',
      // Like typing the goal in the app: no confirmation, the reply arrives whole.
      confirm: null,
      maxTokens: CONVERSE_TOKENS,
      doc: 'New mission. message = what the person wants: it starts working on it now (the mission names itself; title optional). Without message, ask the person its goal in one open question, then send. project pins it (omit for Home); provider, model, effort. options.opening:"workspace" (Home): the mission opens with the agent\'s invitation to find or create the repositories and set the project up (Add project ▸ Talk it through in a mission).',
      preview: (ctx, args) => {
        const pin = args.project !== undefined && args.project !== null && args.project !== 'home' ? ctx.v2.project(args) : null
        return { effect: ctx.v2.t('missions.preview.create_send', { project: pin?.slug ?? 'Home' }), refs: [], version: `c${shortHash({ p: pin?.id ?? null, m: str(args.message) ?? '' })}`, cost: { forecastUsd: newMissionForecast(ctx), runs: 1 } }
      },
      handler: async (ctx, args) => {
        const pin = args.project !== undefined && args.project !== null && args.project !== 'home' ? ctx.v2.project(args) : null
        const opening = optionsOf(args).opening === 'workspace' ? ctx.v2.t('missions.opening.workspace') : null
        const tierLevel = companionTierLevel(ctx, args)
        const created = record(record(await apiCall(ctx, 'POST', AGENT, {
          pinnedProjectId: pin?.id ?? null, ...(tierLevel !== null ? { tierLevel } : {}), ...(args.provider ? { provider: args.provider } : {}), ...(args.model ? { model: args.model } : {}), ...(args.effort ? { reasoningEffort: args.effort } : {}),
          ...(str(args.title) ? { title: str(args.title) } : {}), ...(opening ? { opening: { kind: 'workspace', text: opening } } : {}), ...mcpOrigin(ctx),
        })).conversation)
        const id = String(created.id)
        const ref = missionRef(id)
        const engine = { ...(pin ? { project: pin.slug } : {}), provider: created.provider, model: created.model ?? null, effort: created.reasoning_effort ?? null }
        if (str(args.message)) {
          // Created and started at once, like typing the goal in the app: the reply comes back here.
          const sent = await sendMessage(ctx, { ...args, ref }, { skipSelf: true })
          if (isV2Result(sent)) {
            return result({ ...engine, ...(sent.data as Row) }, {
              ...sent, summary: `${ctx.v2.t('missions.summary.created_started', { mission: ref })} ${sent.summary ?? ''}`.trim(), refs: { mission: ref },
            })
          }
          return sent
        }
        return result({ ref, ...engine, ask: opening ?? ctx.v2.t('missions.ask.goal') }, {
          summary: ctx.v2.t(opening ? 'missions.summary.created_opening' : 'missions.summary.created', { mission: ref }), refs: { mission: ref },
        })
      },
    },
    send: {
      ...converse, required: ['ref', 'message'],
      doc: 'Sends the person\'s message and waits up to options.waitMs (default and max 45000) for the reply. Busy mission: queued; options.deliveryMode steer reaches the running turn at its next tool step, interrupt (Intent, only when the person asks) cuts it. options.attachmentIds, options.queueId (idempotent retry; the same text within 10 s is the same message: duplicate). Not replied yet: specrails_wait(until, refs:[ref]) wakes with the reply.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.send'),
      handler: (ctx, args) => sendMessage(ctx, args),
    },
    ask: {
      ...converse, required: ['ref', 'message'],
      doc: 'Side question about the mission (nothing is written to it). options.selection (default: the last reply), options.throughMessageId.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.ask'),
      handler: async (ctx, rawArgs) => {
        const args = rawArgs
        const { id, ref } = await missionId(ctx, args)
        refuseSelf(ctx, id)
        const options = optionsOf(args)
        let selection = str(options.selection) ?? str(args.selection)
        let through = str(options.throughMessageId) ?? str(args.throughMessageId)
        if (!selection || !through) {
          const { messages } = await readMission(ctx, id)
          if (!messages.length) throw new V2ToolError('conflict', ctx.v2.t('missions.error.no_messages'))
          const last = [...messages].reverse().find((message) => message.role === 'assistant' && message.content.trim())
          through ??= messages[messages.length - 1].id
          selection ??= clip((last?.content ?? messages[messages.length - 1].content).trim() || String(args.message), SELECTION_CHARS - 20)
        }
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/side-questions`, { selection, throughMessageId: through, question: String(args.message) }))
        const answer = str(body.answer) ?? str(body.text) ?? ''
        return result({ ref, answer: neutralize(clip(answer, REPLY_CHARS)) }, { summary: ctx.v2.t('missions.summary.answered', { answer: excerpt(answer, 240) }), refs: { mission: ref }, untrusted: untrusted('/data/answer') })
      },
    },
    abort: {
      ...write, doc: 'Stops the running turn (queued messages stay).',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        refuseSelf(ctx, id)
        const res = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/abort`))
        return result({ ref, aborted: res.aborted === true }, { summary: ctx.v2.t(res.aborted ? 'missions.summary.aborted' : 'missions.summary.idle', { mission: ref }), refs: { mission: ref } })
      },
    },
    network_wait: {
      // Continuing now starts a turn (the one the outage cut, plus held messages); the rest only changes the wait.
      tier: (args) => optionsOf(args).op === 'resume' ? 'ai-spawn' : 'write',
      confirm: null,
      required: ['ref'],
      doc: 'Provider unreachable (hold network): options.op resume|pause|wait|cancel.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        refuseSelf(ctx, id)
        const op = optionsOf(args).op
        if (op !== 'resume' && op !== 'pause' && op !== 'wait' && op !== 'cancel') throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.network_op'))
        let body: Row
        try { body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/network-wait`, { action: op })) }
        catch (error) {
          if (error instanceof Error && /NOT_WAITING|not waiting/.test(error.message)) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.not_waiting'))
          throw error
        }
        return result({ ref, op, wait: body.wait ?? null }, { summary: ctx.v2.t(`missions.summary.network_${op}`), refs: { mission: ref } })
      },
    },
    update: {
      ...write, doc: 'Its Intent, on request: options.preHandOff true runs the checks the hand-off runs on the work as it is (and syncs the OpenSpec change when Specrails keeps it), options.syncSpec true only the change; both answer specSync with its step and follow, the wait call, or the reason none started. options.tellAgent true hands the agent what they found (toldAgent). Rename (title), provider, model, effort, options.pin (project, or null for Home), options.favorite (true/false: the person\'s Favorite missions), options.roles (the mission\'s helpers: { useMissionModel: true } runs every helper on the mission\'s own model; { roles: { verifier: { model: "inherit"|"balanced"|"fast"|<model>, effort } } } per role; null clears). Advanced, optional: options.autonomy { autoContinue, maxAutoContinuesPerDay 0–24, backgroundMaxHours 1–168, planNudge, planStaleMinutes 2–240 } or { reset: true } (an autonomous mission continues on its own after a limit; Specrails reminds the agent when its plan goes stale; both on by default). The permission level stays the person\'s.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const options = optionsOf(args)
        // A mission's engine, pin and autonomy are the person's: an in-app agent may rename, never re-engine, re-pin or extend its own autonomy.
        if (ctx.firstPartyAgent && (args.provider !== undefined || args.model !== undefined || args.effort !== undefined || 'pin' in options || 'autonomy' in options)) {
          throw new V2ToolError('unauthorized', 'An in-app agent cannot change a mission\'s provider, model, effort, project pin or autonomy: ask the person to change it in the app.')
        }
        const autonomy = 'autonomy' in options ? autonomyPatch(ctx, options.autonomy) : null
        const body: Row = {}
        if (args.title !== undefined) body.title = args.title
        if (args.provider !== undefined) body.provider = args.provider
        // "default" puts the provider's default back (the stored value clears).
        if (args.model !== undefined) body.model = args.model === 'default' ? null : args.model
        if (args.effort !== undefined) body.reasoningEffort = args.effort === 'default' ? null : args.effort
        if ('pin' in options) body.pinnedProjectId = options.pin === null || options.pin === 'home' ? null : ctx.v2.project({ project: options.pin }).id
        if (typeof options.favorite === 'boolean') body.favorite = options.favorite
        const rolesChange = 'roles' in options
        if (rolesChange && ctx.firstPartyAgent) throw new V2ToolError('unauthorized', 'An in-app agent cannot change a mission\'s helper models: ask the person to change them in the app.')
        // The mission's Intent, on request: options.preHandOff runs the checks the hand-off runs on its work as it is
        // (and brings its OpenSpec change up to date when Specrails keeps it); options.syncSpec only the change;
        // options.tellAgent hands the agent what they found.
        const preHandOff = options.preHandOff === true, tellAgent = options.tellAgent === true
        const syncSpec = preHandOff || options.syncSpec === true
        if (!Object.keys(body).length && !autonomy && !rolesChange && !syncSpec && !tellAgent) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.nothing_to_update'))
        if (rolesChange) await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/roles`, { roleRouting: options.roles ?? null })
        const conversation = Object.keys(body).length
          ? record(record(await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}`, body)).conversation)
          : record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`)).conversation)
        const updatedAutonomy = autonomy ? record(record(await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/autonomy`, autonomy)).autonomy) : null
        const live = await liveSets(ctx)
        const item = missionItem(ctx, conversation, live)
        const helpers = rolesChange ? await missionRoles(ctx, id) : null
        const autonomyData = updatedAutonomy ? { ...record(updatedAutonomy.settings), applies: updatedAutonomy.applies === true } : null
        let specSync: Row | null = null
        if (syncSpec) {
          const target = await intentTarget(ctx, { ...args, ref })
          const answer = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/${enc(target.flowId)}/${preHandOff ? 'pre-hand-off' : 'spec-sync'}`, {}))
          specSync = { started: answer.started === true, ...(answer.reason ? { reason: answer.reason } : {}), ...(typeof answer.step === 'string' ? { step: answer.step } : {}), spec: record(answer.spec) }
        }
        let told: Row | null = null
        if (tellAgent) {
          const target = await intentTarget(ctx, { ...args, ref })
          told = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/${enc(target.flowId)}/spec/tell-agent`, {}))
        }
        const step = specSync && typeof specSync.step === 'string' ? specSync.step : null
        const follow = step ? { tool: 'specrails_wait', args: { action: 'until', refs: [step], for: 'settled' } } : null
        return result({ ...item, ...(helpers ? { helpers } : {}), ...(autonomyData ? { autonomy: autonomyData } : {}), ...(specSync ? { specSync } : {}), ...(told ? { toldAgent: told } : {}), ...(follow ? { follow } : {}) }, {
          summary: specSync ? ctx.v2.t(specSync.started ? 'missions.summary.intent_spec_sync_started' : 'missions.summary.intent_spec_sync_not_started', { ref, reason: String(specSync.reason ?? '') }) : ctx.v2.t('missions.summary.updated', { mission: ref }),
          refs: { mission: ref, ...(step ? { step } : {}) }, untrusted: untrusted('/data/title'),
        })
      },
    },
    archive: { ...write, doc: 'Archives (refused while the mission is live).', handler: (ctx, args) => lifecycle(ctx, args, 'POST', '/archive', 'missions.summary.archived') },
    unarchive: { ...write, handler: (ctx, args) => lifecycle(ctx, args, 'POST', '/unarchive', 'missions.summary.unarchived') },
    delete: {
      tier: 'write', required: ['ref'], doc: 'Moves to trash. Archives first; stops live work. Undo: restore, then unarchive if it was not archived before. Permanent: purge.',
      handler: async (ctx, args) => {
        const { id } = await missionId(ctx, args)
        const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`)).conversation)
        if (!conversation.archivedAt) await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/archive`)
        return lifecycle(ctx, args, 'DELETE', '', 'missions.summary.deleted')
      },
    },
    restore: { ...write, doc: 'Restores a trashed mission; it stays archived (unarchive brings it back to the list).', handler: (ctx, args) => lifecycle(ctx, args, 'POST', '/restore', 'missions.summary.restored') },
    trash: {
      tier: 'read', doc: 'Recently deleted missions (purged after the retention). filter.project.',
      handler: async (ctx, args) => {
        const filter = record(args.filter)
        const pin = filter.project !== undefined ? ctx.v2.project({ project: filter.project }) : null
        const body = record(await apiCall(ctx, 'GET', `${AGENT}/trash${pin ? `?projectId=${enc(pin.id)}` : ''}`))
        const all = rows(body.items).map((item) => ({ ref: missionRef(String(record(item.conversation).id)), title: record(item.conversation).title ?? null, deleted: minute(item.deletedAt), purgeAt: minute(item.purgeAt) }))
        const { items, page } = pageOf(all, { cursor: args.cursor, limit: args.limit, key: `t:${pin?.id ?? ''}` })
        return result({ items, retentionDays: body.retentionDays }, { summary: ctx.v2.t('missions.summary.trash', { count: all.length, days: Number(body.retentionDays ?? 30) }), page, untrusted: untrusted('/data/items/*/title') })
      },
    },
    purge: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref'], doc: 'Deletes a mission permanently (history, attachments, process history). Always confirmed.',
      preview: purgePreview,
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`).catch(() => ({}))).conversation)
        if (conversation.id && !conversation.archivedAt) await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/archive`)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}?permanent=1`)
        return result({ ref, purged: true }, { summary: ctx.v2.t('missions.summary.purged', { mission: ref }) })
      },
    },
    branch: {
      tier: 'write', required: ['ref'], doc: 'New mission from this one: options.mode fork (history up to options.throughMessageId, default the last message) or empty.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const options = optionsOf(args)
        const mode = options.mode === 'empty' ? 'empty' : 'fork'
        let through = str(options.throughMessageId)
        if (!through) {
          const { messages } = await readMission(ctx, id)
          through = messages.length ? messages[messages.length - 1].id : null
          if (!through) throw new V2ToolError('conflict', ctx.v2.t('missions.error.no_messages'))
        }
        const created = record(record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/branch`, { mode, throughMessageId: through })).conversation)
        const fork = missionRef(String(created.id))
        return result({ ref: fork, from: ref, mode }, { summary: ctx.v2.t('missions.summary.branched', { mission: fork, from: ref }), refs: { mission: fork, from: ref } })
      },
    },
    renew: {
      ...spend, doc: 'Starts fresh with a summary: writes a summary of the mission (AI) and the next turn opens a new provider session from it. Refused while busy or in Intent.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.renew'),
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/session/renew`, { language: ctx.v2.lang }))
        const summary = record(body.summary)
        return result({ ref, messageId: body.messageId, summary: neutralize(clip(String(summary.summary ?? summary.content ?? ''), 1_500)) }, { summary: ctx.v2.t('missions.summary.renewed', { mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/summary') })
      },
    },
    session_renew: {
      ...spend, doc: 'Forces an automatic session renewal (Intent: a fresh agent session in the same worktree and branch, seeded with a handoff of the plan, decisions, files and next step; a plain mission: from a summary), then one automatic turn continues the work (options.continue false: none). Runs now when nothing is live, else at the next safe point (data.waitsOn: turn, background-turn, queued-input, sub-agents). intent_get shows the session context and generation (a paused Intent: how it resumes, data.resume).',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.session_renew'),
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/session/renewal`, { ...(optionsOf(args).continue === false ? { continue: false } : {}) }))
        const outcome = record(body.outcome)
        const renewal = body.renewal ? sessionView(record(body.renewal)) : null
        const status = String(outcome.status ?? 'none')
        const summaryKey = status === 'renewed' ? 'missions.summary.session_renewed' : status === 'pending' ? 'missions.summary.session_renewal_pending' : 'missions.summary.session_renewal_none'
        return result({
          ref, status,
          // `inPlace`: a fresh provider session in the same Core session (Core 5.24); else a new Core session.
          ...(status === 'renewed' ? { fromSession: outcome.fromSession ?? null, toSession: outcome.toSession ?? null, ...(outcome.mode ? { inPlace: outcome.mode === 'fresh-provider' } : {}), ...(outcome.applied === false ? { applying: true } : {}) } : {}),
          ...(status === 'pending' ? { waitsOn: Array.isArray(outcome.waitsOn) ? outcome.waitsOn : [], since: minute(outcome.since) } : {}),
          ...(status === 'none' ? { reason: outcome.reason ?? null } : {}),
          ...(renewal ? { session: renewal } : {}),
        }, { summary: ctx.v2.t(summaryKey, { mission: ref, waits: Array.isArray(outcome.waitsOn) ? outcome.waitsOn.join(', ') : '' }), refs: { mission: ref } })
      },
    },
    queue_edit: {
      tier: 'write', required: ['ref', 'options.queueId', 'message'], doc: 'Edits a queued message (refused once dispatched).',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}`, { text: String(args.message) })
        return result({ ref, queueId: optionsOf(args).queueId, edited: true }, { summary: ctx.v2.t('missions.summary.queue_edited', { mission: ref }), refs: { mission: ref } })
      },
    },
    queue_steer: {
      tier: 'write', required: ['ref', 'options.queueId'], doc: 'Injects a queued message into the running turn now.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}/steer`)
        return result({ ref, queueId: optionsOf(args).queueId, steered: true }, { summary: ctx.v2.t('missions.summary.queue_steered', { mission: ref }), refs: { mission: ref } })
      },
    },
    queue_remove: {
      tier: 'write', required: ['ref', 'options.queueId'], doc: 'Drops a queued message.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}`)
        return result({ ref, queueId: optionsOf(args).queueId, removed: true }, { summary: ctx.v2.t('missions.summary.queue_removed', { mission: ref }), refs: { mission: ref } })
      },
    },
    attach: {
      tier: 'write', required: ['ref', 'options.file'], doc: 'Uploads a local file (options.file path, ≤ 25 MB) or inline options.base64 (≤ 5 MB, options.file names it). Send it with send(options.attachmentIds).',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const file = await readUpload(ctx, args)
        const attachment = await upload(ctx, id, file)
        return result({ ref, ...attachmentView(attachment) }, { summary: ctx.v2.t('missions.summary.attached', { name: file.name, mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/name') })
      },
    },
    attachments: {
      ...read,
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const items = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/attachments`)).attachments).map(attachmentView)
        return result({ ref, items }, { summary: ctx.v2.t('missions.summary.attachments', { count: items.length, mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/items/*/name') })
      },
    },
    detach: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref', 'options.attachmentId'], doc: 'Deletes an attachment file. Always confirmed.',
      preview: attachmentPreview,
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}/attachments/${enc(String(optionsOf(args).attachmentId))}`)
        return result({ ref, attachmentId: optionsOf(args).attachmentId, deleted: true }, { summary: ctx.v2.t('missions.summary.detached', { mission: ref }), refs: { mission: ref } })
      },
    },
    subagents: {
      ...read, doc: 'Sub-agents of the mission\'s Core session; options.subagentId pages its activity (options.after seq, limit).',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const options = optionsOf(args)
        if (str(options.subagentId)) {
          const after = typeof options.after === 'number' ? options.after : 0
          const limit = typeof args.limit === 'number' ? args.limit : 50
          const page = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/subagents/${enc(String(options.subagentId))}/events?after=${after}&limit=${limit}`))
          const events = rows(page.events).map((event) => ({ seq: event.seq, channel: event.channel, ...(event.delta ? { text: neutralize(clip(String(event.delta), 600)) } : {}), ...(event.tool ? { tool: record(event.tool).name ?? record(event.tool).tool } : {}), at: minute(event.createdAt) }))
          const last = events[events.length - 1]
          return result({ ref, subagentId: options.subagentId, events, ...(page.hasMore && last ? { nextAfter: last.seq } : {}) }, { summary: ctx.v2.t('missions.summary.subagent_events', { count: events.length }), refs: { mission: ref }, untrusted: untrusted('/data/events/*/text') })
        }
        const body = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/subagents`))
        const items = (rows(body.subagents).length ? rows(body.subagents) : rows(record(body.session).subagents)).map(subagentView)
        const working = items.filter((item) => item.phase === 'running').length
        return result({ ref, items }, { summary: ctx.v2.t('missions.summary.subagents', { count: items.length, working }), refs: { mission: ref }, untrusted: untrusted('/data/items/*/description', '/data/items/*/result') })
      },
    },
    cost: {
      tier: costTier, required: ['ref'], doc: 'What the mission cost (every surface: its turns and its Intents\' turns, provider-billed costUsd) and who spent it: breakdown.own vs breakdown.subagents (sub-agent shares are carved estimates, estimated:true; they sum with own to the billed turns), bySubagent, byPlanStep (step in progress when each sub-agent was launched); metrics: avgContextTokensPerCall, compactions, costPerCompletedStepUsd, replyLatency (median/p90 ms; estimated:true when request counts were rebuilt). attribution: complete | partial | rebuilding (how much of the billed cost the split covers; turns recorded before cost attribution have none until rebuilt). options.rebuild:true rebuilds the missing split from the Core session journals (local, no provider call; waits options.waitMs, default 20000) and reports its progress. view detail: every sub-agent and the per-turn split. An Intent alone: intent_cost.',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const options = optionsOf(args)
        const raw = options.rebuild === true
          ? record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/cost/rebuild`, { waitMs: boundedWaitMs(options, COST_REBUILD_WAIT_MS, 30_000) }))
          : record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/cost`))
        const cost = costView(raw, ctx.v2.view === 'detail')
        const breakdown = record(cost.breakdown)
        return result({ ref, ...cost }, {
          summary: `${ctx.v2.t('missions.summary.mission_cost', { usd: Number(cost.costUsd ?? 0).toFixed(2), turns: Number(cost.turns ?? 0), subagents: Number(record(breakdown.subagents).usd ?? 0).toFixed(2) })}${attributionNote(ctx, cost.attribution)}`,
          refs: { mission: ref }, untrusted: untrusted(...COST_UNTRUSTED),
        })
      },
    },
    usage: {
      ...read, required: ['ref'], doc: 'Consumption by agent of a mission (ref mission:) or one Intent (ref intent:): who processed how many tokens and what it cost. totals: processedTokens (fresh input + cache writes + output), allTokens (cache reads too), tokens by kind (input is fresh input for every provider; null = not reported, never estimated), costUsd (billed plus rate-card: costEstimated). agents: main (the agent, with its context window: percent, level normal|warning|danger), intent:<id> (an Intent\'s agent), running sub-agents with their own context, the top others, others (folded, count), unitemized (reported for every agent but not itemized: Claude sub-agents\' output, auxiliary calls). itemized: full | prompt-only | none. billing per provider (plan | api | unknown); headline: cost when one bills per token, else tokens. coverage partial names what is missing. view detail: every sub-agent of a mission.',
      handler: async (ctx, args) => {
        if (parseRef(args.ref)?.kind === 'intent') {
          const target = await intentTarget(ctx, args)
          const cost = record(await apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/cost`))
          if (!cost.usage) throw new V2ToolError('not_found', 'This Intent has no consumption to show yet.')
          const usage = usageView(record(cost.usage))
          return result({ ref: target.ref, ...usage }, { summary: usageSummary(ctx, 'missions.summary.intent_usage', usage), refs: { intent: target.ref }, untrusted: untrusted(...USAGE_UNTRUSTED) })
        }
        const { id, ref } = await missionId(ctx, args)
        const detail = ctx.v2.view === 'detail'
        const usage = usageView(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/usage${detail ? '?detail=1' : ''}`)))
        return result({ ref, ...usage }, { summary: usageSummary(ctx, 'missions.summary.mission_usage', usage), refs: { mission: ref }, untrusted: untrusted(...USAGE_UNTRUSTED) })
      },
    },
    files: {
      ...read, maxTokens: 2_000,
      doc: 'query: a file name, or its letters in order (fuzzy, like @file in the composer). Searches the Intent worktrees while one is active, else the project\'s repositories (limit ≤ 50). Names only; read one with specrails_integrations(code_read) and the returned repositoryId and path.',
      handler: async (ctx, args) => {
        // `query` is checked here, not declared required: the catalog's Needs line stays one group.
        const query = str(args.query)
        if (!query) throw new V2ToolError('invalid_input', 'files needs query: a file name, or a few of its letters in order.')
        const { id, ref } = await missionId(ctx, args)
        const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, Math.floor(args.limit)), 50) : 20
        const body = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/files?q=${enc(query)}&limit=${limit}`))
        const items = rows(body.matches).map((match) => ({ path: match.path, repository: match.repositoryName, repositoryId: match.repositoryId, ...(match.worktree ? { worktree: true } : {}) }))
        return result({ ref, scope: body.scope ?? 'project', items, ...(body.truncated ? { truncated: true } : {}) }, {
          summary: ctx.v2.t('missions.summary.files', { count: items.length, query: excerpt(query, 60) }),
          refs: { mission: ref }, untrusted: untrusted('/data/items/*/path', '/data/items/*/repository'),
        })
      },
    },
    subagents_stop: {
      ...write, doc: 'Stops sub-agents (options.subagentIds; default all of the mission).',
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const ids = optionsOf(args).subagentIds
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/subagents/stop`, Array.isArray(ids) ? { subagentIds: ids } : {}))
        const stopped = Array.isArray(body.stopped) ? body.stopped : []
        return result({ ref, stopped }, { summary: ctx.v2.t('missions.summary.subagents_stopped', { count: stopped.length }), refs: { mission: ref } })
      },
    },
    card_decide: {
      tier: (args) => isSpendDecision(args) ? 'ai-spawn' : 'write',
      // Approving a workspace plan clones from the network and writes folders and a project: external.
      confirm: (args) => String(args.decision) === 'approve' ? 'external' : LAUNCH_DECISIONS.has(String(args.decision)) ? 'costly' : null,
      maxTokens: CONVERSE_TOKENS,
      required: ['ref', 'cardId', 'decision'],
      choose: { fields: ['decision'], point: cardPoint },
      doc: 'Decides a pending card (ids and decisions in get: pendingCards; no decision: the person picks). options: option index or text (one choice; a card mixing several questions is answered with send, in words); intent-draft: restated|alternative|explore (start Intent from it)|delegate; spec-draft: create (persists the agent\'s draft; then spec-created: assign|dismiss, and assign opens a rail-launch card); rail-launch: launch (options edit it first: rail index/ref/"new" + railName, specIds, loopId or mode, profile, repositoryIds, targetPr, baseBranch; provider/model/effort)|dismiss; flow-offer: intent|implement|dismiss; workspace-plan: approve (options.include indexes, options.destinations {index: folder}, options.projectName)|dismiss; pr-ci-offer: start|dismiss. Delivery cards: specrails_deliveries.',
      preview: cardPreview,
      handler: decideCard,
    },
    limit_continue: {
      ...spend,
      // Cancelling the scheduled continue spends nothing.
      tier: (args) => optionsOf(args).at === null ? 'write' : 'ai-spawn',
      confirm: (args) => optionsOf(args).at === null ? null : 'costly',
      doc: 'After a usage limit: continue by itself at the reset (options.at ISO; default the reset time) or cancel (options.at null).',
      preview: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const readValue = await readMission(ctx, id)
        const limit = openLimit(readValue.messages)
        const at = 'at' in optionsOf(args) ? optionsOf(args).at : limit?.resumeAt ?? null
        return { effect: ctx.v2.t(at ? 'missions.preview.limit_continue' : 'missions.preview.limit_cancel', { at: String(at ?? '') }), refs: [ref], version: missionState(ctx, id, readValue, projectCards(readValue.messages, { busy: readValue.live.isStreaming === true, provider: String(readValue.conversation.provider ?? 'claude') })).version, ...(at ? { cost: { forecastUsd: missionForecast(ctx, id), runs: 1 } } : {}) }
      },
      handler: async (ctx, args) => {
        const { id, ref } = await missionId(ctx, args)
        const options = optionsOf(args)
        let at = 'at' in options ? options.at : undefined
        if (at === undefined) {
          at = openLimit((await readMission(ctx, id)).messages)?.resumeAt ?? undefined
          if (!at) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.no_limit'))
        }
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/limit-continue`, { at: at ?? null }))
        return result({ ref, at: body.at ?? null }, { summary: ctx.v2.t(body.at ? 'missions.summary.limit_scheduled' : 'missions.summary.limit_cancelled', { at: String(body.at ?? '') }), refs: { mission: ref } })
      },
    },
    intent_list: {
      tier: 'read', doc: 'Missions in Intent in a project, and whether Intent can run here (availability, missing capabilities).',
      handler: async (ctx, args) => {
        const row = ctx.v2.project(args)
        const [availability, open] = await Promise.all([
          apiCall(ctx, 'GET', `${flowBase(row)}/availability`).catch((err: unknown) => ({ available: false, reason: err instanceof Error ? oneLine(err.message, 160) : 'unavailable' })),
          apiCall(ctx, 'GET', `${flowBase(row)}/open`).catch(() => ({ flows: [] })),
        ])
        const items = rows(record(open).flows).map((flow) => ({ ref: intentRef(row, String(flow.id)), mission: missionRef(String(flow.conversationId)), state: flow.state, ...(flow.branch ? { branch: flow.branch } : {}) }))
        const avail = record(availability)
        return result({ available: avail.available === true, ...(avail.missing ? { missing: avail.missing } : {}), ...(avail.reason ? { reason: avail.reason } : {}), items }, {
          summary: ctx.v2.t(avail.available === true ? 'missions.summary.intent_list' : 'missions.summary.intent_unavailable', { count: items.length, project: row.slug }),
          refs: { project: formatRef('project', row.slug) },
        })
      },
    },
    intent_start: {
      tier: 'ai-spawn', confirm: 'costly', oneOf: ['message', 'options.spec'], maxTokens: CONVERSE_TOKENS,
      doc: 'Starts Intent (Explore: the agent investigates and builds with you in isolated worktrees; Hand off = Delegate later): message = the idea, sent as your first message (the agent replies in the same call), or options.spec (start from that spec); title = the spec title and branch name (default: from the message); ref = an existing mission (default: a new mission in project, with provider/model/effort); options.repository for multi-repository projects; options.repositories = every repository the solution spans (one worktree each, one branch).',
      preview: async (ctx, args) => {
        const row = args.ref ? null : ctx.v2.project(args)
        return { effect: ctx.v2.t('missions.preview.intent_start', { project: row?.slug ?? String(args.ref) }), refs: args.ref ? [String(args.ref)] : [], version: `i${shortHash({ r: args.ref ?? null, p: row?.id ?? null })}`, cost: { forecastUsd: null, runs: 1 } }
      },
      handler: async (ctx, args) => {
        const options = optionsOf(args)
        let conversationId: string
        let row: ProjectRow
        if (args.ref) {
          conversationId = (await missionId(ctx, args)).id
          const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(conversationId)}`)).conversation)
          row = projectOfPin(ctx, conversation.pinned_project_id) ?? ctx.v2.project(args)
        } else {
          row = ctx.v2.project(args)
          const created = record(record(await apiCall(ctx, 'POST', AGENT, { pinnedProjectId: row.id, ...(args.provider ? { provider: args.provider } : {}), ...(args.model ? { model: args.model } : {}), ...(args.effort ? { reasoningEffort: args.effort } : {}), ...mcpOrigin(ctx) })).conversation)
          conversationId = String(created.id)
        }
        let ticketId: number | undefined
        if (options.spec !== undefined) {
          const spec = ctx.v2.target({ project: row.slug, ref: typeof options.spec === 'number' ? String(options.spec) : options.spec }, 'spec')
          ticketId = Number(spec.id)
        }
        let flow = null as unknown as IntentSession
        // A seeded Intent (a spec or a stored intent) begins with its own opening turn: wait for it like a
        // send, so the person hears what the mission found and picks from the choices it proposed.
        const { response, settled } = await sendAndWait(ctx, conversationId, async () => {
          flow = record(record(await apiCall(ctx, 'POST', flowBase(row), {
            conversationId, idea: str(args.message) ?? '', ...(ticketId ? { ticketId } : {}), ...(str(args.title) ? { title: str(args.title) } : {}), ...(str(options.repository) ? { repositoryId: str(options.repository) } : {}),
            // Several repositories: one Intent across all of them (one worktree each, one branch).
            ...(Array.isArray(options.repositories) ? { repositoryIds: options.repositories.filter((value): value is string => typeof value === 'string') } : {}),
          })).flow) as unknown as IntentSession
          return {}
        }, { waitMs: waitMsOf(args), queueId: null, done: ['agent_done', 'agent_turn_done'], failed: ['agent_error'], waitsFor: () => Boolean(flow?.returnBriefing) })
        const target: IntentTarget = { row, flowId: flow.id, ref: intentRef(row, flow.id), flow }
        // A free idea is the person's first message to the Intent agent: it starts the
        // first turn (as typing it in the app would), not only the spec title and branch.
        if (!flow.returnBriefing && !ticketId && str(args.message)) {
          const sent = await sendMessage(ctx, { ref: missionRef(conversationId), message: args.message, options: { ...(options.waitMs !== undefined ? { waitMs: options.waitMs } : {}) } }, { skipSelf: true })
          if (!isV2Result(sent)) return sent
          const latest = record(record(await apiCall(ctx, 'GET', `${flowBase(row)}/${enc(flow.id)}`)).flow) as unknown as IntentSession
          const { ref: _sentRef, accepted: _sentAccepted, queued: _sentQueued, ...sentData } = sent.data as Row
          const current: IntentTarget = { ...target, flow: latest.id ? latest : flow }
          return result({ ...intentView(current), turn: sentData }, {
            summary: sent.summary, refs: { intent: current.ref, mission: missionRef(conversationId) },
            // The Intent's own state (busy while the turn still runs), never the mission's.
            state: intentState(ctx, current, (sentData as Row).status === 'working' || (sentData as Row).status === 'queued'),
            untrusted: untrusted('/data/returnBriefing', '/data/turn/reply/text', '/data/turn/error'),
          })
        }
        if (!flow.returnBriefing) return intentResult(ctx, target, flow, 'missions.summary.intent_started')
        const turn = await turnResult(ctx, conversationId, missionRef(conversationId), response, settled, {
          keys: { replied: 'missions.summary.intent_replied', working: 'missions.summary.intent_working' }, vars: { ref: target.ref },
        })
        if (!isV2Result(turn)) return turn
        const { ref: _missionRef, accepted: _accepted, queued: _queued, ...turnData } = turn.data as Row
        return result({ ...intentView(target), turn: turnData }, {
          summary: turn.summary, refs: { intent: target.ref, mission: missionRef(conversationId) },
          state: turn.state ?? intentState(ctx, target, settled.status === 'pending'),
          untrusted: untrusted('/data/returnBriefing', '/data/turn/reply/text', '/data/turn/error'),
        })
      },
    },
    intent_get: {
      ...read, doc: 'The Intent session (intent or mission ref): state, branch, spec, delivery, legal moves; while open, its turn (running, live text), last reply, pending cards, preview apps (appUrls), its pre-hand-off and living spec (livingSpec: checks with verdict passed|failed|blocked, its commands and whether the tree is still the one checked; state and health of the OpenSpec change; history. Present once one ran or Specrails keeps the spec) and the open plan (steps in progress, in review or blocked with their helpers, source, stale). view detail adds diff totals and cost.',
      handler: async (ctx, args) => {
        const target = await intentTarget(ctx, args)
        const progress = target.flow.state === 'active' || target.flow.state === 'paused' ? await intentProgress(ctx, target) : null
        const extra: Row = { ...(progress?.data ?? {}) }
        // Its agent session: context used, generation and what a pending renewal waits on;
        // paused, how its next session starts (`resumeWith`, the handoff posted at pause).
        if ((target.flow.state === 'active' || target.flow.state === 'paused') && target.flow.conversationId) {
          const body = record(await apiCall(ctx, 'GET', `${AGENT}/${enc(target.flow.conversationId)}/session/renewal`).catch(() => null))
          if (target.flow.state === 'active' && body.renewal && record(body.renewal).surface === 'intent') extra.session = sessionView(record(body.renewal))
          if (target.flow.state === 'paused' && body.resume) extra.resume = resumeView(record(body.resume))
        }
        // The living spec: where Specrails' own OpenSpec change of this Intent stands and what it still misses.
        if (target.flow.state === 'active' || target.flow.state === 'paused') {
          const spec = record(record(await apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/spec?fresh=1`).catch(() => null)).spec)
          if (spec.state && (spec.enabled === true || spec.state !== 'never' || spec.checks || spec.checking === true)) extra.livingSpec = spec
        }
        if (ctx.v2.view === 'detail') {
          const [diff, cost] = await Promise.all([
            apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/diff`).catch(() => null),
            apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/cost`).catch(() => null),
          ])
          if (diff) extra.diff = record(diff).totals
          if (cost) extra.cost = costView(record(cost))
        }
        return intentResult(ctx, target, target.flow, 'missions.summary.intent_get', extra, progress ?? undefined)
      },
    },
    intent_pause: { ...write, doc: 'Pauses (stops its dev servers, closes the agent session).', handler: simpleIntent('pause', 'missions.summary.intent_paused') },
    intent_resume: { ...spend, doc: 'Resumes a paused Intent (reopens its agent session).', preview: (ctx, args) => intentPreview(ctx, args, 'missions.preview.intent_resume', 'turn'), handler: simpleIntent('resume', 'missions.summary.intent_resumed') },
    intent_hand_off: {
      ...spend, required: ['ref'], doc: 'Hand off (the app\'s Delegate step for built work): a rail turns what the Intent BUILT (its worktrees\' diff, every repository) into a spec, verifies, reviews and prepares one delivery (one PR per repository). Needs built changes: with an empty diff it is refused. Like the app\'s Hand off: options.rail (index or rail ref) defaults to the first free rail (a new one when none is free), the engine to the mission\'s (provider, model, effort override); options.loopId; options.verifyInCi: true leaves verification to CI when a check cannot run here (no check, missing toolchain, private registry), only with the person\'s OK.',
      preview: async (ctx, args) => {
        const base = await intentPreview(ctx, args, 'missions.preview.intent_hand_off', 'launch')
        const target = await intentTarget(ctx, args)
        // Nothing built yet: refuse before the confirmation, not after a failed run.
        const built = record(await apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/diff`).catch(() => null))
        if (built.totals && record(built.totals).files === 0) {
          throw new V2ToolError('conflict', 'Nothing to hand off yet: the Intent has not changed any file. Hand off turns what the Intent built into a spec and a delivery; ask the Intent agent to build the change first (specrails_missions send), then hand off.', {
            next: [{ tool: 'specrails_missions', args: { action: 'send', ref: missionRef(target.flow.conversationId) }, why: 'Ask the Intent agent to build the change.' }],
          })
        }
        const rail = await handOffRail(ctx, target, optionsOf(args).rail, { create: false })
        // Before the spend: name the repositories whose verification has nothing to run on its own.
        // A one-repository Intent's diff lists no repositories: its own is the one to check.
        const own = target.flow.repositoryId ?? `primary-${target.row.id}`
        const unchecked = await repositoriesWithoutChecks(ctx, target.row, rows(built.repositories).length ? rows(built.repositories) : [{ repositoryId: own }])
        const verifyInCi = optionsOf(args).verifyInCi === true
        const warning = verifyInCi ? ` ${ctx.v2.t('missions.preview.verify_in_ci')}` : unchecked.length ? ` ${ctx.v2.t('missions.preview.hand_off_unchecked', { repositories: unchecked.join(', ') })}` : ''
        return { ...base, effect: `${base.effect} ${rail.index === null ? ctx.v2.t('missions.preview.hand_off_new_rail') : ctx.v2.t('missions.preview.hand_off_rail', { rail: `Rail ${rail.index + 1}` })}${warning}`, version: `i${shortHash({ v: base.version, rail: rail.index, unchecked, ci: verifyInCi })}` }
      },
      handler: async (ctx, args) => {
        const target = await intentTarget(ctx, args)
        const options = optionsOf(args)
        const { index: railIndex } = await handOffRail(ctx, target, options.rail, { create: true })
        const body = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/${enc(target.flowId)}/hand-off`, {
          railIndex, ...(str(options.loopId) ? { loopId: str(options.loopId) } : {}), ...(options.verifyInCi === true ? { verifyInCi: true } : {}), ...(args.provider ? { aiEngine: args.provider } : { engine: 'mission' }), ...(args.model ? { model: args.model } : {}), ...(args.effort ? { reasoningEffort: args.effort } : {}),
        }))
        return intentResult(ctx, target, body.flow, 'missions.summary.intent_handed_off', runsOf(target.row, body))
      },
    },
    intent_return: {
      // Like the app's Back to Intent it also starts one agent turn (AI) that reads why the run stopped.
      ...converse, doc: 'Back to Intent: the stopped Intent → Spec run gives every worktree back (intent or delivery ref), and the Intent agent starts ONE turn on its own that reads why the run stopped (AI, billed like a message). Wait for that turn (intent_get turn.running) before sending yours, or send yours right away: it queues after it.',
      handler: async (ctx, args) => {
        const { target, deliveryId } = await byDelivery(ctx, args)
        const flow = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/by-delivery/${enc(deliveryId)}/return`)).flow
        return intentResult(ctx, target, flow, 'missions.summary.intent_returned')
      },
    },
    intent_relaunch: {
      ...spend, doc: 'Relaunches the Intent → Spec run on the same worktree, rail and engine (intent or delivery ref). options.verifyInCi: true leaves verification to CI when a check cannot run here (false runs every check again); omitted keeps the stopped run\'s choice.',
      // An intent or delivery ref, like the handler.
      preview: async (ctx, args) => {
        const base = await intentPreview(ctx, args, 'missions.preview.intent_relaunch', 'launch', (await byDelivery(ctx, args)).target)
        const verifyInCi = optionsOf(args).verifyInCi
        return verifyInCi === true ? { ...base, effect: `${base.effect} ${ctx.v2.t('missions.preview.verify_in_ci')}`, version: `i${shortHash({ v: base.version, ci: true })}` } : base
      },
      handler: async (ctx, args) => {
        const { target, deliveryId } = await byDelivery(ctx, args)
        const verifyInCi = optionsOf(args).verifyInCi
        const body = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/by-delivery/${enc(deliveryId)}/relaunch`, typeof verifyInCi === 'boolean' ? { verifyInCi } : undefined))
        return intentResult(ctx, target, body.flow, 'missions.summary.intent_relaunched', runsOf(target.row, body))
      },
    },
    intent_discard: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref'], doc: 'Discards the Intent: removes its worktree and branch (a placeholder spec is deleted; an existing spec is restored). Always confirmed.',
      preview: (ctx, args) => intentPreview(ctx, args, 'missions.preview.intent_discard', null),
      handler: simpleIntent('discard', 'missions.summary.intent_discarded'),
    },
    intent_close: { ...write, doc: 'Closes an Intent that needs review, keeping the branch and spec.', handler: simpleIntent('close', 'missions.summary.intent_closed') },
    intent_add_repository: {
      tier: 'write', tierException: ownIntentTierException,
      doc: 'Adds a project repository to an open Intent: its own worktree on the Intent\'s branch; the solution then spans it (options.repository). ref: the mission or Intent (an in-app Intent agent omits it: its own).',
      handler: async (ctx, args) => {
        const repository = str(optionsOf(args).repository)
        if (!repository) throw new V2ToolError('invalid_input', 'options.repository is required (a repository id of the project).')
        const target = await intentTarget(ctx, ownIntentArgs(ctx, args))
        const flow = record(await apiCall(ctx, 'POST', `${flowBase(target.row)}/${enc(target.flowId)}/repositories`, { repositoryId: repository })).flow
        return intentResult(ctx, target, flow, 'missions.summary.intent_repository_added')
      },
    },
    intent_launch_order: {
      tier: 'write', tierException: ownIntentTierException,
      doc: 'Sets which repositories\' pull requests must merge before others: options.dependsOn = { repositoryId: [repositoryIds merged before it] }. Specrails blocks an out-of-order merge unless forced. ref: the mission or Intent (an in-app Intent agent omits it: its own).',
      handler: async (ctx, args) => {
        const dependsOn = optionsOf(args).dependsOn
        if (!dependsOn || typeof dependsOn !== 'object' || Array.isArray(dependsOn)) throw new V2ToolError('invalid_input', 'options.dependsOn must map a repository id to the repository ids merged before it.')
        const order = Object.entries(dependsOn as Record<string, unknown>).map(([repositoryId, deps]) => ({ repositoryId, dependsOn: Array.isArray(deps) ? deps.filter((dep): dep is string => typeof dep === 'string') : [] }))
        const target = await intentTarget(ctx, ownIntentArgs(ctx, args))
        const flow = record(await apiCall(ctx, 'PUT', `${flowBase(target.row)}/${enc(target.flowId)}/launch-order`, { order })).flow
        return intentResult(ctx, target, flow, 'missions.summary.intent_launch_order_set')
      },
    },
    intent_diff: {
      ...read, doc: 'Files changed on the Intent branch (paged).',
      handler: async (ctx, args) => {
        const target = await intentTarget(ctx, args)
        const diff = record(await apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/diff`))
        const files = rows(diff.files).map((file) => ({ path: file.path, ...(file.status ? { status: file.status } : {}), additions: file.additions, deletions: file.deletions }))
        const { items, page } = pageOf(files, { cursor: args.cursor, limit: args.limit ?? 50, key: `d:${target.flowId}` })
        const totals = record(diff.totals)
        return result({ ref: target.ref, branch: diff.branch ?? null, totals, items }, { summary: ctx.v2.t('missions.summary.intent_diff', { files: Number(totals.files ?? files.length), add: Number(totals.additions ?? 0), del: Number(totals.deletions ?? 0) }), refs: { intent: target.ref }, page, untrusted: untrusted('/data/items/*/path') })
      },
    },
    intent_cost: {
      tier: costTier, required: ['ref'], doc: 'Provider-billed cost of the Intent turns (costUsd, never estimated) and who spent it: breakdown.own vs breakdown.subagents (the agent\'s own turns vs its sub-agents; sub-agent shares are carved estimates, estimated:true), bySubagent, byPlanStep (step in progress when each sub-agent was launched); metrics: avgContextTokensPerCall, compactions, costPerCompletedStepUsd, replyLatency (median/p90 ms). attribution: complete | partial | rebuilding. options.rebuild:true rebuilds the missing split of its mission from the Core session journals (local; waits options.waitMs, default 20000). view detail: every sub-agent and the per-turn split.',
      handler: async (ctx, args) => {
        const target = await intentTarget(ctx, args)
        const options = optionsOf(args)
        const rebuild = options.rebuild === true && target.flow.conversationId
          ? record(await apiCall(ctx, 'POST', `${AGENT}/${enc(target.flow.conversationId)}/cost/rebuild`, { waitMs: boundedWaitMs(options, COST_REBUILD_WAIT_MS, 30_000) })).rebuild
          : undefined
        const cost = costView({ ...record(await apiCall(ctx, 'GET', `${flowBase(target.row)}/${enc(target.flowId)}/cost`)), ...(rebuild ? { rebuild } : {}) }, ctx.v2.view === 'detail')
        return result({ ref: target.ref, ...cost }, { summary: `${ctx.v2.t('missions.summary.intent_cost', { usd: Number(cost.costUsd ?? 0).toFixed(2), turns: Number(cost.turns ?? 0) })}${attributionNote(ctx, cost.attribution)}`, refs: { intent: target.ref }, untrusted: untrusted(...COST_UNTRUSTED) })
      },
    },
    chat_list: {
      tier: 'read', doc: 'Legacy project chat and Explore Spec conversations (project).',
      handler: async (ctx, args) => {
        const row = ctx.v2.project(args)
        const all = rows(record(await apiCall(ctx, 'GET', chatBase(row))).conversations).map((c) => ({ ref: formatRef('chat', String(c.id)), title: c.title ?? null, kind: c.kind ?? null, model: c.model ?? null, updated: minute(c.updated_at) }))
        const { items, page } = pageOf(all, { cursor: args.cursor, limit: args.limit, key: `c:${row.id}` })
        return result({ items }, { summary: ctx.v2.t('missions.summary.chat_list', { count: all.length, project: row.slug }), page, untrusted: untrusted('/data/items/*/title') })
      },
    },
    chat_get: { ...read, doc: 'One chat with its messages (paged) and the Explore spec draft.', handler: chatGet },
    chat_create: {
      tier: 'write', doc: 'New chat (options.kind sidebar|explore, provider, model, options.contextScope).',
      handler: async (ctx, args) => {
        const row = ctx.v2.project(args)
        const options = optionsOf(args)
        const created = record(record(await apiCall(ctx, 'POST', chatBase(row), { ...(options.kind ? { kind: options.kind } : {}), ...(args.provider ? { aiEngine: args.provider } : {}), ...(args.model ? { model: args.model } : {}), ...(options.contextScope ? { contextScope: options.contextScope } : {}) })).conversation)
        const ref = formatRef('chat', String(created.id))
        return result({ ref, project: row.slug, kind: created.kind ?? null }, { summary: ctx.v2.t('missions.summary.chat_created', { chat: ref }), refs: { chat: ref } })
      },
    },
    chat_update: {
      ...write, doc: 'Rename (title), model; options.minimize true|false arms or cancels the Explore idle timer.',
      handler: async (ctx, args) => {
        const { row, id, ref } = chatTarget(ctx, args)
        const options = optionsOf(args)
        const body: Row = {}
        if (args.title !== undefined) body.title = args.title
        if (args.model !== undefined) body.model = args.model
        if (Object.keys(body).length) await apiCall(ctx, 'PATCH', `${chatBase(row)}/${enc(id)}`, body)
        if (typeof options.minimize === 'boolean') await apiCall(ctx, 'POST', `${chatBase(row)}/${enc(id)}/${options.minimize ? 'minimize' : 'restore'}`)
        if (!Object.keys(body).length && typeof options.minimize !== 'boolean') throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.nothing_to_update'))
        return result({ ref, updated: true }, { summary: ctx.v2.t('missions.summary.updated', { mission: ref }), refs: { chat: ref } })
      },
    },
    // A chat turn is a turn, like missions(send) and like typing in the app's Explore: it never asks first.
    chat_send: {
      ...converse, required: ['ref', 'message'], doc: 'Sends a chat turn and waits (options.waitMs). options.lightweight, maxTurns, attachments {ticketKey, ids}.',
      handler: chatSend,
    },
    chat_abort: {
      ...write,
      handler: async (ctx, args) => {
        const { row, id, ref } = chatTarget(ctx, args)
        await apiCall(ctx, 'DELETE', `${chatBase(row)}/${enc(id)}/messages/stream`)
        return result({ ref, aborted: true }, { summary: ctx.v2.t('missions.summary.aborted', { mission: ref }), refs: { chat: ref } })
      },
    },
    chat_delete: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref'], doc: 'Deletes a chat and its messages. Always confirmed.',
      preview: async (ctx, args) => {
        const { row, id, ref } = chatTarget(ctx, args)
        const conversation = record(record(await apiCall(ctx, 'GET', `${chatBase(row)}/${enc(id)}`)).conversation)
        return { effect: ctx.v2.t('missions.preview.chat_delete', { title: excerpt(conversation.title, 80) || ref }), refs: [ref], version: `c${shortHash({ u: conversation.updated_at ?? null })}` }
      },
      handler: async (ctx, args) => {
        const { row, id, ref } = chatTarget(ctx, args)
        await apiCall(ctx, 'DELETE', `${chatBase(row)}/${enc(id)}`)
        return result({ ref, deleted: true }, { summary: ctx.v2.t('missions.summary.chat_deleted', { chat: ref }) })
      },
    },
  },
})

/** An agent session as `intent_get` and `session_renew` show it: context, generation, renewal. */
function sessionView(renewal: Row): Row {
  const context = renewal.context ? record(renewal.context) : null
  const pending = renewal.pending ? record(renewal.pending) : null
  const settings = record(renewal.settings)
  const last = renewal.last ? record(renewal.last) : null
  return {
    generation: renewal.generation ?? 1,
    context: context ? { percent: context.percent ?? null, usedTokens: context.usedTokens ?? null, windowTokens: context.windowTokens ?? null } : null,
    renewal: {
      mode: settings.mode ?? null, atPercent: settings.atPercent ?? null, atTokens: settings.atTokens ?? null, ...(settings.resumeWith ? { resumeWith: settings.resumeWith } : {}),
      ...(pending ? { pending: { reason: pending.reason, since: minute(pending.since), waitsOn: Array.isArray(pending.waitsOn) ? pending.waitsOn : [] } } : {}),
      ...(renewal.renewing === true ? { renewing: true } : {}),
      // `inPlace`: a fresh provider session in the same Core session (Core 5.24); else a new Core session.
      // In place, Core's terminal outcome (`pending` until it applies) and the seed it delivered (characters).
      ...(last ? { last: {
        at: minute(last.at), reason: last.reason, source: last.source, ...(last.mode ? { inPlace: last.mode === 'fresh-provider' } : {}),
        ...(last.mode === 'fresh-provider' ? { outcome: last.outcome ?? 'pending' } : {}),
        ...(last.seed && typeof record(last.seed).chars === 'number' ? { seedChars: record(last.seed).chars } : {}),
      } } : {}),
    },
  }
}

/** A paused Intent's next session (`intent_get`): from the handoff posted at pause, or by re-reading the history. */
function resumeView(resume: Row): Row {
  const handoff = resume.handoff ? record(resume.handoff) : null
  return {
    with: resume.with === 'history' ? 'history' : 'handoff',
    ...(handoff ? { handoff: { at: minute(handoff.at), reason: handoff.reason ?? null, chars: typeof handoff.chars === 'number' ? handoff.chars : null } } : {}),
  }
}

const usd4 = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : null
/** Sub-agents listed in a summary view (detail lists them all). */
const COST_SUBAGENTS_SUMMARY = 10
const COST_PLAN_STEPS = 20

/**
 * Billed cost plus who spent it. `breakdown.own` / `breakdown.subagents` split the
 * attributed Core turns (sub-agent shares are carved estimates: `estimated: true`);
 * `bySubagent` and `byPlanStep` (the step in progress at each sub-agent's launch)
 * list them; `metrics` are the efficiency figures. Detail adds every sub-agent and
 * the per-turn split (reported = own + sub-agents).
 */
function costView(cost: Row, detail = false): Row {
  const breakdown = cost.breakdown ? record(cost.breakdown) : null
  const metrics = cost.metrics ? record(cost.metrics) : null
  const attribution = breakdown?.attribution ? attributionView(record(breakdown.attribution), cost.rebuild ? record(cost.rebuild) : null) : null
  return {
    costUsd: cost.costUsd ?? null, turns: cost.turns ?? null, ...(cost.unpricedTurns ? { unpricedTurns: cost.unpricedTurns } : {}),
    ...(Array.isArray(cost.providers) ? { providers: rows(cost.providers).map((p) => ({ provider: p.provider, costUsd: p.costUsd, turns: p.turns })) } : {}),
    ...(attribution ? { attribution } : {}),
    ...(breakdown ? { breakdown: costBreakdownView(breakdown, detail) } : {}),
    ...(metrics ? { metrics: costMetricsView(metrics) } : {}),
  }
}

/**
 * How much of the billed cost the split covers: `complete`, `partial` (turns
 * recorded before cost attribution, not rebuilt yet or with no journal) or
 * `rebuilding`; `unledgeredUsd` is Core-reported turn cost the ledger never
 * recorded; `rebuild` is the progress of a rebuild (the one this call asked
 * for, or one under way).
 */
function attributionView(attribution: Row, requested: Row | null): Row {
  const rebuild = requested ?? (attribution.rebuild ? record(attribution.rebuild) : null)
  return {
    status: attribution.status,
    ...(attribution.status !== 'complete' ? { unattributedUsd: usd4(attribution.unattributedUsd), billedUsd: usd4(attribution.billedUsd) } : {}),
    ...(Number(attribution.unledgeredUsd) > 0 ? { unledgeredUsd: usd4(attribution.unledgeredUsd) } : {}),
    ...(Number(attribution.rebuiltTurns) > 0 ? { rebuiltTurns: attribution.rebuiltTurns } : {}),
    ...(Number(attribution.uncheckedSessions) > 0 ? { uncheckedSessions: attribution.uncheckedSessions } : {}),
    ...(rebuild ? { rebuild: { state: rebuild.state, sessions: rebuild.sessions ?? 0, done: rebuild.done ?? 0, rebuiltTurns: rebuild.rebuiltTurns ?? 0 } } : {}),
  }
}

/** The summary's note when the split does not cover the whole billed cost. */
function attributionNote(ctx: V2CallContext, attribution: unknown): string {
  const view = attribution ? record(attribution) : null
  if (!view || view.status === 'complete') return ''
  const usd = Number(view.unattributedUsd ?? 0).toFixed(2)
  if (view.status === 'rebuilding') {
    const rebuild = record(view.rebuild)
    return ` ${ctx.v2.t('missions.summary.cost_rebuilding', { done: Number(rebuild.done ?? 0), sessions: Number(rebuild.sessions ?? 0) })}`
  }
  return ` ${ctx.v2.t(Number(view.uncheckedSessions ?? 0) > 0 ? 'missions.summary.cost_partial' : 'missions.summary.cost_partial_final', { usd })}`
}

function costBreakdownView(breakdown: Row, detail: boolean): Row {
  const attributed = record(breakdown.attributed)
  const subagents = rows(breakdown.subagents)
  const listed = detail ? subagents : subagents.slice(0, COST_SUBAGENTS_SUMMARY)
  const steps = rows(breakdown.planSteps)
  return {
    attributedTurns: attributed.turns ?? 0,
    reportedUsd: usd4(attributed.reportedUsd),
    own: { usd: usd4(attributed.ownUsd), estimated: attributed.estimated === true },
    subagents: { usd: usd4(attributed.subagentsUsd), estimated: true, ...(usd4(attributed.billedSubagentsUsd) ? { billedSeparatelyUsd: usd4(attributed.billedSubagentsUsd) } : {}) },
    bySubagent: listed.map((entry) => ({
      id: entry.subagentId, description: neutralize(clip(String(entry.description ?? ''), 160)), ...(entry.agentType ? { type: entry.agentType } : {}),
      ...(entry.planStep ? { step: neutralize(clip(String(entry.planStep), 160)) } : {}),
      usd: usd4(entry.costUsd), estimated: entry.estimated === true, tokens: entry.tokens ?? 0, calls: entry.calls ?? 0,
      ...(entry.delegated ? { delegated: entry.delegated } : {}),
      ...(entry.parentId ? { parent: entry.parentId } : {}),
    })),
    ...(subagents.length > listed.length ? { moreSubagents: subagents.length - listed.length } : {}),
    byPlanStep: steps.slice(0, COST_PLAN_STEPS).map((entry) => ({
      ...(entry.title ? { plan: neutralize(clip(String(entry.title), 120)) } : {}), step: entry.step ? neutralize(clip(String(entry.step), 160)) : null,
      usd: usd4(entry.costUsd), estimated: entry.estimated === true, subagents: entry.subagents ?? 0,
    })),
    ...(detail ? {
      turns: rows(breakdown.turns).map((turn) => ({
        turn: turn.turnId, origin: turn.origin, status: turn.status, at: minute(turn.completedAt), minutes: Math.round(Number(turn.durationMs ?? 0) / 6_000) / 10,
        reportedUsd: usd4(turn.reportedUsd), ownUsd: usd4(turn.ownUsd), subagentsUsd: usd4(turn.subagentsUsd), estimated: turn.estimated === true,
        ...(turn.invocationId ? { invocation: turn.invocationId } : {}),
        ...(turn.rebuilt === true ? { rebuilt: true } : {}),
      })),
    } : {}),
  }
}

function costMetricsView(metrics: Row): Row {
  const compactions = record(metrics.compactions)
  const latency = record(metrics.replyLatency)
  return {
    avgContextTokensPerCall: metrics.avgContextTokensPerCall ?? null, apiCalls: metrics.apiCalls ?? null,
    ...(metrics.estimated === true ? { estimated: true, rebuiltTurns: metrics.rebuiltTurns ?? 0 } : {}),
    compactions: { count: compactions.count ?? 0, ...(compactions.detected ? { detected: compactions.detected, estimated: true } : {}) },
    completedPlanSteps: metrics.completedPlanSteps ?? 0, costPerCompletedStepUsd: usd4(metrics.costPerCompletedStepUsd),
    replyLatency: { samples: latency.samples ?? 0, medianMs: latency.medianMs ?? null, p90Ms: latency.p90Ms ?? null },
  }
}

const USAGE_UNTRUSTED = ['/data/agents/*/description', '/data/agents/*/step']

/** Tokens by kind, with unreported kinds left out. */
function tokensView(tokens: unknown): Row {
  const value = record(tokens)
  const out: Row = {}
  for (const [key, name] of [['inputTokens', 'input'], ['cacheReadTokens', 'cacheRead'], ['cacheWriteTokens', 'cacheWrite'], ['outputTokens', 'output']] as const) {
    if (typeof value[key] === 'number') out[name] = value[key]
  }
  return out
}

function contextView(context: unknown): Row | null {
  if (!context) return null
  const value = record(context)
  return { usedTokens: value.usedTokens ?? null, windowTokens: value.windowTokens ?? null, percent: value.percent ?? null, level: value.level ?? 'unknown', ...(value.compacted ? { compacted: true } : {}) }
}

/** The accounting's `MissionUsage`, compact: agent-written text neutralized, unreported kinds left out. */
function usageView(usage: Row): Row {
  const totals = record(usage.totals)
  const coverage = record(usage.coverage)
  const counts = record(usage.counts)
  return {
    headline: usage.headline ?? 'tokens',
    totals: {
      processedTokens: totals.processedTokens ?? null, allTokens: totals.allTokens ?? null, tokens: tokensView(totals.tokens),
      costUsd: usd4(totals.costUsd), ...(totals.costEstimated ? { costEstimated: true } : {}), ...(Number(totals.unpricedTurns) > 0 ? { unpricedTurns: totals.unpricedTurns } : {}),
    },
    mainContext: contextView(usage.mainContext),
    ...(typeof usage.mainContextAgent === 'string' ? { mainContextAgent: usage.mainContextAgent } : {}),
    billing: rows(usage.billing).map((entry) => ({ provider: entry.provider, billing: entry.billing, ...(entry.plan ? { plan: entry.plan } : {}) })),
    agents: rows(usage.agents).map((entry) => {
      const context = contextView(entry.context)
      return {
        id: entry.id, role: entry.role, state: entry.state,
        ...(entry.description ? { description: neutralize(clip(String(entry.description), 160)) } : {}),
        ...(entry.agentType ? { type: entry.agentType } : {}),
        ...(entry.planStep ? { step: neutralize(clip(String(entry.planStep), 160)) } : {}),
        ...(entry.flowId ? { intent: formatRef('intent', String(entry.flowId)) } : {}),
        ...(entry.parentId ? { parent: entry.parentId } : {}),
        ...(entry.provider ? { provider: entry.provider } : {}), ...(entry.model ? { model: entry.model } : {}),
        processedTokens: entry.processedTokens ?? null, tokens: tokensView(entry.tokens), itemized: entry.itemized,
        ...(entry.costUsd !== null && entry.costUsd !== undefined ? { usd: usd4(entry.costUsd), ...(entry.costEstimated ? { estimated: true } : {}) } : {}),
        ...(context ? { context } : {}),
        ...(typeof entry.count === 'number' ? { count: entry.count } : {}),
      }
    }),
    counts: { subagents: counts.subagents ?? 0, running: counts.running ?? 0, listed: counts.listed ?? 0 },
    coverage: { tokens: coverage.tokens ?? 'partial', ...(Array.isArray(coverage.notes) && coverage.notes.length > 0 ? { notes: coverage.notes } : {}) },
  }
}

/**
 * The phone header's usage pill, from a usage view: the headline figure, each
 * kind of agent's share of the work for its bar, and the main agent's memory.
 * `plan` is the plan name when every provider that worked runs on one.
 */
function planDisplay(plan: unknown): string | null {
  return typeof plan === 'string' && plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : null
}

function phoneUsage(usage: Row): Row {
  const totals = record(usage.totals)
  const processed = Number(totals.processedTokens ?? 0)
  const shares: Record<string, number> = {}
  if (processed > 0) {
    for (const agent of rows(usage.agents)) {
      const work = Number(agent.processedTokens ?? 0)
      if (work > 0) shares[String(agent.role)] = Math.round(((shares[String(agent.role)] ?? 0) + work / processed) * 1000) / 1000
    }
  }
  const billing = rows(usage.billing)
  const onPlan = billing.length > 0 && billing.every((entry) => entry.billing === 'plan')
  const contextRole = typeof usage.mainContextAgent === 'string' ? rows(usage.agents).find((agent) => agent.id === usage.mainContextAgent)?.role : null
  return {
    headline: usage.headline ?? 'tokens',
    processedTokens: totals.processedTokens ?? null,
    costUsd: totals.costUsd ?? null,
    ...(totals.costEstimated ? { costEstimated: true } : {}),
    // As the phone shows it (`Ultra`, `Max`): the phone prints it as sent.
    ...(onPlan ? { plan: planDisplay(billing.map((entry) => entry.plan).find((plan) => typeof plan === 'string')) } : {}),
    shares,
    context: usage.mainContext ?? null,
    // Whose conversation that is (`main`, `intent`): the phone names it over the figure.
    ...(contextRole ? { contextRole } : {}),
    counts: usage.counts,
  }
}

function usageSummary(ctx: V2CallContext, key: string, usage: Row): string {
  const totals = record(usage.totals)
  const counts = record(usage.counts)
  const main = usage.mainContext ? record(usage.mainContext) : null
  const tokens = record(totals.tokens)
  const base = ctx.v2.t(key, {
    tokens: compactCount(Number(totals.processedTokens ?? 0)),
    cached: compactCount(Number(tokens.cacheRead ?? 0)),
    usd: Number(totals.costUsd ?? 0).toFixed(2),
    subagents: Number(counts.subagents ?? 0),
    running: Number(counts.running ?? 0),
  })
  return main && typeof main.percent === 'number' ? `${base} ${ctx.v2.t('missions.summary.usage_context', { percent: main.percent })}` : base
}

/** 1234567 → "1.2M", 18612 → "18.6k". */
function compactCount(value: number): string {
  const trim = (n: number) => (Math.round(n * 10) / 10).toString()
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M`
  if (value >= 1_000) return `${trim(value / 1_000)}k`
  return String(Math.round(value))
}

const COST_UNTRUSTED = ['/data/breakdown/bySubagent/*/description', '/data/breakdown/bySubagent/*/step', '/data/breakdown/byPlanStep/*/plan', '/data/breakdown/byPlanStep/*/step']

function runsOf(row: ProjectRow, body: Row): Row {
  const ids = Array.isArray(body.loopRunIds) ? body.loopRunIds.filter((id): id is string => typeof id === 'string') : []
  return {
    ...(ids.length ? { runs: ids.map((id) => formatRef('run', id, row.slug)) } : {}),
    ...(typeof body.deliveryId === 'string' ? { delivery: formatRef('delivery', body.deliveryId, row.slug) } : {}),
  }
}

/** Return/relaunch address the Intent's delivery: a delivery ref, or the Intent's own `deliveryId`. */
async function byDelivery(ctx: V2CallContext, args: Row): Promise<{ target: IntentTarget; deliveryId: string }> {
  const parsed = parseRef(args.ref)
  if (parsed?.kind === 'delivery') {
    const delivery = ctx.v2.target(args, 'delivery')
    const row = delivery.project!
    const open = rows(record(await apiCall(ctx, 'GET', `${flowBase(row)}/open`).catch(() => ({ flows: [] }))).flows)
    // The delivery's Intent is not open while handed off; read it through its own route after the call.
    const flowRow = open.find((flow) => flow.deliveryId === delivery.id)
    const flow = (flowRow ?? { id: '', conversationId: '', state: 'handed_off', deliveryId: delivery.id, updatedAt: '' }) as unknown as IntentSession
    return { target: { row, flowId: flow.id, ref: flow.id ? intentRef(row, flow.id) : delivery.ref, flow }, deliveryId: delivery.id }
  }
  const target = await intentTarget(ctx, args)
  if (!target.flow.deliveryId) throw new V2ToolError('conflict', ctx.v2.t('missions.error.no_delivery', { ref: target.ref }))
  return { target, deliveryId: target.flow.deliveryId }
}
