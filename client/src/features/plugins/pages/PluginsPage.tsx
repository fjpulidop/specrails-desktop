import { PageHeader } from '../../../components/ui/page-header'
import { RailTrack } from '../../../components/brand/RailTrack'
import { isPluginWindowRoute, openPluginWindow } from '../lib/plugin-windows'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderKanban,
  Globe2,
  Loader2,
  PlugZap,
  Power,
  Puzzle,
  Search,
  Settings2,
  Smartphone,
  ShieldCheck,
  SlidersHorizontal,
  TerminalSquare,
  Trash2,
  Wrench,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Button } from '../../../components/ui/button'
import { Switch } from '../../../components/ui/switch'
import { JiraConnectWizard } from '../../integrations/components/jira/JiraConnectWizard'
import { JiraConnectedCard } from '../../integrations/components/jira/JiraConnectedCard'
import { API_ORIGIN } from '../../../lib/origin'
import { cn } from '../../../lib/utils'
import { projectProviders, useDesktop, type DesktopProject } from '../../../hooks/useDesktop'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import type { ConnectionState } from '../../integrations/lib/jira-api'
import { providerLabel } from '../../providers/lib/provider-capabilities'
import { EmptyState } from '../../../components/ui/empty-state'

import { notifyError } from '../../../lib/notify-error'
import { TapflowPanel, tapflowIsOn, useTapflow } from '../components/TapflowPanel'
type ScopeFilter = 'all' | 'global' | 'project'
type Provider = 'codex' | 'claude'
type HeadroomPhase = 'idle' | 'installing' | 'installed' | 'starting-proxy' | 'active' | 'failed'
type HeadroomInstallSource = 'managed' | 'system'

interface HeadroomIssue {
  code: string
  title: string
  guidance: string
  detail?: string
  command?: string
}

interface HeadroomProviderMetric {
  provider: Provider
  label: string
  active: boolean
  available: boolean
  detectedRoute: boolean
  requests: number
  inputTokens: number
  inputTokensSaved: number
  outputTokens: number
  outputTokensSaved: number
  outputSavingsPercent: number
  outputSavingsMethod: 'estimated' | 'measured' | 'none'
  outputSavingsAllocated: boolean
}

interface HeadroomMetricsState {
  updatedAt: string | null
  proxyStatsAvailable: boolean
  durableSavingsAvailable: boolean
  outputSavingsAvailable: boolean
  outputSavingsMethod: 'estimated' | 'measured' | null
  outputConfidence: { lowPercent: number; highPercent: number } | null
  providers: Record<Provider, HeadroomProviderMetric>
  lastIssue: HeadroomIssue | null
}

interface HeadroomLearningState {
  enabled: boolean
  baselineReady: boolean
  baselineSamples: number
  updatedAt: string | null
  lastIssue: HeadroomIssue | null
}

interface HeadroomState {
  installed: boolean
  installSource: HeadroomInstallSource | null
  version: string | null
  executablePath: string | null
  uvPath: string | null
  port: number
  phase: HeadroomPhase
  activeProviders: Record<Provider, boolean>
  availableProviders: Record<Provider, boolean>
  detectedRoutes: Record<Provider, boolean>
  proxyRunning: boolean
  proxyPid: number | null
  learning: HeadroomLearningState
  metrics: HeadroomMetricsState
  lastIssue: HeadroomIssue | null
  updatedAt: string | null
}

interface PluginRequirement {
  name: string
  installed?: boolean
  executable?: boolean
  version?: string
  meetsMinimum?: boolean
  minVersion?: string
}

interface ProjectPluginCard {
  name: string
  version: string
  description: string
  whatItDoes: string[]
  requirements: PluginRequirement[]
  status: 'installed' | 'deactivated' | 'not-installed' | 'not-applicable' | 'orphan' | 'degraded'
  healthReason?: string
}

const SERENA_PROVIDERS = new Set(['claude', 'codex', 'kimi'])

interface PreviewResult {
  files: Array<{ path: string; op: 'create' | 'modify'; summary?: string }>
  requirements: PluginRequirement[]
  platformNote?: string
}

interface CatalogPlugin {
  id: 'headroom-ai' | 'tapflow' | 'jira' | 'serena'
  title: string
  scope: 'global' | 'project'
  icon: ComponentType<{ className?: string }>
  description: string
  installed: boolean
  status: string
  statusLabel: string
  actionKind: 'install' | 'review' | 'manage'
  actionLabel: string
  busy?: boolean
  action: () => void
}

/** The Tapflow card: installed when its files are there (or the person runs their own); "active" while it runs. */
function tapflowCard(status: NonNullable<ReturnType<typeof useTapflow>['status']>, t: (key: string) => string, open: () => void): CatalogPlugin {
  const installed = status.phase !== 'not-installed' && status.phase !== 'unsupported' && status.phase !== 'installing'
  const attention = installed && status.issue !== null
  const running = tapflowIsOn(status.phase)
  return {
    id: 'tapflow',
    title: 'Tapflow',
    scope: 'global',
    icon: Smartphone,
    description: t('plugins.catalog.tapflow.description'),
    installed,
    status: status.phase === 'unsupported' ? 'unsupported' : attention ? 'attention' : status.phase === 'running-external' ? 'external-active' : running ? 'active' : installed ? 'installed' : 'available',
    statusLabel: status.phase === 'unsupported'
      ? t('plugins.status.unsupported')
      : attention ? t('plugins.status.attention')
        : status.phase === 'running-external' ? t('plugins.status.externalActive')
          : running ? t('plugins.status.active')
            : installed ? t('plugins.status.installed') : t('plugins.status.available'),
    actionKind: attention ? 'review' : installed || status.phase === 'installing' ? 'manage' : 'install',
    actionLabel: attention ? t('plugins.actions.review') : installed || status.phase === 'installing' ? t('plugins.actions.manage') : status.phase === 'unsupported' ? t('plugins.actions.details') : t('plugins.actions.install'),
    action: open,
  }
}

function emptyProviderMetric(provider: Provider): HeadroomProviderMetric {
  return {
    provider,
    label: provider === 'codex' ? 'Codex' : 'Claude',
    active: false,
    available: false,
    detectedRoute: false,
    requests: 0,
    inputTokens: 0,
    inputTokensSaved: 0,
    outputTokens: 0,
    outputTokensSaved: 0,
    outputSavingsPercent: 0,
    outputSavingsMethod: 'none',
    outputSavingsAllocated: false,
  }
}

