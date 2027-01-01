/**
 * App-level settings routes: general settings, budgets and caps, terminal
 * defaults, UI theme and language, code-explorer summaries, the user's
 * external MCP servers and attention notifications.
 *
 * Every value lives in `desktop_settings` (desktop.sqlite); changes that
 * running agent sessions depend on notify the registry.
 */
import { SessionRenewalSettingsError, parseSessionRenewalSetting, resolveSessionRenewal, type SessionRenewalOverride } from './shared/session-renewal-settings'
import { LANGUAGE_ID_ALLOWLIST, THEME_ID_ALLOWLIST } from './shared/ui-preferences'
import os from 'node:os'
import type { Router } from 'express'
import { readDesktopVersion } from './core-compat'
import { parseSubagentRuntimeSetting } from './modules/project-settings'
import type { ProjectRegistry } from './project-registry'
import { getPowerController } from './modules/power'
import { getKeepAwakeMode, isKeepAwakeMode, setKeepAwakeMode } from './modules/power/settings'
import { railCapacity } from './rail-places'
import { AGENT_PUBLIC_GITHUB_REPOS_KEY, GLOBAL_ALLOW_SUBAGENTS_KEY, defaultAgentCloneRoot, getAgentCloneRoot, getAgentPublicGithubRepos, getMissionAgentInstructions, normalizeAgentCloneRoot, normalizeMissionAgentInstructions, setAgentCloneRoot, setMissionAgentInstructions, getDesktopSetting, getGlobalAllowSubagents, getGlobalSubagentRuntime, setGlobalSubagentRuntime, getSessionRenewal, setSessionRenewal, setDesktopSetting, getUpdateChannel, setUpdateChannel, getCoreAutoUpdate, setCoreAutoUpdate } from './desktop-db'
import { DESKTOP_CAP_KEYS, readDesktopCaps } from './modules/execution/adapters/budget-storage'
import { readSpendOverview } from './modules/execution/runtime/budget-overview'
import { isUpdateChannel } from './update-channel'
import { getDesktopTodayStats } from './modules/accounting/runtime/desktop-analytics'
import { limitsReach, spentElsewhereOn } from './modules/accounting/runtime/spent-elsewhere'
import { localDayOf } from './util/local-day'
import {
  ExternalMcpValidationError,
  applyExternalMcpPatch,
  discoverExternalMcp,
  readExternalMcpSettings,
  resolveExternalEntries,
} from './external-mcp'
import { ConnectorSettingsValidationError } from './modules/missions/runtime/mission-connectors'
import type { MissionConnectors } from './modules/missions/runtime/mission-connectors-discovery'
import {
  getDesktopTerminalSettings,
  patchDesktopTerminalSettings,
  TerminalSettingsValidationError,
} from './modules/terminals/runtime/terminal-settings'
import { ATTENTION_PREFS_KEY, AttentionPrefsValidationError, applyAttentionPrefsPatch, readAttentionPrefs } from './modules/inbox/attention-prefs'
import type { WsMessage } from './types'

const LEGACY_THEME_ID_MAP: Record<string, string> = {
  'star-wars': 'galaxy',
  matrix: 'code-rain',
}

export function registerAppSettingsRoutes(router: Router, deps: { registry: ProjectRegistry; missionConnectors?: MissionConnectors; broadcast?: (msg: WsMessage) => void }): void {
  registerGeneralSettingsRoutes(router, deps.registry)
  registerAttentionPrefsRoutes(router, deps.registry, deps.broadcast)
  registerBudgetRoutes(router, deps.registry)
  registerUiPreferenceRoutes(router, deps.registry)
  registerExternalMcpRoutes(router, deps.registry)
  if (deps.missionConnectors) registerMissionConnectorRoutes(router, deps.registry, deps.missionConnectors)
}

/**
 * `/mission-connectors`: each provider's own connectors with a toggle each
 * (app-wide deny-list; new connectors start enabled). GET reads the cached
 * discovery (`?refresh=1` re-detects); POST `/measure` sizes the tool
 * definitions of stdio servers; PATCH flips one toggle. A change applies on
 * the next mission turn.
 */
