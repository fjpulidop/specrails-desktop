// ─── Mission flows pill ────────────────────────────────────────────────────────
// The project's app flows (Tapflow YAML UI tests in `.tapflow/flows/`) as this
// mission sees them (its Intent worktree, else the repository), beside Plan,
// Processes and Resources. Hidden when there are none. Hover shows each flow:
// what it checks, its steps (on click) and its last result; flows run only when
// asked. Server: server/modules/tapflow/adapters/flows-service.ts.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, Play, Workflow, XCircle } from 'lucide-react'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { cn } from '../../../lib/utils'
import { MOBILE_FLOWS_CHANGED_EVENT, fetchMissionFlows, runMissionFlows, type FlowView, type MobileFlowsChanged } from '../lib/mobile-flows-api'

/**
 * `workingCopy`: where the mission works now (its Intent live or not). The flows live in that working copy, so
 * they are read again when it changes (an Intent resumed after a restart: its worktree's flows come back).
 */
export function MissionFlowsPill({ projectId, conversationId, workingCopy = '' }: { projectId: string; conversationId: string; workingCopy?: string }) {
  const { t } = useTranslation('agent')
  const [flows, setFlows] = useState<FlowView[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = useRef(`${projectId}:${conversationId}`)
  key.current = `${projectId}:${conversationId}`

  const load = useCallback(async () => {
    const asked = `${projectId}:${conversationId}`
    const listed = await fetchMissionFlows(projectId, conversationId)
    if (listed && key.current === asked) setFlows(listed)
  }, [projectId, conversationId])

  useEffect(() => { setFlows([]); setError(null) }, [projectId, conversationId])
  useEffect(() => { void load() }, [load, workingCopy])
  useEffect(() => {
    const onChanged = (event: Event) => {
      const msg = (event as CustomEvent<MobileFlowsChanged>).detail
      if (msg?.projectId === projectId && (!msg.conversationId || msg.conversationId === conversationId)) void load()
    }
    window.addEventListener(MOBILE_FLOWS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(MOBILE_FLOWS_CHANGED_EVENT, onChanged)
  }, [projectId, conversationId, load])

  if (!flows.length) return null

  const run = async (files?: string[]) => {
    setRunning(files?.[0] ?? '*'); setError(null)
    const refused = await runMissionFlows(projectId, conversationId, files)
    if (refused !== null) setError(refused || t('missionFlows.runFailed'))
    setRunning(null)
  }
  const failed = flows.filter((flow) => flow.lastResult?.status === 'failed').length

  return (
    <HoverPopover
      label={t('missionFlows.title')}
      description={t('missionFlows.description')}
      testId="agent-composer-flows-popover"
      width={400}
      trigger={
        <button
          type="button"
          aria-label={t('missionFlows.open', { count: flows.length })}
          data-testid="agent-composer-flows"
          className="relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
        >
          <Workflow className="h-4 w-4 shrink-0" aria-hidden />
          <span className="hidden @min-[1120px]:inline">{t('missionFlows.button')}</span>
          <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-caption font-medium tabular-nums', failed ? 'bg-destructive/15 text-destructive' : 'bg-accent-info/15 text-accent-info')}>{flows.length}</span>
        </button>
      }
    >
      <div className="flex flex-col gap-2" data-testid="mission-flows">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{t('missionFlows.where')}</p>
          <button type="button" disabled={running !== null} onClick={() => void run()} data-testid="mission-flows-run-all"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60">
            {running === '*' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Play className="h-3 w-3" aria-hidden />}{t('missionFlows.runAll')}
          </button>
        </div>
        {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />{error}</p>}
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto pr-1">
          {flows.map((flow) => (
            <li key={flow.file} className="rounded-md border border-border/50 px-2.5 py-2 text-sm" data-flow={flow.file} data-result={flow.lastResult?.status ?? 'none'}>
              <div className="flex items-start gap-2">
                <ResultIcon flow={flow} />
                <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open === flow.file} onClick={() => setOpen(open === flow.file ? null : flow.file)}>
                  <span className="flex items-center gap-1 font-medium text-foreground">
                    <span className="truncate">{flow.name}</span>
                    <ChevronDown className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform', open === flow.file && 'rotate-180')} aria-hidden />
                  </span>
                  <span className="block text-xs leading-4 text-muted-foreground">{flow.error ?? flow.description ?? t('missionFlows.noDescription')}</span>
                </button>
                {!flow.error && (
                  <button type="button" disabled={running !== null} onClick={() => void run([flow.file])} aria-label={t('missionFlows.run', { name: flow.name })} title={t('missionFlows.run', { name: flow.name })}
                    className="rounded p-1 text-muted-foreground hover:bg-muted/40 hover:text-foreground disabled:opacity-60">
                    {running === flow.file ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
                  </button>
                )}
              </div>
              {open === flow.file && (
                <div className="mt-2 flex flex-col gap-1.5 pl-6 text-xs text-muted-foreground">
                  {flow.tags.length > 0 && <p>{flow.tags.map((tag) => `#${tag}`).join(' ')}</p>}
                  <ol className="list-decimal pl-4">{flow.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
                  {flow.lastResult?.status === 'failed' && flow.lastResult.detail && <p className="text-destructive">{flow.lastResult.detail}</p>}
                  <p className="font-mono">{`.tapflow/flows/${flow.file}`}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </HoverPopover>
  )
}

function ResultIcon({ flow }: { flow: FlowView }) {
  const { t } = useTranslation('agent')
  const status = flow.error ? 'invalid' : flow.lastResult?.status ?? 'none'
  const label = t(`missionFlows.result.${status}`)
  if (status === 'passed') return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-success" aria-label={label} />
  if (status === 'failed' || status === 'invalid') return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label={label} />
  return <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center" aria-label={label}><span className="h-2 w-2 rounded-full border border-muted-foreground" /></span>
}
