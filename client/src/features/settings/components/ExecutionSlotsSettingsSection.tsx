import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, Layers, Plus, Trash2 } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { API_ORIGIN } from '../../../lib/origin'
import { useDesktop } from '../../../hooks/useDesktop'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { Switch } from '../../../components/ui/switch'
import { Skeleton } from '../../../components/ui/skeleton'
import { notifyError } from '../../../lib/notify-error'

// ─── Execution slots (`executionSlots`, advanced; [] = off) ─────────────────────
// Classes of heavy work that take turns on this machine. Zero-config: nothing
// is declared by default and the block stays collapsed until a class exists.
// The app offers one generic preset (`heavy`: one machine-wide slot); the
// server validates the same rules (server/shared/execution-slots.ts).

export interface SlotClassSetting {
  name: string
  capacity: number
  scope: 'project' | 'machine'
  commands?: string[]
  match?: string[]
  maxWaitSec?: number
}

interface DraftClass {
  name: string
  capacity: string
  machine: boolean
  commands: string
  match: string
  maxWaitSec: string
}

export const HEAVY_PRESET: SlotClassSetting = { name: 'heavy', capacity: 1, scope: 'machine' }
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/

function toDraft(entry: SlotClassSetting): DraftClass {
  return {
    name: entry.name,
    capacity: String(entry.capacity),
    machine: entry.scope === 'machine',
    commands: (entry.commands ?? []).join(', '),
    match: (entry.match ?? []).join('\n'),
    maxWaitSec: entry.maxWaitSec === undefined ? '' : String(entry.maxWaitSec),
  }
}

/** The setting a draft saves as, or null when a value cannot be one (the server checks the rest). */
export function draftToSetting(draft: DraftClass): SlotClassSetting | null {
  const name = draft.name.trim()
  const capacity = Number(draft.capacity)
  if (!NAME_RE.test(name) || !Number.isInteger(capacity) || capacity < 1 || capacity > 16) return null
  const commands = draft.commands.split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean)
  const match = draft.match.split('\n').map((entry) => entry.trim()).filter(Boolean)
  const wait = draft.maxWaitSec.trim()
  if (wait && !/^\d+$/.test(wait)) return null
  return {
    name, capacity, scope: draft.machine ? 'machine' : 'project',
    ...(commands.length ? { commands } : {}),
    ...(match.length ? { match } : {}),
    ...(wait ? { maxWaitSec: Number(wait) } : {}),
  }
}

export function ProjectExecutionSlotsSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [drafts, setDrafts] = useState<DraftClass[]>([])
  const [saved, setSaved] = useState('[]')
  const [available, setAvailable] = useState(true)
  const [saving, setSaving] = useState(false)
  const [invalid, setInvalid] = useState(false)
  // Responses for a project that is no longer active are dropped.
  const activeProjectRef = useRef(activeProjectId)
  activeProjectRef.current = activeProjectId

  useEffect(() => {
    if (!activeProjectId) return
    let cancelled = false
    setLoaded(false)
    Promise.resolve()
      .then(() => fetch(`${getApiBase()}/settings`))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { executionSlots?: SlotClassSetting[] } | null) => {
        if (cancelled) return
        const classes = Array.isArray(data?.executionSlots) ? data!.executionSlots : []
        setDrafts(classes.map(toDraft))
        setSaved(JSON.stringify(classes))
        setOpen(classes.length > 0)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    Promise.resolve()
      .then(() => fetch(`${API_ORIGIN}/api/execution-slots?projectId=${encodeURIComponent(activeProjectId)}`))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { available?: boolean } | null) => { if (!cancelled && data) setAvailable(data.available === true) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [activeProjectId])

  const settings = drafts.map(draftToSetting)
  const dirty = JSON.stringify(settings) !== saved
  const hasHeavy = drafts.some((draft) => draft.name.trim() === HEAVY_PRESET.name)

  function update(index: number, patch: Partial<DraftClass>) {
    setInvalid(false)
    setDrafts((current) => current.map((draft, at) => (at === index ? { ...draft, ...patch } : draft)))
  }

  async function save() {
    if (saving) return
    if (settings.some((entry) => entry === null)) { setInvalid(true); return }
    const projectId = activeProjectRef.current
    setSaving(true)
    try {
      const res = await fetch(`${getApiBase()}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ executionSlots: settings }),
      })
      const body = await res.json().catch(() => ({})) as { error?: string; settings?: { executionSlots?: SlotClassSetting[] } }
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
      if (projectId !== activeProjectRef.current) return
      const stored = body.settings?.executionSlots ?? (settings as SlotClassSetting[])
      setSaved(JSON.stringify(stored))
      setDrafts(stored.map(toDraft))
      toast.success(t('executionSlots.saved'))
    } catch (error) {
      notifyError(t('executionSlots.saveFailed'), { detail: (error as Error).message, retry: () => void save() })
    } finally {
      setSaving(false)
    }
  }

  if (!loaded) return <Skeleton className="h-16 rounded-lg" data-testid="section-skeleton" />
  return (
    <Card data-testid="execution-slots-settings">
      <CardHeader>
        <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen((value) => !value)} data-testid="execution-slots-toggle">
          {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-accent-primary" aria-hidden />
            {t('executionSlots.title')}
          </CardTitle>
        </button>
        <CardDescription>{t('executionSlots.description')}</CardDescription>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3">
          {!available && <p className="text-xs text-accent-warning" data-testid="execution-slots-unavailable">{t('executionSlots.unavailable')}</p>}
          <p className="text-xs text-muted-foreground">{t('executionSlots.usage')}</p>
          {drafts.length === 0 && <p className="text-xs text-muted-foreground" data-testid="execution-slots-empty">{t('executionSlots.empty')}</p>}
          {drafts.map((draft, index) => (
            <div key={index} className="space-y-2 rounded-card border border-border p-3" data-testid={`execution-slot-${index}`}>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t('executionSlots.name')}</span>
                  <Input className="w-40" value={draft.name} disabled={saving} data-testid={`execution-slot-name-${index}`} onChange={(event) => update(index, { name: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t('executionSlots.capacity')}</span>
                  <Input className="w-20" type="number" min={1} max={16} value={draft.capacity} disabled={saving} data-testid={`execution-slot-capacity-${index}`} onChange={(event) => update(index, { capacity: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t('executionSlots.maxWait')}</span>
                  <Input className="w-28" inputMode="numeric" placeholder={t('executionSlots.maxWaitNone')} value={draft.maxWaitSec} disabled={saving} data-testid={`execution-slot-wait-${index}`} onChange={(event) => update(index, { maxWaitSec: event.target.value })} />
                </label>
                <div className="flex items-center gap-2 pb-1.5 text-xs">
                  <Switch checked={draft.machine} disabled={saving} aria-label={t('executionSlots.machine')} data-testid={`execution-slot-machine-${index}`} onCheckedChange={(machine) => update(index, { machine })} />
                  <span>{t('executionSlots.machine')}</span>
                </div>
                <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={saving} aria-label={t('executionSlots.remove', { name: draft.name || '—' })}
                  data-testid={`execution-slot-remove-${index}`} onClick={() => { setInvalid(false); setDrafts((current) => current.filter((_, at) => at !== index)) }}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t('executionSlots.commands')}</span>
                <Input value={draft.commands} disabled={saving} data-testid={`execution-slot-commands-${index}`} onChange={(event) => update(index, { commands: event.target.value })} />
                <span className="text-muted-foreground">{t('executionSlots.commandsHint')}</span>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t('executionSlots.match')}</span>
                <textarea rows={2} value={draft.match} disabled={saving} data-testid={`execution-slot-match-${index}`} onChange={(event) => update(index, { match: event.target.value })}
                  className="w-full rounded-control border border-input bg-background px-3 py-1 font-mono text-xs placeholder:text-muted-foreground disabled:opacity-50" />
                <span className="text-muted-foreground">{t('executionSlots.matchHint')}</span>
              </label>
            </div>
          ))}
          {invalid && <p role="alert" className="text-xs text-destructive" data-testid="execution-slots-invalid">{t('executionSlots.invalid')}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {!hasHeavy && (
              <Button type="button" variant="outline" size="sm" disabled={saving || drafts.length >= 16} title={t('executionSlots.presetHint')} data-testid="execution-slots-add-heavy"
                onClick={() => { setInvalid(false); setDrafts((current) => [...current, toDraft(HEAVY_PRESET)]) }}>
                <Plus className="h-4 w-4" aria-hidden />{t('executionSlots.addPreset')}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" disabled={saving || drafts.length >= 16} data-testid="execution-slots-add"
              onClick={() => { setInvalid(false); setDrafts((current) => [...current, { name: '', capacity: '1', machine: false, commands: '', match: '', maxWaitSec: '' }]) }}>
              <Plus className="h-4 w-4" aria-hidden />{t('executionSlots.addClass')}
            </Button>
            <Button type="button" size="sm" className="ml-auto" disabled={saving || !dirty} data-testid="execution-slots-save" onClick={() => void save()}>
              {t('executionSlots.save')}
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  )
}
