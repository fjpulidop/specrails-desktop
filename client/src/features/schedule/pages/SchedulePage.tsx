// Scheduled rails: what works now, what starts next, how the last night went. The one place to look at all of it, of every project.

import { CalendarClock, ChevronRight, Plus } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RailTrack } from '../../../components/brand/RailTrack'
import { Button } from '../../../components/ui/button'
import { EmptyState } from '../../../components/ui/empty-state'
import { LoadError } from '../../../components/ui/load-error'
import { PageHeader } from '../../../components/ui/page-header'
import { cn } from '../../../lib/utils'
import { MissionComputerSelector } from '../../cloud-profiles/components/MissionComputer'
import { GroupHead } from '../components/GroupHead'
import { ItemList } from '../components/ItemList'
import { useKeepFocus } from '../hooks/useKeepFocus'
import { PlaceProvider, useChosenPlace, usePlace, usePlaceReading } from '../hooks/usePlace'
import { isMoving, useSchedule, useWords } from '../hooks/useSchedule'
import { lookAgain, useScheduleActs } from '../hooks/useScheduleActs'
import { pageGroups } from '../lib/page-groups'
import { COLUMNS, SHARED } from '../lib/row-grid'
import type { SchedulePlace } from '../lib/places'
import { goneWords } from '../lib/said'
import { NO_ANSWER } from '../lib/schedule-api'
import { needsPerson, type GroupView, type ItemView } from '../lib/view'
import { heading, hourOf, sentence, soon } from '../lib/when'

/** A list that is not what matters now: its hour, one line of how it stands, and all of it at a press. */
function Folded({ title, note, level = 2, children }: { title: string; note?: ReactNode; level?: 2 | 3; children: () => ReactNode }) {
  const [isOpen, setOpen] = useState(false), id = useId(), Heading = `h${level}` as 'h2' | 'h3'
  return (
    <section>
      <Heading><button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className="-ml-1 flex max-w-full items-center gap-2 rounded-control px-1 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform', isOpen && 'rotate-90')} aria-hidden />
        <span className="text-strong text-foreground">{title}</span>
        {note && !isOpen && <span className="num min-w-0 truncate text-label font-normal text-muted-foreground">{note}</span>}
      </button></Heading>
      <div id={id} hidden={!isOpen} className={cn('pb-4 pl-5 pt-2', COLUMNS)}>{isOpen && children()}</div>
    </section>
  )
}

