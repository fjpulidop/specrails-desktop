import fs from 'fs'
import { bothEnds } from '../../../util/both-ends'
import { asRecord, clip } from '../core/text'
import { turnCostFromLedger } from '../core/forecast'
import path from 'path'
import { randomUUID } from 'crypto'
import { z } from 'zod'
import { defineTool, type PreviewInput, type V2ActionDef, type V2CallContext } from '../core/registry'
import { F, WRITE_FIELDS, optionsOf, resolveFields } from '../core/views'
import { waitMsOf as boundedWaitMs } from '../core/bus'
import { V2ToolError, isV2Result, oneLine, result } from '../core/envelope'
import { decodeCursor, encodeCursor, pageOf } from '../core/cursor'
import { formatRef, type Ref, writtenPath } from '../core/refs'
import type { Translate } from '../core/lang'
import { turnEndWords } from '../core/turn-end'
import { neutralize, untrusted } from '../core/untrusted'
import { shortHash } from '../core/canonical'
import { approxTokens } from '../core/size-guard'
import { choicesFromState, type ChoicePoint } from '../core/choices'
import type { DecisionState } from '../core/decision-state'
import { apiCall, McpApiError, mcpCaller } from '../../tools/types'
import { internalHeaders } from '../../../internal-api'
import type { ProjectRow } from '../../../desktop-db'
import type { WsMessage } from '../../../types'
import { refusedFile } from '../../../modules/agent-policy'
import { MISSION_ELSEWHERE } from '../../../modules/agents/runtime/mission-home'
import { MOBILE_MISSION_LIST_MAX, automaticTurnOf, missionSnapshot, mobileAttachmentView, mobileMissionList, snapshotSince, type SentSnapshot } from '../../../modules/missions/runtime/mobile-view'
import { parseMissionPlanRow } from '../../../modules/missions/runtime/mission-plan'
import { asTurns, TELLS_THE_PERSON } from '../../../modules/missions/runtime/turn-rows'
import { compareUrgency, inboxStateInput, readInbox } from './inbox'
import { changedPlan, schedulePlanCall, scheduledAs, whatItLeaves } from './specs-schedule'
import { cloudName } from '../core/cloud'
import { scheduleRef, type Outcome } from '../core/schedule'
import { openLimit, parseCardId, projectCards, projectMissionState, replyFor, type MessageLike, type MissionCard, type MissionDeliveryHoldFacts, type MissionFacts } from '../projectors/mission-state'

/**
 * `specrails_missions`: missions (the app's agent conversations), their cards,
 * queue, attachments and sub-agents. Thin over the routes the app itself uses:
 * `/api/agent/*` (agent-chat-router.ts), the mission resources and
 * background-process routes, and the workspace plan routes a card's own
 * button calls. The server keeps every rule (archive-before-delete, live
 * missions, queue dispatch).
 *
 * Refs: `mission:<conversationId>`. A mission that defines or builds a Spec
 * names it (`spec`); the Spec itself is read and changed with
 * `specrails_specs(record)`. Mission text (messages, replies, titles, card
 * prose, sub-agent output) is model or person text: every such field is listed
 * in `untrusted`.
 */

type Row = Record<string, unknown>
const record = asRecord
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(record) : []
const str = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const excerpt = (value: unknown, max = 200) => neutralize(oneLine(typeof value === 'string' ? value : '', max))
const minute = (iso: unknown) => typeof iso === 'string' ? iso.replace(/:\d\d(\.\d+)?Z$/, 'Z').replace(/\.\d+$/, '') : iso
const enc = encodeURIComponent

const MISSION_SECTIONS = ['messages', 'queue', 'cards', 'subagents', 'attachments', 'spec', 'links', 'resources', 'processes', 'plan'] as const
const MESSAGE_CHARS = 2_000
/** `message` reads one message whole, up to this. */
const FULL_MESSAGE_CHARS = 40_000
/** The mission's reply is the conversation itself: it arrives whole, not as an excerpt. */
const REPLY_CHARS = 16_000
/** Room for a whole reply in the conversational actions (send, create with a goal, a card reply). */
const CONVERSE_TOKENS = 6_000
const DEFAULT_MESSAGES = 20
/** Of each call of a piece of work, when `message` opens it. */
const CALL_INPUT_CHARS = 1_000
const CALL_OUTPUT_CHARS = 2_000
/** All the calls of one answer, out of the 12 000 of `message`. */
const CALLS_TOKENS = 10_000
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

function missionId(ctx: V2CallContext, args: Row): { id: string; ref: Ref } {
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

type MissionMessage = MessageLike & { core_turn_id?: string; automatic?: string }

interface MissionRead {
  conversation: Row; messages: MissionMessage[]; pending: Row[]; live: Row; session: Row | null; limitContinueAt: string | null
  /** When the person last decided, by another way than writing here, what its agent may have asked them. */
  answeredAt: string | null
  /** The delivery supervisor's view (what holds the input, the last heal); absent on an older server. */
  supervisor: Row | null
  /** The plan reminder settings (defaults unless the mission changed them); absent on an older server. */
  planReminder: Row | null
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
  const plan = planNudgeView(supervisor.plan)
  const view: Row = {
    ...(hold.kind ? { hold: { kind: hold.kind, ...(hold.stage ? { stage: hold.stage } : {}), since: minute(hold.since), ...(typeof hold.queued === 'number' && hold.queued ? { queued: hold.queued } : {}) } } : {}),
    ...(heal.action ? { lastHeal: { action: heal.action, at: minute(heal.at), ...(heal.detail ? { detail: clip(String(heal.detail), 300) } : {}) } } : {}),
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
    ...(step.helpers?.length ? { helpers: step.helpers.map((helper) => ({ kind: helper.kind, id: helper.id, state: helper.state, ...(helper.label ? { label: excerpt(helper.label, 60) } : {}) })) } : {}),
  }] : [])
  return {
    ...(plan.title ? { title: plan.title } : {}), done, total: plan.steps.length, source: plan.source,
    ...(options.stale ? { stale: true } : {}), steps, at: plan.at, ...(plan.agentAt ? { agentAt: plan.agentAt } : {}),
  }
}

/** The latest plan row in the mission's messages (the open plan rides `get`), or null when finished or absent. */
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
 * The compact plan reminder view `get` returns, only when the mission's settings
 * were changed. The defaults need no configuration and cost no tokens.
 */
function planReminderView(read: MissionRead): Row | null {
  const reminder = record(read.planReminder)
  const settings = record(reminder.settings)
  const overrides = record(reminder.overrides)
  if (!Object.keys(settings).length || !Object.keys(overrides).length) return null
  return { ...settings, changed: Object.keys(overrides) }
}

/** The names of the files of a message (pictures too), also of the ones that are only on the computer where it was written. */
function fileNames({ attachments, remote_files: remote }: Row): string[] {
  const names = [...rows(attachments).map(({ filename }) => filename), ...(Array.isArray(remote) ? remote as unknown[] : [])]
  return names.flatMap((name) => typeof name === 'string' && name ? neutralize(clip(name, 160)) : []).slice(0, 20)
}

/** The mission's route body as this tool reads it. */
function missionRead(body: Row): MissionRead {
  return {
    conversation: record(body.conversation),
    messages: rows(body.messages).map((message) => ({
      automatic: automaticTurnOf(message), id: String(message.id), role: String(message.role), content: typeof message.content === 'string' ? message.content : '',
      intents: Array.isArray(message.intents) ? message.intents as MessageLike['intents'] : [], created_at: String(message.created_at ?? ''),
      ...(typeof message.core_turn_id === 'string' ? { core_turn_id: message.core_turn_id } : {}),
      ...(Array.isArray(message.attachment_ids) && message.attachment_ids.length ? { attachments: message.attachment_ids.length } : {}),
      ...(fileNames(message).length ? { files: fileNames(message) } : {}),
    })),
    pending: rows(body.pendingMessages),
    live: record(body.live),
    session: body.session ? record(body.session) : null,
    limitContinueAt: str(body.limitContinueAt),
    answeredAt: str(body.answeredAt),
    supervisor: body.supervisor ? record(body.supervisor) : null,
    planReminder: body.planReminder ? record(body.planReminder) : null,
  }
}

/** The running sub-agents and the newest finished are enough here (it shows the newest 25). */
const RECENT_SUBAGENTS = '?subagents=recent'

