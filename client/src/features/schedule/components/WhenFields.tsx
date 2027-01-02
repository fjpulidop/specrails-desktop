// The hour, until when, and how much: each with its label above, two in a row. The same ones in the dialog of the page and in the ones that launch.

import { Laptop, Plus } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DateInput } from '../../../components/ui/date-input'
import { Input } from '../../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Switch } from '../../../components/ui/switch'
import { TimeInput } from '../../../components/ui/time-input'
import { cn } from '../../../lib/utils'
import { usePlace } from '../hooks/usePlace'
import { dayOf, daysFrom, instantOf } from '../lib/hours'
import { amountOf, bareAmount, percentOf } from '../lib/money'
import { chosenOf, isLater, startingAt, type Draft } from '../lib/plan'
import type { Words } from '../lib/said'
import type { Choices } from '../lib/view'
import { dateOf, dayName, phrase, sentence } from '../lib/when'

/** A label and, under it, its control. */
export function Field({ label, htmlFor, children, hint, className }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-label font-normal text-muted-foreground">{label}</label>
      <div className="flex min-h-8 flex-wrap items-center gap-2">{children}</div>{hint}
    </div>
  )
}
export const HINT = 'mt-1.5 text-pretty text-caption text-muted-foreground'
/** Two fields in a row; on a narrow window, one. */
export const FIELDS = 'grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2'
const WHOLE = 'sm:col-span-2', LINK = 'rounded-[4px] text-label font-normal text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const Problem = ({ id, children }: { id?: string; children: ReactNode }) => <p id={id} role="alert" className="mt-1.5 text-caption text-destructive">{children}</p>

type Which = 'near' | 'next' | 'other'
/** `isBare`: without its label, where something above says what it is. */
export function DayField({ draft, onChange, words, isBare = false }: { draft: Draft; onChange: (draft: Draft) => void; words: Words; isBare?: boolean }) {
  const { s, clock, language } = words, id = useId(), { now } = clock, today = dayOf(now), tomorrow = daysFrom(today, 1)
  const which: Which = draft.day === today ? 'near' : draft.day === tomorrow ? 'next' : 'other', chosen = chosenOf(draft, now)
  // Its date is always there: at 0:40 nobody knows which day «tomorrow» is.
  const nameOf = (day: string): string => { const at = instantOf(day, draft.time || '23:30'); return s('dialog.dayWithDate', { day: sentence(dayName(clock, at) ?? '', language), date: dateOf(clock, at, 'short') }) }
  const fields = <>
    <Select value={which} onValueChange={(value) => onChange(startingAt(draft, { day: value === 'near' ? today : value === 'next' ? tomorrow : daysFrom(today, 2) }))}>
      <SelectTrigger aria-label={s('dialog.day')} className="min-w-0 flex-1 text-body"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="near">{nameOf(today)}</SelectItem><SelectItem value="next">{nameOf(tomorrow)}</SelectItem><SelectItem value="other">{s('dialog.otherDay')}</SelectItem></SelectContent>
    </Select>
    {which === 'other' && <DateInput value={draft.day} min={today} aria-label={s('dialog.day')} className="h-8 min-w-0 flex-1" onChange={(event) => { if (event.target.value) onChange(startingAt(draft, { day: event.target.value })) }} />}
    <TimeInput id={id} value={draft.time} aria-label={s('dialog.time')} aria-invalid={chosen.isPast || undefined} aria-describedby={chosen.isPast ? `${id}-past` : undefined} className="h-8 text-body" onChange={(event) => onChange(startingAt(draft, { time: event.target.value }))} />
  </>
  const under = chosen.isPast ? <Problem id={`${id}-past`}>{s('dialog.passed')}</Problem> : chosen.isShifted ? <p className={HINT}>{s('dialog.shifted', { at: phrase(clock, 'at', chosen.startsAt) })}</p> : undefined
  return isBare ? <div><div className="flex flex-wrap items-center gap-2">{fields}</div>{under}</div> : <Field label={s('dialog.starts')} htmlFor={id} hint={under} className={which === 'other' ? WHOLE : undefined}>{fields}</Field>
}

const SHARES = [10, 20, 30, 40, 50]
/**
 * `asks`: `spend`, when only the limits can still be changed. `spent`: what they have used already, when the figure does not go over it.
 * `isWhereChosen`: the computer is chosen above, and it is not said again.
 */
