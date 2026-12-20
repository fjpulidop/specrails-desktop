// Job-log search index (CD6, migration 86): an FTS5 trigram index over what a
// person remembered about a run of the old jobs world. Runs are gone; what is
// left is what the migration needs to create the index and backfill it, so a
// database upgraded from any older build ends in the same shape.
//
//   - field `command`  the job's command line
//   - field `loop`     the loop's name (loop runs share their job's id)
//   - field `phase`    phase / step titles the run went through
//   - field `failure`  the failure kind of a failed / blocked / stalled run
//   - field `detail`   the diagnosis' one-sentence detail and host-blocker text
//
// Layout: `job_search_docs` is the ordinary table (indexed by job_id);
// `job_search_fts` is an external-content FTS5 table over it, kept in sync by
// triggers.
import type { DbInstance } from './types'

type JobSearchField = 'command' | 'loop' | 'phase' | 'failure' | 'detail'

/** Longest text kept per document. */
const JOB_SEARCH_MAX_TEXT = 300
/** Phase documents kept per job. */
const JOB_SEARCH_MAX_PHASES = 30
/** Jobs the backfill indexes (newest first). */
const JOB_SEARCH_BACKFILL_JOBS = 5_000

export function createJobSearchSchema(db: DbInstance): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS job_search_docs (
      id     INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      field  TEXT NOT NULL,
      text   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_job_search_docs_job ON job_search_docs(job_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS job_search_fts USING fts5(
      text,
      content='job_search_docs',
      content_rowid='id',
      tokenize='trigram remove_diacritics 1'
    );
    CREATE TRIGGER IF NOT EXISTS job_search_docs_ai AFTER INSERT ON job_search_docs BEGIN
      INSERT INTO job_search_fts(rowid, text) VALUES (new.id, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS job_search_docs_ad AFTER DELETE ON job_search_docs BEGIN
      INSERT INTO job_search_fts(job_search_fts, rowid, text) VALUES ('delete', old.id, old.text);
    END;
    CREATE TRIGGER IF NOT EXISTS job_search_docs_au AFTER UPDATE ON job_search_docs BEGIN
      INSERT INTO job_search_fts(job_search_fts, rowid, text) VALUES ('delete', old.id, old.text);
      INSERT INTO job_search_fts(rowid, text) VALUES (new.id, new.text);
    END;
  `)
}

function clip(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  return flat.length > JOB_SEARCH_MAX_TEXT ? `${flat.slice(0, JOB_SEARCH_MAX_TEXT - 1)}…` : flat
}

function diagnosisDocs(raw: unknown): Array<[JobSearchField, string]> {
  if (typeof raw !== 'string' || !raw) return []
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return [] }
  if (!parsed || typeof parsed !== 'object') return []
  const d = parsed as Record<string, unknown>
  const docs: Array<[JobSearchField, string]> = []
  const kind = clip(typeof d.kind === 'string' ? d.kind.replace(/_/g, ' ') : null)
  if (kind) docs.push(['failure', kind])
  const phase = clip(d.phase)
  if (phase) docs.push(['phase', phase])
  const detail = clip(d.detail)
  if (detail) docs.push(['detail', detail])
  const blocker = d.blocker
  if (blocker && typeof blocker === 'object') {
    const b = blocker as Record<string, unknown>
    const reason = clip(b.reason)
    if (reason) docs.push(['detail', reason])
    const action = clip(b.requiredAction)
    if (action) docs.push(['detail', action])
  }
  return docs
}

function collectDocs(db: DbInstance, jobId: string): Array<[JobSearchField, string]> | null {
  const job = db.prepare('SELECT command FROM jobs WHERE id = ?').get(jobId) as { command: string } | undefined
  if (!job) return null
  const docs: Array<[JobSearchField, string]> = []
  const command = clip(job.command)
  if (command) docs.push(['command', command])
  const run = db.prepare('SELECT loop_name, failure_diagnosis FROM loop_runs WHERE id = ?').get(jobId) as
    | { loop_name: string | null; failure_diagnosis: string | null } | undefined
  const loop = clip(run?.loop_name)
  if (loop) docs.push(['loop', loop])
  const seen = new Set<string>()
  const phases = db.prepare('SELECT phase FROM job_phases WHERE job_id = ? ORDER BY updated_at LIMIT ?').all(jobId, JOB_SEARCH_MAX_PHASES) as Array<{ phase: string }>
  for (const { phase } of phases) {
    const text = clip(phase)
    if (text && !seen.has(text)) { seen.add(text); docs.push(['phase', text]) }
  }
  for (const doc of diagnosisDocs(run?.failure_diagnosis)) {
    if (doc[0] === 'phase') {
      if (seen.has(doc[1])) continue
      seen.add(doc[1])
    }
    docs.push(doc)
  }
  return docs
}

function indexJob(db: DbInstance, jobId: string): void {
  const docs = collectDocs(db, jobId)
  db.prepare('DELETE FROM job_search_docs WHERE job_id = ?').run(jobId)
  if (!docs) return
  const insert = db.prepare('INSERT INTO job_search_docs (job_id, field, text) VALUES (?, ?, ?)')
  for (const [field, text] of docs) insert.run(jobId, field, text)
}

/** One-time (re-runnable) backfill: rebuild the whole index from jobs, phases and loop runs. */
export function rebuildJobSearchIndex(db: DbInstance): number {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM job_search_docs').run()
    const ids = db.prepare('SELECT id FROM jobs ORDER BY started_at DESC LIMIT ?').all(JOB_SEARCH_BACKFILL_JOBS) as Array<{ id: string }>
    for (const { id } of ids) indexJob(db, id)
    return ids.length
  })
  return tx() as number
}
