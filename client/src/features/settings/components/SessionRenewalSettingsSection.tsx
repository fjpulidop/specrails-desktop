import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, RefreshCcw } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { API_ORIGIN } from '../../../lib/origin'
import { useDesktop } from '../../../hooks/useDesktop'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Input } from '../../../components/ui/input'
import { Skeleton } from '../../../components/ui/skeleton'
import { notifyError } from '../../../lib/notify-error'

// ─── Automatic session renewal (advanced, optional) ────────────────────────────
// Zero-config: an Intent session whose context passes 60% of the window (or
// 200k tokens) continues in a fresh session at the next plan-step boundary,
// from a handoff, in the same worktree; a paused Intent resumes from the
// handoff posted when it paused (`resumeWith`). These controls only tune it;
// the app value applies to every project unless a project overrides it.

export type SessionRenewalMode = 'off' | 'step-boundary'
export type SessionResumeWith = 'handoff' | 'history'
export interface SessionRenewalOverride { mode?: SessionRenewalMode; atPercent?: number; atTokens?: number; resumeWith?: SessionResumeWith }
export const SESSION_RENEWAL_DEFAULTS = { mode: 'step-boundary' as SessionRenewalMode, atPercent: 60, atTokens: 200_000, resumeWith: 'handoff' as SessionResumeWith }
const PERCENT = { min: 10, max: 95 }
const TOKENS_K = { min: 20, max: 2000 }
const INHERIT = '__inherit__'

/** The override with one key changed; `undefined` removes the key; an empty override is null. */
export function withRenewal(current: SessionRenewalOverride | null, patch: SessionRenewalOverride): SessionRenewalOverride | null {
  const next: SessionRenewalOverride = { ...(current ?? {}), ...patch }
  for (const key of Object.keys(next) as Array<keyof SessionRenewalOverride>) if (next[key] === undefined) delete next[key]
  return Object.keys(next).length ? next : null
}

function clampInt(value: string, min: number, max: number): number | null {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return null
  return Math.min(max, Math.max(min, parsed))
}

interface RenewalFieldsProps {
  value: SessionRenewalOverride | null
  /** The values the fields fall back to (the app's, or the defaults). */
  base: typeof SESSION_RENEWAL_DEFAULTS
  /** Project scope: the mode can follow the app. */
  inherit: boolean
  disabled: boolean
  onChange: (next: SessionRenewalOverride | null) => void
}

function RenewalFields({ value, base, inherit, disabled, onChange }: RenewalFieldsProps) {
  const { t } = useTranslation('settings')
  const mode = value?.mode ?? (inherit ? INHERIT : base.mode)
  const resumeWith = value?.resumeWith ?? (inherit ? INHERIT : base.resumeWith)
  const [percent, setPercent] = useState(String(value?.atPercent ?? base.atPercent))
  const [tokens, setTokens] = useState(String(Math.round((value?.atTokens ?? base.atTokens) / 1000)))
  useEffect(() => { setPercent(String(value?.atPercent ?? base.atPercent)) }, [value?.atPercent, base.atPercent])
  useEffect(() => { setTokens(String(Math.round((value?.atTokens ?? base.atTokens) / 1000))) }, [value?.atTokens, base.atTokens])

  const commitPercent = () => {
    const next = clampInt(percent, PERCENT.min, PERCENT.max)
    if (next === null) { setPercent(String(value?.atPercent ?? base.atPercent)); return }
    setPercent(String(next))
    if (next !== (value?.atPercent ?? base.atPercent)) onChange(withRenewal(value, { atPercent: next === base.atPercent && !inherit ? undefined : next }))
  }
  const commitTokens = () => {
    const next = clampInt(tokens, TOKENS_K.min, TOKENS_K.max)
    if (next === null) { setTokens(String(Math.round((value?.atTokens ?? base.atTokens) / 1000))); return }
    setTokens(String(next))
    const absolute = next * 1000
    if (absolute !== (value?.atTokens ?? base.atTokens)) onChange(withRenewal(value, { atTokens: absolute === base.atTokens && !inherit ? undefined : absolute }))
  }

  return (
    <div className="space-y-2" data-testid="session-renewal-fields">
      <Select
        value={mode}
        onValueChange={(next) => onChange(withRenewal(value, { mode: next === INHERIT ? undefined : next as SessionRenewalMode }))}
        disabled={disabled}
      >
        <SelectTrigger className="h-8 w-[320px] text-xs" aria-label={t('sessionRenewal.modeLabel')} data-testid="session-renewal-mode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {inherit && <SelectItem value={INHERIT} className="text-xs">{t('sessionRenewal.mode.inherit')}</SelectItem>}
          <SelectItem value="step-boundary" className="text-xs">{t('sessionRenewal.mode.stepBoundary')}</SelectItem>
          <SelectItem value="off" className="text-xs">{t('sessionRenewal.mode.off')}</SelectItem>
        </SelectContent>
      </Select>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span>{t('sessionRenewal.atPercent')}</span>
          <Input
            type="number" min={PERCENT.min} max={PERCENT.max} value={percent} disabled={disabled}
            onChange={(event) => setPercent(event.target.value)} onBlur={commitPercent}
            onKeyDown={(event) => { if (event.key === 'Enter') commitPercent() }}
            className="h-8 w-20 text-xs" data-testid="session-renewal-percent"
          />
          <span>%</span>
        </label>
        <label className="flex items-center gap-1.5">
          <span>{t('sessionRenewal.atTokens')}</span>
          <Input
            type="number" min={TOKENS_K.min} max={TOKENS_K.max} value={tokens} disabled={disabled}
            onChange={(event) => setTokens(event.target.value)} onBlur={commitTokens}
            onKeyDown={(event) => { if (event.key === 'Enter') commitTokens() }}
            className="h-8 w-24 text-xs" data-testid="session-renewal-tokens"
          />
          <span>{t('sessionRenewal.thousandTokens')}</span>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t('sessionRenewal.tokensHint')}</p>
      <Select
        value={resumeWith}
        onValueChange={(next) => onChange(withRenewal(value, { resumeWith: next === INHERIT || (next === base.resumeWith && !inherit) ? undefined : next as SessionResumeWith }))}
        disabled={disabled}
      >
        <SelectTrigger className="h-8 w-[320px] text-xs" aria-label={t('sessionRenewal.resumeLabel')} data-testid="session-renewal-resume">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {inherit && <SelectItem value={INHERIT} className="text-xs">{t('sessionRenewal.resumeWith.inherit')}</SelectItem>}
          <SelectItem value="handoff" className="text-xs">{t('sessionRenewal.resumeWith.handoff')}</SelectItem>
          <SelectItem value="history" className="text-xs">{t('sessionRenewal.resumeWith.history')}</SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{t('sessionRenewal.resumeHint')}</p>
    </div>
  )
}

