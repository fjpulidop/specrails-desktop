/**
 * Automatic session renewal at plan-step boundaries (any Core-session surface;
 * enabled for Intent sessions). Desktop decides WHEN a session is renewed and
 * WHAT the handoff carries, because it owns the plan, the cards and the steps;
 * Core measures the context and owns the session lifecycle.
 *
 * 1. Measure: each Core session's context after its last turn (projection and
 *    Intent user turns, `agent_session_cursors.context_json`).
 * 2. Boundary: a plan step moves to completed (`onStepCompleted`, mission-plan.ts).
 * 3. Decide: `decideRenewal` (agent-sessions, pure) → none | pending | renew.
 * 4. Safe point: a pending renewal is re-checked when a turn settles, when the
 *    session goes idle, when a delegated step settles and on every supervisor
 *    pass; it runs only with no live turn, no turn the agent runs on its own,
 *    no queued input and no live sub-agents. Meanwhile the plan reply tells
 *    the agent to write its handoff and end the turn (`pendingNote`).
 *    Delegated steps (server/modules/delegation) are never live work of the
 *    session: Desktop runs them apart, keyed by the Intent, so a renewal never
 *    waits for them and they continue (the handoff lists the open ones).
 * 5. Renew: the mission manager reserves the conversation, posts the
 *    `session-handoff` row (the agent's note plus the plan and the files
 *    changed; a written summary when there is no note) and renews the session:
 *    - Core contract 5.24 (`sessionFreshProvider`): `session.update
 *      { providerSession: 'fresh', freshSeed }` on the SAME Core session; Core
 *      retires the provider process at its own next safe point and prefixes the
 *      seed to the fresh session's first input, whoever starts it. A deferred
 *      request is done at its terminal `session.updated` (`freshOutcome`); a turn
 *      the provider ran meanwhile reaches the fresh session with the next
 *      Desktop turn (nothing lost);
 *    - older Cores: Core's snapshot is checked for live work and the Intent
 *      moves to a new Core session in the SAME worktree and branch.
 *    Then one automatic turn continues the work from the handoff.
 * 6. Resume: a paused Intent resumes from a handoff too (`resumeWith: handoff`,
 *    the default): built without an AI call when it pauses (and when it resumes
 *    without a current one: after a restart, Back to Intent) and seeded instead
 *    of the conversation history (`postResumeHandoff`).
 *
 * Zero-config: nothing to set up; `sessionRenewal` (app, project) only tunes it.
 * In memory: a pending renewal does not survive a restart (Intent sessions do not either).
 */
import { decideRenewal, renewalContextPercent, renewalWaitsOn, type RenewalDecision, type RenewalLiveWork, type RenewalWait } from '../../agent-sessions'
import type { SessionRenewalSettings, SessionRenewalSurface } from '../../../shared/session-renewal-settings'
import type { AgentConversation } from '../../agents/runtime/agent-store'
import type { ContextUsageSnapshot } from './mission-context-usage'
import type { IntentHandoffFacts } from './flow-turn-context'
import type { SessionResumeWith } from '../../../shared/session-renewal-settings'
import type { DbInstance } from '../../../db'
import { findAgentSystemMessages, listAgentMessages, type AgentMessage } from '../../agents/runtime/agent-store'
import { currentMissionPlan, latestMissionPlan, onStepCompleted, type MissionPlan, type PlanStep, type PlanStepCompleted, type PlanStepStatus, type StepHelper } from './mission-plan'
import { SESSION_HANDOFF_KIND, SESSION_SUMMARY_KIND, SessionRenewalError, latestSessionSummaryIndex, parseSessionHandoffRow, writeSessionSummary, type SessionHandoffRow, type SessionSummaryResult, type SessionSummaryRow } from './mission-session-summary'

/** The handoff note the Intent persona keeps current (overlay-owned, never delivered). */
export const HANDOFF_NOTE_PATH = '.specrails/intent-handoff.md'
/** Label of the automatic turn that continues the work in the new session. */
export const SESSION_RENEWAL_TURN_LABEL = 'Continued in a fresh session'

const HANDOFF_MAX_CHARS = 12_000
const NOTE_MAX_CHARS = 8_000
const FILES_LISTED = 40
/** The last exchange a resume handoff carries: the person's message and the agent's reply (its end, where a question sits). */
const LAST_PERSON_CHARS = 1_200
const LAST_AGENT_CHARS = 2_000
const OPEN_QUESTIONS_LISTED = 10

/** The renewable session of a conversation right now. */
export interface RenewalSession {
  surface: SessionRenewalSurface
  coreSessionId: string
  /** The Intent (surface `intent`); null for a plain mission. */
  flowId: string | null
  /** 1 for the first session of the Intent (or the mission), +1 per renewal. */
  generation: number
}

/** The marker row a renewal posts (without its `at` stamp). */
export type SessionSeedRow = Omit<SessionSummaryRow, 'at'> | Omit<SessionHandoffRow, 'at'>

/** What the mission manager needs to carry out a renewal. */
export interface SessionRenewalRequest {
  target: SessionRenewalSurface
  /** `step-boundary`, `forced` or `manual`. */
  reason: string
  /** Builds the marker row once the conversation is reserved. */
  seed: (conversation: AgentConversation, signal: AbortSignal, session: { fromSession: string | null }) => Promise<SessionSeedRow>
}

