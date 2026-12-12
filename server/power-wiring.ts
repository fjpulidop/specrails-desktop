/**
 * Composition of the power capability: one server-owned sleep assertion for the
 * whole process, fed by what is running across every loaded project.
 *
 * Holders (see `modules/power`): rail jobs and loop runs executing, missions with
 * work in flight (a turn, an Intent building inside one, the agent's own turn or
 * sub-agents still running in its Core session), autonomous missions that may
 * continue on their own, and resumes that are scheduled (a run
 * waiting for a usage-limit reset with its automatic resume on, a run held by the
 * daily budget that resumes when the day resets). Startup's own restart resume
 * takes its hold directly (`project-context-recovery.ts`).
 */
import type { DbInstance } from './db'
import { getResumeOnDailyReset } from './desktop-db'
import { listDailyBudgetHolds } from './modules/loops/runtime/loop-budget-pauses'
import { listLimitPauses } from './modules/loops/runtime/loop-limit-pauses'
import { readUserPause } from './modules/loops/runtime/loop-user-pauses'
import { createPowerController, setPowerController, type PowerController, type PowerSource } from './modules/power'
import { startActivityObserver, type ActivityObserver } from './modules/power/activity'
import { cached, commandOnPath, readPowerSource, spawnInhibitor } from './modules/power/adapters/process'
import { getKeepAwakeMode } from './modules/power/settings'

export interface PowerActivitySources {
  desktopDb: DbInstance
  /** Every loaded project. */
  projects: () => Array<{ slug: string; db: DbInstance }>
  /** Conversation ids of missions with work in flight: a turn (Desktop's or the agent's own), or Core working in the background. */
  missionTurns: () => string[]
  /** Autonomous missions with plan work left that may continue on their own (a scheduled resume: skipped on battery). */
  missionResumes?: () => string[]
  /** On battery a scheduled resume does not hold the machine awake for hours; work that executes still does. */
  powerSource?: () => PowerSource
}

const ids = (db: DbInstance, sql: string): string[] => (db.prepare(sql).all() as Array<{ id: string }>).map((row) => String(row.id))

/** Holder keys of everything that is active right now. A project whose tables cannot be read contributes nothing. */
export function readPowerHolders(sources: PowerActivitySources): string[] {
  const keys: string[] = []
  let resumeOnReset = true
  let onBattery = false
  try { onBattery = sources.powerSource?.() === 'battery' } catch { onBattery = false }
  try { resumeOnReset = getResumeOnDailyReset(sources.desktopDb) } catch { resumeOnReset = true }
  for (const project of sources.projects()) {
    try {
      // A loop run owns a job row with its id: counted once, as the run.
      for (const id of ids(project.db, "SELECT id FROM jobs WHERE status = 'running' AND COALESCE(owner, '') != 'loop'")) keys.push(`job:${project.slug}/${id}`)
      for (const id of ids(project.db, "SELECT id FROM loop_runs WHERE status = 'running'")) keys.push(`run:${project.slug}/${id}`)
      // A wait of hours on battery would drain it: the resume then fires when the machine is next awake.
      if (onBattery) continue
      const paused = new Set(ids(project.db, "SELECT id FROM loop_runs WHERE status = 'paused'"))
      for (const { runId, pause } of listLimitPauses(project.db)) {
        if (paused.has(runId) && pause.autoResume && pause.resumeAt && !readUserPause(project.db, runId)) keys.push(`resume:${project.slug}/${runId}`)
      }
      if (resumeOnReset) {
        for (const { runId } of listDailyBudgetHolds(project.db)) {
          if (paused.has(runId) && !readUserPause(project.db, runId)) keys.push(`resume:${project.slug}/${runId}`)
        }
      }
    } catch { /* a project without those tables runs nothing */ }
  }
  try { for (const id of sources.missionTurns()) keys.push(`mission:${id}`) } catch { /* no mission host yet */ }
  if (!onBattery) {
    try { for (const id of sources.missionResumes?.() ?? []) keys.push(`resume:mission/${id}`) } catch { /* no mission host yet */ }
  }
  return [...new Set(keys)]
}

export interface PowerManagement {
  controller: PowerController
  observer: ActivityObserver
  /** Release the assertion and end its child (shutdown). */
  dispose(): void
}

/** Create the process's controller, bind it for project-scoped code and start observing activity. */
export function startPowerManagement(sources: PowerActivitySources, overrides: { controller?: PowerController } = {}): PowerManagement {
  const powerSource = sources.powerSource ?? cached(() => readPowerSource(), 30_000)
  const controller = overrides.controller ?? createPowerController({
    platform: process.platform,
    serverPid: process.pid,
    spawn: spawnInhibitor,
    mode: () => getKeepAwakeMode(sources.desktopDb),
    systemdInhibitAvailable: cached(() => commandOnPath('systemd-inhibit'), 60_000),
    powerSource,
    ...(process.env.SystemRoot || process.env.windir ? { systemRoot: process.env.SystemRoot || process.env.windir } : {}),
    log: (line) => console.log(line),
  })
  setPowerController(controller)
  const observer = startActivityObserver({ power: controller, read: () => readPowerHolders({ ...sources, powerSource }), log: (line) => console.warn(line) })
  return {
    controller, observer,
    dispose() {
      observer.stop()
      controller.dispose()
      setPowerController(null)
    },
  }
}
