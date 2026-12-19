/**
 * The mission delivery supervisor: a cheap periodic check of every live
 * mission that makes sure a message never sits forever between Desktop and
 * Core. Pure rules here; the mission manager gathers the facts every
 * {@link SUPERVISOR_INTERVAL_MS} and applies the action.
 *
 * - A Desktop turn whose input Core is not running (still parked, accepted but
 *   never started, or a turn Core already finished) while Core runs no turn
 *   for {@link STUCK_AFTER_MS}: heal it (the runner sends a parked input now,
 *   or settles), then the queue drains.
 * - Pending input with no turn holding the mission (a lost drain): deliver it.
 * - Steers waiting while the agent runs a turn of its own: deliver them into it.
 *
 * Every heal that changed something leaves one quiet system row in the
 * mission and is readable in MCP v2 (`supervisor` in the mission's state).
 */
import type { CoreTurnProbe } from './core-session-runner'

export const SUPERVISOR_INTERVAL_MS = 15_000
/** How long Desktop may hold a turn Core does not run before the supervisor heals it. */
export const STUCK_AFTER_MS = 60_000
/** An input still parked behind a deferred prompt this long is released (the runner's own grace normally does it). */
export const PARKED_PROMPT_MS = 10_000

export interface SupervisorFacts {
  now: number
  /** Desktop holds a turn: its runner's probe (null for legacy transports, which have their own timeouts). */
  desktopTurn: { probe: CoreTurnProbe | null } | null
  /** Desktop is preparing a turn or writing a summary (the drain owns the queue). */
  reserved: boolean
  /** Core runs a turn the agent started on its own. */
  agentTurn: boolean
  /** The projected Core phase of the mission's sessions (null: never ran in Core). */
  corePhase: 'idle' | 'turn' | 'background' | null
  /** Queued input: total, and steers not yet handed to any transport. */
  pending: { total: number; steersWaiting: number }
  /** Since when (epoch ms) the current suspicion holds; null when none was recorded. */
  suspectSince: number | null
}

export type SupervisorAction =
  | { kind: 'heal-turn'; why: 'parked-prompt' | 'not-running' }
  | { kind: 'drain' }
  | { kind: 'deliver-steers' }

interface SupervisorDecision {
  action: SupervisorAction | null
  /** The suspicion to remember for the next tick (null clears it). */
  suspectSince: number | null
}

/** What to do for one mission now. Pure. */
export function superviseMission(facts: SupervisorFacts): SupervisorDecision {
  const probe = facts.desktopTurn?.probe ?? null
  if (facts.desktopTurn) {
    if (!probe || probe.stage === 'settled' || probe.stage === 'opening') return { action: null, suspectSince: null }
    if (probe.stage === 'awaiting-prompt') {
      return facts.now - probe.stageSince >= PARKED_PROMPT_MS
        ? { action: { kind: 'heal-turn', why: 'parked-prompt' }, suspectSince: null }
        : { action: null, suspectSince: null }
    }
    // Core runs a turn (ours, or one ahead of ours): nothing is stuck.
    if (facts.corePhase === 'turn' || facts.agentTurn) return { action: null, suspectSince: null }
    // Desktop holds the turn while Core runs nothing: give it STUCK_AFTER_MS, then heal.
    const since = facts.suspectSince ?? facts.now
    return facts.now - since >= STUCK_AFTER_MS
      ? { action: { kind: 'heal-turn', why: 'not-running' }, suspectSince: null }
      : { action: null, suspectSince: since }
  }
  if (facts.reserved || facts.pending.total === 0) return { action: null, suspectSince: null }
  if (facts.agentTurn) return { action: facts.pending.steersWaiting > 0 ? { kind: 'deliver-steers' } : null, suspectSince: null }
  // Nothing holds the mission, yet input waits: its drain was lost. Deliver it.
  return { action: { kind: 'drain' }, suspectSince: null }
}

// ─── The stale-plan nudge ────────────────────────────────────────────────────
// A plan the person reads must say what the agent is doing. While the agent
// works (tool calls, live helpers) with unfinished steps, the supervisor
// reminds it, at the next tool boundary of a running turn (never an interrupt),
// to update the steps that drifted: at most once per PLAN_NUDGE_EVERY_MS.
// Work moves faster than any clock: an agent can finish a whole build in the
// minutes a stale plan takes to count. So the reminder also follows the work
// itself (`busy`): after PLAN_BUSY_CALLS tool calls without the plan changing,
// once for each version of the plan, checked the moment a tool call starts.

/** The plan has not changed for this long while work went on (default; a mission may tune it). */
export const PLAN_STALE_MS = 10 * 60_000
/** At most one reminder per mission in this window. */
export const PLAN_NUDGE_EVERY_MS = 15 * 60_000
/** A step's helpers all finished this long ago and it still waits for the agent to verify it. */
export const PLAN_REVIEW_OVERDUE_MS = 5 * 60_000
/** A helper runs this long on a step the agent still has as pending. */
export const PLAN_HELPER_GRACE_MS = 2 * 60_000
/** Tool calls without the plan changing that make it behind the work (about one step of a build). */
export const PLAN_BUSY_CALLS = 10

export interface PlanNudgeStepFacts {
  id: string
  position: number
  content: string
  /** The effective status (overlay applied) and the agent's own. */
  status: string
  agentStatus: string
  /** Live helpers on the step, since when (epoch ms), and when the last one finished (null while any runs). */
  live: number
  liveSince: number | null
  doneAt: number | null
}

