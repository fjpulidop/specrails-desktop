// Giving an hour: what, when, until when and how much, and one sentence of what is going to happen. The list scrolls inside; the sentence and the buttons are always in sight.
// One dialog for everything that the page can change: a new one, more Specs for one that is there, its hour and limits, only its limit, moving some to another hour, and who builds them.

import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { RailTrack } from '../../../components/brand/RailTrack'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { LoadError } from '../../../components/ui/load-error'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { isMacKeyboard } from '../../../lib/keyboard-label'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import { useChoices } from '../hooks/useChoices'
import { useFocusOnOpen } from '../hooks/useFocusOnOpen'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { useScheduledToast } from '../hooks/useScheduledToast'
import { chosenOf, draftFor, draftOf, firstHour, forAgents, groupAt, isGood, isLater, nextNight, planOf, type Draft } from '../lib/plan'
import { refusalKey, scheduleApi, type Build, type Chosen, type Done } from '../lib/schedule-api'
import { scheduleStore } from '../lib/schedule-store'
import { doneWords, toldWords } from '../lib/told'
import { allLeft, countOf, stillIn, type GroupView, type ItemView } from '../lib/view'
import { heading, headingOf, sentence, soon, when } from '../lib/when'
import { AwakeLine } from './GroupHead'
import { providerLabel } from '../../providers/lib/provider-capabilities'
import { AgentRuntimeSelector } from '../../missions/components/AgentRuntimeSelector'
import { useEngineChoice } from '../../missions/components/useEngineChoice'
import { Builders } from './Builders'
import { NothingYet, SpecPicker, choiceKey } from './SpecPicker'
import { DayField, FIELDS, Field, HINT, LimitFields } from './WhenFields'

export type Purpose =
  | { kind: 'new'; /** Marked on the Board, or the one of a row: they come chosen. */ chosen?: Chosen[]; /** How many Specs were marked: the ones that cannot be launched yet are counted from here. */ marked?: number; /** What an agent proposed: it opens with that hour and those limits. */ plan?: Pick<GroupView, 'startsAt' | 'endsAt' | 'spendUsd' | 'keepFree'> }
  | { kind: 'add' | 'change'; group: GroupView }
  /** `raise`: they came to what they may spend together. */
  | { kind: 'raise'; group: GroupView }
  /** `agent`: the one that would build them is not on this computer. */
  | { kind: 'move' | 'agent'; group: GroupView; items: ItemView[] }

/** The parts of the middle, with a hairline between them. */
const PART = 'shrink-0 border-t border-border/50 py-3 first:border-t-0'
const LINK = 'rounded-[4px] text-label font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function ScheduleDialog({ purpose, onClose, onDone }: { purpose: Purpose | null; onClose: () => void; onDone?: (done: Done) => void }) {
  return <Dialog open={!!purpose} onOpenChange={(open) => { if (!open) onClose() }}>{purpose && <Content key={JSON.stringify([purpose.kind, 'group' in purpose && purpose.group.id])} purpose={purpose} onClose={onClose} onDone={onDone} />}</Dialog>
}

