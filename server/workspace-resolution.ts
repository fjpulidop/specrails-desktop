/**
 * workspace-resolution — the SINGLE gate that says where a project's data lives.
 * Every reader and writer of a project's own files (its spec store, plugin
 * state, file summaries, checks) funnels through `resolveProjectExecution(...)`.
 *
 * A project keeps its data in one of two places:
 *
 *   - **its workspace**, the app-managed directory under the Specrails home
 *     (`<home>/.specrails/projects/<slug>/workspace`), or
 *   - **its repository** (`<repo>/.specrails/`), for an installation from before
 *     data was moved out of repositories.
 *
 * THE GATE. A project uses its workspace when it has a registry entry AND one of:
 *
 *   1. the workspace carries a marker: the one an older Specrails wrote when it
 *      installed there (`.specrails/specrails-version`), or the one this module
 *      writes (`.specrails/desktop-workspace`); or
 *   2. nothing of Specrails was ever kept in the repository: no installation
 *      marker, no integration contract, no spec store and no `.specrails/`
 *      directory. That is every project registered from now on. The gate then
 *      writes its marker, so the answer stays the same whatever appears in the
 *      repository later.
 *
 * Everything else resolves exactly as it always did, so no existing
 * installation sees its data move:
 *
 *   - a repository with its own installation keeps everything in-repo;
 *   - a project registered by an older Specrails whose workspace was never
 *     installed, and that already keeps files under `<repo>/.specrails/`, keeps
 *     them there and only its spec store in the workspace (as before).
 *
 * The workspace path is ALWAYS read from the registry entry (an adopted repo's
 * registry slug may differ from the desktop.sqlite slug); never recompute it
 * from a desktop slug.
 */

import fs from 'fs'
import path from 'path'
import { resolveArtifacts, type ResolvedArtifacts } from './artifact-registry'
import { ensureWorkspace } from './workspace-manager'
import { resolveTicketStoragePath } from './modules/specs/runtime/ticket-store'

/** Minimal project shape this module needs (a subset of `ProjectRow`). */
interface ResolvableProject {
  /** desktop.sqlite slug. Selects the project's own entry when several projects
   *  share the repo; otherwise only a fallback for the workspace link when the
   *  registry entry (the authoritative slug) is somehow missing one. */
  slug?: string
  /** The user's repo path — the canonical key into the registry. */
  path: string
}

/** Where a project's data lives, and how a process that works on it is started. */
interface ProjectExecution {
  /** True when the project keeps its data in its workspace. False ⇒ in the repository. */
  relocated: boolean
  /** Working directory of a process that reads the project's own files: the
   *  workspace when relocated, else project.path. */
  cwd: string
  /** The user's repo. ALWAYS project.path — provenance/git/source reads use this,
   *  NEVER the workspace. */
  repoDir: string
  /** The workspace dir when relocated, else null. */
  workspaceDir: string | null
  /** Workspace paths when relocated; repo-relative paths otherwise. */
  ticketsPath: string
  backlogConfigPath: string
  profilesDir: string
  pluginsStateDir: string
  fileSummariesDir: string
  /** `.specrails` root for the resolved layout. */
  specrailsDir: string
  stateDir: string
  /** Env vars to MERGE into the spawn env. Empty `{}` for an in-repo project,
   *  except `SPECRAILS_TICKETS_PATH` for one that keeps only its spec store in
   *  the workspace. */
  env: Record<string, string>
}

/** The marker an older Specrails wrote into a workspace once it had installed there. */
const INSTALLED_WORKSPACE_MARKER = path.join('.specrails', 'specrails-version')
/** The marker this module writes: the project keeps its data in this workspace. */
const DESKTOP_WORKSPACE_MARKER = path.join('.specrails', 'desktop-workspace')

/** True when the workspace carries either marker: the project's data lives there. */
export function isWorkspacePopulated(workspaceDir: string): boolean {
  try {
    return fs.existsSync(path.join(workspaceDir, INSTALLED_WORKSPACE_MARKER)) || fs.existsSync(path.join(workspaceDir, DESKTOP_WORKSPACE_MARKER))
  } catch {
    return false
  }
}

/** Record that a project keeps its data in this workspace. False when it could not be written. */
export function markWorkspace(workspaceDir: string): boolean {
  try {
    const marker = path.join(workspaceDir, DESKTOP_WORKSPACE_MARKER)
    fs.mkdirSync(path.dirname(marker), { recursive: true })
    fs.writeFileSync(marker, '1\n', { flag: 'wx' })
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST'
  }
}

/**
 * THE GATE. Resolve where a project's data lives. Read-only with respect to the
 * registry; its only side effects are, for a project that uses its workspace,
 * (re)creating the workspace `./project` link and writing the workspace marker
 * the first time.
 */
