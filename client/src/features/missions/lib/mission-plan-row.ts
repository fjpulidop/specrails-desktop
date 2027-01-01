// The plan of a mission as its latest `mission-plan` row says it (server mission-plan.ts).

export type PlanStepStatus = 'pending' | 'in_progress' | 'review' | 'blocked' | 'completed'
export type PlanHelperState = 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
/** A sub-agent the agent launched for a step. */
export interface PlanStepHelper { kind: 'subagent'; id: string; label: string; state: PlanHelperState }
interface MissionPlanStep { id: string | null; content: string; status: PlanStepStatus; helpers: PlanStepHelper[] }
interface MissionPlanView { title: string | null; steps: MissionPlanStep[]; at: string | null }

const STATUSES: readonly PlanStepStatus[] = ['pending', 'in_progress', 'review', 'blocked', 'completed']
const HELPER_STATES: readonly PlanHelperState[] = ['running', 'done', 'failed', 'blocked', 'cancelled']

function parseHelpers(value: unknown): PlanStepHelper[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    const helper = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    // Other kinds of helper belong to plans from before Specs: they are not shown.
    if (!helper || helper.kind !== 'subagent' || typeof helper.id !== 'string' || !HELPER_STATES.includes(helper.state as PlanHelperState)) return []
    return [{ kind: 'subagent', id: helper.id, label: typeof helper.label === 'string' ? helper.label : '', state: helper.state as PlanHelperState }]
  })
}

/** The plan in a system row's content (either row format), or null when it is not one. */
export function parseMissionPlanRow(content: string): MissionPlanView | null {
  if (!content.startsWith('{') || !content.includes('"mission-plan"')) return null
  try {
    const row = JSON.parse(content) as { kind?: unknown; title?: unknown; steps?: unknown; at?: unknown }
    if (row.kind !== 'mission-plan' || !Array.isArray(row.steps)) return null
    const steps = row.steps.flatMap((raw): MissionPlanStep[] => {
      const step = raw && typeof raw === 'object' ? raw as { id?: unknown; content?: unknown; status?: unknown; helpers?: unknown } : null
      return step && typeof step.content === 'string' && step.content.trim()
        ? [{
          id: typeof step.id === 'string' ? step.id : null,
          content: step.content,
          status: STATUSES.includes(step.status as PlanStepStatus) ? step.status as PlanStepStatus : 'pending',
          helpers: parseHelpers(step.helpers),
        }]
        : []
    })
    return steps.length ? { title: typeof row.title === 'string' && row.title.trim() ? row.title : null, steps, at: typeof row.at === 'string' ? row.at : null } : null
  } catch { return null }
}

/** The mission's current plan: the latest plan row among its messages. */
export function latestPlan(messages: ReadonlyArray<{ role: string; content: string }>): MissionPlanView | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (message.role !== 'system') continue
    const plan = parseMissionPlanRow(message.content)
    if (plan) return plan
  }
  return null
}
