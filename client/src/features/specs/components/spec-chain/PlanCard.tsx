// A plan the person has not agreed to yet: its steps, in the order they are built, and the one gesture for all of them.
// It is built with them starting with the first, so what that one asks is in front. What later ones ask, and what was
// decided for them in any, is one line each until they open it.

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { WandSparkles } from 'lucide-react'
import { OverflowActions, type OverflowActionItem } from '../../../../components/ui/overflow-actions'
import { cn } from '../../../../lib/utils'
import { useChainBuiltElsewhere } from '../../hooks/useBuiltElsewhere'
import { useAgreeDecided, useAgreementOf, useIsChanging, useTakeBack } from '../../hooks/useAgreement'
import { useFirstBuild } from '../../hooks/useFirstBuild'
import { useSpecSummaries } from '../../hooks/useSpecSummaries'
import { useStandingsOf } from '../../hooks/useStandingsOf'
import { agreementStore, isWaiting, newPress, pressedOn } from '../../lib/agreement-store'
import { cardDrafts, fieldOf } from '../../lib/card-drafts'
import { firstBuild } from '../../lib/first-build'
import { asAgreed, cardParts, firstUnanswered, isSameQuestion, ofQuestion, planSays, seenNow, stopsAll, unanswered, withRecommended, type AskedQuestion, type CardSays } from '../../lib/intent-card'
import { lapsedWords } from '../../lib/lapsed-yes'
import { specApi, type AgreeNeeds } from '../../lib/spec-record-api'
import { specStandingStore } from '../../lib/spec-standing-store'
import { carefulOf, intentGaps, isAskedByThem, openMarks, planStage, type AgreedNext, type PlanView, type SpecChain, type SpecRecord } from '../../lib/spec-record'
import { Fold, FreshMark, Part } from '../intent-card/card-parts'
import { CardGesture, type Notice, type Off } from '../intent-card/CardGesture'
import { StateAction, StateLine, STAGE_STATE, changedWords, failedWords, stageWords } from '../intent-card/CardState'
import { isBeingWritten, NOT_SAVED, UNKNOWN } from '../intent-card/IntentCard'
import { whereToWrite } from '../intent-card/missing'
import { freshOf, isLeftBy, useFreshOrder, useInFront, type Fresh } from '../intent-card/use-fresh-parts'
import { useGoTo, useKeepFocus, useSeek, whereItChanged } from '../intent-card/use-go-to'
import { useLapsed } from '../intent-card/use-lapsed'
import { useQuestionPlaces, type QuestionPlaces } from '../intent-card/use-question-places'
import { useCommandConsent } from '../spec-panel/CommandsElsewhere'
import { useSpecAction, useTellNeeds } from '../spec-panel/spec-actions'
import { useBuildableRepositories } from '../spec-panel/SpecRepositories'
import { useCannotBuild } from '../spec-panel/use-cannot-build'
import { stateLabel } from '../spec-panel/spec-words'
import { useChainChanges } from './chain-changes'
import { ChainLaunchDialog } from './ChainLaunchDialog'
import { PlanAutoCheck } from './PlanAutoCheck'
import { PlanStep, type PressedStep } from './PlanStep'

/** What is new of some parts of these steps, for the line that has them inside. */
function newIn(projectId: string, records: readonly SpecRecord[], isInside: (record: SpecRecord, part: string) => boolean): { fresh: Fresh; own: boolean } {
  const parts = records.flatMap((record) => cardParts(record).filter(([part]) => isInside(record, part)).map((part) => ({ is: freshOf(`${projectId}:${record.id}`, part), own: isLeftBy(`${projectId}:${record.id}`, part) }))).filter(({ is }) => is)
  return { fresh: parts.some(({ is }) => is === 'changed') ? 'changed' : parts.length ? 'new' : null, own: parts.length > 0 && parts.every(({ own }) => own) }
}

