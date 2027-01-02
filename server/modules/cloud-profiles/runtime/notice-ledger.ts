/**
 * What this computer has already seen of each document, what it has to tell each phone and how that went, in `desktop.sqlite`. That a
 * fact is here is what makes it never be told again. Nothing of where a phone is told, nor with what: that is only in memory (`notices.ts`).
 */
import type { DbInstance } from '../../../db'
import type { NoticeEnd } from '../domain/contract'
import { timeOf, type Fact } from '../domain/notice-rule'

/** Migration body, appended to the list in `server/desktop-db.ts`. */
export const NOTICES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cloud_notice_looks (
    profile_id TEXT NOT NULL,
    name TEXT NOT NULL,
    mark INTEGER NOT NULL,
    rev INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, name),
    FOREIGN KEY (profile_id, name) REFERENCES cloud_documents (profile_id, name) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS cloud_notice_facts (
    profile_id TEXT NOT NULL,
    name TEXT NOT NULL,
    fact TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, name, fact),
    FOREIGN KEY (profile_id, name) REFERENCES cloud_notice_looks (profile_id, name) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS cloud_notice_phones (
    phone_id TEXT PRIMARY KEY,
    sends INTEGER NOT NULL DEFAULT 1,
    is_on INTEGER NOT NULL DEFAULT 0,
    n INTEGER NOT NULL DEFAULT 0,
    tested TEXT,
    last_n INTEGER,
    last_day TEXT,
    last_how TEXT,
    last_at TEXT,
    last_test TEXT,
    last_was_test INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS cloud_notice_queue (
    phone_id TEXT NOT NULL REFERENCES cloud_notice_phones(phone_id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL,
    name TEXT NOT NULL,
    fact TEXT NOT NULL,
    kind TEXT NOT NULL,
    until INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    PRIMARY KEY (phone_id, profile_id, name, fact),
    FOREIGN KEY (profile_id, name, fact) REFERENCES cloud_notice_facts (profile_id, name, fact) ON DELETE CASCADE
  );
`

/** A document that is not as it was when it was looked at. `mark`: the last thing that this computer wrote in what it comes from. `before`: that mark, then; null: it was never looked at. */
export interface Changed { name: string; recordId: string; rev: number; changedAt: number; mark: number; before: number | null }
export interface NoticePhone {
  id: string
  /** The person lets this computer tell it things. */
  sends: boolean
  /** Since when it lets itself be told: it left a box that opened, and the last time that it was seen there was one. Null: it does not. */
  onSince: number | null
  /** The highest number of a box that was taken from it. */
  n: number
  /** The last test that it asked for. */
  tested: string | null
  /**
   * How the last one went, and whether it was a test. `told`: the moment that the phones are told, which is not of each one (`notices.ts`), or only its day. `test`: the last
   * one that the phone asked for and is over, whatever came after it: the phone looks for it by its id.
   */
  last: { n: number; told: string; how: NoticeEnd; at: string; test: string | null; wasTest: boolean } | null
}
export interface Waiting { phone: string; profile: string; name: string; fact: string; kind: Fact['kind']; until: number; tries: number; nextAt: number; /** When this computer found it. */ since: number }

interface PhoneRow { phone_id: string; sends: number; is_on: number; n: number; tested: string | null; last_n: number | null; last_day: string | null; last_how: string | null; last_at: string | null; last_test: string | null; last_was_test: number }
const asPhone = (row: PhoneRow): NoticePhone => ({
  id: row.phone_id, sends: row.sends === 1, onSince: row.is_on || null, n: row.n, tested: row.tested,
  last: row.last_how === null ? null : { n: row.last_n!, told: row.last_day!, how: row.last_how as NoticeEnd, at: row.last_at!, test: row.last_test, wasTest: row.last_was_test === 1 },
})
interface WaitingRow { phone_id: string; profile_id: string; name: string; fact: string; kind: string; until: number; tries: number; next_at: number; since: number }
const asWaiting = (row: WaitingRow): Waiting => ({ phone: row.phone_id, profile: row.profile_id, name: row.name, fact: row.fact, kind: row.kind as Fact['kind'], until: row.until, tries: row.tries, nextAt: row.next_at, since: row.since })
const ONE = 'phone_id = ? AND profile_id = ? AND name = ? AND fact = ?'

export function createNoticeLedger(db: DbInstance) {
  const phone = (id: string): NoticePhone => { const row = db.prepare('SELECT * FROM cloud_notice_phones WHERE phone_id = ?').get(id) as PhoneRow | undefined; return row ? asPhone(row) : { id, sends: true, onSince: null, n: 0, tested: null, last: null } }
  const change = (id: string, column: 'sends' | 'is_on' | 'n' | 'tested', value: number | string): void => { db.prepare(`INSERT INTO cloud_notice_phones (phone_id, ${column}) VALUES (?, ?) ON CONFLICT (phone_id) DO UPDATE SET ${column} = excluded.${column}`).run(id, value) }
  return {
    /** Everything inside enters whole or not at all. */
    transaction: <T>(work: () => T): T => db.transaction(work)(),

    /**
     * The Specs, chains and missions of a profile that the cloud has as this computer knows them, and are not as when they were looked at.
     * One that was deleted says nothing: if it comes back, what it had already told is still known.
     * `ours`: who this computer is, and was. Nothing of what they say is read. With each round it is asked of all of them, and SQLite only
     * gets to what is after the content of a row by going through it: `owed` and `writes` are read of the ones that changed.
     */
    changed: (profileId: string, ours: readonly string[]): Changed[] => (db.prepare(`
      WITH other AS MATERIALIZED (
        SELECT d.rowid AS id, l.mark AS was
        FROM cloud_documents d LEFT JOIN cloud_notice_looks l ON l.profile_id = d.profile_id AND l.name = d.name
        WHERE d.profile_id = ? AND d.rev > 0 AND (d.name LIKE 'project/%/spec/%' OR d.name LIKE 'project/%/chain/%' OR d.name LIKE 'mission/%')
          AND octet_length(d.content) <> 4 AND (l.mark IS NULL OR l.rev <> d.rev OR l.changed_at <> d.changed_at)
      )
      SELECT d.name, d.record_id, d.rev, d.changed_at, other.was, COALESCE((SELECT MAX(value) FROM json_each(d.writes) WHERE key IN (SELECT value FROM json_each(?))), 0) AS mark
      FROM other CROSS JOIN cloud_documents d ON d.rowid = other.id WHERE d.owed = 0
      ORDER BY d.name LIKE 'mission/%', d.name`).all(profileId, JSON.stringify(ours)) as Array<{ name: string; record_id: string; rev: number; changed_at: number; mark: number; was: number | null }>)
      .map(row => ({ name: row.name, recordId: row.record_id, rev: row.rev, changedAt: row.changed_at, mark: row.mark, before: row.was })),
    facts: (profileId: string, name: string): Set<string> => new Set((db.prepare('SELECT fact FROM cloud_notice_facts WHERE profile_id = ? AND name = ?').all(profileId, name) as Array<{ fact: string }>).map(({ fact }) => fact)),
    look(profileId: string, { name, mark, rev, changedAt }: Changed): void {
      db.prepare('INSERT INTO cloud_notice_looks (profile_id, name, mark, rev, changed_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (profile_id, name) DO UPDATE SET mark = excluded.mark, rev = excluded.rev, changed_at = excluded.changed_at').run(profileId, name, mark, rev, changedAt)
    },
    note(profileId: string, name: string, fact: string, now: number): void { db.prepare('INSERT OR IGNORE INTO cloud_notice_facts (profile_id, name, fact, at) VALUES (?, ?, ?, ?)').run(profileId, name, fact, now) },
    /** How the last turn of the agent of a mission ended here. What its sub-agents cost is noted there too, and is no turn. */
    lastTurn(mission: string): { status: string; endedAt: number | null } | undefined {
      const turn = db.prepare("SELECT status, finished_at FROM agent_invocations WHERE conversation_id = ? AND surface IN ('agent-chat', 'flow') AND id NOT LIKE 'core-subagent:%' ORDER BY rowid DESC LIMIT 1").get(mission) as { status: string; finished_at: string | null } | undefined
      return turn && { status: turn.status, endedAt: turn.finished_at ? timeOf(turn.finished_at) || null : null }
    },

    phone,
    phones: (): NoticePhone[] => (db.prepare('SELECT * FROM cloud_notice_phones ORDER BY phone_id').all() as PhoneRow[]).map(asPhone),
    setSends: (id: string, sends: boolean): void => change(id, 'sends', Number(sends)),
    /** `is_on` keeps since when. */
    setOn: (id: string, since: number | null): void => change(id, 'is_on', since ?? 0),
    setNumber: (id: string, n: number): void => change(id, 'n', n),
    setTested: (id: string, test: string): void => change(id, 'tested', test),
    /** Only of a phone that is known: after another person signs in, an answer that was on its way says nothing of anybody. */
    setLast: (id: string, { n, told, how, at, test, wasTest }: NonNullable<NoticePhone['last']>): void => { db.prepare('UPDATE cloud_notice_phones SET last_n = ?, last_day = ?, last_how = ?, last_at = ?, last_test = ?, last_was_test = ? WHERE phone_id = ?').run(n, told, how, at, test, Number(wasTest), id) },

    queue: ({ phone: id, profile, name, fact, kind, until, nextAt }: Omit<Waiting, 'tries' | 'since'>): void => { db.prepare('INSERT OR IGNORE INTO cloud_notice_queue (phone_id, profile_id, name, fact, kind, until, next_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, profile, name, fact, kind, until, nextAt) },
    /** In the order they were found. */
    waiting: (id: string): Waiting[] => (db.prepare('SELECT q.*, f.at AS since FROM cloud_notice_queue q JOIN cloud_notice_facts f USING (profile_id, name, fact) WHERE q.phone_id = ? ORDER BY q.rowid').all(id) as WaitingRow[]).map(asWaiting),
    /** The phones that something waits for. */
    waitedFor: (): string[] => (db.prepare('SELECT DISTINCT phone_id FROM cloud_notice_queue ORDER BY phone_id').all() as Array<{ phone_id: string }>).map(({ phone_id }) => phone_id),
    tryAgain: ({ phone: id, profile, name, fact }: Waiting, tries: number, nextAt: number): void => { db.prepare(`UPDATE cloud_notice_queue SET tries = ?, next_at = ? WHERE ${ONE}`).run(tries, nextAt, id, profile, name, fact) },
    /** What did not get there is tried now, as if for the first time. */
    tryNow: (id: string, now: number): void => { db.prepare('UPDATE cloud_notice_queue SET tries = 0, next_at = ? WHERE phone_id = ? AND tries > 0').run(now, id) },
    drop: ({ phone: id, profile, name, fact }: Waiting): void => { db.prepare(`DELETE FROM cloud_notice_queue WHERE ${ONE}`).run(id, profile, name, fact) },
    dropOver: (now: number): void => { db.prepare('DELETE FROM cloud_notice_queue WHERE until <= ?').run(now) },
    empty: (id: string): void => { db.prepare('DELETE FROM cloud_notice_queue WHERE phone_id = ?').run(id) },

    /** This computer is another one of the same account: each phone, compared again, says whether it wants notices. What was told is not told again. */
    signedInAgain: (): void => db.transaction(() => { db.prepare('DELETE FROM cloud_notice_queue').run(); db.prepare('UPDATE cloud_notice_phones SET is_on = 0').run() })(),
    /** Another person's account. */
    clear: (): void => db.transaction(() => { db.prepare('DELETE FROM cloud_notice_looks').run(); db.prepare('DELETE FROM cloud_notice_phones').run() })(),
  }
}