function Content({ purpose, onClose, onDone }: { purpose: Purpose; onClose: () => void; onDone?: (done: Done) => void }) {
  const { view } = useSchedule(), words = useWords(), { s, clock, language } = words, say = useScheduledToast(), { kind } = purpose
  const isPicking = kind === 'new' || kind === 'add', { choices, hasFailed, retry } = useChoices(true)
  // Its hour is moved only while it is ahead; its hour limit, until it comes; what they may spend, always.
  const isChange = kind === 'change' || kind === 'raise', hasBegun = isChange && purpose.group.moment !== 'ahead', asks = kind === 'raise' || (hasBegun && purpose.group.moment === 'over') ? 'spend' : 'all'
  const [first] = useState(() => firstHour(view, clock.now, kind === 'new' ? purpose.plan : undefined))
  // A list at work has its hour behind, and in no field: what is new goes with it until the person wants another hour.
  const [begun, setBegun] = useState(kind === 'new' && first.startsAt <= clock.now ? first.list?.id : undefined)
  // What is moved goes to another night, at the same hour, until the person says another.
  const [typed, setDraft] = useState<Draft>(() => { const from = isChange ? purpose.group : kind === 'move' ? nextNight(purpose.group, clock.now) : kind === 'new' && !begun ? purpose.plan : undefined; return from ? draftOf(from, view?.last ?? null) : draftFor(first, view, clock.now) })
  // With what goes now with a list at work there is nothing to fill in: it is said in a line, and the fields open at a press.
  const [isOpen, setOpen] = useState(!begun), [isBusy, setBusy] = useState(false), [build, setBuild] = useState<Build>({ engine: null, budget: null }), choice = useEngineChoice(build.engine, (engine) => setBuild((before) => ({ ...before, engine })))
  const [places, setPlaces] = useState(view?.places.most ?? 2), whenBox = useFocusOnOpen<HTMLElement>(isOpen), confirmRef = useRef<HTMLButtonElement>(null), wasBusy = useRef(false)
  // Refused, the focus goes back to the button: it was off while it was asked.
  useEffect(() => { if (wasBusy.current && !isBusy && document.activeElement === document.body) confirmRef.current?.focus(); wasBusy.current = isBusy }, [isBusy])
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set((kind === 'new' ? purpose.chosen : undefined)?.map(({ projectId, what }) => choiceKey(projectId, what))))
  const all = useMemo(() => choices?.projects.flatMap((project) => project.items.map((item) => ({ key: choiceKey(project.id, item.what), projectId: project.id, item }))) ?? [], [choices])
  // One that somebody else gave an hour to, or launched, meanwhile, is not chosen any more.
  useEffect(() => { if (choices) setChosen((before) => { const still = new Set([...before].filter((key) => all.some((one) => one.key === key))); return still.size === before.size ? before : still }) }, [choices, all])

  const picked = all.filter(({ key }) => chosen.has(key)), waitingIn = (list: GroupView): number => allLeft(list.items.filter(({ state }) => state === 'waiting'))
  // Who builds them: of the ones that have a plan, part of it is left free; of the ones paid by what they use, an amount is the limit.
  const agents = build.engine ? [providerLabel(build.engine.provider)] : [...new Set((isPicking ? picked.map(({ item }) => item.agent) : 'items' in purpose ? purpose.items.map(({ agent }) => agent) : purpose.group.items.map(({ agent }) => agent)).filter((agent) => agent !== null))]
  const draft = forAgents(typed, agents, choices?.paid ?? []), plans = choices?.plans.filter(({ agent }) => agents.includes(agent))
  // One hour, one list. What has it already: with a new one or one that is moved, its limits hold; a list that changes its hour brings its own.
  const said = chosenOf(draft, clock.now), atWork = begun ? view?.groups.find(({ id }) => id === begun) : undefined, there = kind === 'add' ? purpose.group : atWork ?? groupAt(view?.groups ?? [], said.startsAt), isOwn = 'group' in purpose && there?.id === purpose.group.id
  const isSame = kind === 'move' && isOwn, joins = (kind === 'new' || kind === 'move') && !isSame ? there : undefined, others = there && (kind === 'add' || !isOwn) ? stillIn(there) : 0, most = kind === 'change' ? places : view?.places.most ?? 2
  const fresh = isPicking ? picked.reduce((sum, { item }) => sum + item.count, 0) : kind === 'move' ? allLeft(purpose.items) : 0
  const count = isChange ? waitingIn(purpose.group) : fresh, rows = isPicking ? picked.length : kind === 'move' ? purpose.items.length : isChange ? purpose.group.items.filter(({ state }) => state === 'waiting').length : 0, spent = hasBegun && said.spendUsd !== null && said.spendUsd <= purpose.group.spentUsd ? purpose.group.spentUsd : null
  const span = kind === 'add' ? { startsAt: Date.parse(purpose.group.startsAt), endsAt: Date.parse(purpose.group.endsAt), spendUsd: purpose.group.spendUsd, keepFree: purpose.group.keepFree } : joins ? { startsAt: Date.parse(joins.startsAt), endsAt: Date.parse(joins.endsAt), spendUsd: joins.spendUsd, keepFree: joins.keepFree } : said
  const isReady = kind === 'agent' || (isChange || fresh > 0) && !isSame && (kind === 'add' || !!atWork || (joins ? !said.isPast : hasBegun ? !said.isSpendWrong && spent === null && !said.isEndWrong : isGood(said)))
  // What the computer needs goes in the same words, unless something is wrong with it.
  const isAwake = kind === 'add' || !isLater(draft, clock.now) || draft.isAwakeFromNow, isKept = !!view && isAwake && count > 0 && !isSame && (view.awake === 'plugged' || view.awake === 'desktop')
  const isNow = span.startsAt <= clock.now

  const confirm = async (): Promise<void> => {
    setBusy(true)
    try {
      const items = picked.map(({ projectId, item }) => ({ projectId, what: item.what })), to = joins ? { groupId: joins.id } : planOf(draft, clock.now)
      let done: Done | null = null
      if (kind === 'new') done = await scheduleApi.add(to, items, build)
      else if (kind === 'add') done = await scheduleApi.add({ groupId: purpose.group.id }, items)
      else if (kind === 'agent') await scheduleApi.rebuild(purpose.items.map(({ id }) => id), { engine: build.engine ?? choice.value, budget: null })
      else if (kind === 'move') done = await scheduleApi.move(purpose.items.map(({ id }) => id), to)
      else {
        if (kind === 'change' && view && places !== view.places.most) await scheduleApi.setPlaces(places)
        await scheduleApi.change(purpose.group.id, !hasBegun ? planOf(draft, clock.now) : { spendUsd: said.spendUsd, keepFree: said.keepFree, ...(asks === 'all' ? { endsAt: new Date(said.endsAt).toISOString() } : {}) })
      }
      await scheduleStore.refresh()
      // Told as it came out: somebody may have taken one meanwhile.
      if (done) say(doneWords(countOf(done.goes), Date.parse(done.startsAt), words), done.not.length ? s('board.someLeft', { count: done.not.length }) : undefined)
      else toast.success(s('toast.saved'))
      if (done) onDone?.(done)
      onClose()
    } catch (error) {
      notifyError(s(refusalKey(error, kind === 'new' ? 'error.save' : 'error.change')))
      void scheduleStore.refresh()
    } finally { setBusy(false) }
  }

  // Nothing can be given an hour yet: it says why, and it closes.
  const isNothing = isPicking && !!choices && !all.length, tells = !hasBegun && kind !== 'agent' && !isNothing, isWrong = count > 0 && !isSame && !isReady
  const title = { new: 'dialog.title', add: 'dialog.titleAdd', change: 'dialog.titleChange', raise: 'dialog.titleRaise', move: 'dialog.titleMove', agent: 'dialog.titleAgent' } as const, left = kind === 'new' && choices && purpose.marked ? purpose.marked - (purpose.chosen ?? []).filter(({ projectId, what }) => all.some(({ key }) => key === choiceKey(projectId, what))).length : 0
  return (
    <DialogContent size={isPicking ? 'wide' : 'form'} data-testid="schedule-dialog" onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && isReady && !isBusy) { event.preventDefault(); event.stopPropagation(); void confirm() } }}
      onOpenAutoFocus={(event) => { event.preventDefault(); const box = event.currentTarget as HTMLElement; (isPicking && !choices ? box : box.querySelector<HTMLElement>('[data-dialog-body] :is(input, button)') ?? box).focus() }}>
      <DialogHeader>
        <DialogTitle>{s(title[kind])}</DialogTitle>
        <DialogDescription className={cn(kind === 'new' && 'sr-only')}>{kind === 'new' ? s('dialog.body') : kind === 'move' || kind === 'agent' ? purpose.items.map(({ title: name }) => name).join(', ') : sentence(heading(clock, Date.parse(purpose.group.startsAt)), language)}</DialogDescription>
      </DialogHeader>
      <DialogBody className={cn('flex flex-col pt-1', tells ? 'pb-0' : 'pb-1')}>
        {isNothing ? <NothingYet choices={choices} words={words} /> : isPicking && (hasFailed ? <LoadError message={s('loadFailed')} onRetry={retry} className="py-6" /> : choices ? <SpecPicker choices={choices} chosen={chosen} onChoose={setChosen} words={words} left={left} />
          : <div className="flex h-40 shrink-0 items-center justify-center"><RailTrack running className="w-16" aria-label={s('loading')} /></div>)}
        {kind === 'agent' && <section className={PART}><Field label={s('dialog.agent')}><AgentRuntimeSelector {...choice.selector} /></Field></section>}
        {kind !== 'add' && kind !== 'agent' && !isNothing && (
          <section ref={whenBox} className={cn(PART, 'space-y-3')}>
            {isOpen ? <>
              <div className={FIELDS}>
              {!hasBegun && <DayField draft={draft} onChange={setDraft} words={words} />}
              {!joins && !isSame && <LimitFields draft={draft} onChange={setDraft} words={words} count={hasBegun ? 0 : count + others} choices={choices} asks={asks} spent={spent} />}
              </div>
              {kind === 'new' && picked.length > 0 && <Builders minutes={picked.map(({ item }) => item.minutes)} build={build} choice={choice} onChange={setBuild} words={words} />}
            </> : (
              <Field label={s('dialog.when')}><span className="num text-body text-foreground">{headingOf(clock, span.startsAt)}</span>{!isNow && soon(clock, span.startsAt) && <span className="num text-body text-muted-foreground">{soon(clock, span.startsAt)}</span>}
                <button type="button" onClick={() => { setBegun(undefined); setOpen(true) }} className={`${LINK} ml-auto`}>{s('act.change')}</button></Field>
            )}
          </section>
        )}
        {/* It is of the computer and not of this list: with a line of its own, and saying so. */}
        {kind === 'change' && <section className={PART}><Field label={s('dialog.atOnce')} hint={<p className={HINT}>{s('dialog.atOnceHint')}</p>}>
          <SegmentedControl label={s('dialog.atOnce')} value={String(places)} onChange={(value) => setPlaces(Number(value))} options={['1', '2', '3', '4'].map((value) => ({ value, label: value }))} />
        </Field></section>}
      </DialogBody>
      {/* Always in sight, whatever the list measures. While something is wrong or loads it is not told, and keeps its room: nothing jumps at each figure that is typed. */}
      {tells && <section className="mx-5 mb-4 mt-1 grid shrink-0 rounded-control bg-muted/40 px-3 py-2.5 [&>*]:col-start-1 [&>*]:row-start-1">
        <div className={cn((isWrong || (isPicking && !choices)) && 'invisible')}>
          <p className="num text-pretty text-body text-muted-foreground" role="status">{!count ? s('dialog.told.none') : isSame ? s('dialog.sameHour') : toldWords({ count, rows, others, most, plans, ...span, endsAt: isOpen && !joins && kind !== 'add' ? undefined : span.endsAt }, words)}{isKept && ` ${s(`awake.${view!.awake}`)}`}</p>
          {view && count > 0 && !isSame && !isKept && <AwakeLine awake={view.awake} isAsked={isAwake} words={words} />}
        </div>
        {isWrong && <p className="text-body text-muted-foreground">{s('dialog.told.wrong')}</p>}
      </section>}
      {isNothing ? <DialogFooter><Button type="button" onClick={onClose}>{s('common:actions.close')}</Button></DialogFooter> : <DialogFooter>
        <Button type="button" variant="ghost" disabled={isBusy} onClick={onClose}>{s('common:actions.cancel')}</Button>
        <Button ref={confirmRef} type="button" disabled={!isReady || isBusy} aria-keyshortcuts={isMacKeyboard() ? 'Meta+Enter' : 'Control+Enter'} onClick={() => void confirm()} data-testid="schedule-confirm">
          {isBusy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}
          {isChange || kind === 'agent' ? s('dialog.confirmChange') : !fresh ? s(kind === 'new' ? 'schedule' : title[kind]) : kind === 'add' || (kind === 'new' && isNow) ? s('dialog.confirmAdd', { count: fresh }) : kind === 'move' ? s('dialog.confirmMove', { when: when(clock, span.startsAt, 'for') }) : s('dialog.confirm', { count: fresh })}
        </Button>
      </DialogFooter>}
    </DialogContent>
  )
}
