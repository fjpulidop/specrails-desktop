import path from 'path'
import fs from 'fs'
import { AsyncLocalStorage } from 'async_hooks'
import type { DbInstance } from './db'
import { getProjectSettings, initDb } from './db'
import { resolveProjectRepository, resolveRepositoryProject, RepositoryValidationError, type ProjectRepositoryInput, type ProjectRepository, getProjectRepositories, canonicalRepositoryPath, repositoryPathKey } from './project-repositories'
import type { DailyBudgetHeadroom } from './modules/execution/runtime/daily-budget-gate'
import { appWideSpendSince, readDesktopCaps, type CapConfig } from './modules/execution/adapters/budget-storage'
import { dailyBudgetResetsAt, isCapExceeded, localDayStartIso, periodResetsAtIso, periodStartIso, type CapPeriod, type CapStatus } from './modules/execution'
import type { DailyBudgetRejection } from './modules/execution'
import type { FileSummaryManager } from './modules/code/runtime/file-summary-manager'
import type { TicketWatcher } from './modules/specs/runtime/ticket-watcher'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import type { BrowserCaptureManager } from './modules/browser/runtime/browser-capture-manager'
import { SharedBrowserContextPool } from './modules/browser/runtime/browser-context-pool'
import { killTransientChildren, purgeBackgroundProcessHistory } from './transient-children'
import {
  mirrorProjectEntryWithPrevious,
  removeRegistryEntry,
  reconcileFromProjects,
  resolveArtifacts,
  resolveHome,
  restoreRegistryEntry,
  type ProjectEntry,
} from './artifact-registry'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { startProjectEnvWarmup, stopProjectEnvWarmup } from './project-env'
import { removeWorkspace } from './workspace-manager'
import { readStore } from './modules/specs/runtime/ticket-store'
import { JiraSyncManager } from './jira/jira-sync-manager'
import { createProjectAgentAudit, type ProjectAgentAudit } from './modules/audit/adapters/runtime'
import type { WsMessage } from './types'
import {
  initDesktopDb,
  getDesktopDbPath,
  listProjects,
  addProject as addProjectToDesktopDb,
  removeProject as removeProjectFromDesktopDb,
  getProject,
  addProjectRepository as addRepositoryToDesktopDb,
  updateProjectRepository as updateRepositoryInDesktopDb,
  removeProjectRepository as removeRepositoryFromDesktopDb,
  touchProject,
  getDesktopSetting,
  type ProjectRow,
  type CliProvider,
} from './desktop-db'
import { rulesInventoryRuns } from './modules/project-rules/runtime/rules-inventory-runs'
import { beginProjectProcessQuiescence, openProjectProcessAdmission } from './process-admission'
import { projectHomeDir } from './install-config-path'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { readSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { resolveSpecrailsHome } from './util/specrails-home'
// Per-capability wiring for _loadProjectContext (each file owns one concern).
import { createProjectBroadcast } from './project-context-broadcast'
import { createProjectBudgetGates } from './project-context-budget'
import { createProjectBrowserCapture, createProjectFileSummaryManager, startProjectTicketWatcher } from './project-context-managers'
import { attachProjectServices } from './project-context-services'
import { createProjectTicketAccess, type TicketSpec } from './project-context-tickets'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProjectContext {
  project: ProjectRow
  db: DbInstance
  fileSummaryManager: FileSummaryManager
  ticketWatcher: TicketWatcher
  browserCaptureManager: BrowserCaptureManager
  jiraSyncManager: JiraSyncManager
  broadcast: (msg: WsMessage) => void
  /** A card's own fields (title, labels, Jira key): what names a checkout or a file's story needs. */
  getTicketSpec: (ticketId: number) => TicketSpec | undefined
  /** The 409 body while the project's or the app-wide daily limit is spent, else null. Absent in bare test contexts. */
  dailyBudgetRejection?: () => DailyBudgetRejection | null
  /** Read-only headroom of the tightest daily limit. Absent in bare test contexts. */
  dailyBudgetHeadroom?: () => DailyBudgetHeadroom | null
  /** Every configured cap (day/week/month × project/app-wide) with its spend. */
  budgetCaps?: (at?: Date) => CapStatus[]
  /** App-level DB (project registry and app settings). */
  desktopDb: DbInstance
  /** Agent actions audit (batched writer, exports, retention). Absent in bare test contexts. */
  agentAudit?: ProjectAgentAudit
  /** Samples working missions' resources into the project DB (see project-router-mission-resources). */
  missionResourceRecorder?: { stop(): void }
  /** Recently-deleted specs: purges entries older than 30 days (stopped on teardown). */
  trashPurge?: { stop(): void }
  /** Writes the history of what changes in each Spec while the project is open. */
  specHistory?: { stop(): void }
  /** Takes the checkouts of Specs that are over off the disk, on a timer. */
  checkoutRelease?: { stop(): void }
}

// ─── ProjectRegistry ──────────────────────────────────────────────────────────

class ProjectDatabaseBusyError extends Error {}
const PROJECT_LOAD_RETRY_DELAYS_MS = [1000, 2000, 5000, 30000]
/** Background warm-up loads contexts for at most this long per event-loop turn. */
const WARMUP_SLICE_MS = 8
/** A project route touches `last_seen_at` at most this often (it orders the warm-up). */
const TOUCH_INTERVAL_MS = 30_000

export class ProjectRegistry {
  private _desktopDb: DbInstance
  private _contexts: Map<string, ProjectContext>
  private _broadcast: (msg: WsMessage) => void
  private _desktopPort: number
  // M9: projects whose per-project DB failed to load at startup (corrupt, locked,
  // or migration-stuck). They stay registered but have no live context.
  private _failedProjects: Map<string, { project: ProjectRow; error: string }>
  /** Settings that running agent sessions depend on changed (`projectId: null` = app-global). */
  private readonly _settingsListeners = new Set<(scope: { projectId: string | null }) => void>()
  private readonly _removalListeners = new Set<(project: { id: string; slug: string }) => void>()
  private _loadRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private _shuttingDown = false
  /** Registered projects the background warm-up has not loaded yet (load order). */
  private readonly _pending = new Set<string>()
  private _warmup: Promise<void> | null = null
  private readonly _lastTouched = new Map<string, number>()
  /** Request-scoped memo of the app-wide spend (see withSpendSnapshot). */
  private readonly _spendScope = new AsyncLocalStorage<Map<string, number>>()
  // App-wide shared browser context for "Add Spec from a website": ONE persistent
  // Chromium profile under ~/.specrails/browser-profile, so cookies/logins are
  // shared across every project. Launched lazily, disposed once at shutdown().
  private _browserContextPool: SharedBrowserContextPool

  constructor(broadcast: (msg: WsMessage) => void, desktopDbPath?: string, desktopPort?: number) {
    this._broadcast = broadcast
    this._desktopDb = initDesktopDb(desktopDbPath ?? getDesktopDbPath())
    this._contexts = new Map()
    this._desktopPort = desktopPort ?? 4200
    this._failedProjects = new Map()
    this._browserContextPool = new SharedBrowserContextPool()
  }

  /** The port this server instance listens on (may differ from the persisted `port` setting). */
  get desktopPort(): number {
    return this._desktopPort
  }

  get desktopDb(): DbInstance {
    return this._desktopDb
  }

  loadAll(): void {
    const projects = this._reconcileCatalog()
    for (const project of projects) {
      this._pending.delete(project.id)
      this._tryLoadProject(project)
    }
  }

  /**
   * Load every registered project in the background, most recently used first,
   * a few milliseconds per event-loop turn so the server answers while it warms
   * up. A project that is asked for before its turn (`getContext`) loads at
   * once. Resolves when every
   * project has been loaded (or has failed to load).
   */
  startWarmup(): Promise<void> {
    if (this._warmup) return this._warmup
    const projects = this._reconcileCatalog()
    const order = [...projects].sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''))
    for (const project of order) if (!this._contexts.has(project.id)) this._pending.add(project.id)
    this._warmup = (async () => {
      while (this._pending.size > 0 && !this._shuttingDown) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        const sliceStart = Date.now()
        do {
          const id = this._pending.values().next().value as string | undefined
          if (id === undefined) break
          this._loadPending(id)
        } while (this._pending.size > 0 && Date.now() - sliceStart < WARMUP_SLICE_MS)
      }
    })()
    return this._warmup
  }

  /** Resolves once the background warm-up (if any) has loaded every project. */
  whenWarm(): Promise<void> {
    return this._warmup ?? Promise.resolve()
  }

  /** Projects still waiting for the background warm-up. */
  warmupStatus(): { pending: number; loaded: number } {
    return { pending: this._pending.size, loaded: this._contexts.size }
  }

  private _loadPending(id: string): void {
    if (!this._pending.delete(id)) return
    const row = getProject(this._desktopDb, id)
    if (row) this._tryLoadProject(row)
  }

  /** Load every project the warm-up has not reached yet (used by app-wide totals that must be complete). */
  private _loadAllPending(): void {
    for (const id of [...this._pending]) this._loadPending(id)
  }

  private _reconcileCatalog(): ProjectRow[] {
    const projects = listProjects(this._desktopDb)
    // Self-heal the shared artifact registry: project one entry per desktop
    // project, leaving non-desktop (core-standalone) entries untouched. Wrapped
    // so a registry write failure never blocks app startup — a missing entry is
    // recreated on the next addProject/reconcile.
    try {
      reconcileFromProjects(
        projects.map((p) => ({
          repoPath: p.path,
          slug: p.slug,
          providers: p.providers,
          primaryProvider: p.provider,
          desktopProjectId: p.id,
        })),
      )
    } catch (err) {
      console.error('[project-registry] registry reconcile failed (non-fatal):', err)
    }
    return projects
  }

  private _tryLoadProject(project: ProjectRow, retry = 0): void {
    this._clearLoadRetry(project.id)
    if (this._shuttingDown) return
    try {
      this._loadProjectContext(project)
      const recovered = this._failedProjects.delete(project.id)
      if (recovered) {
        try {
          this._broadcast({ type: 'desktop.project_recovered', projectId: project.id, timestamp: new Date().toISOString() })
        } catch { /* the available context remains authoritative */ }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[project-registry] failed to load project ${project.id} (${project.slug}): ${msg}`)
      this._failedProjects.set(project.id, { project, error: msg })
      // Only an unopened DB can be retried safely: no managers/watchers or
      // recovery work exist yet. Corruption and later constructor errors stay
      // visible without repeatedly constructing partially initialized contexts.
      if (err instanceof ProjectDatabaseBusyError) {
        const timer = setTimeout(() => {
          this._loadRetryTimers.delete(project.id)
          const current = getProject(this._desktopDb, project.id)
          if (current) this._tryLoadProject(current, Math.min(retry + 1, PROJECT_LOAD_RETRY_DELAYS_MS.length - 1))
        }, PROJECT_LOAD_RETRY_DELAYS_MS[retry])
        timer.unref?.()
        this._loadRetryTimers.set(project.id, timer)
      }
    }
  }

  private _clearLoadRetry(id: string): void {
    const timer = this._loadRetryTimers.get(id)
    if (timer) clearTimeout(timer)
    this._loadRetryTimers.delete(id)
  }

  /** The durable catalog includes projects whose DB could not be opened. */
  listProjects(): ProjectRow[] {
    return listProjects(this._desktopDb)
  }

  /** Projects whose per-project DB failed to load at startup (M9). */
  listFailedProjects(): { project: ProjectRow; error: string }[] {
    return Array.from(this._failedProjects.values())
  }

  /**
   * The deduped union of providers across every registered project (from the
   * desktop DB, so it includes projects that failed to load a per-project DB).
   * Defaults to `['claude']` when there are no projects yet.
   */
  installedProvidersUnion(): string[] {
    const set = new Set<string>()
    for (const p of listProjects(this._desktopDb)) {
      const list = p.providers && p.providers.length > 0 ? p.providers : [p.provider]
      for (const prov of list) {
        if (prov && prov.length > 0) set.add(prov)
      }
    }
    return set.size > 0 ? Array.from(set) : ['claude']
  }

  addProject(opts: {
    id: string
    slug: string
    name: string
    path: string
    provider?: CliProvider
    providers?: CliProvider[]
    repositories?: ProjectRepositoryInput[]
    workspacePaths?: string[]
  }): ProjectContext {
    const row = addProjectToDesktopDb(this._desktopDb, opts)
    let previousRegistryEntry: ProjectEntry | undefined
    let mirroredRegistryEntry: ProjectEntry | undefined
    let registryMirrored = false
    // Mirror the new project into the shared artifact registry so specrails-core
    // resolves its relocated artifacts. Wrapped so a registry write failure never
    // breaks project creation — the startup reconcile will recreate the entry.
    try {
      const mutation = mirrorProjectEntryWithPrevious({
        repoPath: row.path,
        slug: row.slug,
        providers: row.providers,
        primaryProvider: row.provider,
        desktopProjectId: row.id,
      })
      previousRegistryEntry = mutation.previousEntry
      mirroredRegistryEntry = mutation.entry
      registryMirrored = true
    } catch (err) {
      console.error('[project-registry] registry mirror failed (non-fatal):', err)
    }
    try {
      const context = this._loadProjectContext(row)
      this._failedProjects.delete(row.id)
      return context
    } catch (err) {
      // Registration is one logical operation. A row that cannot be hydrated is
      // unusable through the API and would make every retry hit UNIQUE forever.
      this._contexts.delete(row.id)
      this._failedProjects.delete(row.id)
      // The mirror may have ADOPTED a pre-existing core-standalone entry. Undo
      // only a successful mirror and restore that entry verbatim; deleting it
      // would strand core's relocated artifacts. A fresh mirror has no prior
      // entry, so the same rollback removes the newly-created projection.
      if (registryMirrored && mirroredRegistryEntry) {
        try { restoreRegistryEntry(row.path, previousRegistryEntry, mirroredRegistryEntry) } catch { /* best effort */ }
      }
      try { removeProjectFromDesktopDb(this._desktopDb, row.id) } catch { /* best effort */ }
      throw err
    }
  }

  removeProject(id: string): void {
    this._clearLoadRetry(id)
    this._pending.delete(id)
    this._lastTouched.delete(id)
    rulesInventoryRuns.forget(id)
    // Resolve the repo path BEFORE the DB row is deleted below so we can drop the
    // shared artifact-registry entry. Prefer the live context, fall back to the
    // desktop DB row (project may be registered-but-not-loaded, e.g. M9 failure).
    const persistedProject = getProject(this._desktopDb, id)
    const repoPath = this._contexts.get(id)?.project.path ?? persistedProject?.path
    const ctx = this._contexts.get(id)
    if (ctx) {
      // Invalidate async route continuations before any killed child can emit a
      // late `close` against the DB that this removal is about to close.
      beginProjectProcessQuiescence(id)
      // Tear down what spawns BEFORE closing the DB, so a late child 'close'
      // cannot run a prepared statement on the closed connection.
      // Persistent history must be removable before deleting project databases
      // or directories; a storage failure leaves the registered data retryable.
      purgeBackgroundProcessHistory({ projectId: id })
      // Kill untracked fire-and-forget children of this project.
      try { killTransientChildren(id) } catch { /* ignore */ }
      // Tear down the embedded browser (closes pages + persistent context).
      void ctx.browserCaptureManager.shutdown().catch(() => { /* ignore */ })
      // Stop the Jira sync poll/drain timers (no children, just intervals).
      try { ctx.jiraSyncManager.stop() } catch { /* ignore */ }
      try { ctx.missionResourceRecorder?.stop() } catch { /* ignore */ }
      // Kill any terminal sessions belonging to this project
      try { getTerminalManager().killAllForProject(id) } catch { /* ignore */ }
      // Close the ticket file watcher
      ctx.ticketWatcher.close().catch(() => { /* ignore */ })
      // Tear down the code-explorer summary manager: aborts any in-flight
      // provider child, rejects queued work, and detaches the watcher — BEFORE
      // db.close() so a completing generation can't write to the closed handle.
      try { ctx.fileSummaryManager.dispose() } catch { /* ignore */ }
      try { ctx.trashPurge?.stop() } catch { /* ignore */ }
      try { ctx.specHistory?.stop() } catch { /* ignore */ }
      try { ctx.checkoutRelease?.stop() } catch { /* ignore */ }
      // Stop the login-shell env refresh and forget recovered values.
      try { stopProjectEnvWarmup(ctx.db) } catch { /* ignore */ }
      // Flush pending audit rows and stop retention BEFORE the connection closes.
      try { ctx.agentAudit?.dispose() } catch { /* ignore */ }
      // Close the DB connection BEFORE removing the project's data dir below.
      try { ctx.db.close() } catch { /* ignore */ }
      this._contexts.delete(id)
    } else {
      purgeBackgroundProcessHistory({ projectId: id })
    }
    // B54: remove the ENTIRE app-managed data dir even when context hydration
    // failed. The persisted row is authoritative for registered-but-not-loaded
    // projects and contains the slug needed for safe cleanup.
    try {
      const slug = ctx?.project.slug ?? persistedProject?.slug
      if (slug && slug.trim() && !slug.includes('/') && !slug.includes('..')) {
        const projectDir = path.join(resolveSpecrailsHome(), '.specrails', 'projects', slug)
        if (fs.existsSync(projectDir)) fs.rmSync(projectDir, { recursive: true, force: true })
      }
    } catch { /* ignore — non-fatal */ }
    // Drop the relocated WORKSPACE for an adopted project whose REGISTRY slug
    // differs from the desktop slug. The per-project data-dir rm above only
    // removes `projects/<desktop-slug>`; an adopted repo's workspace lives under
    // `projects/<registry-slug>/workspace` and would otherwise leak. Resolve the
    // registry entry (BEFORE removeRegistryEntry deletes it) and, when relocated,
    // remove the workspace under the registry slug. Best-effort — never blocks
    // removal. (When the slugs match, the dir is already gone; removeWorkspace
    // no-ops on a missing dir.)
    if (repoPath) {
      try {
        // This project's own entry: a project sharing the repo never removes the owner's workspace.
        const art = resolveArtifacts(repoPath, { projectSlug: ctx?.project.slug ?? persistedProject?.slug })
        if (!art.isLegacy && art.entry?.slug && (!art.entry.desktopProjectId || art.entry.desktopProjectId === id)) {
          // Use the SAME home the registry/workspace live under (== os.homedir()
          // in production; overridable via SPECRAILS_REGISTRY_HOME in tests) so
          // the workspace dir resolves identically to the registry entry.
          removeWorkspace(art.entry.slug, resolveHome())
        }
      } catch (err) {
        console.error('[project-registry] workspace remove failed (non-fatal):', err)
      }
    }
    // Drop the shared artifact-registry entry for this repo. Wrapped so a
    // registry write failure never blocks project removal.
    if (repoPath) {
      try { removeRegistryEntry(repoPath, undefined, ctx?.project.slug ?? persistedProject?.slug, id) } catch (err) {
        console.error('[project-registry] registry remove failed (non-fatal):', err)
      }
    }
    this._failedProjects.delete(id)
    removeProjectFromDesktopDb(this._desktopDb, id)
    if (persistedProject) {
      for (const listener of this._removalListeners) {
        try { listener({ id, slug: persistedProject.slug }) } catch (err) {
          console.error('[project-registry] project removal listener failed (non-fatal):', err)
        }
      }
    }
  }

  /** Observe project removal (e.g. to stop the project's Core session host). */
  onSettingsChanged(listener: (scope: { projectId: string | null }) => void): () => void {
    this._settingsListeners.add(listener)
    return () => { this._settingsListeners.delete(listener) }
  }

  notifySettingsChanged(scope: { projectId: string | null }): void {
    for (const listener of this._settingsListeners) {
      try { listener(scope) } catch (error) { console.error('[project-registry] settings listener failed:', error) }
    }
  }

  onProjectRemoved(listener: (project: { id: string; slug: string }) => void): () => void {
    this._removalListeners.add(listener)
    return () => { this._removalListeners.delete(listener) }
  }

  /**
   * The project's live context. A project the background warm-up has not
   * reached yet loads now.
   */
  getContext(id: string): ProjectContext | undefined {
    let ctx = this._contexts.get(id)
    if (!ctx && this._pending.has(id)) {
      this._loadPending(id)
      ctx = this._contexts.get(id)
    }
    return ctx
  }

  getContextByPath(projectPath: string, projectId?: string): ProjectContext | undefined {
    const row = resolveRepositoryProject(listProjects(this._desktopDb), projectPath, projectId)
    if (!row) return undefined
    return this.getContext(row.id)
  }

  /** Preserve manager closures and shared stores when the repository catalog changes. */
  refreshProjectRepositories(projectId: string): ProjectRow {
    const row = getProject(this._desktopDb, projectId)
    if (!row) throw new RepositoryValidationError('Project not found', 'project_not_found', 404)
    const context = this._contexts.get(projectId)
    if (context) {
      for (const previous of getProjectRepositories(context.project)) {
        const next = getProjectRepositories(row).find((repository) => repository.id === previous.id)
        if (!next || next.path !== previous.path) {
          try { context.fileSummaryManager.detachWatcher(projectId, previous.id) } catch (err) {
            console.warn('[project-registry] repository watcher cleanup failed:', err)
          }
        }
      }
      Object.assign(context.project, row)
    }
    const failed = this._failedProjects.get(projectId)
    if (failed) Object.assign(failed.project, row)
    return context?.project ?? row
  }

  addRepository(projectId: string, input: ProjectRepositoryInput): ProjectRepository {
    const repository = addRepositoryToDesktopDb(this._desktopDb, projectId, input)
    this.refreshProjectRepositories(projectId)
    return repository
  }

  updateRepository(projectId: string, repositoryId: string, input: Partial<ProjectRepositoryInput>): ProjectRepository {
    if (input.path !== undefined) {
      const project = getProject(this._desktopDb, projectId)
      if (!project) throw new RepositoryValidationError('Project not found', 'project_not_found', 404)
      const current = resolveProjectRepository(project, repositoryId)
      if (!current.isPrimary && repositoryPathKey(canonicalRepositoryPath(input.path)) === repositoryPathKey(canonicalRepositoryPath(current.path))) {
        input = { ...input }
        delete input.path
      }
    }
    // The settings form always sends its workspace fields. Unchanged ones are not
    // a workspace change: drop them so renaming, a branch or a push choice is not
    // refused while the repository has runs or pending deliveries.
    if (input.workspacePath !== undefined || input.workspacePaths !== undefined) {
      const project = getProject(this._desktopDb, projectId)
      if (project && sameWorkspaces(resolveProjectRepository(project, repositoryId), input)) {
        input = { ...input }
        delete input.workspacePath
        delete input.workspacePaths
      }
    }
    if (input.workspacePath !== undefined || input.workspacePaths !== undefined) {
      const context = this._contexts.get(projectId)
      if (!context) throw new RepositoryValidationError('Load this project before changing its workspace', 'project_unavailable', 503)
      const specIds = specsBuiltIn(context.project.slug, repositoryId)
      if (specIds.length) throw new RepositoryValidationError('Workspace is used by Specs that are being built or delivered', 'repository_in_use', 409, { specIds })
    }
    if (input.path !== undefined) this._assertRepositoryUnreferenced(projectId, repositoryId)
    const repository = updateRepositoryInDesktopDb(this._desktopDb, projectId, repositoryId, input)
    this.refreshProjectRepositories(projectId)
    return repository
  }

  removeRepository(projectId: string, repositoryId: string): void {
    this._assertRepositoryUnreferenced(projectId, repositoryId)
    removeRepositoryFromDesktopDb(this._desktopDb, projectId, repositoryId)
    this.refreshProjectRepositories(projectId)
  }

  private _assertRepositoryUnreferenced(projectId: string, repositoryId: string): void {
    const project = getProject(this._desktopDb, projectId)
    if (!project) throw new RepositoryValidationError('Project not found', 'project_not_found', 404)
    const repository = resolveProjectRepository(project, repositoryId)
    if (repository.isPrimary) throw new RepositoryValidationError('The primary repository cannot be removed or relocated here', 'primary_repository_protected', 409)
    const context = this._contexts.get(projectId)
    if (!context) throw new RepositoryValidationError('Load this project before removing or relocating a repository', 'project_unavailable', 503)
    const store = readStore(resolveProjectTicketsPath({ slug: project.slug, path: project.path }))
    const ticketIds = Object.values(store.tickets).filter((ticket) => ticket.repositoryIds?.includes(repositoryId)).map((ticket) => ticket.id)
    const specIds = specsBuiltIn(project.slug, repositoryId)
    if (ticketIds.length || specIds.length) {
      throw new RepositoryValidationError('Repository is referenced by Specs, or by Specs that are being built or delivered', 'repository_in_use', 409, { ticketIds, specIds })
    }
  }

  listContexts(): ProjectContext[] {
    return Array.from(this._contexts.values())
  }

  /**
   * Graceful process-level teardown: terminate every project's active rail and
   * chat children so SIGTERM/SIGINT (or desktop parent-death) does not leave
   * orphaned claude/codex processes reparented to init. Best-effort per project
   * — one failure never blocks the rest. Does NOT close DBs (the process is
   * exiting anyway).
   */
  shutdown(): void {
    this._shuttingDown = true
    this._pending.clear()
    for (const id of this._loadRetryTimers.keys()) this._clearLoadRetry(id)
    for (const ctx of this._contexts.values()) {
      try { killTransientChildren(ctx.project.id) } catch { /* ignore */ }
      void ctx.browserCaptureManager.shutdown().catch(() => { /* ignore */ })
      try { ctx.jiraSyncManager.stop() } catch { /* ignore */ }
      try { ctx.missionResourceRecorder?.stop() } catch { /* ignore */ }
      // Release chokidar watchers + abort in-flight generations so a restart
      // does not leak handles/children — mirror removeProject()'s per-project teardown.
      try { ctx.fileSummaryManager.dispose() } catch { /* ignore */ }
      try { ctx.trashPurge?.stop() } catch { /* ignore */ }
      try { ctx.specHistory?.stop() } catch { /* ignore */ }
      try { ctx.checkoutRelease?.stop() } catch { /* ignore */ }
      try { stopProjectEnvWarmup(ctx.db) } catch { /* ignore */ }
      try { ctx.agentAudit?.dispose() } catch { /* ignore */ }
      ctx.ticketWatcher.close().catch(() => { /* ignore */ })
    }
    // Close the shared browser context once, after every per-project manager has
    // released its pages (they never close the shared context themselves).
    void this._browserContextPool.dispose().catch(() => { /* ignore */ })
  }

  touchProject(id: string): void {
    // Every project request lands here; one desktop-DB write per interval is enough.
    const now = Date.now()
    const last = this._lastTouched.get(id)
    if (last !== undefined && now - last < TOUCH_INTERVAL_MS) return
    this._lastTouched.set(id, now)
    touchProject(this._desktopDb, id)
  }

  getProjectRow(id: string): ProjectRow | undefined {
    return getProject(this._desktopDb, id)
  }

  /**
   * Compose one project's runtime. Construction order:
   *  1. Process admission closes before anything can spawn and reopens once the
   *     context is registered.
   *  2. The bound broadcast exists first.
   *  3. JiraSyncManager precedes the ticket watcher (late-bound write notifier).
   *  4. The context object is assembled before the services that need it
   *     (mission resources, trash purge) and registered before env warmup.
   * Teardown (removeProject/shutdown) releases these in its own documented order.
   */
  private _loadProjectContext(project: ProjectRow): ProjectContext {
    // Avoid double-loading
    const existing = this._contexts.get(project.id)
    if (existing) return existing

    // A context is visible synchronously, but no subprocess launch may enter until it is registered.
    beginProjectProcessQuiescence(project.id)
    const db = this._openProjectDb(project)
    const desktopDb = this._desktopDb

    const boundBroadcast = createProjectBroadcast({ projectId: project.id, broadcast: (msg) => this._broadcast(msg) })
    const tickets = createProjectTicketAccess(project)

    // Jira sync (per-project, inert until a connection is configured).
    const jiraSyncManager = new JiraSyncManager({ db, projectId: project.id, projectPath: project.path, projectSlug: project.slug, broadcast: boundBroadcast })
    // Agent actions audit (one batched writer per project connection). Retention
    // runs shortly after startup and daily, reading the project setting each time.
    const agentAudit = createProjectAgentAudit(db, {
      label: project.slug,
      retentionDays: () => getProjectSettings(db).agentAuditRetentionDays,
    })

    const fileSummaryManager = createProjectFileSummaryManager({ project, db, broadcast: boundBroadcast, desktopDb })
    const ticketWatcher = startProjectTicketWatcher({ project, broadcast: boundBroadcast, jiraSyncManager })
    const browserCaptureManager = createProjectBrowserCapture({ project, db, broadcast: boundBroadcast, contextPool: this._browserContextPool })

    const budget = createProjectBudgetGates({
      db, projectId: project.id, desktopDb,
      desktopDailyBudget: () => this._desktopDailyBudgetSnapshot(),
      desktopPeriodBudget: (period, at) => this._desktopPeriodSnapshot(period, at),
    })

    const ctx: ProjectContext = {
      project, db, fileSummaryManager, ticketWatcher, browserCaptureManager, jiraSyncManager,
      broadcast: boundBroadcast, getTicketSpec: tickets.getTicketSpec, desktopDb, ...budget, agentAudit,
    }
    attachProjectServices(ctx, { db, ticketStorePath: tickets.ticketStorePath })

    this._contexts.set(project.id, ctx)
    // Warm the project's login-shell env cache off the event loop so the first
    // agent spawn reads recovered credentials instead of a cold 1.5 s probe.
    startProjectEnvWarmup(db)
    openProjectProcessAdmission(project.id)
    return ctx
  }

  /** Open the per-project DB; a busy/locked database is the only retryable load failure. */
  private _openProjectDb(project: ProjectRow): DbInstance {
    try {
      return initDb(project.db_path)
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code
      if (typeof code === 'string' && /^SQLITE_(BUSY|LOCKED)(_|$)/.test(code)) {
        throw new ProjectDatabaseBusyError(err instanceof Error ? err.message : String(err), { cause: err })
      }
      throw err
    }
  }

  /** App-wide daily spending limit state. Same basis as the project day limit
   *  and the weekly/monthly limits: every recorded cost since the LOCAL day
   *  start, all projects plus every agent turn (missions, with or without a
   *  project). */
  private _desktopDailyBudgetSnapshot(at: Date = new Date()): { budget: number | null; totalSpend: number } {
    const val = getDesktopSetting(this._desktopDb, 'desktop_daily_budget_usd')
    const budget = val != null ? parseFloat(val) : null
    // Without an app-wide daily budget the spend is never read (every consumer
    // checks `budget > 0` first); summing every project per call made the
    // per-project inbox/live-board caps O(projects²).
    if (budget === null || !(budget > 0)) return { budget, totalSpend: 0 }
    return { budget, totalSpend: this._appWideSpend(localDayStartIso(at)) }
  }

  /**
   * Run `fn` with one app-wide spend figure per period: cross-project read
   * models (inbox, live board) ask every project for its caps, and each ask
   * would otherwise sum every project again. The memo lives only for `fn`.
   */
  withSpendSnapshot<T>(fn: () => T): T {
    if (this._spendScope.getStore()) return fn()
    return this._spendScope.run(new Map(), fn)
  }

  private _appWideSpend(sinceIso: string): number {
    const memo = this._spendScope.getStore()
    const cached = memo?.get(sinceIso)
    if (cached !== undefined) return cached
    const total = appWideSpendSince(this._spendProjects(), this._desktopDb, sinceIso)
    memo?.set(sinceIso, total)
    return total
  }

  private _spendProjects(): Array<{ db: DbInstance; projectId: string }> {
    // An app-wide cap must count every project, including ones still warming up.
    this._loadAllPending()
    return this.listContexts().map((c) => ({ db: c.db, projectId: c.project.id }))
  }

  /** App-wide caps (all projects combined) as configured in desktop settings. */
  private _desktopCapConfig(): CapConfig {
    return readDesktopCaps((key) => getDesktopSetting(this._desktopDb, key))
  }

  /** App-wide weekly/monthly cap with the spend of EVERY project in the local period containing `at`. */
  private _desktopPeriodSnapshot(period: Exclude<CapPeriod, 'day'>, at: Date): { budget: number | null; totalSpend: number } {
    const budget = this._desktopCapConfig()[period]
    if (budget === null) return { budget: null, totalSpend: 0 }
    // Every project plus every agent turn (app-wide scope).
    return { budget, totalSpend: this._appWideSpend(periodStartIso(period, at)) }
  }

  /** The app-wide caps with their spend (all projects combined), for the Budget panel. */
  desktopCapStatuses(at: Date = new Date()): CapStatus[] {
    const out: CapStatus[] = []
    const day = this._desktopDailyBudgetSnapshot(at)
    const push = (period: CapPeriod, snapshot: { budget: number | null; totalSpend: number }, resetsAt: string): void => {
      if (snapshot.budget == null || !(snapshot.budget > 0)) return
      out.push({ scope: 'desktop', period, budgetUsd: snapshot.budget, spentUsd: snapshot.totalSpend, exhausted: isCapExceeded(snapshot.budget, snapshot.totalSpend), resetsAt })
    }
    push('day', day, dailyBudgetResetsAt('desktop', at))
    push('week', this._desktopPeriodSnapshot('week', at), periodResetsAtIso('week', at))
    push('month', this._desktopPeriodSnapshot('month', at), periodResetsAtIso('month', at))
    return out
  }
}

/** Whether a repository edit's workspace fields resolve to the workspaces it already has. */
function sameWorkspaces(current: ProjectRepository, input: Partial<ProjectRepositoryInput>): boolean {
  const resolve = (entry: string): string => {
    const absolute = path.resolve(current.path, entry)
    try { return fs.realpathSync(absolute) } catch { return absolute }
  }
  const stored = (current.workspacePaths ?? (current.workspacePath ? [current.workspacePath] : [])).map(resolve)
  const requested = [...(input.workspacePaths ?? []), ...(input.workspacePath ? [input.workspacePath] : [])].map(resolve)
  return stored.length === requested.length && stored.every((entry, index) => entry === requested[index])
}

/** The Specs being built or delivered whose checkout is in this repository. */
function specsBuiltIn(slug: string, repositoryId: string): number[] {
  const home = projectHomeDir(slug)
  return listSpecRecords(home)
    .filter((record) => record.state === 'building' || record.state === 'stopped' || record.state === 'delivered')
    .filter((record) => readSpecWorkspace(home, record.id)?.repositories.some((repository) => repository.id === repositoryId))
    .map((record) => record.id)
}
