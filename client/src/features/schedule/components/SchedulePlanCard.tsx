// What the agent of a mission proposes when it is asked to leave Specs for an hour (a ```schedule-plan block): the person reads it, accepts it or changes it. Nothing starts without them.

import { CalendarClock, CheckCircle2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../components/ui/button'
import { usePlace, usePlaceReading } from '../hooks/usePlace'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { lackWords } from '../lib/said'
import type { PlanPreview } from '../lib/schedule-api'
import { toldWords } from '../lib/told'
import { keyOf, nameOf } from '../lib/view'
import { when } from '../lib/when'
import { AwakeLine } from './GroupHead'
import { NotYet } from './SpecPicker'

/** What was decided, in the place of the card. It stays so whatever becomes of the list later. */
export function PlanDecided({ startsAt }: { /** Null: they said no. */ startsAt: string | null }) {
  const { s, clock } = useWords(), Icon = startsAt ? CheckCircle2 : XCircle
  return <p className="my-1 flex items-center gap-1.5 text-label font-normal text-muted-foreground"><Icon className="h-3.5 w-3.5" aria-hidden />{startsAt ? s('proposal.done', { when: when(clock, Date.parse(startsAt), 'for') }) : s('proposal.dismissed')}</p>
}

/** Inside the place where it would start (`PlaceProvider`): its words and its figures are of that computer. */
export function SchedulePlanCard({ plan: { reason, outcome }, isBusy: isWorking, onAccept, onChange, onDismiss }: { plan: PlanPreview; /** Its agent is still writing. */ isBusy: boolean; onAccept: () => Promise<void>; onChange: () => void; onDismiss: () => void }) {
  usePlaceReading(usePlace(), false)
  const { view } = useSchedule(), words = useWords(), { s } = words, [isSaving, setBusy] = useState(false), isBusy = isSaving || isWorking
  const { goes, not, others, spendUsd, keepFree } = outcome, count = goes.reduce((sum, item) => sum + item.count, 0), startsAt = Date.parse(outcome.startsAt), endsAt = Date.parse(outcome.endsAt)
  return (
    <section aria-label={s('proposal.title', { count })} data-testid="schedule-plan" className="my-2 max-w-[36rem] rounded-card border border-border bg-card">
      <header className="flex items-start gap-2 border-b border-border/50 px-3.5 py-2.5"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><div><h3 className="text-strong text-foreground">{s('proposal.title', { count })}</h3><p className="text-label font-normal text-muted-foreground">{s('proposal.body')}</p></div></header>
      <div className="space-y-2.5 px-3.5 py-3">
        {reason && <p className="text-body text-foreground">{reason}</p>}
        <ol className="space-y-1">{goes.map((item) => { const lack = item.lacks.find(({ person }) => person); return (
          <li key={`${item.projectId}/${keyOf(item.what)}`} className="text-body text-foreground">
            <span className="flex min-w-0 items-baseline gap-2"><span className="num min-w-7 shrink-0 font-mono text-label font-normal text-muted-foreground">{nameOf(item.what)}</span><span className="min-w-0 truncate" title={item.title}>{item.title}</span><span className="ml-auto shrink-0 text-label font-normal text-muted-foreground">{item.count > 1 ? s('dialog.chain', { count: item.count }) : item.project}</span></span>
            {lack && <span className="block pl-9 text-label font-normal text-accent-warning">{lackWords(lack, false, words, outcome.endsAt)}</span>}
          </li>) })}</ol>
        {not.length > 0 && <div className="text-label font-normal text-muted-foreground"><p>{s('proposal.notIn')}</p><NotYet rows={not} words={words} className="mt-1" /></div>}
        <div><p className="text-pretty text-body text-foreground">{toldWords({ count, rows: goes.length, others, most: view?.places.most ?? 2, startsAt, endsAt, spendUsd, keepFree }, words)}</p>{view && <AwakeLine awake={view.awake} words={words} />}</div>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 px-3.5 py-2.5">
        <Button type="button" size="sm" variant="ghost" onClick={onDismiss} disabled={isBusy}>{s('proposal.dismiss')}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onChange} disabled={isBusy}>{s('proposal.change')}</Button>
        <Button type="button" size="sm" disabled={isBusy || !count} onClick={() => { setBusy(true); void onAccept().finally(() => setBusy(false)) }}>{s('proposal.accept')}</Button>
      </footer>
    </section>
  )
}