/** A look asks the agent for real: not more often than this. */
const OLD_LOOK_MS = 5 * 60_000
/** What was missing may be there by now: it is looked at again when the page opens, and when its window comes to the front. Of another computer, when the person says so: whoever put it right is at that one. */
function useLookAgain(isRead: boolean, place: SchedulePlace): void {
  useEffect(() => {
    if (!isRead || place.computer) return
    const look = (): void => {
      const old = place.store.get().view!.groups.flatMap(({ items }) => items.filter((item) => needsPerson(item) && Date.now() - Date.parse(item.lookedAt ?? '') > OLD_LOOK_MS))
      if (old.length) void lookAgain(place, old)
    }
    look()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [isRead, place])
}

/** Of this computer, or of another one of the person: the page is the same, and nothing of one stays on screen when they look at the other. */
export default function SchedulePage() {
  const { place, others, choose } = useChosenPlace(), id = place.computer?.id ?? null
  return <PlaceProvider place={place}><OfComputer key={id ?? 'here'} chooser={others.length > 0 && <MissionComputerSelector look="field" computers={others} chosen={id} onChoose={(computer) => choose(computer?.id ?? null)} />} /></PlaceProvider>
}

/** How another computer was the last time that it said it: nothing tells here that something changed there. */
function AsOf() {
  const { store } = usePlace(), { failed, why, isReading, readAt } = useSchedule(), { s, clock } = useWords()
  const said = isReading ? s('there.asking') : failed ? s(NO_ANSWER[why as keyof typeof NO_ANSWER] ?? 'loadFailed') : ''
  return (
    <p role="status" className="-mt-3 mb-4 flex flex-wrap items-baseline gap-x-2 text-label font-normal text-muted-foreground" data-testid="schedule-as-of">
      <span className={cn(failed && !isReading && 'text-accent-warning')}>{[said, s('there.asOf', { time: hourOf(clock, readAt) })].filter(Boolean).join(' ')}</span>
      {!isReading && <button type="button" onClick={() => void store.refresh()} className="rounded-[4px] font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s('there.readAgain')}</button>}
    </p>
  )
}

function OfComputer({ chooser }: { chooser: ReactNode }) {
  const { t: cloud } = useTranslation('cloudProfiles'), place = usePlace(), { computer, store } = place, state = useSchedule(), { view, failed, why } = state, words = useWords(), { s, clock, language } = words
  const { acts, dialogs, openDialog, actedAt } = useScheduleActs(view, words), page = useRef<HTMLDivElement>(null)
  useKeepFocus(page, actedAt, s('a11y.changed'))
  useLookAgain(!!view, place)
  usePlaceReading(place, isMoving(state))
  const goToFirst = useCallback(() => { const row = page.current?.querySelector<HTMLElement>('[data-testid="schedule-item"][data-state="needs-input"]'); row?.scrollIntoView({ block: 'center' }); (row?.querySelector<HTMLElement>('[data-fix]') ?? row)?.focus() }, [])
  const groups = useMemo(() => view && pageGroups(view, clock.now), [view, clock.now])
  const nameOf = (group: GroupView): string => sentence(heading(clock, Date.parse(group.startsAt)), language)
  const live = (group: GroupView): ItemView[] => group.items.filter(({ state }) => state !== 'left')

  /** Everything of a list under its head. */
  const body = (group: GroupView, title: string, options: { note?: string | null; level?: 2 | 3; isTitled?: boolean } = {}): ReactNode => {
    const gone = group.items.filter(({ state }) => state === 'left')
    return <>
      <GroupHead title={title} note={options.note} level={options.level} isTitled={options.isTitled} group={group} view={view!} words={words} acts={acts} onNeeds={goToFirst} />
      {live(group).length > 0 && <ItemList items={live(group)} group={group} name={nameOf(group)} words={words} acts={acts} />}
      {gone.length > 0 && (
        <details className="mt-2 text-label font-normal text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s('gone.title', { count: gone.length })}</summary>
          <ul className="mt-1 space-y-1 pl-4">{gone.map((item) => <li key={item.id}><span className="text-foreground">{'spec' in item.what ? `#${item.what.spec} ` : ''}{item.title}</span>{' · '}{goneWords(item.reason!, words)}</li>)}</ul>
        </details>
      )}
    </>
  }
  /** The fold has its name already. */
  const folded = (group: GroupView): ReactNode => body(group, nameOf(group), { isTitled: false })
  const counted = ({ counts }: GroupView): string => [counts.needsYou ? s('sum.needsYou', { count: counts.needsYou }) : '', counts.ready ? s('folded.ready', { count: counts.ready }) : '', counts.waiting ? s('sum.waiting', { count: counts.waiting }) : '', computer ? computer.name : cloud('computers.here')].filter(Boolean).join(' · ')
  const night = ({ counts }: GroupView): string => [counts.delivered && s('sum.delivered', { count: counts.delivered }), counts.stopped && s('sum.stopped', { count: counts.stopped }), counts.behind && s('sum.notStarted', { count: counts.behind }), counts.missed && s('sum.missed', { count: counts.missed })].filter(Boolean).join(', ')

  const places = view ? s('now.places', { ...view.places, count: view.places.most }) : ''
  const isEmpty = !!groups && !view!.groups.length && !view!.byHand.length, work = groups?.working ?? []
  const hands = (items: ItemView[], name: string, isHourSaid = false): ReactNode => <ItemList items={items} group={null} name={name} words={words} acts={acts} isHourSaid={isHourSaid} />
  return (
    <div ref={page} tabIndex={-1} data-testid="schedule-page" className="@container/schedule h-full overflow-y-auto outline-none">
      <div className="px-4 pb-6">
        <PageHeader className="flex-nowrap items-start py-6 @3xl/schedule:items-center" title={s('title')} description={s('subtitle')}
          actions={<div className="flex items-center gap-2">{chooser}{!isEmpty && view && <Button type="button" className="gap-1.5" onClick={() => openDialog()}><Plus className="h-4 w-4" aria-hidden />{s('schedule')}</Button>}</div>} />
        {computer && view && <AsOf />}
        {failed && view && !computer && <p role="status" className="mb-4 text-label font-normal text-accent-warning">{s('offline', { time: hourOf(clock, Date.parse(view.at)) })}</p>}
        {!view && !failed && <div className="flex h-40 flex-col items-center justify-center gap-3"><RailTrack running className="w-16" aria-label={s(computer ? 'there.asking' : 'loading')} />{computer && <p className="text-label font-normal text-muted-foreground" aria-hidden>{s('there.asking')}</p>}</div>}
        {!view && failed && <LoadError message={s(NO_ANSWER[why as keyof typeof NO_ANSWER] ?? 'loadFailed')} onRetry={() => void store.refresh()} testId="schedule-load-error" />}
        {isEmpty && <EmptyState className="mt-2" icon={<CalendarClock className="h-5 w-5" />} title={s('empty.title')} description={s('empty.body')} action={<Button type="button" onClick={() => openDialog()}>{s('schedule')}</Button>} learnMore="scheduledRails" />}
        {groups && !isEmpty && <div className={cn('space-y-7', COLUMNS)}>
          {(work.length > 0 || groups.handAtWork.length > 0) && (
            <section className={SHARED}>
              {work.length === 1 && !groups.handAtWork.length ? body(work[0]!, s('now.title'), { note: places }) : <>
                <h2 className="flex flex-wrap items-baseline gap-x-2 pb-3 text-title text-foreground">{s('now.title')}<span className="num text-label font-normal tracking-normal text-muted-foreground">{places}</span></h2>
                <div className={cn('space-y-5', SHARED)}>
                  {work.map((group) => <div key={group.id} className={SHARED}>{body(group, nameOf(group), { level: 3 })}</div>)}
                  {groups.handAtWork.length > 0 && hands(groups.handAtWork, s('now.title'))}
                </div>
              </>}
            </section>
          )}
          {groups.last && <section className={SHARED}>{body(groups.last, nameOf(groups.last))}</section>}
          {groups.handEnded.length > 0 && (
            <section className={SHARED}>
              <h2 className="pb-3 text-title text-foreground">{groups.handEnded.length === 1 ? s('byHand.one', { time: hourOf(clock, Date.parse(groups.handEnded[0]!.specs[0]!.launchedAt ?? view!.at)) }) : s('byHand.many')}</h2>
              {hands(groups.handEnded, s('byHand.many'), groups.handEnded.length === 1)}
            </section>
          )}
          {groups.next?.isOpen && <section className={SHARED}>{body(groups.next.group, nameOf(groups.next.group), { note: soon(clock, Date.parse(groups.next.group.startsAt)) })}</section>}
          <div className="-mt-1 space-y-2">
            {groups.next && !groups.next.isOpen && <Folded title={nameOf(groups.next.group)} note={counted(groups.next.group)}>{() => folded(groups.next!.group)}</Folded>}
            {groups.later.map((group) => <Folded key={group.id} title={nameOf(group)} note={counted(group)}>{() => folded(group)}</Folded>)}
            {groups.earlier.length > 0 && <Folded title={s('earlier')}>{() => <div className="space-y-2">{groups.earlier.map((group) => <Folded key={group.id} level={3} title={nameOf(group)} note={night(group)}>{() => folded(group)}</Folded>)}</div>}</Folded>}
          </div>
        </div>}
      </div>
      {dialogs}
    </div>
  )
}
