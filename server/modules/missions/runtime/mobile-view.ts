import { StringDecoder } from 'node:string_decoder'
import type { DbInstance } from '../../../db'
import { attachmentManager } from '../../../attachment-manager'
import { getAgentConversation } from '../../agents/runtime/agent-store'
import { createHash } from 'node:crypto'
import { sendableText } from './mission-live'
import { MISSION_PLAN_KIND, parseMissionPlanRow } from './mission-plan'

/**
 * A mission as the Companion (the phone) renders it: the conversation screen's
 * own wire contract, shared by the legacy REST route (server/mobile) and the
 * MCP v2 `specrails_missions(get|list, options.view:"mobile")` so the two can
 * never drift. Explicit DTOs: provider session ids, attachment paths, tool
 * inputs and arbitrary context metadata never cross.
 */

/** What a message's attachment looks like to the phone: no stored name or path. */
interface MobileAttachmentView { id: string; name: string; mimeType: string; size: number }
type MobileAttachmentLookup = (attachmentId: string) => MobileAttachmentView | null

const ID = /^[A-Za-z0-9_-]{1,160}$/
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const pick = (value: unknown, keys: string[]) => Object.fromEntries(Object.entries(record(value)).filter(([key]) => keys.includes(key)))

/** Missions one phone list shows at most (the newest first). */
export const MOBILE_MISSION_LIST_MAX = 200

/** A conversation's attachment, as the phone may see it, or null when unknown. */
export function mobileAttachmentView(conversationId: string, attachmentId: string): MobileAttachmentView | null {
  if (!ID.test(attachmentId)) return null
  try {
    const meta = attachmentManager.getAgentMeta(conversationId, attachmentId)
    if (!meta) return null
    return { id: meta.id, name: String(meta.filename).split(/[\\/]/).pop() ?? '', mimeType: meta.mimeType, size: meta.size }
  } catch { return null }
}

/**
 * The conversation's header as the phone shows it (engine, the context ring). `elsewhere`: another of the person's
 * computers has it, so it is only read here; one that does not know the field has what it sends refused in words.
 * That its agent works there is said only while that computer is being seen.
 */
function conversationView(value: unknown) {
  // How full the provider session's context window is (the phone's context
  // ring): the provider's own numbers, nothing else of the session.
  const usage = record(record(value).contextUsage)
  const contextUsage = Object.keys(usage).length ? pick(usage, ['usedTokens', 'windowTokens', 'percent', 'compacted', 'measuredAt']) : null
  const { elsewhere } = record(value), isGone = record(elsewhere).gone === true
  return { ...pick(value, ['id', 'title', 'provider', 'model', 'pinned_project_id', 'reasoning_effort', 'created_at', 'updated_at']), ...(contextUsage ? { contextUsage } : {}), ...(elsewhere ? { elsewhere: pick(elsewhere, ['name', ...(isGone ? [] : ['workingSince']), 'coming']) } : {}) }
}

/** A user turn the SERVER wrote (Desktop shows it as a muted chip, never a
 *  bubble): the turn a mission continues with after its provider's network came
 *  back (`network`) or after a limit (`continued`), what the supervisor of a rail
 *  tells the agent while nobody is there (`rail`), or another automatic turn.
 *  `briefing`: a row an older version wrote (an app-posted briefing). Only that
 *  kind crosses; the reference's metadata does not. */
function automaticTurnOf(message: unknown): 'automatic' | 'network' | 'continued' | 'rail' | 'briefing' | undefined {
  if (record(message).role !== 'user') return undefined
  const refs = Array.isArray(record(message).context_refs) ? record(message).context_refs as unknown[] : []
  const ref = refs.map(record).find(value => value.kind === 'system-briefing')
  if (!ref) return undefined
  if (record(ref.metadata).automatic !== true) return 'briefing'
  const id = typeof ref.id === 'string' ? ref.id : ''
  return id.startsWith('network:') ? 'network' : id.startsWith('auto-continue:') ? 'continued' : id.startsWith('rail') ? 'rail' : 'automatic'
}

