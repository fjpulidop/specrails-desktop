// A plan the person has not agreed to yet: its steps, in the order they are built, and the one gesture for all of them.
// What only they can decide, and what was decided for them, is one list each, whatever step it belongs to.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WandSparkles } from 'lucide-react'
import { OverflowActions, type OverflowActionItem } from '../../../../components/ui/overflow-actions'
import { useChainBuiltElsewhere } from '../../hooks/useBuiltElsewhere'
import { useAgreeDecided, useAgreementOf } from '../../hooks/useAgreement'
import { useStandingsOf } from '../../hooks/useStandingsOf'
import { agreementStore, pressedOn } from '../../lib/agreement-store'
import { firstUnanswered, planSays, seenNow, unanswered, withRecommended, type CardSays } from '../../lib/intent-card'
import { specApi, type AgreeNeeds } from '../../lib/spec-record-api'
import { carefulOf, definingDecisions, intentGaps, openMarks, type AgreedNext, type SpecChain } from '../../lib/spec-record'
import { FreshMark, Part } from '../intent-card/card-parts'
import { CardGesture, type Off } from '../intent-card/CardGesture'
import { StateAction, StateLine, STAGE_STATE, changedWords, stageWords } from '../intent-card/CardState'
import { UNKNOWN } from '../intent-card/IntentCard'
import { whereToWrite } from '../intent-card/missing'
import { freshOf, useFreshOrder, useInFront } from '../intent-card/use-fresh-parts'
import { useGoTo, whereItChanged } from '../intent-card/use-go-to'
import { useQuestionPlaces } from '../intent-card/use-question-places'
import { useSpecAction, useTellNeeds } from '../spec-panel/spec-actions'
import { useBuildableRepositories, useNeedsGit } from '../spec-panel/SpecRepositories'
import { stateLabel } from '../spec-panel/spec-words'
import { useChainChanges } from './chain-changes'
import { ChainLaunchDialog } from './ChainLaunchDialog'
import { PlanAutoCheck } from './PlanAutoCheck'
import { PlanStep, type PressedStep } from './PlanStep'

