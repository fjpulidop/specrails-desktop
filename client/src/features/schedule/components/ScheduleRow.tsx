// The row of the left column, above Plugins: when the next ones start, and whether something waits for the person.

import { CalendarClock } from 'lucide-react'
import type { ReactNode } from 'react'
import { LiveDot } from '../../../components/ui/live-dot'
import { runStateLook } from '../../../components/ui/run-state/run-state'
import { cn } from '../../../lib/utils'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { isHeldForPerson } from '../lib/view'
import { heading, shortWhen } from '../lib/when'
import { spoken } from '../lib/words'

export function ScheduleRow({ active, expanded, className, indicator, onOpen }: { active: boolean; /** The column is wide: folded, only the icon and its mark are seen. */ expanded: boolean; className: string; indicator: ReactNode; onOpen: () => void }) {
  const { s, clock, language } = useWords(), view = useSchedule(({ view }) => view)
  // A list whose hour limit has passed is still at work while one of its Specs finishes.
  const working = view?.groups.filter(({ moment, counts }) => moment === 'working' || counts.working > 0) ?? [], next = view?.groups.find(({ moment }) => moment === 'ahead')
  const busy = working.reduce((sum, { counts }) => sum + counts.working, 0)
  // What is missing before the next hour, or what is on hold in the one that works: by the morning, Pending has it.
  const needs = working.reduce((sum, { moment, counts }) => sum + (moment === 'working' ? counts.needsYou : 0), 0) || (next?.counts.needsYou ?? 0)
  const isHeld = working.some(isHeldForPerson), at = next ? Date.parse(next.startsAt) : 0, short = working.length ? s('row.now') : next ? shortWhen(clock, at) : ''
  const said = spoken([working.length ? (busy ? s('row.working', { count: busy }) : s('now.title')) : next ? s('row.next', { when: heading(clock, at) }) : '', needs ? s('sum.needsYou', { count: needs }) : isHeld ? s('state.waitsForYou') : ''], language)
  const mark = needs > 0 || isHeld ? <span className={cn('h-1.5 w-1.5 rounded-full', runStateLook('needs-input').dot)} /> : working.length > 0 ? <LiveDot size="xs" tone="info" /> : null
  return (
    <button type="button" onClick={onOpen} aria-current={active ? 'page' : undefined} aria-label={s('title')} aria-description={said || undefined} title={(expanded ? said : spoken([s('title'), said], language)) || undefined} data-testid="arc-nav-schedule" className={className}>
      {active && indicator}
      <span className="relative shrink-0"><CalendarClock className="h-4 w-4" aria-hidden />{!expanded && mark && <span className="absolute -right-1 -top-1" aria-hidden>{mark}</span>}</span>
      {expanded && <>
        <span className="min-w-0 flex-1 truncate text-left text-xs">{s('title')}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-label font-normal text-muted-foreground" aria-hidden>{mark}<span className="num">{short}</span></span>
      </>}
    </button>
  )
}
