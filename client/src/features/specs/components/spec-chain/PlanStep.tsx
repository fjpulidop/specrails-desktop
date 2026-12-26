// A step of a plan that is still an Intent: what it is called and what will be true when it is done, and all of it once
// it is open. What it asks, and what it decided, go to the lists of the whole plan while those are open.

import { useEffect, useId, useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { OverflowActions, type OverflowActionItem } from '../../../../components/ui/overflow-actions'
import { cn } from '../../../../lib/utils'
import { useSpecStanding } from '../../hooks/useSpecStanding'
import { cardDrafts } from '../../lib/card-drafts'
import { asAgreed, cardParts } from '../../lib/intent-card'
import type { SpecRecord, SpecStanding } from '../../lib/spec-record'
import { FreshMark, Since } from '../intent-card/card-parts'
import { CardCriteria } from '../intent-card/CardCriteria'
import { CardDecisions } from '../intent-card/CardDecisions'
import { CardFolds } from '../intent-card/CardFolds'
import { CardQuestions } from '../intent-card/CardQuestions'
import { CardCompletes, CardLater, CardSeeing } from '../intent-card/CardSeeing'
import { CardSketch } from '../intent-card/CardSketch'
import { stageWords } from '../intent-card/CardState'
import { EditableText } from '../intent-card/EditableText'
import { UNKNOWN } from '../intent-card/IntentCard'
import { Unplaced, useUnplaced } from '../intent-card/Unplaced'
import { freshest, useFreshParts, type Fresh, type FreshParts } from '../intent-card/use-fresh-parts'
import { useGoTo, useOpened } from '../intent-card/use-go-to'
import { ActsProvider, useIntentActs, type IntentActs } from '../intent-card/use-intent-acts'
import type { QuestionPlaces } from '../intent-card/use-question-places'
import { SpecHistory } from '../spec-panel/SpecHistory'
import { SpecRepositories } from '../spec-panel/SpecRepositories'

/** What the gesture of the plan does on each step when it is pressed. */
export type PressedStep = Pick<IntentActs, 'settle'> & Pick<FreshParts, 'seeAll'>

interface PlanStepProps {
  projectId: string
  specId: number
  /** Its place in the plan, from 1. */
  step: number
  /** It came to the plan, or goes before or after another step now. */
  place: Fresh
  /** The plan it is a step of, by its chain. */
  planId: string
  /** What there is of it until it is read. */
  title: string
  /** The card of the plan, and whether the person can see it. */
  root: RefObject<HTMLElement | null>
  inFront: boolean
  /** The ids of the elements where what it asks, what it decided and what comes after it are shown. Without one, it is in the step itself, once it is open. */
  places: { questions?: string; decisions?: string; later: string }
  /** The plan starts with it: what it asks is in a list of its own, that does not have to say of which step. */
  begins: boolean
  /** Which of the two each question goes to. */
  asked: (record: SpecRecord) => QuestionPlaces
  open: boolean
  onToggle: () => void
  /** The question everything waits for, by its position, when it is one of this step's. */
  first: number | null
  /** Its reading, asked for with the gesture, has left something it would still change. */
  showMarks: boolean
  /** All of them stand the same, and the plan says it. */
  alike: boolean
  readOnly: boolean
  actions: readonly OverflowActionItem[]
  /** Something else of the plan is being done. */
  busy: boolean
  steps: RefObject<Map<number, PressedStep>>
}

export function PlanStep(props: PlanStepProps) {
  const { standing, refresh } = useSpecStanding(props.projectId, props.specId)
  // What is said of it above and below the list goes with it, whole.
  return standing?.record.state === 'intent'
    ? <Step {...props} standing={standing} refresh={() => void refresh()} />
    : <li className="px-1 py-2 text-strong text-muted-foreground" data-testid="plan-step" data-spec-id={props.specId}><span className="num inline-block w-6 text-center text-caption font-normal">{props.step}</span> {props.title}</li>
}

function Step({ projectId, specId, step, place, planId, root, inFront, places, begins, asked, open: opened, onToggle, first, showMarks, alike, readOnly, actions, busy, steps, standing, refresh }: PlanStepProps & { standing: SpecStanding; refresh: () => void }) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const view = standing.summary.intent ?? UNKNOWN
  const detail = useId()
  const fresh = useFreshParts(`${projectId}:${specId}`, record, inFront, standing?.had)
  const acts = useIntentActs(projectId, record, root, planId, { changed: refresh, wrote: fresh.wrote }), { fields } = acts.drafts
  // What they are writing in it stays in sight. An answer, and what they want instead of a decision, are in the lists below.
  const open = opened || [...fields.keys()].some((field) => !/^(answer|instead):/.test(field))
  const line = useOpened<HTMLLIElement>(open)
  useEffect(() => {
    const all = steps.current
    all.set(specId, { settle: acts.settle, seeAll: fresh.seeAll })
    return () => { all.delete(specId) }
  }, [steps, specId, acts.settle, fresh.seeAll])
  useUnplaced(acts.drafts.unplaced, useGoTo(root), `[data-spec-id="${specId}"]`)
  const [slots, setSlots] = useState<{ questions: HTMLElement | null; decisions: HTMLElement | null; later: HTMLElement | null }>({ questions: null, decisions: null, later: null })
  useLayoutEffect(() => {
    const at = (id: string | undefined): HTMLElement | null => id === undefined ? null : document.getElementById(id)
    setSlots({ questions: at(places.questions), decisions: at(places.decisions), later: at(places.later) })
  }, [places.questions, places.decisions, places.later])
  const { outcome } = asAgreed(record), { theirs, aside } = asked(record), asksHere = places.questions === undefined
  // On its name: its place, and what is new inside while it is closed. What the plan has below says it there, and its drawing is always in sight.
  const inside = open ? [] : cardParts(record).map(([part]) => part).filter((part) => !/^((question|answer|decision|careful):|(sketch|later)$)/.test(part)), is = place ?? freshest(fresh, inside)
  /** Why it is worth doing is missing, and it is asked for in its place: also while they write it, whoever writes it first. */
  const asksProblem = !readOnly && (!record.problem.trim() || (fields.has('problem') && cardDrafts.read(projectId, specId, 'problem')?.was === ''))
  // What the plan does not say already: its questions are in the list of all of them.
  const state = alike || view.stage === 'ready' || view.stage === 'asks' ? '' : stageWords(t, view, record)
  const drawing = record.sketch && <CardSketch projectId={projectId} specId={specId} sketch={record.sketch} fresh={fresh} glance={!open} />
  return (
    <ActsProvider value={acts}>
      <li ref={line} className="min-w-0 py-1.5" data-testid="plan-step" data-spec-id={specId} data-stage={view.stage} data-open={open}>
        <div className="flex min-w-0 items-start">
          <button type="button" aria-expanded={open} aria-controls={open ? detail : undefined} aria-label={open ? t('chain.open', { id: specId }) : undefined} onClick={onToggle} data-testid="plan-step-toggle" data-fresh={is ?? undefined} data-own={(!place && fresh.isOwn(inside)) || undefined}
            className={cn('flex min-w-0 items-start rounded-control py-0.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', open ? 'shrink-0' : 'flex-1')}>
            <span className="grid h-5 w-5 shrink-0 place-items-center text-muted-foreground" aria-hidden><ChevronRight className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-90')} /></span>
            <span className="num flex h-5 w-5 shrink-0 items-center justify-center text-caption text-muted-foreground">{step}</span>
            {!open && (
              <span className="min-w-0 flex-1 break-words px-1">
                <span className="block text-strong text-foreground">{record.title || t('untitled')} <FreshMark fresh={is} /></span>
                {outcome && <span className="block max-w-[90ch] text-body text-foreground">{outcome}</span>}
                {state && <span className="mt-0.5 block text-caption text-muted-foreground">{state}</span>}
              </span>
            )}
          </button>
          {open && (
            <div className="min-w-0 flex-1 py-0.5">
              {readOnly ? <p className="break-words px-1 text-strong text-foreground">{record.title || t('untitled')}</p>
                : <EditableText field="title" value={record.title} label={t('fields.title')} placeholder={t('intent.placeholder.title')} multiline={false} className="-ml-px -mt-px px-1 py-0 text-strong" testId="spec-intent-title" />}
              <div className="px-1"><Since part="title" fresh={fresh} said={(text) => t('card.renamed', { text })} /></div>
              {readOnly ? outcome && <p className="max-w-[90ch] break-words px-1 text-body text-foreground">{outcome}</p>
                : <EditableText field="outcome" value={outcome} label={t('fields.outcome')} placeholder={t('intent.placeholder.outcome')} className="-ml-px -mt-px max-w-[90ch] px-1 py-0" testId="spec-intent-outcome" />}
              <div className="px-1"><Since part="outcome" fresh={fresh} /></div>
            </div>
          )}
          <span className="flex shrink-0 items-center gap-1 pl-1">{open && <FreshMark fresh={place} />}<span className="num font-mono text-caption text-muted-foreground">#{specId}</span>{!readOnly && <OverflowActions label={t('chain.memberActions', { id: specId })} items={actions} disabled={busy} testId={`chain-member-more-${specId}`} />}</span>
        </div>
        {acts.drafts.unplaced.length > 0 && <div className="mt-2 pl-11"><Unplaced record={record} /></div>}
        {drawing && <div className="mt-2 pb-1.5 pl-11">{drawing}</div>}
        {open && (
          <div id={detail} className="mt-2 flex min-w-0 flex-col gap-3 pb-1.5 pl-11">
            {asksProblem && <EditableText field="problem" value={record.problem} label={t('fields.problem')} placeholder={t('intent.placeholder.problem')} className="max-w-[90ch] border-dashed border-border" testId="spec-intent-problem" />}
            {asksHere && <CardQuestions questions={theirs} record={record} fresh={fresh} first={first} readOnly={readOnly} />}
            <CardCriteria record={record} fresh={fresh} answered={asksHere ? theirs : undefined} readOnly={readOnly} />
            <CardCompletes record={record} fresh={fresh} />
            {places.decisions === undefined && <CardDecisions record={record} aside={aside} fresh={fresh} readOnly={readOnly} />}
            <CardSeeing record={record} fresh={fresh} />
            <SpecRepositories projectId={projectId} record={record} readOnly={readOnly} card={{ acts, fresh }} />
            <CardFolds projectId={projectId} record={record} fresh={fresh} checking={view.stage === 'checking' || record.autoCheck?.state === 'running'} showMarks={showMarks} asksProblem={asksProblem} readOnly={readOnly}>
              <SpecHistory key={`${projectId}:${specId}`} projectId={projectId} specId={specId} readOnly={readOnly} onChanged={refresh} />
            </CardFolds>
          </div>
        )}
        {slots.questions && createPortal(<CardQuestions questions={theirs} fresh={fresh} first={first} step={begins ? undefined : step} readOnly={readOnly} heading={false} />, slots.questions)}
        {slots.decisions && createPortal(<CardDecisions record={record} aside={aside} fresh={fresh} step={step} readOnly={readOnly} heading={false} />, slots.decisions)}
        {slots.later && createPortal(<CardLater projectId={projectId} record={record} rest={standing.summary.rest} fresh={fresh} readOnly={readOnly} />, slots.later)}
      </li>
    </ActsProvider>
  )
}
