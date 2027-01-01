// «Cuándo», in the dialogs that launch a Spec or a chain: now, with what there is for tonight, or at another hour. One that has an hour already is moved.

import { useEffect, useId, useState } from 'react'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import type { EngineChosen } from '../../missions/components/useEngineChoice'
import { PlaceProvider, usePlaceReading } from '../hooks/usePlace'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { useScheduledToast } from '../hooks/useScheduledToast'
import { useSpecHour, type SpecHour } from '../hooks/useSpecHour'
import { amountOf, percentOf } from '../lib/money'
import { chosenOf, draftFor, groupAt, isGood, planOf, tonightOf, type Draft, type Hour } from '../lib/plan'
import type { Words } from '../lib/said'
import { HERE, type SchedulePlace } from '../lib/places'
import { NO_ANSWER, refusalKey } from '../lib/schedule-api'
import { doneWords } from '../lib/told'
import { countOf, stillIn, type GroupView, type Scheduled } from '../lib/view'
import { dayName, headingOf, phrase, when } from '../lib/when'
import { sentences } from '../lib/words'
import { AwakeLine } from './GroupHead'
import { DayField, HINT } from './WhenFields'

export interface WhenChosen {
  /** The computer whose hours they are. */
  place: SchedulePlace
  /** What that one has scheduled is known. Until then it can only be launched now. */
  isKnown: boolean
  kind: 'now' | 'tonight' | 'choose'
  choose: (kind: 'now' | 'tonight' | 'choose') => void
  /** The hour that comes proposed. */
  tonight: Hour
  draft: Draft
  setDraft: (draft: Draft) => void
  /** Null: now. */
  hour: (Hour & { endsAt: number }) | null
  /** The hour it has already. */
  has: SpecHour | undefined
  /** The one chosen is the one it has. */
  isSame: boolean
  /** Specs that go. */
  count: number
  isReady: boolean
  /** «Programar para las 23:30», «Mover a mañana a las 22:00» */
  confirmLabel: string
  /** Leaves it for that hour and says so. False: it could not, and that is said too. `isSaved`: its Intent was saved just before, in the same press. */
  schedule: (options?: { engine?: EngineChosen; isSaved?: boolean }) => Promise<boolean>
}
/** `count`: Specs that go; of a chain, what is left of it. `isOpen`: each opening begins with «Ahora». `place`: another computer, when it is built there. */
export function useWhen(projectId: string, what: Scheduled, count: number, isOpen: boolean, place: SchedulePlace = HERE): WhenChosen {
  const { api, store } = place, view = useSchedule((state) => state.view, place), words = useWords(place), { s, clock } = words, say = useScheduledToast(place), has = useSpecHour(projectId, what, place)
  const [picked, choose] = useState<WhenChosen['kind']>('now'), [typed, setDraft] = useState<Draft | null>(null), isKnown = !place.computer || !!view, kind = isKnown ? picked : 'now'
  useEffect(() => { if (isOpen) { choose('now'); setDraft(null) } }, [isOpen])
  const tonight = tonightOf(view, clock.now), draft = kind === 'choose' && typed ? typed : draftFor(tonight, view, clock.now), said = chosenOf(draft, clock.now)
  const { startsAt, list } = kind === 'tonight' ? tonight : { startsAt: said.startsAt, list: groupAt(view?.groups ?? [], said.startsAt) }, isBegun = startsAt <= clock.now && !!list, isSame = kind !== 'now' && !!list && list.id === has?.group.id
  return {
    place, isKnown, kind, choose, tonight, draft, setDraft, has, isSame, count,
    hour: kind === 'now' ? null : { startsAt, list, endsAt: list ? Date.parse(list.endsAt) : said.endsAt },
    isReady: kind === 'now' || (!isSame && (isBegun || (list ? !said.isPast : isGood(said)))),
    // What goes with a list at work has no hour to be named by, only its day; and one that has an hour leaves it, so it is never said that it is added.
    confirmLabel: has ? s('dialog.confirmMove', { when: isBegun ? dayName(clock, clock.now) : when(clock, startsAt, 'for') }) : isBegun ? s('dialog.confirmAdd', { count }) : s('dialog.confirm', { count: 1 }),
    schedule: async ({ engine, isSaved } = {}) => {
      const to = list ? { groupId: list.id } : planOf(draft, clock.now), row = has?.item.id
      try {
        if (row && engine) await api.rebuild([row], { engine, budget: null })
        const { goes, startsAt: at } = row ? await api.move([row], to) : await api.add(to, [{ projectId, what }], { engine: engine ?? null, budget: null }), begins = Date.parse(at)
        say(isSaved ? s('launch.agreed', { when: begins <= clock.now ? dayName(clock, clock.now) : when(clock, begins, 'for') }) : doneWords(countOf(goes), begins, words))
        return true
      } catch (error) {
        notifyError(s(isSaved ? 'launch.savedOnly' : refusalKey(error, 'error.save')))
        // Its Intent is a Spec by now: there is nothing left to do in this dialog.
        return isSaved === true
      } finally { void store.settle() }
    },
  }
}

