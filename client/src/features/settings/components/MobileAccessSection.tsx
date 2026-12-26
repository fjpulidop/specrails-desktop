import { lazy, Suspense, useEffect, useState, useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Smartphone, ShieldCheck, Trash2, Globe } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { LoadError } from '../../../components/ui/load-error'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { SettingsCard } from './SettingsCard'
import { MobileDeviceProjects } from './MobileDeviceProjects'
import { useMountOnOpen } from '../../../hooks/useMountOnOpen'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { sinceWords } from '../../cloud-profiles/lib/cloud-words'
import { pairedPhones, unpairPhone, type PairedPhone } from '../lib/paired-phones'

// The QR encode/scan libraries (qrcode.react, jsqr) load with the pairing dialog.
const PairWebCompanionModal = lazy(() => import('./PairWebCompanionModal').then(m => ({ default: m.PairWebCompanionModal })))

import { notifyError } from '../../../lib/notify-error'
interface MobileStatus {
  enabled: boolean
  running: boolean
  port: number
  certFingerprint: string | null
  desktopName: string
}

const isWindows = typeof navigator !== 'undefined' && /Win/i.test(navigator.platform)

function shortFp(fp: string | null): string {
  if (!fp || fp.length < 16) return fp ?? '—'
  return `${fp.slice(0, 8)}…${fp.slice(-8)}`
}

/** Desktop-wide "Mobile companion" settings: enable the gateway, pair/revoke devices,
 *  rotate the cert identity. Loopback + auth enforced server-side. */
