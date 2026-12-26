/**
 * File provenance (read side): the `file_provenance` rows earlier versions
 * recorded for every file a run created, modified or deleted, and their stored
 * patches. The Code explorer still shows that history; nothing writes new rows.
 */
import type { DbInstance } from '../../../db'
import { provenanceRepositoryFilter, type ProvenanceRepositoryScope } from '../../../project-repository-provenance'

export type ProvenanceKind = 'created' | 'modified' | 'deleted'

export interface ProvenanceRow {
  id: number
  repository_id?: string | null
  file_path: string
  ticket_id: number | null
  job_id: string | null
  kind: ProvenanceKind
  at: number
}

// project-git.ts (the Agent-Mode git bar), the code explorer, delivery and the
// git diagnostics run the same cwd-scoped git calls and need the identical
// hostile-repo hardening. Computed PER CALL, never at module load: the startup
// path resolver prepends the bundled git directory to process.env.PATH after
// this module was imported, and a snapshot taken earlier could not find git in
// a packaged app without a system git — every guard then failed closed.
export function gitExecEnv(): NodeJS.ProcessEnv {
  // Inherit the parent env but STRIP git-location vars. If the app process (or a
  // parent) ever exports GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE, every cwd-scoped
  // git call would silently operate on that repo instead of the project. Always
  // pin git to the cwd we pass.
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  delete env.GIT_COMMON_DIR
  delete env.GIT_OBJECT_DIRECTORY
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_ASKPASS = 'echo'
  env.GCM_INTERACTIVE = 'never'
  // M2: these git calls run INSIDE the project repo (cwd = project.path), and git
  // honors the repo's own .git/config. A hostile repo added as a project can ship
  // `[core] fsmonitor = <script>` (or a hook) that git executes during index
  // refresh (diff / status) → RCE. Override the hook-bearing keys for ALL
  // invocations via GIT_CONFIG_PARAMETERS (same precedence as `-c`, so it wins
  // over the repo's local config). Disabling fsmonitor only costs a perf hint;
  // these reads never need hooks.
  // The settings of the whole computer are read, as the person's own are: no
  // repository can write them, and Git for Windows keeps there how lines end and
  // the filters of large files. Without them, files that nobody has touched look
  // changed, and switching branch is refused or writes them wrong.
  env.GIT_CONFIG_PARAMETERS = "'core.fsmonitor=false' 'core.hooksPath=/dev/null' 'protocol.ext.allow=user'"
  return env
}

export function getProvenanceDiff(
  db: DbInstance,
  projectId: string,
  jobId: string,
  filePath: string,
  repository?: ProvenanceRepositoryScope,
): { patch: string; truncated: boolean } | null {
  void projectId
  try {
    const scope = provenanceRepositoryFilter(db, repository, 'p')
    const row = db.prepare(
      `SELECT d.patch, d.truncated
       FROM file_provenance p
       JOIN file_provenance_diffs d ON d.provenance_id = p.id
       WHERE p.job_id = ? AND p.file_path = ? AND ${scope.sql}
       ORDER BY p.at DESC, p.id DESC
       LIMIT 1`,
    ).get(jobId, filePath, ...scope.params) as { patch: string; truncated: number } | undefined
    return row ? { patch: row.patch, truncated: row.truncated === 1 } : null
  } catch {
    return null
  }
}

export function listProvenanceByTicket(
  db: DbInstance,
  projectId: string,
  ticketId: number,
  repository?: ProvenanceRepositoryScope,
): ProvenanceRow[] {
  void projectId
  const scope = provenanceRepositoryFilter(db, repository)
  return db.prepare(
    `SELECT id, file_path, ticket_id, job_id, kind, at
     FROM file_provenance WHERE ticket_id = ? AND ${scope.sql} ORDER BY at DESC`,
  ).all(ticketId, ...scope.params) as ProvenanceRow[]
}

export function listProvenanceByPath(
  db: DbInstance,
  projectId: string,
  filePath: string,
  repository?: ProvenanceRepositoryScope,
): ProvenanceRow[] {
  void projectId
  const scope = provenanceRepositoryFilter(db, repository)
  return db.prepare(
    `SELECT id, file_path, ticket_id, job_id, kind, at
     FROM file_provenance WHERE file_path = ? AND ${scope.sql} ORDER BY at DESC`,
  ).all(filePath, ...scope.params) as ProvenanceRow[]
}
