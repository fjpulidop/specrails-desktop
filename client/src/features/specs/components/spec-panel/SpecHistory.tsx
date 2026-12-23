// What changed in a Spec, when, who did it and on which computer: the newest first, closed
// until somebody asks. A line whose text is kept opens what the Spec said then (SpecVersionDialog).

import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { RailTrack } from '../../../../components/brand/RailTrack'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { LoadError } from '../../../../components/ui/load-error'
import { absoluteTime, localizedRelativeTime } from '../../../../lib/relative-time'
import { cn } from '../../../../lib/utils'
import { useSpecHistory } from '../../hooks/useSpecHistory'
import type { HistoryLine } from '../../lib/spec-history'
import { specApi } from '../../lib/spec-record-api'
import { SpecVersionDialog } from './SpecVersionDialog'
import { useSpecAction } from './spec-actions'
import { byWords, changeWords } from './spec-history-words'

const FOCUS = 'rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
const QUIET = cn('text-label text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50', FOCUS)

/** `readOnly`: another computer has the Spec, so here its history is only read. */
export function SpecHistory({ projectId, specId, readOnly, onChanged }: { projectId: string; specId: number; readOnly: boolean; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  const id = useId()
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState<HistoryLine | null>(null)
  const [clearing, setClearing] = useState(false)
  const { history, loading, failed, refresh, more } = useSpecHistory(projectId, specId, open)
  const { busy, run } = useSpecAction(refresh)
  const lines = history?.changes ?? [], others = lines.some(({ computer }) => computer)
  const row = (line: HistoryLine) => {
    const by = byWords(t, line, others)
    const words = (
      <>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body text-foreground">{changeWords(t, line)}</span>
          <span className="block break-words text-caption text-muted-foreground first-letter:uppercase">{[by, line.current ? t('history.current') : '', line.forgotten ? t('history.forgotten') : ''].filter(Boolean).join(' · ')}</span>
        </span>
        <time dateTime={line.at} title={absoluteTime(line.at)} className="num shrink-0 text-caption text-muted-foreground">{localizedRelativeTime(line.at)}</time>
      </>
    )
    return (
      <li key={line.id} data-testid="spec-history-line" data-op={line.op}>
        {line.kept
          ? <button type="button" title={t('history.look')} onClick={() => setVersion(line)} data-testid="spec-history-look" className={cn('flex w-full items-start gap-2 py-1.5 text-left transition-colors hover:bg-muted/50', FOCUS)}>{words}<ChevronRight className="mt-1 h-3 w-3 shrink-0 text-muted-foreground" aria-hidden /></button>
          : <div className="flex items-start gap-2 py-1.5 pr-5">{words}</div>}
      </li>
    )
  }
  return (
    <section aria-labelledby={id} data-testid="spec-history" className="min-w-0">
      <h3 className="text-label">
        <button id={id} type="button" aria-expanded={open} aria-controls={`${id}-lines`} onClick={() => setOpen(!open)} data-testid="spec-history-toggle" className={cn(QUIET, 'inline-flex items-center gap-1')}>
          <ChevronRight className={cn('h-3 w-3 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />{t('history.heading')}
        </button>
      </h3>
      <div id={`${id}-lines`} hidden={!open} className="mt-1.5 space-y-1.5">
        {!history && loading && <RailTrack running className="w-16" aria-label={t('loading')} />}
        {failed && <LoadError message={t('history.failed')} onRetry={refresh} className="w-full" />}
        {history?.unexplained && <p className="text-body text-muted-foreground" data-testid="spec-history-unexplained">{t('history.unexplained')}</p>}
        {history && !lines.length && <p className="text-body text-muted-foreground" data-testid="spec-history-empty">{t('history.empty')}</p>}
        {lines.length > 0 && <ul className="divide-y divide-border">{lines.map(row)}</ul>}
        {history && (history.next || history.older > 0 || (lines.length > 0 && !readOnly)) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {history.next && <button type="button" disabled={loading} onClick={more} data-testid="spec-history-more" className={QUIET}>{t('history.more')}</button>}
            {!history.next && history.older > 0 && <p className="text-caption text-muted-foreground">{t('history.older', { count: history.older })}</p>}
            {lines.length > 0 && !readOnly && <button type="button" disabled={busy !== null} onClick={() => setClearing(true)} data-testid="spec-history-clear" className={cn(QUIET, 'ml-auto')}>{t('history.clear.action')}</button>}
          </div>
        )}
      </div>
      {version && <SpecVersionDialog key={version.id} projectId={projectId} specId={specId} line={version} caption={byWords(t, version, others)} readOnly={readOnly} onClose={() => setVersion(null)} onChanged={() => { refresh(); onChanged() }} />}
      <ConfirmDialog open={clearing} onOpenChange={setClearing} title={t('history.clear.title')} description={t('history.clear.body')} confirmLabel={t('history.clear.action')}
        onConfirm={() => { setClearing(false); void run('clear-history', () => specApi.clearHistory(projectId, specId)) }} testId="spec-history-clear-confirm" confirmTestId="spec-history-clear-yes" />
    </section>
  )
}