const CARD_TEXT = 600
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const words = (value: unknown, max = CARD_TEXT): string | null => typeof value === 'string' && value.trim() ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : null
/** `pick`, with long text cut to a card's length. */
const pickText = (value: unknown, keys: string[]) => Object.fromEntries(Object.entries(pick(value, keys)).map(([key, item]) => [key, typeof item === 'string' ? words(item) : item]))

/** What the calls between two things the agent said did (`turn-work`): never which command, path or output. */
export const workCard = (work: unknown): Record<string, unknown> => ({
  ...pickText(work, ['kind', 'turnId', 'startedAt', 'endedAt', 'calls', 'running', 'failed', 'asked']),
  did: list(record(work).did).slice(0, 8).map((one) => pick(one, ['do', 'n', 'added', 'removed'])),
})

/** A turn that runs, with the piece that is open. What a call was given stays on Desktop. */
function liveTurn(value: unknown): Record<string, unknown> | null {
  const turn = record(value), piece = record(turn.piece), now = record(piece.now)
  if (typeof turn.id !== 'string') return null
  return { ...pick(turn, ['id', 'origin', 'startedAt', 'isRetrying']), piece: typeof piece.id !== 'string' ? null : {
    ...pick(piece, ['kind', 'id', 'startedAt']),
    ...(piece.kind === 'work' ? { work: workCard(piece.work), now: typeof now.tool === 'string' ? pickText(now, ['toolId', 'tool', 'do', 'startedAt']) : null } : {}),
  } }
}

/** The open text of a turn, as far as it can leave this computer (the gateway sends the rest as it comes). */
const openText = (text: unknown, turn: unknown): string => {
  const grewAt = Date.parse(String(record(record(turn).piece).grewAt ?? ''))
  return sendableText(String(text ?? ''), Number.isFinite(grewAt) ? Date.now() - grewAt : Infinity)
}

/**
 * What a `system` row shows on the phone, or null when it shows nothing there
 * (a record the app keeps for itself, or a kind this view does not know).
 * Explicit fields only: no manifests, worktree paths or provider payloads.
 */
function systemCard(content: string): Record<string, unknown> | null {
  let row: Record<string, unknown>
  try { row = record(JSON.parse(content)) } catch { return null }
  switch (row.kind) {
    case 'usage-limit': return pickText(row, ['kind', 'provider', 'resumeAt', 'message', 'at'])
    case 'mobile-tests': return { ...pickText(row, ['kind', 'runId', 'state', 'platforms', 'detail', 'at']), suites: list(row.suites).slice(0, 8).map((suite) => pickText(suite, ['label', 'platform', 'status', 'total', 'passed', 'failed', 'skipped', 'durationMs'])) }
    case 'session-summary': return { ...pick(row, ['kind', 'at']), summary: words(row.summary, 4_000) }
    case 'policy-denied': return pickText(row, ['kind', 'rule', 'reason', 'tool', 'at'])
    case 'mcp-action': return pickText(row, ['kind', 'client', 'tool', 'action', 'ok', 'summary', 'at'])
    // Waiting for the provider's network (mission-network-wait.ts): lost (the card), then resumed, expired or cancelled.
    case 'mission-network-wait': return pickText(row, ['kind', 'status', 'key', 'provider', 'reason', 'by', 'attempt', 'minutes', 'since', 'at'])
    // Older histories: a mission continued on its own after a limit (or hit its daily cap); the supervisor healed delivery.
    case 'mission-auto-continue': return pickText(row, ['kind', 'status', 'reason', 'attempt', 'max', 'at'])
    case 'mission-healed': return pickText(row, ['kind', 'action', 'at'])
    // The last wait of a Spec that is built with nobody present, and whether it is over (harness/runtime/rail-view.ts).
    case 'rail-wait': return { ...pickText(row, ['kind', 'code', 'since', 'said']), ...(row.isOver === true ? { isOver: true } : {}) }
    case 'turn-work': return workCard(row)
    // How a turn that did not end by itself ended: the person stopped it, its provider failed…
    case 'turn-end': return pickText(row, ['kind', 'turnId', 'status', 'code', 'provider', 'detail', 'startedAt', 'endedAt'])
    default: return null
  }
}

