// ─── The Spec of a conversation in the mission's run strip ─────────────────────
// A conversation defines one Spec and then builds it. That Spec is ONE entry of
// the strip above the composer, keyed by the Spec so the strip morphs in place:
//   Intent      → calm; its panel is the card the person reads and agrees to. It
//                 opens by itself when the agent first presents the Intent, when a
//                 question of theirs comes up and when what they pressed could not go on.
//   saved       → calm; the panel offers to build it, with the person or alone. From the
//                 moment they ask for it the strip says that it is starting, and the
//                 panel opens again if it could not.
//   building    → running; the panel says how every criterion stands and what is
//                 left before a delivery. Built with them, the panel folds when it
//                 starts: what goes on is in the conversation behind.
//   something waits for the person (an amendment, a Spec that stopped) → a decision:
//                 the panel opens and the mission list shows its attention dot.
//   it waits for their go-ahead to be delivered → a decision too, and the panel stays
//                 folded: the agent asks in the conversation, beside where to see it. The
//                 strip has the button.
//   delivered   → calm while its pull request waits; running while a rail still
//                 watches its checks.
//   it was defined here and is built in a conversation of its own, or goes on being
//                 defined in another mission → calm, with the way to it: here the
//                 person goes on with something else.
//   the mission is on another computer → calm, with that computer's mark: it runs
//                 and waits for the person there, not here.
//   a plan → one entry for all its Specs, and it stays once they are finished: how it
//                 ended, what is not merged yet, and where it is. What the person goes on
//                 with meanwhile has its own beside it.
//   another computer builds the Spec or the chain → calm too: it is decided there.
//   that computer is not in the account any more → what it asked is a decision here,
//                 and so is what it left half built: nobody goes on with it.
// The panel is the Spec panel itself: person and agent look at the same record.

import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileCheck2, Link2 } from 'lucide-react'
import { formatElapsed } from '../../../lib/format-duration'
import { parseTimestampMs } from '../../../lib/relative-time'
import { useAgentChat } from '../../missions/context/AgentChatContext'
import { useIsStreaming } from '../../missions/hooks/useAgentLive'
import { latestPlan } from '../../missions/lib/mission-plan-row'
import type { MissionConversationMode, MissionConversationRef, MissionConversationSlotProps, MissionExtensions, MissionLiveRun, MissionLiveRunTone } from '../../missions/context/MissionExtensionsContext'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { MissionElsewhereMark } from '../../cloud-profiles/components/MissionElsewhere'
import { useHasLeft, useLastSeen } from '../../cloud-profiles/hooks/useLastSeen'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import type { BuildView, CloudView } from '../../cloud-profiles/lib/types'
import { useChainBuiltElsewhere, useSpecBuiltElsewhere, useSpecTurnElsewhere } from '../hooks/useBuiltElsewhere'
import { useConversationPlan } from '../hooks/useSpecChains'
import { useAgreementOf } from '../hooks/useAgreement'
import { useConversationSpec, useMovedSpec, useSpecStanding } from '../hooks/useSpecStanding'
import { useSpecSummaries } from '../hooks/useSpecSummaries'
import { useStandingsOf } from '../hooks/useStandingsOf'
import { useWorkedMs } from '../hooks/useWorkedMs'
import { isToBeRead, isWaiting, pressedOn, type Agreement, type Pressed } from '../lib/agreement-store'
import { firstUnanswered, unanswered } from '../lib/intent-card'
import { agreeLabel, lapsedInShort, lapsedOn } from '../lib/lapsed-yes'
import { specSummariesStore } from '../lib/spec-summaries-store'
import { abandonedNeedsPerson, abandonedTasks, chainNeedsPerson, chainPause, chainRunState, goesOnIn, personTasks, planStage, railRunState, specRunState, summaryNeedsPerson, type IntentStage, type LapsedYes, type PersonTask, type SpecChain, type SpecRecord, type SpecStanding, type SpecState, type SpecSummary } from '../lib/spec-record'
import { changedWords, stageWords, STAGE_STATE } from './intent-card/CardState'
import { WentOn } from './intent-card/WentOn'
import { PlanPanel } from './spec-chain/PlanPanel'
import { SpecPanel } from './spec-panel/SpecPanel'
import { standingLabel, stateLabel, type SpecT } from './spec-panel/spec-words'
import { worksAlone } from '../lib/works-alone'

