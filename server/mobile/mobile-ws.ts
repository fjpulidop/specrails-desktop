import type { WsMessage } from '../types'
import { getMobileEventBus } from './mobile-event-bus'
import { redact } from './mobile-redact'
import { timedSync } from '../util/sync-timing'

// The gateway's WS fan-out. Subscribes ONCE to the in-process event bus and
// pushes a mobile-shaped, redacted, per-subscription-filtered stream to each
// attached socket. The raw /ws firehose (stream-json payloads, 256 KB
// scrollbacks) is never forwarded verbatim.

const OPEN = 1
const INBOUND_MAX_BYTES = 4096
// Control frames only (requests travel on their own path). A person moving
// fast through the app re-subscribes on every screen; only a runaway client
// gets here.
const INBOUND_MAX_PER_MIN = 240
const HEARTBEAT_MS = 30_000
const LOG_FLUSH_MS = 250
/** A reply's words are sent at most this often per mission, gathered (a frame per token floods the link). */
const DELTA_FLUSH_MS = 120
const DELTA_MAX = 16_000
/** Missions one device may follow word by word (the ones on its screen). */
const WATCHED_MISSIONS_MAX = 8
const LOG_LINE_MAX = 2048
const LOG_BATCH_MAX = 60

/**
 * Events that can change what waits for the person (the "Needs you" inbox).
 * They reach a companion that subscribed to the `inbox` topic as a bare
 * `inbox.changed` nudge (no payload): the phone re-reads `GET /v1/inbox`.
 */
const INBOX_NUDGE_TYPES: ReadonlySet<string> = new Set([
  'rail.pr_state', 'rail.job_completed', 'rail.job_stopped', 'job.stuck', 'jira.outbox_changed',
  'loop.run_paused', 'loop.run_resumed', 'loop.run_stopped', 'loop.run_completed',
  // A mission that stopped waiting for its provider's network (or stopped needing the person) moves the inbox.
  'agent_network_wait',
])

/** Minimal structural view of a ws.WebSocket (so tests can pass a stub). */
export interface SocketLike {
  readyState: number
  send(data: string): void
  on(event: string, cb: (...args: unknown[]) => void): void
  ping(): void
  terminate(): void
  close(code?: number, reason?: string): void
}

interface SockState {
  ws: SocketLike
  deviceId: string
  projects: Set<string>
  topics: Set<string>
  watchedJob: { projectId: string; jobId: string } | null
  inbound: number[]
  alive: boolean
  logBuf: Map<string, string[]>
  logDropped: Map<string, number>
  /** The missions on the phone's screen; null: a phone that does not say (it gets every mission's words). */
  watchedMissions: Set<string> | null
  /** Reply words gathered since the last flush, by conversation. */
  deltas: Map<string, { projectId: string; text: string }>
}

// The topic NAME 'hub' is part of the mobile wire contract (the phone
// subscribes to it) — mobile-app v1 wire compat, do not rename the topic.
type TopicName = 'queue' | 'phase' | 'tickets' | 'rails' | 'spending' | 'activity' | 'alerts' | 'chat' | 'missions'

