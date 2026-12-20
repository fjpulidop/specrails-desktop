/**
 * Wiring of the stale-plan nudge (pure rules in mission-supervisor.ts): the
 * mission manager's supervisor pass asks it about every mission with an open
 * plan; it reads the plan's live facts (mission-plan.ts), decides, and steers
 * one short reminder into the running turn through the manager's native steer
 * path (next tool boundary, never an interrupt). It remembers the last reminder
 * (the 15-minute cap) and what holds the next one, for MCP v2 mission state.
 *
 * Zero-config: on for every mission; a mission's Advanced settings
 * (`planNudge`, `planStaleMinutes`) or MCP may turn it off or tune it.
 */
import { missionPlanFacts, openPlanConversationIds } from './mission-plan'
import { PLAN_STALE_MS, decidePlanNudge, planNudgeText, type PlanNudgeDecision, type PlanNudgeReason } from './mission-supervisor'

interface PlanNudgeSettings { planNudge: boolean; planStaleMinutes: number }

interface MissionPlanNudgerDeps {
  now(): number
  settings(conversationId: string): PlanNudgeSettings
  /** A turn runs in the mission (Desktop's or the agent's own). */
  turnRunning(conversationId: string): boolean
  /** Steer the note into the running turn; false when it could not be delivered. */
  steer(conversationId: string, text: string): Promise<boolean>
}

/** What MCP v2 shows under the mission's `supervisor.plan` (null fields when there is nothing to say). */
export interface PlanNudgeState {
  /** The plan has not changed for `planStaleMinutes` while work went on. */
  stale: boolean
  /** A reminder is due but waits: for the cap window, or for a running turn to deliver into. */
  hold: { waitsOn: 'cap' | 'turn'; reasons: PlanNudgeReason[]; steps: number[]; until: string | null } | null
  /** The last reminder steered into the agent's turn. */
  last: { at: string; reasons: PlanNudgeReason[]; steps: number[] } | null
}

export class MissionPlanNudger {
  private readonly last = new Map<string, { at: number; reasons: PlanNudgeReason[]; steps: number[] }>()
  private readonly sending = new Set<string>()

  constructor(private readonly deps: MissionPlanNudgerDeps) {}

  /** Missions the supervisor should look at for a stale plan. */
  ids(): string[] {
    return openPlanConversationIds()
  }

  private decide(conversationId: string): PlanNudgeDecision {
    const facts = missionPlanFacts(conversationId)
    let settings: PlanNudgeSettings
    try { settings = this.deps.settings(conversationId) } catch { settings = { planNudge: true, planStaleMinutes: PLAN_STALE_MS / 60_000 } }
    return decidePlanNudge({
      now: this.deps.now(),
      enabled: settings.planNudge,
      staleMs: settings.planStaleMinutes * 60_000,
      plan: facts,
      lastNudgeAt: this.last.get(conversationId)?.at ?? null,
      turnRunning: this.deps.turnRunning(conversationId),
    })
  }

  /** One supervisor check: steer the reminder when one is due. Never throws. */
  async check(conversationId: string): Promise<void> {
    if (this.sending.has(conversationId)) return
    try {
      const decision = this.decide(conversationId)
      if (decision.kind === 'nudge') {
        this.sending.add(conversationId)
        const facts = missionPlanFacts(conversationId)
        const minutes = facts ? Math.max(1, Math.round((this.deps.now() - facts.agentAt) / 60_000)) : 0
        const delivered = await this.deps.steer(conversationId, planNudgeText(decision, minutes, facts?.toolCalls ?? 0))
        // Not delivered (the turn ended meanwhile): the next pass tries again.
        if (delivered) this.last.set(conversationId, { at: this.deps.now(), reasons: decision.reasons, steps: decision.steps.map((step) => step.position) })
      }
    } catch (error) {
      console.warn(`[mission-plan] plan reminder failed (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.sending.delete(conversationId)
    }
  }

  /** The stale flag, the hold and the last reminder of a mission (MCP v2 mission state), or null when there is nothing to say. */
  state(conversationId: string): PlanNudgeState | null {
    let decision: PlanNudgeDecision
    try { decision = this.decide(conversationId) } catch { return null }
    const last = this.last.get(conversationId)
    const hold = decision.kind === 'hold'
      ? { waitsOn: decision.waitsOn, reasons: decision.reasons, steps: decision.steps.map((step) => step.position), until: decision.until !== null ? new Date(decision.until).toISOString() : null }
      : null
    if (!decision.stale && !hold && !last) return null
    return { stale: decision.stale, hold, last: last ? { at: new Date(last.at).toISOString(), reasons: last.reasons, steps: last.steps } : null }
  }

  forget(conversationId: string): void {
    this.last.delete(conversationId)
  }
}
