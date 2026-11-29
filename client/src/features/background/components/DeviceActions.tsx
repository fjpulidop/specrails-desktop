import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, MonitorSmartphone, Power } from 'lucide-react'
import { openResourceDevice, shutdownResourceDevice, type DeviceOpenRun } from '../lib/app-resources-api'

/**
 * Open and Shut down for a simulator/emulator Tapflow runs, whoever launched it (a mission, a loop, an MCP
 * client): Open shows the app its last Test in Mobile Device launched, in its device window; Shut down turns
 * the device off (it boots again on the next test). Open only when a run of Specrails launched an app there.
 */
export function DeviceActions({ device, deviceId, open, showShutDown = true }: { device: string; deviceId?: string; open?: DeviceOpenRun; showShutDown?: boolean }) {
  const { t } = useTranslation('resources')
  const [busy, setBusy] = useState<'open' | 'shutdown' | null>(null)
  const [state, setState] = useState<'opened' | 'off' | 'failed' | null>(null)
  if (!open && !(deviceId && showShutDown)) return null
  const act = async (what: 'open' | 'shutdown') => {
    setBusy(what); setState(null)
    try {
      if (what === 'open') { await openResourceDevice(open!); setState('opened') }
      else { await shutdownResourceDevice(deviceId!); setState('off') }
    } catch { setState('failed') } finally { setBusy(null) }
  }
  const button = 'inline-flex h-6 items-center gap-1 rounded-control border border-border/60 px-2 text-caption text-foreground hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'
  return <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid="device-actions">
    {open && state !== 'off' && <button type="button" className={button} disabled={busy !== null} onClick={() => void act('open')} aria-label={t('devices.openLabel', { device })} data-testid="device-open">
      {busy === 'open' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <MonitorSmartphone className="h-3 w-3" aria-hidden />}{t('devices.open')}
    </button>}
    {deviceId && showShutDown && state !== 'off' && <button type="button" className={button} disabled={busy !== null} onClick={() => void act('shutdown')} aria-label={t('memoryNotice.shutDownLabel', { device })} data-testid="device-shutdown">
      {busy === 'shutdown' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Power className="h-3 w-3" aria-hidden />}{t('memoryNotice.shutDown')}
    </button>}
    {state && <span role="status" className={state === 'failed' ? 'text-caption text-destructive' : 'text-caption text-muted-foreground'}>
      {state === 'opened' ? t('devices.opened') : state === 'off' ? t('memoryNotice.done', { device }) : t('devices.failed')}
    </span>}
  </div>
}