const specRunKey = (specId: number): string => `spec:${specId}`
const planRunKey = (chainId: string): string => `chain:${chainId}`
/** Something of a finished plan is delivered and not merged. */
const isUnmerged = (chain: SpecChain): boolean => chain.standing === 'done' && chain.members.some((member) => member.state === 'delivered')
/** It is being built with them in this conversation, or it is about to be. */
const isLiveHere = (chain: SpecChain, conversationId: string): boolean => chain.starting === 'live' || (chain.state === 'running' && chain.members.some((member) => member.id === chain.current && member.mode === 'live' && member.conversationId === conversationId))

/** What the entry of a mission that another computer has does not do here: run, wait for the person, open by itself. */
const CALM = { tone: 'info', working: false, autoOpenToken: null, autoFoldToken: null, wantsPrimary: false } as const satisfies Partial<MissionLiveRun>

/** What they pressed on the card, when it has not happened yet, or what came of it. `plan`: on the card of several. `lapsed`: a yes that waited and did not go ahead. */
function pressed(t: SpecT, agreement: Pressed | null, lapsed: LapsedYes | null, stage: IntentStage | undefined, plan = false): string {
  if (lapsed) return lapsedInShort(t, lapsed, plan)
  if (!isWaiting(agreement) && agreement?.state !== 'sending') return agreement?.state === 'changed' ? changedWords(t, agreement) : agreement?.state === 'unwritten' ? t('card.notWritten') : ''
  const what = agreeLabel(t, agreement.then, plan)
  return isWaiting(agreement) && isToBeRead(stage) ? `${what} · ${t('card.agree.whenRead')}` : what
}
/** What stops an Intent or a plan, or what they pressed on it: the card says it, so it is put in front of them again. `question`: the one that everything waits for, null until it is known which. Null: that has to be known first. */
function stoppedAt(agreement: Agreement | null, lapsed: LapsedYes | null, stage: IntentStage | undefined, question: string | null): string | null {
  if (lapsed) return `:lapsed:${lapsed.at}`
  if (agreement?.state === 'changed' || agreement?.state === 'marks' || agreement?.state === 'unwritten') return `:${agreement.state}:${agreement.at}`
  return stage !== 'asks' ? '' : question === null ? null : `:asks:${question}`
}
/** The question that nothing goes on without, of those. */
const stoppedBy = (records: Iterable<SpecRecord>): string | null => { for (const record of records) { const at = record.state === 'intent' ? firstUnanswered(record) : null; if (at !== null) return record.openQuestions[at]!.question } return null }

/**
 * The plan of a conversation as ONE entry of the strip: several Intents in order, held
 * together by a chain. While it is a plan the panel is the card the person agrees to, one
 * for all of them; once launched it says how far the chain is, and how it ended. `there`: another computer builds it, when that one was last seen, and
 * whether it is not in the account any more (`left`). `asksThere`: what the chain waits for is decided on another computer. `failed`: when its building could not start.
 */
