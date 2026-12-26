/**
 * The card a mission turn leaves when its provider could not be reached (server
 * mission-network-wait.ts). While the mission waits it says what happens next (it
 * continues by itself, or retries once, when the network is back), how many of the
 * person's messages are held, and offers Retry now, Pause / Wait again and Stop
 * waiting. Once the wait is over it is one quiet line in the history.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WifiOff } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { TechnicalDetail } from '../../../components/ui/technical-detail'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { notifyError } from '../../../lib/notify-error'
import { providerLabel } from '../../provider-quota/lib/labels'
import { controlNetworkWait, getNetworkWait, parseNetworkWait, type NetworkWait, type NetworkWaitAction, type NetworkWaitRow } from '../lib/network-wait'

const time = (iso: string | null, locale: string): string | null => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

/** `latest`: this is its outage's last `lost` row (a failed resume leaves another after its turn); only that one is live. */
export function MissionNetworkWaitCard({ row, conversationId, latest = true }: { row: NetworkWaitRow; conversationId: string; latest?: boolean }) {
  const { t, i18n } = useTranslation('agent')
  const [wait, setWait] = useState<NetworkWait | null>(null)
  const [busy, setBusy] = useState(false)
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  // The wait as it is now (once per card); what changes later arrives over the WebSocket.
  const pushed = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    pushed.current = false
    void getNetworkWait(conversationId, controller.signal).then((value) => { if (!pushed.current) setWait(value) }).catch(() => {})
    return () => { controller.abort() }
  }, [conversationId, row.key])
  useEffect(() => {
    const id = `mission-network-wait-${conversationId}-${row.key}`
    registerHandler(id, (data: unknown) => {
      const msg = data as { type?: string; conversationId?: string; wait?: unknown } | null
      if (msg?.type !== 'agent_network_wait' || msg.conversationId !== conversationId) return
      pushed.current = true
      setWait(parseNetworkWait(msg.wait))
    })
    return () => { unregisterHandler(id) }
  }, [conversationId, row.key, registerHandler, unregisterHandler])

  const provider = providerLabel(row.provider)
  const live = latest && wait && wait.key === row.key ? wait : null
  if (!live) {
    return (
      <p data-testid="mission-network-wait" data-live="false" className="my-1 flex items-center gap-2 px-1 text-caption text-muted-foreground">
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {t('networkWait.lostAt', { provider, time: time(row.at, i18n.language) ?? '' })}
      </p>
    )
  }
  const act = async (action: NetworkWaitAction) => {
    setBusy(true)
    try { setWait(await controlNetworkWait(conversationId, action)) }
    catch (error) { notifyError(t('networkWait.failed'), { detail: error instanceof Error ? error.message : String(error) }) }
    finally { setBusy(false) }
  }
  const next = time(live.nextProbeAt, i18n.language)
  const body = live.mode === 'manual'
    ? t('networkWait.body.manual')
    : live.paused
      ? t('networkWait.body.paused')
      : live.mode === 'auto'
        ? t('networkWait.body.auto', { time: next ?? '' })
        : t('networkWait.body.retryOnce', { time: next ?? '' })
  const asks = live.mode === 'manual' || live.paused
  return (
    <section role="region" aria-label={t('networkWait.title', { provider })} data-testid="mission-network-wait" data-live="true" data-mode={live.mode} data-paused={live.paused ? 'true' : 'false'}
      className="my-2 space-y-2 rounded-card border border-accent-warning/40 bg-accent-warning/5 px-3.5 py-3">
      <div className="flex items-start gap-2.5">
        <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-accent-warning" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <p className="text-strong text-foreground">{t('networkWait.title', { provider })}</p>
          <p className="text-body text-muted-foreground">{body}</p>
          {live.queued > 0 && <p className="text-caption text-foreground" data-testid="mission-network-wait-held">{t('networkWait.held', { count: live.queued })}</p>}
          {live.reason && <TechnicalDetail summary={t('common:errors.technicalDetails')} className="text-caption">{live.reason}</TechnicalDetail>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={asks ? 'outline' : 'ghost'} disabled={busy} data-testid="mission-network-wait-resume" onClick={() => void act('resume')}>{t('networkWait.resume')}</Button>
        {asks
          ? <Button size="sm" variant="ghost" disabled={busy} data-testid="mission-network-wait-wait" onClick={() => void act('wait')}>{t('networkWait.waitAgain')}</Button>
          : <Button size="sm" variant="ghost" disabled={busy} data-testid="mission-network-wait-pause" onClick={() => void act('pause')}>{t('networkWait.pause')}</Button>}
        <Button size="sm" variant="ghost" disabled={busy} data-testid="mission-network-wait-cancel" onClick={() => void act('cancel')}>{t('networkWait.cancel')}</Button>
      </div>
    </section>
  )
}
