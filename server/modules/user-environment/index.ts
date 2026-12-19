// Public API of the user environment: what Specrails sessions honour of the
// person's own provider setup (inventory), and carrying it into the session
// directories when the provider's sessions start with the user scope off.
export {
  CARRIED_CHILDREN,
  USER_INSTRUCTIONS_RULE,
  UserEnvironmentSettingError,
  carriedClaudeSettings,
  mergeCarriedSettings,
  parseUserEnvironmentSetting,
  stripCarriedSettings,
  validateUserEnvironmentPatch,
  type CarriedLocalSettings,
  type EnvironmentConflict,
  type ProviderEnvironmentView,
  type ScopeInventory,
  type SessionCarry,
  type UserEnvironmentSetting,
  type UserEnvironmentView,
} from './domain'
export { UserEnvironmentDetector, personHome, providerConfigHome, type EnvironmentProvider } from './adapters/detect'
export {
  UserEnvironmentCarrier,
  overlayUserScope,
} from './adapters/carry'
export { readUserEnvironmentSetting, writeUserEnvironmentSetting } from './adapters/settings'
export { createUserEnvironmentRouter } from './adapters/http'
