// ─── A locked device (tapflow) ────────────────────────────────────────────────
// Shown under a Test in Mobile Device run whose app was installed and could not
// start because the device has a screen lock nobody entered since it booted
// (OpenSpec change `explain-locked-android-device`). Two steps: open the device
// to unlock it there, then run again. Specrails never unlocks a device.

import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, LockKeyhole, RotateCw, Smartphone } from 'lucide-react'
import { runMobileTestAgain, type RunLockedDevice } from '../lib/mobile-signing'

export interface MobileLockedDeviceHelpProps {
  projectId: string
  runId: string
  device: RunLockedDevice
  /** Opens the device's window, where the person enters the PIN or pattern. */
  onOpen: (device: RunLockedDevice) => void
  /** Starts the run again (default: the same target as `runId`); resolves to the new run's id. */
  restart?: () => Promise<string>
  onRestarted?: (runId: string) => void
}

export function MobileLockedDeviceHelp({ projectId, runId, device, onOpen, restart, onRestarted }: MobileLockedDeviceHelpProps) {
  const { t } = useTranslation('agent')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [restarted, setRestarted] = useState(false)
  const inFlight = useRef(false)

  const again = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError(null)
    try {
      const next = await (restart ?? (() => runMobileTestAgain(projectId, runId)))()
      setRestarted(true)
      onRestarted?.(next)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('mobileLockedDevice.failed'))
      inFlight.current = false
    } finally {
      setBusy(false)
    }
  }

  if (restarted) return <p data-testid="mobile-locked-device" data-state="restarted" className="mt-2 text-xs text-muted-foreground">{t('mobileLockedDevice.restarted')}</p>
  const button = 'inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60'
  return (
    <div data-testid="mobile-locked-device" data-state="choices" className="mt-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2.5 text-xs">
      <p className="flex items-center gap-1.5 font-medium text-foreground"><LockKeyhole className="h-3.5 w-3.5" aria-hidden />{t('mobileLockedDevice.title', { device: device.name })}</p>
      <p className="mt-1 leading-4 text-muted-foreground">{t('mobileLockedDevice.body', { device: device.name })}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" data-agent-interactive data-testid="mobile-locked-device-open" onClick={() => onOpen(device)} className={button}>
          <Smartphone className="h-3.5 w-3.5" aria-hidden />{t('mobileLockedDevice.open', { device: device.name })}
        </button>
        <button type="button" data-agent-interactive data-testid="mobile-locked-device-again" disabled={busy} onClick={() => void again()} className={button}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCw className="h-3.5 w-3.5" aria-hidden />}{t('mobileLockedDevice.again')}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </div>
  )
}