async function readMission(ctx: V2CallContext, id: string): Promise<MissionRead> {
  return missionRead(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}${RECENT_SUBAGENTS}`)))
}

/**
 * The Spec a mission defines, has saved or builds (`GET /conversations/:id/spec`); null when it has none.
 * `mission`: the one it goes on in, when that is another: it was defined here, and that one took it up or builds it. `chain`: the plan it is a step of, when all of it went there.
 */
interface MissionSpec { ref: Ref; id: number; state: string; mission?: Ref; chain?: Ref; summary: Row }

async function missionSpec(ctx: V2CallContext, row: ProjectRow | null, id: string): Promise<MissionSpec | null> {
  if (!row) return null
  try {
    const body = record(await apiCall(ctx, 'GET', `/projects/${enc(row.id)}/conversations/${enc(id)}/spec`))
    const specId = Number(body.id), summary = record(body.summary), goesOnIn = str(summary.conversationId), plan = str(record(body.plan).id)
    return Number.isSafeInteger(specId) ? { ref: formatRef('spec', specId, row.slug), id: specId, state: String(body.state ?? ''), ...(goesOnIn && goesOnIn !== id ? { mission: missionRef(goesOnIn) } : {}), ...(plan ? { chain: formatRef('chain', plan, row.slug) } : {}), summary } : null
  } catch { return null }
}
/** What that Spec, or the plan the mission defined, waits for from the person: the most pressing thing the inbox has of this mission. The phone has its card there. */
async function specWaits(ctx: V2CallContext, row: ProjectRow | null, id: string, read: MissionRead, spec: MissionSpec | null): Promise<MissionFacts['waits']> {
  if (!row || !spec || read.live.isStreaming === true || read.conversation.elsewhere || ctx.sessionState?.companion === true) return null
  try {
    const [first] = (await readInbox(ctx)).items.filter((item) => item.projectId === row.id && item.conversationId === id && item.kind !== 'mission').sort(compareUrgency)
    return first ? inboxStateInput(first, row.slug, ctx.v2.t) : null
  } catch { return null }
}
const whatSpec = ({ ref, state, mission, chain }: MissionSpec): Pick<MissionSpec, 'ref' | 'state' | 'mission' | 'chain'> => ({ ref, state, ...(mission ? { mission } : {}), ...(chain ? { chain } : {}) })

/**
 * The plan of several Specs a mission defined, how far it is and, finished, that it is (`GET /conversations/:id/plan`); null when it has none.
 * Its Specs are read with specrails_specs(record, op chains, options.conversation).
 */
async function missionChain(ctx: V2CallContext, row: ProjectRow | null, id: string): Promise<Row | null> {
  if (!row) return null
  try {
    const chain = record(record(await apiCall(ctx, 'GET', `/projects/${enc(row.id)}/conversations/${enc(id)}/plan`)).chain)
    return str(chain.id) ? { ref: formatRef('chain', String(chain.id), row.slug), name: excerpt(chain.name, 80), standing: chain.standing, done: chain.done, total: chain.total } : null
  } catch { return null }
}

/** The computer that has it, when it is not this one: its name, since when its agent works there while that computer is being seen, or that it is on its way here. */
function elsewhereOf(ctx: V2CallContext, conversation: Row): NonNullable<MissionFacts['elsewhere']> | null {
  const there = record(conversation.elsewhere)
  if (typeof there.computerId !== 'string') return null
  return { computer: excerpt(there.name, 80) || ctx.v2.t('core.refused.another_computer'), workingSince: there.gone === true ? null : str(minute(there.workingSince)), coming: there.coming === true }
}
const ELSEWHERE_MARKS = ['/data/elsewhere/computer', '/state/hold/reason', '/state/offers/*/effect'] as const
const elsewhereField = (there: ReturnType<typeof elsewhereOf>): Row => there ? { elsewhere: { computer: there.computer, ...(there.workingSince ? { workingSince: there.workingSince } : {}), ...(there.coming ? { coming: true } : {}) } } : {}
/** What waits for the person in it. In one that another computer has it is decided there. */
const pendingOf = (read: MissionRead, cards: readonly MissionCard[]): MissionCard[] => read.conversation.elsewhere ? [] : cards.filter((card) => card.pending)

function missionState(ctx: V2CallContext, id: string, read: MissionRead, cards: MissionCard[], spec?: MissionSpec | null, waits?: MissionFacts['waits']): DecisionState {
  return ctx.v2.state(projectMissionState({
    ref: missionRef(id), conversationId: id, updatedAt: String(read.conversation.updated_at ?? ''), archived: Boolean(read.conversation.archivedAt),
    busy: read.live.isStreaming === true, agentTurn: agentTurnOf(read), deliveryHold: deliveryHoldOf(read), networkWait: networkWaitOf(read), queued: read.pending.length, cards, limitContinueAt: read.limitContinueAt,
    limit: openLimit(read.messages), spec: spec ? whatSpec(spec) : null, waits, elsewhere: elsewhereOf(ctx, read.conversation), inProject: !!read.conversation.pinned_project_id,
  }))
}

/** `options.plan` of `update`: the PATCH body of the mission's plan reminder (validated here, clamped by the server). */
function planReminderPatch(ctx: V2CallContext, value: unknown): Row {
  const raw = record(value)
  if (raw.reset === true) return { reset: true }
  const patch: Row = {}
  if (raw.planNudge !== undefined) {
    if (typeof raw.planNudge !== 'boolean') throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.plan_invalid'))
    patch.planNudge = raw.planNudge
  }
  if (raw.planStaleMinutes !== undefined) {
    if (typeof raw.planStaleMinutes !== 'number' || !Number.isFinite(raw.planStaleMinutes)) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.plan_invalid'))
    patch.planStaleMinutes = raw.planStaleMinutes
  }
  if (!Object.keys(patch).length) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.plan_invalid'))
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
    ...elsewhereField(elsewhereOf(ctx, conversation)),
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

/**
 * What the agent last answered: all that its turn said, under the id of the last of it, where its cards are. A turn that
 * runs has not answered yet: what it has said so far is what `live` tells.
 */
function lastReplyOf({ messages, live }: MissionRead): MissionMessage | null {
  const running = [live.turn, record(live.background).turn].map((turn) => record(turn).id)
  const answers = asTurns(messages).filter(({ role, core_turn_id }) => role === 'assistant' && !(core_turn_id && running.includes(core_turn_id)))
  return answers[answers.length - 1] ?? null
}

/** The messages that say something: neither what a turn did nor how it ended. */
const saidCount = ({ messages }: MissionRead): number => messages.filter(({ role, content }) => role !== 'system' || !TELLS_THE_PERSON.test(content)).length

/** `read 4, run 3, edit 2 (+12 -3), 1 failed`. */
function workWords(work: Row): string {
  const did = rows(work.did).map(({ do: kind, n, added, removed }) => `${kind} ${n}${added || removed ? ` (+${added ?? 0} -${removed ?? 0})` : ''}`)
  return [...did, ...(work.failed ? [`${work.failed} failed`] : []), ...(work.erred ? [`${work.erred} commands ended with an error`] : []), ...(work.asked ? [`${work.asked} waited for permission`] : []), ...(work.running ? [`${work.running} without an end`] : [])].join(', ')
}

const brief = (card: MissionCard): Row => ({ id: card.id, kind: card.kind, ...(card.decisions ? { decisions: card.decisions } : {}), ...(card.decided ? { decided: card.decided } : {}) })

/** How a turn that did not end by itself ended: why, in the language of the call, and what the provider said last. */
const endView = (t: Translate, end: Row): Row => ({ status: end.status, code: end.code, reason: turnEndWords(t, end), ...(end.detail ? { text: excerpt(end.detail, 300) } : {}) })

const cardIn = (message: MessageLike): Row => { try { return record(JSON.parse(message.content)) } catch { return {} } }

/** The last thing that there is in a mission, when it is that its turn did not end by itself. */
function lastEndOf(t: Translate, { messages }: MissionRead): Row | null {
  const last = messages[messages.length - 1]
  const card = last?.role === 'system' ? cardIn(last) : {}
  return card.kind === 'turn-end' ? endView(t, card) : null
}

function messageView(t: Translate, message: MessageLike & { attachments?: number; automatic?: string }): Row {
  if (message.role === 'system') {
    const card = cardIn(message)
    return {
      id: message.id, role: 'system', card: String(card.kind ?? 'system'), at: minute(message.created_at),
      ...(card.kind === 'turn-work' ? { did: workWords(card) } : {}),
      ...(card.kind === 'turn-end' ? endView(t, card) : {}),
    }
  }
  // A long message is cut here; `message` (options.message=<id>) reads it whole.
  const truncated = message.content.length > MESSAGE_CHARS
  return { id: message.id, role: message.role, ...(message.automatic ? { automatic: message.automatic } : {}), at: minute(message.created_at), text: neutralize(clip(message.content, MESSAGE_CHARS)), ...(truncated ? { truncated: true, chars: message.content.length } : {}), ...(message.attachments ? { attachments: message.attachments } : {}), ...(message.files ? { files: message.files } : {}) }
}

/** The Specs a mission names: the one it defines or builds, and the ones its cards point at. */
function linksOf(cards: readonly MissionCard[], slug: string | null, specId?: number | null): Row {
  if (!slug) return {}
  const specs = new Set<number>()
  for (const card of cards) if (typeof card.data.specId === 'number') specs.add(card.data.specId)
  if (typeof specId === 'number') specs.add(specId)
  return specs.size ? { specs: [...specs].slice(-20).map((id) => formatRef('spec', id, slug)) } : {}
}

// ── Messages paging ─────────────────────────────────────────────────────────

/**
 * Newest messages first page (default 10), older on the cursor; or, with
 * `options.after`, every message after that one (oldest first) — the
 * continuation of a `send` that returned before the reply.
 */
function pageMessages(t: Translate, args: Row, id: string, messages: readonly MessageLike[], budgetTokens?: number): { items: Row[]; page: { cursor: string | null; total: number; truncated: boolean } } {
  const key = `m:${id}`
  const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, args.limit), 100) : DEFAULT_MESSAGES
  const after = str(optionsOf(args).after)
  if (after) {
    const index = messages.findIndex((message) => message.id === after)
    if (index < 0) throw new V2ToolError('not_found', `No message ${after} in this mission.`)
    const tail = messages.slice(index + 1)
    const { items, page } = pageOf(tail, { cursor: args.cursor, limit, key: `${key}:a:${after}`, defaultLimit: DEFAULT_MESSAGES })
    return { items: items.map((message) => messageView(t, message)), page }
  }
  const state = decodeCursor(args.cursor, key)
  const fromEnd = state?.offset ?? 0
  const end = Math.max(0, messages.length - fromEnd)
  // Newest first, within the view's token budget (so the size guard never cuts the newest messages).
  const budget = budgetTokens ?? MESSAGES_BUDGET_SUMMARY
  const views: Row[] = []
  let used = 0
  for (let i = end - 1; i >= Math.max(0, end - limit); i--) {
    const view = messageView(t, messages[i])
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

/** `end`: the row that says how a turn that did not end by itself ended. It may have said something before. */
interface Settled { status: 'replied' | 'stopped' | 'failed' | 'pending'; messageId?: string; text?: string; error?: string; end?: { code?: unknown; provider?: unknown; detail?: unknown } }

function waitMsOf(args: Row): number {
  const raw = optionsOf(args).waitMs
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return WAIT_DEFAULT_MS
  return Math.min(Math.max(0, Math.floor(raw)), WAIT_MAX_MS)
}

/** What says that a turn began, answered or failed. */
const TURN_EVENTS = { done: ['agent_done', 'agent_turn_done'], failed: ['agent_error'], started: ['agent_input_started', 'agent_dequeued'] }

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
  // What a turn said and how it ended come one right after the other: both are of what it settled as.
  let settled: Settled | null = null
  const settle = (as: Settled) => { settled = Object.assign(settled ?? {}, as); resolve?.(settled) }
  const early: WsMessage[] = []
  const handle = (msg: WsMessage) => {
    const m = msg as unknown as Row
    if (m.conversationId !== conversationId) return
    if (response === null) { early.push(msg); return }
    if (!started && (options.started ?? []).includes(String(m.type)) && m.queueId === options.queueId) { started = true; return }
    if (!started) return
    if (options.done.includes(String(m.type)) && typeof m.fullText === 'string') settle({ status: 'replied', ...(typeof m.messageId === 'string' ? { messageId: m.messageId } : {}), text: m.fullText })
    else if (m.type === 'agent_system_row' && m.kind === 'turn-end') settle({ status: m.status === 'failed' ? 'failed' : 'stopped', end: { code: m.code, provider: m.provider, detail: m.detail } })
    // Without a row of its own, a card of the mission tells it, or nothing does.
    else if (options.failed.includes(String(m.type))) settle({ status: 'failed', error: String(m.error ?? ''), ...(m.stored ? {} : { end: { code: m.code, provider: m.provider } }) })
  }
  const unsubscribe = options.waitMs > 0 && ctx.eventBus?.onMessage ? ctx.eventBus.onMessage(handle) : null
  try {
    response = await start()
    // The input the server admitted: the same text within seconds is the message already there, and a turn of the app's own has its own.
    options.queueId = str(response.duplicateOf) ?? str(response.queueId) ?? options.queueId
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

/** By then a stop is over, or whoever follows the turn has given up on it and says so. */
const STOP_WAIT_MS = 25_000
/** `idle`: nothing was running. The others are of the route. */
const STOP_SUMMARY = { stopped: 'missions.summary.aborted', over: 'missions.summary.abort_over', stopping: 'missions.summary.abort_asked', unconfirmed: 'missions.summary.abort_unconfirmed', idle: 'missions.summary.idle' }
const isStopStatus = (status: unknown): status is keyof typeof STOP_SUMMARY => typeof status === 'string' && status in STOP_SUMMARY

// ── Cost forecast ───────────────────────────────────────────────────────────

/**
 * The band of this mission's own provider-reported turn costs (last 10, at
 * least 3 billed turns in agent_invocations, estimates left out): median to max. Null = unknown,
 * which the confirmation protocol treats as above the threshold.
 */
function missionForecast(ctx: V2CallContext, conversationId: string): [number, number] | null {
  // agent_invocations (desktop DB): the mission's provider-billed turns, newest first.
  return turnCostFromLedger(ctx.desktopDb,
    "SELECT total_cost_usd AS cost FROM agent_invocations WHERE conversation_id = ? AND surface = 'agent-chat' AND status = 'success' AND total_cost_usd_estimated = 0 AND total_cost_usd > 0 ORDER BY started_at DESC LIMIT 10",
    [conversationId], { minSamples: 3, low: 'median' })
}

/** A new mission's first turn: the machine's recent mission turns (no history of its own yet). */
function newMissionForecast(ctx: V2CallContext): [number, number] | null {
  return turnCostFromLedger(ctx.desktopDb,
    "SELECT total_cost_usd AS cost FROM agent_invocations WHERE surface = 'agent-chat' AND status = 'success' AND total_cost_usd_estimated = 0 AND total_cost_usd > 0 ORDER BY started_at DESC LIMIT 10",
    [], { minSamples: 3, low: 'median' })
}

async function spendPreview(ctx: V2CallContext, args: Row, effectKey: string): Promise<PreviewInput> {
  const { id, ref } = missionId(ctx, args)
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
    const resolved = writtenPath(file)
    const refused = ctx.firstPartyAgent === true ? refusedFile(resolved) : null
    if (refused) throw new V2ToolError('unauthorized', refused)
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
    method: 'POST', headers: internalHeaders(mcpCaller(ctx)), body: form, signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
  })
  const body = record(await res.json().catch(() => ({})))
  if (body.code === MISSION_ELSEWHERE) throw new McpApiError(MISSION_ELSEWHERE, res.status, body)
  if (!res.ok) throw new V2ToolError(res.status === 404 ? 'not_found' : 'invalid_input', `Upload refused (${res.status}): ${str(body.error) ?? 'unknown error'}`)
  return record(body.attachment)
}

const attachmentView = (a: Row): Row => ({ attachmentId: a.id, name: a.filename ?? a.name, type: a.mimeType ?? a.mimetype, size: a.size })

/** The tail of what the running turn has said so far, or null. */
function liveTail({ messages, live }: MissionRead): string | null {
  const running = record(live.turn).id
  const said = running ? messages.filter(({ role, core_turn_id }) => role === 'assistant' && core_turn_id === running).map(({ content }) => content) : []
  const text = [...said, typeof live.streamingText === 'string' ? live.streamingText : ''].map((part) => part.trim()).filter(Boolean).join('\n\n')
  return text ? neutralize(text.length > LIVE_CHARS ? `…${text.slice(-LIVE_CHARS)}` : text) : null
}

// ── Cards ───────────────────────────────────────────────────────────────────

async function cardOf(ctx: V2CallContext, args: Row): Promise<{ id: string; ref: Ref; read: MissionRead; cards: MissionCard[]; card: MissionCard; row: ProjectRow | null }> {
  const { id, ref } = missionId(ctx, args)
  const read = await readMission(ctx, id)
  const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, answeredAt: read.answeredAt })
  const wanted = parseCardId(args.cardId)
  const card = wanted ? cards.find((item) => item.id === args.cardId) : undefined
  if (!card) throw new V2ToolError('not_found', ctx.v2.t('missions.error.card_unknown', { card: String(args.cardId) }), { next: [{ tool: 'specrails_missions', args: { action: 'get', ref, fields: ['cards'] }, why: 'The mission cards and their ids.' }] })
  if (!card.pending || !(card.decisions ?? []).includes(String(args.decision))) {
    throw new V2ToolError('conflict', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: (card.decisions ?? []).join(', ') || '—' }))
  }
  return { id, ref, read, cards, card, row: projectOfPin(ctx, read.conversation.pinned_project_id) }
}

/** Every decision but dismiss starts AI work (a reply turn). */
const isSpendDecision = (args: Row) => String(args.decision) !== 'dismiss'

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

/** Approve: the app clones/creates what is missing, creates or extends the project, moves the mission to it and tells its agent, whose turn this waits for. */
async function decideWorkspacePlan(ctx: V2CallContext, args: Row, id: string, ref: Ref, card: MissionCard): Promise<unknown> {
  const decision = String(args.decision)
  if (decision === 'dismiss') {
    await recordDecision(ctx, id, card, { status: 'dismissed' })
    return result({ mission: ref, card: card.id, decision }, { summary: ctx.v2.t('missions.summary.card_dismissed', { card: card.id, mission: ref }), refs: { mission: ref } })
  }
  if (decision !== 'approve') throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: 'approve, dismiss' }))
  let done: Row = {}
  const { settled } = await sendAndWait(ctx, id, async () => {
    // Clones can take minutes: the app route holds the request until every clone and registration settled.
    done = record(await apiCall(ctx, 'POST', `${workspacePlanPath(id, card)}/apply`, { proposalIndex: Number(card.id.split(':').pop()), ...workspaceChoices(args) }, { timeoutMs: 20 * 60_000 }))
    // Counted from the start of its own turn: what the agent was still saying meanwhile answers something else.
    return { ...record(done.turn), queued: true }
  }, { waitMs: waitMsOf(args), queueId: null, ...TURN_EVENTS, waitsFor: () => done.turn !== null })
  const applied = record(done.applied), projectId = String(applied.projectId)
  const repositories = (Array.isArray(applied.repositories) ? applied.repositories : []).map(record)
  const row = ctx.registry.getProjectRow(projectId)
  const projectRefValue = row ? formatRef('project', row.slug) : null
  const turn = record(done.turn), sent = await turnResult(ctx, id, ref, { accepted: true, ...turn }, settled, { queueId: str(turn.queueId) ?? undefined })
  if (!isV2Result(sent)) return sent
  return result({ ...(sent.data as Row), workspace: { project: projectRefValue, projectId, created: applied.created === true, repositories: repositories.map((repository) => ({ name: repository.name, repositoryId: repository.repositoryId, path: repository.path, action: repository.action })) } }, {
    ...sent,
    summary: `${ctx.v2.t('missions.summary.workspace_ready', { project: String(applied.projectName) })} ${sent.summary ?? ''}`.trim(),
    refs: { ...(sent.refs ?? {}), mission: ref, ...(projectRefValue ? { project: projectRefValue } : {}) },
  })
}

const schedulePlanPath = (id: string, card: MissionCard, act: 'preview' | 'apply'): string => `${AGENT}/${enc(id)}/messages/${enc(card.messageId)}/schedule-plan/${act}`
const proposalIndexOf = (card: MissionCard): number => Number(card.id.split(':').pop())
const PLAN_CHANGES = ['refs', 'at', 'until', 'spendUsd', 'keepFree', 'keepAwake', 'computer'] as const
/** With other Specs, another hour, other limits or another computer than its agent proposed: what was not changed stays as it was proposed. Null: as it is. */
function changesOf(args: Row, card: MissionCard, row: { slug: string } | null): Row | null {
  const options = optionsOf(args)
  if (!PLAN_CHANGES.some((name) => options[name] !== undefined)) return null
  const { specs, at, until, spendUsd, keepFree, computer } = card.data, { refs = specs, ...others } = Object.fromEntries(PLAN_CHANGES.flatMap((name) => options[name] === undefined ? [] : [[name, options[name]]]))
  return { action: 'schedule', ...(row ? { project: row.slug } : {}), refs, options: { op: 'add', at, ...(until === undefined || options.at !== undefined ? {} : { until }), ...(spendUsd === undefined ? {} : { spendUsd }), ...(keepFree === undefined ? {} : { keepFree }), ...(computer === undefined ? {} : { computer }), ...others } }
}
interface Computer { id: string; name: string }
const inComputer = (computer?: Computer): Row => computer ? { options: { computer: computer.id } } : {}
/** As its agent proposed it. Of another computer, it is asked there, and the answer says which. */
const planAsIs = (ctx: V2CallContext, id: string, card: MissionCard, act: 'preview' | 'apply', seen?: unknown): Promise<Row> =>
  schedulePlanCall(ctx, (waits) => apiCall(ctx, 'POST', schedulePlanPath(id, card, act), { proposalIndex: proposalIndexOf(card), ...(act === 'apply' ? { seen } : {}) }, waits))
/** Approve: what its agent proposed is left for that hour. Nothing goes back to the agent, and no turn starts. */
async function decideSchedulePlan(ctx: V2CallContext, args: Row, id: string, ref: Ref, card: MissionCard, row: { slug: string } | null): Promise<unknown> {
  if (String(args.decision) === 'dismiss') {
    await recordDecision(ctx, id, card, { status: 'dismissed' })
    return result({ mission: ref, card: card.id, decision: 'dismiss' }, { summary: ctx.v2.t('missions.summary.card_dismissed', { card: card.id, mission: ref }), refs: { mission: ref } })
  }
  // A list of another computer is only found there: it is named with it, and not among the refs of this one.
  const said = async (groupId: string, startsAt: string, goes: Outcome['goes'], computer?: Computer): Promise<unknown> =>
    result({ mission: ref, card: card.id, decision: 'approve', schedule: scheduleRef(groupId), startsAt, ...(computer ? { computer: cloudName(computer.name, computer.id) } : {}) }, { summary: await scheduledAs(ctx, { goes }, startsAt, inComputer(computer)), refs: { mission: ref, ...(computer ? {} : { schedule: scheduleRef(groupId) }) } })
  const changed = changesOf(args, card, row)
  if (changed) {
    const { groupId, startsAt, goes, computer } = await changedPlan.apply(ctx, changed)
    await recordDecision(ctx, id, card, { status: 'accepted', config: { groupId, startsAt, ...(computer ? { computer } : {}) } })
    return said(groupId, startsAt, goes, computer)
  }
  const { outcome } = await planAsIs(ctx, id, card, 'preview'), done = await planAsIs(ctx, id, card, 'apply', record(outcome).seen)
  return said(String(done.groupId), String(done.startsAt), (outcome as Outcome).goes, done.computer as Computer | undefined)
}

async function decideCard(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { id, ref, card, row } = await cardOf(ctx, args)
  refuseSelf(ctx, id)
  const decision = String(args.decision)
  if (card.kind === 'options') {
    const reply = replyFor(card, decision)
    if (!reply) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: (card.decisions ?? []).join(', ') }))
    return sendMessage(ctx, { ...args, ref, message: reply })
  }
  if (card.kind === 'workspace-plan') return decideWorkspacePlan(ctx, args, id, ref, card)
  if (card.kind === 'schedule-plan') return decideSchedulePlan(ctx, args, id, ref, card, row)
  throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.card_decided', { card: card.id, decisions: '—' }))
}

/** A pending card as a menu (its decisions, recommended first); the person's own words go to the agent as a message. */
async function cardPoint(ctx: V2CallContext, args: Row): Promise<ChoicePoint | null> {
  const { id, ref } = missionId(ctx, args)
  const read = await readMission(ctx, id)
  const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, answeredAt: read.answeredAt })
  const card = cards.find((item) => item.id === args.cardId && item.pending)
  if (!card) return null
  const state = missionState(ctx, id, read, cards)
  const choices = choicesFromState(state, (offer) => offer.call.args.action === 'card_decide' && offer.call.args.cardId === card.id)
  const title = neutralize(String(read.conversation.title ?? ''))
  return {
    question: oneLine(title ? `${title} — ${state.hold?.reason ?? state.label}` : state.hold?.reason ?? state.label, 300), choices,
    other: { call: { tool: 'specrails_missions', args: { action: 'send', ref } }, field: 'message', title: ctx.v2.t('core.choose.other_message') },
  }
}

async function cardPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref, read, card, row } = await cardOf(ctx, args)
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
  if (card.kind === 'schedule-plan') {
    const changed = changesOf(args, card, row)
    if (changed) { const { seen, ...is } = await changedPlan.preview(ctx, changed); return { ...is, whole: true, refs: [ref], version: `s${shortHash([card.id, seen])}` } }
    const { outcome, computer } = await planAsIs(ctx, id, card, 'preview')
    return { ...await whatItLeaves(ctx, outcome as Outcome, inComputer(computer as Computer | undefined)), whole: true, refs: [ref], version: `s${shortHash([card.id, record(outcome).seen])}` }
  }
  return {
    effect: ctx.v2.t('missions.preview.card_reply', { mission, decision: String(args.decision) }),
    refs: [ref],
    version: `c${shortHash(decided)}`,
    cost: { forecastUsd: missionForecast(ctx, id), runs: 1 },
  }
}

// ── Actions ─────────────────────────────────────────────────────────────────

async function sendMessage(ctx: V2CallContext, rawArgs: Row, flags: { skipSelf?: boolean } = {}): Promise<unknown> {
  const args = rawArgs
  const { id, ref } = missionId(ctx, args)
  if (!flags.skipSelf) refuseSelf(ctx, id)
  const options = optionsOf(args)
  const text = str(args.message)
  if (!text) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.message_required'))
  const deliveryMode = options.deliveryMode ?? args.deliveryMode
  if (deliveryMode !== undefined && !['queue', 'steer', 'interrupt'].includes(String(deliveryMode))) throw new V2ToolError('invalid_input', 'options.deliveryMode must be queue, steer or interrupt.')
  const queueId = str(options.queueId) ?? `mcp-${randomUUID()}`
  const attachmentIds = Array.isArray(options.attachmentIds) ? options.attachmentIds.filter((x): x is string => typeof x === 'string') : []
  const questionId = str(options.questionId)
  const { response, settled } = await sendAndWait(ctx, id, async () => record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/send`, {
    text, queueId, ...(deliveryMode ? { deliveryMode } : {}), ...(attachmentIds.length ? { attachments: { ids: attachmentIds } } : {}), ...(questionId ? { questionId } : {}),
    // The person writes from their own client: the turn tells the agent, so it names MCP actions, never app buttons.
    // The Companion is the app on a phone (external: false): it shows the same cards, so no MCP surface.
    ...(ctx.firstPartyAgent || ctx.sessionState.external !== true ? {} : { surface: 'mcp' }),
    // Another mission's agent wrote it, not the person: it never confirms a destructive action there.
    ...(ctx.firstPartyAgent ? { byAgent: true } : {}),
    // The session language (or the app's): the mission writes its cards in it.
    language: ctx.v2.lang,
  })), { waitMs: waitMsOf(args), queueId, ...TURN_EVENTS }).catch((error: unknown) => {
    throw error instanceof McpApiError && record(error.data).code === 'QUESTION_PASSED' ? new V2ToolError('conflict', ctx.v2.t('missions.error.question_passed')) : error
  })
  return turnResult(ctx, id, ref, response, settled, { queueId: str(response.duplicateOf) ?? queueId })
}

