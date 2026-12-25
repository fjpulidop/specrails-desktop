/**
 * Which messages of a mission the person wrote. A destructive action of a live
 * in-app turn runs only after the person's yes (server/mcp/v2/core/registry.ts):
 * the agent asks in its reply, ends the turn, and resends with the confirm token
 * once the person answered. The server checks that a message of the person
 * arrived after the token was issued; nothing app-authored counts.
 */
import type { DbInstance } from '../../../db'

/**
 * The context ref an automatic, app-authored turn carries (a session continued in a
 * fresh one, a rail supervisor's turn): clients render it as a muted briefing, never
 * as the person's speech. The value is on the wire and in stored messages.
 */
export const AUTOMATIC_TURN_REF_KIND = 'system-briefing'

/** The turn a continue the person scheduled at a usage-limit reset sends (app-authored text). */
export const LIMIT_CONTINUE_PROMPT = 'Your usage limit has reset. Continue where you left off: check what the last turn completed before repeating any step.'

/** SQLite `datetime('now')` text (UTC, seconds) of a time, floored to its second. */
function sqliteSecond(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return null
  try { return JSON.parse(raw) as unknown } catch { return null }
}

/** A ref list that marks an automatic turn (its kind, or the automatic flag it carries). */
function automaticRefs(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  return value.some((ref) => {
    if (!ref || typeof ref !== 'object') return false
    const row = ref as { kind?: unknown; metadata?: { automatic?: unknown } | null }
    return row.kind === AUTOMATIC_TURN_REF_KIND || row.metadata?.automatic === true
  })
}

/** A user message that Specrails wrote by itself. `refs`: what it names. */
export const isAppAuthored = (content: string, refs: unknown): boolean => content === LIMIT_CONTINUE_PROMPT || automaticRefs(refs)

interface Row {
  content: string
  context_refs: string | null
  turn_origin: string | null
  source_message_id: string | null
  remote_files: string | null
  by_order: string | null
  input_status: string | null
  input_created_at: string | null
  input_options: string | null
}

/**
 * Whether the person wrote a message in this conversation strictly after `sinceMs`, counted in
 * whole seconds (a message stored in the same second as the token does not count). Only a user
 * message the agent received counts:
 * - not an automatic turn (a ref of kind `AUTOMATIC_TURN_REF_KIND`, or flagged automatic: rail
 *   supervisor, session continuation, network resume), not a turn Core started on its own
 *   (`turn_origin` subagent/system), not the scheduled limit continue, not history copied by a fork,
 *   not one that came from another computer (`remote_files` is only null in what was written here):
 *   what they said there is no answer to what is asked here;
 * - when it went through the input queue: delivered (not cancelled or interrupted), accepted after
 *   `sinceMs` (a message written before and delivered later does not count) and not sent by
 *   another mission's agent (`byAgent`);
 * - written in front of this computer: what came as an order (`by_order`) was written in front of another
 *   one, or of a phone, where nobody showed them what is asked here.
 * Never throws: a failing read counts as "not written".
 */
export function personWroteSince(db: DbInstance, conversationId: string, sinceMs: number): boolean {
  if (!Number.isFinite(sinceMs)) return false
  const since = sqliteSecond(sinceMs)
  try {
    const rows = db.prepare(`SELECT m.content, m.context_refs, m.turn_origin, m.source_message_id, m.remote_files, m.by_order,
        i.status AS input_status, i.created_at AS input_created_at, i.options_json AS input_options
      FROM agent_messages m LEFT JOIN agent_inputs i ON i.message_id = m.id
      WHERE m.conversation_id = ? AND m.role = 'user' AND substr(m.created_at, 1, 19) > ?`).all(conversationId, since) as Row[]
    return rows.some((row) => {
      if (row.source_message_id || row.remote_files !== null || row.by_order !== null) return false
      if (row.turn_origin === 'subagent' || row.turn_origin === 'system') return false
      if (isAppAuthored(row.content, parseJson(row.context_refs))) return false
      if (row.input_status === null) return true
      if (row.input_status !== 'delivered') return false
      if (!row.input_created_at || !(row.input_created_at > since)) return false
      const options = parseJson(row.input_options) as { byAgent?: unknown; contextRefs?: unknown } | null
      if (options?.byAgent === true) return false
      return !automaticRefs(options?.contextRefs)
    })
  } catch {
    return false
  }
}
