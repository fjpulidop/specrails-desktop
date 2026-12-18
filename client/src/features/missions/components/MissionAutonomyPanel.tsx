// ─── Advanced: autonomy that survives limits ───────────────────────────────────
// Power-user settings of ONE mission, opened from the mission's ⋮ menu. Nothing
// here is required: an autonomous mission keeps going after its session reaches
// a limit with safe built-in caps. Shown inline in the menu (like Delete's
// confirmation), never as a prerequisite.

import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft } from 'lucide-react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { notifyError } from '../../../lib/notify-error'
import { getMissionAutonomy, patchMissionAutonomy, type MissionAutonomySettings, type MissionAutonomyView } from '../lib/agent-api'

const PER_DAY: readonly [number, number] = [0, 24]
const HOURS: readonly [number, number] = [1, 168]
const STALE_MINUTES: readonly [number, number] = [2, 240]
const clamp = (value: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, Math.round(value)))

export function MissionAutonomyPanel({ conversationId, onBack }: { conversationId: string; onBack: () => void }) {
  const { t } = useTranslation('agent')
  const id = useId()
  const [view, setView] = useState<MissionAutonomyView | null>(null)
  const [saving, setSaving] = useState(false)
  const { registerHandler, unregisterHandler } = useSharedWebSocket()

  useEffect(() => {
    let live = true
    getMissionAutonomy(conversationId).then((next) => { if (live) setView(next) }).catch(() => { if (live) notifyError(t('autonomy.loadFailed')) })
    return () => { live = false }
  }, [conversationId, t])

  // Another window (or an MCP client) changed it: show the new values.
  useEffect(() => {
    const handlerId = `mission-autonomy-${id}`
    registerHandler(handlerId, (raw) => {
      const msg = raw as { type?: string; conversationId?: string; autonomy?: MissionAutonomyView }
      if (msg?.type === 'agent_autonomy' && msg.conversationId === conversationId && msg.autonomy) setView(msg.autonomy)
    })
    return () => unregisterHandler(handlerId)
  }, [conversationId, id, registerHandler, unregisterHandler])

  const save = async (patch: Partial<MissionAutonomySettings> | null) => {
    setSaving(true)
    try { setView(await patchMissionAutonomy(conversationId, patch)) }
    catch { notifyError(t('autonomy.saveFailed')) }
    finally { setSaving(false) }
  }

  const settings = view?.settings
  const disabled = !view || saving
  const changed = !!view && Object.keys(view.overrides).length > 0
  return (
    <div className="w-[260px] p-2" data-testid="mission-autonomy-panel">
      <button type="button" onClick={onBack} className="mb-1.5 flex items-center gap-1 rounded-md px-1 py-0.5 text-caption text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-3 w-3" aria-hidden />{t('autonomy.title')}
      </button>
      <label className="flex items-start gap-2 px-1 py-1 text-xs text-foreground">
        <input
          type="checkbox"
          data-testid="mission-autonomy-auto-continue"
          className="mt-0.5"
          checked={settings?.autoContinue ?? true}
          disabled={disabled}
          onChange={(event) => void save({ autoContinue: event.target.checked })}
        />
        <span className="min-w-0">
          {t('autonomy.autoContinue')}
          <span className="block text-caption text-muted-foreground">
            {view && !view.applies ? t('autonomy.onlyAutonomous') : t('autonomy.autoContinueHint')}
          </span>
        </span>
      </label>
      <div className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5 px-1 text-xs">
        <label htmlFor={`${id}-per-day`} className="text-muted-foreground">{t('autonomy.perDay')}</label>
        <input
          id={`${id}-per-day`}
          type="number"
          data-testid="mission-autonomy-per-day"
          min={PER_DAY[0]} max={PER_DAY[1]}
          className="w-16 rounded-md border border-border/60 bg-transparent px-1.5 py-0.5 text-right"
          disabled={disabled}
          defaultValue={settings?.maxAutoContinuesPerDay}
          key={`d-${settings?.maxAutoContinuesPerDay ?? ''}`}
          onBlur={(event) => {
            const value = Number(event.target.value)
            if (!Number.isFinite(value) || !settings || clamp(value, PER_DAY) === settings.maxAutoContinuesPerDay) return
            void save({ maxAutoContinuesPerDay: clamp(value, PER_DAY) })
          }}
        />
        <label htmlFor={`${id}-hours`} className="text-muted-foreground">{t('autonomy.hours')}</label>
        <input
          id={`${id}-hours`}
          type="number"
          data-testid="mission-autonomy-hours"
          min={HOURS[0]} max={HOURS[1]}
          className="w-16 rounded-md border border-border/60 bg-transparent px-1.5 py-0.5 text-right"
          disabled={disabled}
          defaultValue={settings?.backgroundMaxHours}
          key={`h-${settings?.backgroundMaxHours ?? ''}`}
          onBlur={(event) => {
            const value = Number(event.target.value)
            if (!Number.isFinite(value) || !settings || clamp(value, HOURS) === settings.backgroundMaxHours) return
            void save({ backgroundMaxHours: clamp(value, HOURS) })
          }}
        />
      </div>
      {view && (
        <p className="mt-2 px-1 text-caption text-muted-foreground" data-testid="mission-autonomy-used">
          {t('autonomy.used', { count: view.continues.length, max: view.settings.maxAutoContinuesPerDay })}
        </p>
      )}
      {/* The stale-plan reminder (every mission, on by default): only shown when the server knows it. */}
      {settings?.planNudge !== undefined && (
        <div className="mt-2 border-t border-border/60 pt-2" data-testid="mission-autonomy-plan">
          <label className="flex items-start gap-2 px-1 py-1 text-xs text-foreground">
            <input
              type="checkbox"
              data-testid="mission-autonomy-plan-nudge"
              className="mt-0.5"
              checked={settings.planNudge}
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
              data-testid="mission-autonomy-plan-stale"
              min={STALE_MINUTES[0]} max={STALE_MINUTES[1]}
              className="w-16 rounded-md border border-border/60 bg-transparent px-1.5 py-0.5 text-right"
              disabled={disabled || !settings.planNudge}
              defaultValue={settings.planStaleMinutes}
              key={`s-${settings.planStaleMinutes ?? ''}`}
              onBlur={(event) => {
                const value = Number(event.target.value)
                if (!Number.isFinite(value) || clamp(value, STALE_MINUTES) === settings.planStaleMinutes) return
                void save({ planStaleMinutes: clamp(value, STALE_MINUTES) })
              }}
            />
          </div>
        </div>
      )}
      {changed && (
        <button type="button" data-testid="mission-autonomy-reset" disabled={saving} onClick={() => void save(null)}
          className="mt-1 px-1 text-caption text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          {t('autonomy.reset')}
        </button>
      )}
    </div>
  )
}
