import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import type { DbInstance } from '../../../db'
import { resolveSpecrailsHome } from '../../../util/specrails-home'
import { initialProjection, reduceEnvelope, type ProjectionOp, type ProjectionState, type SessionEvent, type ToolActivity } from '../../agent-sessions'
import type { MeteredWindow } from '../domain/cost-attribution'
import { ensureCostBackfillSchema, readBackfillMarker, registerRebuildProgress, writeBackfillMarker, type CostRebuildProgress } from './cost-backfill-store'
import { insertSubagentCostRow, insertTurnCostRow, type CostLedger, type PlanStepRef, type SessionRef, type SubagentCostRecord, type TurnCostRecord } from './mission-cost'
import { SessionCostProjection, type ConversationModel } from './session-cost'

/**
 * Rebuild of cost attribution from Core's session journals.
 *
 * Attribution (`agent_turn_costs`, `agent_subagent_costs`, the sub-agent
 * meters and plan steps, the per-turn request counts) is written by the live
 * projection only for turns it projects. Turns an older Desktop projected have
 * none. This service re-reads each such session's journal
 * (`<home>/.specrails/sessions/<scope>/sessions.sqlite`, read-only), reduces it
 * with the projection reducer (`reduceEnvelope`) and feeds the operations to
 * the same {@link SessionCostProjection} live projection uses, over a memory
 * ledger. The result is committed with the guarantees of a journal replay:
 * turns already recorded keep their rows; the meters are what a replay from the
 * first event leaves; nothing is written twice.
 *
 * It never blocks the event loop for long: work runs in slices of a few
 * milliseconds (units of bounded size: a seq range of the journal, a batch of
 * rows), spaced out in the background, at once when someone asked for it.
 * Progress is kept per session (`agent_cost_backfill`), so a restart resumes
 * with the sessions not checked yet.
 *
 * Concurrency with live projection: the replay covers the journal up to the
 * session's projection cursor. Turns that close while it runs are replayed too
 * and committed in one synchronous transaction together with the meters, right
 * after checking that the cursor has not moved: what it leaves is exactly what
 * live projection from the first event would have left.
 */

/** Event types the accounting side of the projection reads; the others leave its inputs unchanged. */
export const ACCOUNTING_EVENT_TYPES = ['session.opened', 'session.closed', 'turn.started', 'turn.tool', 'turn.completed', 'subagent.started', 'subagent.usage'] as const

/** One scope's Core session journal, read-only. */
export interface SessionJournal {
  /** Turns closed in (afterSeq, uptoSeq]. */
  closedTurns(sessionId: string, afterSeq: number, uptoSeq: number): Array<{ seq: number; turnId: string }>
  /** The accounting events in (afterSeq, uptoSeq], by seq, at most `limit`. */
  events(sessionId: string, afterSeq: number, uptoSeq: number, limit: number): Array<{ seq: number; event: SessionEvent }>
  close(): void
}

/**
 * Core's journal file, opened read-only (Core's host keeps writing it; a WAL
 * reader never blocks it). Null when the file does not exist.
 */