function registerMissionConnectorRoutes(router: Router, registry: ProjectRegistry, connectors: MissionConnectors): void {
  const injected = (provider: string): string[] => resolveExternalEntries(provider, registry.desktopDb).map((server) => server.name)
  const view = (refresh: boolean) => connectors.view({ refresh, injected })

  router.get('/mission-connectors', async (req, res) => {
    try {
      res.json(await view(req.query.refresh === '1' || req.query.refresh === 'true'))
    } catch (err) {
      res.status(500).json({ error: 'mission_connectors_failed', message: (err as Error).message })
    }
  })

  router.post('/mission-connectors/measure', async (_req, res) => {
    try {
      await connectors.measure()
      res.json(await view(false))
    } catch (err) {
      res.status(500).json({ error: 'mission_connectors_failed', message: (err as Error).message })
    }
  })

  router.patch('/mission-connectors', async (req, res) => {
    try {
      connectors.toggle(req.body)
      res.json(await view(false))
    } catch (err) {
      if (err instanceof ConnectorSettingsValidationError) {
        res.status(400).json({ error: err.code, message: err.message })
        return
      }
      res.status(500).json({ error: 'mission_connectors_failed', message: (err as Error).message })
    }
  })
}

/**
 * `/attention-prefs`: what the app tells the person about (OS notifications,
 * in-app toasts, the Dock badge) per category, sound, and muted projects.
 * PATCH merges a partial body, answers the whole record and broadcasts it so
 * every window (the settings window included) applies it at once.
 */
function registerAttentionPrefsRoutes(router: Router, registry: ProjectRegistry, broadcast?: (msg: WsMessage) => void): void {
  router.get('/attention-prefs', (_req, res) => {
    res.json(readAttentionPrefs(getDesktopSetting(registry.desktopDb, ATTENTION_PREFS_KEY)))
  })

  router.patch('/attention-prefs', (req, res) => {
    try {
      const current = readAttentionPrefs(getDesktopSetting(registry.desktopDb, ATTENTION_PREFS_KEY))
      const next = applyAttentionPrefsPatch(current, req.body)
      setDesktopSetting(registry.desktopDb, ATTENTION_PREFS_KEY, JSON.stringify(next))
      broadcast?.({ type: 'desktop.attention_prefs', prefs: next, timestamp: new Date().toISOString() })
      res.json(next)
    } catch (err) {
      if (err instanceof AttentionPrefsValidationError) {
        res.status(400).json({ error: 'validation_failed', field: err.field, message: err.message })
        return
      }
      throw err
    }
  })
}

/** A local path for display: the home folder shortened to `~`. */
export function displayPath(file: string, home: string = os.homedir()): string {
  if (!file || !home) return file
  return file === home ? '~' : file.startsWith(home + '/') || file.startsWith(home + '\\') ? `~${file.slice(home.length)}` : file
}

/** Specs that a person may have built alone at once: each is an agent at work, with its checks, on this computer. */
const MOST_RAILS = 4

