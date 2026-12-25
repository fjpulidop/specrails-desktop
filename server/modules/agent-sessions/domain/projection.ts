import { KNOWN_EVENT_TYPES, OPTIONAL_EVENT_TYPES, type ContextUsage, type LimitRetirement, type SessionEventEnvelope, type SessionPhase, type SessionUpdateOutcome, type SubagentPhase, type TokenCounts, type ToolActivity, type TurnOrigin, type TurnStatus, type Usage } from './protocol'
import { boundary, callEnded, callStarted, ended, newTurn, pictured, said, thought, type PieceChange, type TurnPieces } from './turn-pieces'
import { callOutcome, workKindOf } from './turn-work'

/**
 * Surface-neutral read model of one Core session. The reducer turns committed
 * events into projection operations that a surface (missions, explore, ...)
 * maps onto its own tables through a ProjectionSink. Pure and idempotent by
 * sequence: duplicates are ignored and gaps are reported, never guessed.
 */

export interface SubagentView {
  subagentId: string
  parentId: string | null
  kind: 'foreground' | 'background'
  agentType: string | null
  description: string
  phase: SubagentPhase
  reason: string | null
  restarts: number
  startedAt: string
  endedAt: string | null
  usage: Usage | null
  /** Its own cumulative tokens by kind (Core 5.26); absent until reported. */
  consumed?: TokenCounts
  /** Its own context window (Core 5.26); absent until reported. */
  context?: ContextUsage
  toolUses: number | null
  durationMs: number | null
  resultSummary: string | null
  /** The turn whose activity launched it (for anchoring UI). */
  launchedInTurnId: string | null
  /** Set when Core launched it on another provider (delegated runtime). */
  delegated: { driver: string; model: string } | null
}

export type ProjectionOp =
  | { kind: 'turn.opened'; turnId: string; origin: TurnOrigin; inputIds: string[]; triggeredBy: string[]; at: string }
  | { kind: 'turn.delta'; turnId: string; channel: 'text' | 'thinking'; delta: string }
  | { kind: 'turn.tool'; turnId: string; tool: ToolActivity }
  /** A tool call that the agent is still writing (Core sends it when the provider tells), unless its name says that nobody counts it as work. */
  | { kind: 'turn.tool-input'; turnId: string; origin: TurnOrigin; toolUseId: string; name: string }
  /** The turn as the pieces it is made of (`turn-pieces.ts`), one change each: after the event's own operation, before `turn.closed`. */
  | { kind: 'turn.piece'; turnId: string; origin: TurnOrigin; change: PieceChange }
  /**
   * `context`: the provider's context window after the turn (Core `ContextUsage`), null when not measured; `driver`: the session's;
   * `heardAt`: the last sign of it before its end, which can come much later (a host that starts again closes what the one before left);
   * `isCutByInput`: a message interrupted it, whose turn goes next.
   */
  | { kind: 'turn.closed'; turnId: string; origin: TurnOrigin; status: TurnStatus; text: string; error: string | null; failure: { kind: 'provider_unavailable'; network: boolean } | null; usage: Usage; context: ContextUsage | null; driver: string | null; startedAt: string; heardAt: string; at: string; isCutByInput: boolean }
  | { kind: 'input.state'; inputId: string; state: 'accepted' | 'queued' | 'started' | 'completed' | 'rejected' | 'interrupted'; turnId: string | null; reason: string | null }
  /** `launched`: the first `subagent.started` of this sub-agent (not a restart, not a later change). */
  | { kind: 'subagent.upsert'; subagent: SubagentView; launched?: true }
  | { kind: 'subagent.output'; subagentId: string; channel: 'text' | 'tool'; delta: string | null; tool: ToolActivity | null; seq: number }
  /**
   * One usage report of a sub-agent whose spend is INCLUDED in its parent's
   * turn cost (provider-native sub-agents): its own size, never a cost. The
   * accounting meters these to split the parent's cost (cost attribution).
   */
  | { kind: 'subagent.metered'; subagentId: string; usage: Usage; seq: number; at: string }
  /** Spend of a delegated sub-agent: its own provider's, billed on top of the parent's. */
  | { kind: 'subagent.billed'; subagentId: string; driver: string; model: string; usage: Usage; seq: number; at: string }
  | { kind: 'resident.phase'; phase: SessionPhase; liveSubagents: number; processAlive: boolean }
  /** Core retired (or lost) the session's provider process, and why (`limit`, `stalled`, `idle`, `config_change`, `user_stop`…). */
  | { kind: 'process.ended'; state: 'retired' | 'exited'; reason: string | null; at: string; limit?: LimitRetirement }
  | { kind: 'provider.ref'; providerSessionRef: string }
  | { kind: 'session.updated'; changes: Record<string, unknown>; outcome: SessionUpdateOutcome; reason?: string }
  /** A fresh provider session's seed was prefixed to this input (Core contract 5.24, `notice.seed`). */
  | { kind: 'seed.delivered'; inputId: string; chars: number; at: string }
  | { kind: 'session.closed'; reason: string }
  /** A generated image of a turn, saved by the provider at `path` (local, absolute). */
  | { kind: 'turn.image'; turnId: string; imageId: string; path: string; mimeType: string; prompt: string | null }
  | { kind: 'notice'; level: 'info' | 'warning'; code: string; message: string }
  /** The account's usage-limit state reported by the session's driver (opaque; see provider-quota). */
  | { kind: 'rate-limit'; driver: string | null; rateLimit: Record<string, unknown>; at: string }

