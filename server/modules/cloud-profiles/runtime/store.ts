/**
 * What this computer remembers of the cloud, in `desktop.sqlite`: the content each document last
 * had in common with it, who holds which turn, the batch that is on its way, and the changes that
 * collided. No secrets: the token and the keys are in `identity-file.ts`.
 */
import { createHash, randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { readProgress, type SpecProgress } from '../../specs/domain/spec-progress'
import type { Json, LocalName, MergeConflict } from '../domain/contract'
import { unpacked } from './sealed'

/** Migration body, appended to the list in `server/desktop-db.ts`. */
export const CLOUD_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cloud_profiles (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    format INTEGER NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    tag TEXT,
    whole INTEGER NOT NULL DEFAULT 0,
    mark INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT
  );
  CREATE TABLE IF NOT EXISTS cloud_documents (
    profile_id TEXT NOT NULL REFERENCES cloud_profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    content TEXT NOT NULL,
    applied INTEGER NOT NULL DEFAULT 0,
    ground TEXT,
    owed INTEGER NOT NULL DEFAULT 0,
    fresh INTEGER NOT NULL DEFAULT 0,
    writes TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (profile_id, name)
  );
  CREATE INDEX IF NOT EXISTS cloud_documents_record ON cloud_documents (profile_id, record_id);
  CREATE TABLE IF NOT EXISTS cloud_claims (
    profile_id TEXT NOT NULL REFERENCES cloud_profiles(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    device_id TEXT,
    epoch INTEGER NOT NULL,
    fresh INTEGER NOT NULL DEFAULT 0,
    leaving INTEGER NOT NULL DEFAULT 0,
    taken_from TEXT,
    lost_to TEXT,
    name TEXT,
    PRIMARY KEY (profile_id, id)
  );
  CREATE TABLE IF NOT EXISTS cloud_outbox (
    profile_id TEXT PRIMARY KEY REFERENCES cloud_profiles(id) ON DELETE CASCADE,
    change_id TEXT NOT NULL,
    batch TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cloud_projects (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES cloud_profiles(id) ON DELETE CASCADE,
    project_id TEXT UNIQUE REFERENCES projects(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    adopt INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS cloud_repositories (
    cloud_project_id TEXT NOT NULL REFERENCES cloud_projects(id) ON DELETE CASCADE,
    shared_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    PRIMARY KEY (cloud_project_id, shared_id),
    UNIQUE (cloud_project_id, local_id)
  );
  CREATE TABLE IF NOT EXISTS cloud_conflicts (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    other TEXT NOT NULL,
    conflict TEXT NOT NULL,
    at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS cloud_conflicts_place ON cloud_conflicts (IFNULL(project_id, ''), name, path, other);
`
/**
 * The next one: `asked` (see `StoredClaim`). What was known before stays without an answer (NULL), also of the chains that the
 * cloud has and nobody had taken: one of them may have been launched here while signed out. Column-guarded.
 */
export function addAskedToClaims(db: DbInstance): void {
  if ((db.prepare('PRAGMA table_info(cloud_claims)').all() as Array<{ name: string }>).some(column => column.name === 'asked')) return
  db.exec(`
    ALTER TABLE cloud_claims ADD COLUMN asked INTEGER;
    INSERT OR IGNORE INTO cloud_claims (profile_id, id, device_id, epoch, name) SELECT profile_id, record_id, NULL, 0, name FROM cloud_documents WHERE name LIKE 'project/%/chain/%';
  `)
}

/** The one after: `cloud_aside` (see `StoredAside`). */
export const CLOUD_ASIDE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cloud_aside (
    profile_id TEXT NOT NULL REFERENCES cloud_profiles(id) ON DELETE CASCADE,
    record_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    why TEXT NOT NULL,
    PRIMARY KEY (profile_id, record_id)
  );
`

export interface StoredProfile { id: string; position: number; format: number; seq: number; /** Goes with `seq`: which past that number is of. */ tag: string | null; /** What is known of it is not enough to go on from there: it is read from the beginning next time. */ whole: boolean; syncedAt: string | null }
/** By computer, the mark of the last thing it wrote that a content comes from. What is written over something has all of its marks, or later ones; what is written beside it does not. */
export type Writes = Record<string, number>
export interface StoredDocument {
  name: string
  recordId: string
  rev: number
  /** When the server says it was written. It only grows there, also after going back to a copy: `rev` and `seq` do not. */
  changedAt: number
  /** What the cloud has, as far as this computer knows; null: deleted. */
  content: Json
  /** The local files have it, so it is what both have in common. */
  applied: boolean
  /** While it waits to be applied: what the files and the cloud had in common before it came. Absent: nothing. */
  ground?: Json
  /** The server has to have this content and does not: it is sent as it is here, whatever the files say, also while its project is not open here. */
  owed: boolean
  /** It is newer than `seq`: this computer has just written it, or was cut while it was bringing it. If the next feed does not have it, the server went back to a copy. */
  fresh: boolean
  /** All that it comes from, in any of the pasts of the server. */
  writes: Writes
}
export interface StoredClaim {
  id: string
  deviceId: string | null
  epoch: number
  /** As in a document. */
  fresh: boolean
  /** It has been asked to be given back, and there is no answer yet: nobody may count on having it. */
  leaving: boolean
  /** The person is taking it from that computer ('' when nobody had it), and it is not finished. */
  takenFrom: string | null
  /** This computer had it and another one took it ('' when it is not known which): what it was doing here has to stop. */
  lostTo: string | null
  /** This computer asked for it, or started here what it is about. Written before asking, and gone once it is given back or somebody else has it. Null: known from before this was written down (`askedFor` in `turns.ts`). */
  asked: boolean | null
}
/**
 * A record of the cloud, as it is there now, that is not used here. What is known of its document is not what that one says, but what this computer
 * had before. `unopened`: it does not open, or is not what it says. `older`: it was written with earlier keys, and this computer never had it.
 * `shape`: it opens, and what it says has not the shape it should (`shapes.ts`).
 */
export interface StoredAside { recordId: string; rev: number; changedAt: number; why: 'unopened' | 'older' | 'shape' }
/** Sent as it is until the server answers, with the same `changeId`, so that a lost answer never writes anything twice. `keyId`: the keys it was made for. Absent: the first one. */
export interface OutboxBatch { changeId: string; format: number; keyId?: string; epochs: Record<string, number>; documents: Array<{ name: string; recordId: string; rev: number; content: Json; claim: string | null; writes: Writes }> }
/** Of a project of this computer, whatever became of it in the cloud. `projectId` null: the preferences of the app. */
export interface StoredConflict { id: string; projectId: string | null; name: LocalName; conflict: MergeConflict; at: string }
export interface StoredProject { id: string; profileId: string; projectId: string | null; /** The highest revision of its board seen here. */ revision?: number; /** It has just been put in the cloud: all that is under way in it is this computer's. */ adopt?: boolean }

interface DocumentRow { name: string; record_id: string; rev: number; changed_at: number; content: string; applied: number; ground: string | null; owed: number; fresh: number; writes: string }
const asDocument = (row: DocumentRow): StoredDocument => ({ name: row.name, recordId: row.record_id, rev: row.rev, changedAt: row.changed_at, content: unpacked(row.name, JSON.parse(row.content) as Json), applied: row.applied === 1, ...(row.ground === null ? {} : { ground: JSON.parse(row.ground) as Json }), owed: row.owed === 1, fresh: row.fresh === 1, writes: JSON.parse(row.writes) as Writes })
interface ClaimRow { id: string; device_id: string | null; epoch: number; fresh: number; leaving: number; taken_from: string | null; lost_to: string | null; asked: number | null }
const asClaim = (row: ClaimRow): StoredClaim => ({ id: row.id, deviceId: row.device_id, epoch: row.epoch, fresh: row.fresh === 1, leaving: row.leaving === 1, takenFrom: row.taken_from, lostTo: row.lost_to, asked: row.asked === null ? null : row.asked === 1 })
const flag = (value: boolean | null): number | null => value === null ? null : Number(value)
interface ConflictRow { id: string; project_id: string | null; name: string; conflict: string; at: string }
const asConflict = (row: ConflictRow): StoredConflict => ({ id: row.id, projectId: row.project_id, name: row.name, conflict: JSON.parse(row.conflict) as MergeConflict, at: row.at })
/** The same for the same content, whatever the order of its keys. */
const digest = (value: Json | undefined): string => createHash('sha1').update(JSON.stringify(value ?? null, (_, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a < b ? -1 : 1)) : inner)).digest('hex')

/** Missions are many and long, and most rounds have nothing to do with most of them: what one says is read the first time it is asked for. */
const LISTED = "SELECT name, record_id, rev, changed_at, CASE WHEN name LIKE 'mission/%' AND content <> 'null' THEN NULL ELSE content END AS content, applied, ground, owed, fresh, writes FROM cloud_documents WHERE profile_id = ?"
const beginning = (prefixes: readonly string[]): { sql: string; values: Array<string | number> } => ({ sql: `(${prefixes.map(() => 'substr(name, 1, ?) = ?').join(' OR ')})`, values: prefixes.flatMap(prefix => [prefix.length, prefix]) })
const CLAIM = 'SELECT id, device_id, epoch, fresh, leaving, taken_from, lost_to, asked FROM cloud_claims WHERE profile_id = ?'

export type CloudStore = ReturnType<typeof createCloudStore>
export function createCloudStore(db: DbInstance) {
  const asProfile = (row: unknown): StoredProfile => { const { synced_at, whole, mark: _, ...rest } = row as Omit<StoredProfile, 'syncedAt' | 'whole'> & { synced_at: string | null; whole: number; mark: number }; return { ...rest, whole: whole === 1, syncedAt: synced_at } }
  const asProject = (row: unknown): StoredProject => { const { id, profile_id, project_id, revision, adopt } = row as { id: string; profile_id: string; project_id: string | null; revision: number; adopt: number }; return { id, profileId: profile_id, projectId: project_id, revision, adopt: adopt === 1 } }
  const asListed = (profileId: string) => (row: Omit<DocumentRow, 'content'> & { content: string | null }): StoredDocument => {
    if (row.content !== null) return asDocument(row as DocumentRow)
    let content: Json | undefined
    return Object.defineProperty(asDocument({ ...row, content: 'null' }), 'content', {
      enumerable: true, configurable: true,
      get: () => content ??= unpacked(row.name, JSON.parse((db.prepare('SELECT content FROM cloud_documents WHERE profile_id = ? AND name = ?').get(profileId, row.name) as { content: string } | undefined)?.content ?? 'null') as Json),
    })
  }
  return {
    /** Everything inside enters whole or not at all. */
    transaction: <T>(work: () => T): T => db.transaction(work)(),

    // Profiles
    profiles: (): StoredProfile[] => db.prepare('SELECT * FROM cloud_profiles ORDER BY position, id').all().map(asProfile),
    profile: (id: string): StoredProfile | undefined => { const row = db.prepare('SELECT * FROM cloud_profiles WHERE id = ?').get(id); return row ? asProfile(row) : undefined },
    saveProfile(profile: { id: string; position: number; format: number }): void {
      db.prepare('INSERT INTO cloud_profiles (id, position, format) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET position = excluded.position, format = excluded.format').run(profile.id, profile.position, profile.format)
    },
    /** Everything up to there is known, what this computer wrote too. */
    setSeq: (id: string, seq: number, tag: string | null): void => db.transaction(() => {
      db.prepare('UPDATE cloud_profiles SET seq = ?, tag = ?, whole = 0 WHERE id = ?').run(seq, tag, id)
      for (const table of ['cloud_documents', 'cloud_claims']) db.prepare(`UPDATE ${table} SET fresh = 0 WHERE profile_id = ? AND fresh = 1`).run(id)
    })(),
    /** For what this computer is about to write in it: higher than any before, also of what was sent and never answered. */
    nextMark: (id: string, at: number): number => (db.prepare('UPDATE cloud_profiles SET mark = MAX(mark + 1, ?) WHERE id = ? RETURNING mark').get(at, id) as { mark: number }).mark,
    /** Something of it is known that has not been in a finished feed yet. */
    hasFresh: (id: string): boolean => !!db.prepare('SELECT 1 FROM cloud_documents WHERE profile_id = ? AND fresh = 1 UNION ALL SELECT 1 FROM cloud_claims WHERE profile_id = ? AND fresh = 1 LIMIT 1').get(id, id),
    /** Its next round reads it from the beginning. */
    readWhole: (id: string): void => { db.prepare('UPDATE cloud_profiles SET whole = 1 WHERE id = ?').run(id) },
    setSynced: (id: string, at: string): void => { db.prepare('UPDATE cloud_profiles SET synced_at = ? WHERE id = ?').run(at, id) },
    /** Its projects stay on this computer, as local ones, and so does what collided in them. */
    forgetProfile: (id: string): void => { db.prepare('DELETE FROM cloud_profiles WHERE id = ?').run(id) },

    // Documents
    document: (profileId: string, name: string): StoredDocument | undefined => { const row = db.prepare('SELECT * FROM cloud_documents WHERE profile_id = ? AND name = ?').get(profileId, name) as DocumentRow | undefined; return row && asDocument(row) },
    documentByRecord: (profileId: string, recordId: string): StoredDocument | undefined => { const row = db.prepare('SELECT * FROM cloud_documents WHERE profile_id = ? AND record_id = ?').get(profileId, recordId) as DocumentRow | undefined; return row && asDocument(row) },
    /** Its record, without its content. */
    recordOf: (profileId: string, name: string): { recordId: string; rev: number; applied: boolean } | undefined => { const row = db.prepare('SELECT record_id, rev, applied FROM cloud_documents WHERE profile_id = ? AND name = ?').get(profileId, name) as Pick<DocumentRow, 'record_id' | 'rev' | 'applied'> | undefined; return row && { recordId: row.record_id, rev: row.rev, applied: row.applied === 1 } },
    /** What each computer says of how a Spec goes, without reading the rest of it. */
    progressOf: (profileId: string, recordId: string): Record<string, SpecProgress> => { const row = db.prepare("SELECT json_extract(content, '$.progress') AS progress FROM cloud_documents WHERE profile_id = ? AND record_id = ?").get(profileId, recordId) as { progress: string | null } | undefined; return readProgress(row?.progress ? JSON.parse(row.progress) : null) },
    /** Of a record, or of a turn whose document is not in the cloud yet. */
    nameOf: (profileId: string, recordId: string): string | undefined => (db.prepare('SELECT name FROM cloud_documents WHERE profile_id = ? AND record_id = ? UNION ALL SELECT name FROM cloud_claims WHERE profile_id = ? AND id = ? AND name IS NOT NULL').get(profileId, recordId, profileId, recordId) as { name: string } | undefined)?.name,
    /** What each project is, by its name. `gone`: it was deleted. */
    metas: (profileId: string): Array<{ name: string; gone: boolean }> => (db.prepare("SELECT name, content = 'null' AS gone FROM cloud_documents WHERE profile_id = ? AND name LIKE 'project/%/meta'").all(profileId) as Array<{ name: string; gone: number }>).map(({ name, gone }) => ({ name, gone: gone === 1 })),
    /** `prefixes`: only the ones whose name starts with one of them. */
    documents: (profileId: string, ...prefixes: string[]): StoredDocument[] => { const under = beginning(prefixes.length ? prefixes : ['']); return (db.prepare(`${LISTED} AND ${under.sql} ORDER BY name`).all(profileId, ...under.values) as DocumentRow[]).map(asListed(profileId)) },
    /** How many records of a kind a profile has, deleted ones too, and how long what they say is, before it is sealed. */
    roomOf: (profileId: string, kind: 'mission' | 'history'): { records: number; length: number } => db.prepare("SELECT COUNT(*) AS records, COALESCE(SUM(octet_length(content)), 0) AS length FROM cloud_documents WHERE profile_id = ? AND substr(name, 1, ?) = ?").get(profileId, kind.length + 1, `${kind}/`) as { records: number; length: number },
    freshDocuments: (profileId: string): Array<{ recordId: string; changedAt: number }> => (db.prepare('SELECT record_id, changed_at FROM cloud_documents WHERE profile_id = ? AND fresh = 1').all(profileId) as Array<{ record_id: string; changed_at: number }>).map(row => ({ recordId: row.record_id, changedAt: row.changed_at })),
    /** The missions whose name starts so that say that an agent is working in them. */
    workingMissions: (profileId: string, prefix: string): StoredDocument[] => (db.prepare("SELECT * FROM cloud_documents WHERE profile_id = ? AND substr(name, 1, ?) = ? AND (json_extract(content, '$.workingSince') IS NOT NULL OR json_extract(content, '$.asks') IS NOT NULL)").all(profileId, prefix.length, prefix) as DocumentRow[]).map(asDocument),
    owedDocuments: (profileId: string): StoredDocument[] => (db.prepare('SELECT * FROM cloud_documents WHERE profile_id = ? AND owed = 1 ORDER BY name').all(profileId) as DocumentRow[]).map(asDocument),
    /** The ones of a project that name one of its Specs by its number. */
    documentsNaming: (profileId: string, prefix: string, spec: number): StoredDocument[] => (db.prepare(`SELECT * FROM cloud_documents WHERE profile_id = ? AND substr(name, 1, ?) = ? AND applied = 1 AND content <> 'null' AND (
      json_extract(content, '$.card.parent_epic_id') = ? OR EXISTS (SELECT 1 FROM json_each(content, '$.specs') WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(content, '$.card.prerequisites') WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(content, '$.card.orphaned_child_ids') WHERE value = ?))`)
      .all(profileId, prefix.length, prefix, spec, spec, spec, spec) as DocumentRow[]).map(asDocument),
    saveDocument(profileId: string, document: StoredDocument): void {
      db.prepare(`INSERT INTO cloud_documents (profile_id, name, record_id, rev, changed_at, content, applied, ground, owed, fresh, writes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (profile_id, name) DO UPDATE SET record_id = excluded.record_id, rev = excluded.rev, changed_at = excluded.changed_at, content = excluded.content, applied = excluded.applied, ground = excluded.ground, owed = excluded.owed, fresh = excluded.fresh, writes = excluded.writes`)
        .run(profileId, document.name, document.recordId, document.rev, document.changedAt, JSON.stringify(document.content), document.applied ? 1 : 0, document.applied || document.ground === undefined ? null : JSON.stringify(document.ground), document.owed ? 1 : 0, document.fresh ? 1 : 0, JSON.stringify(document.writes))
    },
    /** As if they had never been known. */
    forgetDocuments: (profileId: string, prefixes: string[]): void => { const under = beginning(prefixes); db.prepare(`DELETE FROM cloud_documents WHERE profile_id = ? AND ${under.sql}`).run(profileId, ...under.values) },

    // What is not used
    asides: (profileId: string): StoredAside[] => (db.prepare('SELECT * FROM cloud_aside WHERE profile_id = ?').all(profileId) as Array<{ record_id: string; rev: number; changed_at: number; why: StoredAside['why'] }>).map(row => ({ recordId: row.record_id, rev: row.rev, changedAt: row.changed_at, why: row.why })),
    aside: (profileId: string, recordId: string): StoredAside | undefined => { const row = db.prepare('SELECT * FROM cloud_aside WHERE profile_id = ? AND record_id = ?').get(profileId, recordId) as { rev: number; changed_at: number; why: StoredAside['why'] } | undefined; return row && { recordId, rev: row.rev, changedAt: row.changed_at, why: row.why } },
    saveAside: (profileId: string, { recordId, rev, changedAt, why }: StoredAside): void => { db.prepare('INSERT OR REPLACE INTO cloud_aside (profile_id, record_id, rev, changed_at, why) VALUES (?, ?, ?, ?, ?)').run(profileId, recordId, rev, changedAt, why) },
    forgetAside: (profileId: string, recordId: string): void => { db.prepare('DELETE FROM cloud_aside WHERE profile_id = ? AND record_id = ?').run(profileId, recordId) },

    /** The project is no longer open here: what the cloud has stays known, for when it is opened again. By then nothing is in common for sure. */
    unapply: (profileId: string, prefixes: string[]): void => { const under = beginning(prefixes); db.prepare(`UPDATE cloud_documents SET applied = 0, ground = NULL WHERE profile_id = ? AND ${under.sql}`).run(profileId, ...under.values) },

    // Turns. The id of a claim is the record id of the document it is about.
    claim: (profileId: string, id: string): StoredClaim | undefined => { const row = db.prepare(`${CLAIM} AND id = ?`).get(profileId, id) as ClaimRow | undefined; return row && asClaim(row) },
    allClaims: (profileId: string): StoredClaim[] => (db.prepare(CLAIM).all(profileId) as ClaimRow[]).map(asClaim),
    /** The ones somebody holds. */
    claims: (profileId: string): StoredClaim[] => (db.prepare(`${CLAIM} AND device_id IS NOT NULL`).all(profileId) as ClaimRow[]).map(asClaim),
    /** The ones with something to finish here. */
    unfinishedClaims: (profileId: string): StoredClaim[] => (db.prepare(`${CLAIM} AND (taken_from IS NOT NULL OR lost_to IS NOT NULL)`).all(profileId) as ClaimRow[]).map(asClaim),
    /** `fresh`: as in a document. */
    saveClaim: (profileId: string, claim: Pick<StoredClaim, 'id' | 'deviceId' | 'epoch' | 'asked'>, fresh = false): void => { db.prepare('INSERT INTO cloud_claims (profile_id, id, device_id, epoch, fresh, asked) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (profile_id, id) DO UPDATE SET device_id = excluded.device_id, epoch = excluded.epoch, fresh = excluded.fresh, leaving = 0, asked = excluded.asked').run(profileId, claim.id, claim.deviceId, claim.epoch, fresh ? 1 : 0, flag(claim.asked)) },
    /** Before asking for the turn of a document: whatever becomes of it, this computer knows what it has. */
    nameClaim: (profileId: string, id: string, name: string): void => { db.prepare('INSERT INTO cloud_claims (profile_id, id, device_id, epoch, name, asked) VALUES (?, ?, NULL, 0, ?, 0) ON CONFLICT (profile_id, id) DO UPDATE SET name = excluded.name').run(profileId, id, name) },
    /** Before the request leaves: an answer that is lost, or that comes after closing the app, is still of something that was asked for. */
    noteAsked: (profileId: string, id: string, asked: boolean | null): void => { db.prepare('INSERT INTO cloud_claims (profile_id, id, device_id, epoch, asked) VALUES (?, ?, NULL, 0, ?) ON CONFLICT (profile_id, id) DO UPDATE SET asked = excluded.asked').run(profileId, id, flag(asked)) },
    noteLeaving: (profileId: string, id: string): void => { db.prepare('UPDATE cloud_claims SET leaving = 1, asked = 0 WHERE profile_id = ? AND id = ?').run(profileId, id) },
    /** Taking it is asking for it (`asked`). Null: it is finished, or given up. */
    noteTaking: (profileId: string, id: string, from: string | null): void => { db.prepare('INSERT INTO cloud_claims (profile_id, id, device_id, epoch, taken_from, asked) VALUES (?, ?, NULL, 0, ?, ?) ON CONFLICT (profile_id, id) DO UPDATE SET taken_from = excluded.taken_from, asked = CASE WHEN excluded.taken_from IS NULL THEN asked ELSE 1 END').run(profileId, id, from, from === null ? 0 : 1) },
    noteLost: (profileId: string, id: string, to: string | null): void => { db.prepare('UPDATE cloud_claims SET lost_to = ? WHERE profile_id = ? AND id = ?').run(to, profileId, id) },

    // The batch on its way
    outbox: (profileId: string): OutboxBatch | undefined => { const row = db.prepare('SELECT batch FROM cloud_outbox WHERE profile_id = ?').get(profileId) as { batch: string } | undefined; return row && JSON.parse(row.batch) as OutboxBatch },
    saveOutbox: (profileId: string, batch: OutboxBatch): void => { db.prepare('INSERT OR REPLACE INTO cloud_outbox (profile_id, change_id, batch) VALUES (?, ?, ?)').run(profileId, batch.changeId, JSON.stringify(batch)) },
    clearOutbox: (profileId: string): void => { db.prepare('DELETE FROM cloud_outbox WHERE profile_id = ?').run(profileId) },

    // Projects
    projects: (): StoredProject[] => db.prepare('SELECT * FROM cloud_projects ORDER BY id').all().map(asProject),
    project: (id: string): StoredProject | undefined => { const row = db.prepare('SELECT * FROM cloud_projects WHERE id = ?').get(id); return row ? asProject(row) : undefined },
    projectOf: (projectId: string): StoredProject | undefined => { const row = db.prepare('SELECT * FROM cloud_projects WHERE project_id = ?').get(projectId); return row ? asProject(row) : undefined },
    /** Opened, or no longer: its board is looked at afresh. */
    saveProject: (project: StoredProject): void => { db.prepare('INSERT INTO cloud_projects (id, profile_id, project_id, adopt) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET profile_id = excluded.profile_id, project_id = excluded.project_id, revision = 0, adopt = excluded.adopt').run(project.id, project.profileId, project.projectId, project.adopt ? 1 : 0) },
    setRevision: (id: string, revision: number): void => { db.prepare('UPDATE cloud_projects SET revision = ? WHERE id = ?').run(revision, id) },
    setAdopted: (id: string): void => { db.prepare('UPDATE cloud_projects SET adopt = 0 WHERE id = ?').run(id) },
    forgetProject: (id: string): void => { db.prepare('DELETE FROM cloud_projects WHERE id = ?').run(id) },
    /** Which repository of this computer each shared one is. */
    repositories: (cloudProjectId: string): Array<{ sharedId: string; localId: string }> => (db.prepare('SELECT shared_id, local_id FROM cloud_repositories WHERE cloud_project_id = ?').all(cloudProjectId) as Array<{ shared_id: string; local_id: string }>).map(row => ({ sharedId: row.shared_id, localId: row.local_id })),
    saveRepositories: (cloudProjectId: string, pairs: Array<{ sharedId: string; localId: string }>): void => db.transaction(() => {
      db.prepare('DELETE FROM cloud_repositories WHERE cloud_project_id = ?').run(cloudProjectId)
      const insert = db.prepare('INSERT INTO cloud_repositories (cloud_project_id, shared_id, local_id) VALUES (?, ?, ?)')
      for (const pair of pairs) insert.run(cloudProjectId, pair.sharedId, pair.localId)
    })(),

    // Conflicts. Another value in the same place is another one; the same value again is the same one.
    conflicts: (): StoredConflict[] => (db.prepare('SELECT * FROM cloud_conflicts ORDER BY at, id').all() as ConflictRow[]).map(asConflict),
    conflict: (id: string): StoredConflict | undefined => { const row = db.prepare('SELECT * FROM cloud_conflicts WHERE id = ?').get(id) as ConflictRow | undefined; return row && asConflict(row) },
    /** `projectId`: of this computer; null for the preferences of the app. */
    saveConflicts(projectId: string | null, name: LocalName, conflicts: MergeConflict[], at: string): void {
      const insert = db.prepare("INSERT INTO cloud_conflicts (id, project_id, name, path, other, conflict, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (IFNULL(project_id, ''), name, path, other) DO UPDATE SET conflict = excluded.conflict")
      for (const conflict of conflicts) insert.run(randomUUID(), projectId, name, JSON.stringify(conflict.path), digest({ value: (conflict.kept === 'mine' ? conflict.theirs : conflict.mine) ?? null, together: conflict.together ?? null }), JSON.stringify(conflict), at)
    },
    /** What they are about got another number here. */
    moveConflicts: (projectId: string, from: LocalName, to: LocalName): void => { db.prepare('UPDATE OR REPLACE cloud_conflicts SET name = ? WHERE project_id = ? AND name = ?').run(to, projectId, from) },
    forgetConflict: (id: string): void => { db.prepare('DELETE FROM cloud_conflicts WHERE id = ?').run(id) },

    /** Another person's account: nothing of the cloud before is remembered. Local projects, and what collided in them, are untouched. */
    clear: (): void => { db.prepare('DELETE FROM cloud_profiles').run() },
  }
}