export function openSessionJournal(file: string): SessionJournal | null {
  if (!fs.existsSync(file)) return null
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    db.pragma('busy_timeout = 1000')
    const turns = db.prepare(`SELECT seq, json_extract(payload_json, '$.turnId') AS turnId FROM events
      WHERE session_id = ? AND seq > ? AND seq <= ? AND type = 'turn.completed' ORDER BY seq`)
    const events = db.prepare(`SELECT seq, payload_json FROM events
      WHERE session_id = ? AND seq > ? AND seq <= ? AND type IN (${ACCOUNTING_EVENT_TYPES.map(() => '?').join(', ')}) ORDER BY seq LIMIT ?`)
    return {
      closedTurns: (sessionId, afterSeq, uptoSeq) => (turns.all(sessionId, afterSeq, uptoSeq) as Array<{ seq: number; turnId: unknown }>)
        .flatMap((row) => typeof row.turnId === 'string' ? [{ seq: row.seq, turnId: row.turnId }] : []),
      events: (sessionId, afterSeq, uptoSeq, limit) => (events.all(sessionId, afterSeq, uptoSeq, ...ACCOUNTING_EVENT_TYPES, limit) as Array<{ seq: number; payload_json: string }>)
        .flatMap((row) => {
          try { return [{ seq: row.seq, event: JSON.parse(row.payload_json) as SessionEvent }] } catch { return [] }
        }),
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}

/** The plan step in progress as a session's own plan calls leave it (missions provide it). */
export interface PlanStepTracker {
  observe(tool: ToolActivity): void
  step(subagent: { description: string }): PlanStepRef | null
}

const NO_PLAN: PlanStepTracker = { observe: () => undefined, step: () => null }

/** Session scope keys as Core accepts them (a project slug or `global`): never a path. */
const SCOPE_KEY = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/

export interface CostBackfillDeps {
  /** Directory containing `.specrails/` (default: `resolveSpecrailsHome()`). */
  home?: string
  /** A scope's journal file (default: `<home>/.specrails/sessions/<scope>/sessions.sqlite`). */
  journalFile?: (scope: string) => string | null
  /** Opens a scope's journal (default: {@link openSessionJournal} on `journalFile`). */
  openJournal?: (scope: string) => SessionJournal | null
  /** The plan step tracker of a conversation (missions' plan rules); default: no plan steps. */
  planSteps?: (conversationId: string) => PlanStepTracker
  /** The deterministic ledger id of a Core turn (missions' `coreTurnInvocationId`). */
  turnInvocationId?: (conversationId: string, turnId: string, coreSessionId: string) => string
  /** Monotonic milliseconds (slicing). */
  now?: () => number
  /** Run `task` after `delayMs`; returns a cancel. */
  schedule?: (task: () => void, delayMs: number) => () => void
  /** Work per slice before yielding (default 6 ms; a unit aims at a quarter of it). */
  sliceBudgetMs?: number
  /** Pause between background slices (default 40 ms); requested work runs back to back. */
  backgroundGapMs?: number
  log?: (message: string) => void
}

interface SubagentMeter {
  startedAt: string
  meteredTokens: number
  meteredCalls: number
  settledTokens: number
  settledCalls: number
  meterSeq: number | null
  planTitle: string | null
  planStep: string | null
  /** The replay set the step (it was unset). */
  planChanged: boolean
}

const shareKey = (row: Pick<SubagentCostRecord, 'subagentId' | 'source'>): string => `${row.subagentId}\u0000${row.source}`

const byLaunch = (a: [string, SubagentMeter], b: [string, SubagentMeter]): number =>
  a[1].startedAt < b[1].startedAt ? -1 : a[1].startedAt > b[1].startedAt ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0

/**
 * The ledger of a replay, in memory, with the SQL ledger's semantics
 * (`sqliteCostLedger`): only sub-agents recorded for this session meter, a
 * meter advances once per seq, windows are ordered by launch then id, a plan
 * step is set once, a share is kept once.
 */
class ReplayLedger implements CostLedger {
  readonly subagents = new Map<string, SubagentMeter>()
  /** Turn id → reported micros, for turns recorded before the replay or by it. */
  private readonly recorded: Map<string, number | null>
  /** Rows the replay derived, in journal order. */
  readonly turns: TurnCostRecord[] = []
  readonly shares = new Map<string, SubagentCostRecord>()
  private readonly open = new Set<string>()
  private readonly unknown = new Set<string>()

  constructor(recorded: Map<string, number | null>, private readonly lookup: (subagentId: string) => SubagentMeter | null) {
    this.recorded = recorded
  }

  /** A sub-agent's row, looked up once (only sub-agents recorded for this session meter or take a step). */
  private row(subagentId: string): SubagentMeter | undefined {
    const known = this.subagents.get(subagentId)
    if (known || this.unknown.has(subagentId)) return known
    const found = this.lookup(subagentId)
    if (found) this.subagents.set(subagentId, found)
    else this.unknown.add(subagentId)
    return found ?? undefined
  }

  /** Sub-agents unknown so far may have been recorded since: look again. */
  forgetUnknown(): void {
    this.unknown.clear()
  }

  recordedTurn(turnId: string): { reportedMicros: number | null } | undefined {
    return this.recorded.has(turnId) ? { reportedMicros: this.recorded.get(turnId)! } : undefined
  }

  openWindows(): MeteredWindow[] {
    return [...this.open].map((id): [string, SubagentMeter] => [id, this.subagents.get(id)!]).sort(byLaunch)
      .map(([subagentId, meter]) => ({ subagentId, tokens: meter.meteredTokens - meter.settledTokens, calls: meter.meteredCalls - meter.settledCalls }))
  }

  settleWindows(): void {
    for (const id of this.open) {
      const meter = this.subagents.get(id)!
      meter.settledTokens = meter.meteredTokens
      meter.settledCalls = meter.meteredCalls
    }
    this.open.clear()
  }

  insertTurn(row: TurnCostRecord): void {
    this.recorded.set(row.turnId, row.reportedMicros)
    this.turns.push(row)
  }

  insertShare(row: SubagentCostRecord): void {
    const key = shareKey(row)
    if (!this.shares.has(key)) this.shares.set(key, row)
  }

  meter(subagentId: string, tokens: number, seq: number): void {
    const meter = this.row(subagentId)
    if (!meter || (meter.meterSeq !== null && meter.meterSeq >= seq)) return
    meter.meteredTokens += tokens
    meter.meteredCalls += 1
    meter.meterSeq = seq
    this.open.add(subagentId)
  }

  setPlanStep(subagentId: string, step: PlanStepRef): void {
    const meter = this.row(subagentId)
    if (!meter || meter.planStep !== null) return
    meter.planTitle = step.title
    meter.planStep = step.step
    meter.planChanged = true
  }
}

/**
 * Journal seqs read per unit, adapted to what a unit costs (a quarter of the
 * slice budget): a session's events differ a lot in size (sub-agent output vs
 * usage reports), so the span halves after a slow unit and doubles after a fast
 * one, within bounds. A replay unit also stops at {@link REPLAY_ROWS} events.
 */
class AdaptiveSpan {
  constructor(public value: number, private readonly min: number, private readonly max: number) {}

  adapt(tookMs: number, targetMs: number): void {
    if (tookMs > targetMs) this.value = Math.max(this.min, Math.floor(this.value / 2))
    else if (tookMs < targetMs / 4) this.value = Math.min(this.max, this.value * 2)
  }
}

const REPLAY_ROWS = 128
/** Rows written per transaction. */
const WRITE_BATCH = 100
/** A tail this long since the replay began is replayed in slices before the final commit (at most this many events). */
const CATCHUP_MAX = 256
const CATCHUP_SEQS = 2048

type Phase = 'verify' | 'prepare' | 'replay' | 'write' | 'finalize' | 'done'

interface SessionTarget extends SessionRef {
  scope: string
}

/** One session's check and, when turns lack attribution, its rebuild: a state machine run unit by unit. */
class SessionRebuild {
  phase: Phase = 'verify'
  /** Requested by someone (MCP, the cost view): runs before background work. */
  urgent: boolean
  rebuiltTurns = 0
  private checking = false
  private verifyBound = 0
  private verified = 0
  private readonly verifySpan = new AdaptiveSpan(512, 64, 8192)
  private missing = 0
  private recordedAtStart = new Set<string>()
  private journal: SessionJournal | null = null
  /** Cursor when the replay started: later turns may have rows live projection wrote meanwhile (replaced). */
  private cursorAtStart = 0
  private bound = 0
  private replayed = 0
  private readonly replaySpan = new AdaptiveSpan(64, 8, 2048)
  private state: ProjectionState
  private ledger!: ReplayLedger
  private cost!: SessionCostProjection
  private plan: PlanStepTracker = NO_PLAN
  private conversation: ConversationModel | null = null
  private writes: Array<{ rows: number; run: () => void }> = []
  private written = 0
  private readonly turnsWritten = new Set<string>()
  private readonly sharesWritten = new Set<string>()
  private readonly stepsWritten = new Set<string>()

  constructor(readonly target: SessionTarget, urgent: boolean, private readonly service: CostBackfill) {
    this.urgent = urgent
    this.state = initialProjection(target.coreSessionId)
  }

  get key(): string {
    return `${this.target.conversationId}\u0000${this.target.coreSessionId}`
  }

  private get db(): DbInstance {
    return this.service.db
  }

  private cursor(): number | null {
    const row = this.db.prepare('SELECT last_seq FROM agent_session_cursors WHERE conversation_id = ? AND core_session_id = ?')
      .get(this.target.conversationId, this.target.coreSessionId) as { last_seq: number } | undefined
    return row ? row.last_seq : null
  }

  private mark(state: 'done' | 'no-journal' | 'failed', checkedSeq: number, error: string | null = null): void {
    const previous = readBackfillMarker(this.db, this.target.conversationId, this.target.coreSessionId)
    writeBackfillMarker(this.db, { ...this.target, state, checkedSeq, rebuiltTurns: (previous?.rebuiltTurns ?? 0) + this.rebuiltTurns, error })
    this.phase = 'done'
  }

  fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    try { this.mark('failed', 0, message.slice(0, 500)) } catch { this.phase = 'done' }
    this.service.log(`session ${this.target.coreSessionId} of ${this.target.conversationId} not rebuilt: ${message}`)
  }

  /** One unit of work (bounded): the service calls it until the phase is `done`. */
  step(): void {
    switch (this.phase) {
      case 'verify': return this.verifyUnit()
      case 'prepare': return this.prepare()
      case 'replay': return this.replayUnit()
      case 'write': return this.writeUnit()
      case 'finalize': return this.finalize()
      case 'done': return
    }
  }

  /** Do closed turns of the journal lack attribution rows? Read in seq ranges. */
  private verifyUnit(): void {
    if (!this.checking) {
      this.checking = true
      const cursor = this.cursor()
      if (cursor === null) { this.phase = 'done'; return }
      this.verifyBound = cursor
      this.journal = this.service.journal(this.target.scope)
      if (!this.journal) { this.mark('no-journal', 0); return }
      this.recordedAtStart = new Set((this.db.prepare('SELECT turn_id FROM agent_turn_costs WHERE conversation_id = ? AND core_session_id = ?')
        .all(this.target.conversationId, this.target.coreSessionId) as Array<{ turn_id: string }>).map((row) => row.turn_id))
      // A rebuild interrupted after writing some rows (its marker never became `done`) is finished now.
      const marker = readBackfillMarker(this.db, this.target.conversationId, this.target.coreSessionId)
      if (marker?.state !== 'done' && this.db.prepare('SELECT 1 FROM agent_turn_cost_rebuilds WHERE conversation_id = ? AND core_session_id = ? LIMIT 1').get(this.target.conversationId, this.target.coreSessionId)) this.missing += 1
    }
    const upto = Math.min(this.verifyBound, this.verified + this.verifySpan.value)
    const started = this.service.now()
    for (const turn of this.journal!.closedTurns(this.target.coreSessionId, this.verified, upto)) {
      if (!this.recordedAtStart.has(turn.turnId)) this.missing += 1
    }
    this.verified = upto
    this.verifySpan.adapt(this.service.now() - started, this.service.budgetMs / 4)
    if (this.verified < this.verifyBound) return
    if (this.missing === 0) this.mark('done', this.verifyBound)
    else this.phase = 'prepare'
  }

  /** The replay's starting point, read in one unit: the cursor and the turns already recorded. */
  private prepare(): void {
    const { conversationId, coreSessionId } = this.target
    const cursor = this.cursor()
    const conversation = this.db.prepare('SELECT provider, model FROM agent_conversations WHERE id = ?').get(conversationId) as ConversationModel | undefined
    if (cursor === null || !conversation) { this.phase = 'done'; return }
    this.conversation = { provider: conversation.provider, model: conversation.model ?? null }
    this.cursorAtStart = cursor
    this.bound = cursor
    const recorded = new Map((this.db.prepare('SELECT turn_id, reported_micros FROM agent_turn_costs WHERE conversation_id = ? AND core_session_id = ?')
      .all(conversationId, coreSessionId) as Array<{ turn_id: string; reported_micros: number | null }>).map((row) => [row.turn_id, row.reported_micros] as const))
    const lookup = this.db.prepare('SELECT started_at, plan_title, plan_step FROM agent_subagents WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ?')
    // Sub-agent rows are read when the replay first meets them (a long session records thousands, mostly shells that report nothing).
    this.ledger = new ReplayLedger(recorded, (subagentId) => {
      const row = lookup.get(conversationId, subagentId, coreSessionId) as { started_at: string; plan_title: string | null; plan_step: string | null } | undefined
      return row ? freshMeter(row) : null
    })
    this.cost = new SessionCostProjection(this.ledger)
    this.plan = this.service.planSteps(conversationId)
    this.phase = 'replay'
  }

  private replayUnit(): void {
    const upto = Math.min(this.bound, this.replayed + this.replaySpan.value)
    const started = this.service.now()
    const events = this.journal!.events(this.target.coreSessionId, this.replayed, upto, REPLAY_ROWS)
    this.applyEvents(events)
    this.replayed = events.length === REPLAY_ROWS ? events[events.length - 1]!.seq : upto
    this.replaySpan.adapt(this.service.now() - started, this.service.budgetMs / 4)
    if (this.replayed >= this.bound) this.beginWrites()
  }

  private applyEvents(events: Array<{ seq: number; event: SessionEvent }>): void {
    for (const { seq, event } of events) {
      // Only the accounting events are read: the reducer sees them as consecutive (the others change none of their inputs).
      const result = reduceEnvelope({ ...this.state, lastSeq: seq - 1 }, { sessionId: this.target.coreSessionId, seq, event }, { inPlace: true })
      if (result.status !== 'applied') continue
      this.state = result.state
      for (const op of result.ops) this.applyOp(op, seq)
    }
  }

  /** The projector's accounting, op by op (`MissionSessionProjector.apply`). */
  private applyOp(op: ProjectionOp, seq: number): void {
    switch (op.kind) {
      case 'turn.opened':
        this.cost.turnOpened(op.turnId)
        break
      case 'turn.tool':
        this.plan.observe(op.tool)
        this.cost.toolSeen(op.turnId, op.tool.phase)
        break
      case 'turn.closed':
        this.cost.turnClosed(op, seq, this.conversation, this.invocationId(op.turnId, op.origin))
        break
      case 'subagent.upsert':
        if (op.launched) this.cost.subagentLaunched(op.subagent.subagentId, this.plan.step(op.subagent))
        break
      case 'subagent.metered':
        this.cost.subagentMetered(op)
        break
      case 'subagent.billed':
        this.cost.subagentBilled(op)
        break
      case 'session.closed':
        this.cost.sessionClosed()
        break
      default:
        break
    }
  }

  /** Background turns carry their deterministic ledger id; a user turn only when that row exists (a released turn). */
  private invocationId(turnId: string, origin: string): string | null {
    const id = this.service.turnInvocationId(this.target.conversationId, turnId, this.target.coreSessionId)
    if (!id || origin !== 'user') return id
    return this.db.prepare('SELECT 1 FROM agent_invocations WHERE id = ?').get(id) ? id : null
  }

  /**
   * Rows for turns closed before the replay began (each with its shares and its
   * rebuild flag, in one transaction), billed usage and plan steps: idempotent
   * writes, in batches of bounded size.
   */
  private beginWrites(): void {
    const ref = { conversationId: this.target.conversationId, coreSessionId: this.target.coreSessionId }
    const writes: Array<{ rows: number; run: () => void }> = []
    const now = new Date().toISOString()
    const flag = this.db.prepare('INSERT OR IGNORE INTO agent_turn_cost_rebuilds (conversation_id, core_session_id, turn_id, rebuilt_at) VALUES (?, ?, ?, ?)')
    const sharesOf = new Map<string, SubagentCostRecord[]>()
    for (const [key, share] of this.ledger.shares) {
      if (this.sharesWritten.has(key)) continue
      if (share.source.startsWith('billed:')) {
        if (Number(share.source.slice('billed:'.length)) > this.cursorAtStart) continue
        this.sharesWritten.add(key)
        writes.push({ rows: 1, run: () => insertSubagentCostRow(this.db, ref, share) })
        continue
      }
      sharesOf.set(share.source, [...(sharesOf.get(share.source) ?? []), share])
    }
    for (const row of this.ledger.turns) {
      if (row.seq > this.cursorAtStart || this.turnsWritten.has(row.turnId)) continue
      this.turnsWritten.add(row.turnId)
      const shares = sharesOf.get(row.turnId) ?? []
      for (const share of shares) this.sharesWritten.add(shareKey(share))
      writes.push({ rows: 1 + shares.length, run: () => {
        // A row someone else wrote meanwhile (a projection replay) keeps its own shares.
        if (insertTurnCostRow(this.db, ref, row, 'INSERT OR IGNORE') === 0) return
        for (const share of shares) insertSubagentCostRow(this.db, ref, share)
        flag.run(ref.conversationId, ref.coreSessionId, row.turnId, now)
      } })
    }
    const setStep = this.db.prepare('UPDATE agent_subagents SET plan_title = ?, plan_step = ? WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ? AND plan_step IS NULL')
    for (const [subagentId, meter] of this.ledger.subagents) {
      if (!meter.planChanged || this.stepsWritten.has(subagentId)) continue
      this.stepsWritten.add(subagentId)
      writes.push({ rows: 1, run: () => { setStep.run(meter.planTitle, meter.planStep, ref.conversationId, subagentId, ref.coreSessionId) } })
    }
    this.writes = writes
    this.written = 0
    this.phase = 'write'
  }

  private writeUnit(): void {
    let end = this.written, rows = 0
    while (end < this.writes.length && (rows === 0 || rows + this.writes[end]!.rows <= WRITE_BATCH)) rows += this.writes[end++]!.rows
    const batch = this.writes.slice(this.written, end)
    this.db.transaction(() => { for (const write of batch) write.run() })()
    this.written = end
    if (this.written >= this.writes.length) { this.writes = []; this.phase = 'finalize' }
  }

  /**
   * Catch up with what live projection applied meanwhile, then commit in one
   * synchronous transaction: the turns that closed during the rebuild (their
   * rows replaced: live projection derived them from incomplete meters), the
   * remaining shares and steps, the meters and the marker.
   */
  private finalize(): void {
    const cursor = this.cursor()
    if (cursor === null) { this.phase = 'done'; return }
    // The projection was reset and is replaying the journal: check the session again once it has.
    if (cursor < this.cursorAtStart) { this.phase = 'done'; this.service.retryLater(this.target); return }
    if (cursor > this.bound) {
      // Sub-agents live projection recorded since are looked up again.
      this.ledger.forgetUnknown()
      this.bound = cursor
      if (cursor - this.replayed > CATCHUP_SEQS) { this.phase = 'replay'; return }
      const events = this.journal!.events(this.target.coreSessionId, this.replayed, cursor, CATCHUP_MAX + 1)
      if (events.length > CATCHUP_MAX) { this.phase = 'replay'; return }
      this.applyEvents(events)
      this.replayed = cursor
    }
    const { conversationId, coreSessionId } = this.target
    const ref = { conversationId, coreSessionId }
    const now = new Date().toISOString()
    this.db.transaction(() => {
      const flag = this.db.prepare('INSERT OR IGNORE INTO agent_turn_cost_rebuilds (conversation_id, core_session_id, turn_id, rebuilt_at) VALUES (?, ?, ?, ?)')
      const dropShares = this.db.prepare('DELETE FROM agent_subagent_costs WHERE conversation_id = ? AND core_session_id = ? AND source = ?')
      for (const row of this.ledger.turns) {
        if (this.turnsWritten.has(row.turnId)) continue
        this.turnsWritten.add(row.turnId)
        insertTurnCostRow(this.db, ref, row, 'INSERT OR REPLACE')
        dropShares.run(conversationId, coreSessionId, row.turnId)
        flag.run(conversationId, coreSessionId, row.turnId, now)
      }
      for (const [key, share] of this.ledger.shares) {
        if (this.sharesWritten.has(key)) continue
        this.sharesWritten.add(key)
        insertSubagentCostRow(this.db, ref, share)
      }
      const setStep = this.db.prepare('UPDATE agent_subagents SET plan_title = ?, plan_step = ? WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ? AND plan_step IS NULL')
      for (const [subagentId, meter] of this.ledger.subagents) {
        if (!meter.planChanged || this.stepsWritten.has(subagentId)) continue
        this.stepsWritten.add(subagentId)
        setStep.run(meter.planTitle, meter.planStep, conversationId, subagentId, coreSessionId)
      }
      // The meters a replay from the first event leaves (zero for sub-agents that reported nothing).
      const setMeter = this.db.prepare(`UPDATE agent_subagents SET metered_tokens = ?, metered_calls = ?, settled_tokens = ?, settled_calls = ?, meter_seq = ?
        WHERE conversation_id = ? AND subagent_id = ? AND core_session_id = ?`)
      const current = this.db.prepare(`SELECT subagent_id, metered_tokens, metered_calls, settled_tokens, settled_calls, meter_seq FROM agent_subagents
        WHERE conversation_id = ? AND core_session_id = ?`).all(conversationId, coreSessionId) as Array<{ subagent_id: string; metered_tokens: number; metered_calls: number; settled_tokens: number; settled_calls: number; meter_seq: number | null }>
      for (const row of current) {
        const meter = this.ledger.subagents.get(row.subagent_id)
        const next = meter ?? { meteredTokens: 0, meteredCalls: 0, settledTokens: 0, settledCalls: 0, meterSeq: null }
        if (row.metered_tokens === next.meteredTokens && row.metered_calls === next.meteredCalls && row.settled_tokens === next.settledTokens
          && row.settled_calls === next.settledCalls && row.meter_seq === next.meterSeq) continue
        setMeter.run(next.meteredTokens, next.meteredCalls, next.settledTokens, next.settledCalls, next.meterSeq, conversationId, row.subagent_id, coreSessionId)
      }
      this.rebuiltTurns = this.ledger.turns.length
      this.mark('done', this.bound)
    })()
  }
}

