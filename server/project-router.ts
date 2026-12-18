import { Router, Request, Response, NextFunction } from 'express'
import { registerSpecSyncHttp } from './project-spec-sync-http'
import fs from 'node:fs'
import { getProjectRepositories, resolveProjectRepository, validateTicketRepositoryIds, RepositoryValidationError } from './project-repositories'
import { repositorySummaryRoot } from './modules/code/runtime/file-summary-manager'
import { discoverProjectCode } from './modules/code/runtime/project-code-discovery'
import { isCodeExplorerEnabled } from './feature-flags'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import { createHooksRouter } from './hooks'
import { createRailsRouter } from './modules/delivery/runtime/rails-router'
import { appDebugService, appLogsService, deviceControlsService, liveReloadService, mobileFlows, mobileOfferEnv, mobileTests, registerMobileTestRoutes } from './modules/tapflow'
import { registerIntentHttp } from './modules/intent/adapters/http'
import { registerDelegationHttp } from './modules/delegation'
import { createProfilesRouter } from './modules/agents/runtime/profiles-router'
import { createPluginsRouter } from './plugins-router'
import { createCodeExplorerRouter, filterCodeExplorerActivityPaths } from './modules/code/runtime/code-explorer-router'
import { listCodeActivity, parseCodeActivityQuery, CodeActivityQueryError } from './modules/code/runtime/code-activity'
import { createJiraRouter } from './jira-router'
import { mutateStore, type Ticket } from './modules/specs/runtime/ticket-store'
import type { LocalTicket } from './types'
import { resolveProjectExecution, resolveProjectTicketsPath } from './workspace-resolution'
import { workspacePathFor } from './workspace-manager'
import { readBlueprint, writeBlueprintPair } from './modules/builder/runtime/blueprint-render'
import { readMilestoneProgress, resolveBlueprintWorkspace } from './modules/builder/runtime/milestone-progress'
import { runHoldSources } from './modules/loops/runtime/loop-run-hold'
import { coerceBlueprint } from './modules/builder/runtime/blueprint-draft-parser'
import { analyzeBuilderSpecBatch, firstBuilderSpecQualityDetail } from './modules/builder/runtime/blueprint-spec-quality'
import { FileStoryManager, buildStorySystemPrompt } from './modules/code/runtime/file-story-manager'
import { createFileSummaryGenerator } from './modules/code/runtime/file-summary-generator'
import { getAdapter } from './providers'
import { milestoneLaunchSettings, milestoneGenerationSettings, saveMilestoneGenerationSelection, validateMilestoneGenerationSelection, type MilestoneGenerationSelection } from './modules/builder/runtime/milestone-generation-settings'
import { readMilestoneEngineOverride, saveMilestoneEngineOverride } from './modules/builder/runtime/milestone-engine-preference'
import { getDesktopSetting } from './desktop-db'
import { registerJobsRoutes } from './project-router-jobs'
import { registerSpendingRoutes } from './project-router-spending'
import { registerScorecardHttp } from './modules/scorecard/adapters/http'
import { registerChatRoutes } from './project-router-chat'
import { registerSetupRoutes } from './project-router-setup'
import { registerTicketsRoutes } from './project-router-tickets'
import { registerTerminalsRoutes } from './project-router-terminals'
import { registerSettingsRoutes } from './project-router-settings'
import { registerLoopRunRoutes } from './project-router-loop-runs'
import { registerGitRoutes } from './project-router-git'
import { registerRulesRoutes } from './project-router-rules'
import { registerSearchRoutes } from './project-router-search'
import { formatDescriptionWithCriteria, type ProjectRoutesDeps } from './project-router-helpers'
import { awaitProcessAdmission, isProjectAdmissionPending, ProcessAdmissionClosedError } from './process-admission'

