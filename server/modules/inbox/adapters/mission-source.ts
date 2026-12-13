import type { DbInstance } from '../../../db'
import { inboxItemId, oneLine, toIso, type InboxItem, type InboxMissionCard } from '../domain'
import { replay, settle, type Settled } from '../../../util/event-loop-slices'

/**
 * Mission cards that wait for the person, read from the app database (missions
 * live above projects) for ONE project:
 *
 * - a ```rail-launch proposal or a ```flow-offer (Intent or implement) in an
 *   agent message of a mission pinned to the project, with no decision stored
 *   on the message (`agent_messages.intent`) and no message from the person
 *   after it (once they wrote again, they moved on: the card stays in the
 *   mission, not in the inbox);
 * - a `pr-ci-offer` system card about one of the project's deliveries that is
 *   still `offered` (its own state machine settles it; the newest copy per
 *   delivery wins);
 * - a mission whose provider could not be reached and that stopped waiting for
 *   the network on its own (`network-wait`, its wait in `desktop_settings`
 *   `mission_network_wait:<id>` with mode `manual`: the window ran out or its one
 *   retry was spent; missions/runtime/mission-network-wait.ts). A wait that still
 *   continues by itself, or that the person paused, needs nobody.
 *
 * A PR decision card is not listed: its delivery is already a review item.
 * Archived and deleted missions, and cards older than {@link MISSION_CARD_WINDOW_MS},
 * never count. At most 100 candidate messages of each family per project.
 *
 * Bounded reads: {@link readMissionCards} serves every project of a request
 * with three queries (one per card family), each walking the live missions and,
 * through `idx_agent_messages_conv (conversation_id, created_at)`, only their
 * messages inside the window. Each project still gets only its own cards.
 */

export const MISSION_CARD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** Candidate messages read per project and card family (newest first). */
const MAX_MESSAGES_PER_PROJECT = 100

export interface MissionCardHandle {
  project: { id: string; name: string }
  db: DbInstance
}

interface MessageRow {
  id: string
  conversation_id: string
  content: string
  intent: string | null
  created_at: string
  title: string | null
}

interface ProposalRow extends MessageRow {
  project_id: string
}

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

function fences(content: string, tag: string): unknown[] {
  if (!content.includes('```' + tag)) return []
  const re = new RegExp('```' + tag + '[^\\S\\n]*\\n([\\s\\S]*?)\\n[^\\S\\n]*```', 'g')
  const out: unknown[] = []
  let match: RegExpExecArray | null
  while ((match = re.exec(content)) !== null) {
    try { out.push(JSON.parse(match[1])) } catch { out.push(null) }
  }
  return out
}

function ticketIdsOf(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const out: number[] = []
  for (const item of value) {
    const n = typeof item === 'number' ? item : typeof item === 'string' ? Number(item.trim().replace(/^#/, '')) : NaN
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n)
  }
  return out
}

/** Decisions stored on the message: `<kind>:<proposalIndex>`. */
function decided(raw: string | null): Set<string> {
  const out = new Set<string>()
  if (!raw) return out
  try {
    const parsed = JSON.parse(raw) as unknown
    for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
      const row = record(entry)
      if (typeof row.kind === 'string' && typeof row.proposalIndex === 'number') out.add(`${row.kind}:${row.proposalIndex}`)
    }
  } catch { /* an unreadable decision column decides nothing */ }
  return out
}

const specsLabel = (ids: readonly number[]) => `${ids.slice(0, 3).map((id) => `#${id}`).join(', ')}${ids.length > 3 ? ` +${ids.length - 3}` : ''}`

type CardProject = MissionCardHandle['project']

function item(project: CardProject, row: Pick<MessageRow, 'conversation_id' | 'title'>, card: InboxMissionCard, detail: string | null, at: string, version: string): InboxItem {
  return {
    id: inboxItemId(project.id, 'mission', card.id),
    projectId: project.id,
    projectName: project.name,
    kind: 'mission',
    title: oneLine(row.title, 80) ?? 'Mission',
    detail,
    at,
    version,
    action: 'open-mission',
    subjectId: card.id,
    conversationId: row.conversation_id,
    diagnosis: null,
    card,
  }
}