/** `/settings`: port, sub-agent policy, update channel, keeping the machine awake, how many rails work at once, agent instructions. */
function registerGeneralSettingsRoutes(router: Router, registry: ProjectRegistry): void {
  // GET /api/settings — get app-level settings
  router.get('/settings', (_req, res) => {
    const port = getDesktopSetting(registry.desktopDb, 'port') ?? '4200'
    const allowSubagents = getGlobalAllowSubagents(registry.desktopDb)
    res.json({
      port: parseInt(port, 10), allowSubagents,
      keepAwake: getKeepAwakeMode(registry.desktopDb),
      railCapacity: railCapacity(registry.desktopDb),
      missionAgentInstructions: getMissionAgentInstructions(registry.desktopDb),
      agentPublicGithubRepos: getAgentPublicGithubRepos(registry.desktopDb),
      agentCloneRoot: getAgentCloneRoot(registry.desktopDb),
      agentCloneRootDefault: defaultAgentCloneRoot(),
      subagentRuntime: getGlobalSubagentRuntime(registry.desktopDb), updateChannel: getUpdateChannel(registry.desktopDb),
      // Keep Core on the newest version this Desktop can run (default on).
      coreAutoUpdate: getCoreAutoUpdate(registry.desktopDb),
      // Automatic session renewal of agent sessions: what the person changed (null = defaults) and the result.
      ...(() => {
        const override = getSessionRenewal(registry.desktopDb)
        const { source: _source, ...effective } = resolveSessionRenewal({ surface: 'intent', app: override })
        return { sessionRenewal: override, sessionRenewalEffective: effective }
      })(),
      // About: the real version and where this instance keeps its data (it follows SPECRAILS_REGISTRY_HOME).
      version: readDesktopVersion(),
      runningPort: registry.desktopPort,
      databasePath: displayPath(registry.desktopDb.name),
    })
  })

  // PUT /api/settings — update app-level settings
  router.put('/settings', (req, res) => {
    const { port, allowSubagents, updateChannel, coreAutoUpdate, missionAgentInstructions, agentPublicGithubRepos, agentCloneRoot } = req.body ?? {}
    if (allowSubagents !== undefined && typeof allowSubagents !== 'boolean') {
      res.status(400).json({ error: 'allowSubagents must be a boolean' })
      return
    }
    if (coreAutoUpdate !== undefined && typeof coreAutoUpdate !== 'boolean') {
      res.status(400).json({ error: 'coreAutoUpdate must be a boolean' })
      return
    }
    if (agentPublicGithubRepos !== undefined && typeof agentPublicGithubRepos !== 'boolean') {
      res.status(400).json({ error: 'agentPublicGithubRepos must be a boolean' })
      return
    }
    // Validate the text settings before any write, so a rejected request changes nothing.
    try {
      if (missionAgentInstructions !== undefined) normalizeMissionAgentInstructions(missionAgentInstructions)
      if (agentCloneRoot !== undefined) normalizeAgentCloneRoot(agentCloneRoot)
    } catch (error) {
      res.status(400).json({ error: (error as Error).message })
      return
    }
    const { keepAwake, railCapacity: places } = (req.body ?? {}) as { keepAwake?: unknown; railCapacity?: unknown }
    if (keepAwake !== undefined && !isKeepAwakeMode(keepAwake)) {
      res.status(400).json({ error: 'keepAwake must be one of: runs, always, off' })
      return
    }
    if (places !== undefined && !(Number.isInteger(places) && Number(places) >= 1 && Number(places) <= MOST_RAILS)) {
      res.status(400).json({ error: `railCapacity must be an integer between 1 and ${MOST_RAILS}` })
      return
    }
    // `sessionRenewal`: only the keys changed over the defaults (null resets them).
    let sessionRenewal: SessionRenewalOverride | null | undefined
    if ((req.body ?? {}).sessionRenewal !== undefined) {
      try { sessionRenewal = parseSessionRenewalSetting((req.body ?? {}).sessionRenewal) } catch (error) {
        res.status(400).json({ error: error instanceof SessionRenewalSettingsError ? error.message : 'sessionRenewal is invalid' })
        return
      }
    }
    if (updateChannel !== undefined && !isUpdateChannel(updateChannel)) {
      res.status(400).json({ error: 'updateChannel must be "latest" or "stable"' })
      return
    }
    let subagentRuntime: ReturnType<typeof parseSubagentRuntimeSetting> | undefined
    if (req.body?.subagentRuntime !== undefined) {
      try { subagentRuntime = parseSubagentRuntimeSetting(req.body.subagentRuntime) } catch (error) {
        res.status(400).json({ error: (error as Error).message })
        return
      }
    }
    if (port !== undefined) {
      const n = Number(port)
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        res.status(400).json({ error: 'port must be an integer between 1 and 65535' })
        return
      }
      setDesktopSetting(registry.desktopDb, 'port', String(n))
    }
    if (allowSubagents !== undefined) {
      const previous = getGlobalAllowSubagents(registry.desktopDb)
      setDesktopSetting(registry.desktopDb, GLOBAL_ALLOW_SUBAGENTS_KEY, allowSubagents ? 'true' : 'false')
      // Project-less missions re-read their sub-agent policy.
      if (previous !== allowSubagents) registry.notifySettingsChanged({ projectId: null })
    }
    if (sessionRenewal !== undefined) setSessionRenewal(registry.desktopDb, sessionRenewal)
    if (subagentRuntime !== undefined) {
      const previous = JSON.stringify(getGlobalSubagentRuntime(registry.desktopDb))
      setGlobalSubagentRuntime(registry.desktopDb, subagentRuntime)
      if (previous !== JSON.stringify(subagentRuntime)) registry.notifySettingsChanged({ projectId: null })
    }
    if (updateChannel !== undefined) setUpdateChannel(registry.desktopDb, updateChannel)
    if (coreAutoUpdate !== undefined) setCoreAutoUpdate(registry.desktopDb, coreAutoUpdate)
    // Applied at once: the assertion is taken or released without waiting for the next activity read.
    if (keepAwake !== undefined) { setKeepAwakeMode(registry.desktopDb, keepAwake); getPowerController()?.refresh() }
    // Read by the next look of the rails. Fewer than the ones that work now stop none of them: nothing begins until there is a place.
    if (places !== undefined) setDesktopSetting(registry.desktopDb, 'harness_rail_capacity', String(places))
    // Read by the next mission turn (prompt, turn note, clone checks): no session restart needed.
    if (missionAgentInstructions !== undefined) setMissionAgentInstructions(registry.desktopDb, missionAgentInstructions)
    if (agentPublicGithubRepos !== undefined) setDesktopSetting(registry.desktopDb, AGENT_PUBLIC_GITHUB_REPOS_KEY, agentPublicGithubRepos ? 'true' : 'false')
    if (agentCloneRoot !== undefined) setAgentCloneRoot(registry.desktopDb, agentCloneRoot)
    res.json({ ok: true })
  })
}