export function MobileAccessSection() {
  const { t } = useTranslation('settings')
  const [status, setStatus] = useState<MobileStatus | null>(null)
  const [devices, setDevices] = useState<PairedPhone[] | 'unknown' | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [webPairOpen, setWebPairOpen] = useState(false)
  const webPairMounted = useMountOnOpen(webPairOpen)
  const phonesInCloud = useCloud((cloud) => cloud.computers.some(({ phone, state }) => phone && state === 'approved'))

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/mobile/status')
      if (r.ok) setStatus((await r.json()) as MobileStatus)
    } catch { /* ignore */ }
  }, [])

  const loadDevices = useCallback(async () => {
    // What was read before still says more than nothing.
    try { setDevices(await pairedPhones()) } catch { setDevices((before) => before ?? 'unknown') }
  }, [])

  useEffect(() => {
    void loadStatus()
    void loadDevices()
  }, [loadStatus, loadDevices])

  // Live-refresh the device list when a device pairs (incl. the serverless web
  // companion, which registers a beat after the QR exchange) or is revoked.
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  useEffect(() => {
    const id = 'mobile-access-devices'
    registerHandler(id, (msg) => {
      const t = (msg as { type?: string } | null)?.type
      if (t === 'mobile.device_paired' || t === 'mobile.device_revoked' || t === 'mobile.device_updated') void loadDevices()
    })
    return () => unregisterHandler(id)
  }, [registerHandler, unregisterHandler, loadDevices])

  async function toggleEnabled(): Promise<void> {
    if (!status) return
    setBusy(true)
    try {
      const path = status.enabled ? 'disable' : 'enable'
      const r = await fetch(`/api/mobile/${path}`, { method: 'POST' })
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `HTTP ${r.status}`)
      }
      setStatus((await r.json()) as MobileStatus)
    } catch (e) {
      notifyError(
        status.enabled ? t('mobile.disableFailed') : t('mobile.enableFailed'),
        { detail: (e as Error).message, retry: () => void toggleEnabled() },
      )
    } finally {
      setBusy(false)
    }
  }

  async function revoke(phone: PairedPhone): Promise<void> {
    try { await unpairPhone(phone.id) } catch (e) { notifyError(t('mobile.revokeFailed', { name: phone.name }), { detail: (e as Error).message, retry: () => void revoke(phone) }) }
    void loadDevices()
  }

  async function resetIdentity(): Promise<void> {
    setBusy(true)
    try {
      const r = await fetch('/api/mobile/cert/rotate', { method: 'POST' })
      if (r.ok) setStatus((await r.json()) as MobileStatus)
      void loadDevices()
      toast.success(t('mobile.identityReset'))
    } finally {
      setBusy(false)
    }
  }

  if (!status) return <div role="status" aria-busy="true" aria-label={t('common:states.loading')} className="h-20 bg-muted/30 rounded-lg motion-safe:animate-pulse" />

  const on = status.enabled && status.running
  return (
    <SettingsCard
      title={<span className="flex items-center gap-2"><Smartphone className="h-3.5 w-3.5 text-muted-foreground" aria-hidden /> {t('mobile.heading')}</span>}
      description={t('mobile.description')}
    >

      <div className="flex items-center justify-between rounded-lg border border-border p-3">
        <div>
          <div className="text-sm font-medium">{status.enabled ? t('mobile.accessOn') : t('mobile.accessOff')}</div>
          <div className="text-xs text-muted-foreground">
            {status.running ? t('mobile.listeningOnPort', { port: status.port }) : t('mobile.notListening')}
          </div>
        </div>
        <Button variant={status.enabled ? 'outline' : 'default'} disabled={busy} onClick={toggleEnabled}>
          {status.enabled ? t('mobile.turnOff') : t('mobile.turnOn')}
        </Button>
      </div>

      {on && (
        <>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button onClick={() => setWebPairOpen(true)} className="gap-2">
                <Globe className="h-4 w-4" aria-hidden /> {t('mobile.pairWebDevice')}
              </Button>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-accent-success" aria-hidden />
              <span title={status.certFingerprint ?? ''}>{shortFp(status.certFingerprint)}</span>
              <button type="button" className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setConfirmReset(true)} disabled={busy}>{t('mobile.reset')}</button>
            </div>
          </div>

          {isWindows && (
            <p className="text-xs text-accent-warning">
              {t('mobile.windowsFirewall')}
            </p>
          )}
        </>
      )}

      {/* Turning access off cuts none of them, and they come in again once it is on: they are here, to be revoked, either way. */}
      {(on || phonesInCloud || devices === 'unknown' || !!devices?.length) && (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-muted-foreground">{t('mobile.pairedDevices')}</div>
          {devices === 'unknown' ? <LoadError message={t('mobile.devicesUnknown')} onRetry={() => void loadDevices()} testId="devices-unknown" />
            : devices?.length === 0 ? <div className="text-xs text-muted-foreground">{t('mobile.noDevices')}</div>
              : devices?.map((d) => (
                <div key={d.id} className="flex items-start justify-between rounded-md bg-muted/30 px-3 py-2">
                  <div className="text-sm">
                    {d.name} <span className="text-xs text-muted-foreground">· {d.platform} · {t('mobile.lastSeen', { when: sinceWords(d.lastSeenAt ?? d.createdAt) })}</span>
                    <MobileDeviceProjects deviceId={d.id} deviceName={d.name} allowedProjects={d.allowedProjects ?? null} onChanged={loadDevices} />
                  </div>
                  <button
                    type="button"
                    aria-label={t('mobile.revokeDevice', { name: d.name })}
                    className="rounded-sm p-1 text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => void revoke(d)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              ))}
          {phonesInCloud && <p className="text-xs text-muted-foreground" data-testid="phones-in-cloud">{t('mobile.alsoInCloud')}</p>}
        </div>
      )}

      {webPairMounted && (
        <Suspense fallback={null}>
          <PairWebCompanionModal open={webPairOpen} onClose={() => setWebPairOpen(false)} onPaired={loadDevices} />
        </Suspense>
      )}
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('mobile.resetConfirmTitle')}
        description={t('mobile.resetConfirm')}
        confirmLabel={t('mobile.reset')}
        onConfirm={() => {
          setConfirmReset(false)
          void resetIdentity()
        }}
      />
    </SettingsCard>
  )
}
