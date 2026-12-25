// An Intent, as the person agrees to it: one thing to read and one thing to press. What it will do, what only they can
// decide, what will be true at the end and what was decided for them; everything else is one word until it is opened.
// They correct it where it is written, or by talking.

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgreementOf } from '../../hooks/useAgreement'
import { useSpecSummaries } from '../../hooks/useSpecSummaries'
import { agreementStore, pressedOn, type Agreement } from '../../lib/agreement-store'
import { firstUnanswered, isBlank, ofQuestion, seenNow, unanswered, withRecommended } from '../../lib/intent-card'
import { specApi } from '../../lib/spec-record-api'
import { carefulOf, definingDecisions, intentGaps, openMarks, type AgreedNext, type IntentView, type SpecStanding } from '../../lib/spec-record'
import { SpecRepositories, useBuildableRepositories, useNeedsGit } from '../spec-panel/SpecRepositories'
import { Fold, Since } from './card-parts'
import { CardCriteria } from './CardCriteria'
import { CardDecisions } from './CardDecisions'
import { CardFolds } from './CardFolds'
import { CardGesture, type Off } from './CardGesture'
import { CardQuestions } from './CardQuestions'
import { CardCompletes, CardSeeing } from './CardSeeing'
import { CardState, changedWords } from './CardState'
import { EditableText } from './EditableText'
import { whereToWrite } from './missing'
import { Unplaced } from './Unplaced'
import { freshest, useFreshParts, useInFront } from './use-fresh-parts'
import { useGoTo, useOpened, whereItChanged } from './use-go-to'
import { useIntentActs } from './use-intent-acts'
import { useQuestionPlaces } from './use-question-places'