export interface SessionRenewalResult {
  messageId: string
  row: SessionSummaryRow | SessionHandoffRow
  fromSession: string | null
  toSession: string | null
  /** `fresh-provider`: renewed in place (same Core session, fresh provider session, Core 5.24); `new-session` otherwise. */
  mode?: RenewalMode
  /** In place: false while Core defers the fresh provider session (its terminal `session.updated` settles the renewal). */
  applied?: boolean
}

/** How a session was renewed: a fresh provider session in the same Core session (Core 5.24), or a new Core session. */
export type RenewalMode = 'fresh-provider' | 'new-session'

/** The mission manager's side (AgentChatManager implements it). */
export interface SessionRenewalHost {
  renewalSession(conversationId: string): RenewalSession | null
  /** The measured context of one Core session of the conversation. */
  renewalContext(conversationId: string, coreSessionId: string): ContextUsageSnapshot | null
  renewalLiveWork(conversationId: string, coreSessionId: string): RenewalLiveWork
  renewSessionWithSummary(conversationId: string, request: SessionRenewalRequest): Promise<SessionRenewalResult>
  startAutomaticTurn(conversationId: string, text: string, opts: { turnKey: string; label: string }): Promise<'started' | 'skipped'>
  /** Persist + broadcast a system row once per `dedupeKey` (null when skipped). Never throws. Absent: no resume handoffs. */
  postSystemRow?(conversationId: string, row: Record<string, unknown> & { kind: string }, dedupeKey: string): string | null
}

export interface SessionRenewalDeps {
  db: DbInstance
  host: SessionRenewalHost
  /** Effective settings of the conversation's surface (project override > app value > default). */
  settings: (conversationId: string, surface: SessionRenewalSurface) => SessionRenewalSettings
  /** An Intent's handoff facts: the agent's note and the files changed against its base. */
  handoff?: (conversationId: string, flowId: string) => Promise<IntentHandoffFacts | null>
  /** The mission's plan (default: the live plan, else the latest stored one). */
  plan?: (conversationId: string) => MissionPlan | null
  /** The fallback seed when there is no note (default: a written session summary, one AI turn, no tools). */
  summarize?: (conversation: AgentConversation, signal: AbortSignal, language: string | null) => Promise<SessionSummaryResult>
  /** A summary was billed (spending dashboards refresh). */
  onSpend?: (projectId: string | null) => void
  broadcast: (message: Record<string, unknown>) => void
  now?: () => number
}

interface RenewOptions {
  reason: 'step-boundary' | 'forced' | 'manual'
  continueAfter: boolean
  /** The app language (a summary written as the fallback seed is read by the person). */
  language?: string | null
}

interface PendingRenewal {
  reason: 'threshold' | 'forced'
  coreSessionId: string
  since: string
  waitsOn: RenewalWait[]
  continueAfter: boolean
}

export interface RenewalRecord {
  at: string
  reason: string
  fromSession: string | null
  toSession: string | null
  source: 'note' | 'summary'
  mode: RenewalMode
  /** In place: Core's terminal outcome (`applied` at once, or after a deferral; `superseded`, `dropped`); null while it is pending. */
  outcome: 'applied' | 'superseded' | 'dropped' | null
  /** Core prefixed the seed to the fresh session's first input (`notice.seed`). */
  seed?: { chars: number; at: string }
}

/** How a conversation's Intent starts its next session after a pause (route and MCP `intent_get`). */
export interface ResumeStateView {
  with: SessionResumeWith
  /** The handoff that next session starts from, when one is current (else one is built at resume, or the history is re-read). */
  handoff: { messageId: string; reason: string; at: string; chars: number } | null
}

/** A paused Intent's handoff (`postResumeHandoff`): posted, or why the resumed session re-reads the history instead. */
export type ResumeHandoffOutcome =
  | { status: 'posted'; messageId: string; chars: number }
  | { status: 'skipped'; reason: 'history' | 'current' | 'no-note' | 'unavailable' | 'not-saved' }

export type RenewalOutcome =
  | { status: 'renewed'; fromSession: string | null; toSession: string | null; messageId: string; mode?: RenewalMode; applied?: boolean }
  | { status: 'pending'; waitsOn: RenewalWait[]; since: string }
  | { status: 'none'; reason: string }
  | { status: 'failed'; code: string; error: string }

/** What `intent_get` and the session route show: context, generation and what a pending renewal waits on. */
export interface RenewalStateView {
  surface: SessionRenewalSurface
  coreSessionId: string
  generation: number
  context: { percent: number | null; usedTokens: number | null; windowTokens: number | null; measuredAt: string | null } | null
  settings: SessionRenewalSettings
  pending: { reason: 'threshold' | 'forced'; since: string; waitsOn: RenewalWait[] } | null
  renewing: boolean
  last: RenewalRecord | null
}

/** Pending/renew decisions that mean "the session is busy, keep it pending". */
const BUSY_CODES = new Set(['MISSION_BUSY', 'SESSION_LIVE'])

export class SessionRenewalCoordinator {
  private readonly pending = new Map<string, PendingRenewal>()
  private readonly running = new Map<string, Promise<RenewalOutcome>>()
  /** Renewals in place Core deferred: done only at its terminal `session.updated` (no other renewal meanwhile). */
  private readonly applying = new Map<string, { coreSessionId: string; announce: Record<string, unknown> }>()
  private readonly last = new Map<string, RenewalRecord>()
  /** Renewals in place (fresh provider sessions) per conversation and Intent: the generation counts them (lazy, from the rows). */
  private readonly freshRenewals = new Map<string, number>()
  private readonly unsubscribe: () => void
  private disposed = false

  constructor(private readonly deps: SessionRenewalDeps) {
    this.unsubscribe = onStepCompleted((event) => this.onStepCompleted(event))
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.pending.clear()
    this.applying.clear()
  }