function freshMeter(row: { started_at: string; plan_title: string | null; plan_step: string | null }): SubagentMeter {
  return { startedAt: row.started_at, meteredTokens: 0, meteredCalls: 0, settledTokens: 0, settledCalls: 0, meterSeq: null, planTitle: row.plan_title, planStep: row.plan_step, planChanged: false }
}

interface ConversationPass {
  sessions: number
  done: number
  rebuiltTurns: number
  waiters: Array<(final: CostRebuildProgress) => void>
}

/** Event-loop time the rebuild took, slice by slice. */
export interface SliceStats {
  slices: number
  units: number
  totalMs: number
  maxSliceMs: number
  maxUnitMs: number
  /** Slices that held the event loop for more than 20 ms. */
  over20Ms: number
  /** Over the latest slices (at most 1,024). */
  p50SliceMs: number
  p95SliceMs: number
  /** Process CPU time of a slice (wall time minus waiting for a core on a loaded machine). */
  p95SliceCpuMs: number
  maxSliceCpuMs: number
  /** Units and their longest run per phase. */
  phases: Partial<Record<Phase, { units: number; maxMs: number }>>
}

const RECENT_SLICES = 1024

const defaultSchedule = (task: () => void, delayMs: number): (() => void) => {
  const timer = setTimeout(task, delayMs)
  timer.unref?.()
  return () => clearTimeout(timer)
}