/** `onOpenSpec`: one of its Specs is saved already, and it is looked at apart. */
export function PlanCard({ projectId, chain, onOpenSpec }: { projectId: string; chain: SpecChain; onOpenSpec: (specId: number) => void }) {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction()
  const readOnly = useChainBuiltElsewhere(projectId, chain.id) !== null
  const root = useRef<HTMLElement>(null), inFront = useInFront(root), goTo = useGoTo(root)
  const order = chain.members.map(({ id }) => id), places = useFreshOrder(`${projectId}:${chain.id}`, order, inFront)
  const changes = useChainChanges(projectId, chain, run, places.put)
  // While they move one themselves, nothing is new.
  const placeOf = (id: number) => busy === 'order' ? null : places.of(id)
  useEffect(() => inFront ? agreementStore.show(projectId, chain.id) : undefined, [inFront, projectId, chain.id])
  const agreement = useAgreementOf(projectId, chain.id), agreeDecided = useAgreeDecided(), tellNeeds = useTellNeeds()
  const repositories = useBuildableRepositories(projectId).length, needsGit = useNeedsGit(projectId)
  const list = useId(), steps = useRef(new Map<number, PressedStep>())

  const standings = useStandingsOf(projectId, order)
  const intents = chain.members.filter(({ state }) => state === 'intent')
  const known = chain.members.flatMap(({ id }, index) => { const standing = standings.get(id); return standing?.record.state === 'intent' ? [{ ...standing, step: index + 1 }] : [] })
  const records = known.map(({ record }) => record)
  /** What the whole of it says to them now. */
  const seen = (): CardSays => planSays(order, seenNow(...known))
  const view = chain.intent ?? UNKNOWN
  const walking = chain.autoCheck?.state === 'running'
  const blocking = records.reduce((sum, record) => sum + unanswered(record), 0)
  const asking = known.find(({ record }) => firstUnanswered(record) !== null)
  const asked = useQuestionPlaces(), questions = records.map(asked)
  const missing = known.flatMap(({ record, step }) => intentGaps(record, repositories).map((gap) => ({ gap, step, id: record.id })))
  const marksLeft = records.reduce((sum, record) => sum + openMarks(record).length, 0)

  // A step has to be open before something of it can be shown.
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const [seek, setSeek] = useState<string | null>(null)
  const show = useCallback((ids: readonly number[], selector: string): void => { setOpen((now) => new Set([...now, ...ids])); setSeek(selector) }, [])
  useEffect(() => { if (seek) { goTo(seek); setSeek(null) } }, [seek, goTo])
  const toggle = (id: number): void => setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next })

  // What stopped the press is put in front: what changed, what the reading left, or what has to be decided.
  const [deciding, setDeciding] = useState<{ seen: CardSays; place?: AgreeNeeds['place'] } | null>(null)
  const stands = useRef({ marked: [] as number[], ids: [] as number[] })
  stands.current = { marked: records.filter((record) => openMarks(record).length > 0).map(({ id }) => id), ids: records.map(({ id }) => id) }
  useEffect(() => {
    if (agreement?.state === 'changed') goTo(whereItChanged(agreement))
    if (agreement?.state === 'marks') show(stands.current.marked, '[data-testid="spec-intent-fold-check"]')
    if (agreement?.state !== 'decide') return
    agreementStore.set(projectId, chain.id, null)
    if (!tellNeeds(agreement.needs, stands.current.ids)) setDeciding({ seen: agreement.seen, place: agreement.needs.place })
  }, [agreement, projectId, chain.id, goTo, show, tellNeeds])

  const press = (then: AgreedNext): void => {
    // Pressed again while it waits: not any more.
    if (agreement?.state === 'kept' && agreement.then === then) { agreementStore.set(projectId, chain.id, null); return }
    if (!agreement && chain.kept) {
      const end = agreementStore.beginChange(projectId, chain.id)
      void run('undo', () => specApi.undoPlan(projectId, chain.id)).finally(end)
      if (chain.kept.then === then) return
    }
    for (const { settle } of steps.current.values()) settle()
    agreementStore.set(projectId, chain.id, { state: 'kept', then, seen: seen() })
    for (const { seeAll } of [places, ...steps.current.values()]) seeAll()
  }

  const off: Off | undefined = walking ? { why: t('card.off.autoCheck') }
    : missing[0] ? { why: missing.map(({ gap, step }) => `${t('card.step.name', { step })}: ${t(`intent.gap.${gap}`)}`).join(' '), go: () => show([missing[0]!.id], `[data-spec-id="${missing[0]!.id}"] ${whereToWrite(missing[0]!.gap)}`) }
    : asking ? { why: t('card.off.asks', { count: blocking }), go: () => goTo(`[data-step="${asking.record.id}"] [data-testid="spec-intent-question"][data-position="${firstUnanswered(asking.record)}"] :is(button, textarea)`) } : undefined
  const words = walking ? t('chain.autoCheck.running', { position: Math.min(chain.autoCheck!.done + 1, chain.autoCheck!.total), total: chain.autoCheck!.total })
    : view.stage === 'asks' ? t('card.state.asks', { count: blocking }) : stageWords(t, view, null)
  const autoCheck = (): void => void run('auto-check', () => specApi.autoCheckChain(projectId, chain.id))
  const failed = intents.filter(({ id }) => standings.get(id)?.summary.intent?.stage === 'failed').map(({ id }) => id)
  const alike = new Set(intents.map(({ id }) => standings.get(id)?.summary.intent?.stage)).size < 2
  const rest = !walking && view.stage !== 'incomplete' && view.stage !== 'checking'
  const more: OverflowActionItem[] = [
    ...(rest && view.stage !== 'unread' ? [{ id: 'auto-check', label: t('card.check.run'), hint: t('chain.autoCheck.explain'), icon: <WandSparkles className="h-3.5 w-3.5" aria-hidden />, onSelect: autoCheck, testId: 'chain-auto-check' }] : []),
    ...changes.more,
  ]
  /** One that some step had already is not new. */
  const careful = [...new Set(records.flatMap(carefulOf))].map((text) => ({ text, fresh: records.every((record) => !carefulOf(record).includes(text) || freshOf(`${projectId}:${record.id}`, [`careful:${text}`, text])) ? 'new' as const : null }))
  const slots = (kind: 'questions' | 'decisions') => chain.members.map(({ id }) => <div key={id} id={`${list}-${kind}-${id}`} data-step={id} className="min-w-0 empty:hidden" />)

  return (
    <section ref={root} data-testid="spec-plan-card" data-chain-id={chain.id} data-stage={view.stage} className="flex min-w-0 flex-col gap-4">
      <header tabIndex={-1} className="flex min-w-0 items-start gap-2 outline-none">
        <div className="min-w-0 flex-1">
          <h3 className="mb-1 break-words text-strong text-foreground"><span data-testid="chain-name">{chain.name}</span><span className="ml-2 whitespace-nowrap text-caption font-normal text-muted-foreground">{t('chain.count', { count: chain.total })}</span></h3>
          <StateLine stage={view.stage} state={walking ? 'working' : STAGE_STATE[view.stage]} words={words} looked={view.looked || view.stage === 'checking'} reason={failed.map((id) => standings.get(id)?.record.reading?.detail).find(Boolean)}>
            {!readOnly && walking && <StateAction busy={busy === 'stop-auto-check'} label={t('autoCheck.stop')} testId="chain-auto-check-stop" onClick={() => void run('stop-auto-check', () => specApi.stopAutoCheckChain(projectId, chain.id))} />}
            {!readOnly && !walking && view.stage === 'failed' && <StateAction busy={busy === 'check'} label={t('card.retry')} testId="chain-check" onClick={() => void run('check', () => Promise.all(failed.map((id) => specApi.check(projectId, id))))} />}
            {!readOnly && !walking && view.stage === 'unread' && <StateAction busy={busy === 'auto-check'} label={t('card.check.run')} title={t('chain.autoCheck.explain')} testId="chain-auto-check" onClick={autoCheck} />}
          </StateLine>
          {!walking && <PlanAutoCheck chain={chain} className="mt-1" />}
        </div>
        {!readOnly && <OverflowActions label={t('chain.more')} items={more} disabled={busy !== null} testId="chain-more" />}
      </header>

      <Part title={t('card.questions')} hidden={!questions.some(({ theirs }) => theirs.length)}><div className="flex min-w-0 flex-col gap-3.5">{slots('questions')}</div></Part>
      <ol className="min-w-0 divide-y divide-border/50 border-y border-border/50" data-testid="plan-steps">
        {chain.members.map((member, index) => { const place = placeOf(member.id); return member.state === 'intent' ? (
          <PlanStep key={member.id} projectId={projectId} specId={member.id} step={index + 1} place={place} planId={chain.id} title={member.title || t('untitled')} root={root} inFront={inFront}
            places={{ questions: `${list}-questions-${member.id}`, decisions: `${list}-decisions-${member.id}` }} asked={asked} open={open.has(member.id)} onToggle={() => toggle(member.id)}
            first={!readOnly && asking?.record.id === member.id ? firstUnanswered(asking.record) : null} showMarks={agreement?.state === 'marks' && stands.current.marked.includes(member.id)} alike={alike} readOnly={readOnly}
            actions={changes.ofMember(index)} steps={steps} />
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
      <Part title={t('card.decisions')} testId="spec-intent-decisions" hidden={!questions.some(({ aside }) => aside.length) && !records.some((record) => definingDecisions(record).length)}><div className="min-w-0">{slots('decisions')}</div></Part>

      {/* Nothing is agreed to before all of it is on the screen. */}
      {!readOnly && known.length === intents.length && (
        <CardGesture primary="alone" others={['save']} primaryLabel={t('card.agree.plan')} careful={careful} recommended={records.reduce((sum, record) => sum + withRecommended(record), 0)}
          notice={agreement?.state === 'changed' ? changedWords(t, agreement) : agreement?.state === 'marks' && !off && marksLeft ? t('card.marksLeft', { count: marksLeft }) : undefined}
          agreement={pressedOn(agreement, chain.kept)} stage={view.stage} off={off} offToBuild={needsGit ? { why: t('card.off.needsGit') } : undefined} onPress={press} onLimits={() => setDeciding({ seen: seen() })} />
      )}
      {changes.dialogs}
      <ChainLaunchDialog open={deciding !== null} onOpenChange={(next) => { if (!next) setDeciding(null) }} projectId={projectId} chain={chain} place={deciding?.place} onAgree={() => deciding ? agreeDecided(projectId, chain.id, 'save', deciding.seen) : Promise.resolve('stopped')} />
    </section>
  )
}
