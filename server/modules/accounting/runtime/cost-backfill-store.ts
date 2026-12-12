import type { DbInstance } from '../../../db'

/**
 * Bookkeeping of the cost attribution rebuild (`cost-backfill.ts`), owned by
 * this module and created on first use (like the event journal): no desktop
 * migration, so it cannot collide with the numbered migrations of other work.
 *
 * - `agent_cost_backfill`: the progress marker, one row per Core session that
 *   was checked against its journal. `done` means every turn closed up to
 *   `checked_seq` has its attribution (later turns are projected live, with
 *   attribution); `no-journal` that the session's journal is gone; `failed`
 *   keeps the error and is retried at the next start.
 * - `agent_turn_cost_rebuilds`: the turns whose attribution and metrics were
 *   reconstructed from the journal after the fact (their request counts are
 *   flagged as estimates in the read model). Written with the turn's row, so an
 *   interrupted rebuild is recognised and finished on the next pass.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_cost_backfill (
    conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
    core_session_id TEXT NOT NULL,
    state           TEXT NOT NULL CHECK (state IN ('done', 'no-journal', 'failed')),
    checked_seq     INTEGER NOT NULL DEFAULT 0,
    rebuilt_turns   INTEGER NOT NULL DEFAULT 0,
    error           TEXT,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (conversation_id, core_session_id)
  );
  CREATE TABLE IF NOT EXISTS agent_turn_cost_rebuilds (
    conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
    core_session_id TEXT NOT NULL,
    turn_id         TEXT NOT NULL,
    rebuilt_at      TEXT NOT NULL,
    PRIMARY KEY (conversation_id, core_session_id, turn_id)
  );
`

const ensured = new WeakSet<DbInstance>()

export function ensureCostBackfillSchema(db: DbInstance): void {
  if (ensured.has(db)) return
  db.exec(SCHEMA)
  ensured.add(db)
}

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
  ensureCostBackfillSchema(db)
  db.prepare(`INSERT INTO agent_cost_backfill (conversation_id, core_session_id, state, checked_seq, rebuilt_turns, error, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(conversation_id, core_session_id) DO UPDATE SET state = excluded.state, checked_seq = excluded.checked_seq,
      rebuilt_turns = excluded.rebuilt_turns, error = excluded.error, updated_at = excluded.updated_at`)
    .run(marker.conversationId, marker.coreSessionId, marker.state, marker.checkedSeq, marker.rebuiltTurns, marker.error, new Date().toISOString())
}

export function readBackfillMarker(db: DbInstance, conversationId: string, coreSessionId: string): BackfillMarker | null {
  ensureCostBackfillSchema(db)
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
