import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, ArrowDown, ArrowRight, ArrowUp, AlertCircle, ChevronUp, MoreHorizontal, Tag, Trash2, X } from 'lucide-react'
import { getActiveProjectId } from '../../../lib/api'
import { cn } from '../../../lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu'
import type { LocalTicket, TicketPriority } from '../../../types'
import { useSpecSummaries } from '../hooks/useSpecSummaries'
import { CARD_MOVE_LABEL, isJiraBackedTicket, sharedCardMoves } from '../lib/ticket-status-moves'
import { BULK_PRIORITIES, labelsOf, type SpecBulkHandlers } from '../lib/bulk-actions'

interface SpecsBulkBarProps {
  selected: LocalTicket[]
  handlers: SpecBulkHandlers
  onClear: () => void
  /** Gives the selected ones an hour. Absent: the board cannot (another computer has the project). */
  onSchedule?: () => void
}

const PRIORITY_ICON: Record<TicketPriority, React.ReactNode> = {
  critical: <AlertCircle className="h-3.5 w-3.5 text-destructive" aria-hidden />,
  high: <ArrowUp className="h-3.5 w-3.5 text-accent-warning" aria-hidden />,
  medium: <ArrowRight className="h-3.5 w-3.5 text-accent-warning" aria-hidden />,
  low: <ArrowDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />,
}

const barButton = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50'

