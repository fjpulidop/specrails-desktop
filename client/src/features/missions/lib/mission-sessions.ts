import { parseTimestampMs } from '../../../lib/relative-time'
import type { AgentSessionState, AgentSubagent, AgentSubagentEvent, AgentSubagentTool } from './agent-api'

/**
 * Client view of a mission's Core agent session: resident phase, sub-agent
 * tree, a bounded live tail per sub-agent and whether the agent runs a turn on
 * its own after background work (what it says there is in the live store). Pure reducer over server events/snapshots so the
 * provider stays thin and every transition is unit-testable.
 */
export interface BackgroundTurnView {
  turnId: string
  /** `user`: Core runs a message the person steered in while the agent worked on its own. */
  origin: 'subagent' | 'system' | 'user'
  triggeredBy: string[]
}

/** Something the user should know about the mission's session (host trouble, policy enforcement). */
export interface SessionNotice {
  id: string
  code: string
  level: 'info' | 'warning' | 'error'
  message: string
  /** Host scope the notice is about, when it concerns the session host. */
  scope: string | null
  /** Provider the notice is about (sub-agent runtime notices). */
  provider?: string | null
}

const MAX_NOTICES = 5

export interface MissionSessionView {
  residentPhase: 'idle' | 'turn' | 'background'
  processAlive: boolean
  liveSubagents: number
  subagents: Record<string, AgentSubagent>
  /** Last live events per sub-agent (bounded); the drawer pages older history over HTTP. */
  liveEvents: Record<string, AgentSubagentEvent[]>
  backgroundTurn: BackgroundTurnView | null
  /** A settings change the session will apply once background work finishes. */
  deferredChanges: Record<string, unknown> | null
  notices: SessionNotice[]
  loaded: boolean
}

export type MissionSessionsState = ReadonlyMap<string, MissionSessionView>

export const MAX_LIVE_EVENTS_PER_SUBAGENT = 200

export function emptySession(): MissionSessionView {
  return { residentPhase: 'idle', processAlive: false, liveSubagents: 0, subagents: {}, liveEvents: {}, backgroundTurn: null, deferredChanges: null, notices: [], loaded: false }
}

export interface SessionWsMessage {
  type: string
  conversationId?: string
  phase?: 'idle' | 'turn' | 'background'
  liveSubagents?: number
  processAlive?: boolean
  subagent?: AgentSubagent
  subagentId?: string
  seq?: number
  channel?: 'text' | 'tool'
  delta?: string
  tool?: AgentSubagentTool
  turnId?: string
  origin?: 'user' | 'subagent' | 'system'
  triggeredBy?: string[]
  outcome?: 'applied' | 'deferred'
  changes?: Record<string, unknown>
  level?: 'info' | 'warning' | 'error'
  code?: string | null
  message?: string
  scope?: string
  /** Provider a sub-agent notice is about. */
  provider?: string
  status?: string
  timestamp?: string
}

function update(state: MissionSessionsState, conversationId: string, change: (view: MissionSessionView) => MissionSessionView): MissionSessionsState {
  const next = new Map(state)
  next.set(conversationId, change(state.get(conversationId) ?? emptySession()))
  return next
}

