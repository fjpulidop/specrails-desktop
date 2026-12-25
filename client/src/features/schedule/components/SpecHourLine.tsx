// In the panel of a Spec and in the card of a chain: when it starts by itself, with how many, what is missing, and the way to change it. After a night that left it, why, and what can be done about it.

import { CalendarClock } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { OverflowActions, type OverflowActionItem } from '../../../components/ui/overflow-actions'
import { cn } from '../../../lib/utils'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { useScheduleActs } from '../hooks/useScheduleActs'
import { useSpecHour, useSpecLeft, type SpecHour } from '../hooks/useSpecHour'
import { firstLack, lackWords, missedWords, startsWords } from '../lib/said'
import { allLeft, leftOf, type Scheduled } from '../lib/view'
import { isTonight, when } from '../lib/when'
import { sentences } from '../lib/words'
import { FixButton } from './FixButton'
import { WaitsActs } from './WaitsActs'

export function HourLine({ projectId, what, className }: { projectId: string; what: Scheduled; className?: string }) {
  const ahead = useSpecHour(projectId, what), left = useSpecLeft(projectId, what), row = ahead ?? left
  return row ? <Line {...row} isLeft={!ahead} className={className} /> : null
}
export const SpecHourLine = ({ projectId, specId }: { projectId: string; specId: number }) => <HourLine projectId={projectId} what={{ spec: specId }} className="rounded-card border px-3" />

function Line({ group, item, isLeft, className }: SpecHour & { isLeft: boolean; className?: string }) {
  const { view } = useSchedule(), words = useWords(), { s, clock, language } = words, { acts, dialogs } = useScheduleActs(view, words), navigate = useNavigate()
  const at = Date.parse(group.startsAt), others = allLeft(group.items.filter(({ state }) => state === 'waiting')) - leftOf(item), lack = firstLack(item), isForTonight = isTonight(clock, at)
  const [first, second, buttons]: [string, string, ReactNode] = isLeft
    ? [s(item.state === 'missed' ? 'spec.missed' : 'spec.halfway', { when: when(clock, at) }), item.reason ? missedWords(item.reason, group, words, item.state !== 'missed') : '', <WaitsActs item={item} group={group} words={words} acts={acts} />]
    : [sentences([startsWords(group, words), others > 0 && s('spec.with', { count: others })], language), lack ? lackWords(lack, isForTonight, words, group.endsAt) : '', lack?.person ? <FixButton item={item} lack={lack} group={group} words={words} acts={acts} /> : null]
  const menu: OverflowActionItem[] = [
    { id: 'move', label: s('act.move'), onSelect: () => acts.move([item], group) },
    ...(item.state === 'launched' ? [] : [{ id: 'remove', label: s(!isLeft && isForTonight ? 'act.remove_tonight' : 'act.remove'), hint: s(item.chain ? 'act.removeChainHint' : 'act.removeHint'), destructive: true, onSelect: () => acts.remove(item) }]),
  ]
  return (
    <div className={cn('border-border/50 py-2.5', className)} data-testid="spec-hour" data-left={isLeft || undefined}>
      <div className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-body text-foreground">{first}{' '}
            <button type="button" onClick={() => navigate('/schedule')} className="rounded-[4px] font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s('spec.seeList')}</button></p>
          {second || buttons ? <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">{second && <p className="text-body text-foreground">{second}</p>}{buttons && <span className="flex flex-wrap gap-2">{buttons}</span>}</div>
            : <p className="text-label font-normal text-muted-foreground">{s('spec.buildingTakesOut')}</p>}
        </div>
        <OverflowActions label={s('act.more', { name: item.title })} items={menu} />
      </div>
      {dialogs}
    </div>
  )
}
