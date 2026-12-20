// Public API of restart continuity (durable per-turn markers, resume offers,
// update deferral support). Adapters are wired at the composition root.
export { createTurnContinuity, type ResumeOffer, type TurnContinuity } from './application'
export {
  emptyContinuityState,
  offerStillValid,
  parseContinuityState,
  promoteMarkers,
  stampShutdown,
  type ContinuityState,
  type InterruptTrigger,
  type MissionView,
  type TurnMarker,
} from './domain'
export type { ContinuityStore } from './ports'
