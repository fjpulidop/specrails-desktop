import { CalendarClock } from 'lucide-react'
import { useDesktop } from '../../../hooks/useDesktop'
import { useWords } from '../hooks/useSchedule'
import { useSpecHour } from '../hooks/useSpecHour'
import { heading, shortWhen } from '../lib/when'

/** On a card, a row or a mission: the hour at which it starts by itself. It is not its state, which stays what it was. */
export function ScheduledMark({ projectId, specId }: { /** Left out: the project that is open. */ projectId?: string; specId: number }) {
  const { s, clock } = useWords(), { activeProjectId } = useDesktop(), hour = useSpecHour(projectId ?? activeProjectId, { spec: specId })
  if (!hour) return null
  const at = Date.parse(hour.group.startsAt), said = at <= clock.now ? s('mark.itsTurn') : s('mark.title', { when: heading(clock, at) })
  return <span className="num inline-flex shrink-0 items-center gap-1 text-label font-normal text-muted-foreground" title={said} data-testid="scheduled-mark"><CalendarClock className="h-3 w-3" aria-hidden /><span aria-hidden>{shortWhen(clock, at)}</span><span className="sr-only">{said}</span></span>
}
