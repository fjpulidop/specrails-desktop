// ─── "Jump back in": the first group of the empty command palette ─────────────
// The most recently active missions, newest first (the open project's newest in
// front), capped. What needs the person is the inbox's list, not this one: the
// palette shows a single "N things need you" row that opens it. Pure: the
// palette feeds it what its contexts already hold (no fetch of its own) and
// freezes the order for one opening (`refreshJumpEntries`).

import type { RunState } from '../ui/run-state/run-state'
import type { AgentConversation } from '../../features/missions/lib/agent-api'
import { missionRowRunState, type MissionRowSignal } from '../../features/missions/lib/mission-run-state'
import { parseTimestampMs } from '../../lib/relative-time'

type MissionAttentionKind = NonNullable<MissionRowSignal['attention']>

/** Rows in the group; each gets ⌘1…⌘6 (Ctrl+1… off macOS). */
export const JUMP_BACK_IN_MAX = 6

export interface JumpEntry {
  kind: 'mission'
  /** `mission:<id>`: stable across refreshes. */
  key: string
  id: string
  title: string | null
  /** Epoch ms of the last activity (NaN-safe: unknown sorts last). */
  at: number
  /** The row's lamp; null for an idle mission (the row shows the mission itself). */
  state: RunState | null
  /** The project the mission is pinned to; null for a mission not pinned to one. */
  projectId: string | null
  /** Another computer of the person has it: it has no lamp of its own here. */
  elsewhere?: AgentConversation['elsewhere']
}

export type JumpMission = Pick<AgentConversation, 'id' | 'title' | 'pinned_project_id' | 'updated_at' | 'elsewhere'> & { archivedAt?: string | null }

export interface JumpSources {
  missions: readonly JumpMission[]
  /** Missions where something waits for the person, and why. */
  attention: ReadonlySet<string>
  attentionKinds?: ReadonlyMap<string, MissionAttentionKind>
  streaming: ReadonlySet<string>
  unread: ReadonlySet<string>
  /**
   * The open project. The newest row of this project (or of a
   * mission pinned to no project) leads, so Enter right after opening the
   * palette stays here; the rest keeps its newest-first order.
   */
  activeProjectId?: string | null
}

const ms = (raw: string | null | undefined): number => {
  const value = raw ? parseTimestampMs(raw) : Number.NaN
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY
}

const newestFirst = (a: JumpEntry, b: JumpEntry): number => (b.at === a.at ? 0 : b.at > a.at ? 1 : -1)

/** Newest first, with the open project's newest row moved to the front. */
function recentOrder(entries: JumpEntry[], activeProjectId: string | null | undefined): JumpEntry[] {
  const sorted = [...entries].sort(newestFirst)
  if (activeProjectId === undefined) return sorted
  const index = sorted.findIndex((e) => e.projectId === null || e.projectId === activeProjectId)
  if (index <= 0) return sorted
  const [here] = sorted.splice(index, 1)
  return [here!, ...sorted]
}

function missionEntry(mission: JumpMission, src: JumpSources): JumpEntry {
  const attention = src.attention.has(mission.id) ? src.attentionKinds?.get(mission.id) ?? 'decision' : null
  const unread = src.unread.has(mission.id)
  // At work is of the computer that has it. What waits is said by `attention`, which knows whose it is; a reply that nobody has read here is still unread.
  const state = missionRowRunState({ attention, streaming: !mission.elsewhere && src.streaming.has(mission.id), unread })
  return {
    kind: 'mission', key: `mission:${mission.id}`, id: mission.id,
    at: ms(mission.updated_at), state, projectId: mission.pinned_project_id ?? null, title: mission.title,
    ...(mission.elsewhere ? { elsewhere: mission.elsewhere } : {}),
  }
}

/**
 * The group: the most recently active missions (not archived), newest first
 * with the open project's newest row in front, at most `max`. A mission waiting
 * on the person keeps its lamp; it is not moved ahead of the rest.
 */
export function buildJumpBackIn(src: JumpSources, max = JUMP_BACK_IN_MAX): JumpEntry[] {
  const live = src.missions.filter((m) => !m.archivedAt).map((m) => missionEntry(m, src))
  const out: JumpEntry[] = []
  for (const entry of recentOrder(live, src.activeProjectId)) {
    if (out.length >= Math.max(0, max)) break
    if (out.some((e) => e.key === entry.key)) continue
    out.push(entry)
  }
  return out
}

/**
 * The frozen rows with today's data: the order (and the rows) chosen when the
 * palette opened stay; state, title and project update in place. A row whose
 * mission is gone keeps its last known look (opening it falls back to the
 * regular mission handler).
 */
export function refreshJumpEntries(frozen: readonly JumpEntry[], src: JumpSources): JumpEntry[] {
  if (frozen.length === 0) return []
  const wanted = new Set(frozen.map((e) => e.key))
  const current = new Map<string, JumpEntry>()
  for (const mission of src.missions) if (wanted.has(`mission:${mission.id}`)) current.set(`mission:${mission.id}`, missionEntry(mission, src))
  return frozen.map((e) => current.get(e.key) ?? e)
}
