// Moves the data of a project out of the person's repository
// (legacy-install-migration).
//
// A "legacy" project is one an older Specrails installed INSIDE the repository:
// `<repo>/.specrails/specrails-version` exists and its workspace holds nothing
// yet. For each one, serialized and in the background:
//   1. the plan is journaled write-ahead to
//      `~/.specrails/projects/<slug>/migration-log.json` (fail-open, resumable),
//   2. the workspace is marked as the place the project's data lives,
//   3. the project's own state moves from `<repo>/.specrails/` (and each
//      provider's `agent-memory/`) into the workspace,
//   4. the MCP server keys Specrails' own plugins wrote into the repository's
//      `.mcp.json` are removed, key by key (they are written to the workspace
//      from then on).
//
// Nothing else in the repository is touched. What an older Specrails installed
// there (agents, commands, skills, rules, the `.specrails/` version marker)
// stays where it is, unused: a journal an older version left with deletions
// still to run has them skipped, never executed.
//
// Kill switch: SPECRAILS_LEGACY_MIGRATION=false disables the whole sweep.

import * as fs from 'fs'
import * as path from 'path'
import { listAdapters } from './providers'
import { resolveHome } from './artifact-registry'
import { ensureWorkspace, workspacePathFor } from './workspace-manager'
import { isWorkspacePopulated, markWorkspace } from './workspace-resolution'
import { PluginManager } from './plugin-manager'
import { BUNDLED_PLUGINS } from './plugins'

export function isLegacyMigrationEnabled(): boolean {
  const v = (process.env.SPECRAILS_LEGACY_MIGRATION ?? '').toLowerCase()
  return v !== 'false' && v !== '0' && v !== 'off'
}

export interface MigrationProject {
  id: string
  slug: string
  path: string
}

interface JournalEntry {
  /** `delete` is only found in a journal an older version wrote: it is skipped. */
  action: 'move' | 'delete' | 'mcp-key-remove'
  src: string
  dest?: string
  reason: string
  executed: boolean
  /** Why the entry was left undone on purpose. */
  skipped?: string
  error?: string
}

interface MigrationJournal {
  schemaVersion: 1
  projectId: string
  repoPath: string
  startedAt: string
  finishedAt?: string
  entries: JournalEntry[]
}

interface MigrationResult {
  projectId: string
  migrated: boolean
  skippedReason?: string
  error?: string
  journalPath?: string
}

interface MigrationIO {
  /** Mcp key removal seam (defaults to PluginManager.removeMcpServers). */
  removeMcpKeys?: (repoPath: string, keys: string[]) => Promise<void>
}

/** True when the project still keeps its data inside the repository an older Specrails installed into. */
export function isLegacyProject(project: MigrationProject): boolean {
  if (!fs.existsSync(path.join(project.path, '.specrails', 'specrails-version'))) return false
  return !isWorkspacePopulated(workspacePathFor(project.slug))
}

export function journalPathFor(slug: string): string {
  return path.join(resolveHome(), 'projects', slug, 'migration-log.json')
}

// ─── State move ──────────────────────────────────────────────────────────────

const STATE_ENTRIES = [
  'profiles',
  'local-tickets.json',
  'backlog-config.json',
  'state',
  'file-summaries',
  'plugins',
]

function planStateMoves(repoPath: string, workspace: string): Array<{ src: string; dest: string; reason: string }> {
  const moves: Array<{ src: string; dest: string; reason: string }> = []
  const repoSpecrails = path.join(repoPath, '.specrails')
  for (const entry of STATE_ENTRIES) {
    const src = path.join(repoSpecrails, entry)
    if (fs.existsSync(src)) {
      moves.push({ src, dest: path.join(workspace, '.specrails', entry), reason: `per-project state (${entry})` })
    }
  }
  // Provider agent-memory (real per-project state, never framework).
  for (const adapter of listAdapters()) {
    const src = path.join(repoPath, adapter.projectDirName, 'agent-memory')
    if (fs.existsSync(src)) {
      moves.push({ src, dest: path.join(workspace, adapter.projectDirName, 'agent-memory'), reason: 'agent memory' })
    }
  }
  return moves
}

function moveOverwriting(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  // Repo state is the REAL user data: it wins over anything already in the workspace.
  fs.rmSync(dest, { recursive: true, force: true })
  try {
    fs.renameSync(src, dest)
  } catch {
    // Cross-device fallback. JS traversal avoids Node 22's native Unicode copy
    // failure on Windows (nodejs/node#61878). The destination is cleared before
    // this copy; remove the source state only after copying succeeds.
    fs.cpSync(src, dest, { recursive: true, filter: () => true, mode: fs.constants.COPYFILE_FICLONE })
    fs.rmSync(src, { recursive: true, force: true })
  }
}

// ─── Journal ─────────────────────────────────────────────────────────────────

