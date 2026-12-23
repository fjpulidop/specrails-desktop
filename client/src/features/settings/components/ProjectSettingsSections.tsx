import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation, Trans } from 'react-i18next'
import { Plus, RefreshCw, X } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { openBudgetPanel } from '../../../lib/app-settings-events'
import { formatUsd } from '../../../lib/format-usd'
import { useDesktop } from '../../../hooks/useDesktop'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/card'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { Badge, type BadgeProps } from '../../../components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../components/ui/tooltip'
import { Skeleton } from '../../../components/ui/skeleton'
import { HelpHint } from '../../../components/HelpHint'

import { notifyError } from '../../../lib/notify-error'
// ─── Project settings sections ────────────────────────────────────────────────
// Self-contained cards (own fetch + save against the ACTIVE project's API base)
// rendered by the project settings modal in both modes.
// Extracted verbatim from SettingsPage — same endpoints, toasts and copy.

interface ProjectSettingsPayload {
  integrationBranch?: string
  worktreeEnvPassthrough?: string[]
}

/** Skeleton shown until a section's GET settles — fields never flash empty and
 *  a late response can never clobber what the user already typed. */
function SectionSkeleton() {
  return <Skeleton className="h-32 rounded-lg" data-testid="section-skeleton" />
}

/** Designated integration branch: the base parallel rails branch from and target
 *  their draft PRs at. Empty = auto-resolve to the repo default. Shows the
 *  resolved base so it is a certainty, not an implicit surprise. */
export function ProjectIntegrationBranchSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [configured, setConfigured] = useState('')
  const [resolved, setResolved] = useState<{ branch: string; source: string } | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [loaded, setLoaded] = useState(false)

  async function reload(cancelledRef?: { current: boolean }) {
    const r = await fetch(`${getApiBase()}/integration-branch`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null) as { configured?: string; branch?: string; source?: string } | null
    if (cancelledRef?.current) return
    if (r) {
      setConfigured(r.configured ?? '')
      if (r.branch) setResolved({ branch: r.branch, source: r.source ?? '' })
    }
  }

  useEffect(() => {
    if (!activeProjectId) return
    const cancelled = { current: false }
    setLoaded(false)
    reload(cancelled).finally(() => { if (!cancelled.current) setLoaded(true) })
    return () => { cancelled.current = true }
  }, [activeProjectId])

  if (!loaded) return <SectionSkeleton />

  async function save() {
    setIsSaving(true)
    try {
      const res = await fetch(`${getApiBase()}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrationBranch: configured.trim() }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }))
        throw new Error(body.error || 'Failed to save')
      }
      toast.success(t('integrationBranch.saved'))
      await reload()
    } catch (err) {
      notifyError(t('integrationBranch.saveFailed'), { detail: (err as Error).message, retry: () => void save() })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('integrationBranch.title')}</CardTitle>
        <CardDescription>{t('integrationBranch.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input
          value={configured}
          onChange={(e) => setConfigured(e.target.value)}
          placeholder={t('integrationBranch.placeholder')}
          data-testid="integration-branch-input"
        />
        {resolved && (
          <p className="text-xs text-muted-foreground" data-testid="integration-branch-resolved">
            <Trans
              ns="settings"
              i18nKey="integrationBranch.resolved"
              values={{ branch: resolved.branch }}
              components={{ mono: <span className="font-mono" /> }}
            />
          </p>
        )}
        <Button size="sm" onClick={save} disabled={isSaving} data-testid="integration-branch-save">
          {t('integrationBranch.save')}
        </Button>
      </CardContent>
    </Card>
  )
}

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const ENV_EXAMPLES = ['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'AWS_PROFILE']

function splitEnvDraft(value: string): string[] {
  return value
    .split(/[,\s]+/)
    .map((v) => v.trim())
    .filter(Boolean)
}

/** Value-free resolution status of one configured name (server/project-env.ts). */
type EnvResolutionStatus = 'inherited' | 'recovered' | 'not-defined' | 'probe-timeout' | 'probe-failed' | 'pending'

interface EnvNameStatus {
  name: string
  status: EnvResolutionStatus
  shell: string | null
  checkedAt: string | null
}

interface EnvStatusReport {
  loginShellRecovery: boolean
  timeoutMs: number
  checking: boolean
  names: EnvNameStatus[]
}

const ENV_STATUS_KEY: Record<EnvResolutionStatus, string> = {
  inherited: 'inherited',
  recovered: 'recovered',
  'not-defined': 'notDefined',
  'probe-timeout': 'probeTimeout',
  'probe-failed': 'probeFailed',
  pending: 'pending',
}

const ENV_STATUS_VARIANT: Record<EnvResolutionStatus, BadgeProps['variant']> = {
  inherited: 'success',
  recovered: 'success',
  'not-defined': 'warning',
  'probe-timeout': 'failed',
  'probe-failed': 'failed',
  pending: 'queued',
}

const isUnresolved = (status: EnvResolutionStatus) => status === 'not-defined' || status === 'probe-timeout' || status === 'probe-failed'

/** Status chip + localized explanation for one configured name. Never shows a value. */
function EnvStatusChip({ entry, report }: { entry: EnvNameStatus; report: EnvStatusReport }) {
  const { t } = useTranslation('settings')
  const key = ENV_STATUS_KEY[entry.status]
  const hint = envStatusHint(t, entry, report)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Badge
            variant={ENV_STATUS_VARIANT[entry.status]}
            className="font-normal"
            data-testid={`worktree-env-status-${entry.name}`}
            data-status={entry.status}
            aria-label={`${entry.name}: ${t(`worktreeEnv.status.${key}`)}`}
          >
            {t(`worktreeEnv.status.${key}`)}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs leading-relaxed">{hint}</TooltipContent>
    </Tooltip>
  )
}

function envStatusHint(t: ReturnType<typeof useTranslation>['t'], entry: EnvNameStatus, report: EnvStatusReport): string {
  const values = { name: entry.name, shell: entry.shell ?? t('worktreeEnv.hint.defaultShell'), seconds: Math.round(report.timeoutMs / 1000) }
  if (entry.status === 'not-defined' && !report.loginShellRecovery) return t('worktreeEnv.hint.notDefinedInherited', values)
  return t(`worktreeEnv.hint.${ENV_STATUS_KEY[entry.status]}`, values)
}

/** Project-level env passthrough names for rail jobs and isolated loop worktrees.
 *  Stores NAMES ONLY. Values are read from the server process env at spawn time;
 *  each saved name shows its value-free resolution status with a recheck action. */
export function ProjectWorktreeEnvSection() {
  const { t, i18n } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [names, setNames] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [report, setReport] = useState<EnvStatusReport | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [isRechecking, setIsRechecking] = useState(false)
  // Every status request carries a sequence number; a response is applied only
  // if it is still the latest request for the still-active project, so a slow
  // probe for a previous project (or an older recheck) never overwrites state.
  const statusSeq = useRef(0)
  const activeProjectRef = useRef(activeProjectId)
  activeProjectRef.current = activeProjectId

  async function loadStatus(method: 'GET' | 'POST') {
    const seq = ++statusSeq.current
    const projectId = activeProjectRef.current
    const path = method === 'POST' ? 'env-passthrough/recheck' : 'env-passthrough/status'
    try {
      const res = await fetch(`${getApiBase()}/${path}`, method === 'POST' ? { method: 'POST' } : undefined)
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json() as EnvStatusReport
      if (seq !== statusSeq.current || projectId !== activeProjectRef.current) return
      setReport(data && Array.isArray(data.names) ? data : null)
      setStatusError(false)
    } catch {
      if (seq !== statusSeq.current || projectId !== activeProjectRef.current) return
      setStatusError(true)
    }
  }

  useEffect(() => {
    if (!activeProjectId) return
    let cancelled = false
    setLoaded(false)
    setError('')
    setReport(null)
    setStatusError(false)
    setIsRechecking(false)
    fetch(`${getApiBase()}/settings`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ProjectSettingsPayload | null) => {
        if (!cancelled && data) setNames(Array.isArray(data.worktreeEnvPassthrough) ? data.worktreeEnvPassthrough : [])
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    void loadStatus('GET')
    return () => {
      cancelled = true
      statusSeq.current += 1
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadStatus reads refs only
  }, [activeProjectId])

  if (!loaded) return <SectionSkeleton />

  async function recheck() {
    setIsRechecking(true)
    const projectId = activeProjectRef.current
    try {
      await loadStatus('POST')
    } finally {
      if (projectId === activeProjectRef.current) setIsRechecking(false)
    }
  }

  const statusByName = new Map((report?.names ?? []).map((entry) => [entry.name, entry]))
  const unresolved = (report?.names ?? []).filter((entry) => names.includes(entry.name) && isUnresolved(entry.status))
  const lastChecked = (report?.names ?? [])
    .map((entry) => entry.checkedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .pop()

  function addNames(raw: string) {
    const entries = splitEnvDraft(raw)
    if (entries.length === 0) return
    const next = [...names]
    for (const entry of entries) {
      if (entry.includes('=')) {
        setError(t('worktreeEnv.noValues'))
        return
      }
      if (!ENV_NAME_RE.test(entry)) {
        setError(t('worktreeEnv.invalidName', { name: entry }))
        return
      }
      if (!next.includes(entry)) next.push(entry)
    }
    setNames(next)
    setDraft('')
    setError('')
  }

  async function save() {
    setIsSaving(true)
    try {
      const res = await fetch(`${getApiBase()}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worktreeEnvPassthrough: names }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }))
        throw new Error(body.error || 'Failed to save')
      }
      const data = await res.json() as { settings?: ProjectSettingsPayload }
      setNames(data.settings?.worktreeEnvPassthrough ?? names)
      toast.success(t('worktreeEnv.saved'))
      // Saved names are re-warmed on the server; refresh their statuses.
      void loadStatus('GET')
    } catch (err) {
      notifyError(t('worktreeEnv.saveFailed'), { detail: (err as Error).message, retry: () => void save() })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('worktreeEnv.title')}</CardTitle>
        <CardDescription>{t('worktreeEnv.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="worktree-env-name" className="text-label">
            {t('worktreeEnv.label')}
          </label>
          <div className="flex gap-2">
            <Input
              id="worktree-env-name"
              value={draft}
              onChange={(e) => { setDraft(e.target.value); setError('') }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addNames(draft)
                }
              }}
              placeholder={t('worktreeEnv.placeholder')}
              aria-invalid={Boolean(error)}
              data-testid="worktree-env-input"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-9 shrink-0"
              onClick={() => addNames(draft)}
              disabled={!draft.trim()}
              data-testid="worktree-env-add"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('worktreeEnv.add')}
            </Button>
          </div>
          {error ? (
            <p className="text-xs text-destructive" data-testid="worktree-env-error">{error}</p>
          ) : (
            <p className="text-xs text-muted-foreground">{t('worktreeEnv.helper')}</p>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {ENV_EXAMPLES.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => addNames(name)}
              className="rounded-md border border-border bg-muted/30 px-2 py-1 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {name}
            </button>
          ))}
        </div>

        {names.length > 0 ? (
          <TooltipProvider delayDuration={200}>
            <div className="flex flex-wrap gap-2" data-testid="worktree-env-list">
              {names.map((name) => {
                const entry = statusByName.get(name)
                return (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background py-1 pl-2 pr-1 font-mono text-xs"
                  >
                    {name}
                    {entry && report && <EnvStatusChip entry={entry} report={report} />}
                    <button
                      type="button"
                      onClick={() => setNames(names.filter((n) => n !== name))}
                      className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t('worktreeEnv.remove', { name })}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )
              })}
            </div>
          </TooltipProvider>
        ) : (
          <p className="rounded-md border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            {t('worktreeEnv.empty')}
          </p>
        )}

        {report && unresolved.length > 0 && (
          <ul
            className="space-y-1.5 rounded-md border px-3 py-2 text-xs leading-relaxed text-muted-foreground border-accent-warning/30 bg-accent-warning/5"
            data-testid="worktree-env-unresolved"
          >
            <li className="font-medium text-foreground">{t('worktreeEnv.unresolvedTitle')}</li>
            {unresolved.map((entry) => (
              <li key={entry.name}>
                <span className="font-mono text-foreground">{entry.name}</span>
                {' — '}
                {envStatusHint(t, entry, report)}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground" data-testid="worktree-env-status-meta" aria-live="polite">
            {statusError
              ? t('worktreeEnv.statusUnavailable')
              : isRechecking || report?.checking
                ? t('worktreeEnv.checking')
                : lastChecked
                  ? t('worktreeEnv.lastChecked', { time: new Date(lastChecked).toLocaleTimeString(i18n.language) })
                  : null}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => { void recheck() }}
              disabled={isRechecking || names.length === 0}
              data-testid="worktree-env-recheck"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRechecking ? 'animate-spin' : ''}`} />
              {isRechecking ? t('worktreeEnv.checking') : t('worktreeEnv.recheck')}
            </Button>
            <Button size="sm" onClick={save} disabled={isSaving} data-testid="worktree-env-save">
              {isSaving ? t('common:states.saving') : t('worktreeEnv.save')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/** The project's daily limit, read-only here (GET /budget): every limit is edited in Analytics. */
export function ProjectBudgetSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [dailyBudget, setDailyBudget] = useState('')
  const [onlyHere, setOnlyHere] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!activeProjectId) return
    let cancelled = false
    setLoaded(false)
    fetch(`${getApiBase()}/budget`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { dailyBudgetUsd?: number | null; onlyThisComputer?: true } | null) => {
        if (cancelled || !data) return
        setOnlyHere(data.onlyThisComputer === true)
        setDailyBudget(data.dailyBudgetUsd != null ? String(data.dailyBudgetUsd) : '')
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [activeProjectId])

  if (!loaded) return <SectionSkeleton />

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('budget.title')}</CardTitle>
        <CardDescription>{t('budget.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          <div>
            <div className="flex items-center gap-1">
              <label className="text-label">{t('budget.dailyLabel')}</label>
              <HelpHint topic="dailyBudget" />
            </div>
            <p className="text-xs text-muted-foreground">{t('budget.dailyHelper')}</p>
          </div>
          <p className="num text-body text-foreground" data-testid="project-daily-budget-summary">
            {dailyBudget === '' ? t('budget.dailyNone') : t('budget.dailyCurrent', { amount: formatUsd(Number(dailyBudget)) })}
          </p>
          {onlyHere && <p className="text-caption text-muted-foreground" data-testid="project-budget-only-here">{t('analytics:budget.onlyHere')}</p>}
          <p className="text-caption text-muted-foreground">{t('budgetMoved')}</p>
          <div className="flex justify-end">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={openBudgetPanel} data-testid="project-open-budget">
              {t('openBudget')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

const AUDIT_RETENTION_MAX_DAYS = 3650

/** Agent actions audit: how long the per-project log of what agents read,
 *  wrote, executed, called over MCP or fetched is kept (default 30 days). */
export function ProjectAgentAuditSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [days, setDays] = useState('30')
  const [isSaving, setIsSaving] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const touchedRef = useRef(false)

  useEffect(() => {
    if (!activeProjectId) return
    let cancelled = false
    setLoaded(false)
    touchedRef.current = false
    fetch(`${getApiBase()}/settings`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { agentAuditRetentionDays?: number } | null) => {
        if (cancelled || !data || touchedRef.current) return
        if (typeof data.agentAuditRetentionDays === 'number') setDays(String(data.agentAuditRetentionDays))
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [activeProjectId])

  if (!loaded) return <SectionSkeleton />

  async function save() {
    const parsed = Number(days.trim())
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > AUDIT_RETENTION_MAX_DAYS) {
      notifyError(t('agentAudit.invalidDays', { max: AUDIT_RETENTION_MAX_DAYS }))
      return
    }
    setIsSaving(true)
    try {
      const res = await fetch(`${getApiBase()}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentAuditRetentionDays: parsed }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }))
        throw new Error(body.error || 'Failed to save')
      }
      toast.success(t('agentAudit.saved', { count: parsed }))
    } catch (err) {
      notifyError(t('agentAudit.saveFailed'), { detail: (err as Error).message, retry: () => void save() })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('agentAudit.title')}</CardTitle>
        <CardDescription>{t('agentAudit.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('agentAudit.retentionLabel')}</span>
          <Input
            type="number"
            min={1}
            max={AUDIT_RETENTION_MAX_DAYS}
            step={1}
            value={days}
            onChange={(e) => { touchedRef.current = true; setDays(e.target.value) }}
            className="w-24"
            aria-label={t('agentAudit.retentionLabel')}
            data-testid="agent-audit-retention-input"
          />
          <span className="text-muted-foreground">{t('agentAudit.daysUnit')}</span>
        </label>
        <p className="text-xs text-muted-foreground">{t('agentAudit.caveat')}</p>
        <Button size="sm" onClick={save} disabled={isSaving} data-testid="agent-audit-retention-save">
          {t('agentAudit.save')}
        </Button>
      </CardContent>
    </Card>
  )
}
