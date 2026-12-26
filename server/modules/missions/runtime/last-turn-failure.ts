/**
 * How the last turn of a conversation failed, when it did, as the conversation itself tells it (its `turn-end` row): for
 * whoever keeps an agent going with nobody there, and has to know that trying again changes nothing.
 */
import type { DbInstance } from '../../../db'
import { passingFailure, type PassingFailure } from '../../../turn-failure'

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

/**
 * What cut the last turn of a mission, for whoever had asked it for something: a person or a rule stopped it, or what its
 * agent needs was away. Null: nothing did, or something else, which the mission itself tells.
 */
export function lastTurnCut(db: DbInstance, conversationId: string): 'stopped' | Exclude<PassingFailure, 'engine'> | null {
  // The row of how a turn ended comes after everything that was asked in it.
  const row = db.prepare(`SELECT role, content FROM agent_messages WHERE conversation_id = ? AND (role = 'user' OR (role = 'system' AND (content LIKE '{"kind":"turn-end"%' OR content LIKE '{"kind":"usage-limit"%')))
    ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(conversationId) as { role: string; content: string } | undefined
  if (row?.role !== 'system') return null
  let end: { kind?: unknown; status?: unknown; code?: unknown; detail?: unknown } = {}
  try { end = JSON.parse(row.content) as typeof end } catch { /* nobody can read it: it says nothing */ }
  if (end.kind === 'usage-limit') return 'quota'
  if (end.status === 'stopped') return 'stopped'
  if (end.status !== 'failed') return null
  const why = end.code === 'provider_inactivity' ? 'provider' : passingFailure({ error: typeof end.detail === 'string' ? end.detail : '' })
  return why === 'engine' ? null : why
}
