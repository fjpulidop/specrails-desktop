/**
 * A line in the answer of a build action that keeps the agent's plan honest, said at the moment it
 * matters and only then. Agents follow the answer in front of them far more than a rule written at
 * the start: a plan shown once and marked done all at once at the end told the person nothing.
 *
 * - discovery (a decision, an amendment, a failing verification, review findings): the work may have
 *   changed, so the plan may have to change first.
 * - progress (proofs and verifications): the plan has not moved for a while, so its steps lag behind.
 *
 * Each says it at most once per version of the plan; a change to the plan starts over.
 */
import { missionPlanFacts } from '../../../modules/missions/runtime/mission-plan'

export type PlanNudgeKind = 'discovery' | 'progress'

/** What is remembered of a mission's plan between build actions. */
export interface PlanNudgeMemory {
  /** The plan version (the agent's latest change) the count below is about. */
  planAt: number
  /** Build actions since that change. */
  actions: number
  discoverySaid?: boolean
  progressSaid?: boolean
}

/** The facts of the open plan it needs: when the agent last changed it, and its steps. */
export interface PlanNudgeFacts { agentAt: number; steps: ReadonlyArray<{ agentStatus: string }> }

/** Build actions without the plan moving before progress is mentioned. */
export const PROGRESS_AFTER = 3

/** Pure: the line to add (null when there is nothing to say) and what to remember next. */
export function planNudge(facts: PlanNudgeFacts | null, memory: PlanNudgeMemory | undefined, kind: PlanNudgeKind): { line: string | null; memory: PlanNudgeMemory | undefined } {
  // No open plan: nothing to keep honest (the go-ahead asks for one).
  if (!facts) return { line: null, memory: undefined }
  const current: PlanNudgeMemory = memory && memory.planAt === facts.agentAt ? { ...memory, actions: memory.actions + 1 } : { planAt: facts.agentAt, actions: 1 }
  if (kind === 'discovery' && !current.discoverySaid) {
    return { line: 'Plan: if this changes the work, change your plan first (add, drop or reorder steps), then go on.', memory: { ...current, discoverySaid: true } }
  }
  if (kind === 'progress' && !current.progressSaid && current.actions >= PROGRESS_AFTER) {
    const done = facts.steps.filter(step => step.agentStatus === 'completed').length
    return {
      line: `Plan: ${done} of ${facts.steps.length} steps marked done, unchanged for your last ${current.actions} steps: mark what you finished (your task list or specrails_mission plan); the person follows it.`,
      memory: { ...current, progressSaid: true },
    }
  }
  return { line: null, memory: current }
}

const memories = new Map<string, PlanNudgeMemory>()

/** The summary of a build action, with the plan line when there is one to say. */
export function withPlanNudge(conversationId: string, kind: PlanNudgeKind, summary: string, facts: (id: string) => PlanNudgeFacts | null = missionPlanFacts): string {
  const said = planNudge(facts(conversationId), memories.get(conversationId), kind)
  if (said.memory) memories.set(conversationId, said.memory)
  else memories.delete(conversationId)
  return said.line ? `${summary} ${said.line}` : summary
}

/** Tests only. */
export function forgetPlanNudges(): void { memories.clear() }