  private context(conversationId: string, coreSessionId: string): ContextUsageSnapshot | null {
    try { return this.deps.host.renewalContext(conversationId, coreSessionId) } catch { return null }
  }

  private plan(conversationId: string): MissionPlan | null {
    if (this.deps.plan) return this.deps.plan(conversationId)
    try { return currentMissionPlan(conversationId) ?? latestMissionPlan(this.deps.db, conversationId) } catch { return null }
  }

  private summarize(conversation: AgentConversation, signal: AbortSignal, language: string | null): Promise<SessionSummaryResult> {
    if (this.deps.summarize) return this.deps.summarize(conversation, signal, language)
    return writeSessionSummary({ desktopDb: this.deps.db, ...(this.deps.onSpend ? { onRecorded: this.deps.onSpend } : {}) }, conversation, signal, language)
  }

  private nowIso(): string {
    return new Date(this.deps.now?.() ?? Date.now()).toISOString()
  }

  /**
   * The session's generation: the host's (one per Core session of the Intent)
   * plus the renewals done in place (fresh provider sessions keep the Core
   * session id), counted once from the persisted rows. Never throws.
   */
  private generationOf(conversationId: string, session: RenewalSession): number {
    if (session.surface !== 'intent' || !session.flowId) return session.generation
    const key = `${conversationId}\u0000${session.flowId}`
    let fresh = this.freshRenewals.get(key)
    if (fresh === undefined) {
      try { fresh = countFreshRenewals(this.deps.db, conversationId, session.flowId) } catch { fresh = 0 }
      this.freshRenewals.set(key, fresh)
    }
    return session.generation + fresh
  }

  /** `resumeWith` of a conversation's Intent (default `handoff`). Never throws. */
  resumeWith(conversationId: string): SessionResumeWith {
    try { return this.deps.settings(conversationId, 'intent').resumeWith === 'history' ? 'history' : 'handoff' } catch { return 'handoff' }
  }

  /** Conversations with a pending renewal (the supervisor re-checks them). */
  pendingIds(): string[] {
    return [...this.pending.keys()]
  }

  isPending(conversationId: string): boolean {
    return this.pending.has(conversationId)
  }

  /** A plan step moved to completed: a boundary. Synchronous decision (the plan reply reads it). */
  onStepCompleted(event: Pick<PlanStepCompleted, 'conversationId'>): void {
    this.evaluate(event.conversationId, 'step-boundary')
  }

  /**
   * Live work settled (`turn-settled`, `idle`, `step-settled` for a delegated
   * step, `supervisor`): run a pending renewal if the session is safe now.
   */
  recheck(conversationId: string, _why: 'turn-settled' | 'idle' | 'step-settled' | 'supervisor' = 'turn-settled'): void {
    if (!this.pending.has(conversationId)) return
    this.evaluate(conversationId, 'recheck')
  }

  /**
   * Renew now (the person or an MCP client asked): at once when safe,
   * otherwise pending until it is. `continueAfter` starts the automatic turn.
   */
  async force(conversationId: string, options: { continueAfter?: boolean } = {}): Promise<RenewalOutcome> {
    const running = this.running.get(conversationId)
    if (running) return running
    if (this.isApplying(conversationId)) return { status: 'none', reason: 'renewal-applying' }
    const decision = this.evaluate(conversationId, 'force', { continueAfter: options.continueAfter ?? true, deferRenew: false })
    if (!decision) return { status: 'none', reason: 'no-session' }
    if (decision.kind === 'renew') return this.renew(conversationId, { reason: 'forced', continueAfter: options.continueAfter ?? true })
    if (decision.kind === 'pending') {
      const pending = this.pending.get(conversationId)!
      return { status: 'pending', waitsOn: pending.waitsOn, since: pending.since }
    }
    return { status: 'none', reason: decision.reason }
  }

  /** The agent-facing line while a renewal is pending (the plan reply carries it), or null. */
  pendingNote(conversationId: string): string | null {
    const pending = this.pending.get(conversationId)
    if (!pending) return null
    const session = this.deps.host.renewalSession(conversationId)
    if (!session || session.coreSessionId !== pending.coreSessionId) return null
    const percent = renewalContextPercent(this.context(conversationId, session.coreSessionId))
    const why = pending.reason === 'forced' ? 'as requested' : `at this step boundary${percent !== null ? ` (context ${percent}%)` : ''}`
    return session.surface === 'intent'
      ? `Specrails continues this Intent in a fresh session ${why}: update ${HANDOFF_NOTE_PATH} now (plan state, decisions, files touched, open questions, next step) and end your turn; do not start the next step.`
      : `Specrails continues this mission in a fresh session ${why}: finish this step's reply and end your turn.`
  }

  /** Context, generation and the pending renewal of a conversation's session (null: nothing renewable). */
  state(conversationId: string): RenewalStateView | null {
    const session = this.deps.host.renewalSession(conversationId)
    if (!session) return null
    const context = this.context(conversationId, session.coreSessionId)
    const pending = this.pending.get(conversationId)
    const live = this.deps.host.renewalLiveWork(conversationId, session.coreSessionId)
    return {
      surface: session.surface,
      coreSessionId: session.coreSessionId,
      generation: this.generationOf(conversationId, session),
      context: context ? { percent: context.percent, usedTokens: context.usedTokens, windowTokens: context.windowTokens, measuredAt: context.measuredAt || null } : null,
      settings: this.deps.settings(conversationId, session.surface),
      pending: pending && pending.coreSessionId === session.coreSessionId ? { reason: pending.reason, since: pending.since, waitsOn: renewalWaitsOn(live) } : null,
      renewing: this.running.has(conversationId) || this.isApplying(conversationId),
      last: this.last.get(conversationId) ?? null,
    }
  }

