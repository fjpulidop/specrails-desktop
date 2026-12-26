/**
 * How the last turn of a conversation failed, when it did, as the conversation itself tells it (its `turn-end` row): for
 * whoever keeps an agent going with nobody there, and has to know that trying again changes nothing.
 */
import type { DbInstance } from '../../../db'
import { passingFailure } from '../../../turn-failure'

/** `signin`: its provider asks for a session. `notStarted`: its program does not run here. `silent`: it said nothing. `failed`: any other, in the words of `said`. */
export interface LastTurnFailure { code: 'signin' | 'notStarted' | 'silent' | 'failed'; said: string }

/** Null: it ended well or somebody cut it, a tool of its work took too long, or what held it passes by itself (its usage limit, the network), which has a row of its own. */
export function lastTurnFailure(db: DbInstance, conversationId: string, since: string): LastTurnFailure | null {
  const turn = db.prepare("SELECT status, started_at AS startedAt FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND surface IN ('agent-chat', 'flow') AND finished_at IS NOT NULL ORDER BY finished_at DESC, rowid DESC LIMIT 1")
    .get(conversationId, since) as { status: string; startedAt: string } | undefined
  if (turn?.status !== 'failed') return null
  const row = db.prepare("SELECT content FROM agent_messages WHERE conversation_id = ? AND role = 'system' AND content LIKE '{\"kind\":\"turn-end\"%' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(conversationId) as { content: string } | undefined
  let end: { status?: unknown; code?: unknown; detail?: unknown; endedAt?: unknown } = {}
  try { end = JSON.parse(row?.content ?? '{}') as typeof end } catch { /* nobody can read it: it says nothing */ }
  if (end.status !== 'failed' || end.code === 'tool_inactivity' || !(Date.parse(String(end.endedAt)) >= Date.parse(turn.startedAt))) return null
  const said = typeof end.detail === 'string' ? end.detail : ''
  if (end.code === 'not_started') return { code: 'notStarted', said }
  if (passingFailure({ error: said }) === 'signin') return { code: 'signin', said }
  return said ? { code: 'failed', said } : { code: 'silent', said }
}