function emptyHeadroomMetrics(): HeadroomMetricsState {
  return {
    updatedAt: null,
    proxyStatsAvailable: false,
    durableSavingsAvailable: false,
    outputSavingsAvailable: false,
    outputSavingsMethod: null,
    outputConfidence: null,
    providers: {
      codex: emptyProviderMetric('codex'),
      claude: emptyProviderMetric('claude'),
    },
    lastIssue: null,
  }
}

const DEFAULT_HEADROOM: HeadroomState = {
  installed: false,
  installSource: null,
  version: null,
  executablePath: null,
  uvPath: null,
  port: 8787,
  phase: 'idle',
  activeProviders: { codex: false, claude: false },
  availableProviders: { codex: false, claude: false },
  detectedRoutes: { codex: false, claude: false },
  proxyRunning: false,
  proxyPid: null,
  learning: {
    enabled: false,
    baselineReady: false,
    baselineSamples: 0,
    updatedAt: null,
    lastIssue: null,
  },
  metrics: emptyHeadroomMetrics(),
  lastIssue: null,
  updatedAt: null,
}

function normalizeHeadroomState(state: Partial<HeadroomState> | null | undefined): HeadroomState {
  const metrics = state?.metrics ?? emptyHeadroomMetrics()
  return {
    ...DEFAULT_HEADROOM,
    ...state,
    activeProviders: { ...DEFAULT_HEADROOM.activeProviders, ...state?.activeProviders },
    availableProviders: { ...DEFAULT_HEADROOM.availableProviders, ...state?.availableProviders },
    detectedRoutes: { ...DEFAULT_HEADROOM.detectedRoutes, ...state?.detectedRoutes },
    learning: { ...DEFAULT_HEADROOM.learning, ...state?.learning },
    metrics: {
      ...emptyHeadroomMetrics(),
      ...metrics,
      providers: {
        codex: { ...emptyProviderMetric('codex'), ...metrics.providers?.codex },
        claude: { ...emptyProviderMetric('claude'), ...metrics.providers?.claude },
      },
    },
  }
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    const issue = (data as { issue?: HeadroomIssue }).issue
    throw Object.assign(new Error(issue?.title ?? (data as { error?: string }).error ?? `HTTP ${res.status}`), { payload: data })
  }
  return data as T
}

function projectApi(projectId: string): string {
  return `${API_ORIGIN}/api/projects/${projectId}`
}

function formatCompactNumber(value: number, locale = 'en'): string {
  if (!Number.isFinite(value)) return '0'
  try {
    return Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(Math.max(0, value))
  } catch {
    return Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.max(0, value))
  }
}

function formatTokenCount(value: number, locale: string, tokenLabel: string): string {
  return `${formatCompactNumber(value, locale)} ${tokenLabel}`
}

