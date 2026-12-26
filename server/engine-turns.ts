/** The last turns of an engine on this computer, whoever asked for them: how they ended says whether it takes work now (harness/domain/engine-wait.ts). */
import type { DbInstance } from './db'
import { ANSWERED_AFTER, type EngineTurn, type WaitReason } from './modules/harness/domain/engine-wait'
import { resolveResetText } from './modules/provider-quota/domain'
import { extractLimitReset } from './provider-limit'

interface Row { conversation_id: string; started_at: string; finished_at: string; status: string; failed_why: WaitReason | null; failed_with: string | null; model: string | null }
// A turn that failed says no model: it is the one of its conversation. A review has its own.
const COLUMNS = "conversation_id, started_at, finished_at, status, failed_why, failed_with, CASE WHEN surface = 'spec-review' THEN model ELSE COALESCE((SELECT model FROM agent_conversations WHERE id = conversation_id), model) END AS model"
// A review that was answered says that its engine works. One that was not leaves no row, or one without its reason.
const ANSWERS = "(surface IN ('agent-chat', 'flow') OR (surface = 'spec-review' AND status = 'success'))"
function asTurn({ conversation_id: conversationId, started_at: startedAt, finished_at: endedAt, status, failed_why: why, failed_with: said, model }: Row): EngineTurn {
  const until = why === 'quota' ? resolveResetText(extractLimitReset(said ?? ''), Date.parse(endedAt)) : null
  return { conversationId, startedAt, endedAt, ok: status === 'success', why, ...(said ? { said } : {}), ...(model ? { model } : {}), ...(until ? { until } : {}) }
}

/** More than the tries of a whole day. They come as they were written, the last one first: a clock that is put back does not change that. */
const LAST = 100
export function engineTurnsOf(db: DbInstance): (providerId: string) => EngineTurn[] {
  const read = db.prepare(`SELECT ${COLUMNS} FROM agent_invocations WHERE provider = ? AND ${ANSWERS} AND finished_at IS NOT NULL AND status != 'aborted' ORDER BY rowid DESC LIMIT ${LAST}`)
  return providerId => (read.all(providerId) as Row[]).map(asTurn)
}

/** The last turns of one conversation. */
export function turnsOf(db: DbInstance): (conversationId: string) => EngineTurn[] {
  const read = db.prepare(`SELECT ${COLUMNS} FROM agent_invocations WHERE conversation_id = ? AND surface IN ('agent-chat', 'flow') AND finished_at IS NOT NULL AND status != 'aborted' ORDER BY rowid DESC LIMIT 20`)
  return conversationId => (read.all(conversationId) as Row[]).map(asTurn)
}

/** What the turns of a conversation took since a moment: without what this computer slept in the middle of them, and without the ones that nobody answered. */
export function workedIn(db: DbInstance): (conversationId: string, since: string, lost: (from: number, to: number) => number) => number {
  const read = db.prepare("SELECT started_at, finished_at, duration_ms FROM agent_invocations WHERE conversation_id = ? AND surface IN ('agent-chat', 'flow') AND started_at >= ? AND finished_at IS NOT NULL AND NOT (failed_why IS NOT NULL AND COALESCE(duration_ms, 0) <= ?)")
  return (conversationId, since, lost) => (read.all(conversationId, since, ANSWERED_AFTER) as Array<{ started_at: string; finished_at: string; duration_ms: number | null }>)
    .reduce((sum, turn) => sum + Math.max(0, (turn.duration_ms ?? 0) - lost(Date.parse(turn.started_at), Date.parse(turn.finished_at))), 0)
}

/** When the agent of a conversation answered last: its last turn ended then. */
export function lastSaidIn(db: DbInstance): (conversationId: string) => string | null {
  const read = db.prepare('SELECT MAX(finished_at) AS at FROM agent_invocations WHERE conversation_id = ?')
  return conversationId => (read.get(conversationId) as { at: string | null }).at
}
