import type { DbInstance } from '../../../db'

/**
 * Bookkeeping of the cost attribution rebuild (`cost-backfill.ts`), in the
 * tables of desktop migration 51: `agent_cost_backfill`, the progress marker
 * (one row per Core session checked against its journal: `done` up to
 * `checked_seq`, `no-journal`, `failed` with the error), and
 * `agent_turn_cost_rebuilds`, the turns whose attribution was rebuilt after the
 * fact (the read model flags their request counts as estimates).
 */
export type BackfillState = 'done' | 'no-journal' | 'failed'

export interface BackfillMarker {
  conversationId: string
  coreSessionId: string
  state: BackfillState
  checkedSeq: number
  rebuiltTurns: number
  error: string | null
}

export function writeBackfillMarker(db: DbInstance, marker: BackfillMarker): void {
  db.prepare(`INSERT INTO agent_cost_backfill (conversation_id, core_session_id, state, checked_seq, rebuilt_turns, error, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(conversation_id, core_session_id) DO UPDATE SET state = excluded.state, checked_seq = excluded.checked_seq,
      rebuilt_turns = excluded.rebuilt_turns, error = excluded.error, updated_at = excluded.updated_at`)
    .run(marker.conversationId, marker.coreSessionId, marker.state, marker.checkedSeq, marker.rebuiltTurns, marker.error, new Date().toISOString())
}

export function readBackfillMarker(db: DbInstance, conversationId: string, coreSessionId: string): BackfillMarker | null {
  const row = db.prepare('SELECT state, checked_seq, rebuilt_turns, error FROM agent_cost_backfill WHERE conversation_id = ? AND core_session_id = ?')
    .get(conversationId, coreSessionId) as { state: BackfillState; checked_seq: number; rebuilt_turns: number; error: string | null } | undefined
  return row ? { conversationId, coreSessionId, state: row.state, checkedSeq: row.checked_seq, rebuiltTurns: row.rebuilt_turns, error: row.error } : null
}

/** Progress of a conversation's rebuild while the service has work queued for it. */
export interface CostRebuildProgress {
  state: 'queued' | 'running' | 'idle'
  /** Core sessions of the conversation taken up by this pass. */
  sessions: number
  /** Of those, checked (and rebuilt where needed). */
  done: number
  /** Turns whose attribution this pass reconstructed. */
  rebuiltTurns: number
}

type ProgressSource = (conversationId: string) => CostRebuildProgress | null
const sources = new WeakMap<DbInstance, ProgressSource>()

/** The running rebuild service of this database reports through here (read model: `rebuilding`). */
export function registerRebuildProgress(db: DbInstance, source: ProgressSource | null): void {
  if (source) sources.set(db, source)
  else sources.delete(db)
}

export function rebuildProgress(db: DbInstance, conversationId: string): CostRebuildProgress | null {
  return sources.get(db)?.(conversationId) ?? null
}