export default function PluginsPage({ onWindowOpened, inDialog = false }: { onWindowOpened?: () => void; inDialog?: boolean } = {}) {
  const { t } = useTranslation('integrations')
  const { projects } = useDesktop()
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<ScopeFilter>('all')
  const [headroom, setHeadroom] = useState<HeadroomState>(DEFAULT_HEADROOM)
  const [loadingHeadroom, setLoadingHeadroom] = useState(true)
  const [headroomBusy, setHeadroomBusy] = useState<string | null>(null)
  const [headroomLogs, setHeadroomLogs] = useState<string[]>([])
  const [headroomOpen, setHeadroomOpen] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [projectWizard, setProjectWizard] = useState<null | 'jira' | 'serena'>(null)
  const tapflow = useTapflow()
  const [tapflowOpen, setTapflowOpen] = useState(false)
  const [projectSummary, setProjectSummary] = useState({ jira: 0, serena: 0, projects: 0 })

  const refreshHeadroom = useCallback(async () => {
    try {
      const data = await fetch(`${API_ORIGIN}/api/global-plugins/headroom`).then((r) => readJson<{ state: HeadroomState }>(r))
      setHeadroom(normalizeHeadroomState(data.state))
    } finally {
      setLoadingHeadroom(false)
    }
  }, [])

  useEffect(() => {
    void refreshHeadroom()
  }, [refreshHeadroom])

  useEffect(() => {
    const handler = (raw: unknown) => {
      const msg = raw as { type?: string; line?: string }
      if (msg.type !== 'plugin.headroom_progress') return
      if (msg.line) setHeadroomLogs((cur) => [...cur.slice(-80), msg.line!])
      void refreshHeadroom()
    }
    registerHandler('plugins-page', handler)
    return () => unregisterHandler('plugins-page')
  }, [registerHandler, unregisterHandler, refreshHeadroom])

  // Read again when the dialog that connects a project closes: what was done in it shows in the page.
  const connecting = projectWizard !== null
  useEffect(() => {
    if (connecting) return
    let cancelled = false
    async function loadProjectSummary() {
      const rows = await Promise.all(projects.map(async (project) => {
        const [jira, plugins] = await Promise.all([
          fetch(`${projectApi(project.id)}/jira/connection`)
            .then((r) => readJson<{ connected: boolean }>(r))
            .catch(() => ({ connected: false })),
          fetch(`${projectApi(project.id)}/plugins`)
            .then((r) => readJson<{ plugins: ProjectPluginCard[] }>(r))
            .catch(() => ({ plugins: [] })),
        ])
        const serena = plugins.plugins.find((p) => p.name === 'serena')
        return {
          jira: jira.connected ? 1 : 0,
          serena: serena && serena.status !== 'not-installed' && serena.status !== 'orphan' ? 1 : 0,
        }
      }))
      if (cancelled) return
      setProjectSummary({
        jira: rows.reduce((n, r) => n + r.jira, 0),
        serena: rows.reduce((n, r) => n + r.serena, 0),
        projects: projects.length,
      })
    }
    void loadProjectSummary()
    return () => { cancelled = true }
  }, [projects, connecting])

  async function headroomAction(label: string, run: () => Promise<unknown>) {
    setHeadroomBusy(label)
    setHeadroomLogs([])
    try {
      const result = await run()
      const state = (result as { state?: HeadroomState }).state
      if (state) setHeadroom(normalizeHeadroomState(state))
    } catch (err) {
      const payload = (err as Error & { payload?: { state?: HeadroomState } }).payload
      if (payload?.state) setHeadroom(normalizeHeadroomState(payload.state))
    } finally {
      setHeadroomBusy(null)
      void refreshHeadroom()
    }
  }

  const globalCatalog = useMemo<CatalogPlugin[]>(() => [
    {
      id: 'headroom-ai',
      title: 'Headroom AI',
      scope: 'global' as const,
      icon: PlugZap,
      description: t('plugins.catalog.headroom.description'),
      installed: headroom.installed,
      status: headroom.lastIssue
        ? 'attention'
        : headroom.installed
          ? (headroom.activeProviders.codex || headroom.activeProviders.claude
              ? (headroom.installSource === 'system' ? 'external-active' : 'active')
              : (headroom.installSource === 'system' ? 'external' : 'installed'))
          : 'available',
      statusLabel: headroom.lastIssue
        ? t('plugins.status.attention')
        : headroom.installed
          ? (headroom.activeProviders.codex || headroom.activeProviders.claude
              ? (headroom.installSource === 'system' ? t('plugins.status.externalActive') : t('plugins.status.active'))
              : (headroom.installSource === 'system' ? t('plugins.status.external') : t('plugins.status.installed')))
          : t('plugins.status.available'),
      actionKind: headroom.lastIssue ? 'review' : headroom.installed ? 'manage' : 'install',
      actionLabel: headroom.lastIssue ? t('plugins.actions.review') : headroom.installed ? t('plugins.actions.manage') : t('plugins.actions.install'),
      busy: headroomBusy === 'install',
      action: () => {
        if (headroom.lastIssue || headroom.installed) {
          setHeadroomOpen(true)
          return
        }
        void headroomAction('install', () =>
          fetch(`${API_ORIGIN}/api/global-plugins/headroom/install`, { method: 'POST' }).then((r) => readJson(r)),
        )
      },
    },
    ...(tapflow.status ? [tapflowCard(tapflow.status, t, () => setTapflowOpen(true))] : []),
  ], [headroom, headroomBusy, t, tapflow.status])

  const projectCatalog = useMemo<CatalogPlugin[]>(() => [
    {
      id: 'jira',
      title: 'Jira',
      scope: 'project' as const,
      icon: FolderKanban,
      description: t('plugins.catalog.jira.description'),
      installed: projectSummary.jira > 0,
      status: projectSummary.jira > 0 ? 'configured' : 'available',
      statusLabel: projectSummary.jira > 0
        ? t('plugins.status.configuredCount', { count: projectSummary.jira })
        : t('plugins.status.available'),
      actionKind: projectSummary.jira > 0 ? 'manage' : 'install',
      actionLabel: projectSummary.jira > 0 ? t('plugins.actions.manage') : t('plugins.actions.install'),
      action: () => setProjectWizard('jira'),
    },
    {
      id: 'serena',
      title: 'Serena',
      scope: 'project' as const,
      icon: TerminalSquare,
      description: t('plugins.catalog.serena.description'),
      installed: projectSummary.serena > 0,
      status: projectSummary.serena > 0 ? 'installed' : 'available',
      statusLabel: projectSummary.serena > 0
        ? t('plugins.status.installedCount', { count: projectSummary.serena })
        : t('plugins.status.available'),
      actionKind: projectSummary.serena > 0 ? 'manage' : 'install',
      actionLabel: projectSummary.serena > 0 ? t('plugins.actions.manage') : t('plugins.actions.install'),
      action: () => setProjectWizard('serena'),
    },
  ], [projectSummary, t])

  const normalizedQuery = query.trim().toLowerCase()
  const matchesCatalog = (p: CatalogPlugin) => {
    const haystack = `${p.title} ${p.description} ${p.statusLabel} ${t(`plugins.scope.${p.scope}`)}`.toLowerCase()
    return haystack.includes(normalizedQuery)
  }
  const catalog = [...globalCatalog, ...projectCatalog]
  const filteredCatalog = catalog.filter((p) => {
    if (scope !== 'all' && p.scope !== scope) return false
    return matchesCatalog(p)
  })
  const installedGlobalCatalog = filteredCatalog.filter((p) => p.scope === 'global' && p.installed)
  const installedProjectCatalog = filteredCatalog.filter((p) => p.scope === 'project' && p.installed)
  const availableGlobalCatalog = filteredCatalog.filter((p) => p.scope === 'global' && !p.installed)
  const availableProjectCatalog = filteredCatalog.filter((p) => p.scope === 'project' && !p.installed)
  const hasInstalledMatches = installedGlobalCatalog.length > 0 || installedProjectCatalog.length > 0
  const hasAvailableMatches = availableGlobalCatalog.length > 0 || availableProjectCatalog.length > 0

  const tapflowInstalled = Boolean(tapflow.status && tapflow.status.phase !== 'not-installed' && tapflow.status.phase !== 'unsupported' && tapflow.status.phase !== 'installing')
  const installedCount = [
    headroom.installed,
    tapflowInstalled,
    projectSummary.jira > 0,
    projectSummary.serena > 0,
  ].filter(Boolean).length
  // A plugin with an open issue is counted as needing attention, not as ready.
  const attentionCount = (headroom.installed && headroom.lastIssue ? 1 : 0) + (tapflowInstalled && tapflow.status?.issue ? 1 : 0)
  const readyCount = Math.max(0, installedCount - attentionCount)

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="border-b border-border px-4 pb-4 pt-6">
        <PageHeader
          titleHidden={inDialog}
          title={t('plugins.page.title')}
          description={t('plugins.page.subtitle')}
          actions={<>
          {!isPluginWindowRoute() && <button type="button" onClick={() => void openPluginWindow().then(() => onWindowOpened?.()).catch((error: unknown) => notifyError(t('plugins.page.openWindowFailed'), { detail: error instanceof Error ? error.message : undefined }))} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />{t('plugins.page.openWindow')}
          </button>}
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs">
            <ShieldCheck className="h-3.5 w-3.5 text-accent-success" />
            <span className="text-muted-foreground">{t('plugins.page.readyCount', { count: readyCount })}</span>
          </div>
          {attentionCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs" data-testid="plugins-attention-count">
              <AlertTriangle className="h-3.5 w-3.5 text-accent-warning" aria-hidden />
              <span className="text-muted-foreground">{t('plugins.page.attentionCount', { count: attentionCount })}</span>
            </div>
          )}
          </>}
        />

        <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('plugins.search.placeholder')}
              aria-label={t('plugins.search.placeholder')}
              className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <div
            role="radiogroup"
            aria-label={t('plugins.filters.label')}
            className="inline-flex h-9 rounded-lg border border-border bg-card p-1"
            onKeyDown={(e) => {
              const order: ScopeFilter[] = ['all', 'global', 'project']
              const idx = order.indexOf(scope)
              const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
              if (!delta) return
              e.preventDefault()
              const next = order[(idx + delta + order.length) % order.length]
              setScope(next)
              document.getElementById(`plugins-scope-${next}`)?.focus()
            }}
          >
            {(['all', 'global', 'project'] as ScopeFilter[]).map((value) => (
              <button
                key={value}
                id={`plugins-scope-${value}`}
                type="button"
                role="radio"
                aria-checked={scope === value}
                tabIndex={scope === value ? 0 : -1}
                onClick={() => setScope(value)}
                className={cn(
                  'rounded-md px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  scope === value ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t(`plugins.filters.${value}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 py-5">
        <section className="mb-6">
          <h2 className="mb-3 flex items-center gap-2 text-strong">
            <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            {t('plugins.sections.installed')}
          </h2>
          {hasInstalledMatches ? (
            <PluginSectionGroups
              globalPlugins={installedGlobalCatalog}
              projectPlugins={installedProjectCatalog}
            />
          ) : (
            <PluginEmptyState text={normalizedQuery ? t('plugins.empty.installedSearch') : t('plugins.empty.installed')} />
          )}
        </section>

        <section>
          <h2 className="mb-3 flex items-center gap-2 text-strong">
            <Puzzle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            {t('plugins.sections.available')}
          </h2>

          {hasAvailableMatches ? (
            <PluginSectionGroups
              globalPlugins={availableGlobalCatalog}
              projectPlugins={availableProjectCatalog}
            />
          ) : (
            <PluginEmptyState text={normalizedQuery ? t('plugins.empty.availableSearch') : t('plugins.empty.allInstalled')} />
          )}
        </section>
      </div>

      <Dialog open={headroomOpen} onOpenChange={setHeadroomOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t('plugins.headroom.title')}</DialogTitle>
            <DialogDescription>
              {t('plugins.headroom.dialogDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="overflow-x-hidden">
          <HeadroomPanel
            state={headroom}
            loading={loadingHeadroom}
            busy={headroomBusy}
            logs={headroomLogs}
            onInstall={() => headroomAction('install', () =>
              fetch(`${API_ORIGIN}/api/global-plugins/headroom/install`, { method: 'POST' }).then((r) => readJson(r)),
            )}
            onToggleProvider={(provider, active) => headroomAction(`${active ? 'deactivate' : 'activate'}-${provider}`, () =>
              fetch(`${API_ORIGIN}/api/global-plugins/headroom/${active ? 'deactivate' : 'activate'}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ provider }),
              }).then((r) => readJson(r)),
            )}
            onDeactivateAll={() => headroomAction('deactivate-all', async () => {
              let result: unknown = { state: headroom }
              for (const provider of (['codex', 'claude'] as Provider[])) {
                if (!headroom.activeProviders[provider]) continue
                result = await fetch(`${API_ORIGIN}/api/global-plugins/headroom/deactivate`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ provider }),
                }).then((r) => readJson(r))
              }
              return result
            })}
            onUninstall={() => headroomAction('uninstall', () =>
              fetch(`${API_ORIGIN}/api/global-plugins/headroom/uninstall`, { method: 'POST' }).then((r) => readJson(r)),
            )}
            onSetPort={(port) => headroomAction('port', () =>
              fetch(`${API_ORIGIN}/api/global-plugins/headroom/port`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ port }),
              }).then((r) => readJson(r)),
            )}
            onOpenDiagnostics={() => setDiagnosticsOpen(true)}
          />
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog open={tapflowOpen} onOpenChange={setTapflowOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t('plugins.tapflow.title')}</DialogTitle>
            <DialogDescription>{t('plugins.tapflow.dialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="overflow-x-hidden">
            <TapflowPanel tapflow={tapflow} />
          </DialogBody>
        </DialogContent>
      </Dialog>

      <ProjectPluginWizard
        plugin={projectWizard}
        projects={projects}
        onClose={() => setProjectWizard(null)}
      />
      <DiagnosticsDialog open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
    </div>
  )
}

function PluginSectionGroups({
  globalPlugins,
  projectPlugins,
}: {
  globalPlugins: CatalogPlugin[]
  projectPlugins: CatalogPlugin[]
}) {
  const { t } = useTranslation('integrations')
  const showBoth = globalPlugins.length > 0 && projectPlugins.length > 0

  return (
    <div className={cn('grid grid-cols-1 gap-4', showBoth && 'xl:grid-cols-2')}>
      {globalPlugins.length > 0 && (
        <section>
          <PluginGroupHeader
            title={t('plugins.groups.global.title')}
            detail={t('plugins.groups.global.detail')}
            scope="global"
          />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,320px))] justify-start gap-3">
            {globalPlugins.map((plugin) => (
              <PluginCard key={plugin.id} plugin={plugin} />
            ))}
          </div>
        </section>
      )}

      {projectPlugins.length > 0 && (
        <section>
          <PluginGroupHeader
            title={t('plugins.groups.project.title')}
            detail={t('plugins.groups.project.detail')}
            scope="project"
          />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,320px))] justify-start gap-3">
            {projectPlugins.map((plugin) => (
              <PluginCard key={plugin.id} plugin={plugin} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function PluginEmptyState({ text }: { text: string }) {
  return (
    <EmptyState title={text} className="max-w-[320px] py-5 bg-card/35" />
  )
}

function PluginGroupHeader({
  title,
  detail,
  scope,
}: {
  title: string
  detail: string
  scope: 'global' | 'project'
}) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <div className={cn(
        'h-px flex-1',
        scope === 'global' ? 'bg-accent-primary/30' : 'bg-accent-info/30',
      )} />
      <div className="flex items-center gap-2 rounded-md border border-border bg-card/70 px-2 py-1">
        <span className="text-label">{title}</span>
        <span className="hidden text-xs text-muted-foreground sm:inline">{detail}</span>
      </div>
      <div className={cn(
        'h-px flex-1',
        scope === 'global' ? 'bg-accent-primary/30' : 'bg-accent-info/30',
      )} />
    </div>
  )
}

/** Busy label per card action (the old single "Installing" read wrong for configure/review). */
const BUSY_LABEL_KEY: Record<CatalogPlugin['actionKind'], string> = {
  install: 'plugins.actions.installBusy',
  manage: 'plugins.actions.configureBusy',
  review: 'plugins.actions.reviewBusy',
}

function PluginCard({ plugin }: { plugin: CatalogPlugin }) {
  const { t } = useTranslation('integrations')
  const Icon = plugin.icon
  const isGlobal = plugin.scope === 'global'
  const isAttention = plugin.status === 'attention'
  const ActionIcon = plugin.busy
    ? Loader2
    : plugin.actionKind === 'install'
      ? Download
      : plugin.actionKind === 'review'
        ? AlertTriangle
        : Settings2
  const statusClassName = cn(
    'inline-flex h-5 shrink-0 items-center rounded border px-1.5 text-caption leading-none',
    isAttention
      ? 'border-accent-warning/30 bg-accent-warning/10 text-accent-warning'
      : plugin.installed
        ? 'border-accent-success/25 bg-accent-success/10 text-accent-success'
        : 'border-border bg-muted text-muted-foreground',
  )

  return (
    <article className="grid h-[88px] w-full grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-card/70 px-3 transition-colors hover:border-accent-primary/35 hover:bg-card">
      <div className={cn(
        'grid h-[38px] w-[38px] shrink-0 place-items-center rounded-lg border',
        isGlobal
          ? 'border-accent-primary/25 bg-accent-primary/10 text-accent-primary'
          : 'border-accent-info/25 bg-accent-info/10 text-accent-info',
      )}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <h3 className="truncate text-strong leading-5">{plugin.title}</h3>
        <p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">{plugin.description}</p>
        <div className="mt-1.5 flex items-center gap-1.5">
          <span data-chip="" className={statusClassName}>{plugin.statusLabel}</span>
        </div>
      </div>
      <button
        type="button"
        disabled={plugin.busy}
        onClick={plugin.action}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-label transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <ActionIcon className={cn('h-3.5 w-3.5', plugin.busy && 'motion-safe:animate-spin')} aria-hidden />
        {plugin.busy ? t(BUSY_LABEL_KEY[plugin.actionKind]) : plugin.actionLabel}
      </button>
    </article>
  )
}

function HeadroomPanel({
  state,
  loading,
  busy,
  logs,
  onInstall,
  onToggleProvider,
  onDeactivateAll,
  onUninstall,
  onSetPort,
  onOpenDiagnostics,
}: {
  state: HeadroomState
  loading: boolean
  busy: string | null
  logs: string[]
  onInstall: () => void
  onToggleProvider: (provider: Provider, active: boolean) => void
  onDeactivateAll: () => void
  onUninstall: () => void
  onSetPort: (port: number) => void
  onOpenDiagnostics: () => void
}) {
  const { t } = useTranslation('integrations')
  const [portDraft, setPortDraft] = useState(String(state.port))
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  useEffect(() => setPortDraft(String(state.port)), [state.port])
  useEffect(() => {
    if (!state.installed) setConfirmUninstall(false)
  }, [state.installed])
  const activeAny = state.activeProviders.codex || state.activeProviders.claude
  const externalInstall = state.installSource === 'system'

  return (
    <aside className="w-full min-w-0 overflow-hidden rounded-lg border border-border bg-card/80 p-4">
      <div className="mb-4 flex items-start gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-lg border border-accent-primary/25 bg-accent-primary/10 text-accent-primary">
          <PlugZap className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-strong">{t('plugins.headroom.title')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t('plugins.headroom.panelDescription')}
          </p>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2 text-xs">
        <Metric
          label={t('plugins.headroom.metrics.install')}
          value={loading ? t('plugins.headroom.metrics.checking') : state.installed ? t('plugins.headroom.metrics.ready') : t('plugins.headroom.metrics.missing')}
          good={state.installed}
        />
        <Metric
          label={t('plugins.headroom.metrics.source')}
          value={state.installSource === 'system' ? t('plugins.headroom.metrics.system') : state.installSource === 'managed' ? t('plugins.headroom.metrics.specrails') : t('plugins.headroom.metrics.none')}
          good={state.installed}
        />
        <Metric
          label={t('plugins.headroom.metrics.proxy')}
          value={state.proxyRunning ? `:${state.port}` : activeAny ? t('plugins.headroom.metrics.starting') : t('plugins.headroom.metrics.off')}
          good={state.proxyRunning || !activeAny}
        />
      </div>

      {state.lastIssue && <IssueBox issue={state.lastIssue} />}

      {!state.installed ? (
        <button
          type="button"
          disabled={!!busy}
          onClick={onInstall}
          className="mb-3 flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 text-label text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          {busy === 'install' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {t('plugins.headroom.actions.installWithUv')}
        </button>
      ) : (
        <div className="mb-4 space-y-2">
          <ProviderToggle
            provider="codex"
            active={state.activeProviders.codex}
            available={state.availableProviders.codex}
            detectedRoute={state.detectedRoutes.codex}
            busy={busy === 'activate-codex' || busy === 'deactivate-codex'}
            onClick={() => onToggleProvider('codex', state.activeProviders.codex)}
          />
          <ProviderToggle
            provider="claude"
            active={state.activeProviders.claude}
            available={state.availableProviders.claude}
            detectedRoute={state.detectedRoutes.claude}
            busy={busy === 'activate-claude' || busy === 'deactivate-claude'}
            onClick={() => onToggleProvider('claude', state.activeProviders.claude)}
          />
          {activeAny && (
            <button
              type="button"
              disabled={!!busy}
              onClick={onDeactivateAll}
              className="flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-border bg-background/45 text-xs hover:bg-muted/50 disabled:opacity-50"
            >
              {busy === 'deactivate-all' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
              {t('plugins.headroom.actions.disableAllRoutes')}
            </button>
          )}
        </div>
      )}

      {state.installed && <HeadroomMetricsPanel state={state} />}

      <div className="mb-4 rounded-lg border border-border bg-background/45 p-3">
        <label className="mb-1 block text-label text-muted-foreground">{t('plugins.headroom.port.label')}</label>
        <div className="flex gap-2">
          <input
            value={portDraft}
            onChange={(e) => setPortDraft(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
          />
          <button
            type="button"
            disabled={!!busy || Number(portDraft) === state.port}
            onClick={() => onSetPort(Number(portDraft))}
            className="rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50"
          >
            {t('plugins.headroom.port.apply')}
          </button>
        </div>
      </div>

      {logs.length > 0 && (
        <pre className="mb-3 max-h-32 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-lg border border-border bg-background/60 p-2 text-xs text-muted-foreground">
          {logs.join('\n')}
        </pre>
      )}

      <button
        type="button"
        onClick={onOpenDiagnostics}
        className="mb-2 flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-border text-xs hover:bg-muted/50"
      >
        <Wrench className="h-3.5 w-3.5" />
        {t('plugins.headroom.actions.viewDiagnostics')}
      </button>

      {state.installed && (
        <div className="rounded-lg border border-destructive/25 bg-destructive/5 p-3">
          {!confirmUninstall ? (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setConfirmUninstall(true)}
              className="flex h-8 w-full items-center justify-center gap-2 rounded-md text-label text-destructive hover:bg-destructive/10 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {externalInstall ? t('plugins.headroom.actions.detachHeadroom') : t('plugins.headroom.actions.uninstallHeadroom')}
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {externalInstall
                  ? t('plugins.headroom.confirmDetach')
                  : t('plugins.headroom.confirmUninstall')}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => setConfirmUninstall(false)}
                  className="h-8 rounded-md border border-border text-xs hover:bg-muted/50 disabled:opacity-50"
                >
                  {t('plugins.actions.cancel')}
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={onUninstall}
                  className="flex h-8 items-center justify-center gap-2 rounded-md bg-destructive px-2 text-label text-destructive-foreground disabled:opacity-50"
                >
                  {busy === 'uninstall' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  {externalInstall ? t('plugins.headroom.actions.detach') : t('plugins.headroom.actions.uninstall')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  )
}

function Metric({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-background/45 p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 font-medium', good ? 'text-foreground' : 'text-accent-warning')}>{value}</div>
    </div>
  )
}

function IssueBox({ issue }: { issue: HeadroomIssue }) {
  const { t } = useTranslation('integrations')
  const issueKey = `plugins.headroom.issues.${issue.code}`
  const title = t(`${issueKey}.title`, { defaultValue: issue.title })
  const guidance = t(`${issueKey}.guidance`, { defaultValue: issue.guidance })

  return (
    <div className="mb-3 rounded-lg border border-accent-warning/35 bg-accent-warning/10 p-3">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-warning" />
        <div className="min-w-0">
          <div className="text-label">{title}</div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{guidance}</p>
          <div className="mt-1 text-xs text-muted-foreground">{t('plugins.headroom.issueCode', { code: issue.code })}</div>
        </div>
      </div>
    </div>
  )
}

function HeadroomMetricsPanel({ state }: { state: HeadroomState }) {
  const { t, i18n } = useTranslation('integrations')
  const metrics = state.metrics
  const outputMeasured = metrics.outputSavingsAvailable
  const providerMetrics = (['codex', 'claude'] as Provider[]).map((provider) => ({
    provider,
    metric: metrics.providers[provider],
  }))
  const tokenLabel = t('plugins.headroom.savings.tokens')
  const totals = providerMetrics.reduce((sum, { metric }) => ({
    inputTokens: sum.inputTokens + metric.inputTokens,
    inputTokensSaved: sum.inputTokensSaved + metric.inputTokensSaved,
    outputTokens: sum.outputTokens + metric.outputTokens,
    outputTokensSaved: sum.outputTokensSaved + metric.outputTokensSaved,
  }), {
    inputTokens: 0,
    inputTokensSaved: 0,
    outputTokens: 0,
    outputTokensSaved: 0,
  })
  const hasInputSavings = providerMetrics.some(({ metric }) => metric.inputTokensSaved > 0)
  const hasActiveProvider = providerMetrics.some(({ metric }) => metric.active)
  const statusLabel = outputMeasured
    ? t('plugins.headroom.savings.statusInputOutput')
    : hasInputSavings
      ? t('plugins.headroom.savings.statusInputOnly')
      : hasActiveProvider
        ? t('plugins.headroom.savings.statusRouting')
        : t('plugins.headroom.savings.statusInactive')
  const statusEmphasis = outputMeasured || hasInputSavings
  return (
    <div className="mb-4 rounded-lg border border-border bg-background/45 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <BarChart3 className="h-3.5 w-3.5 text-accent-primary" />
          <div className="truncate text-label">{t('plugins.headroom.savings.title')}</div>
        </div>
        <span data-chip="" className={cn(
          'inline-flex h-5 shrink-0 items-center rounded border px-1.5 text-caption',
          statusEmphasis
            ? 'border-accent-success/25 bg-accent-success/10 text-accent-success'
            : hasActiveProvider
              ? 'border-accent-primary/25 bg-accent-primary/10 text-accent-primary'
            : 'border-border bg-muted text-muted-foreground',
        )}>
          {statusLabel}
        </span>
      </div>

      <div className="mb-2 rounded-md bg-muted/35 px-2.5 py-2">
        <div className="mb-1.5 text-label text-muted-foreground">{t('plugins.headroom.savings.totals')}</div>
        <div className="grid grid-cols-2 gap-3">
          <TokenStatsColumn
            label={t('plugins.headroom.savings.input')}
            processed={totals.inputTokens > 0 ? formatTokenCount(totals.inputTokens, i18n.language, tokenLabel) : t('plugins.headroom.savings.noData')}
            saved={formatTokenCount(totals.inputTokensSaved, i18n.language, tokenLabel)}
          />
          <TokenStatsColumn
            align="right"
            label={t('plugins.headroom.savings.output')}
            processed={totals.outputTokens > 0 ? formatTokenCount(totals.outputTokens, i18n.language, tokenLabel) : t('plugins.headroom.savings.noData')}
            saved={outputMeasured ? formatTokenCount(totals.outputTokensSaved, i18n.language, tokenLabel) : t('plugins.headroom.savings.noData')}
          />
        </div>
      </div>

      <div className="grid gap-2">
        {providerMetrics.map(({ provider, metric }) => (
          <ProviderMetricRow
            key={provider}
            metric={metric}
            outputAvailable={metrics.outputSavingsAvailable}
          />
        ))}
      </div>

      <div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted-foreground">
        {metrics.updatedAt
          ? t('plugins.headroom.savings.updatedLive')
          : t('plugins.headroom.savings.baselineSamples', { count: state.learning.baselineSamples })}
      </div>
    </div>
  )
}

function TokenStatsColumn({
  label,
  processed,
  saved,
  detail,
  align = 'left',
}: {
  label: string
  processed: string
  saved: string
  detail?: string
  align?: 'left' | 'right'
}) {
  const { t } = useTranslation('integrations')
  return (
    <div className={cn('min-w-0', align === 'right' && 'text-right')}>
      <div className="text-label text-muted-foreground">{label}</div>
      <div className="mt-1 space-y-0.5 text-xs">
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">{t('plugins.headroom.savings.processed')}</span>
          <span className="truncate font-semibold tabular-nums text-foreground">{processed}</span>
        </div>
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">{t('plugins.headroom.savings.saved')}</span>
          <span className="truncate font-semibold tabular-nums text-foreground">{saved}</span>
        </div>
      </div>
      {detail && <div className="mt-1 truncate text-xs text-muted-foreground">{detail}</div>}
    </div>
  )
}

function ProviderMetricRow({
  metric,
  outputAvailable,
}: {
  metric: HeadroomProviderMetric
  outputAvailable: boolean
}) {
  const { t, i18n } = useTranslation('integrations')
  const unavailable = !metric.available
  const muted = unavailable || !metric.active
  const tokenLabel = t('plugins.headroom.savings.tokens')
  const inputProcessed = metric.inputTokens > 0
    ? formatTokenCount(metric.inputTokens, i18n.language, tokenLabel)
    : t('plugins.headroom.savings.noData')
  const inputSaved = formatTokenCount(metric.inputTokensSaved, i18n.language, tokenLabel)
  const outputProcessed = metric.outputTokens > 0
    ? formatTokenCount(metric.outputTokens, i18n.language, tokenLabel)
    : t('plugins.headroom.savings.noData')
  const outputSaved = outputAvailable
    ? formatTokenCount(metric.outputTokensSaved, i18n.language, tokenLabel)
    : (metric.active ? t('plugins.headroom.savings.noData') : t('plugins.headroom.savings.off'))
  const detail = metric.requests > 0
    ? t('plugins.headroom.savings.requestCount', { count: formatCompactNumber(metric.requests, i18n.language) })
    : unavailable
      ? t('plugins.headroom.provider.noProjectUsesProvider')
      : metric.active
        ? t('plugins.headroom.savings.inputSavingsActive')
        : t('plugins.headroom.savings.routeDisabled')

  return (
    <div className={cn(
      'rounded-md border border-border bg-card/45 px-2.5 py-2',
      muted && 'opacity-70',
    )}>
      <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-label">{metric.label}</span>
          {metric.detectedRoute && (
            <span data-chip="" className="inline-flex h-5 items-center rounded bg-accent-primary/10 px-1.5 text-caption font-medium text-accent-primary">
              {t('plugins.headroom.savings.detected')}
            </span>
          )}
      </div>
      <div className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</div>

      <div className="mt-2 grid grid-cols-2 gap-3">
        <TokenStatsColumn
          label={t('plugins.headroom.savings.input')}
          processed={inputProcessed}
          saved={inputSaved}
        />
        <TokenStatsColumn
          align="right"
          label={t('plugins.headroom.savings.output')}
          processed={outputProcessed}
          saved={outputSaved}
        />
      </div>
    </div>
  )
}

function ProviderToggle({
  provider,
  active,
  available,
  detectedRoute,
  busy,
  onClick,
}: {
  provider: Provider
  active: boolean
  available: boolean
  detectedRoute: boolean
  busy: boolean
  onClick: () => void
}) {
  const { t } = useTranslation('integrations')
  const statusText = !available
    ? t('plugins.headroom.provider.noProjectUsesProvider')
    : active
      ? t('plugins.headroom.provider.routedThroughHeadroom')
      : detectedRoute
        ? t('plugins.headroom.provider.detectedExternalRoute')
        : t('plugins.headroom.provider.notRouted')

  const labelId = `headroom-provider-${provider}-label`
  const statusId = `headroom-provider-${provider}-status`

  return (
    <div
      className={cn(
        'flex w-full items-center gap-3 rounded-lg border border-border bg-background/45 p-3 text-left',
        (busy || !available) && 'opacity-50',
      )}
    >
      <div className={cn('grid h-8 w-8 place-items-center rounded-md', active ? 'bg-accent-success/15 text-accent-success' : 'bg-muted text-muted-foreground')}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe2 className="h-3.5 w-3.5" />}
      </div>
      <div className="min-w-0 flex-1">
        <div id={labelId} className="text-label capitalize">{provider}</div>
        <div id={statusId} className="text-xs text-muted-foreground">
          {statusText}
        </div>
      </div>
      <Switch
        checked={active}
        onCheckedChange={() => onClick()}
        disabled={busy || !available}
        aria-labelledby={labelId}
        aria-describedby={statusId}
        onClassName="bg-accent-success"
        className="disabled:opacity-100"
      />
    </div>
  )
}

function ProjectPluginWizard({
  plugin,
  projects,
  onClose,
}: {
  plugin: 'jira' | 'serena' | null
  projects: DesktopProject[]
  onClose: () => void
}) {
  const { t } = useTranslation('integrations')
  const [projectId, setProjectId] = useState('')
  useEffect(() => setProjectId(''), [plugin])
  const selected = projects.find((p) => p.id === projectId) ?? null

  return (
    <Dialog open={!!plugin} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="workspace">
        <DialogHeader>
          <DialogTitle>{plugin === 'jira' ? t('plugins.projectWizard.configureJira') : t('plugins.projectWizard.installSerena')}</DialogTitle>
          <DialogDescription>
            {t('plugins.projectWizard.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="overflow-x-hidden">
        <div className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
          <div className="rounded-lg border border-border bg-card/70 p-3">
            <div className="mb-2 text-label text-muted-foreground">{t('plugins.projectWizard.chooseProject')}</div>
            <div className="max-h-[52vh] space-y-1 overflow-auto">
              {projects.map((project) => {
                const disabled = plugin === 'serena' &&
                  !projectProviders(project).some((provider) => SERENA_PROVIDERS.has(provider))
                return (
                  <button
                    key={project.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setProjectId(project.id)}
                    className={cn(
                      'w-full rounded-md px-2 py-2 text-left transition-colors',
                      project.id === projectId ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/45 hover:text-foreground',
                      disabled && 'cursor-not-allowed opacity-45',
                    )}
                  >
                    <div className="truncate text-label">{project.name}</div>
                    <div className="truncate text-xs">
                      {disabled
                        ? t('plugins.projectWizard.requiresSupportedProvider')
                        : project.path}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="min-h-[360px] rounded-lg border border-border bg-card/70 p-4">
            {!selected ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {t('plugins.projectWizard.selectProjectToContinue')}
              </div>
            ) : plugin === 'jira' ? (
              <ProjectJiraPanel project={selected} onDone={onClose} />
            ) : (
              <SerenaInstall project={selected} onDone={onClose} />
            )}
          </div>
        </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function ProjectJiraPanel({ project, onDone }: { project: DesktopProject; onDone: () => void }) {
  const { t } = useTranslation('integrations')
  const apiBase = projectApi(project.id)
  const [state, setState] = useState<ConnectionState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetch(`${apiBase}/jira/connection`).then((r) => readJson<ConnectionState>(r))
      setState(data)
    } catch (err) {
      setState({ connected: false })
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [apiBase])

  useEffect(() => {
    void refresh()
  }, [refresh])

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <RailTrack running className="w-16 shrink-0" />
        {t('plugins.jira.loading')}
      </div>
    )
  }

  if (state?.connected && state.connection) {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-strong">{t('plugins.jira.titleForProject', { name: project.name })}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('plugins.jira.configuredDescription')}
          </p>
        </div>
        <JiraConnectedCard
          state={state}
          apiBase={apiBase}
          onChanged={() => { void refresh() }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-strong">{t('plugins.jira.titleForProject', { name: project.name })}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {error
            ? t('plugins.jira.loadFailed', { message: error })
            : t('plugins.jira.notConfiguredDescription')}
        </p>
      </div>
      <JiraConnectWizard
        apiBase={apiBase}
        onConnected={() => { void refresh() }}
        onSkip={onDone}
      />
    </div>
  )
}

function SerenaInstall({ project, onDone }: { project: DesktopProject; onDone: () => void }) {
  const { t } = useTranslation('integrations')
  const compatibleProviders = useMemo(
    () => projectProviders(project).filter((provider) => SERENA_PROVIDERS.has(provider)),
    [project],
  )
  const preferredProvider = compatibleProviders.includes(project.provider)
    ? project.provider
    : compatibleProviders[0] ?? project.provider
  const [providerId, setProviderId] = useState(preferredProvider)
  const [plugin, setPlugin] = useState<ProjectPluginCard | null>(null)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refreshGeneration = useRef(0)

  useEffect(() => {
    setProviderId(preferredProvider)
    setPlugin(null)
    setPreview(null)
  }, [project.id, preferredProvider])

  const refresh = useCallback(async () => {
    const generation = ++refreshGeneration.current
    setError(null)
    try {
      const query = `?provider=${encodeURIComponent(providerId)}`
      const data = await fetch(`${projectApi(project.id)}/plugins${query}`).then((r) => readJson<{ plugins: ProjectPluginCard[] }>(r))
      if (generation !== refreshGeneration.current) return
      const serena = data.plugins.find((p) => p.name === 'serena') ?? null
      setPlugin(serena)
      setPreview(null)
      if (serena?.status === 'not-installed') {
        const p = await fetch(
          `${projectApi(project.id)}/plugins/serena/preview-install${query}`,
        ).then((r) => readJson<PreviewResult>(r))
        if (generation === refreshGeneration.current) setPreview(p)
      }
    } catch (err) {
      if (generation === refreshGeneration.current) {
        setError((err as Error).message)
      }
    }
  }, [project.id, providerId])

  useEffect(() => { void refresh() }, [refresh])

  async function install() {
    setBusy(true)
    setError(null)
    try {
      await fetch(`${projectApi(project.id)}/plugins/serena/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId }),
      }).then((r) => readJson(r))
      await refresh()
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const prereqsOk = (preview?.requirements ?? []).every((r) => r.installed && r.executable && r.meetsMinimum)
  const pluginStatusLabel = plugin
    ? t(`plugins.projectStatus.${plugin.status}`, { defaultValue: plugin.status })
    : ''
  const pluginDescription = plugin?.name === 'serena'
    ? t('plugins.catalog.serena.description')
    : plugin?.description

  if (!plugin && !error) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><RailTrack running className="w-16 shrink-0" /> {t('plugins.serena.loading')}</div>
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-strong">{t('plugins.serena.titleForProject', { name: project.name })}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('plugins.serena.description')}</p>
      </div>
      <label className="block space-y-1">
        <span className="text-label">
          {t('plugins.serena.provider')}
        </span>
        <select
          aria-label={t('plugins.serena.provider')}
          value={providerId}
          disabled={busy}
          onChange={(event) => {
            setPlugin(null)
            setPreview(null)
            setProviderId(event.target.value)
          }}
          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
        >
          {compatibleProviders.map((provider) => (
            <option key={provider} value={provider}>{providerLabel(provider)}</option>
          ))}
        </select>
      </label>
      {plugin && (
        <div className="rounded-lg border border-border bg-background/45 p-3">
          <div className="text-label">{t('plugins.serena.status', { status: pluginStatusLabel })}</div>
          {pluginDescription && <p className="mt-1 text-xs text-muted-foreground">{pluginDescription}</p>}
        </div>
      )}
      {preview && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 text-label">{t('plugins.serena.files')}</div>
            <ul className="space-y-1 text-xs font-mono">
              {preview.files.map((file) => (
                <li key={file.path} className={file.op === 'create' ? 'text-accent-success' : 'text-accent-info'}>
                  {file.op === 'create' ? '+ ' : '~ '}{file.path}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="mb-1 text-label">{t('plugins.serena.prerequisites')}</div>
            <ul className="space-y-1 text-xs">
              {preview.requirements.map((req) => {
                const ok = req.installed && req.executable && req.meetsMinimum
                return (
                  <li key={req.name} className="flex items-center gap-2">
                    {ok ? <CheckCircle2 className="h-3 w-3 text-accent-success" /> : <AlertTriangle className="h-3 w-3 text-accent-warning" />}
                    <span>{req.name}{req.minVersion ? ` >= ${req.minVersion}` : ''}</span>
                    {req.version && <span className="text-muted-foreground">({req.version})</span>}
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
      {error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md border border-border px-3 py-1.5 text-xs">{t('plugins.actions.cancel')}</button>
        <Button
          type="button"
          disabled={busy || plugin?.status !== 'not-installed' || !prereqsOk}
          onClick={install}
          className="gap-2"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {t('plugins.actions.install')}
        </Button>
      </div>
    </div>
  )
}

function DiagnosticsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation('integrations')
  const [data, setData] = useState<unknown>(null)
  useEffect(() => {
    if (!open) return
    void fetch(`${API_ORIGIN}/api/global-plugins/headroom/diagnostics`)
      .then((r) => readJson(r))
      .then(setData)
      .catch((err) => setData({ error: (err as Error).message }))
  }, [open])
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent size="wide">
        <DialogHeader icon={<Settings2 />}>
          <DialogTitle>{t('plugins.diagnostics.title')}</DialogTitle>
          <DialogDescription>
            {t('plugins.diagnostics.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <pre className="overflow-x-hidden whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 text-xs">
            {JSON.stringify(data, null, 2)}
          </pre>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
