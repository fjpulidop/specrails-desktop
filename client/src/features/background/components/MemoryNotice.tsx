import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Power } from 'lucide-react'
import { formatBytes } from '../lib/format-bytes'
import { shutdownResourceDevice, type RunawayProcess } from '../lib/app-resources-api'

/** Below this, swapped memory is noise and not shown. */
const SHOWN_SWAP_BYTES = 64 * 1024 * 1024

/** "28 GB in swap" for memory compressed or swapped out (not in RAM), or null when it is negligible. */
export function useSwappedLabel(): (bytes: number | undefined) => string | null {
  const { t } = useTranslation('resources')
  return (bytes) => (bytes && bytes >= SHOWN_SWAP_BYTES ? t('memoryNotice.swapped', { size: formatBytes(bytes) }) : null)
}

/**
 * A process of a simulator/emulator holding far more memory than it should (a leak inside the device, e.g.
 * its Spotlight): what it holds, and Shut down when the device is known (it boots again on the next test).
 * Server: server/modules/terminals/domain/mission-resources.ts `runawayProcess`.
 */
export function MemoryNotice({ runaway, deviceId, device }: { runaway: RunawayProcess; deviceId?: string; device: string }) {
  const { t } = useTranslation('resources')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const shutDown = async () => {
    if (!deviceId) return
    setState('busy')
    try { await shutdownResourceDevice(deviceId); setState('done') } catch { setState('failed') }
  }
  const total = formatBytes(runaway.bytes + runaway.swappedBytes)
  return <div role="status" data-testid="resources-runaway" className="mt-1 flex items-start gap-2 rounded-control border border-accent-warning/40 bg-accent-warning/10 px-2 py-1.5 text-caption text-foreground">
    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden />
    <div className="min-w-0 flex-1 space-y-1">
      <p>{t('memoryNotice.runaway', { process: runaway.name, size: total, swapped: formatBytes(runaway.swappedBytes) })}</p>
      {state === 'done' && <p className="text-muted-foreground">{t('memoryNotice.done', { device })}</p>}
      {state === 'failed' && <p className="text-destructive">{t('memoryNotice.failed')}</p>}
    </div>
    {deviceId && state !== 'done' && <button type="button" onClick={() => void shutDown()} disabled={state === 'busy'} data-testid="resources-runaway-shutdown"
      aria-label={t('memoryNotice.shutDownLabel', { device })}
      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-control border border-border/60 px-2 text-caption text-foreground hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
      {state === 'busy' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Power className="h-3 w-3" aria-hidden />}
      {t('memoryNotice.shutDown')}
    </button>}
  </div>
}
