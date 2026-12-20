// Composition for project settings and the remaining settings-related routes.
// The project-settings module owns its validation, use cases and HTTP adapter.
import { createProjectSettingsService } from './modules/project-settings'
import { createSqliteProjectSettingsRepository } from './modules/project-settings/adapters/sqlite'
import { registerAgentEnvStatusHttp, registerEnvPassthroughStatusHttp, registerProjectSettingsHttp } from './modules/project-settings/adapters/http'
import { registerAgentInstructionsHttp } from './modules/agent-instructions/adapters/http'
import { createFileAgentInstructionsStore } from './modules/agent-instructions/adapters/file-store'
import { getMissionAgentInstructions } from './desktop-db'
import { ensureProjectEnvFresh, getProjectAgentEnvStatus, getProjectEnvStatus, refreshProjectEnv } from './project-env'
import { executionSlots } from './modules/execution-slots/runtime/binding'
import { listAdapters } from './providers/registry'
import { providerEnvAllowlist } from './providers/runtime'
import { Request, Response } from 'express'
import { getProjectSettings } from './db'
import { resolveIntegrationBranch } from './integration-branch'
import { defaultGitRunner } from './worktree-manager'
import {
  getDesktopTerminalSettings,
  getProjectOverride,
  patchProjectOverride,
  resolveTerminalSettings,
  TerminalSettingsValidationError,
} from './modules/terminals/runtime/terminal-settings'
import { listMarks } from './modules/terminals/runtime/terminal-marks-store'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { registerAgentRuntimeSettingsRoutes } from './modules/agent-runtime/runtime/agent-runtime-settings-router'

export function registerSettingsRoutes(deps: ProjectRoutesDeps): void {
  registerAgentRuntimeSettingsRoutes(deps)
  const { router, registry, ctx } = deps
  // ─── Project settings (pipeline telemetry) ───────────────────────────────────

  registerProjectSettingsHttp(
    router,
    req => createProjectSettingsService(createSqliteProjectSettingsRepository(ctx(req).db)),
    // Open agent sessions of this project re-read their sub-agent policy.
    (req, settings, previous) => {
      const runtimeChanged = JSON.stringify(settings.subagentRuntime) !== JSON.stringify(previous.subagentRuntime)
      if (settings.allowSubagents !== previous.allowSubagents || runtimeChanged) registry.notifySettingsChanged({ projectId: String(req.params.projectId) })
      // Configured env names changed: re-warm this project's login-shell cache.
      if (JSON.stringify(settings.worktreeEnvPassthrough) !== JSON.stringify(previous.worktreeEnvPassthrough)) void refreshProjectEnv(ctx(req).db)
      // Execution slot classes changed: rewrite Core's declarations, the shims and the policy ledger.
      if (JSON.stringify(settings.executionSlots) !== JSON.stringify(previous.executionSlots)) void executionSlots()?.projectChanged(String(req.params.projectId))
    },
  )

  // Per-project agent instructions: a file in the project's app data folder
  // (~/.specrails/projects/<slug>/), never in a repository. When set they
  // replace the app-wide instructions for this project's mission and Intent turns.
  registerAgentInstructionsHttp(router, (req) => {
    const context = ctx(req)
    return {
      store: createFileAgentInstructionsStore(context.project.slug),
      readGlobal: () => getMissionAgentInstructions(registry.desktopDb),
      onChanged: () => context.broadcast({ type: 'project.agent_instructions_changed', projectId: context.project.id, timestamp: new Date().toISOString() }),
    }
  })

  // Value-free resolution status of the configured env names (+ recheck).
  registerEnvPassthroughStatusHttp(router, {
    read: async req => {
      const { db } = ctx(req)
      await ensureProjectEnvFresh(db)
      return getProjectEnvStatus(db)
    },
    recheck: async req => {
      const { db } = ctx(req)
      await refreshProjectEnv(db)
      return getProjectEnvStatus(db)
    },
  })

  // Value-free minimal agent environment report (names, never values).
  registerAgentEnvStatusHttp(router, {
    read: req => getProjectAgentEnvStatus(
      ctx(req).db,
      listAdapters().map(adapter => ({ id: adapter.id, displayName: adapter.displayName, allowlist: providerEnvAllowlist(adapter) })),
    ),
  })

  // Resolve the effective integration branch (configured value + what it resolves
  // to right now + provenance) so the client can show the base before launch.
  router.get('/:projectId/integration-branch', async (req: Request, res: Response) => {
    const { project, db } = ctx(req)
    const configured = getProjectSettings(db).integrationBranch
    try {
      const resolved = await resolveIntegrationBranch(defaultGitRunner, {
        repoDir: project.path,
        projectSetting: configured,
      })
      res.json({ configured, branch: resolved.branch, source: resolved.source })
    } catch (err) {
      console.error('[project-router] integration-branch resolve failed:', err)
      res.status(500).json({ error: 'failed to resolve integration branch' })
    }
  })

  // ─── Terminal command marks ────────────────────────────────────────────────

  // GET /api/projects/:projectId/terminals/:id/marks?limit=&before=
  router.get('/:projectId/terminals/:id/marks', (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    const sessionId = req.params.id as string
    const limit = parseInt((req.query.limit as string | undefined) ?? '100', 10)
    const before = req.query.before ? parseInt(req.query.before as string, 10) : undefined
    const marks = listMarks(projectCtx.db, sessionId, {
      limit: Number.isFinite(limit) ? limit : 100,
      before: typeof before === 'number' && Number.isFinite(before) ? before : undefined,
    })
    res.json({ marks })
  })

  // ─── Terminal settings (per-project override layer) ────────────────────────

  // GET /api/projects/:projectId/terminal-settings — returns { resolved, override, desktopDefaults }
  router.get('/:projectId/terminal-settings', (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    const desktopDefaults = getDesktopTerminalSettings(registry.desktopDb)
    const override = getProjectOverride(projectCtx.db)
    const resolved = resolveTerminalSettings(registry.desktopDb, projectCtx.db)
    res.json({ resolved, override, desktopDefaults })
  })

  // PATCH /api/projects/:projectId/terminal-settings — partial update of override
  // (null value for a field clears that override)
  router.patch('/:projectId/terminal-settings', (req: Request, res: Response) => {
    const projectCtx = ctx(req)
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'invalid body' })
      return
    }
    try {
      patchProjectOverride(projectCtx.db, req.body as Record<string, unknown>)
      const desktopDefaults = getDesktopTerminalSettings(registry.desktopDb)
      const override = getProjectOverride(projectCtx.db)
      const resolved = resolveTerminalSettings(registry.desktopDb, projectCtx.db)
      res.json({ resolved, override, desktopDefaults })
    } catch (err) {
      if (err instanceof TerminalSettingsValidationError) {
        res.status(400).json({ error: 'validation_failed', field: err.field, message: err.message })
        return
      }
      throw err
    }
  })

}