/** «No empieza después de las 7:00, y deja libre un 20 % de tu plan.» */
function limitsOf(hour: NonNullable<WhenChosen['hour']>, draft: Draft, { s, clock, language }: Words): string {
  const after = phrase(clock, 'after', hour.endsAt), { keepFree, spendUsd } = hour.list ?? chosenOf(draft, clock.now)
  return sentences([keepFree === null ? s('launch.until', { after }) : s('launch.untilFree', { after, free: percentOf(keepFree, language) }), spendUsd !== null && s('launch.spend', { limit: amountOf(spendUsd, language) })], language)
}
/** `isWholeChain`: it is of a chain, and the rest of it goes too. */
export const WhenChoice = (props: { chosen: WhenChosen; isWholeChain?: boolean }) => <PlaceProvider place={props.chosen.place}><Options {...props} /></PlaceProvider>
function Options({ chosen, isWholeChain = false }: { chosen: WhenChosen; isWholeChain?: boolean }) {
  usePlaceReading(chosen.place, false)
  const { view, failed, why } = useSchedule(), words = useWords(), { s, clock, language } = words, { kind, draft, hour, tonight, has, count } = chosen, id = useId()
  const isAtWork = !!has && Date.parse(has.group.startsAt) <= clock.now
  const said = hour && (chosen.isSame ? [s(isAtWork ? 'spec.itsTurn' : 'dialog.sameHour')] : [
    // A chain works on one Spec at a time.
    hour.startsAt <= clock.now && hour.list && s('dialog.told.soon', { count, atOnce: s('dialog.told.atOnce', { count: 1 }) }),
    limitsOf(hour, draft, words), isWholeChain && s('launch.wholeChain', { count }),
  ])
  const withOthers = (list: GroupView | undefined): string => { const others = list && list.id !== has?.group.id ? stillIn(list) : 0; return others ? s('launch.others', { count: others }) : '' }
  const options = [
    { value: 'now', label: s('launch.now'), note: '' },
    { value: 'tonight', label: headingOf(clock, tonight.startsAt), note: withOthers(tonight.list) },
    { value: 'choose', label: s('launch.choose'), note: kind === 'choose' ? withOthers(hour?.list) : '' },
  ] as const
  /** At an hour of another computer, once it has said what it has. */
  const isOff = (value: WhenChosen['kind']): boolean => value !== 'now' && !chosen.isKnown
  return (
    <div className="border-b border-border/50 py-3">
      <p id={`${id}-when`} className="mb-1.5 text-label font-normal text-muted-foreground">{s('dialog.when')}</p>
      <div role="radiogroup" aria-labelledby={`${id}-when`} className="divide-y divide-border/50 rounded-control border border-border px-3">
        {options.map(({ value, label, note }) => (
          <div key={value}>
            <label className={cn('flex min-h-9 items-center gap-2.5 text-body', isOff(value) ? 'text-muted-foreground' : 'cursor-pointer text-foreground')} data-testid={`launch-when-${value}`}>
              <input type="radio" name={`${id}-when`} value={value} checked={kind === value} disabled={isOff(value)} onChange={() => chosen.choose(value)} className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent-primary)]" />
              <span className="num min-w-0 truncate">{label}</span>{note && <span className="num ml-auto shrink-0 pl-3 text-label font-normal text-muted-foreground">{note}</span>}
            </label>
            {value === 'choose' && kind === 'choose' && <div className="pb-2.5 pl-6"><DayField draft={draft} onChange={chosen.setDraft} words={words} isBare /></div>}
          </div>
        ))}
      </div>
      {!chosen.isKnown && <p className={HINT} role="status">{failed ? s(NO_ANSWER[why as keyof typeof NO_ANSWER] ?? 'loadFailed') : s('there.asking')}</p>}
      {has && !chosen.isSame && <p className={HINT}>{isAtWork ? s('spec.itsTurn') : s('dialog.why.scheduled', { when: when(clock, Date.parse(has.group.startsAt)) })}{!hour && <> {s('spec.buildingTakesOut')}</>}</p>}
      {said && <p className={cn(HINT, !chosen.isReady && !chosen.isSame && 'invisible')} role="status">{sentences(said, language)}</p>}
      {view && hour && !hour.list && <AwakeLine awake={view.awake} words={words} />}
    </div>
  )
}