function topicFor(type: string): TopicName | 'jobtail' | 'hub' | null {
  switch (type) {
    case 'agent_stream': case 'agent_done': case 'agent_partial': case 'agent_error': case 'agent_title':
    case 'agent_tool': case 'agent_tool_result': case 'agent_queued': case 'agent_dequeued': case 'agent_steered':
    case 'agent_queue_edited': case 'agent_queue_removed': case 'agent_queue_cleared': case 'agent_input_receipt': case 'agent_input_started':
    case 'agent_pr_decision': case 'background_process.started': case 'background_process.updated': case 'background_process.exited':
    // Turns the session starts itself (after sub-agents finish, or a policy): they begin and end on their own events.
    case 'agent_turn_started': case 'agent_turn_done': case 'agent_resident_state':
    // Any turn beginning, or the mission being free again.
    case 'agent_live':
    // Cards and lines Desktop writes into the conversation outside a turn (a plan, a created spec, a failed run…).
    case 'agent_message_updated':
    case 'agent_system_row': case 'agent_run_failure': case 'agent_limit_continue': case 'agent_network_wait':
    // The mission's Intent moved (started, paused, handed off…): its line and its next steps change.
    case 'flow.state':
    // The scribe moved (a pre-hand-off started or ended, the spec was brought up to date): the phone's pill and its Hand off control follow.
    case 'flow.spec':
    case 'agent_subagent': case 'agent_context_usage': case 'agent_usage': case 'agent_favorite': case 'agent_session_notice': return 'missions'
    case 'queue': return 'queue'
    case 'phase': return 'phase'
    case 'ticket_created':
    case 'ticket_updated':
    case 'ticket_deleted':
    case 'spec_gen_stream':
    case 'spec_gen_done':
    case 'spec_gen_error': return 'tickets'
    case 'rail.job_started':
    case 'rail.job_stopped':
    case 'rail.job_completed':
    case 'rail.updated':
    // Dynamic rails: a deleted rail slot. Same frozen-safe reasoning as the
    // loop.run_* family below — an old v1 client ignores the unknown type,
    // a new client drops the slot from its mirror.
    case 'rail.removed':
    // rails-as-loops: loop runs (no queue job) report their lifecycle via the
    // loop.run_* family. Map them onto the EXISTING 'rails' topic (frozen-safe —
    // the companion's subscribe set is unchanged; an old v1 client ignores the
    // unknown `loop.run_*` types harmlessly, a new client mirrors the run).
    case 'loop.run_started':
    case 'loop.run_progress':
    case 'loop.run_stopped':
    case 'loop.run_completed':
    // A run queued, held or let go, and a delivery that moved: what a mission's card says changes.
    case 'loop.run_queued':
    case 'loop.run_paused':
    case 'loop.run_resumed':
    case 'loop.limit_pause':
    // The Spec of a card changed (accepted, saved, started on a rail, stopped, delivered…): the board,
    // the rails list and the mission's pill follow, and a phone tells the person a rail delivered or
    // stopped in any project (it follows `rails` for every project). An older phone ignores the type.
    case 'spec_record_updated':
    // A chain of Specs changed: it rides with the Specs it is made of.
    case 'spec_chain_updated':
    case 'rail.pr_state': return 'rails'
    case 'spending.invalidated': return 'spending'
    case 'chat_stream':
    case 'chat_done':
    case 'chat_error':
    case 'chat_title_update':
    case 'chat_command_proposal':
    case 'spec_draft.update': return 'chat'
    case 'cost_alert':
    case 'daily_budget_exceeded':
    case 'desktop_daily_budget_exceeded': return 'alerts'
    case 'log':
    case 'event': return 'jobtail'
    case 'desktop.projects':
    case 'desktop.project_added':
    case 'desktop.project_removed': return 'hub' // mobile-app v1 wire compat — topic name frozen
    default: return null
  }
}

// ─── Mobile wire compat ───────────────────────────────────────────────────────
// mobile-app v1 wire compat — do not rename: the phone app (v1.0.0, in App
// Review) matches these exact legacy `type` strings (and the legacy budget
// payload field names). The internal broadcast types were renamed `desktop.*`
// in the Specrails Desktop rebrand; this outbound boundary translates them
// back before anything reaches a mobile socket.
const LEGACY_WIRE_TYPES: Record<string, string> = {
  'desktop.projects': 'hub.projects',
  'desktop.project_added': 'hub.project_added',
  'desktop.project_removed': 'hub.project_removed',
  desktop_daily_budget_exceeded: 'hub_daily_budget_exceeded',
}

/** Rail news the phone only needs to hear of: it re-reads the run or the delivery itself. */
const BARE_RAIL_TYPES: ReadonlySet<string> = new Set(['loop.run_queued', 'loop.run_paused', 'loop.run_resumed', 'loop.limit_pause', 'rail.pr_state'])

function toMobileWire(msg: WsMessage): unknown {
  // SECURITY: loop.run_progress carries `reasoning` — free-text LLM output that
  // the path-only `redact()` does NOT scrub for repo content. Drop it at the
  // mobile boundary (forward only iteration/activeNode); it's the one field that
  // would leak more than any existing rail.* frame. Forward everything else.
  if (msg.type === 'loop.run_progress') {
    const { reasoning: _drop, ...rest } = msg as unknown as Record<string, unknown>
    return rest
  }
  if (BARE_RAIL_TYPES.has(msg.type)) {
    const { type, projectId, railIndex, loopRunId, runId, prDeliveryId, decision, timestamp } = msg as unknown as Record<string, unknown>
    return Object.fromEntries(Object.entries({ type, projectId, railIndex, loopRunId, runId, prDeliveryId, decision, timestamp }).filter(([, value]) => value !== undefined))
  }
  const legacyType = LEGACY_WIRE_TYPES[msg.type]
  if (!legacyType) return msg
  const out: Record<string, unknown> = { ...(msg as unknown as Record<string, unknown>), type: legacyType }
  if (msg.type === 'desktop_daily_budget_exceeded') {
    // mobile-app v1 wire compat — restore the legacy payload field names.
    if ('desktopDailySpend' in out) { out.hubDailySpend = out.desktopDailySpend; delete out.desktopDailySpend }
    if ('desktopBudget' in out) { out.hubBudget = out.desktopBudget; delete out.desktopBudget }
  }
  return out
}