/** The rebuild service of one desktop database: a queue of session rebuilds run in slices. */
export class CostBackfill {
  private readonly queue: SessionRebuild[] = []
  private active: SessionRebuild | null = null
  private readonly passes = new Map<string, ConversationPass>()
  private readonly journals = new Map<string, SessionJournal | null>()
  private cancel: (() => void) | null = null
  private scheduledUrgent = false
  private stopped = false
  private readonly recent: number[] = []
  private readonly recentCpu: number[] = []
  private readonly totals = { slices: 0, units: 0, totalMs: 0, maxSliceMs: 0, maxUnitMs: 0, over20Ms: 0 }
  private readonly phases: SliceStats['phases'] = {}

  constructor(readonly db: DbInstance, private deps: CostBackfillDeps = {}) {
    ensureCostBackfillSchema(db)
    registerRebuildProgress(db, (conversationId) => this.progress(conversationId))
  }

  configure(deps: Partial<CostBackfillDeps>): void {
    this.deps = { ...this.deps, ...deps }
  }

  now(): number {
    return this.deps.now ? this.deps.now() : performance.now()
  }

  get budgetMs(): number {
    return this.deps.sliceBudgetMs ?? 6
  }

  log(message: string): void {
    (this.deps.log ?? ((line: string) => console.warn(`[cost-backfill] ${line}`)))(message)
  }