async function save(url: string, method: 'PUT' | 'PATCH', value: SessionRenewalOverride | null): Promise<void> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionRenewal: value }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** App settings ▸ Advanced: when Intent sessions continue in a fresh session. */
export function GlobalSessionRenewalSection() {
  const { t } = useTranslation('settings')
  const [value, setValue] = useState<SessionRenewalOverride | null | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => fetch(`${API_ORIGIN}/api/settings`))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { sessionRenewal?: SessionRenewalOverride | null } | null) => { if (!cancelled) setValue(data?.sessionRenewal ?? null) })
      .catch(() => { if (!cancelled) setValue(null) })
    return () => { cancelled = true }
  }, [])

  async function change(next: SessionRenewalOverride | null) {
    const previous = value ?? null
    setValue(next)
    setSaving(true)
    try {
      await save(`${API_ORIGIN}/api/settings`, 'PUT', next)
    } catch (error) {
      setValue(previous)
      notifyError(t('sessionRenewal.saveFailed'), { detail: (error as Error).message, retry: () => void change(next) })
    } finally {
      setSaving(false)
    }
  }

  if (value === undefined) return <Skeleton className="h-10 rounded-lg" />
  return (
    <div className="space-y-1.5" data-testid="session-renewal-settings">
      <p className="text-label">{t('sessionRenewal.label')}</p>
      <p className="text-xs text-muted-foreground">{t('sessionRenewal.hint')}</p>
      <RenewalFields value={value} base={SESSION_RENEWAL_DEFAULTS} inherit={false} disabled={saving} onChange={(next) => void change(next)} />
    </div>
  )
}

/** Project settings ▸ Sub-agents: an advanced, collapsed override of the app value. */
export function ProjectSessionRenewalSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const url = activeProjectId ? `${getApiBase()}/settings` : null
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<SessionRenewalOverride | null>(null)
  const [base, setBase] = useState(SESSION_RENEWAL_DEFAULTS)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    setLoaded(false)
    Promise.all([
      Promise.resolve().then(() => fetch(url)).then((res) => (res?.ok ? res.json() : null)).catch(() => null),
      Promise.resolve().then(() => fetch(`${API_ORIGIN}/api/settings`)).then((res) => (res?.ok ? res.json() : null)).catch(() => null),
    ]).then(([project, app]: [{ sessionRenewal?: SessionRenewalOverride | null } | null, { sessionRenewalEffective?: typeof SESSION_RENEWAL_DEFAULTS } | null]) => {
      if (cancelled) return
      setValue(project?.sessionRenewal ?? null)
      if (app?.sessionRenewalEffective) setBase({ ...SESSION_RENEWAL_DEFAULTS, ...app.sessionRenewalEffective })
      // A project that already overrides it opens the block.
      if (project?.sessionRenewal) setOpen(true)
    }).finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [url])

  async function change(next: SessionRenewalOverride | null) {
    const previous = value
    setValue(next)
    setSaving(true)
    try {
      await save(url!, 'PATCH', next)
    } catch (error) {
      setValue(previous)
      notifyError(t('sessionRenewal.saveFailed'), { detail: (error as Error).message, retry: () => void change(next) })
    } finally {
      setSaving(false)
    }
  }

  if (!loaded) return <Skeleton className="h-16 rounded-lg" data-testid="section-skeleton" />
  return (
    <Card data-testid="project-session-renewal">
      <CardHeader>
        <button
          type="button"
          className="flex w-full items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          data-testid="session-renewal-toggle"
        >
          {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
          <CardTitle className="flex items-center gap-2">
            <RefreshCcw className="h-4 w-4 text-accent-primary" aria-hidden />
            {t('sessionRenewal.title')}
          </CardTitle>
        </button>
        <CardDescription>{t('sessionRenewal.projectHint')}</CardDescription>
      </CardHeader>
      {open && (
        <CardContent>
          <RenewalFields value={value} base={base} inherit disabled={saving} onChange={(next) => void change(next)} />
        </CardContent>
      )}
    </Card>
  )
}
