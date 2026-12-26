// An Intent, as the person agrees to it: one thing to read and one thing to press. What it will do, what only they can
// decide, what will be true at the end and what was decided for them; everything else is one word until it is opened.
// They correct it where it is written, or by talking.

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgreementOf, useIsChanging, useTakeBack } from '../../hooks/useAgreement'
import { useSpecSummaries } from '../../hooks/useSpecSummaries'
import { agreementStore, isWaiting, newPress, pressedOn, type Agreement } from '../../lib/agreement-store'
import { ADD, cardDrafts, fieldOf, isAdded } from '../../lib/card-drafts'
import { firstUnanswered, isBlank, ofQuestion, seenNow, unanswered, withRecommended, type CardSays } from '../../lib/intent-card'
import { lapsedWords } from '../../lib/lapsed-yes'
import { carefulOf, definingDecisions, intentGaps, openMarks, type AgreedNext, type IntentGap, type IntentView, type SpecStanding } from '../../lib/spec-record'
import { SpecRepositories, useBuildableRepositories, useNeedsGit } from '../spec-panel/SpecRepositories'
import { Fold, Since } from './card-parts'
import { CardCriteria } from './CardCriteria'
import { CardDecisions } from './CardDecisions'
import { CardFolds } from './CardFolds'
import { CardGesture, type Notice, type Off } from './CardGesture'
import { CardQuestions } from './CardQuestions'
import { CardCompletes, CardSeeing } from './CardSeeing'
import { CardSketch } from './CardSketch'
import { CardState, changedWords } from './CardState'
import { EditableText } from './EditableText'
import { whereToWrite } from './missing'
import { Unplaced } from './Unplaced'
import { freshest, useFreshParts, useInFront } from './use-fresh-parts'
import { useLapsed } from './use-lapsed'
import { useGoTo, useKeepFocus, useOpened, whereItChanged } from './use-go-to'
import { ActsProvider, useIntentActs } from './use-intent-acts'
import { useQuestionPlaces } from './use-question-places'

/** Before the server says how it stands, it is one that nobody has read. */
export const UNKNOWN: IntentView = { stage: 'unread', asks: 0, small: false, looked: true, version: '' }
/** Where what they wrote and is not saved is. */
export const NOT_SAVED = '[data-draft="failed"] textarea'
/** What is missing and is being written now is on its way. */
export const isBeingWritten = (gap: IntentGap, fields: ReadonlyMap<string, unknown>): boolean => gap === 'criteria' ? [...fields.keys()].some((field) => field === ADD || isAdded(field)) : fields.has(gap)