export interface PlanNudgeFacts {
  now: number
  /** The reminder is on for this mission (default). */
  enabled: boolean
  staleMs: number
  /** The open plan (null: none, or finished). */
  plan: { agentAt: number; toolCalls: number; steps: PlanNudgeStepFacts[] } | null
  lastNudgeAt: number | null
  /** A turn runs (Desktop's or the agent's own): a steer reaches it at its next tool boundary. */
  turnRunning: boolean
}

export type PlanNudgeReason = 'stale' | 'busy' | 'helper-on-pending' | 'review-overdue'
interface PlanNudgeStep { id: string; position: number; content: string; ask: 'in_progress' | 'verify' | 'update' }

export type PlanNudgeDecision =
  | { kind: 'none'; stale: boolean }
  | { kind: 'hold'; stale: boolean; reasons: PlanNudgeReason[]; steps: PlanNudgeStep[]; waitsOn: 'cap' | 'turn'; until: number | null }
  | { kind: 'nudge'; stale: boolean; reasons: PlanNudgeReason[]; steps: PlanNudgeStep[] }

/** Whether the plan is stale: unfinished, work going on, no change from the agent for `staleMs`. Pure. */
export function planIsStale(facts: Pick<PlanNudgeFacts, 'now' | 'plan' | 'staleMs'>): boolean {
  const plan = facts.plan
  if (!plan || !plan.steps.some((step) => step.status !== 'completed')) return false
  const active = plan.toolCalls > 0 || plan.steps.some((step) => step.live > 0)
  return active && facts.now - plan.agentAt >= facts.staleMs
}

/** Whether (and about which steps) to remind the agent to update its plan now. Pure. */
export function decidePlanNudge(facts: PlanNudgeFacts): PlanNudgeDecision {
  const stale = planIsStale(facts)
  const plan = facts.plan
  if (!facts.enabled || !plan) return { kind: 'none', stale }
  const active = plan.toolCalls > 0 || plan.steps.some((step) => step.live > 0)
  if (!active) return { kind: 'none', stale }
  const reasons: PlanNudgeReason[] = []
  const steps: PlanNudgeStep[] = []
  const name = (step: PlanNudgeStepFacts, ask: PlanNudgeStep['ask']) => { if (!steps.some((item) => item.id === step.id)) steps.push({ id: step.id, position: step.position, content: step.content, ask }) }
  const helperOnPending = plan.steps.filter((step) => step.agentStatus === 'pending' && step.live > 0 && step.liveSince !== null && facts.now - step.liveSince >= PLAN_HELPER_GRACE_MS)
  if (helperOnPending.length) { reasons.push('helper-on-pending'); helperOnPending.forEach((step) => name(step, 'in_progress')) }
  const overdue = plan.steps.filter((step) => step.status === 'review' && step.doneAt !== null && facts.now - step.doneAt >= PLAN_REVIEW_OVERDUE_MS)
  if (overdue.length) { reasons.push('review-overdue'); overdue.forEach((step) => name(step, 'verify')) }
  // Behind the work: many tool calls since the plan last changed, said once for each version of the plan.
  const busy = plan.toolCalls >= PLAN_BUSY_CALLS && plan.steps.some((step) => step.status !== 'completed') && !(facts.lastNudgeAt !== null && facts.lastNudgeAt >= plan.agentAt)
  if (busy) reasons.unshift('busy')
  if (stale) reasons.unshift('stale')
  if (stale || busy) {
    for (const step of plan.steps) {
      if (step.status === 'review') name(step, 'verify')
      else if (step.status === 'in_progress' || step.agentStatus === 'in_progress') name(step, 'update')
    }
  }
  if (!reasons.length) return { kind: 'none', stale }
  steps.sort((a, b) => a.position - b.position)
  // The time cap holds what the clock found; behind-the-work is already once per version of the plan.
  const onlyBusy = reasons.every((reason) => reason === 'busy')
  if (!onlyBusy && facts.lastNudgeAt !== null && facts.now - facts.lastNudgeAt < PLAN_NUDGE_EVERY_MS) {
    return { kind: 'hold', stale, reasons, steps, waitsOn: 'cap', until: facts.lastNudgeAt + PLAN_NUDGE_EVERY_MS }
  }
  if (!facts.turnRunning) return { kind: 'hold', stale, reasons, steps, waitsOn: 'turn', until: null }
  return { kind: 'nudge', stale, reasons, steps }
}

const ASK: Record<PlanNudgeStep['ask'], string> = {
  in_progress: 'has helpers running: mark it in_progress',
  verify: 'its helpers finished: verify it, then mark it completed (or say what is left)',
  update: 'still in progress? update its status',
}

/** The short reminder steered into the running turn (agent-facing; the person never reads it). */
export function planNudgeText(decision: Extract<PlanNudgeDecision, { kind: 'nudge' }>, minutesSinceChange: number, callsSinceChange = 0): string {
  const steps = decision.steps.slice(0, 6).map((step) => `step ${step.position} "${step.content.length > 60 ? `${step.content.slice(0, 59)}…` : step.content}" ${ASK[step.ask]}`)
  const why = decision.stale ? `your plan has not changed for ${minutesSinceChange} min while work went on`
    : decision.reasons.includes('busy') ? `your plan has not changed for your last ${callsSinceChange} tool calls`
    : 'your plan does not match the work in progress'
  return `[Specrails plan reminder] ${why}. Update it with your plan tool at this point, then continue${steps.length ? `: ${steps.join('; ')}` : ''}. Not a new task; keep your current work.`
}
