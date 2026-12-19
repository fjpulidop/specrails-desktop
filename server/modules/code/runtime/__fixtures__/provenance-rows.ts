/**
 * Test-only: writes `file_provenance` history the way earlier versions recorded
 * it (one row per touched path, its stored patch and its story stats), so the
 * readers the Code explorer still uses can be tested against real rows.
 */
import type { DbInstance } from '../../../../db'
import type { ProvenanceKind, ProvenanceRow } from '../file-provenance'

export interface SeedDiffEntry { path: string; status: 'A' | 'M' | 'D' | 'R'; renamedFrom?: string }
export interface StoredPatch { patch: string; truncated: boolean }

const EXCERPT_MAX_BYTES = 4096

function diffStats(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) added += 1
    else if (line.startsWith('-')) removed += 1
  }
  return { added, removed }
}

function excerpt(patch: string): string {
  if (Buffer.byteLength(patch, 'utf8') <= EXCERPT_MAX_BYTES) return patch
  let out = ''
  for (const line of patch.split('\n')) {
    const candidate = out.length > 0 ? `${out}\n${line}` : line
    if (Buffer.byteLength(candidate, 'utf8') > EXCERPT_MAX_BYTES) break
    out = candidate
  }
  return `${out}\n[specrails-desktop] excerpt truncated\n`
}

/** A rename is two rows: the new path (modified) and the old one (deleted). */
export function seedProvenance(
  db: DbInstance,
  runId: string,
  ticketId: number | null,
  diff: SeedDiffEntry[],
  atMs: number = Date.now(),
  patches?: Map<string, StoredPatch>,
  repositoryId?: string,
): ProvenanceRow[] {
  const pending: Array<{ file_path: string; kind: ProvenanceKind }> = []
  for (const entry of diff) {
    if (entry.status === 'A') pending.push({ file_path: entry.path, kind: 'created' })
    else if (entry.status === 'M') pending.push({ file_path: entry.path, kind: 'modified' })
    else if (entry.status === 'D') pending.push({ file_path: entry.path, kind: 'deleted' })
    else {
      pending.push({ file_path: entry.path, kind: 'modified' })
      if (entry.renamedFrom !== undefined) pending.push({ file_path: entry.renamedFrom, kind: 'deleted' })
    }
  }
  const insert = db.prepare(repositoryId === undefined
    ? 'INSERT INTO file_provenance (file_path, ticket_id, job_id, kind, at) VALUES (?, ?, ?, ?, ?)'
    : 'INSERT INTO file_provenance (file_path, ticket_id, job_id, kind, at, repository_id) VALUES (?, ?, ?, ?, ?, ?)')
  const insertPatch = db.prepare('INSERT OR REPLACE INTO file_provenance_diffs (provenance_id, patch, truncated) VALUES (?, ?, ?)')
  const insertContribution = db.prepare(`INSERT OR REPLACE INTO file_story_contributions
    (provenance_id, job_id, file_path, added_lines, removed_lines, patch_excerpt) VALUES (?, ?, ?, ?, ?, ?)`)
  const rows: ProvenanceRow[] = []
  db.transaction(() => {
    for (const row of pending) {
      const id = Number(insert.run(row.file_path, ticketId, runId, row.kind, atMs, ...(repositoryId === undefined ? [] : [repositoryId])).lastInsertRowid)
      rows.push({ id, ...(repositoryId === undefined ? {} : { repository_id: repositoryId }), file_path: row.file_path, ticket_id: ticketId, job_id: runId, kind: row.kind, at: atMs })
      const stored = patches?.get(row.file_path)
      if (!stored) continue
      insertPatch.run(id, stored.patch, stored.truncated ? 1 : 0)
      const stats = diffStats(stored.patch)
      insertContribution.run(id, runId, row.file_path, stats.added, stats.removed, excerpt(stored.patch))
    }
  })()
  return rows
}