/** The cards every phone knows; the others go to one that asks for them (`options.cards: "all"`).
 *  Those were the delivery card and the Intent's boundaries, which are gone: a phone that does
 *  not ask for the newer cards gets none (it would draw each as a delivery). */
const LEGACY_CARDS: ReadonlySet<string> = new Set<string>()

/**
 * The mission's latest plan of work, from its transcript (null without one), as
 * Desktop's Plan pill shows it: each step's effective status (several may be in
 * progress; `review`: its helpers finished, the agent has not verified it;
 * `blocked`), the agent's own when it differs, and its helpers (what each is and
 * how it is going; never what they run). `stale`: the plan stopped following the
 * work. A phone that reads only `content` and `status` still draws it.
 */
function planOf(messages: readonly unknown[], stale: boolean): Record<string, unknown> | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = record(messages[i])
    if (message.role !== 'system' || typeof message.content !== 'string' || !message.content.includes(MISSION_PLAN_KIND)) continue
    const row = parseMissionPlanRow(message.content)
    if (!row) continue
    return {
      title: row.title,
      steps: row.steps.map((step) => ({
        id: step.id, content: step.content, status: step.status,
        ...(step.agentStatus ? { agentStatus: step.agentStatus } : {}),
        ...(step.helpers?.length ? { helpers: step.helpers.slice(0, 6).map((helper) => ({ kind: helper.kind, label: words(helper.label, 80) ?? '', state: helper.state })) } : {}),
      })),
      ...(row.at ? { at: row.at } : {}),
      ...(stale ? { stale: true } : {}),
    }
  }
  return null
}

/** The plan in the news of a row, as a read says it; nothing for any other row. One that has just moved is not stale. */
export function planInNews(row: object): { plan?: Record<string, unknown> } {
  const plan = planOf([{ role: 'system', content: JSON.stringify(row) }], false)
  return plan ? { plan } : {}
}

/** The mission's wait for its provider's network (mission-network-wait.ts), as the phone's card shows it; null when it does not wait. */
function networkWaitOf(supervisor: Record<string, unknown>): Record<string, unknown> | null {
  const wait = record(supervisor.networkWait)
  if (typeof wait.key !== 'string') return null
  return { ...pick(wait, ['key', 'since', 'deadline', 'provider', 'mode', 'paused', 'nextProbeAt', 'probes', 'resumes', 'queued']), reason: words(wait.reason, 300) }
}

/**
 * The mission's sub-agents, the newest 25: what each was asked and how it is
 * going. What they run and read stays on Desktop. One still marked running
 * whose session is gone (a restart caught it) is not shown as working.
 */
function subagentsOf(session: Record<string, unknown>): Array<Record<string, unknown>> {
  const alive = session.processAlive === true
  return list(session.subagents).slice(-25).map((value) => {
    const node = record(value), delegated = record(node.delegated)
    const phase = node.phase === 'running' && !alive ? 'interrupted' : node.phase
    return {
      ...pick(node, ['parentId', 'reason', 'startedAt', 'endedAt']), id: node.subagentId, phase, type: node.agentType ?? null,
      description: words(node.description, 200) ?? '', turnId: node.launchedInTurnId ?? null,
      ...(delegated.driver ? { provider: delegated.driver, model: delegated.model ?? null } : {}),
    }
  })
}

/** The window: what the person sent and the turns of the agent, each whole, counted together; and rows, at most. */
const WINDOW_MAX = 200
const WINDOW_ROWS_MAX = 600

/** How many of the last rows are in the window. */
function windowOf(messages: readonly unknown[]): number {
  const turns = new Set<string>()
  let taken = 0, counted = 0
  for (; taken < Math.min(messages.length, WINDOW_ROWS_MAX); taken += 1) {
    const { role, core_turn_id: turnId } = record(messages[messages.length - 1 - taken])
    if (role !== 'user' && typeof turnId === 'string') {
      if (turns.has(turnId)) continue
      if (counted === WINDOW_MAX) break
      turns.add(turnId)
    } else if (counted === WINDOW_MAX) break
    counted += 1
  }
  return taken
}