/** `/budget` and `/budget/caps`: app-wide daily/weekly/monthly/run caps. */
function registerBudgetRoutes(router: Router, registry: ProjectRegistry): void {
  // ─── Budget routes ────────────────────────────────────────────────────────────

  const projectIds = (): string[] => registry.listContexts().map(({ project }) => project.id)

  // GET /api/budget — get app-level budget status
  router.get('/budget', (_req, res) => {
    const desktopDailyBudgetRaw = getDesktopSetting(registry.desktopDb, 'desktop_daily_budget_usd')
    const desktopDailyBudgetUsd = desktopDailyBudgetRaw != null ? parseFloat(desktopDailyBudgetRaw) : null
    const { costToday, pricedRuns, unpricedRuns } = getDesktopTodayStats(registry)
    const budgetUtilizationPct =
      desktopDailyBudgetUsd != null && desktopDailyBudgetUsd > 0 && unpricedRuns === 0
      ? (costToday / desktopDailyBudgetUsd) * 100
      : null
    const caps = readDesktopCaps((key) => getDesktopSetting(registry.desktopDb, key))
    res.json({
      desktopDailyBudgetUsd,
      desktopWeeklyBudgetUsd: caps.week,
      desktopMonthlyBudgetUsd: caps.month,
      costToday,
      pricedRuns,
      unpricedRuns,
      budgetUtilizationPct,
      // Beside it, never in it: the limits are held against what this computer spends.
      ...limitsReach(projectIds()),
      ...spentElsewhereOn(projectIds(), localDayOf(new Date()), true),
    })
  })

  // PATCH /api/budget — update app-level budget settings
  router.patch('/budget', (req, res) => {
    const { desktopDailyBudgetUsd } = req.body ?? {}
    // Limits beyond the daily one (CD5): null clears, a number > 0 sets, anything else is a 400.
    const capFields: Array<[string, string]> = [['desktopWeeklyBudgetUsd', DESKTOP_CAP_KEYS.week], ['desktopMonthlyBudgetUsd', DESKTOP_CAP_KEYS.month]]
    for (const [field] of capFields) {
      const value = (req.body ?? {})[field]
      if (value !== undefined && value !== null && !(typeof value === 'number' && Number.isFinite(value) && value > 0)) {
        res.status(400).json({ error: 'invalid_cap', field }); return
      }
    }
    for (const [field, key] of capFields) {
      const value = (req.body ?? {})[field]
      if (value === null) registry.desktopDb.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key)
      else if (typeof value === 'number') setDesktopSetting(registry.desktopDb, key, String(value))
    }
    if (desktopDailyBudgetUsd !== undefined) {
      if (desktopDailyBudgetUsd === null) {
        registry.desktopDb.prepare('DELETE FROM desktop_settings WHERE key = ?').run('desktop_daily_budget_usd')
      } else if (typeof desktopDailyBudgetUsd === 'number' && desktopDailyBudgetUsd > 0) {
        setDesktopSetting(registry.desktopDb, 'desktop_daily_budget_usd', String(desktopDailyBudgetUsd))
      }
    }
    res.json({ ok: true })
  })

  // GET /api/budget/caps — app-wide Budget panel read model: the app-wide caps
  // with their spend (all projects combined), spend per period split by
  // provider and the month-end projection (an estimate).
  router.get('/budget/caps', (_req, res) => {
    try {
      const at = new Date()
      res.json({
        // App-wide scope: every project plus every agent turn (missions, Intent, Home and Blueprint chats).
        ...readSpendOverview(registry.listContexts().map((c) => ({ db: c.db, projectId: c.project.id })), at, { db: registry.desktopDb }),
        config: readDesktopCaps((key) => getDesktopSetting(registry.desktopDb, key)),
        caps: registry.desktopCapStatuses(at),
        ...limitsReach(projectIds()),
      })
    } catch (err) {
      console.error('[desktop-router] budget caps error:', err)
      res.status(500).json({ error: 'budget_caps_unavailable' })
    }
  })
}

