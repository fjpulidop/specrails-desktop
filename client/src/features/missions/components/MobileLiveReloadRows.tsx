// ─── Live reload of a launched run (OpenSpec change `add-mobile-live-reload`) ───
// Under the Test in Mobile Device card: per device, how an edit reaches the running app (Fast Refresh, hot reload,
// rebuild and relaunch), whether saved files apply by themselves, the last reload (with its compile errors) and
// "Apply changes". Follows `mobile_reload.changed`.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, RefreshCcw, RotateCw, Zap } from 'lucide-react'
import { LiveDot } from '../../../components/ui/live-dot'
import { cn } from '../../../lib/utils'
import { LIVE_RELOAD_EVENT, fetchLiveReload, requestReload, type LiveReloadDevice } from '../lib/mobile-live-reload'

const duration = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`)

export function MobileLiveReloadRows({ projectId, runId }: { projectId: string; runId: string }) {
  const { t } = useTranslation('agent')
  const [devices, setDevices] = useState<LiveReloadDevice[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void fetchLiveReload(projectId, runId).then((list) => { if (alive) setDevices(list) })
    const onEvent = (event: Event) => {
      const view = (event as CustomEvent<LiveReloadDevice>).detail
      if (!view || view.projectId !== projectId || view.runId !== runId) return
      setDevices((current) => {
        const index = current.findIndex((device) => device.deviceId === view.deviceId)
        return index < 0 ? [...current, view] : current.map((device, i) => (i === index ? view : device))
      })
    }
    window.addEventListener(LIVE_RELOAD_EVENT, onEvent)
    return () => { alive = false; window.removeEventListener(LIVE_RELOAD_EVENT, onEvent) }
  }, [projectId, runId])

  if (!devices.length) return null
  const apply = async (device: LiveReloadDevice, full: boolean) => {
    setBusy(`${device.deviceId}:${full ? 'full' : 'reload'}`); setError(null)
    const result = await requestReload(projectId, runId, { platform: device.platform, full })
    setBusy(null)
    if (!result.ok) setError(result.error || t('liveReload.failed'))
  }

  return (
    <div className="mt-2 space-y-1.5" data-testid="agent-mobile-live-reload">
      {devices.map((device) => {
        const working = device.state === 'starting' || device.state === 'reloading'
        const last = device.last
        return (
          <div key={device.deviceId} data-testid={`agent-mobile-live-reload-${device.platform}`} data-state={device.state} className="rounded-md border border-border/50 px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {working ? <LiveDot tone="info" size="sm" /> : <Zap aria-hidden className={cn('h-3 w-3 shrink-0', device.state === 'unavailable' ? 'text-muted-foreground' : 'text-accent-info')} />}
              <span className="min-w-0 flex-1 text-foreground">
                {t(`liveReload.mode.${device.mode}`)}
                {devices.length > 1 && <span className="text-muted-foreground"> · {device.deviceName}</span>}
                <span className="text-muted-foreground"> · {device.state === 'starting' ? t('liveReload.connecting')
                  : device.state === 'reloading' ? t('liveReload.applying')
                  : device.state === 'unavailable' ? (device.detail ?? t('liveReload.unavailable'))
                  : device.onSave ? t('liveReload.onSave') : t('liveReload.onRequest')}</span>
              </span>
              {device.state !== 'unavailable' && (
                <>
                  <button type="button" data-agent-interactive data-testid={`agent-mobile-live-reload-apply-${device.platform}`} disabled={busy !== null || device.state === 'reloading'}
                    onClick={() => void apply(device, false)}
                    className="inline-flex min-h-6 items-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                    {busy === `${device.deviceId}:reload` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RotateCw className="h-3 w-3" aria-hidden />}
                    {device.mode === 'rebuild' ? t('liveReload.rebuild') : t('liveReload.apply')}
                  </button>
                  {device.mode === 'hot-reload' && (
                    <button type="button" data-agent-interactive data-testid={`agent-mobile-live-reload-restart-${device.platform}`} disabled={busy !== null || device.state === 'reloading'}
                      onClick={() => void apply(device, true)} title={t('liveReload.restartHint')}
                      className="inline-flex min-h-6 items-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                      {busy === `${device.deviceId}:full` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RefreshCcw className="h-3 w-3" aria-hidden />}
                      {t('liveReload.restart')}
                    </button>
                  )}
                </>
              )}
            </div>
            {last && (
              <p data-testid="agent-mobile-live-reload-last" data-ok={last.ok} className={cn('mt-1 leading-4', last.ok ? 'text-muted-foreground' : 'text-destructive')}>
                {last.ok
                  ? t(last.trigger === 'save' ? 'liveReload.lastSaved' : 'liveReload.lastApplied', { summary: last.summary, duration: duration(last.ms) })
                  : t('liveReload.lastFailed', { summary: last.summary })}
              </p>
            )}
            {last && !last.ok && last.errors.length > 0 && (
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 px-2 py-1 font-mono text-caption leading-4 text-foreground">{last.errors.join('\n\n')}</pre>
            )}
          </div>
        )
      })}
      {error && <p role="alert" className="leading-4 text-destructive">{error}</p>}
    </div>
  )
}
