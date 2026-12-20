// ─── Advanced: the mission's plan reminder ─────────────────────────────────────
// Power-user settings of ONE mission, opened from the mission's ⋮ menu: Specrails
// reminds the agent when its plan drifts from the work in progress. Nothing here
// is required (on by default). Shown inline in the menu (like Delete's
// confirmation), never as a prerequisite.

import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft } from 'lucide-react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { notifyError } from '../../../lib/notify-error'
import { getMissionPlanReminder, patchMissionPlanReminder, type MissionPlanReminderSettings, type MissionPlanReminderView } from '../lib/agent-api'

const STALE_MINUTES: readonly [number, number] = [2, 240]
const clamp = (value: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, Math.round(value)))

export function MissionPlanReminderPanel({ conversationId, onBack }: { conversationId: string; onBack: () => void }) {
  const { t } = useTranslation('agent')
  const id = useId()
  const [view, setView] = useState<MissionPlanReminderView | null>(null)
  const [saving, setSaving] = useState(false)
  const { registerHandler, unregisterHandler } = useSharedWebSocket()

  useEffect(() => {
    let live = true
    getMissionPlanReminder(conversationId).then((next) => { if (live) setView(next) }).catch(() => { if (live) notifyError(t('autonomy.loadFailed')) })
    return () => { live = false }
  }, [conversationId, t])

  // Another window (or an MCP client) changed it: show the new values.
  useEffect(() => {
    const handlerId = `mission-plan-reminder-${id}`
    registerHandler(handlerId, (raw) => {
      const msg = raw as { type?: string; conversationId?: string; planReminder?: MissionPlanReminderView }
      if (msg?.type === 'agent_plan_reminder' && msg.conversationId === conversationId && msg.planReminder) setView(msg.planReminder)
    })
    return () => unregisterHandler(handlerId)
  }, [conversationId, id, registerHandler, unregisterHandler])

  const save = async (patch: Partial<MissionPlanReminderSettings> | null) => {
    setSaving(true)
    try { setView(await patchMissionPlanReminder(conversationId, patch)) }
    catch { notifyError(t('autonomy.saveFailed')) }
    finally { setSaving(false) }
  }

  const settings = view?.settings
  const disabled = !view || saving
  const changed = !!view && Object.keys(view.overrides).length > 0
  return (
    <div className="w-[260px] p-2" data-testid="mission-plan-reminder-panel">
      <button type="button" onClick={onBack} className="mb-1.5 flex items-center gap-1 rounded-md px-1 py-0.5 text-caption text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-3 w-3" aria-hidden />{t('autonomy.title')}
      </button>
      <label className="flex items-start gap-2 px-1 py-1 text-xs text-foreground">
        <input
          type="checkbox"
          data-testid="mission-plan-reminder-nudge"
          className="mt-0.5"
          checked={settings?.planNudge ?? true}
          disabled={disabled}
          onChange={(event) => void save({ planNudge: event.target.checked })}
        />
        <span className="min-w-0">
          {t('autonomy.planNudge')}
          <span className="block text-caption text-muted-foreground">{t('autonomy.planNudgeHint')}</span>
        </span>
      </label>
      <div className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-2 px-1 text-xs">
        <label htmlFor={`${id}-stale`} className="text-muted-foreground">{t('autonomy.planStaleMinutes')}</label>
        <input
          id={`${id}-stale`}
          type="number"
          data-testid="mission-plan-reminder-stale"
          min={STALE_MINUTES[0]} max={STALE_MINUTES[1]}
          className="w-16 rounded-md border border-border/60 bg-transparent px-1.5 py-0.5 text-right"
          disabled={disabled || !settings?.planNudge}
          defaultValue={settings?.planStaleMinutes}
          key={`s-${settings?.planStaleMinutes ?? ''}`}
          onBlur={(event) => {
            const value = Number(event.target.value)
            if (!Number.isFinite(value) || !settings || clamp(value, STALE_MINUTES) === settings.planStaleMinutes) return
            void save({ planStaleMinutes: clamp(value, STALE_MINUTES) })
          }}
        />
      </div>
      {changed && (
        <button type="button" data-testid="mission-plan-reminder-reset" disabled={saving} onClick={() => void save(null)}
          className="mt-1 px-1 text-caption text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          {t('autonomy.reset')}
        </button>
      )}
    </div>
  )
}
