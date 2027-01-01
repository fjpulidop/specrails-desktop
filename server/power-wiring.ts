/**
 * Composition of the power capability: one server-owned sleep assertion for the
 * whole process, fed by what is running across every loaded project.
 *
 * Holders (see `modules/power`): missions with work in flight (a turn, the
 * agent's own turn or sub-agents still running in its Core session; a Spec on a
 * rail is a mission), and rails that wait for something that comes back by itself.
 */
import type { DbInstance } from './db'
import { createPowerController, setPowerController, type PowerController, type PowerSource } from './modules/power'
import { startActivityObserver, type ActivityObserver } from './modules/power/activity'
import { cached, commandOnPath, readPowerSource, spawnInhibitor } from './modules/power/adapters/process'
import { getKeepAwakeMode } from './modules/power/settings'

interface PowerActivitySources {
  desktopDb: DbInstance
  /** Conversation ids of missions with work in flight: a turn (Desktop's or the agent's own), or Core working in the background. */
  missionTurns: () => string[]
  /** Rails that wait for something that comes back by itself: `<project>/<spec>` (harness/runtime/rails-at-work.ts). */
  waitingRails?: () => string[]
  /** Lists of Specs left for an hour that need this computer awake now (modules/schedule). */
  schedule?: () => string[]
  /** Mains or battery, for the status note (default: read from the system, cached). */
  powerSource?: () => PowerSource
}

/** Holder keys of everything that is active right now. */
export function readPowerHolders(sources: PowerActivitySources): string[] {
  const keys: string[] = []
  try { for (const id of sources.missionTurns()) keys.push(`mission:${id}`) } catch { /* no mission host yet */ }
  try { for (const rail of sources.waitingRails?.() ?? []) keys.push(`rail:${rail}`) } catch { /* no project yet */ }
  try { for (const list of sources.schedule?.() ?? []) keys.push(`schedule:${list}`) } catch { /* no schedule yet */ }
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
  const observer = startActivityObserver({ power: controller, read: () => readPowerHolders(sources), log: (line) => console.warn(line) })
  return {
    controller, observer,
    dispose() {
      observer.stop()
      controller.dispose()
      setPowerController(null)
    },
  }
}