export interface ProjectionState {
  sessionId: string
  lastSeq: number
  phase: SessionPhase
  processAlive: boolean
  openTurn: { turnId: string; origin: TurnOrigin; startedAt: string; inputIds: string[]; pieces: TurnPieces; isCutByInput?: true } | null
  liveSubagents: number
  subagents: Record<string, SubagentView>
  /** The session's driver, once `session.opened` was applied. */
  driver?: string
}

export function initialProjection(sessionId: string, lastSeq = 0): ProjectionState {
  return { sessionId, lastSeq, phase: 'idle', processAlive: false, openTurn: null, liveSubagents: 0, subagents: {} }
}

/**
 * Version of what a saved {@link ProjectionState} means. Bump it whenever the
 * state's shape or the reducer's interpretation of an event changes: a snapshot
 * of another version is ignored and the journal is replayed from the start.
 */
export const PROJECTION_SNAPSHOT_VERSION = 2
/** The version before the pieces of a turn: the same state when no turn was open. */
const VERSION_WITHOUT_PIECES = 1

/** A projected state saved at a committed sequence (`state.lastSeq`). */
export interface ProjectionSnapshot {
  version: number
  state: ProjectionState
}

const SESSION_PHASES: ReadonlySet<string> = new Set(['idle', 'turn', 'background'])

/**
 * The snapshot's state when it can stand in for replaying the journal of
 * `sessionId` up to `maxSeq` (a sink's cursor), else null: another version, another
 * session, ahead of what was committed, or not a state at all.
 */
export function restorableProjection(snapshot: unknown, sessionId: string, maxSeq: number): ProjectionState | null {
  if (!snapshot || typeof snapshot !== 'object') return null
  const { version, state } = snapshot as Partial<ProjectionSnapshot>
  if (!state || typeof state !== 'object') return null
  if (version !== PROJECTION_SNAPSHOT_VERSION && !(version === VERSION_WITHOUT_PIECES && state.openTurn === null)) return null
  if (state.sessionId !== sessionId || !Number.isSafeInteger(state.lastSeq) || state.lastSeq < 0 || state.lastSeq > maxSeq) return null
  if (!SESSION_PHASES.has(state.phase) || typeof state.processAlive !== 'boolean' || !Number.isFinite(state.liveSubagents)) return null
  if (!state.subagents || typeof state.subagents !== 'object' || Array.isArray(state.subagents)) return null
  if (state.openTurn !== null && (typeof state.openTurn !== 'object' || typeof state.openTurn.turnId !== 'string' || !state.openTurn.pieces)) return null
  return state
}

