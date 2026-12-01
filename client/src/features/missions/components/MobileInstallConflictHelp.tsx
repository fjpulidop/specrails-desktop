// ─── An installed app in the way of the install (tapflow) ─────────────────────
// Shown under a Test in Mobile Device run whose APK the device refused because of
// an app it already has (OpenSpec change `explain-android-install-conflict`).
// One way on: remove that app from the device and run again. It says what is lost
// (the app's data on that device) and runs only when the person presses it.

import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react'
import { runMobileTestAgain, type RunInstallConflict } from '../lib/mobile-signing'

export interface MobileInstallConflictHelpProps {
  projectId: string
  runId: string
  conflict: RunInstallConflict
  /** Starts the run again removing `uninstall` first (default: the same target as `runId`); resolves to the new run's id. */
  restart?: (options: { uninstall: string }) => Promise<string>
  onRestarted?: (runId: string) => void
}

export function MobileInstallConflictHelp({ projectId, runId, conflict, restart, onRestarted }: MobileInstallConflictHelpProps) {
  const { t } = useTranslation('agent')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [restarted, setRestarted] = useState(false)
  const inFlight = useRef(false)

  const remove = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError(null)
    try {
      const next = await (restart ?? ((options) => runMobileTestAgain(projectId, runId, options)))({ uninstall: conflict.package })
      setRestarted(true)
      onRestarted?.(next)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('mobileInstallConflict.failed'))
      inFlight.current = false
    } finally {
      setBusy(false)
    }
  }

  if (restarted) return <p data-testid="mobile-install-conflict" data-state="restarted" className="mt-2 text-xs text-muted-foreground">{t('mobileInstallConflict.restarted')}</p>
  return (
    <div data-testid="mobile-install-conflict" data-state="choices" className="mt-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2.5 text-xs">
      <p className="font-medium text-foreground">{t('mobileInstallConflict.title', { device: conflict.device })}</p>
      <p className="mt-1 leading-4 text-muted-foreground">
        {conflict.kind === 'signature'
          ? t('mobileInstallConflict.bodySignature', { package: conflict.package })
          : t('mobileInstallConflict.bodyPermission', { package: conflict.package, permission: conflict.permission ?? '' })}
      </p>
      <div className="mt-2">
        <button type="button" data-agent-interactive data-testid="mobile-install-conflict-uninstall" disabled={busy} onClick={() => void remove()}
          className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
          {t('mobileInstallConflict.uninstall', { package: conflict.package })}
        </button>
        <p className="mt-1 flex items-start gap-1 leading-4 text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" aria-hidden />
          {t('mobileInstallConflict.uninstallDoes', { package: conflict.package, device: conflict.device })}
        </p>
      </div>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </div>
  )
}
