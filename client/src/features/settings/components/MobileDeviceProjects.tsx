import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../lib/notify-error'

interface ProjectOption { id: string; name: string }

/**
 * Which projects one paired device reaches: every project (the default, and
 * what missions and decisions from the phone need) or a chosen few. The same
 * grant is `specrails_integrations(mobile, op: scope)` over MCP.
 */
export function MobileDeviceProjects({ deviceId, deviceName, allowedProjects, onChanged }: {
  deviceId: string
  deviceName: string
  allowedProjects: string[] | null
  onChanged: () => void
}) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [saving, setSaving] = useState(false)
  // Unticking "every project" shows the list to pick from; nothing changes until one is ticked.
  const [choosing, setChoosing] = useState(false)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void fetch('/api/projects')
      .then((r) => (r.ok ? r.json() : { projects: [] }))
      .then((body: { projects?: ProjectOption[] }) => { if (!cancelled) setProjects(body.projects ?? []) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [open])

  async function save(next: string[] | null): Promise<void> {
    setSaving(true)
    try {
      const r = await fetch(`/api/mobile/devices/${encodeURIComponent(deviceId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowedProjects: next }),
      })
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`)
      onChanged()
    } catch (e) {
      notifyError(t('mobile.projectAccessFailed'), { detail: (e as Error).message, retry: () => void save(next) })
    } finally {
      setSaving(false)
    }
  }

  const all = allowedProjects === null && !choosing
  const chosen = new Set(allowedProjects ?? [])
  const toggle = (id: string) => {
    const next = new Set(chosen)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    // Unticking the last one gives every project back (an empty grant would lock the device out).
    setChoosing(next.size > 0)
    void save(next.size ? [...next] : null)
  }

  return (
    <div className="mt-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        className="rounded-sm text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((v) => !v)}
      >
        {all ? t('mobile.projectAccessAll') : t('mobile.projectAccessSome', { count: chosen.size })}
      </button>
      {open && (
        <fieldset id={listId} className="mt-2 space-y-1" disabled={saving} aria-label={t('mobile.projectAccessLabel', { name: deviceName })}>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={all}
              onChange={() => {
                if (all) setChoosing(true)
                else { setChoosing(false); void save(null) }
              }}
            />
            {t('mobile.allProjects')}
          </label>
          {!all && projects.map((p) => (
            <label key={p.id} className="flex items-center gap-2 pl-4 text-xs">
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
              {p.name}
            </label>
          ))}
          <p className="text-xs text-muted-foreground">{t('mobile.projectAccessHint')}</p>
        </fieldset>
      )}
    </div>
  )
}