  /** Decide and apply. Returns the decision (null: no renewable session). Never throws. */
  private evaluate(conversationId: string, trigger: 'step-boundary' | 'recheck' | 'force', options: { continueAfter?: boolean; deferRenew?: boolean } = {}): RenewalDecision | null {
    if (this.disposed) return null
    try {
      if (this.running.has(conversationId) || this.isApplying(conversationId)) return null
      const session = this.deps.host.renewalSession(conversationId)
      if (!session) { this.drop(conversationId, null, 'no-session'); return null }
      let pending = this.pending.get(conversationId) ?? null
      // A pending renewal belongs to the session it was requested for (the Intent ended or renewed otherwise).
      if (pending && pending.coreSessionId !== session.coreSessionId) { this.drop(conversationId, session, 'session-changed'); pending = null }
      const live = this.deps.host.renewalLiveWork(conversationId, session.coreSessionId)
      const decision = decideRenewal({
        settings: this.deps.settings(conversationId, session.surface),
        context: this.context(conversationId, session.coreSessionId),
        trigger,
        pending: pending?.reason ?? null,
        live,
      })
      const continueAfter = options.continueAfter ?? pending?.continueAfter ?? true
      if (decision.kind === 'none') {
        if (pending) this.drop(conversationId, session, decision.reason)
        return decision
      }
      if (decision.kind === 'pending') {
        const changed = !pending || pending.waitsOn.join() !== decision.waitsOn.join() || pending.reason !== decision.reason
        const next: PendingRenewal = { reason: decision.reason, coreSessionId: session.coreSessionId, since: pending?.since ?? this.nowIso(), waitsOn: decision.waitsOn, continueAfter }
        this.pending.set(conversationId, next)
        if (changed) this.announce(conversationId, session, { phase: 'pending', reason: next.reason, waitsOn: next.waitsOn, since: next.since })
        return decision
      }
      // renew: never inside the caller's stack (a plan published from a projection transaction).
      this.pending.set(conversationId, { reason: decision.reason, coreSessionId: session.coreSessionId, since: pending?.since ?? this.nowIso(), waitsOn: [], continueAfter })
      if (options.deferRenew !== false) setImmediate(() => { void this.renew(conversationId, { reason: decision.reason === 'forced' ? 'forced' : 'step-boundary', continueAfter }) })
      return decision
    } catch (error) {
      console.warn(`[session-renewal] decision failed (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private drop(conversationId: string, session: RenewalSession | null, why: string): void {
    const pending = this.pending.get(conversationId)
    if (!pending) return
    this.pending.delete(conversationId)
    this.deps.broadcast({ type: 'agent_session_renewal', conversationId, phase: 'cancelled', why, coreSessionId: pending.coreSessionId, ...(session ? { surface: session.surface } : {}), timestamp: this.nowIso() })
  }

  private announce(conversationId: string, session: RenewalSession, detail: Record<string, unknown>): void {
    const context = this.context(conversationId, session.coreSessionId)
    this.deps.broadcast({
      type: 'agent_session_renewal', conversationId, surface: session.surface, coreSessionId: session.coreSessionId, generation: this.generationOf(conversationId, session),
      contextPercent: renewalContextPercent(context), ...detail, timestamp: this.nowIso(),
    })
  }

  /**
   * Carry out the renewal now, without waiting for a safe point (the manager
   * still refuses a busy conversation and live Core work). Idempotent per
   * conversation while it runs. `manual` is the person's "Start fresh".
   */
  renew(conversationId: string, options: RenewOptions): Promise<RenewalOutcome> {
    const running = this.running.get(conversationId)
    if (running) return running
    const work = this.doRenew(conversationId, options).finally(() => { this.running.delete(conversationId) })
    this.running.set(conversationId, work)
    return work
  }

  private async doRenew(conversationId: string, options: RenewOptions): Promise<RenewalOutcome> {
    if (this.disposed) return { status: 'none', reason: 'disposed' }
    const session = this.deps.host.renewalSession(conversationId)
    if (!session) { this.pending.delete(conversationId); return { status: 'none', reason: 'no-session' } }
    const context = this.context(conversationId, session.coreSessionId)
    const contextPercent = renewalContextPercent(context)
    let source: 'note' | 'summary' = 'summary'
    // Read before the renewal posts its row (the in-place count comes from the rows).
    const generationBefore = this.generationOf(conversationId, session)
    this.announce(conversationId, session, { phase: 'renewing', reason: options.reason })
    try {
      const result = await this.deps.host.renewSessionWithSummary(conversationId, {
        target: session.surface,
        reason: options.reason,
        seed: async (conversation, signal, { fromSession }) => {
          const seed = await this.buildSeed(conversation, signal, session, { reason: options.reason, fromSession, contextPercent, language: options.language ?? null })
          if (seed.kind === SESSION_HANDOFF_KIND) source = seed.source
          return seed
        },
      })
      this.pending.delete(conversationId)
      const mode: RenewalMode = result.mode ?? 'new-session'
      const generation = generationBefore + 1
      // In place, the host's generation (its Core sessions) does not move: count it here.
      if (mode === 'fresh-provider' && session.flowId) this.freshRenewals.set(`${conversationId}\u0000${session.flowId}`, generation - session.generation)
      // Core deferred the fresh provider session: the renewal is done at its terminal outcome (`freshOutcome`).
      const deferred = mode === 'fresh-provider' && result.applied === false
      const record: RenewalRecord = { at: this.nowIso(), reason: options.reason, fromSession: result.fromSession, toSession: result.toSession, source, mode, outcome: mode === 'fresh-provider' ? (deferred ? null : 'applied') : null }
      this.last.set(conversationId, record)
      const renewed = {
        type: 'agent_session_renewal', conversationId, surface: session.surface, coreSessionId: result.toSession ?? session.coreSessionId, generation,
        contextPercent, phase: 'renewed', reason: options.reason, fromSession: result.fromSession, toSession: result.toSession, messageId: result.messageId, source, mode,
      }
      if (deferred) this.applying.set(conversationId, { coreSessionId: result.toSession ?? session.coreSessionId, announce: renewed })
      else this.deps.broadcast({ ...renewed, timestamp: this.nowIso() })
      console.log(`[session-renewal] ${conversationId}: ${result.fromSession ?? '?'} → ${result.toSession ?? '?'} (${options.reason}, ${mode}${deferred ? ', Core applies it at its safe point' : ''}, context ${contextPercent ?? '?'}%, ${source})`)
      if (options.continueAfter) {
        const next = nextStepOf(this.plan(conversationId))
        await this.deps.host.startAutomaticTurn(conversationId, continuationText(session.surface, { next, contextPercent, reason: options.reason }), {
          // In place the Core session id stays: the marker row keys the turn (once per renewal).
          turnKey: `session-renewal:${mode === 'fresh-provider' ? result.messageId : result.toSession ?? result.messageId}`,
          label: SESSION_RENEWAL_TURN_LABEL,
        })
      }
      return { status: 'renewed', fromSession: result.fromSession, toSession: result.toSession, messageId: result.messageId, mode, ...(mode === 'fresh-provider' ? { applied: !deferred } : {}) }
    } catch (error) {
      if (error instanceof SessionRenewalError && BUSY_CODES.has(error.code) && options.reason !== 'manual') {
        // Work started meanwhile (the agent's own turn, Core still busy): keep it pending; the next re-check runs it.
        const live = this.deps.host.renewalLiveWork(conversationId, session.coreSessionId)
        const waitsOn = renewalWaitsOn(live)
        const since = this.pending.get(conversationId)?.since ?? this.nowIso()
        this.pending.set(conversationId, { reason: options.reason === 'forced' ? 'forced' : 'threshold', coreSessionId: session.coreSessionId, since, waitsOn: waitsOn.length ? waitsOn : ['background-turn'], continueAfter: options.continueAfter })
        this.announce(conversationId, session, { phase: 'pending', reason: options.reason, waitsOn: waitsOn.length ? waitsOn : ['background-turn'], since })
        return { status: 'pending', waitsOn: waitsOn.length ? waitsOn : ['background-turn'], since }
      }
      this.pending.delete(conversationId)
      // Anything else failed while writing the seed (the summary's provider): the route answers 502.
      const code = error instanceof SessionRenewalError ? error.code : 'SESSION_SUMMARY_FAILED'
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[session-renewal] ${conversationId}: renewal failed (${code}): ${message}`)
      this.announce(conversationId, session, { phase: 'failed', reason: options.reason, code })
      return { status: 'failed', code, error: message }
    }
  }