function planRun(t: SpecT, chain: SpecChain, projectId: string, conversationId: string, agreement: Agreement | null, asks: { count: number; first: string | null }, there: { mark: string; seen: string | null; left: boolean } | null, asksThere: boolean, failed: string | undefined): MissionLiveRun {
  const draft = chain.state === 'draft', view = draft ? chain.intent : undefined, stage = view && planStage(view), lapsed = draft ? lapsedOn(agreement, chain) : null, stop = stoppedAt(agreement, lapsed, stage, asks.first)
  const waits = !asksThere && chainNeedsPerson(chain), moves = chain.standing === 'working' || chain.standing === 'checks', pause = chainPause(chain)
  // Nobody goes on with it.
  const abandoned = !!there?.left && moves
  const walk = chain.autoCheck?.state === 'running' ? chain.autoCheck : undefined, starting = draft ? chain.starting : undefined
  // How it stands is said by the card too: beside the title of the open panel there is only what they pressed.
  const stands = !view || !stage || walk ? '' : stage === 'asks' && asks.count ? t('card.state.asks', { count: asks.count }) : stageWords(t, { ...view, stage }, null)
  const tone: MissionLiveRunTone = waits || abandoned ? 'decision' : there ? 'info' : starting ? 'launching' : pause || chain.standing === 'held' ? 'paused' : moves ? 'running' : 'info'
  return {
    key: planRunKey(chain.id),
    label: t('chain.label'),
    title: chain.name,
    tone,
    state: starting ? 'working' : stage ? (walk ? 'working' : STAGE_STATE[stage]) : abandoned ? 'blocked' : there && there.seen !== null && moves ? 'queued' : pause ? 'paused' : chainRunState(chain.standing),
    working: chain.standing === 'working' && !pause && (!there || there.seen === null),
    headline: <span data-testid="spec-plan-headline">{starting ? `${chain.name} · ${t('standing.starting')}` : draft ? [t('chain.strip.headline', { count: chain.total }), stands].filter(Boolean).join(' · ') : `${chain.name} · ${abandoned ? t('strip.task.abandoned') : there && moves ? there.mark : t(pause ? `standing.${pause}` : `chain.standing.${chain.standing}`)}`}</span>,
    meta: starting ? undefined : walk ? t('chain.autoCheck.running', { position: Math.min(walk.done + 1, walk.total), total: walk.total })
      : view && stage ? pressed(t, pressedOn(agreement, chain.kept), lapsed, stage, true) || undefined
        : draft ? t('chain.strip.ready') : [t('chain.progress', { done: chain.done, total: chain.total }), ...(isUnmerged(chain) ? [t('chain.strip.unmerged')] : [])].join(' · '),
    panel: <PlanPanel projectId={projectId} chain={chain} conversationId={conversationId} />,
    // It opens by itself when the agent adds a step, when something of it stops them or its building could not start, and whenever the chain waits for the person.
    autoOpenToken: starting ? null : failed ? `chain:${chain.id}:not-started:${failed}` : waits ? `chain:${chain.id}:${chain.standing}:${chain.current ?? ''}` : abandoned ? `chain:${chain.id}:abandoned` : draft && chain.total > 0 && stop !== null ? `plan:${chain.id}:${chain.total}${stop}` : null,
    autoFoldToken: !there && isLiveHere(chain, conversationId) ? `live:${chain.id}` : null,
    // The one gesture for all of it stays one click away while the panel is folded.
    wantsPrimary: !!view && !there && !starting,
    mode: { label: t('chain.label'), icon: Link2 },
    attributes: { 'data-chain-id': chain.id, 'data-chain-standing': chain.standing },
  }
}

const TASK_STATE: Record<PersonTask['kind'], RunState> = { amendment: 'needs-input', deliver: 'review', redeliver: 'review', findings: 'blocked', stopped: 'blocked', 'fill-in': 'needs-input' }

/** Its building is being started, and nothing of it is there yet. */
const startingOf = (summary: SpecSummary): SpecSummary['starting'] => summary.state === 'saved' ? summary.starting : undefined
/** The agent asks it in the conversation when it ends, beside where to see it: the card does not cover that to ask it again. */
const isAskedThere = ({ kind }: PersonTask): boolean => kind === 'deliver' || kind === 'redeliver'

/** How an Intent that has something written stands. */
const stageState = ({ state, intent, criteria }: SpecSummary): RunState | undefined => state === 'intent' && intent && criteria.total > 0 ? STAGE_STATE[intent.stage] : undefined

function headline(t: SpecT, summary: SpecSummary, standing: SpecStanding | null, tasks: PersonTask[]): string {
  if (startingOf(summary)) return t('standing.starting')
  if (tasks[0]) return t(`strip.task.${tasks[0].kind}`)
  if (summary.state === 'intent') return summary.intent && summary.criteria.total ? stageWords(t, summary.intent, standing?.record ?? null) : t('strip.intentEmpty')
  if (summary.state === 'building' || summary.state === 'delivered') return standing?.standing ? standingLabel(t, standing.standing) : summary.state === 'building' ? t(summary.mode === 'alone' ? 'board.onRail' : 'strip.building') : stateLabel(t, 'delivered')
  return stateLabel(t, summary.state)
}