interface ReduceOptions {
  /**
   * The caller owns `state` and keeps only the result: sub-agent updates are
   * written into its `subagents` map instead of copying the whole map (a long
   * session has thousands of sub-agents and as many updates). A caller whose
   * commit of the result fails calls the result's `revert` to put the map back
   * as it was, so the event applies exactly as the first time on retry.
   */
  inPlace?: boolean
}

type ReduceResult =
  /** `revert`: with `inPlace`, undo the writes into the previous state's sub-agent map. */
  | { status: 'applied'; state: ProjectionState; ops: ProjectionOp[]; revert?: () => void }
  | { status: 'duplicate'; state: ProjectionState; ops: [] }
  | { status: 'gap'; state: ProjectionState; ops: []; expected: number }

const KNOWN: ReadonlySet<string> = new Set<string>([...KNOWN_EVENT_TYPES, ...OPTIONAL_EVENT_TYPES])

function phaseOp(state: ProjectionState): ProjectionOp {
  return { kind: 'resident.phase', phase: state.phase, liveSubagents: state.liveSubagents, processAlive: state.processAlive }
}

/** Writes a sub-agent: a new map (pure), or into the owned map with a way back. */
function putSubagent(state: ProjectionState, node: SubagentView, undo: Array<() => void> | null): void {
  if (!undo) {
    state.subagents = { ...state.subagents, [node.subagentId]: node }
    return
  }
  const map = state.subagents
  const id = node.subagentId
  const previous = Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined
  map[id] = node
  undo.push(() => {
    if (previous) map[id] = previous
    else delete map[id]
  })
}

/** What an event does to the pieces of the turn that is open; one of another turn does nothing to them. */
function movePieces(state: ProjectionState, turnId: string, ops: ProjectionOp[], move: (pieces: TurnPieces) => [TurnPieces, PieceChange[]]): void {
  const open = state.openTurn
  if (open?.turnId !== turnId) return
  const [pieces, changes] = move(open.pieces)
  state.openTurn = { ...open, pieces }
  for (const change of changes) ops.push({ kind: 'turn.piece', turnId, origin: open.origin, change })
}