  planSteps(conversationId: string): PlanStepTracker {
    return this.deps.planSteps?.(conversationId) ?? NO_PLAN
  }

  turnInvocationId(conversationId: string, turnId: string, coreSessionId: string): string | null {
    return this.deps.turnInvocationId?.(conversationId, turnId, coreSessionId) ?? null
  }

  /** The scope's journal, opened once per pass (closed when the queue drains). */
  journal(scope: string): SessionJournal | null {
    if (this.journals.has(scope)) return this.journals.get(scope)!
    const file = () => this.deps.journalFile ? this.deps.journalFile(scope) : SCOPE_KEY.test(scope) ? path.join(this.deps.home ?? resolveSpecrailsHome(), '.specrails', 'sessions', scope, 'sessions.sqlite') : null
    const journal = this.deps.openJournal ? this.deps.openJournal(scope) : ((target) => target ? openSessionJournal(target) : null)(file())
    this.journals.set(scope, journal)
    return journal
  }

  /**
   * The background pass: every Core session projected so far that was never
   * checked (or whose check failed), most recently active missions first.
   * Returns how many sessions it queued.
   */
  start(): number {
    const rows = this.db.prepare(`SELECT c.conversation_id, c.core_session_id, c.scope FROM agent_session_cursors c
      JOIN agent_conversations a ON a.id = c.conversation_id
      LEFT JOIN agent_cost_backfill b ON b.conversation_id = c.conversation_id AND b.core_session_id = c.core_session_id
      WHERE c.last_seq > 0 AND (b.conversation_id IS NULL OR b.state = 'failed')
      ORDER BY a.updated_at DESC, c.conversation_id, c.core_session_id`).all() as Array<{ conversation_id: string; core_session_id: string; scope: string }>
    for (const row of rows) this.enqueue({ conversationId: row.conversation_id, coreSessionId: row.core_session_id, scope: row.scope }, false)
    this.kick()
    return rows.length
  }

