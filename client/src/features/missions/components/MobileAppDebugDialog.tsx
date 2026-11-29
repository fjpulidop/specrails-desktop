// ─── Debugging a launched app (OpenSpec change `add-mobile-app-debug`) ───
// Two views of the app a run put on a device, refreshed while open:
// - Performance: its own CPU (% of one core) and memory (iOS footprint, Android PSS) over time, with peaks and the
//   memory growth a leak shows;
// - Network (iOS): its HTTP requests rebuilt from CFNetwork's log (URL, status, time, size, errors).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, AlertCircle } from 'lucide-react'
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Switch } from '../../../components/ui/switch'
import { RailTrack } from '../../../components/brand/RailTrack'
import { cn } from '../../../lib/utils'
import { fetchAppNetwork, fetchAppPerf, formatMegabytes, type NetworkRequest, type PerfSample, type PerfSummary } from '../lib/mobile-app-debug'

const POLL_MS = 2_000
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function Metric({ title, value, detail, testId }: { title: string; value: string; detail: string; testId: string }) {
  return (
    <div data-testid={testId} className="min-w-0 rounded-lg border border-border/50 px-3 py-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="text-lg font-medium tabular-nums text-foreground">{value}</p>
      <p className="text-xs tabular-nums text-muted-foreground">{detail}</p>
    </div>
  )
}