/**
 * What a mission turn the caller started came to (send, a created mission's first turn): the reply as untrusted text, and the mission's own pending choices (its option
 * chips and cards) as the state's offers, so the person picks from what the mission proposed.
 */
async function turnResult(ctx: V2CallContext, id: string, ref: Ref, response: Row, settled: Settled, extra: { queueId?: string; keys?: { replied?: string; working?: string }; vars?: Row } = {}): Promise<unknown> {
  const queueId = extra.queueId
  const sent = record(response.message)
  const after = str(sent.id)
  const data: Row = {
    ref, ...(queueId ? { queueId } : {}), accepted: response.accepted === true, queued: response.queued === true, ...(response.queued === true && response.deliveryMode ? { deliveryMode: response.deliveryMode } : {}),
    ...(response.duplicate ? { duplicate: true } : {}),
    status: settled.status !== 'pending' ? settled.status : response.queued ? 'queued' : 'running',
    ...(settled.end ? { code: settled.end.code } : {}),
    ...(settled.text !== undefined ? { reply: { ...(settled.messageId ? { messageId: settled.messageId } : {}), text: neutralize(clip(settled.text, REPLY_CHARS)) } } : {}),
    ...(settled.error || settled.end?.detail ? { error: excerpt(settled.end?.detail ?? settled.error, 400) } : {}),
    ...(after ? { after } : {}),
  }
  // The reply arrives a moment before the turn settles: wait for that (bounded), so the fresh
  // state carries the reply's chips as decidable cards (its options, a workspace plan).
  let state: DecisionState | undefined
  if (settled.status === 'replied') {
    let read = await readMission(ctx, id).catch(() => null)
    for (let i = 0; read && read.live.isStreaming === true && i < SETTLE_POLLS; i++) {
      await new Promise((done) => setTimeout(done, SETTLE_POLL_MS))
      read = await readMission(ctx, id).catch(() => null)
    }
    if (read) {
      const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, answeredAt: read.answeredAt })
      const pending = cards.filter((card) => card.pending)
      if (pending.length) data.pendingCards = pending.map(brief)
      const row = projectOfPin(ctx, read.conversation.pinned_project_id)
      const spec = await missionSpec(ctx, row, id)
      state = missionState(ctx, id, read, cards, spec, await specWaits(ctx, row, id, read, spec))
    }
  }
  const summary = settled.status === 'replied'
    ? ctx.v2.t(extra.keys?.replied ?? 'missions.summary.replied', { mission: ref, reply: excerpt(settled.text, 200), ...extra.vars })
    : settled.end ? ctx.v2.t('missions.summary.turn_ended', { mission: ref, reason: turnEndWords(ctx.v2.t, settled.end) })
      : ctx.v2.t(response.queued ? (response.heldForNetwork ? 'missions.summary.queued_network' : response.deliveryMode === 'steer' ? 'missions.summary.steered' : 'missions.summary.queued') : extra.keys?.working ?? 'missions.summary.working', { mission: ref, ...extra.vars })
  return result(data, { summary, refs: { mission: ref }, ...(state ? { state } : {}), untrusted: untrusted('/data/reply/text', '/data/error') })
}