export class MobileWsBridge {
  private _socks = new Set<SockState>()
  private _unsub: (() => void) | null = null
  private _flush: ReturnType<typeof setInterval> | null = null
  private _hb: ReturnType<typeof setInterval> | null = null
  private _deltaFlush: ReturnType<typeof setTimeout> | null = null
  private _clock: () => number
  // BUG-MOBILE-02: resolve a device's per-project ACL. `null` ⇒ unrestricted
  // (all projects, legacy). When provided, a `subscribe` is intersected against
  // it so a companion can only subscribe to projects it was granted. Default
  // resolver (undefined) keeps every device unrestricted — byte-identical legacy.
  private _allowedProjectsFor: (deviceId: string) => Set<string> | null
  private _missionProjectFor: (conversationId: string) => string | null

  constructor(opts: { clock?: () => number; allowedProjectsFor?: (deviceId: string) => Set<string> | null; missionProjectFor?: (conversationId: string) => string | null } = {}) {
    this._clock = opts.clock ?? (() => Date.now())
    this._allowedProjectsFor = opts.allowedProjectsFor ?? (() => null)
    this._missionProjectFor = opts.missionProjectFor ?? (() => null)
  }

  start(): void {
    if (this._unsub) return
    this._unsub = getMobileEventBus().onMessage((msg) => timedSync('companion fan-out', () => this.dispatch(msg)))
    this._flush = setInterval(() => this.flushLogs(), LOG_FLUSH_MS)
    this._hb = setInterval(() => this.heartbeat(), HEARTBEAT_MS)
    // Don't keep the event loop alive purely for these timers.
    this._flush.unref?.()
    this._hb.unref?.()
  }

  stop(): void {
    if (this._unsub) { this._unsub(); this._unsub = null }
    if (this._flush) { clearInterval(this._flush); this._flush = null }
    if (this._hb) { clearInterval(this._hb); this._hb = null }
    if (this._deltaFlush) { clearTimeout(this._deltaFlush); this._deltaFlush = null }
    for (const s of this._socks) {
      try { s.ws.close(1001, 'gateway stopping') } catch { /* ignore */ }
    }
    this._socks.clear()
  }

  get socketCount(): number {
    return this._socks.size
  }

  /** Register a freshly-upgraded socket for an authenticated device. */
  attach(ws: SocketLike, deviceId: string): void {
    const state: SockState = {
      ws, deviceId,
      projects: new Set(), topics: new Set(), watchedJob: null,
      inbound: [], alive: true,
      logBuf: new Map(), logDropped: new Map(),
      watchedMissions: null, deltas: new Map(),
    }
    this._socks.add(state)
    ws.on('message', (...args: unknown[]) => this.onInbound(state, args[0]))
    ws.on('pong', () => { state.alive = true })
    ws.on('close', () => { this._socks.delete(state) })
    ws.on('error', () => { this._socks.delete(state) })
  }

  /** Close every socket belonging to a (just-revoked) device. */
  closeForDevice(deviceId: string): void {
    for (const s of this._socks) {
      if (s.deviceId === deviceId) {
        try { s.ws.close(4401, 'revoked') } catch { /* ignore */ }
        this._socks.delete(s)
      }
    }
  }

  private onInbound(state: SockState, raw: unknown): void {
    const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : ''
    if (Buffer.byteLength(text) > INBOUND_MAX_BYTES) {
      try { state.ws.close(1009, 'message too large') } catch { /* ignore */ }
      return
    }
    const now = this._clock()
    state.inbound = state.inbound.filter((t) => now - t < 60_000)
    state.inbound.push(now)
    if (state.inbound.length > INBOUND_MAX_PER_MIN) {
      try { state.ws.close(1008, 'rate limit') } catch { /* ignore */ }
      return
    }
    let msg: Record<string, unknown>
    try { msg = JSON.parse(text) as Record<string, unknown> } catch { return }
    switch (msg.type) {
      case 'subscribe': {
        const projects = Array.isArray(msg.projects) ? msg.projects.filter((x) => typeof x === 'string') as string[] : []
        const topics = Array.isArray(msg.topics) ? msg.topics.filter((x) => typeof x === 'string') as string[] : []
        // BUG-MOBILE-02: intersect the device-supplied project list against the
        // device's granted set — a companion can never subscribe to a project it
        // wasn't granted (unrestricted devices keep the full list verbatim).
        const allowed = this._allowedProjectsFor(state.deviceId)
        const scoped = allowed === null ? projects : projects.filter((p) => allowed.has(p))
        state.projects = new Set(scoped)
        state.topics = new Set(topics)
        break
      }
      case 'watch_job': {
        if (typeof msg.projectId === 'string' && typeof msg.jobId === 'string') {
          state.watchedJob = { projectId: msg.projectId, jobId: msg.jobId }
        }
        break
      }
      case 'unwatch_job':
        state.watchedJob = null
        break
      // The missions on the phone's screen: only their replies stream word by
      // word; the others still announce that they changed.
      case 'watch_missions': {
        const ids = Array.isArray(msg.conversationIds) ? msg.conversationIds.filter((x): x is string => typeof x === 'string' && x.length <= 160) : []
        state.watchedMissions = new Set(ids.slice(0, WATCHED_MISSIONS_MAX))
        for (const id of [...state.deltas.keys()]) if (!state.watchedMissions.has(id)) state.deltas.delete(id)
        break
      }
    }
  }