/** `onOpenSpec`: one of its Specs is saved already, and it is looked at apart. */
export function PlanCard({ projectId, chain, onOpenSpec }: { projectId: string; chain: SpecChain; onOpenSpec: (specId: number) => void }) {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction()
  // It answers when the whole reading is over: what they do on the plan meanwhile does not wait for it.
  const again = useSpecAction()
  const readOnly = useChainBuiltElsewhere(projectId, chain.id) !== null
  const root = useRef<HTMLElement>(null), by = useId(), inFront = useInFront(root), goTo = useGoTo(root)
  useKeepFocus(root)
  const order = chain.members.map(({ id }) => id), places = useFreshOrder(`${projectId}:${chain.id}`, order, inFront)
  const changes = useChainChanges(projectId, chain, run, places.put)
  // While they move one themselves, nothing is new.
  const placeOf = (id: number) => busy === 'order' ? null : places.of(id)
  useEffect(() => inFront ? agreementStore.show(projectId, chain.id) : undefined, [inFront, projectId, chain.id])
  useEffect(() => agreementStore.open(by), [by])
  const agreement = useAgreementOf(projectId, chain.id), pressed = pressedOn(agreement, chain.kept), isChanging = useIsChanging(projectId, chain.id)
  const agreeDecided = useAgreeDecided(), takeBack = useTakeBack(), tellNeeds = useTellNeeds()
  const repositories = useBuildableRepositories(projectId).length, isFirst = useFirstBuild(projectId)
  const consent = useCommandConsent(projectId, { chain: chain.id }), summaries = useSpecSummaries(projectId)
  const list = useId(), steps = useRef(new Map<number, PressedStep>())

  const standings = useStandingsOf(projectId, order)
  const bare = new Map(order.flatMap((id) => standings.get(id)?.noCommits ?? []).map((repository) => [repository.id, repository]))
  const cannotBuild = useCannotBuild(projectId, [...bare.values()], () => Promise.all(order.map((id) => specStandingStore.refresh(projectId, id))))
  const intents = chain.members.filter(({ state }) => state === 'intent')
  const known = chain.members.flatMap(({ id }, index) => { const standing = standings.get(id); return standing?.record.state === 'intent' ? [{ ...standing, step: index + 1 }] : [] })
  const records = known.map(({ record }) => record)
  // What they are writing on any of its steps.
  useSyncExternalStore(cardDrafts.subscribe, cardDrafts.version)
  const draftsOf = (id: number) => cardDrafts.of(projectId, id), answeringOf = (id: number) => draftsOf(id).answering
  /** What the whole of it says to them now. */
  const seen = (): CardSays => planSays(order, seenNow(...known))
  const view: PlanView = chain.intent ?? UNKNOWN
  /** The step it starts with, which may be saved already. */
  const starts = view.first?.id ?? order[0]
  const howItGoes = chain.members.filter(({ state }) => state === 'intent' || state === 'saved').length > 1 ? t('card.ways.plan', { step: order.indexOf(starts!) + 1 }) : t('card.ways.live')
  const stage = planStage(view)
  const walking = chain.autoCheck?.state === 'running'
  // One mission builds one Spec at a time.
  const building = useMemo(() => [...summaries.values()].find((other) => !order.includes(other.id) && other.conversationId === chain.conversationId && other.state === 'building' && (other.mode ?? 'live') === 'live'), [summaries, chain.conversationId, order.join()]) // eslint-disable-line react-hooks/exhaustive-deps -- the order by what it says
  const placed = useQuestionPlaces()
  /** What a step before it asks in the same words is asked there: one answer holds in both. */
  const asked = (record: SpecRecord): QuestionPlaces => {
    const before = records.slice(0, records.findIndex(({ id }) => id === record.id)).flatMap(({ openQuestions }) => openQuestions), { theirs, aside } = placed(record)
    return { theirs: theirs.filter(({ question }) => !before.some((other) => isSameQuestion(other.question, question.question))), aside }
  }
  const questions = new Map(records.map((record) => [record.id, asked(record)]))
  /** What keeps each step from being built: what it does not say, and what it asks and nobody recommends an answer to. */
  const lacks = known.map(({ record, step }) => ({
    id: record.id, step, gaps: intentGaps(record, repositories).filter((gap) => !isBeingWritten(gap, draftsOf(record.id).fields)),
    asks: unanswered(record, answeringOf(record.id)), first: firstUnanswered(record, answeringOf(record.id)),
  })).filter(({ gaps, asks }) => gaps.length > 0 || asks > 0)
  const own = lacks.filter(({ id }) => id === starts), others = lacks.filter(({ id }) => id !== starts)
  /** Agreeing to build it with them does not cover these: each one is asked for when its turn comes. */
  const isLater = (record: SpecRecord): boolean => others.some(({ id }) => id === record.id)
  const marksLeft = records.reduce((sum, record) => sum + openMarks(record).length, 0)

  // A step has to be open before something of it can be shown.
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const seek = useSeek(goTo)
  const show = useCallback((ids: readonly number[], selector: string): void => { setOpen((now) => new Set([...now, ...ids])); seek(selector) }, [seek])
  const toggle = (id: number): void => setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next })

  // What the later steps ask, and what was decided in any of them. What they are writing inside stays in sight.
  const [opened, setOpened] = useState({ later: false, decisions: false })
  const isWriting = (record: SpecRecord, field: string): boolean => !open.has(record.id) && draftsOf(record.id).fields.has(field)
  const isWritten = (record: SpecRecord, list: readonly AskedQuestion[]): boolean => list.some(({ question }) => isWriting(record, fieldOf.answer(question.question)))
  const later = records.filter(({ id }) => id !== starts && questions.get(id)!.theirs.length > 0), laterAsked = later.flatMap(({ id }) => questions.get(id)!.theirs)
  const waiting = later.reduce((sum, { id }) => sum + questions.get(id)!.theirs.filter(({ question }) => stopsAll(question) && !answeringOf(id).has(question.question)).length, 0)
  const showsLater = opened.later || later.some((record) => isWritten(record, questions.get(record.id)!.theirs))
  const decided = records.map((record) => ({ record, decisions: asAgreed(record).decisions, aside: questions.get(record.id)!.aside })), listed = decided.reduce((sum, { decisions, aside }) => sum + decisions.length + aside.length, 0)
  const mine = decided.reduce((sum, { decisions, aside }) => sum + decisions.filter((decision) => !isAskedByThem(decision)).length + aside.length, 0)
  const showsDecisions = opened.decisions || decided.some(({ record, aside }) => isWritten(record, aside) || record.decisions.some(({ id }) => isWriting(record, fieldOf.instead(id))))
  const isAskedIn = (list: readonly AskedQuestion[], part: string): boolean => list.some(({ question }) => ofQuestion(question.question).includes(part))

  // What stopped the press is put in front: what changed, what the reading left, or what has to be decided.
  const [deciding, setDeciding] = useState<{ seen: CardSays | Promise<CardSays | null>; place?: AgreeNeeds['place'] } | null>(null)
  const askConsent = useRef(consent.ask)
  askConsent.current = consent.ask
  const stands = useRef({ marked: [] as number[], ids: [] as number[] })
  stands.current = { marked: records.filter((record) => openMarks(record).length > 0).map(({ id }) => id), ids: records.map(({ id }) => id) }
  const { lapsed, stopped } = useLapsed(agreement, chain), isAllHere = known.length === intents.length, isMarked = marksLeft > 0
  useEffect(() => {
    if (!isAllHere) return
    if (stopped?.state === 'changed') goTo(whereItChanged(stopped))
    if (stopped?.state === 'marks' && isMarked) show(stands.current.marked, '[data-testid="spec-intent-fold-check"]')
  }, [stopped, isAllHere, isMarked, goTo, show])
  useEffect(() => {
    if (agreement?.state !== 'decide' || !agreementStore.isFor(by, agreement.by, inFront)) return
    // The card where they pressed is gone: this one takes it, and nobody else asks.
    if (agreement.by !== by) { agreementStore.set(projectId, chain.id, { ...agreement, by }); return }
    agreementStore.set(projectId, chain.id, null)
    if (tellNeeds(agreement.needs, stands.current.ids)) return
    if (agreement.then === 'live') void askConsent.current(() => void agreeDecided(projectId, chain.id, 'live', agreement.seen, by))
    else setDeciding({ seen: agreement.seen, place: agreement.needs.place })
  }, [agreement, by, inFront, projectId, chain.id, tellNeeds, agreeDecided])

  /** Says what they are writing on any of its steps, and answers what they have in front now. */
  const settle = (): CardSays => {
    const now = seen()
    for (const step of steps.current.values()) step.settle()
    return now
  }
  /** Left alone, or only saved, all of it goes at once: what a later step lacks, or asks, is shown before. True when it stops there. */
  const [needsAll, setNeedsAll] = useState(false), hadLater = useRef(false)
  useEffect(() => { if (showsLater) hadLater.current = true }, [showsLater])
  const whatElse = others[0] && (others[0].gaps[0]
    ? { text: others.flatMap(({ gaps, step }) => gaps.map((gap) => t('history.withFields', { what: t('card.step.name', { step }), fields: t(`intent.gap.${gap}`) }))).join(' '), go: () => show([others[0]!.id], `[data-spec-id="${others[0]!.id}"] ${whereToWrite(others[0]!.gaps[0]!)}`) }
    : { text: t('card.off.asks', { count: waiting }), go: () => goToLater(`[data-step="${others[0]!.id}"] [data-testid="spec-intent-question"][data-position="${others[0]!.first}"] :is(button, textarea)`) })
  const goToLater = (where: string): void => { setOpened((now) => ({ ...now, later: true })); seek(where) }
  const lacksMore = (then: AgreedNext): boolean => {
    if (then === 'live' || !later.length && !whatElse) return false
    if (whatElse) { setNeedsAll(true); whatElse.go(); return true }
    // What it takes for granted in a later step they have not had in front: once.
    if (then === 'save' || hadLater.current) return false
    setNeedsAll(true)
    goToLater('[data-testid="plan-later"] [data-testid="spec-intent-question"] :is(button, textarea)')
    return true
  }
  const press = (then: AgreedNext): void => {
    // Pressed again while it waits: not any more. Another one: that one instead.
    if (isWaiting(pressed) && pressed.then === then) { void takeBack(projectId, chain.id); return }
    if (lacksMore(then)) return
    setNeedsAll(false)
    if (then !== 'save') firstBuild.done()
    const now = settle()
    for (const { seeAll } of [places, ...steps.current.values()]) seeAll()
    for (const { id } of records) cardDrafts.setStale(projectId, id, false)
    agreementStore.set(projectId, chain.id, { state: 'kept', press: newPress(), then, seen: now, by })
  }

  const isUnsaved = records.some(({ id }) => cardDrafts.hasFailed(projectId, id))
  const off: Off | undefined = walking ? { why: t('card.off.autoCheck') }
    : isUnsaved ? { why: t('card.off.notSaved'), go: () => goTo(NOT_SAVED) }
    : own[0]?.gaps[0] ? { why: own[0].gaps.map((gap) => t('history.withFields', { what: t('card.step.name', { step: own[0]!.step }), fields: t(`intent.gap.${gap}`) })).join(' '), go: () => show([own[0]!.id], `[data-spec-id="${own[0]!.id}"] ${whereToWrite(own[0]!.gaps[0]!)}`) }
    : own[0] ? { why: t('card.off.asks', { count: own[0].asks }), go: () => goTo(`[data-step="${own[0]!.id}"] [data-testid="spec-intent-question"][data-position="${own[0]!.first}"] :is(button, textarea)`) } : undefined
  const unplaced = records.find(({ id }) => draftsOf(id).unplaced.length > 0)
  const notice: Notice | undefined = lapsed ? { text: lapsedWords(t, lapsed, marksLeft, true), go: stopped?.state === 'marks' ? () => show(stands.current.marked, '[data-testid="spec-intent-fold-check"]') : stopped ? () => goTo(whereItChanged(stopped)) : lapsed.why === 'asks' ? off?.go ?? whatElse?.go : undefined }
    : agreement?.state === 'changed' ? { text: changedWords(t, agreement), go: () => goTo(whereItChanged(agreement)) }
    : unplaced ? { text: t('card.unplaced.where'), go: () => goTo(`[data-spec-id="${unplaced.id}"] [data-testid="spec-intent-unplaced"]`) }
    : records.some(({ id }) => draftsOf(id).stale) ? { text: t('card.changedSince') }
    : agreement?.state === 'unwritten' && !isUnsaved ? { text: t('card.notWritten') }
    : agreement?.state === 'marks' && !off && marksLeft ? { text: t('card.marksLeft', { count: marksLeft }), go: () => show(stands.current.marked, '[data-testid="spec-intent-fold-check"]') }
    : needsAll && !off && whatElse ? whatElse
    : needsAll && !off && later.length ? { text: t('card.step.laterFirst', { count: laterAsked.length }) } : undefined
  const starting = records.find(({ id }) => id === starts)
  const words = walking ? t('chain.autoCheck.running', { position: Math.min(chain.autoCheck!.done + 1, chain.autoCheck!.total), total: chain.autoCheck!.total })
    : stage === 'asks' && starting ? t('card.state.asks', { count: unanswered(starting) }) : stageWords(t, { ...view, stage }, null)
  const autoCheck = (): void => void run('auto-check', () => specApi.autoCheckChain(projectId, chain.id))
  const failed = intents.filter(({ id }) => standings.get(id)?.summary.intent?.stage === 'failed').map(({ id }) => id)
  const alike = new Set(intents.map(({ id }) => standings.get(id)?.summary.intent?.stage)).size < 2
  const rest = !walking && view.stage !== 'incomplete' && view.stage !== 'checking'
  const more: OverflowActionItem[] = [
    ...(rest ? [{ id: 'auto-check', label: t('card.check.run'), hint: t('chain.autoCheck.explain'), icon: <WandSparkles className="h-3.5 w-3.5" aria-hidden />, onSelect: autoCheck, testId: 'chain-auto-check' }] : []),
    ...changes.more,
  ]
  /** One that some step had already is not new. */
  const careful = [...new Set(records.flatMap(carefulOf))].map((text) => {
    const cards = records.filter((record) => carefulOf(record).includes(text)).map(({ id }) => `${projectId}:${id}`), part = [`careful:${text}`, text] as const
    return { text, fresh: cards.every((card) => freshOf(card, part)) ? 'new' as const : null, own: cards.every((card) => isLeftBy(card, part)) }
  })
  const slot = (kind: 'asked' | 'later' | 'decisions' | 'after', id: number) => <div key={id} id={`${list}-${kind}-${id}`} data-step={id} className="min-w-0 empty:hidden" />
  // Those of the step it starts with are always in front. One of another step that everything has come to wait for says so.
  const placesOf = (id: number) => ({ questions: id === starts ? `${list}-asked-${id}` : showsLater ? `${list}-later-${id}` : undefined, decisions: showsDecisions ? `${list}-decisions-${id}` : undefined, later: `${list}-after-${id}` })
  const firstOf = (id: number): number | null => readOnly ? null : (own[0] ?? (needsAll ? others[0] : undefined))?.id === id ? (own[0] ?? others[0])!.first : null
  const laterWords = [t('card.step.later', { count: laterAsked.length }), ...(waiting === laterAsked.length ? [t('card.step.laterWait', { count: waiting })] : waiting ? [] : [t('card.step.laterGo', { count: laterAsked.length })])].join(' · ')

  return (
    <section ref={root} data-testid="spec-plan-card" data-chain-id={chain.id} data-stage={view.stage} className="flex min-w-0 flex-col gap-4">
      <header tabIndex={-1} className="flex min-w-0 items-start gap-2 outline-none">
        <div className="min-w-0 flex-1">
          <h3 className="mb-1 break-words text-strong text-foreground"><span data-testid="chain-name">{chain.name}</span><span className="ml-2 whitespace-nowrap text-caption font-normal text-muted-foreground">{t('chain.count', { count: chain.total })}</span></h3>
          <StateLine stage={stage} state={walking ? 'working' : STAGE_STATE[stage]} words={words} looked={view.looked || view.stage === 'checking'} failed={!walking && view.stage === 'failed' ? failedWords(t, failed.map((id) => standings.get(id)?.record.reading).find((reading) => reading?.why), chain.kept) : undefined}>
            {!readOnly && walking && <StateAction busy={busy === 'stop-auto-check'} label={t('autoCheck.stop')} testId="chain-auto-check-stop" onClick={() => void run('stop-auto-check', () => specApi.stopAutoCheckChain(projectId, chain.id))} />}
            {!readOnly && !walking && view.stage === 'failed' && <StateAction busy={again.busy !== null} label={t('card.retry')} testId="chain-check" onClick={() => void again.run('check', () => Promise.all(failed.map((id) => specApi.check(projectId, id))))} />}
          </StateLine>
          {!walking && <PlanAutoCheck chain={chain} className="mt-1" />}
        </div>
        {!readOnly && <OverflowActions label={t('chain.more')} items={more} disabled={busy !== null} testId="chain-more" />}
      </header>

      <ol className="min-w-0 divide-y divide-border/50 border-y border-border/50" data-testid="plan-steps">
        {chain.members.map((member, index) => { const place = placeOf(member.id); return member.state === 'intent' ? (
          <PlanStep key={member.id} projectId={projectId} specId={member.id} step={index + 1} place={place} planId={chain.id} title={member.title || t('untitled')} root={root} inFront={inFront}
            places={placesOf(member.id)} begins={member.id === starts} asked={asked} open={open.has(member.id)} onToggle={() => toggle(member.id)}
            first={firstOf(member.id)} showMarks={stopped?.state === 'marks' && stands.current.marked.includes(member.id)} alike={alike} readOnly={readOnly}
            actions={changes.ofMember(index)} busy={busy !== null} steps={steps} />
        ) : (
          <li key={member.id} className="flex min-w-0 items-start py-1.5" data-testid="plan-step" data-spec-id={member.id} data-spec-state={member.state}>
            <button type="button" data-fresh={place ?? undefined} onClick={() => onOpenSpec(member.id)} aria-label={t('chain.open', { id: member.id })} className="flex min-w-0 flex-1 items-start rounded-control py-0.5 pl-5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <span className="num flex h-5 w-5 shrink-0 items-center justify-center text-caption text-muted-foreground">{index + 1}</span>
              <span className="min-w-0 flex-1 break-words px-1"><span className="block text-strong text-foreground">{member.title || t('untitled')}{place && <> <FreshMark fresh={place} /></>}</span><span className="block text-caption text-muted-foreground">{stateLabel(t, member.state)}</span></span>
            </button>
            <span className="flex shrink-0 items-center gap-1 pl-1"><span className="num font-mono text-caption text-muted-foreground">#{member.id}</span>{!readOnly && <OverflowActions label={t('chain.memberActions', { id: member.id })} items={changes.ofMember(index)} disabled={busy !== null} testId={`chain-member-more-${member.id}`} />}</span>
          </li>
        ) })}
      </ol>
      {/* What comes after the plan, and after any step while the rest is being written. */}
      <div className={cn('flex min-w-0 flex-col gap-3', !records.some(({ later }) => later?.length) && 'hidden')}>{records.map(({ id }) => slot('after', id))}</div>
      <Part title={t('card.questions')} hidden={!questions.get(starts ?? NaN)?.theirs.length}>{starts !== undefined && slot('asked', starts)}</Part>
      {(later.length > 0 || listed > 0) && (
        <div className="flex min-w-0 flex-col gap-1">
          {later.length > 0 && (
            <div className="min-w-0" data-testid="plan-later">
              <Fold label={laterWords} open={showsLater} strong={needsAll} {...(showsLater ? {} : newIn(projectId, later, (record, part) => isAskedIn(questions.get(record.id)!.theirs, part)))} onToggle={() => setOpened((now) => ({ ...now, later: !showsLater }))} controls={`${list}-later`} testId="plan-later-open" />
              {showsLater && <div id={`${list}-later`} className="mb-2 mt-1.5 flex min-w-0 flex-col gap-3.5 pl-4">{later.map(({ id }) => slot('later', id))}</div>}
            </div>
          )}
          {listed > 0 && (
            <div className="min-w-0" data-testid="spec-intent-decisions">
              <Fold label={mine ? t('card.mine', { count: mine }) : t('card.decisions')} open={showsDecisions} {...(showsDecisions ? {} : newIn(projectId, records, (record, part) => part.startsWith('decision:') || isAskedIn(questions.get(record.id)!.aside, part)))} onToggle={() => setOpened((now) => ({ ...now, decisions: !showsDecisions }))} controls={`${list}-decisions`} testId="plan-decisions-open" />
              {showsDecisions && <div id={`${list}-decisions`} aria-label={t('card.decisions')} role="group" className="mt-0.5 min-w-0 pl-4">{records.map(({ id }) => slot('decisions', id))}</div>}
            </div>
          )}
        </div>
      )}

      {/* Nothing is agreed to before all of it is on the screen. */}
      {!readOnly && known.length === intents.length && (
        <CardGesture root={root} primary="live" others={['save', 'alone']} primaryLabel={t('card.agree.plan')} ways={isFirst ? { live: howItGoes, alone: t('card.ways.alone') } : undefined} otherwise={isFirst ? undefined : howItGoes}
          careful={careful} recommended={records.reduce((sum, record) => sum + (isLater(record) ? 0 : withRecommended({ openQuestions: questions.get(record.id)!.theirs.map(({ question }) => question) })), 0)} notice={notice} agreement={pressed} isWriting={isChanging} stage={stage}
          off={off} offToBuild={cannotBuild} offLive={building ? { why: t('card.off.building', { id: building.id }) } : undefined}
          onPress={press} onLimits={() => { if (!lacksMore('alone')) setDeciding({ seen: agreementStore.withWhatTheyWrite(projectId, chain.id, settle()) }) }} />
      )}
      {changes.dialogs}
      {consent.dialog}
      <ChainLaunchDialog open={deciding !== null} onOpenChange={(next) => { if (!next) setDeciding(null) }} projectId={projectId} chain={chain} place={deciding?.place} onAgree={() => deciding ? agreeDecided(projectId, chain.id, 'save', deciding.seen, by) : Promise.resolve('stopped')} />
    </section>
  )
}