/** One project's mission cards (see {@link readMissionCards} to serve several at once). */
export function missionCardItems(handle: MissionCardHandle, nowMs: number): InboxItem[] {
  return readMissionCards(handle.db, [handle.project], nowMs).get(handle.project.id) ?? []
}

/**
 * Every listed project's mission cards, in three reads of the app database
 * however many projects there are; the map holds an entry (maybe empty) per
 * project, and a project's entry holds only its own cards. `CROSS JOIN` keeps
 * the live missions as the outer loop, so each mission's window is an index
 * range instead of a scan of every message ever written.
 */
export function readMissionCards(db: DbInstance, projects: readonly CardProject[], nowMs: number): Map<string, InboxItem[]> {
  const out = new Map<string, InboxItem[]>(projects.map((project) => [project.id, []]))
  if (projects.length === 0) return out
  const nowIso = new Date(nowMs).toISOString()
  const since = new Date(nowMs - MISSION_CARD_WINDOW_MS).toISOString()
  // An index-range lower bound on (conversation_id, created_at): the day prefix is the same in both stored
  // formats ('YYYY-MM-DD HH:MM:SS' and ISO), so it never drops a row the exact julianday check keeps.
  const sinceDay = since.slice(0, 10)
  const byId = new Map(projects.map((project) => [project.id, project]))

  // A later message from the person starts no earlier than the day before the card (UTC dates): the same
  // kind of index-range bound for the NOT EXISTS, which otherwise reads every message of the mission.
  const proposals = db.prepare(`
    SELECT m.id, m.conversation_id, m.content, m.intent, m.created_at, c.title, c.pinned_project_id AS project_id
    FROM agent_conversations c
    CROSS JOIN agent_messages m ON m.conversation_id = c.id AND m.created_at >= ?
    WHERE c.pinned_project_id IN (SELECT value FROM json_each(?)) AND c.deleted_at IS NULL AND c.archived_at IS NULL
      AND m.role = 'assistant'
      AND julianday(m.created_at) >= julianday(?)
      AND (instr(m.content, '\`\`\`rail-launch') > 0 OR instr(m.content, '\`\`\`flow-offer') > 0)
      AND NOT EXISTS (
        SELECT 1 FROM agent_messages u
        WHERE u.conversation_id = m.conversation_id AND u.role = 'user'
          AND u.created_at >= date(m.created_at, '-1 day')
          AND julianday(u.created_at) > julianday(m.created_at))
    ORDER BY m.created_at DESC
  `).all(sinceDay, JSON.stringify(projects.map((project) => project.id)), since) as ProposalRow[]
  const proposalsTaken = new Map<string, number>()
  for (const row of proposals) {
    const project = byId.get(row.project_id)
    if (!project) continue
    const taken = proposalsTaken.get(project.id) ?? 0
    if (taken >= MAX_MESSAGES_PER_PROJECT) continue
    proposalsTaken.set(project.id, taken + 1)
    const own = out.get(project.id)!
    const done = decided(row.intent)
    const at = toIso(row.created_at, nowIso)
    fences(row.content, 'rail-launch').forEach((raw, index) => {
      if (done.has(`rail-launch:${index}`)) return
      const data = record(raw)
      const ticketIds = ticketIdsOf(data.ticketIds ?? data.specs ?? data.tickets)
      // An unreadable proposal is shown as unreadable in the mission and cannot be launched.
      if (!ticketIds.length) return
      own.push(item(project, row, { id: `${row.id}:rail-launch:${index}`, kind: 'rail-launch', ticketIds }, specsLabel(ticketIds), at, 'rail-launch:pending'))
    })
    fences(row.content, 'flow-offer').forEach((raw, index) => {
      if (done.has(`flow-offer:${index}`)) return
      const idea = typeof record(raw).idea === 'string' ? oneLine(record(raw).idea as string) : null
      if (!idea) return
      own.push(item(project, row, { id: `${row.id}:flow-offer:${index}`, kind: 'flow-offer' }, idea, at, 'flow-offer:pending'))
    })
  }

  const offers = db.prepare(`
    SELECT m.id, m.conversation_id, m.content, NULL AS intent, m.created_at, c.title
    FROM agent_conversations c
    CROSS JOIN agent_messages m ON m.conversation_id = c.id AND m.created_at >= ?
    WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND m.role = 'system'
      AND julianday(m.created_at) >= julianday(?)
      AND instr(m.content, '"pr-ci-offer"') > 0 AND instr(m.content, '"offered"') > 0
    ORDER BY m.created_at DESC
  `).all(sinceDay, since) as MessageRow[]
  const parsed = new Map<string, Row | null>()
  const dataOf = (row: MessageRow): Row | null => {
    if (!parsed.has(row.id)) {
      try { parsed.set(row.id, record(JSON.parse(row.content))) } catch { parsed.set(row.id, null) }
    }
    return parsed.get(row.id) ?? null
  }
  for (const project of projects) {
    const own = out.get(project.id)!
    const seen = new Set<string>()
    let taken = 0
    for (const row of offers) {
      // The project's own candidates: the newest messages that name it (the offer's projectId is checked below).
      if (!row.content.includes(project.id)) continue
      if (taken++ >= MAX_MESSAGES_PER_PROJECT) break
      const data = dataOf(row)
      if (!data || data.kind !== 'pr-ci-offer' || data.state !== 'offered' || data.projectId !== project.id) continue
      const delivery = typeof data.prDeliveryId === 'string' ? data.prDeliveryId : null
      const key = delivery ?? String(data.admissionId ?? row.id)
      if (seen.has(key)) continue
      seen.add(key)
      const prNumber = typeof data.prNumber === 'number' ? data.prNumber : undefined
      const card: InboxMissionCard = { id: `${row.id}:pr-ci-offer:0`, kind: 'pr-ci-offer', ...(prNumber ? { prNumber } : {}), ...(delivery ? { prDeliveryId: delivery } : {}) }
      const at = toIso(typeof data.at === 'string' ? data.at : row.created_at, nowIso)
      own.push(item(project, row, card, prNumber ? `PR #${prNumber}` : null, at, `pr-ci-offer:offered:${at}`))
    }
  }

  // Missions that stopped waiting for their provider's network: the person retries, or stops waiting.
  const waits = db.prepare(`
    SELECT s.value, c.id AS conversation_id, c.title, c.pinned_project_id AS project_id
    FROM desktop_settings s
    JOIN agent_conversations c ON c.id = substr(s.key, ${'mission_network_wait:'.length + 1})
    WHERE s.key LIKE 'mission_network_wait:%' AND c.pinned_project_id IN (SELECT value FROM json_each(?))
      AND c.deleted_at IS NULL AND c.archived_at IS NULL
  `).all(JSON.stringify(projects.map((project) => project.id))) as Array<{ value: string; conversation_id: string; title: string | null; project_id: string }>
  for (const row of waits) {
    const project = byId.get(row.project_id)
    let wait: Row
    try { wait = record(JSON.parse(row.value)) } catch { continue }
    if (!project || wait.mode !== 'manual' || typeof wait.key !== 'string' || typeof wait.since !== 'string') continue
    const provider = typeof wait.provider === 'string' ? wait.provider : undefined
    const card: InboxMissionCard = { id: `${wait.key}:network-wait:0`, kind: 'network-wait', ...(provider ? { provider } : {}) }
    const resumes = typeof wait.resumes === 'number' ? wait.resumes : 0
    out.get(project.id)!.push(item(project, row, card, oneLine(typeof wait.reason === 'string' ? wait.reason : null, 160), toIso(wait.since, nowIso), `network-wait:${wait.key}:${resumes}`))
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
