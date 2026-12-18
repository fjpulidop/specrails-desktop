import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { Switch } from '../../../components/ui/switch'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'

/** One helper role as the server resolves it (`GET /api/agent/conversations/:id/roles`). */
export interface ResolvedHelperRole {
  id: 'builder' | 'verifier' | 'runner' | 'scribe'
  enabled: boolean
  model: string | null
  effort: string | null
  inherits: boolean
}

export interface MissionHelpers {
  differs: boolean
  useMissionModel: boolean
  roles: ResolvedHelperRole[]
}

const url = (conversationId: string) => `${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/roles`

function toHelpers(body: unknown): MissionHelpers | null {
  const roles = (body as { roles?: { differs?: unknown; useMissionModel?: unknown; roles?: unknown } } | null)?.roles
  if (!roles || !Array.isArray(roles.roles)) return null
  return { differs: roles.differs === true, useMissionModel: roles.useMissionModel === true, roles: roles.roles as ResolvedHelperRole[] }
}

/**
 * "Helpers" next to the mission's model picker: shown ONLY when a helper the
 * mission delegates to runs on another model or effort than the mission's own
 * selection (never in the default routing, where nothing changes). Its popover
 * names each helper's model and holds the mission's own switch "Use the
 * mission model for everything", which restores exactly today's behaviour.
 * While that switch is on the chip stays, so it can be turned off again.
 */
export function AgentHelpersChip({ conversationId, provider, model, effort }: {
  conversationId: string | null | undefined
  /** The mission selection: a change re-reads the helpers. */
  provider: string
  model: string | null | undefined
  effort: string | null | undefined
}) {
  const { t } = useTranslation('agent')
  const [helpers, setHelpers] = useState<MissionHelpers | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!conversationId) { setHelpers(null); return }
    let cancelled = false
    // Never throws into the composer, whatever fetch does (tests stub it per URL).
    Promise.resolve()
      .then(() => fetch(url(conversationId)))
      .then((res) => (res?.ok ? res.json() : null))
      .then((body) => { if (!cancelled) setHelpers(toHelpers(body)) })
      .catch(() => { if (!cancelled) setHelpers(null) })
    return () => { cancelled = true }
  }, [conversationId, provider, model, effort])

  if (!conversationId || !helpers || (!helpers.differs && !helpers.useMissionModel)) return null

  async function setUseMissionModel(next: boolean) {
    if (!conversationId) return
    setSaving(true)
    try {
      const res = await fetch(url(conversationId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleRouting: next ? { useMissionModel: true } : null }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setHelpers(toHelpers(await res.json()))
    } catch (error) {
      notifyError(t('helpers.saveFailed'), { detail: (error as Error).message, retry: () => void setUseMissionModel(next) })
    } finally {
      setSaving(false)
    }
  }

  const modelOf = (role: ResolvedHelperRole) => role.inherits
    ? t('helpers.sameAsMission')
    : [role.model ?? t('helpers.defaultModel'), role.effort].filter(Boolean).join(' · ')
  const shown = helpers.roles.filter((role) => role.enabled)

  return (
    <HoverPopover
      label={t('helpers.title')}
      description={t('helpers.description')}
      testId="agent-helpers-popover"
      width={300}
      trigger={
        <button
          type="button"
          aria-label={t('helpers.open')}
          data-testid="agent-helpers-chip"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
        >
          <Users className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden @min-[1120px]:inline">{t('helpers.chip')}</span>
        </button>
      }
    >
      <div className="space-y-2" data-testid="agent-helpers-panel">
        <h3 className="text-label font-medium text-foreground">{t('helpers.title')}</h3>
        <p className="text-caption text-muted-foreground">{t('helpers.description')}</p>
        <ul className="space-y-1 text-xs">
          {shown.map((role) => (
            <li key={role.id} className="flex items-center justify-between gap-2" data-testid={`agent-helper-${role.id}`}>
              <span className="text-foreground">{t(`helpers.role.${role.id}`)}</span>
              <span className="truncate text-muted-foreground">{modelOf(role)}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-border pt-2 text-xs">
          <span>{t('helpers.useMissionModel')}</span>
          <Switch
            checked={helpers.useMissionModel}
            onCheckedChange={(next) => void setUseMissionModel(next)}
            disabled={saving}
            aria-label={t('helpers.useMissionModel')}
            data-testid="agent-helpers-use-mission-model"
          />
        </div>
      </div>
    </HoverPopover>
  )
}