/**
 * What a mission's settled turn said, for a wake-up that should not need a `get`: its last reply
 * (whole, untrusted) and the choices still open on it. Null when there is no reply to show.
 */
export async function missionTurnDigest(ctx: V2CallContext, conversationId: string): Promise<Row | null> {
  const read = await readMission(ctx, conversationId).catch(() => null)
  if (!read || read.live.isStreaming === true) return null
  const last = lastReplyOf(read)
  if (!last) return null
  const pending = pendingOf(read, projectCards(read.messages, { busy: false, answeredAt: read.answeredAt }))
  return { reply: { messageId: last.id, at: minute(last.created_at), text: neutralize(clip(last.content, REPLY_CHARS)) }, ...(pending.length ? { pendingCards: pending.map(brief) } : {}) }
}

/** `options.view: "mobile"`: the Companion's conversation screen (see mobileMission). */
const isMobileView = (args: Row) => optionsOf(args).view === 'mobile'

/** The last snapshot sent to each phone session, per mission (the newest few). */
const sentSnapshots = new WeakMap<object, Map<string, SentSnapshot>>()
const SENT_SNAPSHOTS_MAX = 8

/** The cards a phone decides on, newest last: what it needs to draw the decision where it belongs. */
const mobileCards = (read: MissionRead, cards: readonly MissionCard[]): Row[] => pendingOf(read, cards).filter((card) => card.kind !== 'options').slice(-40)
  .map((card) => ({ ...brief(card), messageId: card.messageId, pending: card.pending, data: card.data }))

