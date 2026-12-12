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
 * 5. Renew: the mission manager reserves the conversation, checks Core's own
 *    snapshot for live work, posts the `session-handoff` row (the agent's note
 *    plus the plan and the files changed; a written summary when there is no
 *    note) and moves the Intent to a new Core session in the SAME worktree and
 *    branch; then one automatic turn continues the work from the handoff.
 *
 * Zero-config: nothing to set up; `sessionRenewal` (app, project) only tunes it.
 * In memory: a pending renewal does not survive a restart (Intent sessions do not either).
 */
import { decideRenewal, renewalContextPercent, renewalWaitsOn, type RenewalDecision, type RenewalLiveWork, type RenewalWait } from '../../agent-sessions'
import type { SessionRenewalSettings, SessionRenewalSurface } from '../../../shared/session-renewal-settings'
import type { AgentConversation } from '../../agents/runtime/agent-store'
import type { ContextUsageSnapshot } from './mission-context-usage'
import type { IntentHandoffFacts } from './flow-turn-context'
import type { DbInstance } from '../../../db'
import { currentMissionPlan, latestMissionPlan, onStepCompleted, type MissionPlan, type PlanStepCompleted } from './mission-plan'
import { SESSION_HANDOFF_KIND, SESSION_SUMMARY_KIND, SessionRenewalError, writeSessionSummary, type SessionHandoffRow, type SessionSummaryResult, type SessionSummaryRow } from './mission-session-summary'

/** The handoff note the Intent persona keeps current (overlay-owned, never delivered). */
export const HANDOFF_NOTE_PATH = '.specrails/intent-handoff.md'
/** Label of the automatic turn that continues the work in the new session. */
export const SESSION_RENEWAL_TURN_LABEL = 'Continued in a fresh session'

const HANDOFF_MAX_CHARS = 12_000
const NOTE_MAX_CHARS = 8_000
const FILES_LISTED = 40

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
}

/** The mission manager's side (AgentChatManager implements it). */
export interface SessionRenewalHost {
  renewalSession(conversationId: string): RenewalSession | null
  /** The measured context of one Core session of the conversation. */
  renewalContext(conversationId: string, coreSessionId: string): ContextUsageSnapshot | null
  renewalLiveWork(conversationId: string, coreSessionId: string): RenewalLiveWork
  renewSessionWithSummary(conversationId: string, request: SessionRenewalRequest): Promise<SessionRenewalResult>
  startAutomaticTurn(conversationId: string, text: string, opts: { turnKey: string; label: string }): Promise<'started' | 'skipped'>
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
}

export type RenewalOutcome =
  | { status: 'renewed'; fromSession: string | null; toSession: string | null; messageId: string }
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
  private readonly last = new Map<string, RenewalRecord>()
  private readonly unsubscribe: () => void
  private disposed = false

  constructor(private readonly deps: SessionRenewalDeps) {
    this.unsubscribe = onStepCompleted((event) => this.onStepCompleted(event))
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.pending.clear()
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
      generation: session.generation,
      context: context ? { percent: context.percent, usedTokens: context.usedTokens, windowTokens: context.windowTokens, measuredAt: context.measuredAt || null } : null,
      settings: this.deps.settings(conversationId, session.surface),
      pending: pending && pending.coreSessionId === session.coreSessionId ? { reason: pending.reason, since: pending.since, waitsOn: renewalWaitsOn(live) } : null,
      renewing: this.running.has(conversationId),
      last: this.last.get(conversationId) ?? null,
    }
  }

  /** Decide and apply. Returns the decision (null: no renewable session). Never throws. */
  private evaluate(conversationId: string, trigger: 'step-boundary' | 'recheck' | 'force', options: { continueAfter?: boolean; deferRenew?: boolean } = {}): RenewalDecision | null {
    if (this.disposed) return null
    try {
      if (this.running.has(conversationId)) return null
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
      type: 'agent_session_renewal', conversationId, surface: session.surface, coreSessionId: session.coreSessionId, generation: session.generation,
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
      const record: RenewalRecord = { at: this.nowIso(), reason: options.reason, fromSession: result.fromSession, toSession: result.toSession, source }
      this.last.set(conversationId, record)
      this.announce(conversationId, { ...session, coreSessionId: result.toSession ?? session.coreSessionId, generation: session.generation + 1 }, { phase: 'renewed', reason: options.reason, fromSession: result.fromSession, toSession: result.toSession, messageId: result.messageId, source })
      console.log(`[session-renewal] ${conversationId}: ${result.fromSession ?? '?'} → ${result.toSession ?? '?'} (${options.reason}, context ${contextPercent ?? '?'}%, ${source})`)
      if (options.continueAfter) {
        const next = nextStepOf(this.plan(conversationId))
        await this.deps.host.startAutomaticTurn(conversationId, continuationText(session.surface, { next, contextPercent, reason: options.reason }), {
          turnKey: `session-renewal:${result.toSession ?? result.messageId}`,
          label: SESSION_RENEWAL_TURN_LABEL,
        })
      }
      return { status: 'renewed', fromSession: result.fromSession, toSession: result.toSession, messageId: result.messageId }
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

/** The first step not completed yet (in progress first), or null. */
export function nextStepOf(plan: MissionPlan | null): string | null {
  if (!plan) return null
  return (plan.steps.find((step) => step.status === 'in_progress') ?? plan.steps.find((step) => step.status === 'pending'))?.content ?? null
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
export function composeHandoff(input: { plan: MissionPlan | null; facts: IntentHandoffFacts | null; note?: string; summary?: string }): string {
  const parts: string[] = []
  const plan = input.plan
  if (plan?.steps.length) {
    const mark: Record<string, string> = { completed: 'x', in_progress: '>', pending: ' ' }
    parts.push(['## Plan', ...(plan.title ? [plan.title] : []), ...plan.steps.map((step) => `- [${mark[step.status] ?? ' '}] ${step.content}`)].join('\n'))
  }
  const next = nextStepOf(plan)
  parts.push(`## Next step\n${next ?? (plan?.steps.length ? 'Every plan step is completed: check the result with the person.' : 'See the note below.')}`)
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
  return clip(parts.join('\n\n'), HANDOFF_MAX_CHARS)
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
