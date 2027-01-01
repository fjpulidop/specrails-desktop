// The hour, until when, and how much: three rows with their label at the left. The same ones in the dialog of the page and in the ones that launch.

import { useId, type ReactNode } from 'react'
import { DateInput } from '../../../components/ui/date-input'
import { Input } from '../../../components/ui/input'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Switch } from '../../../components/ui/switch'
import { TimeInput } from '../../../components/ui/time-input'
import { cn } from '../../../lib/utils'
import { dayOf, daysFrom, instantOf } from '../lib/hours'
import { amountOf, bareAmount } from '../lib/money'
import { chosenOf, isLater, startingAt, type Draft } from '../lib/plan'
import type { Words } from '../lib/said'
import type { Choices } from '../lib/view'
import { dateOf, dayName, phrase, sentence, soon } from '../lib/when'

/** A label at the left and its control, on the same line of text. */
export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-x-3">
      <label htmlFor={htmlFor} className="text-body text-foreground">{label}</label>
      <div className="min-w-0"><div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1.5">{children}</div>{hint}</div>
    </div>
  )
}
export const HINT = 'mt-1.5 text-pretty text-caption text-muted-foreground'
const Problem = ({ id, children }: { id?: string; children: ReactNode }) => <p id={id} role="alert" className="mt-1.5 text-caption text-destructive">{children}</p>

type Which = 'near' | 'next' | 'other'
export function DayField({ draft, onChange, words, isOwnRow = true }: { draft: Draft; onChange: (draft: Draft) => void; words: Words; isOwnRow?: boolean }) {
  const { s, clock, language } = words, id = useId(), { now } = clock, today = dayOf(now), tomorrow = daysFrom(today, 1)
  const which: Which = draft.day === today ? 'near' : draft.day === tomorrow ? 'next' : 'other', chosen = chosenOf(draft, now), left = chosen.isPast ? null : soon(clock, chosen.startsAt)
  // Its date is always there: at 0:40 nobody knows which day «tomorrow» is.
  const nameOf = (day: string): string => { const at = instantOf(day, draft.time || '23:30'); return s('dialog.dayWithDate', { day: sentence(dayName(clock, at) ?? '', language), date: dateOf(clock, at, 'short') }) }
  const fields = <>
    <SegmentedControl label={s('dialog.day')} value={which} onChange={(value) => onChange(startingAt(draft, { day: value === 'near' ? today : value === 'next' ? tomorrow : daysFrom(today, 2) }))}
      options={[{ value: 'near', label: nameOf(today) }, { value: 'next', label: nameOf(tomorrow) }, { value: 'other', label: s('dialog.otherDay') }]} className="max-w-full" />
    {which === 'other' && <DateInput value={draft.day} min={today} aria-label={s('dialog.day')} onChange={(event) => { if (event.target.value) onChange(startingAt(draft, { day: event.target.value })) }} />}
    <TimeInput id={id} value={draft.time} aria-label={s('dialog.time')} aria-invalid={chosen.isPast || undefined} aria-describedby={chosen.isPast ? `${id}-past` : undefined} onChange={(event) => onChange(startingAt(draft, { time: event.target.value }))} />
    {left && <span className="num text-body text-muted-foreground">{left}</span>}
  </>
  const under = chosen.isPast ? <Problem id={`${id}-past`}>{s('dialog.passed')}</Problem> : chosen.isShifted ? <p className={HINT}>{s('dialog.shifted', { at: phrase(clock, 'at', chosen.startsAt) })}</p> : undefined
  return isOwnRow ? <Field label={s('dialog.when')} htmlFor={id} hint={under}>{fields}</Field> : <div><div className="flex flex-wrap items-center gap-2">{fields}</div>{under}</div>
}

