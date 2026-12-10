// Public API of the power capability: the server-owned sleep assertion held while
// work is active. The process adapter, the settings and the HTTP route are wired at
// the composition root through their own subpaths.
export { ALWAYS_HOLDER, INHIBITOR_RESTART_DELAY_MS, createPowerController, type PowerController } from './application'
export {
  DEFAULT_KEEP_AWAKE_MODE, INHIBITOR_HEALTHY_MS, KEEP_AWAKE_MODES, MAX_INHIBITOR_RESTARTS,
  guaranteeOf, inhibitorCommand, parseKeepAwakeMode, parsePmsetPowerSource, powerPlatformOf, restartDecision, wakeNote, windowsInhibitorScript,
  type AssertionState, type InhibitorCommand, type KeepAwakeMode, type PowerPlatform, type PowerSource, type PowerStatus, type WakeGuarantee,
} from './domain'
export type { InhibitorProcess, InhibitorSpawner, PowerControllerDeps, PowerTimers } from './ports'
export { getPowerController, holdAwake, setPowerController } from './registry'
