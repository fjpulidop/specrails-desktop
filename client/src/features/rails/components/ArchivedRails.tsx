// What is over on the rails: chains and Specs built alone, completed or cancelled, the
// newest first. Each one is folded in two lines; a chain unfolds into its Specs, and a
// Spec opens its conversation, or its document when it has none.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, ChevronRight, ExternalLink } from 'lucide-react'
import { RailTrack } from '../../../components/brand/RailTrack'
import { EmptyState } from '../../../components/ui/empty-state'
import { LoadError } from '../../../components/ui/load-error'
import { RunStatePill } from '../../../components/ui/run-state/run-state-pill'
import { requestOpenMission } from '../../../lib/mission-events'
import { absoluteTime, shortDay, toDate } from '../../../lib/relative-time'
import { openExternalUrl } from '../../../lib/tauri-shell'
import { cn } from '../../../lib/utils'
import { StandingPill } from '../../specs/components/spec-panel/StandingPill'
import type { ArchivedRail } from '../../specs/lib/spec-record'
import type { ArchivedRailsState } from '../hooks/useArchivedRails'

const PRESS = 'transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50'

function Row({ rail, onOpenSpec }: { rail: ArchivedRail; onOpenSpec?: (specId: number) => void }) {
  const { t } = useTranslation('specPanel')
  const [open, setOpen] = useState(false)
  const isChain = rail.kind === 'chain', day = toDate(rail.at)
  const openSpec = ({ id, conversationId }: ArchivedRail['members'][number]): void => { if (conversationId) requestOpenMission(conversationId); else onOpenSpec?.(id) }
  return (
    <li data-testid="archived-rail" data-rail-id={rail.id} data-outcome={rail.outcome}>
      <div className="flex min-w-0 items-end">
        <button type="button" aria-expanded={isChain ? open : undefined} onClick={() => { if (isChain) setOpen(!open); else openSpec(rail.members[0]!) }}
          className={cn('flex min-w-0 flex-1 flex-col gap-1 px-3 py-(--density-row-y) text-left', PRESS)}>
          <span className="flex min-w-0 items-center gap-2">
            <RunStatePill state={rail.outcome === 'completed' ? 'done' : 'stopped'} label={t(`rails.archive.${rail.outcome}`)} />
            <span className="min-w-0 flex-1 truncate text-strong text-foreground" title={rail.name}>{rail.name || t('untitled')}</span>
            <span className="num shrink-0 text-caption text-muted-foreground">{isChain ? `${rail.done}/${rail.total}` : `#${rail.id}`}</span>
            {isChain && <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden />}
          </span>
          <span className="flex min-w-0 flex-wrap gap-x-3 text-caption text-muted-foreground">
            {day && <time dateTime={rail.at} title={absoluteTime(rail.at)} className="num shrink-0">{shortDay(day, { withTime: true })}</time>}
            {rail.outcome === 'cancelled' && <span>{t('rails.archive.byYou')}</span>}
            {rail.merged && <span>{t(rail.prUrl ? 'rails.archive.merged' : 'rails.archive.mergedHere')}</span>}
          </span>
        </button>
        {rail.prUrl && (
          <button type="button" onClick={() => void openExternalUrl(rail.prUrl!)} data-testid="archived-rail-pr"
            className={cn('mb-1 mr-2 inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-muted-foreground', PRESS)}>
            <ExternalLink className="h-3 w-3" aria-hidden />{t('chain.pullRequest')}
          </button>
        )}
      </div>
      {open && (
        <ol className="divide-y divide-border/50 border-t border-border/50 bg-muted/30">
          {rail.members.map((member, index) => (
            <li key={member.id}>
              <button type="button" onClick={() => openSpec(member)} aria-label={t('chain.open', { id: member.id })} data-testid="archived-rail-spec" data-spec-id={member.id}
                className={cn('flex w-full min-w-0 items-center gap-2 px-3 py-(--density-row-y) text-left', PRESS)}>
                <span className="num w-4 shrink-0 text-right text-caption text-muted-foreground">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate text-body text-foreground">{member.title || t('untitled')}</span>
                <StandingPill state={member.state} quiet />
                <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{member.id}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

export function ArchivedRails({ rails, error, refresh, onOpenSpec }: ArchivedRailsState & { onOpenSpec?: (specId: number) => void }) {
  const { t } = useTranslation('specPanel')
  if (!rails) {
    return error ? <LoadError message={t('errors.unreachable')} onRetry={refresh} className="m-3" testId="archived-rails-error" />
      : <div className="flex h-24 items-center justify-center"><RailTrack running className="w-16" aria-label={t('loading')} /></div>
  }
  if (!rails.length) return <EmptyState className="m-3" data-testid="archived-rails-empty" icon={<Archive className="h-5 w-5" />} title={t('rails.archive.emptyTitle')} description={t('rails.archive.emptyDescription')} />
  return (
    <ul className="min-h-0 flex-1 divide-y divide-border/50 overflow-y-auto border-y border-border/50" data-testid="archived-rails">
      {rails.map((rail) => <Row key={`${rail.kind}-${rail.id}`} rail={rail} onOpenSpec={onOpenSpec} />)}
    </ul>
  )
}