/**
 * The Companion's conversation screen, read on every live hint while a turn
 * streams: the mission's own mobile DTO (missionSnapshot, the one the phone's
 * own route answers), straight from the app's route. A named `project` must
 * be the mission's pin (the phone's screen is a project's).
 *
 * `options.cards: "all"` adds what the screen decides from (the cards that
 * wait, with their facts) and the mission's state and next steps, so one call
 * draws the whole screen. `options.base` is the `snapshotId` of the read the
 * phone already has: only what changed since is sent. The state too, to a phone
 * that says that it keeps the one it had (`options.state: "changed"`): one from
 * before would take that there are no next steps.
 */
async function mobileMission(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { id, ref } = missionId(ctx, args)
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
    const cards = projectCards(read.messages, { busy: read.live.isStreaming === true, answeredAt: read.answeredAt })
    // The Spec this mission defines or builds: its state and what it still misses (the screen's Spec pill).
    const spec = await missionSpec(ctx, projectOfPin(ctx, read.conversation.pinned_project_id), id)
    state = missionState(ctx, id, read, cards, spec)
    // The header's usage pill: the figure, who did the work and the main agent's memory (the sheet reads `usage`).
    let usage: Row | null = null
    try { usage = phoneUsage(usageView(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/usage?limit=0`)))) } catch { usage = null }
    view = { ...view, cards: mobileCards(read, cards), spec: spec ? { ref: spec.ref, id: spec.id, state: spec.state, summary: spec.summary } : null, limitContinueAt: read.limitContinueAt, ...(usage ? { usage } : {}) }
    const session = ctx.sessionState as object
    const sent = sentSnapshots.get(session) ?? new Map<string, SentSnapshot>()
    sentSnapshots.set(session, sent)
    const since = snapshotSince({ ...view, state }, sent.get(id), options.base)
    sent.delete(id)
    sent.set(id, since.sent)
    while (sent.size > SENT_SNAPSHOTS_MAX) sent.delete(sent.keys().next().value as string)
    const { state: news, ...changed } = since.view
    view = changed
    if (options.state === 'changed') state = news as DecisionState | undefined
  }
  return result(view, {
    // The snapshot holds its own budget (480 KB of text, 200 messages), as the phone's screen always had:
    // the size guard would cut the newest end of the transcript. Another client gets the guard.
    ...(ctx.sessionState.companion === true ? { bounded: true as const } : {}),
    refs: { mission: ref },
    ...(state ? { state } : {}),
    untrusted: untrusted('/data/conversation/title', ...(record(body.conversation).elsewhere ? ['/data/conversation/elsewhere/name', '/state/hold/reason', '/state/offers/*/effect'] : []), '/data/messages/*/content', '/data/messages/*/card', '/data/pendingMessages/*/text', '/data/live/streamingText', '/data/live/background/text', '/data/cards/*/data', '/data/plan/title', '/data/plan/steps/*/content', '/data/subagents/*/description'),
  })
}

/** A `turn-work` row opened: its calls, as many as fit, read again from the agent's own journal. */
async function workOf(ctx: V2CallContext, { id, ref, message, from }: { id: string; ref: Ref; message: MissionMessage; from: number }): Promise<unknown> {
  const all = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/work/${enc(message.id)}`)).calls)
  const calls: Row[] = []
  // Under what one answer may take: what the size guard cuts at the end, `next` would skip.
  let room = Math.min(CALLS_TOKENS, (ctx.sessionState?.responseCapTokens ?? Infinity) * 0.8), chars = 0
  for (const call of all.slice(from)) {
    const view: Row = {
      tool: call.tool, at: minute(call.at), ...(call.isError ? { failed: true } : {}),
      ...(call.input ? { input: neutralize(clip(String(call.detail ?? call.input), CALL_INPUT_CHARS)) } : {}),
      ...(call.output ? { output: neutralize(bothEnds(String(call.output), CALL_OUTPUT_CHARS, call.isError === true)) } : {}),
    }
    room -= approxTokens(JSON.stringify(view))
    // The first one always goes, or asking for the rest would never end.
    if (room < 0 && calls.length) break
    calls.push(view)
    chars += JSON.stringify(view).length
  }
  return result({ mission: ref, ...messageView(ctx.v2.t, message), calls, ...(calls.length < all.length ? { total: all.length } : {}), ...(from + calls.length < all.length ? { truncated: true, next: from + calls.length } : {}) }, {
    summary: ctx.v2.t('missions.summary.message', { mission: ref, chars }), refs: { mission: ref }, untrusted: untrusted('/data/calls/*/input', '/data/calls/*/output'),
  })
}