function writeJournal(journalPath: string, journal: MigrationJournal): void {
  fs.mkdirSync(path.dirname(journalPath), { recursive: true })
  const tmp = `${journalPath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(journal, null, 2), 'utf-8')
  fs.renameSync(tmp, journalPath)
}

export function readJournal(journalPath: string): MigrationJournal | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as MigrationJournal
    return parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.entries) ? parsed : null
  } catch {
    return null
  }
}

// ─── Per-project migration ───────────────────────────────────────────────────

export async function migrateProject(project: MigrationProject, io?: MigrationIO): Promise<MigrationResult> {
  const journalPath = journalPathFor(project.slug)

  // Resume path: a prior crash left unexecuted entries — re-attempt those only.
  const prior = readJournal(journalPath)
  const resuming = prior !== null && !prior.finishedAt && prior.entries.some((e) => !e.executed && !e.skipped)

  if (!resuming && !isLegacyProject(project)) {
    return { projectId: project.id, migrated: false, skippedReason: 'not-legacy' }
  }

  const workspace = workspacePathFor(project.slug)

  // 1. Plan, write-ahead.
  const journal: MigrationJournal = resuming
    ? (prior as MigrationJournal)
    : {
        schemaVersion: 1,
        projectId: project.id,
        repoPath: project.path,
        startedAt: new Date().toISOString(),
        entries: [],
      }

  if (!resuming) {
    for (const m of planStateMoves(project.path, workspace)) {
      journal.entries.push({ action: 'move', src: m.src, dest: m.dest, reason: m.reason, executed: false })
    }
    // Surgical .mcp.json cleanup: only bundled-plugin-owned keys.
    const ownedKeys = BUNDLED_PLUGINS.flatMap((p) => p.manifest.owns.mcpServers ?? [])
    if (ownedKeys.length > 0 && fs.existsSync(path.join(project.path, '.mcp.json'))) {
      journal.entries.push({
        action: 'mcp-key-remove',
        src: path.join(project.path, '.mcp.json'),
        reason: `plugin-owned mcp keys (${ownedKeys.join(', ')})`,
        executed: false,
      })
    }
    writeJournal(journalPath, journal) // the plan is on disk BEFORE anything moves
  }

  // 2. The workspace becomes the place this project's data lives. From here the
  //    project reads its workspace, so the moves below must complete (a crash
  //    resumes them from the journal).
  try {
    ensureWorkspace(project.slug, project.path)
    if (!isWorkspacePopulated(workspace) && !markWorkspace(workspace)) throw new Error('the workspace marker could not be written')
  } catch (err) {
    return {
      projectId: project.id,
      migrated: false,
      error: `workspace could not be prepared: ${err instanceof Error ? err.message : String(err)}`,
      journalPath,
    }
  }

  const removeMcpKeys = io?.removeMcpKeys
    ?? (async (repoPath: string, keys: string[]) => {
      await PluginManager.removeMcpServers(repoPath, keys, 'claude')
    })

  // 3 + 4. Execute.
  for (const entry of journal.entries) {
    if (entry.executed || entry.skipped) continue
    try {
      if (entry.action === 'delete') {
        // Planned by an older version: what it installed in the repository stays there.
        entry.skipped = 'files in the repository are left in place'
        writeJournal(journalPath, journal)
        continue
      }
      if (entry.action === 'move' && entry.dest) {
        if (fs.existsSync(entry.src)) moveOverwriting(entry.src, entry.dest)
      } else if (entry.action === 'mcp-key-remove') {
        const ownedKeys = BUNDLED_PLUGINS.flatMap((p) => p.manifest.owns.mcpServers ?? [])
        await removeMcpKeys(project.path, ownedKeys)
      }
      entry.executed = true
      writeJournal(journalPath, journal)
    } catch (err) {
      // Fail-open: stop here for this project. State already moved keeps working
      // (the project reads its workspace), and the next start resumes the rest.
      entry.error = err instanceof Error ? err.message : String(err)
      writeJournal(journalPath, journal)
      return {
        projectId: project.id,
        migrated: false,
        error: `migration halted at ${entry.action} ${entry.src}: ${entry.error}`,
        journalPath,
      }
    }
  }

  journal.finishedAt = new Date().toISOString()
  writeJournal(journalPath, journal)
  return { projectId: project.id, migrated: true, journalPath }
}

// ─── Startup sweep ───────────────────────────────────────────────────────────

/**
 * Serialized background sweep over registered projects. Never throws; each
 * project's outcome is logged, failures surface once as a console warning
 * (non-blocking by design — the project keeps working either way).
 */
export async function runLegacyMigrationSweep(
  projects: MigrationProject[],
  io?: MigrationIO,
): Promise<MigrationResult[]> {
  if (!isLegacyMigrationEnabled()) return []
  const results: MigrationResult[] = []
  for (const project of projects) {
    try {
      const result = await migrateProject(project, io)
      results.push(result)
      if (result.migrated) {
        console.log(`[legacy-migration] migrated ${project.slug} (journal: ${result.journalPath})`)
      } else if (result.error) {
        console.warn(`[legacy-migration] ${project.slug}: ${result.error}`)
      }
    } catch (err) {
      results.push({
        projectId: project.id,
        migrated: false,
        error: err instanceof Error ? err.message : String(err),
      })
      console.warn(`[legacy-migration] ${project.slug} threw:`, err)
    }
  }
  return results
}