// Re-export the spec helpers from their new home so existing importers
// (`import { ... } from './project-router'`) keep working unchanged.
export {
  stripSpecMetadataSections,
  extractShortSummary,
  deriveFallbackShortSummary,
  lightlyStructurePrompt,
  formatDescriptionWithCriteria,
  resolveDefaultSpecModel,
} from './project-router-helpers'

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

  // ─── Hooks ──────────────────────────────────────────────────────────────────

  // Per-ProjectContext sub-router memo. Keyed on the ctx object (WeakMap) so a
  // removed+re-added project gets a fresh router, instead of rebuilding the
  // router on every request (H18).
  function memoizedSubRouter(
    cache: WeakMap<object, Router>,
    projectCtx: ProjectContext,
    factory: () => Router
  ): Router {
    let sub = cache.get(projectCtx)
    if (!sub) {
      sub = factory()
      cache.set(projectCtx, sub)
    }
    return sub
  }

  // Mount hooks router under each project — the hot path while jobs stream.
  const hooksRouterByCtx = new WeakMap<object, Router>()
  router.use('/:projectId/hooks', (req: Request, res: Response, next: NextFunction) => {
    const projectCtx = ctx(req)
    const hooksRouter = memoizedSubRouter(hooksRouterByCtx, projectCtx, () => createHooksRouter(
      projectCtx.project.id,
      projectCtx.broadcast,
      projectCtx.db,
      {
        get current() { return projectCtx.queueManager.getActiveJobId() },
        set current(_: string | null) { /* managed by QueueManager */ },
      }
    ))
    hooksRouter(req, res, next)
  })

  // Intent mode routes (/:projectId/flow...), thin adapter over the Intent use cases.
  registerIntentHttp(router, (req) => ctx(req).flow)
  // Delegated plan steps (/:projectId/delegated-steps...): the plan card and the step actions.
  registerDelegationHttp(router, (req) => ctx(req).delegation)
  // The living spec of an Intent: where it stands, and a sync on request.
  registerSpecSyncHttp(router, (req) => ctx(req).specSync)

  // Mount rails router under each project
  const railsRouter = createRailsRouter()
  router.use('/:projectId/rails', railsRouter)

  // Mount profiles router under each project (agent profiles)
  const profilesRouter = createProfilesRouter()
  router.use('/:projectId/profiles', profilesRouter)

  // Mount plugins router under each project (per-project marketplace)
  // Test in Mobile Device (tapflow): start / dismiss its offer.
  const mobileTestRouter = Router()
  registerMobileTestRoutes(mobileTestRouter, mobileOfferEnv, mobileFlows, appLogsService, mobileTests, liveReloadService, deviceControlsService, appDebugService)
  router.use('/:projectId/mobile-test', mobileTestRouter)

  const pluginsRouter = createPluginsRouter()
  router.use('/:projectId/plugins', pluginsRouter)

  // Mount Jira router under each project (per-project Jira board sync)
  const jiraRouter = createJiraRouter()
  router.use('/:projectId/jira', jiraRouter)

  // Mount Code-Explorer router. FileSummaryManager comes from ProjectContext.
  router.get('/:projectId/code/discover', async (req, res) => {
    if (!isCodeExplorerEnabled()) { res.status(404).json({ error: 'code_explorer_disabled' }); return }
    try {
      res.json(await discoverProjectCode(ctx(req).project, {
        kind: String(req.query.kind ?? 'find') as 'find' | 'search',
        query: String(req.query.q ?? ''),
        ...(req.query.limit === undefined ? {} : { limit: Number(req.query.limit) }),
        ...(req.query.path === undefined ? {} : { path: String(req.query.path) }),
        caseSensitive: req.query.caseSensitive === 'true',
      }))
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


  // Project Builder sidebar re-entry (add-project-builder D5): read the
  // workspace-resident blueprint pair's source of truth. 404 when the project
  // has no blueprint (every non-Builder project) — the sidebar entry hides.
  router.get('/:projectId/blueprint/launch-settings', (req: Request, res: Response) => {
    res.json(milestoneLaunchSettings(ctx(req).project))
  })

  router.get('/:projectId/blueprint/generation-settings', (req: Request, res: Response) => {
    const { db, project } = ctx(req)
    res.json(milestoneGenerationSettings(db, project))
  })

  router.put('/:projectId/blueprint/generation-settings', (req: Request, res: Response) => {
    const { db, project } = ctx(req)
    const error = validateMilestoneGenerationSelection(project, req.body)
    if (error) { res.status(400).json({ error }); return }
    const { provider, model, reasoningEffort } = req.body as MilestoneGenerationSelection
    saveMilestoneGenerationSelection(db, { provider, model, reasoningEffort })
    // A live chain's next rail now runs on it: the chain row says so.
    ctx(req).milestoneProgress?.schedule()
    res.json(milestoneGenerationSettings(db, project))
  })

  // "Use another configuration only for M<n>" without generating (the popover
  // records it at generation time): read every milestone's own engine, or set
  // (`engine`) / clear (`engine: null`) one. The live chain's next rail follows.
  const milestoneEngines = (req: Request) => {
    const { db, project } = ctx(req)
    const workspace = resolveBlueprintWorkspace({ slug: project.slug, path: project.path })
    const blueprint = workspace ? readBlueprint(workspace) : null
    if (!blueprint) return null
    return Object.fromEntries(blueprint.milestones.map((m) => [m.id, readMilestoneEngineOverride(db, m.id)]))
  }

  router.get('/:projectId/blueprint/milestone-engines', (req: Request, res: Response) => {
    const overrides = milestoneEngines(req)
    if (!overrides) { res.status(404).json({ error: 'no blueprint for this project' }); return }
    res.json({ overrides })
  })

  router.put('/:projectId/blueprint/milestone-engines', (req: Request, res: Response) => {
    const { db, project } = ctx(req)
    const body = (req.body ?? {}) as { milestoneId?: unknown; engine?: unknown }
    const milestoneId = typeof body.milestoneId === 'string' && /^m[0-9]{1,3}$/i.test(body.milestoneId) ? body.milestoneId.toLowerCase() : null
    if (!milestoneId) { res.status(400).json({ error: 'milestoneId (e.g. "m2") is required' }); return }
    if (body.engine === undefined) { res.status(400).json({ error: 'engine (or null to follow the usual configuration) is required' }); return }
    const overrides = milestoneEngines(req)
    if (!overrides) { res.status(404).json({ error: 'no blueprint for this project' }); return }
    if (!(milestoneId in overrides)) { res.status(404).json({ error: `milestone ${milestoneId} not found in the blueprint` }); return }
    if (body.engine !== null) {
      const error = validateMilestoneGenerationSelection(project, body.engine)
      if (error) { res.status(400).json({ error }); return }
    }
    const engine = body.engine as MilestoneGenerationSelection | null
    saveMilestoneEngineOverride(db, milestoneId, engine ? { provider: engine.provider, model: engine.model, reasoningEffort: engine.reasoningEffort ?? null } : null)
    ctx(req).milestoneProgress?.schedule()
    res.json({ overrides: milestoneEngines(req) })
  })

  router.get('/:projectId/blueprint', (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    const project = projectCtx.project
    // `progress` is the server-derived live milestone model (premium-milestone-
    // progress): counts by spec state, rails, chain, derived state — the same
    // payload `blueprint.milestone_progress` re-broadcasts on every mutation.
    const snapshot = readMilestoneProgress({
      db: projectCtx.db,
      projectId: project.id,
      workspaceDir: () => resolveBlueprintWorkspace({ slug: project.slug, path: project.path }),
      ticketsPath: () => ticketPath(req),
      railJobs: projectCtx.railJobs,
      railLoopRuns: projectCtx.railLoopRuns,
      chains: projectCtx.milestoneChains ? () => projectCtx.milestoneChains!.listActive() : undefined,
      holdSources: () => runHoldSources(projectCtx),
    })
    if (!snapshot) {
      res.status(404).json({ error: 'no blueprint for this project' })
      return
    }
    res.json({ blueprint: snapshot.blueprint, progress: snapshot.progress })
  })

  // Milestone launch chain (premium-milestone-progress D3): "Launch Milestone
  // N" is server-owned — one spec per rail in dependency order, launched
  // through the ordinary rails launch route and chained on each spec's
  // delivered branch. Always sequential: the retired `mode: 'parallel'` is
  // accepted for old clients and runs sequentially (the response echoes
  // `mode: 'sequential'`). `autoAdvance` defaults to true.
  router.post('/:projectId/blueprint/milestones/:n/launch', async (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    const n = Number.parseInt(String(req.params.n), 10)
    if (!Number.isInteger(n) || n < 1 || n > 999) {
      res.status(400).json({ error: 'invalid_milestone' }); return
    }
    const rawMode = (req.body ?? {}).mode
    if (rawMode !== undefined && rawMode !== 'sequential' && rawMode !== 'parallel') {
      res.status(400).json({ error: "mode must be 'sequential'" }); return
    }
    const rawAuto = (req.body ?? {}).autoAdvance
    if (rawAuto !== undefined && typeof rawAuto !== 'boolean') {
      res.status(400).json({ error: 'autoAdvance must be a boolean' }); return
    }
    const engine = req.body?.engine
    if (engine !== undefined) {
      const error = validateMilestoneGenerationSelection(projectCtx.project, engine)
      if (error) { res.status(400).json({ error }); return }
    }
    const chains = projectCtx.milestoneChains
    if (!chains) { res.status(503).json({ error: 'milestone_chain_unavailable' }); return }
    try {
      const result = await chains.start(n, { autoAdvance: rawAuto, ...(engine ? { engine } : {}) })
      if (result.ok) {
        res.status(202).json({ chainId: result.chainId, mode: 'sequential', launched: result.launched, pending: result.pending })
      } else {
        res.status(result.status).json({ error: result.error, ...(result.detail ? { detail: result.detail } : {}), ...(result.chainId ? { chainId: result.chainId } : {}) })
      }
    } catch (err) {
      console.error('[project-router] milestone launch error:', err)
      res.status(500).json({ error: 'Failed to launch the milestone' })
    }
  })

  router.post('/:projectId/blueprint/chains/:id/resume', async (req: Request, res: Response) => {
    const chains = ctx(req).milestoneChains
    if (!chains) { res.status(503).json({ error: 'milestone_chain_unavailable' }); return }
    try {
      const from = (req.body as { from?: unknown } | undefined)?.from
      if (from !== undefined && from !== 'failed_step' && from !== 'start' && from !== 'recommended') { res.status(400).json({ error: 'invalid_resume_from' }); return }
      const result = await chains.resume(String(req.params.id), from ? { from } : {})
      res.status(result.status).json(result.ok ? { chain: result.chain } : { error: result.error, ...(result.detail ? { detail: result.detail } : {}) })
    } catch (err) {
      console.error('[project-router] chain resume error:', err)
      res.status(500).json({ error: 'Failed to resume the chain' })
    }
  })

  // Wave checkpoints (D9): flip auto-advance on a live chain; turning it on
  // at a checkpoint launches the next chunk right away.
  router.patch('/:projectId/blueprint/chains/:id', async (req: Request, res: Response) => {
    const chains = ctx(req).milestoneChains
    if (!chains) { res.status(503).json({ error: 'milestone_chain_unavailable' }); return }
    const autoAdvance = (req.body ?? {}).autoAdvance
    if (typeof autoAdvance !== 'boolean') { res.status(400).json({ error: 'autoAdvance must be a boolean' }); return }
    try {
      const result = await chains.setAutoAdvance(String(req.params.id), autoAdvance)
      res.status(result.status).json(result.ok ? { chain: result.chain } : { error: result.error, ...(result.detail ? { detail: result.detail } : {}) })
    } catch (err) {
      console.error('[project-router] chain patch error:', err)
      res.status(500).json({ error: 'Failed to update the chain' })
    }
  })

  router.post('/:projectId/blueprint/chains/:id/cancel', (req: Request, res: Response) => {
    const chains = ctx(req).milestoneChains
    if (!chains) { res.status(503).json({ error: 'milestone_chain_unavailable' }); return }
    const result = chains.cancel(String(req.params.id))
    res.status(result.status).json(result.ok ? { chain: result.chain } : { error: result.error, ...(result.detail ? { detail: result.detail } : {}) })
  })

  // Relocate-artifacts gate (single chokepoint for ALL project-router ticket
  // I/O): relocated ⇒ the registry entry's ticketsPath (workspace); legacy ⇒
  // resolveTicketStoragePath (preserves integration-contract.json custom
  // storagePath). Existing in-repo projects are byte-identical.
  const ticketPath = (req: Request): string => {
    const project = ctx(req).project
    return resolveProjectTicketsPath({ slug: project.slug, path: project.path })
  }
  // Milestone batch commit (add-project-builder D7): insert one blueprint
  // milestone's generated specs as `M<n>`-labeled todo tickets, flip that
  // milestone to `committed`, and re-render the blueprint pair. Jira-connected
  // projects ride the existing materializer on the store mutation unchanged.
  router.post('/:projectId/blueprint/commit-milestone', (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    const project = projectCtx.project
    const body = (req.body ?? {}) as { milestoneId?: unknown; specsComplete?: unknown; specs?: unknown }
    const milestoneId = typeof body.milestoneId === 'string' && /^m[0-9]{1,3}$/i.test(body.milestoneId)
      ? body.milestoneId.toLowerCase()
      : null
    if (!milestoneId) {
      res.status(400).json({ error: 'milestoneId (e.g. "m2") is required' })
      return
    }
    const rawSpecs = Array.isArray(body.specs) ? body.specs : []
    if (rawSpecs.length === 0) {
      res.status(400).json({ error: 'specs must contain at least one titled spec' })
      return
    }
    let repositoryScopes: Array<string[] | undefined>
    try {
      repositoryScopes = rawSpecs.map((spec) => validateTicketRepositoryIds(project, spec && typeof spec === 'object' ? (spec as { repositoryIds?: unknown }).repositoryIds : undefined))
    } catch (err) {
      if (err instanceof RepositoryValidationError) { res.status(err.status).json({ error: err.message, code: err.code }); return }
      throw err
    }
    const exec = resolveProjectExecution({ slug: project.slug, path: project.path })
    const workspace = exec.relocated && exec.workspaceDir
      ? exec.workspaceDir
      : (project.slug ? workspacePathFor(project.slug) : null)
    const blueprint = workspace ? readBlueprint(workspace) : null
    if (!workspace || !blueprint) {
      res.status(404).json({ error: 'no blueprint for this project' })
      return
    }
    const milestone = blueprint.milestones.find((m) => m.id === milestoneId)
    if (!milestone) {
      res.status(404).json({ error: `milestone ${milestoneId} not found in the blueprint` })
      return
    }
    if (milestone.status !== 'planned') {
      res.status(409).json({ error: `milestone ${milestoneId} is already ${milestone.status}` })
      return
    }
    const label = milestoneId.toUpperCase()
    const quality = analyzeBuilderSpecBatch(
      { specsComplete: body.specsComplete, specs: rawSpecs },
      { milestoneLabel: label, minSpecs: 1, maxSpecs: 10, requireScaffold: false },
    )
    if (!quality.valid) {
      res.status(400).json({ error: 'milestone_spec_quality_invalid', detail: firstBuilderSpecQualityDetail(quality) })
      return
    }
    const coerced = coerceBlueprint({ blueprintVersion: 1, specsComplete: true, m1Specs: rawSpecs })
    const specs = coerced?.m1Specs ?? []
    try {
      const created: Ticket[] = []
      mutateStore(ticketPath(req), (store) => {
        const indexToId = new Map<number, number>()
        specs.forEach((spec, index) => {
          const id = store.next_id
          store.next_id += 1
          const now = new Date().toISOString()
          const labels = spec.labels.includes(label) ? spec.labels : [...spec.labels, label]
          const prerequisite = spec.dependsOnIndex
          const prerequisites = prerequisite !== undefined && indexToId.has(prerequisite)
            ? [indexToId.get(prerequisite)!]
            : []
          const ticket: Ticket = {
            ...(repositoryScopes[index] ? { repositoryIds: repositoryScopes[index] } : {}),
            id,
            title: spec.title,
            description: formatDescriptionWithCriteria(spec.description, spec.acceptanceCriteria),
            status: 'todo',
            priority: spec.priority,
            labels,
            assignee: null,
            prerequisites,
            metadata: {},
            origin_conversation_id: null,
            is_epic: false,
            parent_epic_id: null,
            execution_order: null,
            short_summary: spec.shortSummary,
            created_at: now,
            updated_at: now,
            created_by: 'project-builder',
            source: 'project-builder',
          }
          store.tickets[String(id)] = ticket
          created.push(ticket)
          indexToId.set(index, id)
        })
      })
      milestone.status = 'committed'
      milestone.ticketIds = created.map((t) => t.id)
      writeBlueprintPair(workspace, blueprint)
      // A blueprint now exists for sure — forget any "absent" memo so the
      // ticket_created broadcasts below re-derive the milestone progress.
      projectCtx.milestoneProgress?.invalidate()
      for (const ticket of created) {
        projectCtx.broadcast({
          type: 'ticket_created',
          ticket: ticket as unknown as LocalTicket,
          projectId: project.id,
          timestamp: new Date().toISOString(),
        })
      }
      res.status(201).json({ insertedIds: created.map((t) => t.id), milestone: milestone.id })
    } catch (err) {
      console.error('[project-router] commit-milestone error:', err)
      res.status(500).json({ error: 'Failed to commit the milestone' })
    }
  })

  const deps: ProjectRoutesDeps = { router, registry, ctx, ticketPath }
  registerJobsRoutes(deps)
  registerSpendingRoutes(deps)
  // Loop scorecard (`/:projectId/analytics/scorecard`); MCP `specrails_insights(analytics, report: "scorecard")` reads it.
  registerScorecardHttp(router, req => ctx(req).db)
  registerChatRoutes(deps)
  registerSetupRoutes(deps)
  registerTicketsRoutes(deps)
  registerTerminalsRoutes(deps)
  registerSettingsRoutes(deps)
  registerLoopRunRoutes(deps)
  registerGitRoutes(deps)
  registerRulesRoutes(deps)
registerSearchRoutes(deps)

  return router
}
