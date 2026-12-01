import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Ban, FileCog, FolderOpen, Sparkles } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { isTauri } from '../../../lib/tauri-shell'
import { useDesktop } from '../../../hooks/useDesktop'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/card'
import { notifyError } from '../../../lib/notify-error'

// ─── Gradle properties for Test in Mobile Device ──────────────────────────────
// Which properties file an Android Gradle build gets as project properties
// (OpenSpec change `pass-flavor-properties-to-android-build`): the flavor's
// tracked `properties/<flavor>.properties` (automatic), a file of the repository,
// or none. Shown only for a project with a Gradle Android app. The status
// endpoint returns paths and names, never a value of a file.

export type GradlePropertiesSetting = { mode: 'auto' } | { mode: 'none' } | { mode: 'file'; file: string }
type Mode = GradlePropertiesSetting['mode']
interface Info { gradleApp: boolean; flavor: string | null; automatic: string | null; root: string | null }

const MODES: ReadonlyArray<{ id: Mode; icon: typeof Sparkles }> = [
  { id: 'auto', icon: Sparkles },
  { id: 'file', icon: FileCog },
  { id: 'none', icon: Ban },
]

function parseSetting(raw: unknown): GradlePropertiesSetting {
  const value = raw as { mode?: unknown; file?: unknown } | null
  if (value?.mode === 'none') return { mode: 'none' }
  if (value?.mode === 'file' && typeof value.file === 'string' && value.file) return { mode: 'file', file: value.file }
  return { mode: 'auto' }
}

/** A picked absolute path as a path inside the repository, or null when it is outside. */
export function insideRepository(root: string, picked: string): string | null {
  const base = root.replace(/\/+$/, '')
  return picked.startsWith(`${base}/`) ? picked.slice(base.length + 1) : null
}

export function ProjectMobileGradlePropertiesSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [setting, setSetting] = useState<GradlePropertiesSetting>({ mode: 'auto' })
  const [mode, setMode] = useState<Mode>('auto')
  const [file, setFile] = useState('')
  const [info, setInfo] = useState<Info | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Responses for a project that is no longer active are dropped.
  const activeProjectRef = useRef(activeProjectId)
  activeProjectRef.current = activeProjectId

  useEffect(() => {
    if (!activeProjectId) return
    let cancelled = false
    setInfo(null); setError(null)
    fetch(`${getApiBase()}/mobile-test/gradle-properties`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Info | null) => { if (!cancelled && data && typeof data.gradleApp === 'boolean') setInfo(data) })
      .catch(() => {})
    fetch(`${getApiBase()}/settings`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { mobileGradleProperties?: unknown } | null) => {
        if (cancelled) return
        const next = parseSetting(data?.mobileGradleProperties)
        setSetting(next); setMode(next.mode); setFile(next.mode === 'file' ? next.file : '')
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [activeProjectId])

  async function save(next: GradlePropertiesSetting) {
    if (saving) return
    const projectId = activeProjectRef.current
    setSaving(true); setError(null)
    try {
      const res = await fetch(`${getApiBase()}/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobileGradleProperties: next }) })
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }))
        throw new Error(body.error || `HTTP ${res.status}`)
      }
      if (projectId !== activeProjectRef.current) return
      setSetting(next); setMode(next.mode); setFile(next.mode === 'file' ? next.file : '')
      toast.success(t('gradleProperties.saved'))
    } catch (err) {
      if (projectId === activeProjectRef.current) setMode(setting.mode)
      notifyError(t('gradleProperties.saveFailed'), { detail: (err as Error).message, retry: () => void save(next) })
    } finally {
      setSaving(false)
    }
  }

  function choose(next: Mode) {
    if (saving || next === mode) return
    setError(null)
    // A file is saved once it is named; the other two are complete as they are.
    if (next === 'file') { setMode('file'); return }
    void save({ mode: next })
  }

  // The Mac's own file panel (the desktop app only): the path can still be typed.
  async function browse() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const picked = await open({ directory: false, multiple: false, title: t('gradleProperties.browseTitle'), ...(info?.root ? { defaultPath: info.root } : {}), filters: [{ name: 'properties', extensions: ['properties'] }] })
      if (typeof picked !== 'string' || !picked) return
      const relative = info?.root ? insideRepository(info.root, picked) : null
      if (!relative) { setError(t('gradleProperties.outside')); return }
      setError(null); setFile(relative)
    } catch { /* no native panel here: the field stays as typed */ }
  }

  // Not a Gradle Android project (or not known yet): nothing to choose.
  if (!info?.gradleApp) return null

  const named = file.trim()
  const dirty = mode === 'file' && named !== (setting.mode === 'file' ? setting.file : '')
  return (
    <Card data-testid="gradle-properties-section">
      <CardHeader>
        <CardTitle>{t('gradleProperties.title')}</CardTitle>
        <CardDescription>{t('gradleProperties.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div role="radiogroup" aria-label={t('gradleProperties.title')} className="grid gap-2 sm:grid-cols-3">
          {MODES.map(({ id, icon: Icon }) => {
            const selected = mode === id
            return (
              <button key={id} type="button" role="radio" aria-checked={selected} disabled={saving} onClick={() => choose(id)} data-testid={`gradle-properties-mode-${id}`}
                className={`flex gap-2.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'}`}>
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
                <span className="space-y-0.5">
                  <span className="block text-label">{t(`gradleProperties.modes.${id}.label`)}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">{t(`gradleProperties.modes.${id}.description`)}</span>
                </span>
              </button>
            )
          })}
        </div>

        {mode === 'auto' && (
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="gradle-properties-automatic">
            {info.automatic ? t('gradleProperties.automaticFound', { file: info.automatic, flavor: info.flavor ?? '' }) : t('gradleProperties.automaticNone')}
          </p>
        )}

        {mode === 'file' && (
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (named) void save({ mode: 'file', file: named }) }}>
            <label className="block text-label text-muted-foreground" htmlFor="gradle-properties-file">{t('gradleProperties.fileLabel')}</label>
            <div className="flex gap-2">
              <input id="gradle-properties-file" data-testid="gradle-properties-file" value={file} onChange={(event) => { setFile(event.target.value); setError(null) }}
                placeholder="properties/store.properties" autoComplete="off" spellCheck={false}
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              {isTauri() && (
                <button type="button" data-testid="gradle-properties-browse" onClick={() => void browse()}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden />{t('gradleProperties.browse')}
                </button>
              )}
              <button type="submit" data-testid="gradle-properties-save" disabled={saving || !named || !dirty}
                className="inline-flex h-8 shrink-0 items-center rounded-md border border-border px-2.5 text-xs text-foreground transition-colors hover:bg-muted/40 disabled:opacity-60">
                {t('gradleProperties.save')}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{t('gradleProperties.fileHelp')}</p>
          </form>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <p className="text-xs leading-relaxed text-muted-foreground">{t('gradleProperties.help')}</p>
      </CardContent>
    </Card>
  )
}