/** Explicit mobile DTO of `GET /api/agent/conversations/:id` (its raw body):
 * the last messages with receipts, automatic turns, intents, attachments
 * and cards, the queue and the live reply, within one shared text budget. */
export function missionSnapshot(value: unknown, attachmentOf: MobileAttachmentLookup = () => null, options: { rich?: boolean } = {}) {
  const data = record(value)
  const messages = Array.isArray(data.messages) ? data.messages : []
  // Shared UTF-8 budget for all text, with pending inputs and the current
  // response reserved first. Metadata is bounded separately by row counts.
  let remaining = 480_000
  let truncated = false
  const take = (raw: string, maximum: number) => {
    const bytes = Buffer.from(raw)
    const budget = Math.min(remaining, maximum)
    const text = bytes.length <= budget ? raw : new StringDecoder('utf8').write(bytes.subarray(0, budget))
    remaining -= Buffer.byteLength(text)
    if (text.length < raw.length) truncated = true
    return text
  }
  const live = record(data.live), liveRaw = openText(live.streamingText, live.turn)
  const streamingText = take(liveRaw, 80_000)
  const pending = Array.isArray(data.pendingMessages) ? data.pendingMessages : []
  const pendingMessages = pending.slice(0, 50).map(value => {
    const raw = String(record(value).text ?? ''), text = take(raw, 4_000)
    return { ...pick(value, ['queueId', 'deliveryMode', 'timestamp']), text, textTruncated: text.length < raw.length }
  })
  // Turns the session started itself are live too, with their own words.
  const background = record(live.background)
  const backgroundText = typeof background.turnId === 'string' ? take(openText(background.text, background.turn), 80_000) : ''
  const bounded: Record<string, unknown>[] = []
  // A row that shows nothing on the phone is left out: it would take the
  // place of a message in the window, and stand as the mission's last one.
  const shown: Array<{ message: unknown; card?: Record<string, unknown> }> = []
  for (const message of messages as unknown[]) {
    if (record(message).role !== 'system') { shown.push({ message }); continue }
    const card = systemCard(String(record(message).content ?? ''))
    // A phone that does not say it knows the newer cards would draw each as a delivery.
    if (card && (options.rich || LEGACY_CARDS.has(String(card.kind)))) shown.push({ message, card })
  }
  const inWindow = windowOf(shown.map(({ message }) => message))
  if (shown.length > inWindow) truncated = true
  for (const { message, card } of shown.slice(shown.length - inWindow).reverse()) {
    const raw = String(record(message).content ?? '')
    if (remaining === 0) { truncated = true; break }
    const content = record(message).role === 'system' ? '' : take(raw, 40_000)
    const attachments = (Array.isArray(record(message).attachment_ids) ? record(message).attachment_ids as unknown[] : [])
      .filter((id): id is string => typeof id === 'string').slice(0, 10)
      .map(attachmentOf).filter((view): view is MobileAttachmentView => view !== null)
    const automatic = automaticTurnOf(message)
    bounded.unshift({ ...pick(message, ['id', 'role', 'created_at', 'delivery_status', 'delivery_receipt', 'turn_origin', 'core_turn_id']), content, ...(automatic ? { automatic } : {}), ...(attachments.length ? { attachments } : {}), intents: (Array.isArray(record(message).intents) ? record(message).intents as unknown[] : []).slice(0, 30).map(value => pick(value, ['kind', 'proposalIndex', 'status'])), ...(card ? { card } : {}) })
  }
  // A branch: where it came from, and the copied turn the new conversation
  // starts after (its own id here: copies keep their source's id apart).
  const fork = record(record(data.conversation).forkSource)
  const forkedAfter = typeof fork.messageId === 'string'
    ? messages.map(record).find(message => message.source_message_id === fork.messageId)?.id
    : undefined
  const forkedFrom = typeof fork.conversationId === 'string'
    ? { mission: fork.conversationId, title: typeof fork.title === 'string' ? fork.title : null, after: typeof forkedAfter === 'string' ? forkedAfter : null }
    : null
  const session = record(data.session)
  return { conversation: conversationView(data.conversation), ...(forkedFrom ? { forkedFrom } : {}), messages: bounded, truncated,
    pendingMessages, pendingTruncated: pending.length > 50,
    plan: planOf(messages, record(record(data.supervisor).plan).stale === true),
    networkWait: networkWaitOf(record(data.supervisor)),
    subagents: subagentsOf(session),
    live: {
      ...pick(live, ['isStreaming', 'startedAt']), streamingText, textTruncated: streamingText.length < liveRaw.length,
      ...(typeof live.tool === 'string' ? { tool: live.tool.slice(0, 100) } : {}),
      turn: liveTurn(live.turn),
      ...(typeof background.turnId === 'string' ? { background: { startedAt: background.startedAt ?? null, text: backgroundText, ...(typeof background.tool === 'string' ? { tool: background.tool.slice(0, 100) } : {}), turn: liveTurn(background.turn) } } : {}),
      phase: typeof session.residentPhase === 'string' ? session.residentPhase : 'idle',
      liveSubagents: typeof session.liveSubagents === 'number' ? session.liveSubagents : 0,
    } }
}

