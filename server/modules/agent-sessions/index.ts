/**
 * Agent sessions: Desktop as the host of Core's agent session runtime.
 * Public API for conversational features (missions first). Adapters and the
 * runtime registry are exposed through focused subpaths, not this barrel.
 */
export { SUPPORTED_PROTOCOL_VERSIONS, KNOWN_EVENT_TYPES, OPTIONAL_EVENT_TYPES, checkSessionContract, hostSupportsFlowSessions, hostSupportsSessionEnv, sessionEnvOf, hostSupportsFreshProvider, type ContextUsage, type DriverDescriptor, type InitializeResult, type LimitRetirement, type McpServerSpec, type SessionContractBlock, type SessionContractCheck, type SessionEvent, type SessionEventEnvelope, type SessionPhase, type SessionPolicyInput, type SessionUpdateOutcome, type SubagentRuntimeInput, type SubagentPhase, type TokenCounts, type ToolActivity, type TurnFailure, type TurnOrigin, type TurnStatus, type Usage } from './domain/protocol'
export { SessionRequestError, isSessionRequestError } from './domain/errors'
export { PROJECTION_SNAPSHOT_VERSION, initialProjection, reduceEnvelope, restorableProjection, type ProjectionOp, type ProjectionSnapshot, type ProjectionState, type SubagentView } from './domain/projection'
export { boundary, callEnded, callStarted, ended, newTurn, pictured, said, thought, withoutError, type PieceChange, type SaidPiece, type TurnPieces, type WorkPiece } from './domain/turn-pieces'
export { callOutcome, workKindOf, workOf, type TurnCall, type TurnWork, type WorkKind } from './domain/turn-work'
export { resolveSubagentPolicy, resolveSubagentRuntime, type SubagentRuntimeChoice } from './domain/subagent-policy'
export { DEFAULT_SUPERVISION, acceptsSessions, type HostStatus, type HostSupervisionPolicy } from './domain/host-state'
export { parseCoreSessionsFlag, resolveCoreSessionsAvailability, type CoreSessionsAvailability } from './domain/availability'
export { buildTurnTelemetryLine } from './domain/turn-telemetry'
export {
  decideRenewal,
  renewalContextPercent,
  renewalWaitsOn,
  type RenewalDecision,
  type RenewalLiveWork,
  type RenewalWait,
} from './domain/renewal-policy'
export { SessionEventPump, type PumpListener } from './application/session-event-pump'
export type { Clock, HostProcessLauncher, ProjectionSink, SessionHostClient, SyncWorkTimer, TimerHandle } from './ports'