/** Before the server says how it stands, it is one that nobody has read. */
export const UNKNOWN: IntentView = { stage: 'unread', asks: 0, small: false, looked: true, version: '' }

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
  onLimits: () => void
  children?: ReactNode
}) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const view = standing.summary.intent ?? UNKNOWN
  const root = useRef<HTMLDivElement>(null)
  const inFront = useInFront(root)
  useEffect(() => inFront ? agreementStore.show(projectId, record.id) : undefined, [inFront, projectId, record.id])
  const fresh = useFreshParts(`${projectId}:${record.id}`, record, inFront)
  const acts = useIntentActs(projectId, record, root, record.id, { changed: onChanged, wrote: fresh.wrote })
  const agreement = useAgreementOf(projectId, record.id)
  const gaps = intentGaps(record, useBuildableRepositories(projectId).length)
  const needsGit = useNeedsGit(projectId)
  const summaries = useSpecSummaries(projectId)
  // One mission builds one Spec at a time.
  const building = useMemo(() => record.conversationId ? [...summaries.values()].find((other) => other.id !== record.id && other.conversationId === record.conversationId && other.state === 'building' && (other.mode ?? 'live') === 'live') : undefined, [summaries, record.conversationId, record.id])
  const reading = view.stage === 'checking'
  const auto = record.autoCheck?.state === 'running'
  const looking = turnRunning && isBlank(record)
  const first = readOnly ? null : firstUnanswered(record)
  const asked = useQuestionPlaces()(record)

  const goTo = useGoTo(root)
  const goToQuestion = (): void => goTo(`[data-testid="spec-intent-question"][data-position="${first ?? 0}"] :is(button, textarea)`)
  // A small change is its outcome, what is theirs to decide and what will be true. The rest is one word.
  const [whole, setWhole] = useState(false)
  const rest = useId(), showsRest = !view.small || whole
  const openedRest = useOpened<HTMLDivElement>(view.small && whole)
  const newInside = showsRest ? null : freshest(fresh, ['seeing', 'sketch', 'problem', 'outOfScope', 'constraints', ...definingDecisions(record).map(({ id }) => `decision:${id}`), ...asked.aside.flatMap(({ question }) => ofQuestion(question.question))])
  // It has to be open before something of it can be shown.
  const [seek, setSeek] = useState<string | null>(null)
  useEffect(() => { if (seek) { goTo(seek); setSeek(null) } }, [seek, goTo])
  // What stopped the press is put in front: what changed, or what the reading left.
  const stopped = agreement?.state === 'changed' || agreement?.state === 'marks' ? agreement : null, stands = stopped?.state === 'marks'
  const inside = useRef(false)
  inside.current = newInside !== null
  useEffect(() => {
    if (!stopped) return
    if (stopped.state === 'marks' || inside.current) setWhole(true)
    setSeek(stopped.state === 'marks' ? '[data-testid="spec-intent-fold-check"]' : whereItChanged(stopped))
  }, [stopped])
  const decide = useRef(onDecide)
  decide.current = onDecide
  useEffect(() => { if (agreement?.state === 'decide') decide.current(agreement) }, [agreement])

  const press = (then: AgreedNext): void => {
    // Pressed again while it waits: not any more. Another of the three: that one instead.
    if (agreement?.state === 'kept' && agreement.then === then) { agreementStore.set(projectId, record.id, null); return }
    if (!agreement && standing.kept) {
      void acts.act('undo', () => specApi.undoAgree(projectId, record.id))
      if (standing.kept.then === then) return
    }
    acts.settle()
    agreementStore.set(projectId, record.id, { state: 'kept', then, seen: seenNow(standing) })
    fresh.seeAll()
  }

  const repositories = <SpecRepositories projectId={projectId} record={record} readOnly={readOnly} card={{ acts, fresh }} />

  const off: Off | undefined = auto ? { why: t('card.off.autoCheck') }
    : view.stage === 'incomplete' ? { why: gaps.map((gap) => t(`intent.gap.${gap}`)).join(' '), go: () => { if (gaps[0]) goTo(whereToWrite(gaps[0])) } }
    : first !== null || view.stage === 'asks' ? { why: t('card.off.asks', { count: unanswered(record) }), go: goToQuestion } : undefined
  const marksLeft = openMarks(record).length
  const notice = stopped?.state === 'changed' ? changedWords(t, stopped) : acts.stale ? t('card.changedSince')
    : stands && !off && marksLeft ? t('card.marksLeft', { count: marksLeft }) : undefined

  return (
    <div ref={root} data-testid="spec-intent-card" data-stage={view.stage} data-small={view.small} className="flex min-w-0 flex-col gap-4">
      <header tabIndex={-1} className="flex min-w-0 items-start gap-2 outline-none">
        <div className="min-w-0 flex-1">
          {(heading || !record.title.trim()) && !looking && (
            <div className="mb-1 flex min-w-0 items-baseline gap-1.5">
              <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{record.id}</span>
              {readOnly
                ? <h2 className="min-w-0 break-words text-strong text-foreground" data-testid="spec-panel-title">{record.title || t('untitled')}</h2>
                : <EditableText value={record.title} onCommit={(title) => acts.edit({ title })} label={t('fields.title')} placeholder={t('intent.placeholder.title')} multiline={false} className="min-w-0 flex-1 px-1 py-0 text-strong" testId="spec-intent-title" />}
            </div>
          )}
          <Since part="title" fresh={fresh} said={(text) => t('card.renamed', { text })} />
          <CardState projectId={projectId} record={record} view={view} acts={acts} turnRunning={turnRunning} readOnly={readOnly} />
          {marks}
        </div>
        {aside}
      </header>

      {!looking && <>
        {readOnly
          ? record.outcome && <p className="max-w-[75ch] break-words text-title font-normal text-foreground">{record.outcome}</p>
          : (
            <div className="min-w-0">
              <EditableText value={record.outcome} onCommit={(outcome) => acts.edit({ outcome })} label={t('fields.outcome')} placeholder={t('intent.placeholder.outcome')} className="-ml-1 max-w-[75ch] px-1 py-0 text-title font-normal" testId="spec-intent-outcome" />
              <Since part="outcome" fresh={fresh} />
            </div>
          )}
        {!record.problem.trim() && !readOnly && <EditableText value="" onCommit={(problem) => acts.edit({ problem })} label={t('fields.problem')} placeholder={t('intent.placeholder.problem')} className="max-w-[90ch] border-dashed border-border" testId="spec-intent-problem" />}
        <Unplaced acts={acts} projectId={projectId} record={record} />
        <CardQuestions questions={asked.theirs} acts={acts} fresh={fresh} first={first} readOnly={readOnly} heading={!view.small} />
        <CardCriteria record={record} acts={acts} fresh={fresh} small={view.small} readOnly={readOnly} />
        <CardCompletes record={record} fresh={fresh} />
        {view.small && repositories}
        {view.small && <div><Fold label={t('card.details')} open={whole} fresh={newInside} onToggle={() => setWhole(!whole)} controls={rest} testId="spec-intent-details" /></div>}
        {showsRest && (
          <div ref={openedRest} id={rest} className="flex min-w-0 scroll-mt-10 flex-col gap-4">
            <CardDecisions record={record} aside={asked.aside} acts={acts} fresh={fresh} readOnly={readOnly} />
            <CardSeeing projectId={projectId} record={record} fresh={fresh} />
            {!view.small && repositories}
            <CardFolds projectId={projectId} record={record} acts={acts} fresh={fresh} checking={reading || auto} showMarks={stands} readOnly={readOnly}>{children}</CardFolds>
          </div>
        )}
        {!readOnly && (
          <CardGesture primary="live" others={['save', 'alone']} careful={carefulOf(record).map((text) => ({ text, fresh: fresh.of(`careful:${text}`) }))} recommended={withRecommended(record)} notice={notice} agreement={pressedOn(agreement, standing.kept)} stage={view.stage}
            off={off} offToBuild={needsGit ? { why: t('card.off.needsGit') } : undefined} offLive={building ? { why: t('card.off.building', { id: building.id }) } : undefined}
            onPress={press} onLimits={onLimits} />
        )}
      </>}
    </div>
  )
}