/** `asks`: `spend`, when only the limit can still be changed. `spent`: what they have used already, when the figure does not go over it. */
export function LimitFields({ draft, onChange, words, count, choices, asks = 'all', spent = null }: { draft: Draft; onChange: (draft: Draft) => void; words: Words; count: number; choices: Pick<Choices, 'estimate' | 'silent' | 'dailyLimit' | 'planAtDawn'> | null; asks?: 'all' | 'spend'; spent?: number | null }) {
  const { s, p, clock, language } = words, id = useId(), chosen = chosenOf(draft, clock.now), each = choices?.estimate?.perSpecUsd, all = each ? each * count : 0
  // It opens with the limit they reached: until they write another one it is said, and it is not a mistake of theirs.
  const below = spent === null ? '' : s('dialog.spendBelow', { spent: amountOf(spent, language) }), isWrong = chosen.isSpendWrong || (spent !== null && draft.isSpendTyped)
  const isOver = !!each && count > 0 && !draft.isWithoutLimit && !chosen.isSpendWrong && all > chosen.spendUsd!
  const crossesMidnight = dayOf(chosen.startsAt) !== dayOf(chosen.endsAt)
  return <>
    {asks === 'all' && <Field label={s('dialog.limitHour')} htmlFor={`${id}-end`} hint={chosen.isEndWrong ? <Problem id={`${id}-end-wrong`}>{s('dialog.limitBefore')}</Problem> : undefined}>
      <TimeInput id={`${id}-end`} value={draft.endTime} aria-invalid={chosen.isEndWrong || undefined} aria-describedby={chosen.isEndWrong ? `${id}-end-wrong` : `${id}-end-hint`} onChange={(event) => onChange({ ...draft, endTime: event.target.value, isEndTyped: true })} />
      <span id={`${id}-end-hint`} className="text-body text-muted-foreground">{s('dialog.limitHourHint')}</span>
    </Field>}
    <Field label={s('dialog.spend')} htmlFor={`${id}-spend`} hint={<>
      {isWrong ? <Problem id={`${id}-spend-wrong`}>{chosen.isSpendWrong ? s('dialog.spendInvalid') : below}</Problem> : below && <p id={`${id}-spend-wrong`} className={HINT}>{below}</p>}
      {asks === 'spend' && <p className={HINT}>{s('dialog.mayPass')}</p>}
      {each && count > 0 && <p className={HINT}>{s('dialog.estimate', { count, each: amountOf(each, language), all: bareAmount(Math.max(1, Math.round(all)), language) })}</p>}
      {isOver && <p className={cn(HINT, 'text-accent-warning')}>{s('dialog.overLimit')}</p>}
      {choices?.silent.map((agent) => <p key={agent} className={HINT}>{s('dialog.noCost', { agent })}</p>)}
      {choices?.dailyLimit && crossesMidnight && <p className={HINT}>{s('dialog.midnight')}</p>}
      {choices?.planAtDawn && <p className={HINT}>{s('dialog.planAtDawn')}</p>}
    </>}>
      <Input id={`${id}-spend`} type="number" inputMode="decimal" min={1} step={1} disabled={draft.isWithoutLimit} value={draft.isWithoutLimit ? '' : draft.spend} aria-invalid={isWrong || undefined} aria-describedby={`${id}-spend-unit${isWrong || below ? ` ${id}-spend-wrong` : ''}`} autoFocus={asks === 'spend'} onFocus={asks === 'spend' ? (event) => event.target.select() : undefined}
        onChange={(event) => onChange({ ...draft, spend: event.target.value, isSpendTyped: true })} className="num h-7 w-16 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive" />
      <span id={`${id}-spend-unit`} className="text-body text-muted-foreground">{s('dialog.spendInAll')}</span>
      <span className="ml-auto flex items-center gap-2 text-body text-muted-foreground"><span id={`${id}-none`}>{p('rules.noLimit')}</span><Switch checked={draft.isWithoutLimit} aria-labelledby={`${id}-none`} onCheckedChange={(isWithoutLimit) => onChange({ ...draft, isWithoutLimit, spend: draft.spend || '20' })} /></span>
    </Field>
    {asks === 'all' && isLater(draft, clock.now) && (
      <Field label="" hint={<p className={cn(HINT, 'mt-0')}>{s('dialog.keepAwakeHint')}</p>}>
        <span className="flex w-full items-center justify-between gap-3 text-body text-foreground"><span id={`${id}-awake`}>{s('dialog.keepAwake')}</span><Switch checked={draft.isAwakeFromNow} aria-labelledby={`${id}-awake`} onCheckedChange={(isAwakeFromNow) => onChange({ ...draft, isAwakeFromNow })} /></span>
      </Field>
    )}
  </>
}
