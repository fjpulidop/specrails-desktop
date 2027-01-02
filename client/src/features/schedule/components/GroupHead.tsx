// The head of a list: how its Specs stand, counted; where and until when; and whether the computer will be there.

import { AlertTriangle, Coffee, Play, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { OverflowActions, type OverflowActionItem } from '../../../components/ui/overflow-actions'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { announce } from '../../../lib/announce'
import { cn } from '../../../lib/utils'
import type { Acts } from '../lib/acts'
import { amountOf, bareAmount, percentOf } from '../lib/money'
import { holdWords, type Words } from '../lib/said'
import { needsPerson, waitingOnRail, type GroupView, type Hold, type ScheduleView } from '../lib/view'
import { hourOf, phrase, range, soon, zones } from '../lib/when'
import { money } from './Facts'
import { AgainButton } from './WaitsActs'

const LINK = 'rounded-[4px] font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** `onNeeds`: goes to the first one that needs the person. */
export function Sum({ group, words, onNeeds, className }: { group: GroupView; words: Words; onNeeds: () => void; className?: string }) {
  const { s, clock } = words, { counts, moment } = group, before = phrase(clock, 'before', Date.parse(group.startsAt))
  // Something is missing that only they put right; or it waits for them to say what becomes of it.
  const forYou = moment === 'ahead' ? s('sum.needsYouBefore', { count: counts.needsYou, before }) : s(group.items.some(needsPerson) ? 'sum.needsYou' : 'sum.waitsForYou', { count: counts.needsYou })
  const parts: Array<{ state: RunState; text: string; onClick?: () => void } | false> = [
    counts.needsYou > 0 && { state: 'needs-input', text: forYou, onClick: onNeeds },
    counts.ready > 0 && { state: 'queued', text: s('sum.ready', { count: counts.ready }) },
    counts.working > 0 && { state: 'working', text: s('sum.working', { count: counts.working }) },
    counts.paused > 0 && { state: 'paused', text: s('sum.paused', { count: counts.paused }) },
    counts.waiting > 0 && { state: 'queued', text: s('sum.waiting', { count: counts.waiting }) },
    counts.delivered > 0 && { state: 'review', text: moment === 'over' && counts.mergeable ? s('sum.join', { first: s('sum.delivered', { count: counts.delivered }), second: s('sum.mergeable', { count: counts.mergeable }) }) : s('sum.delivered', { count: counts.delivered }) },
    counts.stopped > 0 && { state: 'blocked', text: s('sum.stopped', { count: counts.stopped }) },
    counts.behind > 0 && { state: 'queued', text: s('sum.notStarted', { count: counts.behind }) },
    counts.missed > 0 && { state: 'stopped', text: s('sum.missed', { count: counts.missed }) },
  ]
  return (
    <ul className={cn('mb-1.5 flex flex-wrap gap-x-5 gap-y-1 text-strong font-medium tracking-normal', className)}>
      {parts.map((part) => part && <li key={part.text} className="flex items-center gap-1.5">
        <RunStateGlyph state={part.state} size="md" />
        {part.onClick ? <button type="button" onClick={part.onClick} title={s('sum.goTo')} className={cn(LINK, 'num text-left')}>{part.text}</button> : <span className="num">{part.text}</span>}
      </li>)}
    </ul>
  )
}

const Line = ({ icon: Icon, tone, children }: { icon: LucideIcon; tone?: string; children: ReactNode }) => (
  <p className="mt-1 flex items-start gap-1.5 text-label font-normal text-muted-foreground"><Icon className={cn('mt-px h-3.5 w-3.5 shrink-0', tone)} aria-hidden /><span className="min-w-0">{children}</span></p>
)

/** «no empieza nada después de las 7:00 · deja libre un 20 % del plan · Cambiar»; and, of what has begun, since when and what it has cost. */
function WhereParts({ group, words, lead = [], onChange }: { group: GroupView; words: Words; lead?: Array<string | null | undefined>; onChange?: () => void }) {
  const { s, clock, language } = words, start = Date.parse(group.startsAt), isAhead = group.moment === 'ahead', isOver = group.moment === 'over'
  const after = s('where.until', { after: phrase(clock, 'after', Date.parse(group.endsAt)) }), spent = group.spentUsd > 0 ? money(group.spentUsd, group.about, words) : ''
  const hours = isAhead ? [after] : isOver ? [group.endedAt ? range(clock, start, Date.parse(group.endedAt)) : phrase(clock, 'since', start)] : [phrase(clock, 'since', start), after]
  const free = group.keepFree === null || isOver ? '' : s('where.keepFree', { free: percentOf(group.keepFree, language) })
  const spend = group.spendUsd === null ? (isAhead && !free ? s('where.noLimit') : spent) : isAhead ? s('where.spend', { amount: amountOf(group.spendUsd, language) }) : s('where.spent', { spent: spent || amountOf(0, language), limit: bareAmount(group.spendUsd, language) })
  const used = group.planSpent.map(({ agent, window, used: percent }) => s(`where.planSpent.${window === 'session' ? 'window' : window}`, { agent, used: percentOf(percent, language) }))
  const parts = [...lead, ...hours, free, ...used, spend, group.silent && (group.spendUsd !== null || spent) ? s('where.partSpent', { agent: group.silent }) : ''].filter(Boolean)
  // Each one goes whole to the next line.
  return <span className="text-label font-normal tracking-normal text-muted-foreground">{parts.map((part, index) => <span key={part}><span className="num inline-block">{part}{(onChange || index < parts.length - 1) && ' ·'}</span> </span>)}{onChange && <><button type="button" onClick={onChange} className={LINK}>{s('where.change')}</button></>}</span>
}

/** What the computer needs in order to be there: said wherever something is given an hour. */
export function AwakeLine({ awake, isAsked = true, words: { s }, onTurnOn }: { awake: ScheduleView['awake']; isAsked?: boolean; words: Words; onTurnOn?: () => void }) {
  if (!isAsked) return <Line icon={Coffee}>{s('awake.notAsked')}</Line>
  const isBad = awake === 'cannot' || awake === 'off' || awake === 'battery'
  return <Line icon={isBad ? AlertTriangle : Coffee} tone={isBad ? 'text-accent-warning' : undefined}>{s(`awake.${awake}`)}{awake === 'off' && onTurnOn && <> <button type="button" onClick={onTurnOn} className={LINK}>{s('awake.turnOn')}</button></>}</Line>
}

/** What comes back by itself, or once the person has signed in: whoever knows that it is there does not wait for the next try. */
const CAN_TRY: ReadonlySet<Hold['code']> = new Set(['quota', 'quotaNoHour', 'network', 'provider', 'engine', 'signin'])
const TRYING_MS = 60_000
/** One on its rail is tried, and with it every one that waits for the same; with none on a rail, what waits to begin is looked at. Until something is known, and for a minute at most, it says that it is trying. */
function TryAgain({ group, words: { clock }, acts, isLink = false }: { group: GroupView; words: Words; acts: Acts; isLink?: boolean }) {
  const { t } = useTranslation('inbox'), [triedAt, setTriedAt] = useState(0), [isTrying, setTrying] = useState(false), onRail = waitingOnRail(group)
  useEffect(() => {
    if (!isTrying) return
    const timer = window.setTimeout(() => setTrying(false), TRYING_MS)
    return () => window.clearTimeout(timer)
  }, [isTrying])
  const press = (): void => {
    if (isTrying) return
    setTriedAt(Date.now()); setTrying(true); announce(t('trying'))
    if (onRail) void acts.retry(onRail.item, onRail.spec).then((isAsked) => { if (!isAsked) setTrying(false) })
    else void acts.look(group.items.filter(({ lacks }) => lacks.length)).finally(() => setTrying(false))
  }
  const shared = { type: 'button', 'aria-busy': isTrying || undefined, onClick: press, children: t(isTrying ? 'trying' : 'actions.retry') } as const, last = triedAt > 0 && !isTrying && t('engine.lastTry', { time: hourOf(clock, triedAt) })
  return isLink ? <>{' '}<button {...shared} className={LINK} />{last && ` · ${last}`}</>
    : <><Button size="sm" variant="outline" {...shared} />{last && <span className="num text-label font-normal text-muted-foreground">{last}</span>}</>
}

/** What holds the whole list, said once. Quiet when there is nothing to do about it; with its button when there is. */
function HoldLine({ group, words, acts }: { group: GroupView; words: Words; acts: Acts }) {
  const { s } = words, hold = group.hold!
  const act = hold.code === 'spend' ? { label: s('act.raise'), go: () => acts.raise(group) }
    : hold.code === 'sameCause' && group.moment === 'working' ? { label: s('act.goOn'), go: () => acts.goOn(group) }
    : hold.code === 'signin' && hold.command && !acts.isThere ? { label: s('act.signin'), go: () => acts.signIn(group.items[0]!.project.id, hold.agent, hold.command!) } : null
  if (!act && hold.code !== 'signin') return <p className="num mb-1.5 text-label font-normal text-muted-foreground">{holdWords(hold, group, words)}{CAN_TRY.has(hold.code) && <TryAgain group={group} words={words} acts={acts} isLink />}</p>
  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="text-body text-foreground">{holdWords(hold, group, words)}</p>
      {act && <Button type="button" size="sm" variant="secondary" title={hold.code === 'signin' ? s('act.signinHint') : undefined} onClick={act.go}>{act.label}</Button>}
      {CAN_TRY.has(hold.code) && <TryAgain group={group} words={words} acts={acts} />}
    </div>
  )
}