export function reduceEnvelope(state: ProjectionState, envelope: SessionEventEnvelope, options: ReduceOptions = {}): ReduceResult {
  const undo: Array<() => void> | null = options.inPlace === true ? [] : null
  if (envelope.sessionId !== state.sessionId) throw new Error(`Event for ${envelope.sessionId} applied to ${state.sessionId}`)
  if (envelope.seq <= state.lastSeq) return { status: 'duplicate', state, ops: [] }
  if (envelope.seq !== state.lastSeq + 1) return { status: 'gap', state, ops: [], expected: state.lastSeq + 1 }
  const next: ProjectionState = { ...state, lastSeq: envelope.seq }
  const event = envelope.event
  if (!KNOWN.has(event.type)) return { status: 'applied', state: next, ops: [] }
  const ops: ProjectionOp[] = []
  switch (event.type) {
    case 'session.phase':
      next.phase = event.phase
      ops.push(phaseOp(next))
      break
    case 'session.process':
      next.processAlive = event.state === 'started'
      ops.push(phaseOp(next))
      if (event.state !== 'started') ops.push({ kind: 'process.ended', state: event.state, reason: typeof event.reason === 'string' ? event.reason : null, at: event.at, ...(event.limit && typeof event.limit === 'object' ? { limit: event.limit } : {}) })
      break
    case 'session.provider-ref':
      ops.push({ kind: 'provider.ref', providerSessionRef: event.providerSessionRef })
      break
    case 'session.updated':
      ops.push({ kind: 'session.updated', changes: event.changes, outcome: event.outcome, ...(event.reason ? { reason: event.reason } : {}) })
      break
    case 'session.closed':
      ops.push({ kind: 'session.closed', reason: event.reason })
      break
    case 'input.accepted':
      if (event.delivery === 'interrupt' && next.openTurn) next.openTurn = { ...next.openTurn, isCutByInput: true }
      ops.push({ kind: 'input.state', inputId: event.inputId, state: 'accepted', turnId: null, reason: null })
      break
    case 'input.state':
      // The agent reads here what the person sent in the middle: what it was saying or doing ends, and it goes on after it.
      if (event.state === 'started' && event.turnId !== undefined && next.openTurn && !next.openTurn.inputIds.includes(event.inputId)) movePieces(next, event.turnId, ops, (pieces) => boundary(pieces, event.at))
      ops.push({ kind: 'input.state', inputId: event.inputId, state: event.state, turnId: event.turnId ?? null, reason: event.reason ?? null })
      break
    case 'turn.started':
      next.openTurn = { turnId: event.turnId, origin: event.origin, startedAt: event.at, inputIds: [...event.inputIds], pieces: newTurn(event.turnId, event.at) }
      ops.push({ kind: 'turn.opened', turnId: event.turnId, origin: event.origin, inputIds: [...event.inputIds], triggeredBy: [...(event.trigger?.subagentIds ?? [])], at: event.at })
      break
    case 'turn.image':
      ops.push({ kind: 'turn.image', turnId: event.turnId, imageId: event.imageId, path: event.path, mimeType: event.mimeType, prompt: event.prompt ?? null })
      movePieces(next, event.turnId, ops, (pieces) => pictured(pieces, { image: { imageId: event.imageId, path: event.path, mimeType: event.mimeType, prompt: event.prompt ?? null }, at: event.at }))
      break
    case 'turn.output':
      ops.push({ kind: 'turn.delta', turnId: event.turnId, channel: event.channel, delta: event.delta })
      movePieces(next, event.turnId, ops, (pieces) => event.channel === 'text'
        ? said(pieces, { delta: event.delta, messageId: event.messageId ?? null, at: event.at })
        : thought(pieces, { text: event.delta, at: event.at }))
      break
    case 'turn.tool-input':
      if (workKindOf(event.name) !== 'plan') ops.push({ kind: 'turn.tool-input', turnId: event.turnId, origin: next.openTurn?.origin ?? 'user', toolUseId: event.toolUseId, name: event.name })
      break
    case 'turn.tool': {
      const { type: _type, at: _at, turnId, ...tool } = event
      ops.push({ kind: 'turn.tool', turnId, tool })
      movePieces(next, turnId, ops, (pieces) => tool.phase === 'started'
        ? callStarted(pieces, { id: tool.toolUseId, tool: tool.name, input: tool.input, at: event.at, seq: envelope.seq })
        : callEnded(pieces, { id: tool.toolUseId, state: callOutcome(tool), at: event.at, seq: envelope.seq }))
      break
    }
    case 'turn.completed': {
      const open = next.openTurn
      const heardAt = open?.pieces.at ?? event.at
      movePieces(next, event.turnId, ops, (pieces) => ended(pieces, {
        // The text of a turn that failed can be the error itself: that is not something the agent said.
        text: event.error && event.text.trim() === event.error.trim() ? '' : event.text,
        isCompleted: event.status === 'completed',
        at: event.status === 'interrupted' && Object.values(event.usage).every((value) => !value) ? heardAt : event.at,
      }))
      next.openTurn = null
      ops.push({ kind: 'turn.closed', turnId: event.turnId, origin: open?.origin ?? 'user', status: event.status, text: event.text, error: event.error ?? null, failure: event.failure ?? null, usage: event.usage, context: event.context ?? null, driver: next.driver ?? null, startedAt: open?.startedAt ?? event.at, heardAt, at: event.at, isCutByInput: open?.isCutByInput === true })
      break
    }
    case 'subagent.started': {
      const existing = next.subagents[event.subagentId]
      const node: SubagentView = existing
        ? { ...existing, phase: 'running', reason: null, endedAt: null, restarts: existing.restarts + (existing.phase === 'idle' ? 1 : 0) }
        : {
            subagentId: event.subagentId,
            parentId: event.parentId,
            kind: event.kind,
            agentType: event.agentType ?? null,
            description: event.description,
            phase: 'running',
            reason: null,
            restarts: 0,
            startedAt: event.at,
            endedAt: null,
            usage: null,
            toolUses: null,
            durationMs: null,
            resultSummary: null,
            launchedInTurnId: next.openTurn?.turnId ?? null,
            delegated: event.delegated ?? null,
          }
      putSubagent(next, node, undo)
      ops.push(existing ? { kind: 'subagent.upsert', subagent: node } : { kind: 'subagent.upsert', subagent: node, launched: true })
      break
    }
    case 'subagent.phase': {
      const node = next.subagents[event.subagentId]
      if (!node) break
      const live = event.phase === 'running'
      const updated: SubagentView = { ...node, phase: event.phase, reason: event.reason ?? (live ? null : node.reason), endedAt: live ? null : event.at }
      putSubagent(next, updated, undo)
      ops.push({ kind: 'subagent.upsert', subagent: updated })
      break
    }
    case 'subagent.usage': {
      const node = next.subagents[event.subagentId]
      if (!node) break
      const updated: SubagentView = { ...node, usage: event.usage, ...(event.consumed ? { consumed: event.consumed } : {}), ...(event.context ? { context: event.context } : {}), toolUses: event.toolUses ?? node.toolUses, durationMs: event.durationMs ?? node.durationMs }
      putSubagent(next, updated, undo)
      ops.push({ kind: 'subagent.upsert', subagent: updated })
      if (event.billing === 'separate' && node.delegated) ops.push({ kind: 'subagent.billed', subagentId: node.subagentId, driver: node.delegated.driver, model: event.usage.model ?? node.delegated.model, usage: event.usage, seq: envelope.seq, at: event.at })
      else if (event.billing !== 'separate') ops.push({ kind: 'subagent.metered', subagentId: node.subagentId, usage: event.usage, seq: envelope.seq, at: event.at })
      break
    }
    case 'subagent.result': {
      const node = next.subagents[event.subagentId]
      if (!node) break
      const updated: SubagentView = { ...node, resultSummary: event.summary }
      putSubagent(next, updated, undo)
      ops.push({ kind: 'subagent.upsert', subagent: updated })
      break
    }
    case 'subagent.output':
      ops.push({ kind: 'subagent.output', subagentId: event.subagentId, channel: event.channel, delta: event.delta ?? null, tool: event.tool ?? null, seq: envelope.seq })
      break
    case 'subagents.settled':
      next.liveSubagents = event.live
      ops.push(phaseOp(next))
      break
    case 'output.truncated':
      ops.push({ kind: 'notice', level: 'info', code: 'output_truncated', message: `${event.droppedEvents} output chunks (${event.droppedBytes} bytes) were not stored` })
      break
    case 'provider.diagnostic':
      if (event.level === 'warning') ops.push({ kind: 'notice', level: 'warning', code: event.code, message: event.message })
      break
    case 'provider.rate-limit':
      ops.push({ kind: 'rate-limit', driver: next.driver ?? null, rateLimit: event.rateLimit, at: event.at })
      break
    case 'session.opened':
      next.driver = event.driver
      break
    case 'notice.interruption':
      break
    case 'notice.seed':
      ops.push({ kind: 'seed.delivered', inputId: event.inputId, chars: typeof event.chars === 'number' ? event.chars : 0, at: event.at })
      break
  }
  return undo?.length ? { status: 'applied', state: next, ops, revert: () => { for (const step of undo.reverse()) step() } } : { status: 'applied', state: next, ops }
}
