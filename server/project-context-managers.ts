/**
 * Interactive per-project managers: code-explorer summaries, the ticket file
 * watcher and browser capture.
 *
 * Each factory takes only the inputs its managers need and returns what it
 * created; `project-registry.ts` calls them in construction order and owns
 * their teardown (see `removeProject` / `shutdown`).
 */
import type { DbInstance } from './db'
import { getDesktopSetting, type ProjectRow } from './desktop-db'
import type { JiraSyncManager } from './jira/jira-sync-manager'
import { BrowserCaptureManager } from './modules/browser/runtime/browser-capture-manager'
import type { SharedBrowserContextPool } from './modules/browser/runtime/browser-context-pool'
import { createFileSummaryGenerator } from './modules/code/runtime/file-summary-generator'
import { FileSummaryManager } from './modules/code/runtime/file-summary-manager'
import { TicketWatcher } from './modules/specs/runtime/ticket-watcher'
import { getAdapter } from './providers'
import type { WsMessage } from './types'

/**
 * FileSummaryManager — code-explorer. The class is constructed for every
 * project regardless of the feature flag; the router 404s when the flag
 * is off, so no spawn can occur. Budget reader queries `ai_invocations`
 * for the current calendar month.
 */
export function createProjectFileSummaryManager(deps: {
  project: ProjectRow
  db: DbInstance
  broadcast: (msg: WsMessage) => void
  desktopDb: DbInstance
}): FileSummaryManager {
  const { project, db, broadcast: boundBroadcast, desktopDb } = deps
  const fileSummaryAdapter = getAdapter(project.provider ?? 'claude')
  const fileSummaryGenerate = createFileSummaryGenerator({ adapter: fileSummaryAdapter, cwd: project.path })
  const fileSummaryManager = new FileSummaryManager({
    db,
    broadcast: boundBroadcast,
    generate: fileSummaryGenerate,
    monthToDateSpend: (projectId: string) => {
      const row = db.prepare(
        `SELECT COALESCE(SUM(total_cost_usd), 0) AS total FROM ai_invocations
         WHERE project_id = ? AND surface = 'file-summary'
           AND started_at >= strftime('%Y-%m-01', 'now')`
      ).get(projectId) as { total: number } | undefined
      return row?.total ?? 0
    },
    monthlyBudgetUsd: () => {
      const raw = getDesktopSetting(desktopDb, 'summary_monthly_budget_usd')
      const n = parseFloat(raw ?? '5.00')
      return isNaN(n) ? 5.0 : n
    },
    language: () => {
      const raw = getDesktopSetting(desktopDb, 'summary_language')
      return raw === 'es' ? 'es' : 'en'
    },
    providerId: () => fileSummaryAdapter.id,
  })
  // NOTE: the chokidar watcher is NOT attached here. It is only needed to mark
  // already-generated summaries stale, which is irrelevant until the user opens
  // the Code section. Attaching at startup for every project — even ones that
  // never use Code Explorer (the client flag is OFF by default) — added a
  // persistent recursive watcher per project, the source of the fd leak that
  // broke terminals. The watcher is now attached lazily on the first
  // code-explorer request (see code-explorer-router.ts).
  return fileSummaryManager
}

/** Start the ticket file watcher. Order: JiraSyncManager already exists. */
export function startProjectTicketWatcher(deps: {
  project: ProjectRow
  broadcast: (msg: WsMessage) => void
  jiraSyncManager: JiraSyncManager
}): TicketWatcher {
  const ticketWatcher = new TicketWatcher(deps.project.path, deps.project.id, deps.broadcast, deps.project.slug)
  ticketWatcher.start()
  // Suppress the file-watcher echo for the Jira sync's own writes (the every-60s
  // poll would otherwise trigger a full-board refresh = flicker). Late-bound
  // because the JiraSyncManager is constructed before the watcher.
  deps.jiraSyncManager.setLocalWriteNotifier((rev) => ticketWatcher.notifyDesktopWrite(rev))
  return ticketWatcher
}

/**
 * BrowserCaptureManager — "Add Spec from browser". Constructed for every
 * project regardless of the feature flag; the routes + WS endpoint 404 when
 * the flag is off, and the persistent Chromium context is launched lazily on
 * first session create, so a project that never uses it pays nothing.
 */
export function createProjectBrowserCapture(deps: {
  project: ProjectRow
  db: DbInstance
  broadcast: (msg: WsMessage) => void
  contextPool: SharedBrowserContextPool
}): BrowserCaptureManager {
  return new BrowserCaptureManager({
    projectId: deps.project.id,
    projectSlug: deps.project.slug,
    db: deps.db,
    broadcast: deps.broadcast,
    // Share ONE persistent Chromium profile (global cookies/logins) across all
    // projects instead of a per-project profile.
    contextPool: deps.contextPool,
  })
}
