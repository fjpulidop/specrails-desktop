/**
 * One place that runs Core's rules inventory for a project (task 4.4), behind
 * the settings panel's **Re-run**, so two runs never overlap for a project and
 * the panel can show how the last run went.
 *
 * State is per project id and in memory: whether a run is in flight and the
 * last run's outcome. Nothing here outlives a restart; the inventory file
 * itself is the durable record.
 */
import { runRulesInventory, type RulesInventoryRunResult, type RulesProject } from './rules-store'

type RulesInventoryTrigger = 'manual'

/** How the latest run of a project ended (the panel shows it; output is bounded). */
interface RulesInventoryLastRun {
  trigger: RulesInventoryTrigger
  ok: boolean
  exitCode: number | null
  /** The tail of Core's output when the run failed (null on success). */
  output: string | null
  at: string
}

type RulesProjectRef = RulesProject & { id: string }

const OUTPUT_CAP = 2000

interface RulesInventoryRunsDeps {
  run?: (project: RulesProject) => Promise<RulesInventoryRunResult>
  now?: () => string
}

export function createRulesInventoryRuns(deps: RulesInventoryRunsDeps = {}) {
  const running = new Set<string>()
  const lastRuns = new Map<string, RulesInventoryLastRun>()
  const now = deps.now ?? (() => new Date().toISOString())

  /** Run now unless a run is already in flight (null). Never throws. */
  async function run(project: RulesProjectRef, trigger: RulesInventoryTrigger, runner?: (project: RulesProject) => Promise<RulesInventoryRunResult>): Promise<RulesInventoryRunResult | null> {
    if (running.has(project.id)) return null
    running.add(project.id)
    try {
      let result: RulesInventoryRunResult
      try {
        result = await (runner ?? deps.run ?? runRulesInventory)(project)
      } catch (error) {
        result = { ok: false, exitCode: null, output: error instanceof Error ? error.message : String(error) }
      }
      lastRuns.set(project.id, {
        trigger, ok: result.ok, exitCode: result.exitCode,
        output: result.ok ? null : (result.output || '').slice(-OUTPUT_CAP) || null,
        at: now(),
      })
      return result
    } finally {
      running.delete(project.id)
    }
  }

  return {
    run,
    isRunning: (projectId: string) => running.has(projectId),
    lastRun: (projectId: string): RulesInventoryLastRun | null => lastRuns.get(projectId) ?? null,
    /** A removed project leaves nothing behind. */
    forget(projectId: string): void {
      lastRuns.delete(projectId)
    },
  }
}

export type RulesInventoryRuns = ReturnType<typeof createRulesInventoryRuns>

/** The process's coordinator (production wiring: the settings routes). */
export const rulesInventoryRuns: RulesInventoryRuns = createRulesInventoryRuns()