  /** A renewal in place Core deferred is still waiting for its terminal outcome (dropped when the session changed). */
  private isApplying(conversationId: string): boolean {
    const applying = this.applying.get(conversationId)
    if (!applying) return false
    let session: RenewalSession | null = null
    try { session = this.deps.host.renewalSession(conversationId) } catch { session = null }
    if (session?.coreSessionId === applying.coreSessionId) return true
    this.applying.delete(conversationId)
    return false
  }

  /**
   * Core's terminal outcome of a fresh provider session request (`session.updated`
   * applied / superseded / dropped, Core contract 5.24). A deferred renewal is done
   * here: `applied` or `superseded` (nothing was left to drop) announce it renewed,
   * `dropped` (the session closed first) failed. Never throws.
   */
  freshOutcome(conversationId: string, coreSessionId: string, outcome: 'applied' | 'superseded' | 'dropped'): void {
    const last = this.last.get(conversationId)
    if (last?.mode === 'fresh-provider' && last.toSession === coreSessionId && last.outcome === null) this.last.set(conversationId, { ...last, outcome })
    const applying = this.applying.get(conversationId)
    if (!applying || applying.coreSessionId !== coreSessionId) return
    this.applying.delete(conversationId)
    if (outcome === 'dropped') {
      this.deps.broadcast({ ...applying.announce, phase: 'failed', code: 'FRESH_SESSION_DROPPED', timestamp: this.nowIso() })
      console.warn(`[session-renewal] ${conversationId}: Core dropped the fresh provider session of ${coreSessionId}`)
      return
    }
    this.deps.broadcast({ ...applying.announce, outcome, timestamp: this.nowIso() })
  }

  /** Core prefixed the fresh session's seed to an input (`notice.seed`): recorded on the last renewal (diagnostics). Never throws. */
  seedDelivered(conversationId: string, coreSessionId: string, seed: { chars: number; at: string }): void {
    const last = this.last.get(conversationId)
    if (last?.mode === 'fresh-provider' && last.toSession === coreSessionId && !last.seed) this.last.set(conversationId, { ...last, seed: { chars: seed.chars, at: seed.at } })
  }