/** Apply one WebSocket message; unrelated messages return the same state object. */
export function applySessionMessage(state: MissionSessionsState, message: SessionWsMessage): MissionSessionsState {
  // App-level host status: a scope that is ready again clears its host notices everywhere.
  if (message.type === 'agent_sessions_host') {
    if (message.status !== 'ready' || !message.scope) return state
    return clearScopeNotices(state, message.scope)
  }
  const conversationId = message.conversationId
  if (!conversationId) return state
  switch (message.type) {
    case 'agent_resident_state':
      return update(state, conversationId, (view) => ({
        ...view,
        residentPhase: message.phase ?? view.residentPhase,
        processAlive: message.processAlive ?? view.processAlive,
        liveSubagents: message.liveSubagents ?? view.liveSubagents,
      }))
    case 'agent_subagent': {
      const subagent = message.subagent
      if (!subagent) return state
      return update(state, conversationId, (view) => ({ ...view, subagents: { ...view.subagents, [subagent.subagentId]: subagent } }))
    }
    case 'agent_subagent_event': {
      const subagentId = message.subagentId
      if (!subagentId || typeof message.seq !== 'number' || !message.channel) return state
      const event: AgentSubagentEvent = { seq: message.seq, channel: message.channel, delta: message.delta ?? null, tool: message.tool ?? null, ...(message.timestamp ? { createdAt: message.timestamp } : {}) }
      return update(state, conversationId, (view) => {
        const current = view.liveEvents[subagentId] ?? []
        if (current.some((existing) => existing.seq === event.seq)) return view
        return { ...view, liveEvents: { ...view.liveEvents, [subagentId]: [...current, event].slice(-MAX_LIVE_EVENTS_PER_SUBAGENT) } }
      })
    }
    case 'agent_turn_started':
      if (!message.turnId || (message.origin !== 'subagent' && message.origin !== 'system' && message.origin !== 'user')) return state
      return update(state, conversationId, (view) => ({ ...view, backgroundTurn: { turnId: message.turnId!, origin: message.origin as BackgroundTurnView['origin'], triggeredBy: message.triggeredBy ?? [] } }))
    case 'agent_turn_done':
      return update(state, conversationId, (view) => view.backgroundTurn?.turnId === message.turnId ? { ...view, backgroundTurn: null } : view)
    case 'agent_session_notice': {
      // The status line says that the provider is trying again, and what could not be read of it says nothing to anybody.
      if (!message.code || message.code === 'provider.retrying' || message.code === 'provider.unparseable') return state
      const notice: SessionNotice = {
        id: `${message.code}:${message.timestamp ?? Date.now()}`,
        code: message.code,
        level: message.level ?? 'warning',
        message: message.message ?? message.code,
        scope: message.scope ?? null,
        ...(message.provider ? { provider: message.provider } : {}),
      }
      return update(state, conversationId, (view) => {
        // One notice per code: a repeat refreshes it instead of stacking.
        const others = view.notices.filter((existing) => existing.code !== notice.code)
        return { ...view, notices: [...others, notice].slice(-MAX_NOTICES) }
      })
    }
    case 'agent_session_updated':
      return update(state, conversationId, (view) => ({ ...view, deferredChanges: message.outcome === 'deferred' ? { ...(view.deferredChanges ?? {}), ...(message.changes ?? {}) } : null }))
    default:
      return state
  }
}

/** The user dismissed a notice. */
export function dismissSessionNotice(state: MissionSessionsState, conversationId: string, noticeId: string): MissionSessionsState {
  const view = state.get(conversationId)
  if (!view || !view.notices.some((notice) => notice.id === noticeId)) return state
  return update(state, conversationId, (current) => ({ ...current, notices: current.notices.filter((notice) => notice.id !== noticeId) }))
}

function clearScopeNotices(state: MissionSessionsState, scope: string): MissionSessionsState {
  let next: Map<string, MissionSessionView> | null = null
  for (const [conversationId, view] of state) {
    if (!view.notices.some((notice) => notice.scope === scope)) continue
    next ??= new Map(state)
    next.set(conversationId, { ...view, notices: view.notices.filter((notice) => notice.scope !== scope) })
  }
  return next ?? state
}

/** Replace a mission's state with authoritative server state (load or reconnect). */
export function applySessionSnapshot(state: MissionSessionsState, conversationId: string, snapshot: AgentSessionState | null): MissionSessionsState {
  return update(state, conversationId, (view) => {
    if (!snapshot) return { ...view, loaded: true }
    const subagents = Object.fromEntries(snapshot.subagents.map((node) => [node.subagentId, node]))
    return {
      ...view,
      residentPhase: snapshot.residentPhase,
      processAlive: snapshot.processAlive,
      liveSubagents: snapshot.liveSubagents,
      // Keep rows not in this (possibly partial) snapshot: a reconnect lists live ones only.
      subagents: { ...view.subagents, ...subagents },
      loaded: true,
    }
  })
}