  /**
   * Fan a single bus message out to matching sockets. What does not depend on
   * the socket (the device's grant, the mission's project, the redacted and
   * serialized frame) is worked out once per message, not once per socket.
   */
  dispatch(msg: WsMessage): void {
    if (INBOX_NUDGE_TYPES.has(msg.type)) this.nudgeInbox(msg)
    const topic = topicFor(msg.type)
    if (!topic || this._socks.size === 0) return
    const allowedFor = this.grantsFor()
    // The frame every socket that takes this message gets, built on first use.
    let frame: string | null = null
    const shared = (build: () => unknown): string => (frame ??= JSON.stringify(build()))
    if (topic === 'missions') {
      const value = msg as unknown as Record<string, unknown>
      const process = value.process as { chatId?: string } | undefined
      const cid = typeof value.conversationId === 'string' ? value.conversationId : process?.chatId
      let projectId: string | null | undefined
      for (const s of this._socks) {
        if (allowedFor(s.deviceId) !== null || !s.topics.has('missions')) continue
        if (projectId === undefined) projectId = cid ? this._missionProjectFor(cid) : null
        if (!projectId || !s.projects.has(projectId)) continue
        // The snapshot is authoritative. Events are bounded invalidation hints;
        // never stream tool inputs/results or arbitrary provider payloads.
        if (msg.type === 'agent_stream') {
          if (cid && (s.watchedMissions === null || s.watchedMissions.has(cid))) this.gatherDelta(s, projectId, cid, String(value.delta ?? ''))
          continue
        }
        // What was said before this event reaches the phone before it.
        if (cid) this.flushDelta(s, cid)
        const mission = projectId
        this.sendText(s, shared(() => redact({ type: 'mission.updated', projectId: mission, conversationId: cid, event: msg.type, timestamp: value.timestamp,
          ...(msg.type === 'agent_tool' ? { tool: String(value.tool ?? '').slice(0, 100) } : {}) })))
      }
      return
    }
    for (const s of this._socks) {
      const allowed = allowedFor(s.deviceId)
      if (topic === 'hub') {
        // App-level (project registry): always forward, but translate to the
        // legacy mobile wire types and redact (the projects payload carries `path`).
        // An unrestricted device gets the shared frame; a restricted one its own.
        if (msg.type === 'desktop.projects') {
          if (allowed === null) this.sendText(s, shared(() => redact(toMobileWire(msg))))
          else this.send(s, redact(toMobileWire({ ...msg, projects: msg.projects.filter(project => allowed.has(project.id)) })))
        } else if (msg.type === 'desktop.project_added') { if (allowed === null || allowed.has(msg.project.id)) this.sendText(s, shared(() => redact(toMobileWire(msg)))) }
        else if (msg.type === 'desktop.project_removed' && (allowed === null || allowed.has(msg.projectId))) this.sendText(s, shared(() => redact(toMobileWire(msg))))
        continue
      }
      // App-level desktop budget alert: deliver to subscribers holding the
      // `alerts` topic regardless of which project tripped it (boundBroadcast
      // stamps it with one project id, but it's an app-wide alert). Honour the
      // topic gate like every other delivery — a device that never subscribed to
      // `alerts` (topics init empty) must NOT receive these frames (BUG-MOBILE-05).
      if (topic === 'alerts' && msg.type === 'desktop_daily_budget_exceeded') {
        if (allowed === null && s.topics.has('alerts')) this.sendText(s, shared(() => redact(toMobileWire(msg))))
        continue
      }

      const projectId = (msg as { projectId?: string }).projectId
      if (!projectId || !s.projects.has(projectId) || (allowed !== null && !allowed.has(projectId))) continue

      if (topic === 'jobtail') {
        if (!s.watchedJob || s.watchedJob.projectId !== projectId) continue
        const jobId = (msg as { jobId?: string; processId?: string }).jobId
          ?? (msg as { processId?: string }).processId
        if (jobId !== s.watchedJob.jobId) continue
        if (msg.type === 'log') {
          this.bufferLog(s, s.watchedJob.jobId, (msg as { line: string }).line)
        } else if (msg.type === 'event') {
          this.sendText(s, shared(() => ({ type: 'job_event', projectId, jobId, eventType: (msg as { event_type: string }).event_type })))
        }
        continue
      }

      if (s.topics.has(topic)) {
        this.sendText(s, shared(() => redact(toMobileWire(msg))))
      }
    }
  }