async function getMission(ctx: V2CallContext, args: Row): Promise<unknown> {
  if (isMobileView(args)) return mobileMission(ctx, args)
  const { id, ref } = missionId(ctx, args)
  const read = await readMission(ctx, id)
  const conversation = read.conversation
  const row = projectOfPin(ctx, conversation.pinned_project_id)
  const busy = read.live.isStreaming === true
  const cards = projectCards(read.messages, { busy, answeredAt: read.answeredAt })
  const sections = resolveFields(args, MISSION_SECTIONS)
  // The Spec this mission defines, has saved or builds (project-scoped; only for a pinned mission).
  const [spec, chain] = await Promise.all([missionSpec(ctx, row, id), missionChain(ctx, row, id)])
  const state = missionState(ctx, id, read, cards, spec, await specWaits(ctx, row, id, read, spec))
  const live = new Set(busy ? [id] : [])
  const agentTurn = agentTurnOf(read)
  const supervisor = supervisorView(read)
  const planReminder = planReminderView(read)
  const openPlan = sections.includes('plan') ? null : openPlanOf(read)
  const pendingCards = pendingOf(read, cards)
  const lastReply = lastReplyOf(read), lastTurn = busy || agentTurn ? null : lastEndOf(ctx.v2.t, read)
  const tail = busy ? liveTail(read) : null
  const data: Row = {
    ...missionItem(ctx, conversation, { running: live, background: new Set(agentTurn ? [id] : []) }),
    ...(agentTurn ? { agentTurn: true } : {}),
    ...(busy && read.live.startedAt ? { turnStarted: read.live.startedAt } : {}),
    ...(tail ? { live: tail } : {}),
    ...(read.pending.length ? { queued: read.pending.length } : {}),
    messages: saidCount(read),
    ...(lastReply ? { lastReply: { id: lastReply.id, at: minute(lastReply.created_at), text: neutralize(clip(lastReply.content, sections.includes('messages') ? 600 : 800)) } } : {}),
    ...(lastTurn ? { lastTurn } : {}),
    ...(pendingCards.length ? { pendingCards: pendingCards.map(brief) } : {}),
    ...(spec ? { spec: whatSpec(spec) } : {}),
    ...(chain ? { chain } : {}),
    ...(read.limitContinueAt ? { limitContinueAt: read.limitContinueAt } : {}),
    ...(supervisor ? { supervisor } : {}),
    ...(planReminder ? { planReminder } : {}),
    ...(openPlan ? { plan: openPlan } : {}),
    ...(conversation.forkSource ? { forkedFrom: missionRef(String(record(conversation.forkSource).conversationId)) } : {}),
  }
  const marks = ['/data/title', '/data/lastReply/text', '/data/lastTurn/text', '/data/live', ...(chain ? ['/data/chain/name'] : []), ...(conversation.elsewhere ? ELSEWHERE_MARKS : []), ...(openPlan ? PLAN_MARKS : [])]
  let page
  if (sections.includes('messages') || str(optionsOf(args).after)) {
    const paged = pageMessages(ctx.v2.t, args, id, read.messages, ctx.v2.view === 'detail' ? MESSAGES_BUDGET_DETAIL : MESSAGES_BUDGET_SUMMARY)
    data.messageList = paged.items
    page = paged.page
    marks.push('/data/messageList/*/text', '/data/messageList/*/files')
  }
  if (sections.includes('queue')) { data.queue = read.pending.map((item) => ({ queueId: item.queueId, automatic: automaticTurnOf({ role: 'user', context_refs: item.contextRefs }), text: neutralize(clip(String(item.text ?? ''), 600)), mode: item.deliveryMode, ...(item.surface ? { surface: item.surface } : {}), at: minute(item.timestamp) })); marks.push('/data/queue/*/text') }
  if (sections.includes('cards')) { data.cards = cards.slice(-20).map((card) => ({ ...brief(card), at: minute(card.at), data: card.data })); marks.push('/data/cards/*/data') }
  if (sections.includes('links')) data.links = linksOf(cards, row?.slug ?? null, spec?.id)
  if (sections.includes('spec') && spec) { data.spec = { ...spec.summary, ...whatSpec(spec) }; marks.push('/data/spec/title', '/data/spec/stop/reason', '/data/spec/missing') }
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
    data.processes = processes.slice(0, 20).map((p) => ({ pid: p.pid, command: neutralize(clip(String(p.command ?? ''), 200)), status: p.status, ...(Array.isArray(p.appUrls) && p.appUrls.length ? { appUrls: p.appUrls } : p.appUrl ? { appUrls: [p.appUrl] } : {}), ...(p.startedAt ? { started: minute(p.startedAt) } : {}) }))
    marks.push('/data/processes/*/command')
  }
  if (sections.includes('plan')) {
    // The effective plan (the mission's Plan pill): every step, its helpers, the source and the stale flag.
    const plan = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/plan`)).plan)
    data.plan = planView(plan, { stale: plan.stale === true, full: true })
    marks.push(...PLAN_MARKS)
  }
  const summary = ctx.v2.t(busy || agentTurn ? 'missions.summary.get_running' : 'missions.summary.get', {
    title: excerpt(conversation.title, 80) || ref, status: state.label, count: saidCount(read), cards: pendingCards.length,
  })
  return result(data, { summary, refs: { mission: ref, ...(row ? { project: formatRef('project', row.slug) } : {}), ...(spec ? { spec: spec.ref } : {}) }, state, ...(page ? { page } : {}), untrusted: untrusted(...marks) })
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
  const projectSel = filter.project ?? args.project
  const archived = filter.archived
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
    page, untrusted: untrusted('/data/items/*/title', '/data/items/*/elsewhere/computer'),
  })
}

/**
 * The Companion's mission list (`options.view: "mobile"`): one project's active
 * missions, newest first, each with the header the phone shows (engine,
 * the context ring) and whether a turn runs. The project is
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

async function lifecycle(ctx: V2CallContext, args: Row, method: 'POST' | 'DELETE', suffix: string, key: string, body?: unknown): Promise<unknown> {
  const { id, ref } = missionId(ctx, args)
  const res = record(await apiCall(ctx, method, `${AGENT}/${enc(id)}${suffix}`, body))
  const conversation = record(res.conversation)
  return result({ ref, ...(conversation.id ? { archived: Boolean(conversation.archivedAt) } : {}), ...(res.restorable ? { restorable: true } : {}) }, { summary: ctx.v2.t(key, { mission: ref }), refs: { mission: ref } })
}

async function purgePreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref } = missionId(ctx, args)
  const trash = rows(record(await apiCall(ctx, 'GET', `${AGENT}/trash`)).items).map((item) => record(item.conversation)).find((c) => c.id === id)
  const conversation = trash ?? record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`).catch(() => ({}))).conversation)
  if (!conversation.id) throw new V2ToolError('not_found', `${ref} does not exist.`)
  return { effect: ctx.v2.t('missions.preview.purge', { title: excerpt(conversation.title, 80) || ref }), refs: [ref], version: `p${shortHash({ u: conversation.updated_at, d: conversation.deleted_at ?? null, a: conversation.archivedAt ?? null })}` }
}