/** How long its agents have worked, which goes on while one works. */
function Worked({ usage, isSeen }: { usage: NonNullable<SpecStanding['usage']>; isSeen: boolean }) {
  return <>{formatElapsed(useWorkedMs((usage.total ?? usage).workedMs, isSeen && !!usage.workingSince))}</>
}

/** `isSeen`: what its computer does now is known. */
function meta(t: SpecT, summary: SpecSummary, standing: SpecStanding | null, agreement: Agreement | null, isSeen: boolean): ReactNode {
  if (summary.state === 'intent') return pressed(t, pressedOn(agreement, standing?.kept), lapsedOn(agreement, standing ?? {}), summary.intent?.stage)
  if (summary.state === 'saved') return ''
  const { proven, total } = summary.criteria, step = isSeen && summary.state === 'building' ? standing?.usage?.step : undefined
  // The proofs come almost all at once, near the end: until then, and while steps are left, its plan says how far it is.
  const shown = step && (proven === 0 || step.number < step.of) ? t('strip.step', { number: step.number, of: step.of }) : t('criteria.progress', { proven, total })
  return standing?.usage && summary.state === 'building' ? <>{shown} · <Worked usage={standing.usage} isSeen={isSeen} /></> : shown
}

export function useSpecLiveRuns({ conversationId, projectId }: MissionConversationSlotProps): readonly MissionLiveRun[] {
  const { t } = useTranslation('specPanel')
  const { spec: own } = useConversationSpec(projectId, conversationId)
  const gone = useMovedSpec(own ? null : projectId, conversationId)
  const { standing, refresh } = useSpecStanding(own || gone !== null ? projectId : null, own?.id ?? gone)
  const spec = useMemo(() => own ?? (gone !== null && standing?.record.id === gone ? { id: gone, state: standing.record.state, summary: standing.summary } : null), [own, gone, standing])
  const agreement = useAgreementOf(projectId ?? '', own?.id ?? 0)
  // Another computer builds it: nothing of it waits for the person in this conversation.
  const built = useSpecBuiltElsewhere(spec ? projectId : null, spec?.id ?? 0), seen = useLastSeen(built)
  const { t: tc } = useTranslation('cloudProfiles')
  const plan = useConversationPlan(projectId, conversationId)
  const planAgreement = useAgreementOf(projectId ?? '', plan?.id ?? '')
  const steps = useStandingsOf(projectId, useMemo(() => plan?.state === 'draft' ? plan.members.map(({ id }) => id) : [], [plan]))
  // The same of its chain, which may also wait for a Spec that another computer has by itself.
  const planBuilt = useChainBuiltElsewhere(projectId ?? '', plan?.id ?? ''), planSeen = useLastSeen(planBuilt)
  const waitsThere = useSpecTurnElsewhere(plan?.standing === 'stopped' ? projectId : null, plan?.current ?? 0)
  // What waited on a computer that is not in the account any more waits here.
  const hasLeft = useHasLeft()
  const { active, messages } = useAgentChat()
  const streaming = useIsStreaming() && active?.id === conversationId
  // What there is only once its agent has ended, as where to see what it built, is read then.
  const wasStreaming = useRef(streaming)
  useEffect(() => { if (wasStreaming.current && !streaming) void refresh(); wasStreaming.current = streaming }, [streaming, refresh])
  // The step its agent is on is no change of the Spec, and nobody tells it: it is read again as the plan of the conversation moves.
  const planAt = useMemo(() => latestPlan(active?.id === conversationId ? messages : [])?.steps.map(({ status }) => status).join(' '), [active?.id, conversationId, messages])
  const builds = spec?.state === 'building', planWas = useRef({ conversationId, planAt })
  useEffect(() => {
    const was = planWas.current
    planWas.current = { conversationId, planAt }
    if (builds && was.conversationId === conversationId && was.planAt !== planAt) void refresh()
  }, [builds, conversationId, planAt, refresh])
  // Another computer has the mission: it is only read here.
  const place = active?.id === conversationId ? active?.elsewhere : undefined
  return useMemo((): readonly MissionLiveRun[] => {
    const inPlace = (run: MissionLiveRun): MissionLiveRun => place
      ? { ...run, ...(run.tone === 'decision' && hasLeft(place.computerId) ? {} : CALM), meta: <><MissionElsewhereMark place={place} />{run.meta}</> } : run
    const runs: MissionLiveRun[] = []
    // A conversation that holds a plan shows the plan: its first step is the conversation's own Spec, and it is in there. What it goes on with is
    // beside it: an Intent of its own, or a Spec that came after the plan. With that, a finished plan stays only while something of it is not merged.
    const goesOn = !!spec && spec.state !== 'closed' && spec.state !== 'discarded' && (!plan || !plan.members.some(({ id }) => id === spec.id) && (spec.state === 'intent' || plan.members.some(({ id }) => id < spec.id)))
    const showsPlan = !!plan && (plan.state !== 'done' || !goesOn || isUnmerged(plan))
    if (plan && showsPlan && projectId && conversationId) {
      const asksThere = [planBuilt, waitsThere].some((build) => build && !hasLeft(build.computer.id))
      const records = [...steps.values()].map(({ record }) => record), first = plan.intent?.first?.id, begins = records.filter(({ id }) => first === undefined || id === first)
      const asks = { count: begins.reduce((sum, record) => sum + (record.state === 'intent' ? unanswered(record) : 0), 0), first: stoppedBy(begins) }
      const failed = records.find((record) => record.state === 'saved' && record.notStarted)?.notStarted?.at
      runs.push(inPlace(planRun(t, plan, projectId, conversationId, planAgreement, asks, planBuilt && { mark: tc('elsewhere.mark', { computer: planBuilt.computer.name }), seen: planSeen, left: hasLeft(planBuilt.computer.id) }, asksThere, failed)))
    }
    // Every other Intent that it is defining has its card here too. With several, each says its number.
    const others = projectId && own?.beside ? own.beside.filter(({ id }) => !plan?.members.some((member) => member.id === id)) : []
    const several = others.length + (goesOn && spec.state === 'intent' ? 1 : 0) > 1, labelOf = (id: number): string => several ? `${t('strip.labelIntent')} #${id}` : t('strip.labelIntent')
    const panelOf = (id: number): ReactNode => <SpecPanel projectId={projectId!} specId={id} conversationId={conversationId} turnRunning={streaming} className="px-0.5" />
    for (const summary of others) runs.push(inPlace({
      ...CALM, key: specRunKey(summary.id), label: labelOf(summary.id), title: `#${summary.id} ${summary.title}`.trim(), state: stageState(summary) ?? specRunState(summary.state),
      headline: <span data-testid="spec-strip-headline">{headline(t, summary, null, [])}</span>, panel: panelOf(summary.id),
      autoOpenToken: summary.criteria.total > 0 ? `intent:${summary.id}` : null, wantsPrimary: summary.criteria.total > 0,
      mode: { label: t('strip.label'), icon: FileCheck2 }, attributes: { 'data-spec-id': String(summary.id), 'data-spec-state': summary.state },
    }))
    if (!spec || !projectId || (showsPlan && !goesOn)) return runs
    // They defined it here as a plan, and as a plan it went.
    if (own?.plan) return [...runs, {
      key: planRunKey(own.plan.id), label: t('chain.label'), title: own.plan.name, state: 'queued', ...CALM,
      headline: <span data-testid="spec-plan-headline">{t('strip.wentOn')}</span>, panel: <WentOn title={own.plan.name} mission={own.plan.conversationId} />,
      mode: { label: t('chain.label'), icon: Link2 }, attributes: { 'data-chain-id': own.plan.id },
    }]
    // The standing follows the Spec a moment after its summary: until it is the same Spec, only the summary speaks.
    const known = standing && standing.record.id === spec.id ? standing : null
    const summary = known?.summary ?? spec.summary
    if (summary.state === 'closed' || summary.state === 'discarded') return runs
    const left = !!built && hasLeft(built.computer.id)
    // It is decided where it goes on.
    const other = goesOnIn(summary, conversationId), away = !own || other !== undefined
    const wentOn = summary.state === 'intent' ? other : undefined
    const tasks = !known || away || (built && !left) || (place && !hasLeft(place.computerId)) ? [] : left ? abandonedTasks(known) : personTasks(known)
    const building = summary.state === 'building', starting = startingOf(summary)
    // Half built, and nobody goes on with it.
    const abandoned = left && building && !summaryNeedsPerson(summary)
    const watching = !left && summary.state === 'delivered' && known?.standing !== undefined && known.standing !== 'delivered'
    const tone: MissionLiveRunTone = tasks.length || abandoned ? 'decision' : built ? 'info' : starting ? 'launching' : building || watching ? (known?.standing && railRunState(known.standing) === 'paused' ? 'paused' : 'running') : 'info'
    const state: RunState = tasks[0] ? TASK_STATE[tasks[0].kind] : abandoned ? 'blocked' : starting ? 'working'
      : seen !== null && (building || watching) ? 'queued' : place && !built ? specRunState(summary.state) : stageState(summary) ?? specRunState(summary.state, left ? undefined : known?.standing)
    const working = (building || watching) && seen === null && ((streaming && !built && !away) || known?.usage?.turnLive === true || known?.delivering === true)
    const opens = tasks.filter((task) => !isAskedThere(task)), notStarted = summary.state === 'saved' && !starting ? known?.record.notStarted : undefined
    const stop = stoppedAt(agreement, summary.state === 'intent' ? lapsedOn(agreement, known ?? {}) : null, summary.intent?.stage, known && stoppedBy([known.record]))
    const run: MissionLiveRun = {
      key: specRunKey(spec.id),
      label: summary.state === 'intent' ? labelOf(spec.id) : t('strip.label'),
      title: `#${spec.id} ${summary.title}`.trim(),
      tone, state: wentOn ? specRunState(summary.state) : state, working,
      headline: <span data-testid="spec-strip-headline">{wentOn ? t('strip.wentOn') : away && building ? `${t(`mode.${known?.record.mode ?? 'alone'}`)} · ${headline(t, summary, known, tasks)}` : abandoned ? t('strip.task.abandoned') : built && !left && (building || watching) ? tc('elsewhere.mark', { computer: built.computer.name }) : headline(t, summary, left ? null : known, tasks)}</span>,
      meta: wentOn ? undefined : meta(t, summary, known, agreement, seen === null) || undefined,
      panel: wentOn ? <WentOn id={spec.id} title={summary.title} mission={wentOn} /> : panelOf(spec.id),
      // It opens by itself when the agent first presents the Intent, when its building could not start, and whenever something new waits for the person that is not asked in the conversation.
      autoOpenToken: opens.length ? `task:${spec.id}:${opens.map((task) => task.kind === 'amendment' ? task.amendment.id : task.kind).join(',')}` : notStarted ? `spec:${spec.id}:not-started:${notStarted.at}` : abandoned ? `task:${spec.id}:abandoned` : summary.state === 'intent' && summary.criteria.total > 0 && !built && stop !== null ? `intent:${spec.id}${stop}` : null,
      autoFoldToken: !built && (starting === 'live' || (building && (known?.record.mode ?? summary.mode) === 'live')) ? `live:${spec.id}` : null,
      // The gesture of an Intent, Build and Deliver stay one click away while the panel is folded.
      wantsPrimary: ((summary.state === 'saved' && !starting) || (summary.state === 'intent' && summary.criteria.total > 0) || tasks.some(isAskedThere)) && !built,
      mode: { label: t('strip.label'), icon: FileCheck2 },
      attributes: { 'data-spec-id': String(spec.id), 'data-spec-state': summary.state },
    }
    // What goes on is in another conversation: here there is only the way to it. The last one is in front of what is as urgent.
    return [...runs, away ? { ...run, ...CALM } : inPlace(run)]
  }, [own, spec, standing, agreement, built, seen, plan, planAgreement, steps, planBuilt, planSeen, waitsThere, hasLeft, projectId, conversationId, streaming, place, t, tc])
}