  /** On demand: check (and rebuild where turns lack attribution) every session of a conversation, before background work. */
  request(conversationId: string): CostRebuildProgress {
    const rows = this.db.prepare('SELECT core_session_id, scope FROM agent_session_cursors WHERE conversation_id = ? AND last_seq > 0 ORDER BY core_session_id')
      .all(conversationId) as Array<{ core_session_id: string; scope: string }>
    for (const row of rows) this.enqueue({ conversationId, coreSessionId: row.core_session_id, scope: row.scope }, true)
    this.kick()
    return this.progress(conversationId) ?? { state: 'idle', sessions: 0, done: 0, rebuiltTurns: 0 }
  }

  /** Slice timings so far (the event loop is held at most one slice at a time). */
  get stats(): SliceStats {
    const quantile = (values: number[], q: number) => {
      const sorted = [...values].sort((a, b) => a - b)
      return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : 0
    }
    return {
      ...this.totals, p50SliceMs: quantile(this.recent, 0.5), p95SliceMs: quantile(this.recent, 0.95),
      p95SliceCpuMs: quantile(this.recentCpu, 0.95), maxSliceCpuMs: Math.max(0, ...this.recentCpu), phases: structuredClone(this.phases),
    }
  }

  /** True while sessions are queued or being rebuilt. */
  get busy(): boolean {
    return this.active !== null || this.queue.length > 0
  }

