import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Power } from 'lucide-react'
import { shutdownResourceDevice } from '../lib/app-resources-api'

/**
 * Shut down for a simulator/emulator Tapflow runs, whoever launched it: it turns the device off, so it
 * stops taking memory and CPU.
 */
export function DeviceActions({ device, deviceId }: { device: string; deviceId: string }) {
  const { t } = useTranslation('resources')
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState<'off' | 'failed' | null>(null)
  const shutDown = async () => {
    setBusy(true); setState(null)
    try { await shutdownResourceDevice(deviceId); setState('off') } catch { setState('failed') } finally { setBusy(false) }
  }
  const button = 'inline-flex h-6 items-center gap-1 rounded-control border border-border/60 px-2 text-caption text-foreground hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'
  return <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid="device-actions">
    {state !== 'off' && <button type="button" className={button} disabled={busy} onClick={() => void shutDown()} aria-label={t('memoryNotice.shutDownLabel', { device })} data-testid="device-shutdown">
      {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Power className="h-3 w-3" aria-hidden />}{t('memoryNotice.shutDown')}
    </button>}
    {state && <span role="status" className={state === 'failed' ? 'text-caption text-destructive' : 'text-caption text-muted-foreground'}>
      {state === 'off' ? t('memoryNotice.done', { device }) : t('devices.failed')}
    </span>}
  </div>
}