/** States in which the conversation talks to the Spec's builder, in the Spec's checkout (server: build-turns). */
const withBuilder = (state: SpecState): boolean => state === 'building' || state === 'delivered' || state === 'stopped'
/**
 * A conversation that builds a Spec works in the Spec's own checkout: the git strip shows that branch, and what they send mid-turn may cut it. What
 * its agent asked before they decided it on the card, or on another screen, is answered.
 */
export function useSpecConversationMode(conversationId: string | null, projectId: string | null): MissionConversationMode | null {
  const { t } = useTranslation('specPanel')
  const { spec } = useConversationSpec(projectId, conversationId), summaries = useSpecSummaries(projectId)
  const { standing } = useSpecStanding(spec && spec.state !== 'intent' ? projectId : null, spec?.id ?? null)
  const known = standing && standing.record.id === spec?.id ? standing : null
  // Of all its Specs: one that is merged is not the one it is about any more, and what was asked of it stays answered. Without an end while they are being heeded.
  const decided = known?.delivering || (known && startingOf(known.summary)) ? [Infinity] : [...summaries.values()].flatMap((one) => one.decidedAt && (one.conversationId === conversationId || one.id === spec?.id) ? [parseTimestampMs(one.decidedAt)] : [])
  const answeredAt = decided.length ? Math.max(...decided) : undefined
  // One that another conversation builds is no work of this one.
  const branch = spec && known && goesOnIn(spec.summary, conversationId) === undefined && withBuilder(known.record.state) ? known.workspace?.repositories[0]?.branch : undefined
  return useMemo(() => {
    const answered = answeredAt === undefined ? {} : { answeredAt }
    return branch ? { attributes: { 'data-spec-build': 'true' }, gitBranch: { branch, label: t('strip.branchLabel') }, interruptWhileBusy: true, ...answered } : answeredAt === undefined ? null : answered
  }, [branch, answeredAt, t])
}