async function attachmentPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { id, ref } = missionId(ctx, args)
  const attachmentId = String(optionsOf(args).attachmentId)
  const hit = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/attachments`)).attachments).find((a) => a.id === attachmentId)
  if (!hit) throw new V2ToolError('not_found', ctx.v2.t('missions.error.attachment_unknown', { id: attachmentId }))
  return { effect: ctx.v2.t('missions.preview.detach', { name: excerpt(hit.filename ?? hit.name, 120), mission: ref }), refs: [ref], version: `a${shortHash({ id: attachmentId, size: hit.size })}` }
}

// ── The tool ────────────────────────────────────────────────────────────────


const read: V2ActionDef = { tier: 'read', required: ['ref'] }
const write: V2ActionDef = { tier: 'write', required: ['ref'] }
/** Reading a cost is `read`; rebuilding its split from the journals writes derived rows (local, no provider call). */
const costTier = (args: Row): 'read' | 'write' => optionsOf(args).rebuild === true ? 'write' : 'read'
const COST_REBUILD_WAIT_MS = 20_000
const spend: V2ActionDef = { tier: 'ai-spawn', confirm: 'costly', required: ['ref'] }
/**
 * Talking to a mission (a message, a side question, answering its option): a turn, like typing in the
 * app, which never asks. Costly work of its own (renew) keeps `spend`.
 */
const converse: V2ActionDef = { tier: 'ai-spawn', confirm: null, required: ['ref'], maxTokens: CONVERSE_TOKENS }


/** Missions (agent conversations): the conversation where an Intent is defined and its Spec built live. */
export const missionsTool = defineTool({
  name: 'specrails_missions',
  title: 'Missions',
  description: 'Missions (agent conversations): create, send, ask, queue, attachments, subagents, cards, plan, cost.',
  owner: 'WP7',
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
    list: { tier: 'read', doc: 'Missions, running first. filter.project (or "home"), filter.archived (true | "all"), filter.active, filter.pinned, filter.favorite. elsewhere: another computer of the person has it (its name, workingSince), here it is only read. options.view:"mobile" (Companion): one project\'s active missions, newest first, with contextUsage and isStreaming.', handler: listMissions },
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
          return { ref: missionRef(String(conversation.id)), title: conversation.title ?? null, ...(row ? { project: row.slug } : {}), ...elsewhereField(elsewhereOf(ctx, conversation)), match: hit.match, ...(hit.messageId ? { messageId: hit.messageId } : {}), ...(snippet.text ? { snippet: excerpt(snippet.text, 240) } : {}) }
        })
        return result({ items }, { summary: ctx.v2.t('missions.summary.search', { count: items.length, query: excerpt(args.query, 60) }), untrusted: untrusted('/data/items/*/title', '/data/items/*/snippet', '/data/items/*/elsewhere/computer') })
      },
    },
    message: {
      ...read, maxTokens: 12_000,
      doc: 'One message of the mission whole (options.message=<id> from get messages, where long ones are truncated; default the last reply), up to 40 000 characters; files: the names of its files and pictures. The id of the last thing a turn said gives all of its reply; the id of a turn-work row gives its calls: tool, input, output (how it began and how it ended); when they do not all fit, options.from=<next> gives the ones that follow.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const read = await readMission(ctx, id)
        const wanted = str(optionsOf(args).message)
        // The id of the last thing a turn said is the one of its reply, as `lastReply` gives it.
        const message = wanted ? [...asTurns(read.messages), ...read.messages].find((item) => item.id === wanted) : lastReplyOf(read)
        if (!message) throw new V2ToolError('not_found', ctx.v2.t('missions.error.no_messages', { mission: ref }))
        if (message.role === 'system' && message.content.startsWith('{"kind":"turn-work"')) return workOf(ctx, { id, ref, message, from: Math.max(0, Math.trunc(Number(optionsOf(args).from)) || 0) })
        const text = clip(message.content, FULL_MESSAGE_CHARS)
        // A whole reply has the files of everything that its turn said.
        const said = read.messages.includes(message) ? [message] : read.messages.filter(({ core_turn_id }) => core_turn_id === message.core_turn_id)
        const files = said.flatMap((one) => one.files ?? [])
        return result({ mission: ref, id: message.id, role: message.role, at: minute(message.created_at), text: neutralize(text), chars: message.content.length, ...(message.content.length > FULL_MESSAGE_CHARS ? { truncated: true } : {}), ...(files.length ? { files } : {}) }, {
          summary: ctx.v2.t('missions.summary.message', { mission: ref, chars: message.content.length }), refs: { mission: ref }, untrusted: untrusted('/data/text', '/data/files'),
        })
      },
    },
    get: { ...read, doc: 'One mission: state (needs_you or ready_for_review with the moves of its Spec or plan, when that waits for the person; hold elsewhere: another computer has it, offer continue_here), last reply, pending cards, the open plan (steps not done: effective status, the agent\'s own when it differs, helpers per step, source, stale; supervisor.plan: a held or last reminder to update it), chain: the plan of Specs it defined (standing, done of total). fields: messages (newest first; automatic: Specrails wrote it, not the person, and about what; cursor pages older; options.after=<messageId> reads what followed), queue, cards, subagents, attachments, spec (the Spec it defines or builds: specrails_specs(record) reads and changes it), links (specs), resources, processes (dev servers and preview app URLs), plan (every step). options.view:"mobile" (Companion): the conversation screen as the phone renders it (last 200 messages whole, receipts, queue, live reply, plan, sub-agents; options.cards:"all" adds every card and the next steps; options.base=<snapshotId> sends only what changed, and options.state:"changed" the state only when it did).', handler: getMission },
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
        const created = record(record(await apiCall(ctx, 'POST', AGENT, {
          pinnedProjectId: pin?.id ?? null, ...(args.provider ? { provider: args.provider } : {}), ...(args.model ? { model: args.model } : {}), ...(args.effort ? { reasoningEffort: args.effort } : {}),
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
      doc: 'Sends the person\'s message and waits up to options.waitMs (default and max 45000) for the reply. Busy mission: it reaches the running turn at its next step (options.deliveryMode queue leaves it for the next turn); without a project it is queued (steer reaches the running turn). options.attachmentIds, options.queueId (idempotent retry; the same text within 10 s is the same message: duplicate), options.questionId (the id of the message it answers: refused when something else has been said since). Not replied yet: specrails_wait(until, refs:[ref]) wakes with the reply.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.send'),
      handler: (ctx, args) => sendMessage(ctx, args),
    },
    ask: {
      ...converse, required: ['ref', 'message'],
      doc: 'Side question about the mission (nothing is written to it). options.selection (default: the last reply), options.throughMessageId.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.ask'),
      handler: async (ctx, rawArgs) => {
        const args = rawArgs
        const { id, ref } = missionId(ctx, args)
        refuseSelf(ctx, id)
        const options = optionsOf(args)
        let selection = str(options.selection) ?? str(args.selection)
        let through = str(options.throughMessageId) ?? str(args.throughMessageId)
        if (!selection || !through) {
          const read = await readMission(ctx, id), { messages } = read
          if (!messages.length) throw new V2ToolError('conflict', ctx.v2.t('missions.error.no_messages'))
          const last = lastReplyOf(read)
          through ??= messages[messages.length - 1].id
          selection ??= clip((last ?? messages[messages.length - 1]).content.trim() || String(args.message), SELECTION_CHARS - 20)
        }
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/side-questions`, { selection, throughMessageId: through, question: String(args.message) }))
        const answer = str(body.answer) ?? str(body.text) ?? ''
        return result({ ref, answer: neutralize(clip(answer, REPLY_CHARS)) }, { summary: ctx.v2.t('missions.summary.answered', { answer: excerpt(answer, 240) }), refs: { mission: ref }, untrusted: untrusted('/data/answer') })
      },
    },
    abort: {
      ...write, doc: 'Stops the running turn and waits up to options.waitMs (default 25000, max 45000) for it to end; the messages that wait are dropped, or go on with options.keepQueue. data.status: stopped, over (it had ended before), stopping (asked, not ended yet: specrails_wait), unconfirmed (it did not answer) or idle.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        refuseSelf(ctx, id)
        const options = optionsOf(args)
        // A phone follows the mission, and shows its end when it comes.
        const waitMs = boundedWaitMs(options, ctx.sessionState.companion === true ? 0 : STOP_WAIT_MS, WAIT_MAX_MS)
        const said = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/abort`, { keepQueue: options.keepQueue === true, waitMs }))
        const status = said.aborted !== true ? 'idle' : isStopStatus(said.status) ? said.status : 'stopping'
        return result({ ref, aborted: status !== 'idle', status }, { summary: ctx.v2.t(STOP_SUMMARY[status], { mission: ref }), refs: { mission: ref } })
      },
    },
    network_wait: {
      // Continuing now starts a turn (the one the outage cut, plus held messages); the rest only changes the wait.
      tier: (args) => optionsOf(args).op === 'resume' ? 'ai-spawn' : 'write',
      confirm: null,
      required: ['ref'],
      doc: 'Provider unreachable (hold network): options.op resume|pause|wait|cancel.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
      ...write, doc: 'Rename (title), provider, model, effort, options.pin (project, or null for Home), options.favorite (true/false: the person\'s Favorite missions). Advanced, optional: options.plan { planNudge, planStaleMinutes 2–240 } or { reset: true } (Specrails reminds the agent when its plan goes stale; on by default, 10 min).',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const options = optionsOf(args)
        // A mission's engine, pin and plan reminder are the person's: an in-app agent may rename, never re-engine, re-pin or silence its own reminder.
        if (ctx.firstPartyAgent && (args.provider !== undefined || args.model !== undefined || args.effort !== undefined || 'pin' in options || 'plan' in options)) {
          throw new V2ToolError('unauthorized', 'An in-app agent cannot change a mission\'s provider, model, effort, project pin or plan reminder: ask the person to change it in the app.')
        }
        // A mission no longer continues on its own: the old options.autonomy is gone, options.plan holds what is left.
        if ('autonomy' in options) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.plan_invalid'))
        const planReminder = 'plan' in options ? planReminderPatch(ctx, options.plan) : null
        const body: Row = {}
        if (args.title !== undefined) body.title = args.title
        if (args.provider !== undefined) body.provider = args.provider
        // "default" puts the provider's default back (the stored value clears).
        if (args.model !== undefined) body.model = args.model === 'default' ? null : args.model
        if (args.effort !== undefined) body.reasoningEffort = args.effort === 'default' ? null : args.effort
        if ('pin' in options) body.pinnedProjectId = options.pin === null || options.pin === 'home' ? null : ctx.v2.project({ project: options.pin }).id
        if (typeof options.favorite === 'boolean') body.favorite = options.favorite
        if (!Object.keys(body).length && !planReminder) throw new V2ToolError('invalid_input', ctx.v2.t('missions.error.nothing_to_update'))
        const conversation = Object.keys(body).length
          ? record(record(await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}`, body)).conversation)
          : record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`)).conversation)
        const updatedReminder = planReminder ? record(record(await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/plan-reminder`, planReminder)).planReminder) : null
        const live = await liveSets(ctx)
        const item = missionItem(ctx, conversation, live)
        const reminderData = updatedReminder ? record(updatedReminder.settings) : null
        return result({ ...item, ...(reminderData ? { plan: reminderData } : {}) }, {
          summary: ctx.v2.t('missions.summary.updated', { mission: ref }),
          refs: { mission: ref }, untrusted: untrusted('/data/title'),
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
        const { id, ref } = missionId(ctx, args)
        const conversation = record(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}`).catch(() => ({}))).conversation)
        if (conversation.id && !conversation.archivedAt) await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/archive`)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}?permanent=1`)
        return result({ ref, purged: true }, { summary: ctx.v2.t('missions.summary.purged', { mission: ref }) })
      },
    },
    branch: {
      tier: 'write', required: ['ref'], doc: 'New mission from this one: options.mode fork (history up to options.throughMessageId, default the last message) or empty.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
      ...spend, doc: 'Starts fresh with a summary: writes a summary of the mission (AI) and the next turn opens a new provider session from it. Refused while busy.',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.renew'),
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/session/renew`, { language: ctx.v2.lang }))
        const summary = record(body.summary)
        return result({ ref, messageId: body.messageId, summary: neutralize(clip(String(summary.summary ?? summary.content ?? ''), 1_500)) }, { summary: ctx.v2.t('missions.summary.renewed', { mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/summary') })
      },
    },
    session_renew: {
      ...spend, doc: 'Forces an automatic session renewal (a fresh agent session seeded with a handoff of the plan, decisions, files and next step, or from a summary), then one automatic turn continues the work (options.continue false: none). Runs now when nothing is live, else at the next safe point (data.waitsOn: turn, background-turn, queued-input, sub-agents).',
      preview: (ctx, args) => spendPreview(ctx, args, 'missions.preview.session_renew'),
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
      tier: 'write', required: ['ref', 'options.queueId', 'message'], doc: 'Edits a queued message (refused once dispatched; what the person wrote, only they).',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        await apiCall(ctx, 'PATCH', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}`, { text: String(args.message) })
        return result({ ref, queueId: optionsOf(args).queueId, edited: true }, { summary: ctx.v2.t('missions.summary.queue_edited', { mission: ref }), refs: { mission: ref } })
      },
    },
    queue_steer: {
      tier: 'write', required: ['ref', 'options.queueId'], doc: 'Injects a queued message into the running turn now.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}/steer`)
        return result({ ref, queueId: optionsOf(args).queueId, steered: true }, { summary: ctx.v2.t('missions.summary.queue_steered', { mission: ref }), refs: { mission: ref } })
      },
    },
    queue_remove: {
      tier: 'write', required: ['ref', 'options.queueId'], doc: 'Drops a queued message (what the person wrote, only they).',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}/queue/${enc(String(optionsOf(args).queueId))}`)
        return result({ ref, queueId: optionsOf(args).queueId, removed: true }, { summary: ctx.v2.t('missions.summary.queue_removed', { mission: ref }), refs: { mission: ref } })
      },
    },
    attach: {
      tier: 'write', required: ['ref', 'options.file'], doc: 'Uploads a local file (options.file path, ≤ 25 MB) or inline options.base64 (≤ 5 MB, options.file names it). To show it in your own reply write ![what it is](attachment:<attachmentId>), or [its name](attachment:<attachmentId>) when it is not a picture; a picture of this computer needs no upload: ![what it is](<its whole path>). For a message of the person: send(options.attachmentIds).',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const file = await readUpload(ctx, args)
        const attachment = await upload(ctx, id, file)
        return result({ ref, ...attachmentView(attachment) }, { summary: ctx.v2.t('missions.summary.attached', { name: file.name, mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/name') })
      },
    },
    attachments: {
      ...read,
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const items = rows(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/attachments`)).attachments).map(attachmentView)
        return result({ ref, items }, { summary: ctx.v2.t('missions.summary.attachments', { count: items.length, mission: ref }), refs: { mission: ref }, untrusted: untrusted('/data/items/*/name') })
      },
    },
    detach: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref', 'options.attachmentId'], doc: 'Deletes an attachment file. Always confirmed.',
      preview: attachmentPreview,
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        await apiCall(ctx, 'DELETE', `${AGENT}/${enc(id)}/attachments/${enc(String(optionsOf(args).attachmentId))}`)
        return result({ ref, attachmentId: optionsOf(args).attachmentId, deleted: true }, { summary: ctx.v2.t('missions.summary.detached', { mission: ref }), refs: { mission: ref } })
      },
    },
    subagents: {
      ...read, doc: 'Sub-agents of the mission\'s Core session; options.subagentId pages its activity (options.after seq, limit).',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
      tier: costTier, required: ['ref'], doc: 'What the mission cost (every turn, provider-billed costUsd) and who spent it: breakdown.own vs breakdown.subagents (sub-agent shares are carved estimates, estimated:true; they sum with own to the billed turns), bySubagent, byPlanStep (step in progress when each sub-agent was launched); metrics: avgContextTokensPerCall, compactions, costPerCompletedStepUsd, replyLatency (median/p90 ms; estimated:true when request counts were rebuilt). attribution: complete | partial | rebuilding (how much of the billed cost the split covers; turns recorded before cost attribution have none until rebuilt). options.rebuild:true rebuilds the missing split from the Core session journals (local, no provider call; waits options.waitMs, default 20000) and reports its progress. view detail: every sub-agent and the per-turn split.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
      ...read, required: ['ref'], doc: 'Consumption by agent of a mission: who processed how many tokens and what it cost. totals: processedTokens (fresh input + cache writes + output), allTokens (cache reads too), tokens by kind (input is fresh input for every provider; null = not reported, never estimated), costUsd (billed plus rate-card: costEstimated). agents: main (the agent, with its context window: percent, level normal|warning|danger), running sub-agents with their own context, the top others, others (folded, count), unitemized (reported for every agent but not itemized: Claude sub-agents\' output, auxiliary calls). itemized: full | prompt-only | none. billing per provider (plan | api | unknown); headline: cost when one bills per token, else tokens. coverage partial names what is missing. view detail: every sub-agent of a mission.',
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
        const detail = ctx.v2.view === 'detail'
        const usage = usageView(record(await apiCall(ctx, 'GET', `${AGENT}/${enc(id)}/usage${detail ? '?detail=1' : ''}`)))
        return result({ ref, ...usage }, { summary: usageSummary(ctx, 'missions.summary.mission_usage', usage), refs: { mission: ref }, untrusted: untrusted(...USAGE_UNTRUSTED) })
      },
    },
    files: {
      ...read, maxTokens: 2_000,
      doc: 'query: a file name, or its letters in order (fuzzy, like @file in the composer). Searches the checkout of the Spec being built while there is one, else the project\'s repositories (limit ≤ 50). Names only; read one with specrails_integrations(code_read) and the returned repositoryId and path.',
      handler: async (ctx, args) => {
        // `query` is checked here, not declared required: the catalog's Needs line stays one group.
        const query = str(args.query)
        if (!query) throw new V2ToolError('invalid_input', 'files needs query: a file name, or a few of its letters in order.')
        const { id, ref } = missionId(ctx, args)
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
        const { id, ref } = missionId(ctx, args)
        const ids = optionsOf(args).subagentIds
        const body = record(await apiCall(ctx, 'POST', `${AGENT}/${enc(id)}/subagents/stop`, Array.isArray(ids) ? { subagentIds: ids } : {}))
        const stopped = Array.isArray(body.stopped) ? body.stopped : []
        return result({ ref, stopped }, { summary: ctx.v2.t('missions.summary.subagents_stopped', { count: stopped.length }), refs: { mission: ref } })
      },
    },
    card_decide: {
      tier: (args) => isSpendDecision(args) ? 'ai-spawn' : 'write',
      // Approving a workspace plan clones from the network and writes folders and a project: external.
      // What is left for an hour starts with nobody there: risky, as scheduling it is.
      confirm: (args) => String(args.decision) !== 'approve' ? null : /:schedule-plan:/.test(String(args.cardId)) ? 'risky' : 'external',
      maxTokens: CONVERSE_TOKENS,
      required: ['ref', 'cardId', 'decision'],
      choose: { fields: ['decision'], point: cardPoint },
      doc: 'Decides a pending card (ids and decisions in get: pendingCards; no decision: the person picks). options: option index or text (one choice; a card mixing several questions is answered with send, in words); workspace-plan: approve (options.include indexes, options.destinations {index: folder}, options.projectName)|dismiss; schedule-plan: approve|dismiss, and approve with options.refs, at, until, spendUsd, keepFree, keepAwake or computer (the name or id of another computer of the person, or of this one) accepts it changed. A Spec\'s decisions (amendments, the delivery) go through specrails_specs(record).',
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
        const { id, ref } = missionId(ctx, args)
        const readValue = await readMission(ctx, id)
        const limit = openLimit(readValue.messages)
        const at = 'at' in optionsOf(args) ? optionsOf(args).at : limit?.resumeAt ?? null
        return { effect: ctx.v2.t(at ? 'missions.preview.limit_continue' : 'missions.preview.limit_cancel', { at: String(at ?? '') }), refs: [ref], version: missionState(ctx, id, readValue, projectCards(readValue.messages, { busy: readValue.live.isStreaming === true, answeredAt: readValue.answeredAt, provider: String(readValue.conversation.provider ?? 'claude') })).version, ...(at ? { cost: { forecastUsd: missionForecast(ctx, id), runs: 1 } } : {}) }
      },
      handler: async (ctx, args) => {
        const { id, ref } = missionId(ctx, args)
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
  },
})

/** An agent session as `session_renew` shows it: context, generation, renewal. */
function sessionView(renewal: Row): Row {
  const context = renewal.context ? record(renewal.context) : null
  const pending = renewal.pending ? record(renewal.pending) : null
  const settings = record(renewal.settings)
  const last = renewal.last ? record(renewal.last) : null
  return {
    generation: renewal.generation ?? 1,
    context: context ? { percent: context.percent ?? null, usedTokens: context.usedTokens ?? null, windowTokens: context.windowTokens ?? null } : null,
    renewal: {
      mode: settings.mode ?? null, atPercent: settings.atPercent ?? null, atTokens: settings.atTokens ?? null,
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


