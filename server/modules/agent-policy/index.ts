// Public API of the in-turn agent policy. The hook entry (`hook/main.ts`) is
// bundled into a standalone script and is never imported by the server.
export { evaluateGuidance, evaluateToolCall, evaluateShell, isPolicyRule, type PolicyDecision, type PolicyFacts, type PolicyGuidance, type PolicyRule } from './domain/rules'
export { findBusyWait, type BusyWaitKind } from './domain/busy-wait'
export {
  formatDenialReason,
  parsePolicyDenial,
  policyMarker,
  type PolicyDenial,
} from './domain/denial'
export {
  POLICY_HOOK_SCRIPT_NAME,
  hasAnyPolicyHook,
  mergePolicyHook,
  policyHookCommand,
  stripPolicyHook,
  type ClaudeSettings,
} from './domain/settings'
export {
  appPorts,
  currentPolicyHookCommand,
  ensurePolicyHookScript,
  installPolicyHookIn,
  markInteractiveRunDirectory,
  refreshPolicyHookIn,
  policyHookDir,
  updateClaudeLocalSettings,
} from './adapters/install'
export { checkFolders, refusedCommand, refusedEntry, refusedFile } from './adapters/commands'
export { startDenialSpool, type DenialIngestResult } from './adapters/spool'
export { createDenialIngest } from './adapters/ingest'
export { parseDenialReport, type DenialReport } from './domain/report'
