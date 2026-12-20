// Public API of the power capability: the server-owned sleep assertion held while
// work is active. The process adapter, the settings and the HTTP route are wired at
// the composition root through their own subpaths.
export { createPowerController, type PowerController } from './application'
export { KEEP_AWAKE_MODES,
  guaranteeOf, inhibitorCommand, parseKeepAwakeMode, parsePmsetPowerSource, powerPlatformOf, restartDecision, wakeNote,
  type AssertionState, type InhibitorCommand, type KeepAwakeMode, type PowerSource, type PowerStatus,
} from './domain'
export type { InhibitorProcess, InhibitorSpawner, PowerControllerDeps, PowerTimers } from './ports'
export { getPowerController, setPowerController } from './registry'