  /** The conversation's pass while it has sessions queued or running; null otherwise. */
  progress(conversationId: string): CostRebuildProgress | null {
    const pass = this.passes.get(conversationId)
    if (!pass) return null
    const running = this.active?.target.conversationId === conversationId
    return { state: running ? 'running' : 'queued', sessions: pass.sessions, done: pass.done, rebuiltTurns: pass.rebuiltTurns }
  }

  /** Resolves when the conversation's pass is over (`idle`, with its totals), or after `timeoutMs` with its progress so far. */
  whenSettled(conversationId: string, timeoutMs: number): Promise<CostRebuildProgress | null> {
    const pass = this.passes.get(conversationId)
    if (!pass) return Promise.resolve(null)
    return new Promise((resolve) => {
      const done = (final: CostRebuildProgress) => { clearTimeout(timer); resolve(final) }
      const timer = setTimeout(() => {
        pass.waiters = pass.waiters.filter((waiter) => waiter !== done)
        resolve(this.progress(conversationId))
      }, Math.max(0, timeoutMs))
      timer.unref?.()
      pass.waiters.push(done)
    })
  }

  /** A session whose projection was reset while it was rebuilt: checked again after the others. */
  retryLater(target: SessionTarget): void {
    const pass = this.passes.get(target.conversationId)
    if (pass) pass.sessions += 1
    else this.passes.set(target.conversationId, { sessions: 1, done: 0, rebuiltTurns: 0, waiters: [] })
    this.queue.push(new SessionRebuild(target, false, this))
  }

  stop(): void {
    this.stopped = true
    this.cancel?.()
    this.cancel = null
    this.closeJournals()
    registerRebuildProgress(this.db, null)
  }

  private enqueue(target: SessionTarget, urgent: boolean): void {
    const key = `${target.conversationId}\u0000${target.coreSessionId}`
    if (this.active?.key === key) {
      if (urgent) this.active.urgent = true
      return
    }
    const queued = this.queue.findIndex((job) => job.key === key)
    if (queued >= 0) {
      if (!urgent || this.queue[queued]!.urgent) return
      const [job] = this.queue.splice(queued, 1)
      job!.urgent = true
      this.queue.splice(this.firstBackground(), 0, job!)
      return
    }
    const job = new SessionRebuild(target, urgent, this)
    if (urgent) this.queue.splice(this.firstBackground(), 0, job)
    else this.queue.push(job)
    const pass = this.passes.get(target.conversationId) ?? { sessions: 0, done: 0, rebuiltTurns: 0, waiters: [] }
    pass.sessions += 1
    this.passes.set(target.conversationId, pass)
  }