  /** A device's grant, read once per message however many sockets the device has. */
  private grantsFor(): (deviceId: string) => Set<string> | null {
    const grants = new Map<string, Set<string> | null>()
    return (deviceId) => {
      if (!grants.has(deviceId)) grants.set(deviceId, this._allowedProjectsFor(deviceId))
      return grants.get(deviceId) ?? null
    }
  }

  /** `inbox.changed` to devices on the `inbox` topic that may see the project. */
  private nudgeInbox(msg: WsMessage): void {
    const projectId = (msg as { projectId?: string }).projectId
    if (!projectId) return
    const allowedFor = this.grantsFor()
    let frame: string | null = null
    for (const s of this._socks) {
      if (!s.topics.has('inbox') || !s.projects.has(projectId)) continue
      const allowed = allowedFor(s.deviceId)
      if (allowed !== null && !allowed.has(projectId)) continue
      this.sendText(s, frame ??= JSON.stringify({ type: 'inbox.changed', projectId, reason: msg.type }))
    }
  }

  private gatherDelta(s: SockState, projectId: string, cid: string, delta: string): void {
    if (!delta) return
    const words = delta.slice(0, DELTA_MAX)
    if ((s.deltas.get(cid)?.text.length ?? 0) + words.length > DELTA_MAX) this.flushDelta(s, cid)
    s.deltas.set(cid, { projectId, text: (s.deltas.get(cid)?.text ?? '') + words })
    if (this._deltaFlush) return
    this._deltaFlush = setTimeout(() => {
      this._deltaFlush = null
      for (const sock of this._socks) for (const id of [...sock.deltas.keys()]) this.flushDelta(sock, id)
    }, DELTA_FLUSH_MS)
    this._deltaFlush.unref?.()
  }

  private flushDelta(s: SockState, cid: string): void {
    const held = s.deltas.get(cid)
    if (!held) return
    s.deltas.delete(cid)
    // The grant may have changed while the words were held.
    if (this._allowedProjectsFor(s.deviceId) !== null) return
    this.send(s, redact({ type: 'mission.updated', projectId: held.projectId, conversationId: cid, event: 'agent_stream', delta: held.text }))
  }

  private bufferLog(s: SockState, jobId: string, line: string): void {
    const buf = s.logBuf.get(jobId) ?? []
    if (buf.length >= LOG_BATCH_MAX) {
      s.logDropped.set(jobId, (s.logDropped.get(jobId) ?? 0) + 1)
      return
    }
    buf.push(line.length > LOG_LINE_MAX ? line.slice(0, LOG_LINE_MAX) + '…' : line)
    s.logBuf.set(jobId, buf)
  }

  private flushLogs(): void {
    for (const s of this._socks) {
      for (const [jobId, lines] of s.logBuf) {
        const allowed = this._allowedProjectsFor(s.deviceId)
        if (lines.length === 0 || !s.watchedJob || s.watchedJob.jobId !== jobId || (allowed !== null && !allowed.has(s.watchedJob.projectId))) continue
        const dropped = s.logDropped.get(jobId) ?? 0
        this.send(s, { type: 'log_batch', jobId, lines, dropped })
      }
      s.logBuf.clear()
      s.logDropped.clear()
    }
  }

  private heartbeat(): void {
    for (const s of this._socks) {
      if (!s.alive) {
        try { s.ws.terminate() } catch { /* ignore */ }
        this._socks.delete(s)
        continue
      }
      s.alive = false
      try { s.ws.ping() } catch { /* ignore */ }
    }
  }

  private send(s: SockState, obj: unknown): void {
    if (s.ws.readyState !== OPEN) return
    this.sendText(s, JSON.stringify(obj))
  }

  private sendText(s: SockState, text: string): void {
    if (s.ws.readyState !== OPEN) return
    try { s.ws.send(text) } catch { /* ignore */ }
  }
}
