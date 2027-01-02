/**
 * The tables of the schedule, in the database of the app: one list has Specs of several projects, and one night is of the computer.
 * Migration body, appended to the list in `server/desktop-db.ts`.
 *
 * `project_id` points at nothing: a project that is removed leaves its rows, to be told by the name it had. A Spec, or a chain, waits in
 * one row at most; what a night left behind does not count.
 */
export const SCHEDULE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS schedule_groups (
    id TEXT PRIMARY KEY,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    spend_usd REAL,
    keep_free INTEGER,
    plan_spent TEXT NOT NULL DEFAULT '[]',
    awake_from TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    resumed_at TEXT,
    closed_at TEXT,
    warned_at TEXT,
    told_at TEXT
  );
  CREATE TABLE IF NOT EXISTS schedule_items (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES schedule_groups(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    spec_id INTEGER,
    chain_id TEXT,
    title TEXT NOT NULL,
    position INTEGER NOT NULL,
    engine TEXT,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'launching', 'launched', 'left', 'missed')),
    reason TEXT,
    lacks TEXT NOT NULL,
    looked_at TEXT,
    tries INTEGER NOT NULL,
    next_try_at TEXT,
    added_at TEXT NOT NULL,
    launching_at TEXT,
    launched_at TEXT,
    held_at TEXT,
    ended_at TEXT,
    specs TEXT NOT NULL,
    CHECK ((spec_id IS NULL) <> (chain_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS schedule_items_by_list ON schedule_items (group_id);
  CREATE UNIQUE INDEX IF NOT EXISTS schedule_items_one_spec ON schedule_items (project_id, spec_id) WHERE spec_id IS NOT NULL AND state IN ('waiting', 'launching');
  CREATE UNIQUE INDEX IF NOT EXISTS schedule_items_one_chain ON schedule_items (project_id, chain_id) WHERE chain_id IS NOT NULL AND state IN ('waiting', 'launching');
`
