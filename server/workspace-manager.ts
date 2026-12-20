import fs from 'fs'
import path from 'path'

import { resolveHome } from './artifact-registry'

/**
 * The workspace of a project: the app-managed directory that holds what
 * Specrails keeps for it outside the person's repository (its spec store, the
 * state of its plugins, file summaries, its checks). It lives at
 * `<home>/.specrails/projects/<slug>/workspace`.
 *
 * Nothing is installed into it. An installation from before Specrails stopped
 * installing a framework may still hold provider directories there (and an
 * `openspec` link into the repository): they stay where they are, unused.
 */

/** Base dir holding all per-project app data. Overridable for tests.
 *  Resolves `$HOME` through `artifact-registry.resolveHome()` so this module and
 *  the registry NEVER diverge — both honour `SPECRAILS_REGISTRY_HOME` when no
 *  explicit home is threaded. Diverging here would create the `./project` symlink
 *  in a different tree than the registry's `workspaceDir` (BUG-ARTREG-01). */
function projectsBaseDir(home?: string): string {
  return path.join(resolveHome(home), '.specrails', 'projects')
}

/**
 * Compute the workspace path for a project without touching the filesystem.
 * Mirrors `artifact-registry.workspaceLayout(...).workspaceDir`.
 */
export function workspacePathFor(slug: string, home?: string): string {
  return path.join(projectsBaseDir(home), slug, 'workspace')
}

/**
 * Create or refresh the workspace dir for a project. Idempotent and cheap when
 * already up-to-date. Creates the workspace directory and a `./project`
 * symlink (junction on Windows) pointing at `projectPath`, with a
 * `project-path.txt` fallback when symlink/junction creation fails. Returns the
 * absolute workspace path.
 */
export function ensureWorkspace(slug: string, projectPath: string, home?: string): string {
  const ws = workspacePathFor(slug, home)
  fs.mkdirSync(ws, { recursive: true })
  ensureProjectLink(ws, projectPath)
  return ws
}

/**
 * Recursively remove the workspace dir for a project. The `project`
 * symlink/junction is unlinked explicitly (never followed) so the user's repo
 * is never touched. No-op when the dir does not exist.
 */
export function removeWorkspace(slug: string, home?: string): void {
  const ws = workspacePathFor(slug, home)
  if (!fs.existsSync(ws)) return

  // Unlink the links into the person's repository BEFORE the recursive remove,
  // so the repository is never followed or deleted: `project` points at it, and
  // an older installation may also hold an `openspec` link into it.
  // (POSIX symlinks unlink; Windows junctions rmdir.)
  for (const name of ['project', 'openspec']) {
    const linkPath = path.join(ws, name)
    try {
      const st = fs.lstatSync(linkPath)
      if (st.isSymbolicLink() || (process.platform === 'win32' && st.isDirectory())) {
        try { fs.unlinkSync(linkPath) } catch {
          try { fs.rmdirSync(linkPath) } catch { /* best-effort */ }
        }
      }
    } catch {
      /* link may not exist */
    }
  }

  fs.rmSync(ws, { recursive: true, force: true })
}

/**
 * Ensure `<ws>/project` resolves to `<projectPath>` (symlink on POSIX, junction
 * on Windows). Recreated when the existing target differs. On both symlink and
 * junction failure, writes a `project-path.txt` fallback.
 */
function ensureProjectLink(cwd: string, projectPath: string): void {
  const linkPath = path.join(cwd, 'project')
  const fallbackPath = path.join(cwd, 'project-path.txt')

  let needsCreate = true
  try {
    const st = fs.lstatSync(linkPath)
    if (st.isSymbolicLink()) {
      const current = fs.readlinkSync(linkPath)
      if (path.resolve(cwd, current) === path.resolve(projectPath)) {
        needsCreate = false
      } else {
        fs.unlinkSync(linkPath)
      }
    } else {
      // existing non-symlink (e.g. Windows junction or stale dir) — replace
      try { fs.unlinkSync(linkPath) } catch {
        try { fs.rmdirSync(linkPath) } catch { /* best-effort */ }
      }
    }
  } catch {
    /* link does not exist — fall through to create */
  }

  if (needsCreate) {
    let created = false
    if (process.platform === 'win32') {
      try {
        fs.symlinkSync(projectPath, linkPath, 'junction')
        created = true
      } catch { /* fall through to plain symlink */ }
    }
    if (!created) {
      try {
        fs.symlinkSync(projectPath, linkPath)
        created = true
      } catch { /* fall through to text fallback */ }
    }
    if (!created) {
      // Final fallback: write the absolute path so the model can use it.
      fs.writeFileSync(fallbackPath, projectPath, 'utf-8')
      return
    }
  }

  // If we successfully created/verified the symlink, clean up any stale
  // fallback file from a prior failed attempt.
  if (fs.existsSync(fallbackPath)) {
    try { fs.unlinkSync(fallbackPath) } catch { /* ignore */ }
  }
}
