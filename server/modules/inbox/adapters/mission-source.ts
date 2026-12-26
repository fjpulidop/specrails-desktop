import type { DbInstance } from '../../../db'
import { inboxItemId, oneLine, toIso, type InboxItem, type InboxMissionCard } from '../domain'
import { replay, settle, type Settled } from '../../../util/event-loop-slices'

/**
 * Mission cards that wait for the person, read from the app database (missions
 * live above projects) for ONE project: a mission whose provider could not be
 * reached and that stopped waiting for the network on its own (`network-wait`,
 * its wait in `desktop_settings` `mission_network_wait:<id>` with mode
 * `manual`: the window ran out or its one retry was spent;
 * missions/runtime/mission-network-wait.ts). A wait that still continues by
 * itself, or that the person paused, needs nobody. Archived and deleted
 * missions never count, nor those that another computer has.
 *
 * {@link readMissionCards} serves every project of a request with one query;
 * each project still gets only its own cards.
 */

interface MissionCardHandle {
  project: { id: string; name: string }
  db: DbInstance
}

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}





type CardProject = MissionCardHandle['project']

/** No detail: the provider's own error is in English and says less than the card. Whoever shows it has the words. */
function item(project: CardProject, row: { conversation_id: string; title: string | null }, card: InboxMissionCard, at: string, version: string): InboxItem {
  const title = oneLine(row.title, 80)
  return {
    id: inboxItemId(project.id, 'mission', card.id),
    projectId: project.id,
    projectName: project.name,
    kind: 'mission',
    ...(title ? { title } : { title: 'Untitled mission', untitled: true }),
    detail: null,
    at,
    version,
    action: 'open-mission',
    subjectId: card.id,
    conversationId: row.conversation_id,
    card,
  }
}

/** One project's mission cards (see {@link readMissionCards} to serve several at once). */
export function missionCardItems(handle: MissionCardHandle, nowMs: number): InboxItem[] {
  return readMissionCards(handle.db, [handle.project], nowMs).get(handle.project.id) ?? []
}

/** Every listed project's mission cards, in one read of the app database; the map holds an entry (maybe empty) per project. */
function readMissionCards(db: DbInstance, projects: readonly CardProject[], nowMs: number): Map<string, InboxItem[]> {
  const out = new Map<string, InboxItem[]>(projects.map((project) => [project.id, []]))
  if (projects.length === 0) return out
  const nowIso = new Date(nowMs).toISOString()
  const byId = new Map(projects.map((project) => [project.id, project]))

  // Missions that stopped waiting for their provider's network: the person retries, or stops waiting.
  const waits = db.prepare(`
    SELECT s.value, c.id AS conversation_id, c.title, c.pinned_project_id AS project_id
    FROM desktop_settings s
    JOIN agent_conversations c ON c.id = substr(s.key, ${'mission_network_wait:'.length + 1})
    WHERE s.key LIKE 'mission_network_wait:%' AND c.pinned_project_id IN (SELECT value FROM json_each(?))
      AND c.deleted_at IS NULL AND c.archived_at IS NULL AND c.home_computer IS NULL
  `).all(JSON.stringify(projects.map((project) => project.id))) as Array<{ value: string; conversation_id: string; title: string | null; project_id: string }>
  for (const row of waits) {
    const project = byId.get(row.project_id)
    let wait: Row
    try { wait = record(JSON.parse(row.value)) } catch { continue }
    if (!project || wait.mode !== 'manual' || typeof wait.key !== 'string' || typeof wait.since !== 'string') continue
    const provider = typeof wait.provider === 'string' ? wait.provider : undefined
    const card: InboxMissionCard = { id: `${wait.key}:network-wait:0`, kind: 'network-wait', ...(provider ? { provider } : {}) }
    const resumes = typeof wait.resumes === 'number' ? wait.resumes : 0
    out.get(project.id)!.push(item(project, row, card, toIso(wait.since, nowIso), `network-wait:${wait.key}:${resumes}`))
  }
  return out
}

/**
 * One read of the app database for every project of a request: the first
 * project to ask reads them all and each gets only its own cards. A failed
 * read fails every project's missions alike (each source isolates it), as
 * separate reads of the same database would.
 */
export function sharedMissionCards(db: DbInstance, projects: readonly CardProject[]): (projectId: string, nowMs: number) => InboxItem[] {
  let read: Settled<Map<string, InboxItem[]>> | null = null
  return (projectId, nowMs) => {
    read ??= settle(() => readMissionCards(db, projects, nowMs))
    return [...(replay(read).get(projectId) ?? [])]
  }
}
