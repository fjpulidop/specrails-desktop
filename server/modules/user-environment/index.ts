// Public API of the user environment: what Specrails sessions honour of the
// person's own provider setup (inventory), and carrying it into the session
// directories when the provider's sessions start with the user scope off.
export {
  CARRIED_CHILDREN,
  NAME_LIMIT,
  USER_ENVIRONMENT_DEFAULTS,
  USER_INSTRUCTIONS_RULE,
  UserEnvironmentSettingError,
  carriedClaudeSettings,
  mergeCarriedSettings,
  parseUserEnvironmentSetting,
  stripCarriedSettings,
  validateUserEnvironmentPatch,
  type CarriedLocalSettings,
  type ConflictCode,
  type EnvironmentConflict,
  type ProviderEnvironmentView,
  type ScopeInventory,
  type SessionCarry,
  type UserEnvironmentSetting,
  type UserEnvironmentView,
} from './domain'
export { UserEnvironmentDetector, personHome, providerConfigHome, type EnvironmentProvider, type UserEnvironmentDetectorOptions } from './adapters/detect'
export {
  UserEnvironmentCarrier,
  carryIntoAppOwnedDir,
  carryIntoWorktree,
  overlayUserScope,
  readCarriedScope,
  renderMemoryFile,
  type CarriedScope,
  type CarryResult,
  type UserEnvironmentCarrierOptions,
} from './adapters/carry'
export { USER_ENVIRONMENT_SETTING_KEY, readUserEnvironmentSetting, writeUserEnvironmentSetting } from './adapters/settings'
export { createUserEnvironmentRouter, type UserEnvironmentRouterDeps } from './adapters/http'