  /** How the conversation's Intent starts its next session (the setting and the current handoff, if any). Never throws. */
  resumeState(conversationId: string): ResumeStateView {
    const resumeWith = this.resumeWith(conversationId)
    if (resumeWith === 'history') return { with: resumeWith, handoff: null }
    try {
      const messages = listAgentMessages(this.deps.db, conversationId)
      if (!handoffIsCurrent(messages)) return { with: resumeWith, handoff: null }
      const message = messages[latestSessionSummaryIndex(messages, { handoff: true })]
      const row = message ? parseSessionHandoffRow(message.content) : null
      return { with: resumeWith, handoff: row && message ? { messageId: message.id, reason: row.reason, at: row.at, chars: row.handoff.length } : null }
    } catch {
      return { with: resumeWith, handoff: null }
    }
  }

  /**
   * The handoff a paused Intent resumes from (`resumeWith: handoff`, the
   * default). Built without an AI call from the plan, the files changed (git
   * status + diffstat against the base), the agent's handoff note, the open
   * questions (the spec's unanswered ones and a decision the person has not
   * answered yet) and the last exchange, and posted as a `session-handoff` row:
   * reason `pause` when the Intent pauses, `resume` when it resumes with no
   * current handoff (after a restart, Back to Intent, or mission turns while it
   * was paused). The resumed session is seeded with it instead of the history.
   *
   * Skipped, and the resumed session re-reads the history as before, with
   * `resumeWith: history`, when the agent never wrote its note, when the newest
   * handoff still covers the conversation, or when anything fails. Never throws.
   */
  async postResumeHandoff(conversationId: string, input: { flowId: string; coreSessionId: string | null; when: 'pause' | 'resume' }): Promise<ResumeHandoffOutcome> {
    if (this.disposed || !this.deps.host.postSystemRow) return { status: 'skipped', reason: 'unavailable' }
    try {
      if (this.resumeWith(conversationId) === 'history') return { status: 'skipped', reason: 'history' }
      const messages = listAgentMessages(this.deps.db, conversationId)
      if (handoffIsCurrent(messages)) return { status: 'skipped', reason: 'current' }
      const facts = this.deps.handoff ? await this.deps.handoff(conversationId, input.flowId).catch(() => null) : null
      const note = handoffNoteContent(facts?.note ?? null)
      if (!note) return { status: 'skipped', reason: 'no-note' }
      const handoff = composeHandoff({
        plan: this.plan(conversationId),
        facts,
        note,
        openQuestions: openQuestionsOf(facts, messages),
        lastExchange: lastExchangeOf(messages),
      })
      const coversThrough = messages.at(-1)?.id ?? null
      const row: Omit<SessionHandoffRow, 'at'> & { at: string } = {
        kind: SESSION_HANDOFF_KIND, handoff, source: 'note', surface: 'intent', reason: input.when,
        fromSession: input.coreSessionId, toSession: null,
        contextPercent: input.coreSessionId ? renewalContextPercent(this.context(conversationId, input.coreSessionId)) : null,
        coversThrough,
        at: this.nowIso(),
      }
      // One per closed session (pause), one per conversation point (resume).
      const dedupeKey = input.when === 'pause' && input.coreSessionId
        ? `${SESSION_HANDOFF_KIND}:pause:${input.coreSessionId}`
        : `${SESSION_HANDOFF_KIND}:${input.when}:${input.flowId}:${coversThrough ?? 'empty'}`
      const messageId = this.deps.host.postSystemRow(conversationId, { ...row }, dedupeKey)
      if (!messageId) return { status: 'skipped', reason: 'not-saved' }
      console.log(`[session-renewal] ${conversationId}: ${input.when} handoff for Intent ${input.flowId} (${handoff.length} chars)`)
      return { status: 'posted', messageId, chars: handoff.length }
    } catch (error) {
      console.warn(`[session-renewal] ${input.when} handoff not posted (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
      return { status: 'skipped', reason: 'unavailable' }
    }
  }

  /** The marker row: an Intent's handoff (the note, else a summary), a mission's summary. */
  private async buildSeed(conversation: AgentConversation, signal: AbortSignal, session: RenewalSession, meta: { reason: string; fromSession: string | null; contextPercent: number | null; language: string | null }): Promise<SessionSeedRow> {
    if (session.surface === 'mission') {
      const summary = await this.summarize(conversation, signal, meta.language)
      return { kind: SESSION_SUMMARY_KIND, ...summary }
    }
    const facts = session.flowId && this.deps.handoff
      ? await this.deps.handoff(conversation.id, session.flowId).catch(() => null)
      : null
    const note = handoffNoteContent(facts?.note ?? null)
    const plan = this.plan(conversation.id)
    if (note) {
      return { kind: SESSION_HANDOFF_KIND, handoff: composeHandoff({ plan, facts, note }), source: 'note', surface: session.surface, reason: meta.reason, fromSession: meta.fromSession, toSession: null, contextPercent: meta.contextPercent }
    }
    const summary = await this.summarize(conversation, signal, meta.language)
    return { kind: SESSION_HANDOFF_KIND, handoff: composeHandoff({ plan, facts, summary: summary.summary }), source: 'summary', surface: session.surface, reason: meta.reason, fromSession: meta.fromSession, toSession: null, contextPercent: meta.contextPercent }
  }
}

/**
 * The agent's handoff note without the empty seed: null when it holds only
 * headings, HTML comments and blank lines (the agent never wrote it).
 */
export function handoffNoteContent(note: string | null): string | null {
  if (!note) return null
  const meaningful = note
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => line.trim() && !/^\s{0,3}#{1,6}\s/.test(line))
  return meaningful.length ? note.trim() : null
}

/** A plan step as a handoff reads it: plan v2 (stable id, effective status) with its helpers when the plan carries them. */
export type HandoffPlanStep = PlanStep & { helpers?: ReadonlyArray<StepHelper> }
export interface HandoffPlan { title: string | null; steps: ReadonlyArray<HandoffPlanStep> }

/** Plan marks in a handoff: done, in progress, helpers finished (verify it), blocked, pending. */
export const HANDOFF_PLAN_MARKS: Readonly<Record<PlanStepStatus, string>> = Object.freeze({ completed: 'x', in_progress: '>', review: '~', blocked: '!', pending: ' ' })
const PLAN_MARKS_LEGEND = 'Marks: [x] done, [>] in progress, [~] its helpers finished (verify it), [!] blocked, [ ] pending. A helper\'s description starts with [<step id>].'

/** The step to continue with: one in progress first, then one whose helpers finished (verify it), then the first pending; null when none. */
export function nextStepOf(plan: HandoffPlan | null): string | null {
  if (!plan) return null
  return (plan.steps.find((step) => step.status === 'in_progress') ?? plan.steps.find((step) => step.status === 'review') ?? plan.steps.find((step) => step.status === 'pending'))?.content ?? null
}

const stepRef = (step: HandoffPlanStep) => `"${step.content}"${step.id ? ` (id: ${step.id})` : ''}`

function helperText(helper: StepHelper): string {
  const who = helper.kind === 'step' ? `delegated step${helper.ref ? ` ${helper.ref}` : ''}` : 'sub-agent'
  return `${who} "${helper.label}" ${helper.state}`
}

/** One plan step (and its helpers, when any) as handoff lines. */
function planStepLines(step: HandoffPlanStep): string[] {
  const lines = [`- [${HANDOFF_PLAN_MARKS[step.status] ?? ' '}] ${step.content}${step.id ? ` (id: ${step.id})` : ''}`]
  if (step.helpers?.length) lines.push(`  helpers: ${step.helpers.map(helperText).join('; ')}`)
  return lines
}

/** The Next step section: the step to continue with, then the other steps in progress, to verify or blocked. */
function nextStepSection(plan: HandoffPlan | null): string {
  const steps = plan?.steps ?? []
  const next = nextStepOf(plan)
  const nextStep = next === null ? null : steps.find((step) => step.content === next) ?? null
  const others = (status: PlanStepStatus) => steps.filter((step) => step.status === status && step !== nextStep)
  const blocked = others('blocked')
  const lead = next ?? (!steps.length ? 'See the note below.'
    : blocked.length && blocked.length === steps.filter((step) => step.status !== 'completed').length ? 'Every open step is blocked: resolve what blocks it, or ask the person.'
      : 'Every plan step is completed: check the result with the person.')
  return ['## Next step', lead,
    ...(others('in_progress').length ? [`Also in progress (in parallel): ${others('in_progress').map(stepRef).join('; ')}`] : []),
    ...(others('review').length ? [`Helpers finished, verify: ${others('review').map(stepRef).join('; ')}`] : []),
    ...(blocked.length ? [`Blocked: ${blocked.map(stepRef).join('; ')}`] : []),
  ].join('\n')
}

const STATUS_MARK: Record<string, string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', untracked: '?' }

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…[truncated]` : text
}

/**
 * The handoff a renewed session starts from (markdown, bounded): the plan with
 * each step's status and the next step (Specrails' own record), the files
 * changed against the Intent's base (git status + diffstat) and the agent's
 * note (decisions, open questions), or a written summary when there is none.
 */
export function composeHandoff(input: { plan: HandoffPlan | null; facts: IntentHandoffFacts | null; note?: string; summary?: string; openQuestions?: readonly string[]; lastExchange?: LastExchange | null }): string {
  const parts: string[] = []
  const plan = input.plan
  if (plan?.steps.length) {
    parts.push(['## Plan', ...(plan.title ? [plan.title] : []), PLAN_MARKS_LEGEND, ...plan.steps.flatMap(planStepLines)].join('\n'))
  }
  parts.push(nextStepSection(plan))
  const facts = input.facts
  if (facts) {
    const where = [facts.branch ? `branch ${facts.branch}` : null, facts.baseSha ? `vs base ${facts.baseSha.slice(0, 10)}` : null].filter(Boolean).join(', ')
    const lines = facts.files.slice(0, FILES_LISTED).map((file) => {
      const stat = file.additions === null && file.deletions === null ? '' : ` (+${file.additions ?? 0} -${file.deletions ?? 0})`
      return `${STATUS_MARK[file.status] ?? 'M'} ${file.path}${stat}`
    })
    const more = facts.files.length > FILES_LISTED ? [`… and ${facts.files.length - FILES_LISTED} more`] : []
    const totals = `${facts.totals.files} files, +${facts.totals.additions} -${facts.totals.deletions}`
    parts.push([`## Files changed${where ? ` (${where})` : ''}: ${totals}`, ...(lines.length ? lines : ['No file differs from the base yet.']), ...more].join('\n'))
  }
  // Delegated steps are Desktop's runs, not the session's: they keep running across the renewal.
  const steps = facts?.delegatedSteps ?? []
  if (steps.length) {
    parts.push(['## Delegated steps still open (Specrails runs them apart; they continue in this session)',
      ...steps.slice(0, 20).map((step) => `- ${step.ref} "${step.step}": ${step.state.replace('_', ' ')}`),
      'Wait on them with specrails_wait (refs above); read one with specrails_mission step_get.'].join('\n'))
  }
  if (input.note) parts.push(`## Handoff note (the agent's own: decisions, files touched, open questions)\n${clip(input.note, NOTE_MAX_CHARS)}`)
  else if (input.summary) parts.push(`## Summary (no handoff note was written)\n${clip(input.summary, NOTE_MAX_CHARS)}`)
  const questions = (input.openQuestions ?? []).filter((question) => question.trim())
  if (questions.length) parts.push(['## Open questions', ...questions.slice(0, OPEN_QUESTIONS_LISTED).map((question) => `- ${oneLine(question, 300)}`)].join('\n'))
  const exchange = input.lastExchange
  if (exchange && (exchange.person || exchange.agent)) {
    parts.push([
      '## Last exchange',
      ...(exchange.person ? [`The person: ${quoteBlock(clip(exchange.person, LAST_PERSON_CHARS))}`] : []),
      ...(exchange.agent ? [`You (the end of your last reply${exchange.pendingDecision ? '; the person has not answered its question yet' : ''}): ${quoteBlock(tail(exchange.agent, LAST_AGENT_CHARS))}`] : []),
    ].join('\n'))
  }
  return clip(parts.join('\n\n'), HANDOFF_MAX_CHARS)
}

/** The person's last message and the agent's last reply after it (a resume handoff). */
export interface LastExchange {
  person: string | null
  agent: string | null
  /** The agent's last reply ends with a decision (`options` block) the person has not answered. */
  pendingDecision: boolean
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** The end of a text (where a reply's question and its options sit). */
function tail(text: string, max: number): string {
  return text.length > max ? `…[earlier part omitted]\n${text.slice(text.length - max)}` : text
}

function quoteBlock(text: string): string {
  return `\n${text.trim().split('\n').map((line) => `> ${line}`).join('\n')}`
}

/** True when a reply ends with a fenced ```options block (a decision for the person). */
export function endsWithDecision(text: string): boolean {
  return /```options[^\S\n]*\n[\s\S]*?\n[^\S\n]*```\s*$/.test(text)
}

/** Conversation messages (user and agent turns), skipping app rows and input that never ran. */
function exchangeMessages(messages: readonly AgentMessage[]): AgentMessage[] {
  return messages.filter((message) => (message.role === 'user' || message.role === 'assistant') && message.delivery_status !== 'cancelled' && message.delivery_status !== 'interrupted')
}

/** The person's last message and the agent's reply after it (or the agent's last reply alone). */
export function lastExchangeOf(messages: readonly AgentMessage[]): LastExchange | null {
  const turns = exchangeMessages(messages)
  if (!turns.length) return null
  const lastAgent = [...turns].reverse().find((message) => message.role === 'assistant' && message.content.trim()) ?? null
  const lastPerson = [...turns].reverse().find((message) => message.role === 'user' && message.content.trim()) ?? null
  const agentAfterPerson = lastAgent && (!lastPerson || turns.indexOf(lastAgent) > turns.indexOf(lastPerson)) ? lastAgent : null
  return {
    person: lastPerson?.content.trim() ?? null,
    agent: agentAfterPerson?.content.trim() ?? null,
    pendingDecision: !!agentAfterPerson && endsWithDecision(agentAfterPerson.content.trim()),
  }
}

/** The spec's unanswered open questions (from the Intent's facts) and the decision the person has not answered. */
function openQuestionsOf(facts: IntentHandoffFacts | null, messages: readonly AgentMessage[]): string[] {
  const questions = [...(facts?.openQuestions ?? [])]
  const exchange = lastExchangeOf(messages)
  if (exchange?.pendingDecision) questions.push('The person has not answered your last question yet (its options are in the last exchange below): ask it again before acting on it.')
  return questions
}

/**
 * The newest handoff (or summary) still covers the conversation: no person or
 * agent message came after it (app rows do not count). A resumed session then
 * starts from it as it is.
 */
export function handoffIsCurrent(messages: readonly AgentMessage[]): boolean {
  const index = latestSessionSummaryIndex(messages, { handoff: true })
  if (index < 0) return false
  return exchangeMessages(messages.slice(index + 1)).length === 0
}

/** Renewals done in place (fresh provider sessions) of one Intent, from its persisted handoff rows. */
export function countFreshRenewals(db: DbInstance, conversationId: string, flowId: string): number {
  const prefix = `flow:${flowId}`
  return findAgentSystemMessages(db, conversationId, (content) => content.includes('"providerSession":"fresh"'))
    .map((message) => parseSessionHandoffRow(message.content))
    .filter((row) => row?.providerSession === 'fresh' && !!row.fromSession && (row.fromSession === prefix || row.fromSession.startsWith(`${prefix}:`)))
    .length
}

/** The automatic turn that continues the work in the new session. */
export function continuationText(surface: SessionRenewalSurface, input: { next: string | null; contextPercent: number | null; reason: string }): string {
  const why = input.reason === 'forced'
    ? 'as requested'
    : `at a plan-step boundary${input.contextPercent !== null ? ` (the previous session's context was ${input.contextPercent}% full)` : ''}`
  const next = input.next ? `the next step: "${input.next}"` : 'the next step of the plan'
  return surface === 'intent'
    ? `Specrails continued this Intent in a fresh agent session ${why}. Start from the handoff above (and ${HANDOFF_NOTE_PATH}), check the worktree's current state, then continue with ${next}. Keep the plan and the handoff note current; ask the person only when that step needs them.`
    : `Specrails continued this mission in a fresh session ${why}. Start from the summary above, verify the current state, then continue with ${next}.`
}