/** With more rows than these, how they stand is counted too. */
const FEW = 6
/** `isTitled`: false inside a fold, whose own heading says the name already. */
export function GroupHead({ title, note, group, view, words, acts, level = 2, isTitled = true, onNeeds }: { title: string; note?: string | null; group: GroupView; view: ScheduleView; words: Words; acts: Acts; level?: 2 | 3; isTitled?: boolean; onNeeds: () => void }) {
  const { s, clock } = words, isOver = group.moment === 'over', isAhead = group.moment === 'ahead', Title = `h${level}` as 'h2' | 'h3', zone = zones(clock, Date.parse(group.startsAt), group.timeZone), aside = [note, zone].filter(Boolean).join(' · ')
  // Of a night in which nothing began there is no hour and no spend to tell.
  const hasBegun = group.items.some(({ state }) => state === 'launched')
  const waiting = group.items.filter(({ state }) => state === 'waiting'), left = group.items.filter(({ waits }) => waits)
  const menu: OverflowActionItem[] = isOver ? [] : [
    { id: 'change', label: s('act.change'), onSelect: () => acts.change(group) },
    { id: 'add', label: s('act.add'), onSelect: () => acts.add(group) },
    ...(waiting.length ? [{ id: 'remove', label: s('act.removeAll'), hint: s('act.removeAllHint'), destructive: true, onSelect: () => acts.removeAll(group) }] : []),
  ]
  // At work it is said only when something is wrong with it.
  const isAsked = Date.parse(group.awakeFrom) <= clock.now, isAwakeSaid = !isOver && (isAhead && !isAsked ? true : view.awake !== 'plugged' && view.awake !== 'desktop')
  // Before its hour, few rows say by themselves how they stand, and its head is one line. That it has to be left plugged in is said when it is given its hour.
  const isPlain = isAhead && isTitled, isCounted = !isPlain || group.items.length > FEW || !!group.hold
  const where = (!isOver || hasBegun) && <WhereParts group={group} words={words} lead={isPlain ? [note, soon(clock, Date.parse(group.startsAt)), zone] : []} onChange={isAhead ? () => acts.change(group) : undefined} />
  const sum = isCounted && <Sum group={group} words={words} onNeeds={onNeeds} className={cn(!isTitled && 'mt-1.5')} />
  // The buttons are beside its name, and in a fold beside its counts; everything else has the whole width.
  return (
    <header className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 pb-3">
      {isTitled ? <Title className={cn('flex min-h-7 flex-wrap items-baseline gap-x-2 text-foreground', level === 3 ? 'text-strong' : 'text-title')}>{title}{isPlain ? where : aside && <span className="num text-label font-normal tracking-normal text-muted-foreground">{aside}</span>}</Title> : sum}
      <div className="col-span-2 row-start-2 min-w-0">
        {isTitled ? sum : aside && <p className="num text-label font-normal text-muted-foreground">{aside}</p>}
        {group.hold && <HoldLine group={group} words={words} acts={acts} />}
        {!isPlain && where && <p>{where}</p>}
        {isAwakeSaid && <AwakeLine awake={view.awake} isAsked={isAsked} words={words} onTurnOn={acts.keepAwake} />}
      </div>
      <div className="col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-1 self-start">
        {isAhead && waiting.length > 0 && <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => acts.launchNow(waiting, group)}><Play className="h-3.5 w-3.5" aria-hidden />{s('act.launchNow')}</Button>}
        {isOver && left.length > 1 && <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <Button type="button" size="sm" variant="outline" onClick={() => acts.launchNow(left, group)}>{s('act.launchNow')}</Button>
          <AgainButton items={left} group={group} words={words} acts={acts} />
        </div>}
        <OverflowActions label={s('act.more', { name: title })} items={menu} testId="schedule-group-more" className="h-7 w-6" />
      </div>
    </header>
  )
}