function Chart({ samples, pick, format, title }: { samples: PerfSample[]; pick(sample: PerfSample): number | null; format(value: number): string; title: string }) {
  const data = samples.map((sample) => ({ at: sample.t, value: pick(sample) }))
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground">{title}</p>
      <div role="img" aria-label={title} className="h-24 w-full text-accent-info">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={data} margin={{ top: 4, right: 4, bottom: 2, left: 4 }}>
            <YAxis hide domain={[0, 'auto']} />
            <Tooltip
              cursor={{ stroke: 'currentColor', strokeOpacity: 0.3 }}
              contentStyle={{ background: 'hsl(var(--popover, 220 15% 12%))', border: '1px solid hsl(var(--border, 220 10% 25%))', borderRadius: 6, fontSize: 12, padding: '4px 8px' }}
              labelFormatter={(_label, payload) => (payload?.[0]?.payload?.at ? clock(payload[0].payload.at as number) : '')}
              formatter={(value) => [value === null || value === undefined ? '–' : format(Number(value)), title]}
            />
            <Line type="linear" dataKey="value" stroke="currentColor" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function PerfView({ summary, samples }: { summary: PerfSummary; samples: PerfSample[] }) {
  const { t } = useTranslation('agent')
  const percent = (value: number | null) => (value === null ? '–' : `${value.toFixed(value >= 10 ? 0 : 1)}%`)
  const growth = summary.memoryGrowthPerMinute
  return (
    <div className="space-y-3" data-testid="app-debug-perf">
      <div className="grid grid-cols-2 gap-2">
        <Metric testId="app-debug-cpu" title={t('appDebug.cpu')} value={percent(summary.cpu.now)} detail={t('appDebug.cpuDetail', { average: percent(summary.cpu.average), peak: percent(summary.cpu.peak) })} />
        <Metric testId="app-debug-memory" title={t('appDebug.memory')} value={summary.memory.now === null ? '–' : formatMegabytes(summary.memory.now)}
          detail={t('appDebug.memoryDetail', { peak: summary.memory.peak === null ? '–' : formatMegabytes(summary.memory.peak) })} />
      </div>
      {growth !== null && growth > 1024 * 1024 && (
        <p data-testid="app-debug-growth" className="flex items-start gap-1.5 text-xs leading-4 text-foreground">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden />{t('appDebug.growing', { amount: formatMegabytes(growth) })}
        </p>
      )}
      {summary.restarts > 0 && <p className="text-xs text-muted-foreground">{t('appDebug.restarts', { count: summary.restarts })}</p>}
      <Chart title={t('appDebug.cpuChart')} samples={samples} pick={(sample) => sample.cpu} format={(value) => percent(value)} />
      <Chart title={t('appDebug.memoryChart')} samples={samples} pick={(sample) => sample.memory} format={formatMegabytes} />
      <p className="text-xs leading-4 text-muted-foreground">{t('appDebug.perfHint')}</p>
    </div>
  )
}

function NetworkView({ requests }: { requests: NetworkRequest[] }) {
  const { t } = useTranslation('agent')
  if (!requests.length) return <p className="text-xs text-muted-foreground">{t('appDebug.noRequests')}</p>
  return (
    <ol className="divide-y divide-border/40 text-xs" data-testid="app-debug-requests">
      {[...requests].reverse().map((request) => {
        const failed = request.outcome === 'failure' || (request.status !== null && request.status >= 400)
        let shown = request.url ?? t('appDebug.unknownUrl')
        try { if (request.url && request.hostOnly) shown = new URL(request.url).host } catch { /* not a URL */ }
        return (
          <li key={request.id} data-testid="app-debug-request" data-failed={failed || undefined} className="grid grid-cols-[4.5rem_3rem_minmax(0,1fr)_auto] items-baseline gap-2 py-1.5">
            <span className="tabular-nums text-muted-foreground">{clock(request.at)}</span>
            <span className={cn('font-mono tabular-nums', failed ? 'text-destructive' : request.outcome === 'redirect' ? 'text-muted-foreground' : 'text-foreground')}>{request.status ?? (request.outcome === 'failure' ? t('appDebug.failed') : '…')}</span>
            <span className="min-w-0">
              <span className="block truncate font-mono text-foreground" title={request.url ?? undefined}>{shown}{request.hostOnly && <span className="text-muted-foreground"> · {t('appDebug.reused')}</span>}</span>
              {request.error && <span className="block break-words text-destructive">{request.error}</span>}
            </span>
            <span className="whitespace-nowrap text-right tabular-nums text-muted-foreground">
              {request.durationMs !== null ? `${request.durationMs} ms` : ''}{request.responseBytes !== null ? ` · ${request.responseBytes < 1024 ? `${request.responseBytes} B` : `${(request.responseBytes / 1024).toFixed(1)} KB`}` : ''}{request.cached ? ` · ${t('appDebug.cached')}` : ''}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function MobileAppDebugDialog({ projectId, runId, platforms, onClose }: { projectId: string; runId: string; platforms: Array<'ios' | 'android'>; onClose(): void }) {
  const { t } = useTranslation('agent')
  const [platform, setPlatform] = useState<'ios' | 'android'>(platforms[0] ?? 'ios')
  const [view, setView] = useState<'perf' | 'network'>('perf')
  const [failedOnly, setFailedOnly] = useState(false)
  const [perf, setPerf] = useState<{ summary: PerfSummary; samples: PerfSample[] } | null>(null)
  const [network, setNetwork] = useState<{ requests: NetworkRequest[]; digest: { total: number; failed: number } } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setProblem(null)
    const load = async () => {
      if (view === 'perf') {
        const result = await fetchAppPerf(projectId, runId, platform)
        if (!alive) return
        if (result.ok) { setPerf(result.data); setProblem(null) } else setProblem(result.error || t('appDebug.unavailable'))
      } else {
        const result = await fetchAppNetwork(projectId, runId, platform, failedOnly)
        if (!alive) return
        if (result.ok) { setNetwork(result.data); setProblem(null) } else setProblem(result.reason ? t(`appDebug.unsupported.${result.reason}`, { defaultValue: result.error }) : result.error || t('appDebug.unavailable'))
      }
    }
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [projectId, runId, platform, view, failedOnly, t])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="wide" data-testid="mobile-app-debug">
        <DialogHeader icon={<Activity className="text-accent-info" />}>
          <DialogTitle>{t('appDebug.title')}</DialogTitle>
          <DialogDescription>{t('appDebug.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<'perf' | 'network'> value={view} onChange={setView} label={t('appDebug.view')}
              options={[{ value: 'perf', label: t('appDebug.perf'), testId: 'app-debug-view-perf' }, { value: 'network', label: network ? t('appDebug.networkCount', { count: network.digest.total }) : t('appDebug.network'), testId: 'app-debug-view-network' }]} />
            {platforms.length > 1 && (
              <SegmentedControl<'ios' | 'android'> value={platform} onChange={(value) => { setPlatform(value); setPerf(null); setNetwork(null) }} label={t('deviceControls.device')}
                options={platforms.map((entry) => ({ value: entry, label: t(`mobileTest.platform.${entry}`) }))} />
            )}
            {view === 'network' && !problem && (
              <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={failedOnly} onCheckedChange={setFailedOnly} aria-label={t('appDebug.failedOnly')} data-testid="app-debug-failed-only" />{t('appDebug.failedOnly')}
              </label>
            )}
          </div>
          {problem ? <p role="status" data-testid="app-debug-problem" className="text-xs leading-4 text-muted-foreground">{problem}</p>
            : view === 'perf' && perf ? (perf.samples.length ? <PerfView summary={perf.summary} samples={perf.samples} /> : <p className="text-xs text-muted-foreground">{t('appDebug.measuring')}</p>)
            : view === 'network' && network ? <NetworkView requests={network.requests} />
            : <p role="status" data-testid="app-debug-loading" className="flex items-center gap-2 py-6 text-xs text-muted-foreground"><span aria-hidden className="w-12 shrink-0"><RailTrack running /></span>{t('appDebug.loading')}</p>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
