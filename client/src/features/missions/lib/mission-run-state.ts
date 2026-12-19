// ─── Missions in the run-state vocabulary ─────────────────────────────────────
// The strip tone, a sub-agent's phase and a mission row, each mapped to the one
// RunState table (components/ui/run-state).

import type { RunState } from '../../../components/ui/run-state/run-state'
import type { AgentSubagentPhase } from './agent-api'
import type { MissionAttentionKind, MissionRunTone } from '../components/mission-run-strip'

/**
 * A strip tone's state when nothing more precise is known. A `decision` waits
 * for the person (review); a calm `info` run is settled without a decision
 * owed (stopped, muted). Runs that know better pass their own state.
 */
export const MISSION_TONE_RUN_STATE = {
  launching: 'queued',
  running: 'working',
  decision: 'review',
  failed: 'failed',
  paused: 'paused',
  info: 'stopped',
} as const satisfies Record<MissionRunTone, RunState>

export function missionToneRunState(tone: MissionRunTone): RunState {
  return MISSION_TONE_RUN_STATE[tone]
}

/**
 * A subagent's phase. An interrupted subagent (the app went away mid-turn) is
 * not resumed: it ended without finishing, like a stopped or killed one.
 */
export const SUBAGENT_PHASE_RUN_STATE = {
  running: 'working',
  idle: 'done',
  failed: 'failed',
  stopped: 'stopped',
  killed: 'stopped',
  interrupted: 'stopped',
} as const satisfies Record<AgentSubagentPhase, RunState>

export function subagentRunState(phase: AgentSubagentPhase): RunState {
  return SUBAGENT_PHASE_RUN_STATE[phase]
}

/** What a mission row knows about the mission without opening it (sidebar marks, live turns). */
export interface MissionRowSignal {
  /** Something of the mission waits for the person (`decision`) or failed (`failed`); null when nothing does. */
  attention: MissionAttentionKind | null
  /** A turn is streaming right now. */
  streaming: boolean
  /** The agent replied since the person last looked: the next move is theirs. */
  unread: boolean
}

/**
 * A mission row's state (command palette). What waits for the person comes
 * first: a failure, then a decision (review), then live work; an unread reply
 * asks for the person's next message (needs-input). An idle, read mission has
 * no state (null): the row shows the mission itself.
 */
export function missionRowRunState(signal: MissionRowSignal): RunState | null {
  if (signal.attention === 'failed') return 'failed'
  if (signal.attention === 'decision') return 'review'
  if (signal.streaming) return 'working'
  if (signal.unread) return 'needs-input'
  return null
}
