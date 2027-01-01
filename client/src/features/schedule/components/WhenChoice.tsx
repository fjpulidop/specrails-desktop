// «Cuándo», in the dialogs that launch a Spec or a chain: now, with what there is for tonight, or at another hour. One that has an hour already is moved.

import { useEffect, useState } from 'react'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import type { EngineChosen } from '../../missions/components/useEngineChoice'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { useScheduledToast } from '../hooks/useScheduledToast'
import { useSpecHour, type SpecHour } from '../hooks/useSpecHour'
import { amountOf } from '../lib/money'
import { chosenOf, draftFor, groupAt, isGood, planOf, tonightOf, type Draft, type Hour } from '../lib/plan'
import type { Words } from '../lib/said'
import { refusalKey, scheduleApi } from '../lib/schedule-api'
import { scheduleStore } from '../lib/schedule-store'
import { doneWords } from '../lib/told'
import { countOf, stillIn, type GroupView, type Scheduled } from '../lib/view'
import { dayName, headingOf, phrase, when } from '../lib/when'
import { sentences } from '../lib/words'
import { AwakeLine } from './GroupHead'
import { DayField, Field, HINT } from './WhenFields'

export interface WhenChosen {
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
/** `count`: Specs that go; of a chain, what is left of it. `isOpen`: each opening begins with «Ahora». */
export function useWhen(projectId: string, what: Scheduled, count: number, isOpen: boolean): WhenChosen {
  const { view } = useSchedule(), words = useWords(), { s, clock } = words, say = useScheduledToast(), has = useSpecHour(projectId, what), [kind, choose] = useState<WhenChosen['kind']>('now'), [typed, setDraft] = useState<Draft | null>(null)
  useEffect(() => { if (isOpen) { choose('now'); setDraft(null) } }, [isOpen])
  const tonight = tonightOf(view, clock.now), draft = kind === 'choose' && typed ? typed : draftFor(tonight, view, clock.now), said = chosenOf(draft, clock.now)
  const { startsAt, list } = kind === 'tonight' ? tonight : { startsAt: said.startsAt, list: groupAt(view?.groups ?? [], said.startsAt) }, isBegun = startsAt <= clock.now && !!list, isSame = kind !== 'now' && !!list && list.id === has?.group.id
  return {
    kind, choose, tonight, draft, setDraft, has, isSame, count,
    hour: kind === 'now' ? null : { startsAt, list, endsAt: list ? Date.parse(list.endsAt) : said.endsAt },
    isReady: kind === 'now' || (!isSame && (isBegun || (list ? !said.isPast : isGood(said)))),
    // What goes with a list at work has no hour to be named by, only its day; and one that has an hour leaves it, so it is never said that it is added.
    confirmLabel: has ? s('dialog.confirmMove', { when: isBegun ? dayName(clock, clock.now) : when(clock, startsAt, 'for') }) : isBegun ? s('dialog.confirmAdd', { count }) : s('dialog.confirm', { count: 1, the: phrase(clock, 'the', startsAt) }),
    schedule: async ({ engine, isSaved } = {}) => {
      const to = list ? { groupId: list.id } : planOf(draft, clock.now), row = has?.item.id
      try {
        if (row && engine) await scheduleApi.rebuild([row], { engine, budget: null })
        const { goes, startsAt: at } = row ? await scheduleApi.move([row], to) : await scheduleApi.add(to, [{ projectId, what }], { engine: engine ?? null, budget: null }), begins = Date.parse(at)
        say(isSaved ? s('launch.agreed', { when: begins <= clock.now ? dayName(clock, clock.now) : when(clock, begins, 'for') }) : doneWords(countOf(goes), begins, words))
        return true
      } catch (error) {
        notifyError(s(isSaved ? 'launch.savedOnly' : refusalKey(error, 'error.save')))
        // Its Intent is a Spec by now: there is nothing left to do in this dialog.
        return isSaved === true
      } finally { void scheduleStore.refresh() }
    },
  }
}

/** «Con otras 5. No empieza después de las 7:00 y comparte sus 20 US$.» */
function joinWords(list: GroupView, count: number, { s, clock, language }: Words): string {
  const after = phrase(clock, 'after', Date.parse(list.endsAt))
  return list.spendUsd === null ? s('launch.joinsNoSpend', { count, after }) : s('launch.joins', { count, after, limit: amountOf(list.spendUsd, language) })
}
/** `isWholeChain`: it is of a chain, and the rest of it goes too. */
export function WhenChoice({ chosen, isWholeChain = false }: { chosen: WhenChosen; isWholeChain?: boolean }) {
  const { view } = useSchedule(), words = useWords(), { s, clock, language } = words, { kind, draft, hour, tonight, has, count } = chosen, others = hour?.list ? stillIn(hour.list) : 0
  const isAtWork = !!has && Date.parse(has.group.startsAt) <= clock.now
  const said = hour && (chosen.isSame ? [s(isAtWork ? 'spec.itsTurn' : 'dialog.sameHour')] : [
    // A chain works on one Spec at a time.
    hour.startsAt <= clock.now && hour.list && s('dialog.told.soon', { count, atOnce: s('dialog.told.atOnce', { count: 1 }) }),
    hour.list && others ? joinWords(hour.list, others, words) : s('launch.first', { after: phrase(clock, 'after', hour.endsAt) }), isWholeChain && s('launch.wholeChain', { count }),
  ])
  return (
    <div className="border-b border-border/50 py-3">
      <Field label={s('dialog.when')} hint={<>
        {kind === 'choose' && <div className="mt-2"><DayField draft={draft} onChange={chosen.setDraft} words={words} isOwnRow={false} /></div>}
        {has && !chosen.isSame && <p className={HINT}>{isAtWork ? s('spec.itsTurn') : s('dialog.why.scheduled', { when: when(clock, Date.parse(has.group.startsAt)) })}</p>}
        {has && !hour && <p className={cn(HINT, 'mt-0')}>{s('spec.buildingTakesOut')}</p>}
        {said && <p className={cn(HINT, !chosen.isReady && !chosen.isSame && 'invisible')} role="status">{sentences(said, language)}</p>}
        {view && hour && !hour.list && <AwakeLine awake={view.awake} words={words} />}
      </>}>
        <SegmentedControl label={s('dialog.when')} value={kind} onChange={chosen.choose} className="max-w-full"
          options={[{ value: 'now', label: s('launch.now'), testId: 'launch-when-now' }, { value: 'tonight', label: headingOf(clock, tonight.startsAt), testId: 'launch-when-tonight' }, { value: 'choose', label: s('launch.choose'), testId: 'launch-when-choose' }]} />
      </Field>
    </div>
  )
}