export function LimitFields({ draft, onChange, words, count, choices, asks = 'all', spent = null, isWhereChosen = false }: { draft: Draft; onChange: (draft: Draft) => void; words: Words; count: number; choices: Pick<Choices, 'estimate' | 'silent' | 'dailyLimit'> | null; asks?: 'all' | 'spend'; spent?: number | null; isWhereChosen?: boolean }) {
  const { t } = useTranslation('cloudProfiles'), { computer } = usePlace(), { s, clock, language } = words, id = useId(), chosen = chosenOf(draft, clock.now), each = choices?.estimate?.perSpecUsd, all = each ? each * count : 0, isSpending = !draft.isWithoutLimit
  // It opens with the limit they reached: until they write another one it is said, and it is not a mistake of theirs.
  const below = spent === null ? '' : s('dialog.spendBelow', { spent: amountOf(spent, language) }), isWrong = chosen.isSpendWrong || (spent !== null && draft.isSpendTyped)
  const isOver = !!each && count > 0 && !chosen.isSpendWrong && isSpending && all > chosen.spendUsd!
  const crossesMidnight = dayOf(chosen.startsAt) !== dayOf(chosen.endsAt), limited = (change: Partial<Draft>): void => onChange({ ...draft, ...change, isLimited: true })
  const shares = draft.keepFree === null || SHARES.includes(draft.keepFree) ? SHARES : [...SHARES, draft.keepFree].sort((a, b) => a - b)
  return <>
    {asks === 'all' && <Field label={s('dialog.limitHour')} htmlFor={`${id}-end`} hint={chosen.isEndWrong ? <Problem id={`${id}-end-wrong`}>{s('dialog.limitBefore')}</Problem> : undefined}>
      <TimeInput id={`${id}-end`} value={draft.endTime} title={s('dialog.limitHourHint')} aria-invalid={chosen.isEndWrong || undefined} aria-describedby={chosen.isEndWrong ? `${id}-end-wrong` : undefined} className="h-8 w-full text-body" onChange={(event) => onChange({ ...draft, endTime: event.target.value, isEndTyped: true })} />
    </Field>}
    {!draft.isWithoutPlan && <Field label={s('dialog.keepFree')} htmlFor={`${id}-free`}>
      <Select value={String(draft.keepFree ?? 0)} onValueChange={(value) => limited({ keepFree: Number(value) || null })}>
        <SelectTrigger id={`${id}-free`} className="num text-body" data-testid="schedule-keep-free"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="0">{s('dialog.keepFreeNone')}</SelectItem>{shares.map((share) => <SelectItem key={share} value={String(share)}>{percentOf(share, language)}</SelectItem>)}</SelectContent>
      </Select>
    </Field>}
    {asks === 'all' && !isWhereChosen && <Field label={s('dialog.where')}><span className="flex min-w-0 items-center gap-2 text-body text-foreground"><Laptop className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 truncate">{computer?.name ?? t('computers.here')}</span></span></Field>}
    {!isSpending ? <button type="button" onClick={() => limited({ isWithoutLimit: false, spend: draft.spend || '20' })} className={cn(LINK, 'flex w-fit items-center gap-1.5', isWhereChosen && !draft.isWithoutPlan ? 'h-8 self-end' : cn(WHOLE, 'py-0.5'))} data-testid="schedule-add-spend"><Plus className="h-3.5 w-3.5" aria-hidden />{s('dialog.addSpend')}</button>
      : <Field className={WHOLE} label={s('dialog.spend')} htmlFor={`${id}-spend`} hint={<>
        {isWrong ? <Problem id={`${id}-spend-wrong`}>{chosen.isSpendWrong ? s('dialog.spendInvalid') : below}</Problem> : below && <p id={`${id}-spend-wrong`} className={HINT}>{below}</p>}
        <p className={HINT}>{s('dialog.mayPass')}{each && count > 0 && <> {s('dialog.estimate', { count, each: amountOf(each, language), all: bareAmount(Math.max(1, Math.round(all)), language) })}</>}</p>
        {isOver && <p className={cn(HINT, 'text-accent-warning')}>{s('dialog.overLimit')}</p>}
        {choices?.silent.map((agent) => <p key={agent} className={HINT}>{s('dialog.noCost', { agent })}</p>)}
        {choices?.dailyLimit && crossesMidnight && <p className={HINT}>{s('dialog.midnight')}</p>}
      </>}>
        <Input id={`${id}-spend`} type="number" inputMode="decimal" min={1} step={1} value={draft.spend} aria-invalid={isWrong || undefined} aria-describedby={`${id}-spend-unit${isWrong || below ? ` ${id}-spend-wrong` : ''}`} autoFocus={asks === 'spend'} onFocus={asks === 'spend' ? (event) => event.currentTarget.select() : undefined}
          onChange={(event) => limited({ spend: event.target.value, isSpendTyped: true })} className="num h-8 w-20 text-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive" />
        <span id={`${id}-spend-unit`} className="text-body text-muted-foreground">{s('dialog.spendInAll')}</span>
        <button type="button" onClick={() => limited({ isWithoutLimit: true, isSpendTyped: undefined })} className={cn(LINK, 'ml-auto')}>{s('dialog.removeSpend')}</button>
      </Field>}
    {asks === 'all' && isLater(draft, clock.now) && (
      <div className={WHOLE}>
        <span className="flex w-full items-center justify-between gap-3 text-body text-foreground"><span id={`${id}-awake`}>{s('dialog.keepAwake')}</span><Switch checked={draft.isAwakeFromNow} aria-labelledby={`${id}-awake`} onCheckedChange={(isAwakeFromNow) => onChange({ ...draft, isAwakeFromNow })} /></span>
        <p className={cn(HINT, 'mt-0.5')}>{s('dialog.keepAwakeHint')}</p>
      </div>
    )}
  </>
}