/** Terminal defaults, UI theme and language, code-explorer summary settings. */
function registerUiPreferenceRoutes(router: Router, registry: ProjectRegistry): void {
  // GET /api/terminal-settings — Desktop-wide terminal defaults
  router.get('/terminal-settings', (_req, res) => {
    res.json(getDesktopTerminalSettings(registry.desktopDb))
  })

  // PATCH /api/terminal-settings — partial update of Desktop-wide defaults
  router.patch('/terminal-settings', (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'invalid body' })
      return
    }
    try {
      const updated = patchDesktopTerminalSettings(registry.desktopDb, req.body as Record<string, unknown>)
      res.json(updated)
    } catch (err) {
      if (err instanceof TerminalSettingsValidationError) {
        res.status(400).json({ error: 'validation_failed', field: err.field, message: err.message })
        return
      }
      throw err
    }
  })

  // ─── Theme (app-wide UI theme) ────────────────────────────────────────────
  // Allow-list synchronized with `client/src/features/settings/lib/themes.ts THEME_IDS`, plus
  // `system` (the default): Graphite following the operating system's light or dark appearance.
  // Persisted under desktop_settings key `ui_theme`. Default seeded by migration 8.
  router.get('/theme', (_req, res) => {
    const stored = getDesktopSetting(registry.desktopDb, 'ui_theme')
    const migrated = stored ? LEGACY_THEME_ID_MAP[stored] : undefined
    const theme = migrated ?? (stored && THEME_ID_ALLOWLIST.has(stored) ? stored : 'system')
    if (migrated) setDesktopSetting(registry.desktopDb, 'ui_theme', migrated)
    res.json({ theme })
  })

  router.patch('/theme', (req, res) => {
    const next = (req.body as { theme?: unknown } | undefined)?.theme
    if (typeof next !== 'string' || !THEME_ID_ALLOWLIST.has(next)) {
      res.status(400).json({
        error: 'invalid_theme',
        message: `theme must be one of: ${[...THEME_ID_ALLOWLIST].join(', ')}`,
      })
      return
    }
    setDesktopSetting(registry.desktopDb, 'ui_theme', next)
    res.json({ theme: next })
  })

  // ─── Language (app-wide UI language) ──────────────────────────────────────
  // Allow-list synchronized with `client/src/lib/i18n.ts LANGUAGE_IDS`.
  // Persisted under desktop_settings key `ui_language`. No default is seeded:
  // `language: null` means "user never chose" and the client keeps following
  // the OS/browser language until an explicit choice is PATCHed.
  router.get('/language', (_req, res) => {
    const stored = getDesktopSetting(registry.desktopDb, 'ui_language')
    const language = stored && LANGUAGE_ID_ALLOWLIST.has(stored) ? stored : null
    res.json({ language })
  })

  router.patch('/language', (req, res) => {
    const next = (req.body as { language?: unknown } | undefined)?.language
    if (typeof next !== 'string' || !LANGUAGE_ID_ALLOWLIST.has(next)) {
      res.status(400).json({
        error: 'invalid_language',
        message: `language must be one of: ${[...LANGUAGE_ID_ALLOWLIST].join(', ')}`,
      })
      return
    }
    setDesktopSetting(registry.desktopDb, 'ui_language', next)
    res.json({ language: next })
  })

  // ─── Code Explorer settings (summary language + monthly budget) ───────────
  router.get('/code-explorer-settings', (_req, res) => {
    const langRaw = getDesktopSetting(registry.desktopDb, 'summary_language')
    const language = langRaw === 'es' ? 'es' : 'en'
    const budgetRaw = getDesktopSetting(registry.desktopDb, 'summary_monthly_budget_usd')
    const parsed = budgetRaw !== undefined ? Number(budgetRaw) : NaN
    const monthlyBudgetUsd = Number.isFinite(parsed) && parsed >= 0 ? parsed : 5.0
    res.json({ language, monthlyBudgetUsd })
  })

  router.patch('/code-explorer-settings', (req, res) => {
    const body = (req.body ?? {}) as { language?: unknown; monthlyBudgetUsd?: unknown }
    if (body.language !== undefined) {
      if (body.language !== 'en' && body.language !== 'es') {
        res.status(400).json({
          error: 'invalid_language',
          message: "language must be one of: 'en', 'es'",
        })
        return
      }
    }
    if (body.monthlyBudgetUsd !== undefined) {
      if (typeof body.monthlyBudgetUsd !== 'number' || !Number.isFinite(body.monthlyBudgetUsd) || body.monthlyBudgetUsd < 0) {
        res.status(400).json({
          error: 'invalid_monthly_budget_usd',
          message: 'monthlyBudgetUsd must be a non-negative number',
        })
        return
      }
    }
    if (body.language !== undefined) {
      setDesktopSetting(registry.desktopDb, 'summary_language', body.language as string)
    }
    if (body.monthlyBudgetUsd !== undefined) {
      setDesktopSetting(registry.desktopDb, 'summary_monthly_budget_usd', String(body.monthlyBudgetUsd))
    }
    const langRaw = getDesktopSetting(registry.desktopDb, 'summary_language')
    const language = langRaw === 'es' ? 'es' : 'en'
    const budgetRaw = getDesktopSetting(registry.desktopDb, 'summary_monthly_budget_usd')
    const parsed = budgetRaw !== undefined ? Number(budgetRaw) : NaN
    const monthlyBudgetUsd = Number.isFinite(parsed) && parsed >= 0 ? parsed : 5.0
    res.json({ language, monthlyBudgetUsd })
  })
}

/** External MCP servers (read at spawn time). */
function registerExternalMcpRoutes(router: Router, registry: ProjectRegistry): void {
  // ─── External MCP servers (mission agent, app-global) ─────────────────────
  // Registry of the user's OWN MCP servers for mission spawns. Discovery reads
  // provider native configs per request (cheap file reads, read-only); entries
  // resolve at spawn time, so a PATCH applies to the next turn with no restart.
  router.get('/external-mcp', (_req, res) => {
    const settings = readExternalMcpSettings(registry.desktopDb)
    res.json({ discovered: discoverExternalMcp(settings), settings })
  })

  router.patch('/external-mcp', (req, res) => {
    try {
      const settings = applyExternalMcpPatch(registry.desktopDb, req.body)
      res.json({ discovered: discoverExternalMcp(settings), settings })
    } catch (err) {
      if (err instanceof ExternalMcpValidationError) {
        res.status(400).json({ error: err.code, message: err.message })
        return
      }
      res.status(500).json({ error: 'external_mcp_failed', message: (err as Error).message })
    }
  })
}

