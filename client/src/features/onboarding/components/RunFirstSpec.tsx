import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Film, Loader2, Play, RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { cn } from '../../../lib/utils'
import { launchFirstSpec } from '../lib/sample-api'
import type { SampleLaunch } from '../lib/sample-model'
import { SampleCostStatement } from './SampleCostStatement'

interface RunFirstSpecProps {
  projectId: string
  specId: number | null
  launch: SampleLaunch
  /** Where it stands once it was started, from here or from anywhere else. */
  standing: 'started' | 'stopped' | 'delivered' | null
  onLaunched: () => void
  onWatchRecording: () => void
  onRecheck: () => Promise<unknown>
}

/**
 * The single "Build the first Spec" call to action, with its cost beside it. The
 * provider was validated before this is offered; when none is ready the same
 * place offers the recorded run instead of a run that would fail.
 */
export function RunFirstSpec({ projectId, specId, launch, standing, onLaunched, onWatchRecording, onRecheck }: RunFirstSpecProps) {
  const { t } = useTranslation('onboarding')
  const [state, setState] = useState<'idle' | 'launching' | 'error' | 'over_budget'>('idle')
  const [detail, setDetail] = useState<string | null>(null)
  const [rechecking, setRechecking] = useState(false)

  if (standing) {
    return <p className={cn('text-body', standing === 'stopped' ? 'text-accent-warning' : 'text-accent-success')} role="status" data-testid="sample-launched">{t(`run.${standing}`, { low: launch.estimate.minutes[0], high: launch.estimate.minutes[1] })}</p>
  }

  if (!launch.ready) {
    return (
      <div className="space-y-2" data-testid="sample-fallback">
        <p className="text-body text-muted-foreground">{t(launch.reason === 'not_signed_in' ? 'run.notSignedIn' : 'run.noProvider')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onWatchRecording} className="gap-1.5" data-testid="watch-recording">
            <Film className="size-3.5" aria-hidden />{t('run.watchRecording')}
          </Button>
          <Button size="sm" variant="ghost" disabled={rechecking} onClick={() => { setRechecking(true); void onRecheck().finally(() => setRechecking(false)) }} className="gap-1.5" data-testid="recheck-providers">
            <RefreshCw className={cn('size-3.5', rechecking && 'motion-safe:animate-spin')} aria-hidden />{t('run.recheck')}
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">{t('run.recordingNote')}</p>
      </div>
    )
  }

  const { preset } = launch
  async function run() {
    if (specId === null) return
    setState('launching')
    setDetail(null)
    const outcome = await launchFirstSpec(projectId, specId, preset)
    if (outcome.ok) { setState('idle'); onLaunched(); return }
    setState(outcome.code === 'over_budget' ? 'over_budget' : 'error')
    setDetail(outcome.detail ?? null)
  }

  return (
    <div className="space-y-2.5" data-testid="sample-run">
      <SampleCostStatement preset={preset} estimate={launch.estimate} />
      <Button onClick={() => { void run() }} disabled={state === 'launching' || specId === null} className="gap-1.5" data-testid="run-first-spec">
        {state === 'launching' ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
        {state === 'launching' ? t('run.launching') : t('run.cta')}
      </Button>
      {state === 'over_budget' && <p className="text-caption text-destructive" role="alert" data-testid="sample-run-error">{t('run.overBudget')}</p>}
      {state === 'error' && <p className="text-caption text-destructive" role="alert" data-testid="sample-run-error">{detail ? t('run.failedDetail', { detail }) : t('run.failed')}</p>}
    </div>
  )
}