export function IntentCard({ projectId, standing, heading = true, marks, aside, turnRunning = false, readOnly = false, onChanged, onDecide, onLimits, children }: {
  projectId: string
  standing: SpecStanding
  /** False where the surface already names it. */
  heading?: boolean
  /** What else is known of it: its chain, the computer that has it. */
  marks?: ReactNode
  /** Its other actions. */
  aside?: ReactNode
  /** The agent of its conversation is at work. */
  turnRunning?: boolean
  /** Another computer has it: here it is only read. */
  readOnly?: boolean
  onChanged: () => void
  /** Something has to be decided before it can start. */
  onDecide: (agreement: Extract<Agreement, { state: 'decide' }>) => void
  /** They go to set the limits first. `seen`: what they had in front, once what they are writing is part of it. `by`: this card. */
  onLimits: (seen: Promise<CardSays | null>, by: string) => void
  children?: ReactNode
}) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const view = standing.summary.intent ?? UNKNOWN
  const root = useRef<HTMLDivElement>(null), by = useId()
  const inFront = useInFront(root)
  useEffect(() => inFront ? agreementStore.show(projectId, record.id) : undefined, [inFront, projectId, record.id])
  useEffect(() => agreementStore.open(by), [by])
  useKeepFocus(root)
  const fresh = useFreshParts(`${projectId}:${record.id}`, record, inFront, standing.had)
  const acts = useIntentActs(projectId, record, root, record.id, { changed: onChanged, wrote: fresh.wrote }), { fields, answering, stale } = acts.drafts
  const agreement = useAgreementOf(projectId, record.id), pressed = pressedOn(agreement, standing.kept), isWriting = useIsChanging(projectId, record.id), takeBack = useTakeBack()
  const gaps = intentGaps(record, useBuildableRepositories(projectId).length).filter((gap) => !isBeingWritten(gap, fields))
  const needsGit = useNeedsGit(projectId)
  const summaries = useSpecSummaries(projectId)
  // One mission builds one Spec at a time.
  const building = useMemo(() => record.conversationId ? [...summaries.values()].find((other) => other.id !== record.id && other.conversationId === record.conversationId && other.state === 'building' && (other.mode ?? 'live') === 'live') : undefined, [summaries, record.conversationId, record.id])
  const reading = view.stage === 'checking'
  const auto = record.autoCheck?.state === 'running'
  const looking = turnRunning && isBlank(record)
  // One that they have just answered waits no more: what they press goes after it.
  const first = readOnly ? null : firstUnanswered(record, answering), asks = unanswered(record, answering)
  const asked = useQuestionPlaces()(record)
  /** Why it is worth doing is missing, and it is asked for in its place: also while they write it, whoever writes it first. */
  const asksProblem = !readOnly && (!record.problem.trim() || (fields.has('problem') && cardDrafts.read(projectId, record.id, 'problem')?.was === ''))

  const goTo = useGoTo(root)
  const goToQuestion = (): void => goTo(`[data-testid="spec-intent-question"][data-position="${first ?? 0}"] :is(button, textarea)`)
  // A small change is its outcome, what is theirs to decide, what will be true and its drawing. The rest is one word.
  const [opened, setOpened] = useState(false)
  // What they are writing inside stays in sight.
  const isInside = (field: string): boolean => (field === 'problem' && !asksProblem) || field === 'outOfScope' || field === 'constraints' || record.decisions.some(({ id }) => field === fieldOf.instead(id)) || asked.aside.some(({ question }) => field === fieldOf.answer(question.question))
  const whole = opened || [...fields.keys()].some(isInside)
  const rest = useId(), showsRest = !view.small || whole
  const openedRest = useOpened<HTMLDivElement>(view.small && whole)
  const inside = ['seeing', 'problem', 'outOfScope', 'constraints', ...definingDecisions(record).map(({ id }) => `decision:${id}`), ...asked.aside.flatMap(({ question }) => ofQuestion(question.question))]
  const newInside = showsRest ? null : freshest(fresh, inside)
  // It has to be open before something of it can be shown.
  const [seek, setSeek] = useState<string | null>(null)
  useEffect(() => { if (seek) { goTo(seek); setSeek(null) } }, [seek, goTo])
  // What stopped the press is put in front: what changed, or what the reading left.
  const { lapsed, stopped } = useLapsed(agreement, standing), stands = stopped?.state === 'marks'
  const show = useRef<() => void>(() => undefined)
  show.current = () => {
    if (!stopped) return
    if (stands || newInside) setOpened(true)
    setSeek(stopped.state === 'marks' ? '[data-testid="spec-intent-fold-check"]' : whereItChanged(stopped))
  }
  useEffect(() => show.current(), [stopped])
  const decide = useRef(onDecide)
  decide.current = onDecide
  useEffect(() => {
    if (agreement?.state !== 'decide' || !agreementStore.isFor(by, agreement.by, inFront)) return
    // The card where they pressed is gone: this one takes it, and nobody else asks.
    if (agreement.by !== by) agreementStore.set(projectId, record.id, { ...agreement, by })
    else decide.current(agreement)
  }, [agreement, by, inFront, projectId, record.id])

  const press = (then: AgreedNext): void => {
    // Pressed again while it waits: not any more. Another of the three: that one instead.
    if (isWaiting(pressed) && pressed.then === then) { void takeBack(projectId, record.id); return }
    const seen = seenNow(standing)
    acts.settle()
    fresh.seeAll()
    cardDrafts.setStale(projectId, record.id, false)
    agreementStore.set(projectId, record.id, { state: 'kept', press: newPress(), then, seen, by })
  }
  const limits = (): void => {
    const seen = seenNow(standing)
    acts.settle()
    onLimits(agreementStore.withWhatTheyWrite(projectId, record.id, seen), by)
  }

  const repositories = <SpecRepositories projectId={projectId} record={record} readOnly={readOnly} card={{ acts, fresh }} />
  const drawing = record.sketch && <CardSketch projectId={projectId} specId={record.id} sketch={record.sketch} fresh={fresh} />

  const isUnsaved = [...fields.values()].includes('failed')
  const off: Off | undefined = auto ? { why: t('card.off.autoCheck') }
    : isUnsaved ? { why: t('card.off.notSaved'), go: () => goTo(NOT_SAVED) }
    : gaps[0] ? { why: gaps.map((gap) => t(`intent.gap.${gap}`)).join(' '), go: () => goTo(whereToWrite(gaps[0]!)) }
    : first !== null || (view.stage === 'asks' && !answering.size) ? { why: t('card.off.asks', { count: asks }), go: goToQuestion } : undefined
  const marksLeft = openMarks(record).length
  const notice: Notice | undefined = lapsed ? { text: lapsedWords(t, lapsed, marksLeft), go: stopped ? () => show.current() : lapsed.why === 'asks' && first !== null ? goToQuestion : undefined }
    : stopped?.state === 'changed' ? { text: changedWords(t, stopped), go: () => show.current() }
    : stale ? { text: t('card.changedSince') }
    : agreement?.state === 'unwritten' && !isUnsaved ? { text: t('card.notWritten') }
    : stands && !off && marksLeft ? { text: t('card.marksLeft', { count: marksLeft }), go: () => show.current() } : undefined

  return (
    <ActsProvider value={acts}>
      <div ref={root} data-testid="spec-intent-card" data-stage={view.stage} data-small={view.small} className="flex min-w-0 flex-col gap-4">
        <header tabIndex={-1} className="flex min-w-0 items-start gap-2 outline-none">
          <div className="min-w-0 flex-1">
            {(heading || !record.title.trim()) && !looking && (
              <div className="mb-1 flex min-w-0 items-baseline gap-1.5">
                <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{record.id}</span>
                {readOnly
                  ? <h2 className="min-w-0 break-words text-strong text-foreground" data-testid="spec-panel-title">{record.title || t('untitled')}</h2>
                  : <EditableText field="title" value={record.title} label={t('fields.title')} placeholder={t('intent.placeholder.title')} multiline={false} className="px-1 py-0 text-strong" testId="spec-intent-title" />}
              </div>
            )}
            <Since part="title" fresh={fresh} said={(text) => t('card.renamed', { text })} />
            <CardState projectId={projectId} record={record} view={view} kept={standing.kept} turnRunning={turnRunning} readOnly={readOnly} onChanged={onChanged} />
            {marks}
          </div>
          {aside}
        </header>

        {!looking && <>
          {readOnly
            ? record.outcome && <p className="max-w-[75ch] break-words text-title font-normal text-foreground">{record.outcome}</p>
            : (
              <div className="min-w-0">
                <EditableText field="outcome" value={record.outcome} label={t('fields.outcome')} placeholder={t('intent.placeholder.outcome')} className="-ml-1 max-w-[75ch] px-1 py-0 text-title font-normal" testId="spec-intent-outcome" />
                <Since part="outcome" fresh={fresh} />
              </div>
            )}
          {asksProblem && <EditableText field="problem" value={record.problem} label={t('fields.problem')} placeholder={t('intent.placeholder.problem')} className="max-w-[90ch] border-dashed border-border" testId="spec-intent-problem" />}
          <Unplaced record={record} />
          <CardQuestions questions={asked.theirs} fresh={fresh} first={first} readOnly={readOnly} heading={!view.small} />
          <CardCriteria record={record} fresh={fresh} small={view.small} readOnly={readOnly} />
          <CardCompletes record={record} fresh={fresh} />
          {view.small && drawing}
          {view.small && repositories}
          {view.small && <div><Fold label={t('card.details')} open={whole} fresh={newInside} own={!showsRest && fresh.isOwn(inside)} onToggle={() => setOpened(!whole)} controls={rest} testId="spec-intent-details" /></div>}
          {showsRest && (
            <div ref={openedRest} id={rest} className="flex min-w-0 scroll-mt-10 flex-col gap-4">
              <CardDecisions record={record} aside={asked.aside} fresh={fresh} readOnly={readOnly} />
              <CardSeeing record={record} fresh={fresh} />
              {!view.small && drawing}
              {!view.small && repositories}
              <CardFolds projectId={projectId} record={record} fresh={fresh} checking={reading || auto} showMarks={stands} asksProblem={asksProblem} readOnly={readOnly}>{children}</CardFolds>
            </div>
          )}
          {!readOnly && (
            <CardGesture root={root} primary="live" others={['save', 'alone']} careful={carefulOf(record).map((text) => ({ text, fresh: fresh.of(`careful:${text}`), own: fresh.isOwn([`careful:${text}`]) }))} recommended={withRecommended(record)} notice={notice} agreement={pressed} isWriting={isWriting} stage={view.stage}
              off={off} offToBuild={needsGit ? { why: t('card.off.needsGit') } : undefined} offLive={building ? { why: t('card.off.building', { id: building.id }) } : undefined}
              onPress={press} onLimits={limits} />
          )}
        </>}
      </div>
    </ActsProvider>
  )
}