/** Missions the server reports as idle after a reconnect lose stale live markers. */
export function settleMissingSessions(state: MissionSessionsState, liveConversationIds: ReadonlySet<string>): MissionSessionsState {
  let next: Map<string, MissionSessionView> | null = null
  for (const [conversationId, view] of state) {
    if (liveConversationIds.has(conversationId) || (view.residentPhase === 'idle' && view.liveSubagents === 0 && !view.backgroundTurn)) continue
    next ??= new Map(state)
    next.set(conversationId, { ...view, residentPhase: 'idle', liveSubagents: 0, backgroundTurn: null })
  }
  return next ?? state
}

export function isLiveSubagent(node: AgentSubagent): boolean {
  return node.phase === 'running'
}

export function isInterruptedSubagent(node: AgentSubagent): boolean {
  return node.phase === 'interrupted' || node.phase === 'stopped' || node.phase === 'killed'
}

/** A command of the agent's own shell: its engine tells it as it tells an agent. */
export function isShellCommand(node: AgentSubagent): boolean {
  return node.agentType === 'shell'
}

/** A command is a step of its turn, and the line of that turn has it, unless it was left running: in the background, or when its turn was over. */
function isStepOfItsTurn(node: AgentSubagent, phase: MissionSessionView['residentPhase']): boolean {
  return isShellCommand(node) && node.kind === 'foreground' && !(isLiveSubagent(node) && phase === 'background')
}

interface SubagentPlacement {
  /** The agents launched from each thing of the conversation, by its key. */
  under: ReadonlyMap<string, AgentSubagent[]>
  /** At work for the turn that runs, or with nothing above them yet: they go at the end. */
  atEnd: AgentSubagent[][]
  /** What launched them, by its key, wherever they are drawn. A command in the background is not an agent. */
  launchedFrom: ReadonlySet<string>
}
const NOWHERE: SubagentPlacement = { under: new Map(), atEnd: [], launchedFrom: new Set() }

/**
 * Where the agents that a mission launched are drawn, once: under what the agent was doing when it launched them (the
 * last thing of that turn that had begun), and at the end, in view, while that turn runs and they work. The ones of a
 * turn that is not among what is drawn go where their time says.
 */
export function placeSubagents(
  view: MissionSessionView | undefined,
  items: ReadonlyArray<{ key: string; row: { created_at: string; core_turn_id?: string } }>,
  runningTurns: ReadonlySet<string>,
): SubagentPlacement {
  const nodes = view ? Object.values(view.subagents).filter((node) => !isStepOfItsTurn(node, view.residentPhase)).sort((a, b) => a.startedAt.localeCompare(b.startedAt)) : []
  if (!nodes.length) return NOWHERE
  const byTurn = new Map<string, number[]>()
  for (const [index, { row }] of items.entries()) if (row.core_turn_id) byTurn.set(row.core_turn_id, [...(byTurn.get(row.core_turn_id) ?? []), index])
  const all = items.map((_, index) => index)
  const begunBy = (places: number[], at: number): number | undefined => {
    for (let i = places.length - 1; i >= 0; i--) if (parseTimestampMs(items[places[i]].row.created_at) <= at) return places[i]
  }
  const placeOf = new Map<string, string | null>()
  const groups = new Map<string | null, AgentSubagent[]>()
  for (const node of nodes) {
    const own = node.launchedInTurnId ? byTurn.get(node.launchedInTurnId) : undefined
    const at = Date.parse(node.startedAt)
    const parent = node.parentId ? placeOf.get(node.parentId) : undefined
    const index = begunBy(own ?? all, at) ?? own?.[0]
    const place = parent !== undefined ? parent : index === undefined ? null : items[index].key
    placeOf.set(node.subagentId, place)
    groups.set(place, [...(groups.get(place) ?? []), node])
  }
  const under = new Map<string, AgentSubagent[]>()
  const atEnd: AgentSubagent[][] = []
  const launchedFrom = new Set<string>()
  for (const [place, group] of groups) {
    if (place !== null && !group.every(isShellCommand)) launchedFrom.add(place)
    const isAtWork = group.some((node) => isLiveSubagent(node) && !!node.launchedInTurnId && runningTurns.has(node.launchedInTurnId))
    if (place === null || isAtWork) atEnd.push(group)
    else under.set(place, group)
  }
  return { under, atEnd, launchedFrom }
}
