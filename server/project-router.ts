import { Router, Request, Response, NextFunction } from 'express'
import fs from 'node:fs'
import { projectBases, whoLooks } from './build-base'
import { getProjectRepositories, resolveProjectRepository } from './project-repositories'
import { repositorySummaryRoot } from './modules/code/runtime/file-summary-manager'
import { discoverProjectCode } from './modules/code/runtime/project-code-discovery'
import { isCodeExplorerEnabled } from './feature-flags'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import { createPluginsRouter } from './plugins-router'
import { createCodeExplorerRouter, filterCodeExplorerActivityPaths, type CodeAt } from './modules/code/runtime/code-explorer-router'
import { listCodeActivity, parseCodeActivityQuery, CodeActivityQueryError } from './modules/code/runtime/code-activity'
import { createJiraRouter } from './jira-router'
import { resolveProjectExecution, resolveProjectTicketsPath } from './workspace-resolution'
import { FileStoryManager, buildStorySystemPrompt } from './modules/code/runtime/file-story-manager'
import { createFileSummaryGenerator } from './modules/code/runtime/file-summary-generator'
import { getAdapter } from './providers'
import { getDesktopSetting } from './desktop-db'
import { registerSpendingRoutes } from './project-router-spending'
import { registerBackgroundProcessRoutes } from './project-router-background-processes'
import { registerMissionResourceRoutes } from './project-router-mission-resources'
import { registerAgentAuditHttp } from './modules/audit/adapters/http'
import { createAgentAuditService } from './modules/audit'
import { createSqliteAgentActionStore } from './modules/audit/adapters/sqlite'
import { registerTicketsRoutes } from './project-router-tickets'
import { registerTerminalsRoutes } from './project-router-terminals'
import { registerSettingsRoutes } from './project-router-settings'
import { registerGitRoutes } from './project-router-git'
import { registerRulesRoutes } from './project-router-rules'
import { registerSearchRoutes } from './project-router-search'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { awaitProcessAdmission, isProjectAdmissionPending, ProcessAdmissionClosedError } from './process-admission'