  private firstBackground(): number {
    const index = this.queue.findIndex((job) => !job.urgent)
    return index < 0 ? this.queue.length : index
  }

  private kick(): void {
    if (this.stopped || !this.busy) return
    const urgent = this.queue[0]?.urgent === true || this.active?.urgent === true
    if (this.cancel && (this.scheduledUrgent || !urgent)) return
    // Requested work does not wait out a background pause.
    this.cancel?.()
    this.scheduledUrgent = urgent
    this.cancel = (this.deps.schedule ?? defaultSchedule)(() => this.slice(), urgent ? 0 : (this.deps.backgroundGapMs ?? 40))
  }

  /** One slice: at least one unit, more until the budget is spent, then yield to the event loop. */
  private slice(): void {
    this.cancel = null
    this.scheduledUrgent = false
    if (this.stopped) return
    const started = this.now()
    const cpu = process.cpuUsage()
    const deadline = started + this.budgetMs
    let more: boolean
    do more = this.unit()
    while (more && this.now() < deadline)
    const took = this.now() - started
    this.totals.slices += 1
    this.totals.totalMs += took
    this.totals.maxSliceMs = Math.max(this.totals.maxSliceMs, took)
    if (took > 20) this.totals.over20Ms += 1
    const used = process.cpuUsage(cpu)
    this.recent.push(took)
    this.recentCpu.push((used.user + used.system) / 1000)
    if (this.recent.length > RECENT_SLICES) { this.recent.shift(); this.recentCpu.shift() }
    if (more) this.kick()
    else this.closeJournals()
  }

  private unit(): boolean {
    // Requested work goes first: a background session in progress waits (its state is kept).
    if (this.active && !this.active.urgent && this.queue[0]?.urgent) {
      this.queue.splice(this.firstBackground(), 0, this.active)
      this.active = null
    }
    if (!this.active) this.active = this.queue.shift() ?? null
    const job = this.active
    if (!job) return false
    const phase = job.phase
    const started = this.now()
    try {
      job.step()
    } catch (error) {
      job.fail(error)
    }
    const took = this.now() - started
    this.totals.units += 1
    this.totals.maxUnitMs = Math.max(this.totals.maxUnitMs, took)
    const entry = this.phases[phase] ?? (this.phases[phase] = { units: 0, maxMs: 0 })
    entry.units += 1
    entry.maxMs = Math.max(entry.maxMs, took)
    if (job.phase === 'done') {
      this.active = null
      this.settle(job)
    }
    return this.active !== null || this.queue.length > 0
  }

  private settle(job: SessionRebuild): void {
    const pass = this.passes.get(job.target.conversationId)
    if (!pass) return
    pass.done += 1
    pass.rebuiltTurns += job.rebuiltTurns
    if (pass.done < pass.sessions) return
    this.passes.delete(job.target.conversationId)
    const final: CostRebuildProgress = { state: 'idle', sessions: pass.sessions, done: pass.done, rebuiltTurns: pass.rebuiltTurns }
    for (const waiter of pass.waiters) waiter(final)
  }

  private closeJournals(): void {
    for (const journal of this.journals.values()) {
      try { journal?.close() } catch { /* already closed */ }
    }
    this.journals.clear()
  }
}

const services = new WeakMap<DbInstance, CostBackfill>()

/** The rebuild service of a desktop database (created on first use; `deps` complete or update it). */
export function costBackfillFor(db: DbInstance, deps?: CostBackfillDeps): CostBackfill {
  let service = services.get(db)
  if (!service) {
    service = new CostBackfill(db, deps)
    services.set(db, service)
  } else if (deps) {
    service.configure(deps)
  }
  return service
}

/**
 * Boot: after the startup warm-up, check every session not checked yet and
 * rebuild the attribution its turns lack, in the background. Never throws.
 */
export function startCostBackfill(db: DbInstance, deps: CostBackfillDeps = {}, options: { delayMs?: number } = {}): CostBackfill | null {
  try {
    const service = costBackfillFor(db, deps)
    const timer = setTimeout(() => {
      try {
        const queued = service.start()
        if (queued > 0) console.log(`[cost-backfill] checking ${queued} Core session(s) for missing cost attribution`)
      } catch (error) {
        console.warn('[cost-backfill] not started:', error)
      }
    }, options.delayMs ?? 10_000)
    timer.unref?.()
    return service
  } catch (error) {
    console.warn('[cost-backfill] not available:', error)
    return null
  }
}

export function stopCostBackfill(db: DbInstance): void {
  services.get(db)?.stop()
  services.delete(db)
}