function Heading({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pb-1 pt-1.5 text-caption font-semibold text-muted-foreground" aria-hidden>{children}</div>
}

/**
 * Floating bulk bar of the specs board: shown while at least one spec is
 * selected. Every action is a menu or button that hands the selected ids to the
 * host's handlers (see SpecBulkHandlers) — nothing here talks to the server.
 */
export function SpecsBulkBar({ selected, handlers, onClear, onSchedule }: SpecsBulkBarProps) {
  const { t } = useTranslation('specs')
  const specs = useSpecSummaries(getActiveProjectId())
  const ids = selected.map((s) => s.id)
  const count = ids.length
  const jiraIds = selected.filter((s) => isJiraBackedTicket(s, handlers.jiraConnected)).map((s) => s.id)
  const local = selected.filter((s) => !jiraIds.includes(s.id))
  const localIds = local.map((s) => s.id)
  const moves = sharedCardMoves(local, specs)
  const present = labelsOf(selected)
  const addable = handlers.allLabels.filter((l) => !selected.every((s) => (s.labels ?? []).includes(l)))

  // Label and Priority menus: shown as their own buttons when the board is wide, folded into "More" when it is narrow.
  const labelItems = (prefix: string) => (
    <>
      {addable.length === 0 && present.length === 0 && <p className="px-2 py-1.5 text-caption text-muted-foreground">{t('bulk.noLabels')}</p>}
      {addable.length > 0 && <Heading>{t('bulk.labelAdd')}</Heading>}
      {addable.map((label) => (
        <DropdownMenuItem key={`add-${label}`} data-testid={`${prefix}-add-${label}`} onSelect={() => { void handlers.onLabel(ids, label, 'add') }}>
          {label}
        </DropdownMenuItem>
      ))}
      {addable.length > 0 && present.length > 0 && <DropdownMenuSeparator />}
      {present.length > 0 && <Heading>{t('bulk.labelRemove')}</Heading>}
      {present.map((label) => (
        <DropdownMenuItem key={`rm-${label}`} data-testid={`${prefix}-remove-${label}`} onSelect={() => { void handlers.onLabel(ids, label, 'remove') }}>
          {label}
        </DropdownMenuItem>
      ))}
    </>
  )
  const priorityItems = (prefix: string) => BULK_PRIORITIES.map((priority) => (
    <DropdownMenuItem key={priority} data-testid={`${prefix}-${priority}`} onSelect={() => { void handlers.onPriority(ids, priority) }}>
      {PRIORITY_ICON[priority]}
      <span className="capitalize">{t(`priority.${priority}`)}</span>
    </DropdownMenuItem>
  ))

  // Jira workflow statuses load when the Move to menu opens with Jira-backed specs selected.
  const [jiraStatuses, setJiraStatuses] = useState<{ state: 'idle' | 'loading' | 'error' | 'ready'; names: string[] }>({ state: 'idle', names: [] })
  const loadingRef = useRef(false)
  const loadJira = useCallback(() => {
    if (loadingRef.current) return
    loadingRef.current = true
    setJiraStatuses((s) => ({ ...s, state: 'loading' }))
    handlers.loadJiraStatuses().then(
      (names) => setJiraStatuses({ state: 'ready', names }),
      () => setJiraStatuses({ state: 'error', names: [] }),
    ).finally(() => { loadingRef.current = false })
  }, [handlers])

  // Arrow keys move between the bar's controls (WAI-ARIA toolbar).
  const barRef = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
    // Controls hidden by the board's width (container queries) are not stops.
    const items = Array.from(barRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []).filter((el) => getComputedStyle(el).display !== 'none')
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (index === -1) return
    e.preventDefault()
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  return (
    // The wrapper spans the board and is the size container: the bar itself is as wide as its content, so it cannot measure itself.
    <div className="@container pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t('bulk.toolbarLabel', { count })}
      aria-orientation="horizontal"
      data-testid="specs-bulk-bar"
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
      className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-panel border border-border bg-popover p-1 text-popover-foreground shadow-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2"
    >
      <span className="shrink-0 px-2.5 text-caption font-semibold tabular-nums text-foreground" role="status" data-testid="specs-bulk-count">
        {t('bulk.count', { count })}
      </span>
      {/* Clearing sits next to the count so it is never the part that gets cut off on a narrow board. */}
      <button type="button" className={cn(barButton, 'px-2 text-muted-foreground')} onClick={onClear} data-testid="specs-bulk-clear" aria-label={t('bulk.clearTitle')} title={t('bulk.clearTitle')}>
        <X className="h-3.5 w-3.5" aria-hidden />
        <span className="hidden @[36rem]:inline" aria-hidden>{t('bulk.clear')}</span>
      </button>
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />

      {onSchedule && <button type="button" className={barButton} onClick={onSchedule} data-testid="specs-bulk-schedule" aria-label={t('schedule:board.schedule')}><CalendarClock className="h-3.5 w-3.5" aria-hidden /><span className="hidden @[26rem]:inline" aria-hidden>{t('schedule:board.schedule')}</span></button>}
      <DropdownMenu onOpenChange={(open) => { if (open && jiraIds.length > 0 && jiraStatuses.state === 'idle') loadJira() }}>
        <DropdownMenuTrigger className={barButton} data-testid="specs-bulk-move">
          {t('bulk.moveTo')}
          <ChevronUp className="h-3 w-3 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" aria-label={t('bulk.moveTo')} className="max-h-72 min-w-[13rem] overflow-y-auto">
          {localIds.length > 0 && (
            <>
              <Heading>{t('bulk.statusLocal', { count: localIds.length })}</Heading>
              {moves.length === 0 && <p className="px-2 py-1.5 text-caption text-muted-foreground">{t('bulk.noStatuses')}</p>}
              {moves.map((status) => (
                <DropdownMenuItem
                  key={status}
                  data-testid={`specs-bulk-move-local-${status}`}
                  onSelect={() => { void handlers.onStatus(localIds, { kind: 'local', status }) }}
                >
                  {t(CARD_MOVE_LABEL[status])}
                </DropdownMenuItem>
              ))}
            </>
          )}
          {localIds.length > 0 && jiraIds.length > 0 && <DropdownMenuSeparator />}
          {jiraIds.length > 0 && (
            <>
              <Heading>{t('bulk.statusJira', { count: jiraIds.length })}</Heading>
              {jiraStatuses.state === 'loading' && <p className="px-2 py-1.5 text-caption text-muted-foreground" role="status">{t('bulk.loadingStatuses')}</p>}
              {jiraStatuses.state === 'error' && <p className="px-2 py-1.5 text-caption text-destructive" role="alert">{t('bulk.statusesFailed')}</p>}
              {jiraStatuses.state === 'ready' && jiraStatuses.names.length === 0 && <p className="px-2 py-1.5 text-caption text-muted-foreground">{t('bulk.noStatuses')}</p>}
              {jiraStatuses.state === 'ready' && jiraStatuses.names.map((name) => (
                <DropdownMenuItem
                  key={name}
                  data-testid={`specs-bulk-move-jira-${name}`}
                  onSelect={() => { void handlers.onStatus(jiraIds, { kind: 'jira', status: name }) }}
                >
                  {name}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger className={cn(barButton, 'hidden @[36rem]:inline-flex')} data-testid="specs-bulk-label">
          <Tag className="h-3.5 w-3.5" aria-hidden />
          {t('bulk.label')}
          <ChevronUp className="h-3 w-3 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" aria-label={t('bulk.label')} className="max-h-72 min-w-[13rem] overflow-y-auto">
          {labelItems('specs-bulk-label')}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger className={cn(barButton, 'hidden @[36rem]:inline-flex')} data-testid="specs-bulk-priority">
          {t('bulk.priority')}
          <ChevronUp className="h-3 w-3 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" aria-label={t('bulk.priority')}>
          {priorityItems('specs-bulk-priority')}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Narrow board: Label and Priority fold into one menu. */}
      <DropdownMenu>
        <DropdownMenuTrigger className={cn(barButton, '@[36rem]:hidden')} data-testid="specs-bulk-more">
          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
          {t('bulk.more')}
          <ChevronUp className="h-3 w-3 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" aria-label={t('bulk.more')} className="max-h-72 min-w-[13rem] overflow-y-auto">
          <Heading>{t('bulk.label')}</Heading>
          {labelItems('specs-bulk-more-label')}
          <DropdownMenuSeparator />
          <Heading>{t('bulk.priority')}</Heading>
          {priorityItems('specs-bulk-more-priority')}
        </DropdownMenuContent>
      </DropdownMenu>

      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <button type="button" className={cn(barButton, 'text-destructive hover:text-destructive')} onClick={() => { void handlers.onDelete(ids) }} data-testid="specs-bulk-delete">
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
        {t('bulk.delete')}
      </button>
    </div>
    </div>
  )
}
