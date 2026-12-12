/**
 * Agent sessions: Desktop as the host of Core's agent session runtime.
 * Public API for conversational features (missions first). Adapters and the
 * runtime registry are exposed through focused subpaths, not this barrel.
 */
export {
  SUPPORTED_PROTOCOL_VERSIONS,
  KNOWN_EVENT_TYPES,
  OPTIONAL_EVENT_TYPES,
  checkSessionContract,
  hostSupportsBackgroundLimits,
  hostSupportsFlowSessions,
  hostSupportsFreshProvider,
  hostSupportsFreshSeed,
  FRESH_PROVIDER_SEED_LEVEL,
  type DriverDescriptor,
  type InitializeResult,
  type InputDelivery,
  type LimitRetirement,
  type McpServerSpec,
  type SessionContractBlock,
  type SessionContractCheck,
  type SessionEvent,
  type SessionEventEnvelope,
  type SessionPhase,
  type SessionPolicyInput,
  type SessionUpdateOutcome,
  type SubagentRuntimeInput,
  type SubagentPhase,
  type ToolActivity,
  type TurnOrigin,
  type TurnStatus,
  type Usage,
} from './domain/protocol'
export { SessionRequestError, isSessionRequestError } from './domain/errors'
export { PROJECTION_SNAPSHOT_VERSION, initialProjection, liveSubagentCount, reduceEnvelope, restorableProjection, type ProjectionOp, type ProjectionSnapshot, type ProjectionState, type ReduceOptions, type SubagentView } from './domain/projection'
export { resolveSubagentPolicy, resolveSubagentRuntime, type ConversationalSurface, type SubagentPolicy, type SubagentPolicyInput, type SubagentRuntimeChoice, type SubagentRuntimeResolution } from './domain/subagent-policy'
export { DEFAULT_SUPERVISION, acceptsSessions, type HostStatus, type HostSupervisionPolicy } from './domain/host-state'
export { DEFAULT_CORE_SESSIONS_FLAG, parseCoreSessionsFlag, resolveCoreSessionsAvailability, resolveFlowAvailability, type CoreSessionsAvailability, type CoreSessionsFlag, type IntentAvailability } from './domain/availability'
export { CONTEXT_DELEGATE_PERCENT, buildTurnTelemetryLine, formatElapsed, type TurnTelemetryInput } from './domain/turn-telemetry'
export {
  decideRenewal,
  renewalContextPercent,
  renewalThresholdReached,
  renewalWaitsOn,
  type RenewalContext,
  type RenewalDecision,
  type RenewalInput,
  type RenewalLiveWork,
  type RenewalTrigger,
  type RenewalWait,
} from './domain/renewal-policy'
export { SessionEventPump, type PumpListener } from './application/session-event-pump'
export type { Clock, HostProcessLauncher, ProjectionSink, SessionHostClient, SyncWorkTimer, TimerHandle } from './ports'