export function createProjectRouter(registry: ProjectRegistry): Router {
  const router = Router({ mergeParams: true })

  // Middleware: resolve project from :projectId param
  router.use('/:projectId', (req: Request, res: Response, next: NextFunction) => {
    const projectId = req.params.projectId as string
    const ctx = registry.getContext(projectId)
    if (!ctx) {
      if (registry.getProjectRow(projectId)) {
        const failure = registry.listFailedProjects().find((entry) => entry.project.id === projectId)
        res.setHeader('Retry-After', '2')
        res.status(503).json({
          error: 'project_unavailable',
          projectId,
          detail: failure?.error ?? 'Project is registered but its database is not available yet.',
        })
        return
      }
      res.status(404).json({ error: 'Project not found' })
      return
    }
    registry.touchProject(projectId)
    req.projectCtx = ctx
    // A project that was just registered (or reloaded) is still being reconciled
    // for a moment before it admits work: a request that changes it waits for that,
    // bounded, instead of answering 409 for the first seconds after registration.
    if (req.method !== 'GET' && req.method !== 'HEAD' && isProjectAdmissionPending(projectId)) {
      void awaitProcessAdmission(projectId).then(() => {
        if (registry.getContext(projectId) !== ctx) { res.status(404).json({ error: 'Project not found' }); return }
        next()
      }, (error: unknown) => {
        if (!(error instanceof ProcessAdmissionClosedError)) { next(error); return }
        res.setHeader('Retry-After', '2')
        res.status(409).json({ error: 'project_recovery_in_progress', retryable: true })
      })
      return
    }
    next()
  })

  // Helper to get ctx (always defined after middleware)
  function ctx(req: Request): ProjectContext {
    return req.projectCtx!
  }

  // Mount plugins router under each project (per-project marketplace)
  const pluginsRouter = createPluginsRouter()
  router.use('/:projectId/plugins', pluginsRouter)

  // Mount Jira router under each project (per-project Jira board sync)
  const jiraRouter = createJiraRouter()
  router.use('/:projectId/jira', jiraRouter)

  // Mount Code-Explorer router. FileSummaryManager comes from ProjectContext.
  /** What an agent is shown as a build will have it is remembered: what it says of the code later is of that commit. */
  const noteSeen = (req: Request, repositoryId: string, sha: string, paths: readonly string[]): void => { const by = whoLooks(req); if (by) projectBases(ctx(req)).noteSeen(by, repositoryId, sha, paths) }
  router.get('/:projectId/code/discover', async (req, res) => {
    if (!isCodeExplorerEnabled()) { res.status(404).json({ error: 'code_explorer_disabled' }); return }
    try {
      const { at } = req.query
      if (at !== undefined && at !== 'build') throw new Error('at must be "build": what a build starts from')
      const bases = at === undefined ? [] : await projectBases(ctx(req)).read(), atBuild = (id: string): CodeAt | undefined => { const base = bases.find(({ repositoryId }) => repositoryId === id); return base && { ref: base.ref, sha: base.sha } }
      const found = await discoverProjectCode(ctx(req).project, {
        kind: String(req.query.kind ?? 'find') as 'find' | 'search',
        query: String(req.query.q ?? ''),
        ...(req.query.limit === undefined ? {} : { limit: Number(req.query.limit) }),
        ...(req.query.path === undefined ? {} : { path: String(req.query.path) }),
        caseSensitive: req.query.caseSensitive === 'true',
        ...(req.query.regex === 'true' ? { regex: true } : {}),
        ...(at === undefined ? {} : { at: atBuild }),
      })
      if (found.kind === 'search') for (const { repositoryId, sha } of bases) noteSeen(req, repositoryId, sha, (found.matches as Array<{ repositoryId: string; path: string }>).filter(match => match.repositoryId === repositoryId).map(match => match.path))
      res.json(found)
    } catch (err) {
      res.status(400).json({ error: (err as Error).message })
    }
  })
  // Activity reads recorded evidence across memberships; unlike source reads it
  // can report unavailable roots explicitly without hiding the rest of a project.
  router.get(['/:projectId/code/activity', '/:projectId/repositories/:repositoryId/code/activity'], async (req, res) => {
    if (!isCodeExplorerEnabled()) { res.status(404).json({ error: 'code_explorer_disabled' }); return }
    try {
      const context = ctx(req)
      res.json(await listCodeActivity(context.db, context.project,
        parseCodeActivityQuery(req.query, req.params.repositoryId as string | undefined), filterCodeExplorerActivityPaths))
    } catch (err) {
      res.status(err instanceof CodeActivityQueryError ? err.status : 500).json({ error: err instanceof CodeActivityQueryError ? err.message : 'activity_unavailable' })
    }
  })
  const codeRouterByCtx = new WeakMap<object, Map<string, { path: string; router: Router }>>()
  const storyManagerByCtx = new WeakMap<object, FileStoryManager>()
  router.use(['/:projectId/repositories/:repositoryId/code', '/:projectId/code'], (req: Request, res: Response, next: NextFunction) => {
    const projectCtx = ctx(req)
    let repository
    try {
      repository = resolveProjectRepository(projectCtx.project, req.params.repositoryId as string | undefined)
    } catch (err) {
      res.status(404).json({ error: 'repository_not_found', detail: (err as Error).message })
      return
    }
    try {
      if (!fs.statSync(repository.path).isDirectory()) throw new Error('not a directory')
    } catch {
      res.status(503).json({ error: 'repository_unavailable', repositoryId: repository.id })
      return
    }
    let cache = codeRouterByCtx.get(projectCtx)
    if (!cache) { cache = new Map(); codeRouterByCtx.set(projectCtx, cache) }
    const members = getProjectRepositories(projectCtx.project)
    for (const [id, cached] of cache) {
      if (!members.some(member => member.id === id && member.path === cached.path)) {
        cache.delete(id)
        projectCtx.fileSummaryManager.detachWatcher(projectCtx.project.id, id)
      }
    }
    let codeRouter = cache.get(repository.id)?.router
    if (!codeRouter) {
      // Construction-story contribution generator — per-ctx (memoized with the
      // router). Reuses the file-summary spawn skeleton with the story prompt,
      // and the SAME monthly budget setting + ai_invocations surface, so the
      // whole Code-section AI spend rides one budget (see file-story-manager).
      const storyAdapter = getAdapter(projectCtx.project.provider ?? 'claude')
      let fileStoryManager = storyManagerByCtx.get(projectCtx)
      if (!fileStoryManager) fileStoryManager = new FileStoryManager({
        db: projectCtx.db,
        broadcast: projectCtx.broadcast,
        scheduler: projectCtx.fileSummaryManager,
        generate: createFileSummaryGenerator({
          adapter: storyAdapter,
          cwd: projectCtx.project.path,
          systemPrompt: buildStorySystemPrompt,
        }),
        monthToDateSpend: (projectId: string) => {
          const row = projectCtx.db.prepare(
            `SELECT COALESCE(SUM(total_cost_usd), 0) AS total FROM ai_invocations
             WHERE project_id = ? AND surface = 'file-summary'
               AND started_at >= strftime('%Y-%m-01', 'now')`,
          ).get(projectId) as { total: number } | undefined
          return row?.total ?? 0
        },
        monthlyBudgetUsd: () => {
          const raw = getDesktopSetting(projectCtx.desktopDb, 'summary_monthly_budget_usd')
          const n = parseFloat(raw ?? '5.00')
          return isNaN(n) ? 5.0 : n
        },
        language: () => {
          const raw = getDesktopSetting(projectCtx.desktopDb, 'summary_language')
          return raw === 'es' ? 'es' : 'en'
        },
        providerId: () => storyAdapter.id,
        getTicketSpec: projectCtx.getTicketSpec,
      })
      storyManagerByCtx.set(projectCtx, fileStoryManager)
      codeRouter = createCodeExplorerRouter({
        db: projectCtx.db,
        projectPath: repository.path,
        projectId: projectCtx.project.id,
        repositoryId: repository.id,
        repositoryName: repository.name,
        includeLegacyProvenance: repository.isPrimary,
        broadcast: projectCtx.broadcast,
        fileSummaryManager: projectCtx.fileSummaryManager,
        getTicketSpec: projectCtx.getTicketSpec,
        fileStoryManager,
        aiTransformProvider: storyAdapter.id,
        buildsFrom: async () => { const base = (await projectBases(projectCtx).read()).find(({ repositoryId }) => repositoryId === repository.id); return base && { ref: base.ref, sha: base.sha } },
        onSeenAtBuild: (request, sha, paths) => noteSeen(request, repository.id, sha, paths),
        // Relocate-artifacts: summary JSON OUTPUTS live in the workspace when
        // relocated (source tree still read from project.path). Resolved per-call.
        resolveSummaryRoot: () => {
          const exec = resolveProjectExecution({ slug: projectCtx.project.slug, path: projectCtx.project.path })
          const artifactRoot = exec.relocated && exec.workspaceDir ? exec.workspaceDir : projectCtx.project.path
          return repositorySummaryRoot(artifactRoot, repository)
        },
      })
      cache.set(repository.id, { path: repository.path, router: codeRouter })
    }
    codeRouter(req, res, next)
  })


  // Relocate-artifacts gate (single chokepoint for ALL project-router ticket
  // I/O): relocated ⇒ the registry entry's ticketsPath (workspace); legacy ⇒
  // resolveTicketStoragePath (preserves integration-contract.json custom
  // storagePath). Existing in-repo projects are byte-identical.
  const ticketPath = (req: Request): string => {
    const project = ctx(req).project
    return resolveProjectTicketsPath({ slug: project.slug, path: project.path })
  }
  const deps: ProjectRoutesDeps = { router, registry, ctx, ticketPath }
  registerBackgroundProcessRoutes(deps)
  registerMissionResourceRoutes(deps)
  // Agent actions audit exports (JSONL/CSV): one conversation, or a project-wide window.
  registerAgentAuditHttp(router, (req) => {
    const context = ctx(req)
    return context.agentAudit?.service ?? createAgentAuditService({ store: createSqliteAgentActionStore(context.db) })
  })
  registerSpendingRoutes(deps)
  registerTicketsRoutes(deps)
  registerTerminalsRoutes(deps)
  registerSettingsRoutes(deps)
  registerGitRoutes(deps)
  registerRulesRoutes(deps)
  registerSearchRoutes(deps)

  return router
}