export function resolveProjectExecution(
  project: ResolvableProject,
  home?: string,
): ProjectExecution {
  const repoDir = project.path
  let art: ResolvedArtifacts
  try {
    art = resolveArtifacts(project.path, { allocate: false, projectSlug: project.slug }, home)
  } catch {
    // A registry read failure must never break a caller: fall back to the repository.
    return legacyExecution(repoDir)
  }

  // No registry entry ⇒ the repository.
  if (art.isLegacy) {
    return legacyExecution(repoDir)
  }

  if (!isWorkspacePopulated(art.workspaceDir)) {
    const pending = pendingWorkspaceTicketsPath(project, art)
    // A repository with its own installation, contract or spec store keeps everything in-repo.
    if (!pending) return legacyExecution(repoDir)
    // Registered by an older Specrails that never installed its workspace, and already
    // keeping files in the repository: they stay there, only the spec store is in the workspace.
    if (!art.shared && fs.existsSync(path.join(repoDir, '.specrails'))) {
      return { ...legacyExecution(repoDir), ticketsPath: pending, env: { SPECRAILS_TICKETS_PATH: pending } }
    }
    // Nothing of Specrails in the repository: the workspace holds the project's data from the start.
    markWorkspace(art.workspaceDir)
  }

  // (Re)create the workspace `./project` link so a process started in the
  // workspace can still reach the repo. ALWAYS use the REGISTRY entry's slug (an
  // adopted repo's registry slug may differ from the desktop slug) so the link
  // lands in the workspace the registry names. Best-effort: a link failure must
  // not fail the caller (ensureWorkspace falls back to project-path.txt).
  const workspaceSlug = art.entry?.slug ?? project.slug
  try {
    if (workspaceSlug) ensureWorkspace(workspaceSlug, repoDir, home)
  } catch {
    /* non-fatal — ensureWorkspace already has its own fallbacks */
  }

  const env: Record<string, string> = {
    SPECRAILS_REPO_DIR: repoDir,
    SPECRAILS_WORKSPACE_DIR: art.workspaceDir,
    SPECRAILS_TICKETS_PATH: art.ticketsPath,
    SPECRAILS_STATE_DIR: art.stateDir,
    SPECRAILS_BACKLOG_CONFIG_PATH: art.backlogConfigPath,
    SPECRAILS_PROFILES_DIR: art.profilesDir,
  }

  return {
    relocated: true,
    cwd: art.workspaceDir,
    repoDir,
    workspaceDir: art.workspaceDir,
    ticketsPath: art.ticketsPath,
    backlogConfigPath: art.backlogConfigPath,
    profilesDir: art.profilesDir,
    pluginsStateDir: art.pluginsStateDir,
    fileSummariesDir: art.fileSummariesDir,
    specrailsDir: art.specrailsDir,
    stateDir: art.stateDir,
    env,
  }
}

/**
 * The spec store a project reads and writes right now. Every ticket read and
 * write funnels through here so the board, the routes and the Spec records
 * agree on ONE file: the workspace store of a project that uses its workspace
 * (or keeps only its spec store there), else the in-repo store.
 */
export function resolveProjectTicketsPath(project: ResolvableProject, home?: string): string {
  const exec = resolveProjectExecution(project, home)
  if (exec.relocated || exec.env.SPECRAILS_TICKETS_PATH) return exec.ticketsPath
  return resolveTicketStoragePath(project.path)
}

/** The workspace store of a registered project whose workspace carries no marker;
 *  null when the project keeps its in-repo store. */
function pendingWorkspaceTicketsPath(project: ResolvableProject, art: ResolvedArtifacts): string | null {
  if (art.isLegacy || !art.ticketsPath) return null
  // A project sharing the repo never reads the repo's own in-repo store: that is the owner's.
  if (art.shared) return art.ticketsPath
  // A repository with its own in-repo install (or an integration contract that
  // may name its store) keeps the in-repo store on purpose.
  if (fs.existsSync(path.join(project.path, '.specrails', 'specrails-version')) || fs.existsSync(path.join(project.path, '.specrails-version'))) return null
  if (fs.existsSync(path.join(project.path, '.claude', 'integration-contract.json'))) return null
  // Specs already live in the repository: keep them there, never split them.
  if (fs.existsSync(resolveTicketStoragePath(project.path))) return null
  return art.ticketsPath
}

/** Build the in-repo execution. */
function legacyExecution(repoDir: string): ProjectExecution {
  const specrailsDir = path.join(repoDir, '.specrails')
  return {
    relocated: false,
    cwd: repoDir,
    repoDir,
    workspaceDir: null,
    ticketsPath: path.join(specrailsDir, 'local-tickets.json'),
    backlogConfigPath: path.join(specrailsDir, 'backlog-config.json'),
    profilesDir: path.join(specrailsDir, 'profiles'),
    pluginsStateDir: path.join(specrailsDir, 'plugins'),
    fileSummariesDir: path.join(specrailsDir, 'file-summaries'),
    specrailsDir,
    stateDir: path.join(repoDir, '.claude'),
    env: {},
  }
}
