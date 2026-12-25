import type { DbInstance } from '../../../db'

/**
 * The full-text index of what is said in the missions, which `searchAgentConversations` reads. The column order matters:
 * `content` is column 3, which is what `highlight()` addresses in `agent-store.ts`.
 *
 * A row of the index has the number (rowid) of its message: found by its id it would be looked for in the whole index, once
 * for each message that is written again or deleted. The number follows a message that changes its place (`UPDATE OF rowid`),
 * and a VACUUM keeps it while `agent_messages` has an index. The rows of the system are not in it: no search gives them back.
 *
 * `agent_search_left`, of `desktop_settings`: the messages up to that number were there before the index, and are not in it yet.
 */
const INDEX_DDL = `
  CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
    conversation_id UNINDEXED,
    message_id UNINDEXED,
    role UNINDEXED,
    content,
    tokenize='trigram remove_diacritics 1'
  );
  CREATE TRIGGER agent_messages_fts_ai AFTER INSERT ON agent_messages WHEN new.role <> 'system' BEGIN
    INSERT INTO agent_messages_fts (rowid, conversation_id, message_id, role, content)
    VALUES (new.rowid, new.conversation_id, new.id, new.role, new.content);
  END;
  CREATE TRIGGER agent_messages_fts_ad AFTER DELETE ON agent_messages WHEN old.role <> 'system' BEGIN
    DELETE FROM agent_messages_fts WHERE rowid = old.rowid AND message_id = old.id;
  END;
  CREATE TRIGGER agent_messages_fts_au AFTER UPDATE OF content, role, conversation_id, rowid ON agent_messages WHEN old.role <> 'system' OR new.role <> 'system' BEGIN
    DELETE FROM agent_messages_fts WHERE rowid = old.rowid AND message_id = old.id;
    INSERT INTO agent_messages_fts (rowid, conversation_id, message_id, role, content)
    SELECT new.rowid, new.conversation_id, new.id, new.role, new.content WHERE new.role <> 'system';
  END;
  DELETE FROM desktop_settings WHERE key = 'agent_search_left';
  INSERT INTO desktop_settings (key, value) SELECT 'agent_search_left', rowid FROM agent_messages ORDER BY rowid DESC LIMIT 1;
`
/** The index there was before, which nobody reads any more. Dropping it takes as long as reading it. */
const BEFORE = 'agent_messages_fts_before'

const hasTable = (db: DbInstance, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined

/**
 * The index anew, which from now on follows every message that is written. With a lot of missions, reading the ones that are
 * there already takes minutes and taking the index of before away takes long too: `fillSearchIndex` does both once the app
 * answers. The migrations call this, and so must whatever writes messages without the triggers (an import, a repair).
 */
export function renewSearchIndex(db: DbInstance): void {
  db.transaction(() => {
    for (const event of ['ai', 'ad', 'au']) db.exec(`DROP TRIGGER IF EXISTS agent_messages_fts_${event}`)
    if (db.prepare('SELECT 1 FROM agent_messages LIMIT 1').get() && hasTable(db, 'agent_messages_fts') && !hasTable(db, BEFORE)) {
      try { db.exec(`ALTER TABLE agent_messages_fts RENAME TO ${BEFORE}`) } catch { /* damaged: it goes now */ }
    }
    db.exec('DROP TABLE IF EXISTS agent_messages_fts')
    db.exec(INDEX_DDL)
  })()
}

/** The messages up to this number are not in the index yet. Null: all of them are. */
export function searchIndexLeft(db: DbInstance): number | null {
  const row = db.prepare("SELECT value FROM desktop_settings WHERE key = 'agent_search_left'").get() as { value: string } | undefined
  return row ? Number(row.value) : null
}

/** What is read at a time, a few milliseconds of work, unless a single message is longer. */
const CHARACTERS_AT_A_TIME = 32_000
const MESSAGES_AT_A_TIME = 1_000

/** Puts some of the messages that are left in the index, from the newest back. False: there are none left. */
function fillSome(db: DbInstance): boolean {
  const left = searchIndexLeft(db)
  if (left === null) return false
  let from: number | null = null, characters = 0
  for (const message of db.prepare(`SELECT rowid AS at, CASE role WHEN 'system' THEN 0 ELSE length(content) END AS characters
    FROM agent_messages WHERE rowid <= ? ORDER BY rowid DESC LIMIT ?`).iterate(left, MESSAGES_AT_A_TIME) as Iterable<{ at: number; characters: number }>) {
    from = message.at
    characters += message.characters
    if (characters >= CHARACTERS_AT_A_TIME) break
  }
  if (from === null) { db.prepare("DELETE FROM desktop_settings WHERE key = 'agent_search_left'").run(); return false }
  db.transaction(() => {
    // One that was written again meanwhile is in it already.
    db.prepare(`INSERT INTO agent_messages_fts (rowid, conversation_id, message_id, role, content)
      SELECT m.rowid, m.conversation_id, m.id, m.role, m.content FROM agent_messages m
      WHERE m.rowid BETWEEN ? AND ? AND m.role <> 'system' AND NOT EXISTS (SELECT 1 FROM agent_messages_fts f WHERE f.rowid = m.rowid)`).run(from, left)
    db.prepare("UPDATE desktop_settings SET value = ? WHERE key = 'agent_search_left'").run(String(from! - 1))
  })()
  return true
}

/** The tables an index is made of, what tells their rows apart, and how many go at a time: a few milliseconds of work too. */
const PARTS = [['data', 'id', 200], ['content', 'id', 300], ['docsize', 'id', 2_000], ['idx', 'segid, term', 1_000]] as const

/** Takes some of the index of before away. False: nothing is left of it. */
function clearSome(db: DbInstance): boolean {
  if (!hasTable(db, BEFORE)) return false
  // SQLite keeps everybody's hands off the tables of an index, and nothing reads the ones of this one.
  db.unsafeMode(true)
  try {
    if (PARTS.some(([part, key, rows]) => db.prepare(`DELETE FROM ${BEFORE}_${part} WHERE (${key}) IN (SELECT ${key} FROM ${BEFORE}_${part} LIMIT ${rows})`).run().changes > 0)) return true
  } finally { db.unsafeMode(false) }
  db.exec(`DROP TABLE ${BEFORE}`)
  return false
}

/**
 * Takes away the index of before, whose room the new one uses, and puts in this one every message that is left, resting in
 * between so that the app goes on. If it closes, the next start goes on from there.
 */
export async function fillSearchIndex(db: DbInstance, restMs = 15): Promise<void> {
  if (searchIndexLeft(db) === null && !hasTable(db, BEFORE)) return
  const startedAt = Date.now()
  while (db.open && (clearSome(db) || fillSome(db))) await new Promise<void>((resolve) => { setTimeout(resolve, restMs).unref() })
  if (db.open) console.log(`[mission-search] the missions of an earlier version are in the index, ${Math.round((Date.now() - startedAt) / 1000)} s after it began`)
}