const buildsOf = (cloud: CloudView): BuildView[] => cloud.builds
/**
 * Conversations whose Spec waits for the person here (the mission list's attention dot), in every project whose Specs are known.
 * One that another computer builds waits there, unless that computer is not in the account any more: then also what it left half built waits here.
 */
export function useSpecRunAttention(conversations: readonly MissionConversationRef[]): ReadonlyMap<string, ReadonlySet<string>> {
  const version = useSyncExternalStore(specSummariesStore.subscribeAll, specSummariesStore.version), builds = useCloud(buildsOf), hasLeft = useHasLeft()
  const projects = useMemo(() => [...new Set(conversations.map((conversation) => conversation.pinned_project_id).filter((id): id is string => !!id))].sort().join('\n'), [conversations])
  useEffect(() => { for (const projectId of projects.split('\n').filter(Boolean)) void specSummariesStore.ensure(projectId) }, [projects])
  return useMemo(() => {
    const waiting = new Map<string, ReadonlySet<string>>()
    const listed = new Set(conversations.map((conversation) => conversation.id))
    for (const projectId of projects.split('\n').filter(Boolean)) {
      for (const summary of specSummariesStore.read(projectId).values()) {
        if (!summary.conversationId || !listed.has(summary.conversationId) || !abandonedNeedsPerson(summary)) continue
        const there = builtElsewhere({ builds }, projectId, { spec: summary.id })
        if (there ? hasLeft(there.computer.id) : summaryNeedsPerson(summary)) waiting.set(summary.conversationId, new Set([specRunKey(summary.id)]))
      }
    }
    return waiting
    // `version` moves whenever any summary does.
  }, [conversations, projects, version, builds, hasLeft]) // eslint-disable-line react-hooks/exhaustive-deps
}

export const SPEC_MISSION_EXTENSIONS: MissionExtensions = Object.freeze({
  useLiveRuns: useSpecLiveRuns,
  useConversationMode: useSpecConversationMode,
  useRunAttention: useSpecRunAttention,
  worksAlone,
})