// ── Changes since the phone's last read ─────────────────────────────────────

/** The sections a read may leave out when the phone already has them as they are. */
const SECTIONS = ['conversation', 'forkedFrom', 'pendingMessages', 'plan', 'networkWait', 'subagents', 'cards'] as const

/** What one read sent, so the next one can send only what changed. */
export interface SentSnapshot { id: string; order: string[]; messages: Map<string, string>; sections: Map<string, string> }

const digest = (value: unknown) => createHash('sha1').update(JSON.stringify(value) ?? '').digest('base64url').slice(0, 16)

/**
 * The snapshot as a difference from `base` (what the phone says it has), when
 * that is what was last sent to it: the messages that are new or changed, in
 * order, after dropping those that left the window, and the sections that
 * changed. Anything else (the first read, a lost answer, a transcript edited
 * in the middle) is the whole snapshot. A mission is re-read on every hint
 * while its agent works; whole, a long one is hundreds of kilobytes each time.
 */
export function snapshotSince(snapshot: Record<string, unknown>, sent: SentSnapshot | undefined, base: unknown): { view: Record<string, unknown>; sent: SentSnapshot } {
  const messages = list(snapshot.messages).map(record)
  const order = messages.map((message) => String(message.id))
  const hashes = new Map(messages.map((message) => [String(message.id), digest(message)]))
  const sections = new Map(SECTIONS.map((name) => [name as string, digest(snapshot[name] ?? null)]))
  const next: SentSnapshot = { id: digest([order, [...hashes.values()], [...sections.values()]]), order, messages: hashes, sections }
  const whole = { view: { ...snapshot, snapshotId: next.id }, sent: next }
  if (!sent || typeof base !== 'string' || base !== sent.id) return whole
  // Only the front may have left the window, and only the end may have grown.
  const dropped = order.length ? sent.order.indexOf(order[0]!) : 0
  if (dropped < 0) return whole
  const kept = sent.order.slice(dropped)
  if (kept.length > order.length || kept.some((id, index) => order[index] !== id)) return whole
  const view: Record<string, unknown> = { ...snapshot, snapshotId: next.id, base, drop: dropped,
    messages: messages.filter((message) => sent.messages.get(String(message.id)) !== hashes.get(String(message.id))) }
  for (const name of SECTIONS) if (sent.sections.get(name) === sections.get(name)) delete view[name]
  return { view, sent: next }
}

/**
 * A project's missions as the phone lists them, newest first: the project is
 * queried before the limit, so an active project never disappears behind
 * another project's recent conversations. `running`: the conversations with a
 * turn in flight (`/api/agent/active-turns`).
 */
export function mobileMissionList(db: DbInstance, projectId: string, limit: number, running: ReadonlySet<string>): { conversations: Array<Record<string, unknown>>; truncated: boolean } {
  const rows = db.prepare('SELECT id FROM agent_conversations WHERE pinned_project_id = ? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT ?').all(projectId, limit + 1) as Array<{ id: string }>
  return {
    conversations: rows.slice(0, limit).map(row => ({ ...conversationView(getAgentConversation(db, row.id)), isStreaming: running.has(row.id) })),
    truncated: rows.length > limit,
  }
}
