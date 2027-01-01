// The Spec panel: what a Spec holds and where it stands, the same for the person as
// for the agent that builds it. One component for every place a Spec is opened: above
// the composer of its conversation, and as the document a card of the board opens.
//
//   Intent     → the card the person agrees to (../intent-card), with one gesture
//   saved      → the Spec, and how to build it: with the person, or alone on a rail
//   building   → each criterion and how it stands, what is left before a delivery,
//                the last verification, the review, decisions and amendments, the
//                rules and how much of the limit is used
//   stopped    → the rule that stopped it and what to do next
//   delivered  → the same record, with its pull requests
//
// Whatever waits for the person is at the top, one row each (SpecPersonTasks). What changed in
// it is at the end, closed until somebody asks (SpecHistory).

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, GitBranch, Link2, Loader2, MessageSquare, Play, SlidersHorizontal, Square, TrainTrack, Unlink, UserRound, WandSparkles } from 'lucide-react'
import { RailTrack } from '../../../../components/brand/RailTrack'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { LoadError } from '../../../../components/ui/load-error'
import { OverflowActions, type OverflowActionItem } from '../../../../components/ui/overflow-actions'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import { BuiltElsewhereMark, BuiltElsewhereNote } from '../../../cloud-profiles/components/BuiltElsewhere'
import { OrdersAbout } from '../../../cloud-profiles/components/OrderStatus'
import { useHasLeft, useLastSeen } from '../../../cloud-profiles/hooks/useLastSeen'
import { useSpecBuiltElsewhere, useSpecTurnElsewhere } from '../../hooks/useBuiltElsewhere'
import { useAgreeDecided } from '../../hooks/useAgreement'
import { useChainOfSpec } from '../../hooks/useSpecChains'
import { useSpecStanding } from '../../hooks/useSpecStanding'
import { agreementStore, type Agreement, type Started } from '../../lib/agreement-store'
import type { CardSays } from '../../lib/intent-card'
import { specApi, type AgreeNeeds } from '../../lib/spec-record-api'
import { deliveryLinks, openMarks, personTasks, untouchedQuestions, type SpecStanding } from '../../lib/spec-record'
import { IN_VIEW } from '../intent-card/card-parts'
import { FixButton } from '../intent-card/CardGesture'
import { SavedFolds } from '../intent-card/CardFolds'
import { IntentCard } from '../intent-card/IntentCard'
import { LeftOut } from '../intent-card/Unplaced'
import { useBeginning } from '../intent-card/use-go-to'
import { useOnePress } from '../intent-card/use-one-press'
import { AddToChainDialog } from '../spec-chain/AddToChainDialog'
import { ChainChip } from '../spec-chain/ChainChip'
import { Agreed, UndoButton } from './Agreed'
import { AutoCheckReport } from './AutoCheckReport'
import { SpecHistory } from './SpecHistory'
import { SpecLaunchDialog } from './SpecLaunchDialog'
import { SpecRepositories } from './SpecRepositories'
import { SpecOrders } from './SpecOrders'
import { RailWait } from './RailWait'
import { SpecPersonTasks } from './SpecPersonTasks'
import { SpecProgressLine } from './SpecProgressLine'
import { StandingPill } from './StandingPill'
import { SpecHourLine } from '../../../schedule/components/SpecHourLine'
import { MergeRow } from '../spec-merge/MergeRow'
import { CriteriaSection, DecisionsSection, DeliveryGapsSection, ReviewSection, RulesSection, SpecOutcomeSection, SpecTextSection, SupervisorSection, VerificationSection } from './SpecSections'
import { useCommandConsent } from './CommandsElsewhere'
import { openConversation, startInConversation } from './spec-conversation'
import { useSpecAction, useTellNeeds, useUndo } from './spec-actions'
import { useCannotBuild } from './use-cannot-build'

interface SpecPanelProps {
  projectId: string
  specId: number
  /** The conversation the panel is shown in. Omit it where the panel is a document (the board). */
  conversationId?: string | null
  /** False where the surface already names the Spec (the card's own dialog): the panel then shows no title of its own. */
  heading?: boolean
  /** The person goes to the Spec's conversation: a surface that would cover it closes here. */
  onLeave?: () => void
  /** The agent of its conversation is at work, where the surface knows. */
  turnRunning?: boolean
  /** False where the plan it is a step of is taken back whole, right beside. */
  undo?: boolean
  /** False under the card of its chain, which has the thing to press. */
  leads?: boolean
  className?: string
}

const QUIET = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'

export function SpecPanel({ projectId, specId, conversationId = null, heading = true, onLeave, turnRunning = false, undo = true, leads = true, className }: SpecPanelProps) {
  const { t } = useTranslation('specPanel')
  const { standing, loading, error, refresh } = useSpecStanding(projectId, specId)
  if (!standing) {
    return (
      <div className={cn('flex min-h-16 items-center justify-center', className)} data-testid="spec-panel-loading">
        {loading || !error ? <RailTrack running className="w-16" aria-label={t('loading')} /> : <LoadError message={t('errors.unreachable')} onRetry={() => void refresh()} className="w-full" />}
      </div>
    )
  }
  return <SpecPanelBody projectId={projectId} standing={standing} conversationId={conversationId} heading={heading} refresh={refresh} onLeave={onLeave} turnRunning={turnRunning} undo={undo} leads={leads} className={className} />
}

function SpecPanelBody({ projectId, standing, conversationId, heading, refresh, onLeave, turnRunning, undo, leads, className }: Pick<SpecPanelProps, 'projectId' | 'onLeave' | 'className'> & Required<Pick<SpecPanelProps, 'conversationId' | 'heading' | 'turnRunning' | 'undo' | 'leads'>> & { standing: SpecStanding; refresh: () => Promise<void> }) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const { busy, run } = useSpecAction(refresh), takeBack = useUndo(run, conversationId)
  const [launch, setLaunch] = useState<'launch' | 'relaunch' | 'rules' | null>(null)
  const [confirm, setConfirm] = useState<'discard' | 'stop' | 'take-back' | null>(null)
  const [reason, setReason] = useState('')
  const [chaining, setChaining] = useState(false)
  // An Intent launched from its dialog is the one they had in front when it opened: the dialog covers the card. `by`: that card.
  const [agreeing, setAgreeing] = useState<{ seen: CardSays | Promise<CardSays | null>; by: string; place?: AgreeNeeds['place'] } | null>(null)
  const inChain = useChainOfSpec(projectId, record.id)
  // Another computer builds it: here everything about it is read, and one line says why.
  const elsewhere = useSpecBuiltElsewhere(projectId, record.id), its = useSpecTurnElsewhere(projectId, record.id) ?? elsewhere, seen = useLastSeen(elsewhere)
  // That one is not in the account any more: what it was asking is told here, and answered once the Spec is continued here.
  const left = useHasLeft()(elsewhere?.computer.id ?? '')
  // A Spec joins a chain, and leaves it, before any work on it: afterwards its work is part of the chain's branch.
  const untouched = record.state === 'intent' || record.state === 'saved'
  const inConversation = !!conversationId && record.conversationId === conversationId
  const mode = record.mode ?? 'live', starting = record.state === 'saved' ? standing.summary.starting : undefined
  const links = deliveryLinks(record.delivery), isSomewhere = links.pullRequests.length > 0 || links.localBranches.length > 0 || links.isUnopened
  // The row that merges it names its branch already.
  const isInRow = record.state === 'delivered' && isSomewhere && !elsewhere && (!inChain || inChain.chain.standing === 'done')
  // With several repositories, it says which ones: they usually share the branch's name.
  const branchNotes = (isInRow ? [] : links.localBranches).map((branch) => {
    const parts = record.delivery?.pullRequests ?? [], names = parts.length < 2 ? [] : parts.filter((part) => part.local && part.branch === branch)
      .flatMap((part) => standing.workspace?.repositories.find((repository) => repository.id === part.repositoryId)?.name ?? [])
    return names.length ? t('delivery.localIn', { repositories: names.join(', '), branch }) : t('delivery.local', { branch })
  })
  // A Spec of a chain keeps the chain's order: the chain starts its own Specs once running, and
  // until it is launched only its first one to be built starts by itself (the chain then runs).
  const chainOrder = (record.state === 'saved' || record.state === 'intent') && inChain && inChain.chain.state !== 'done' ? (() => {
    const { name, state, current } = inChain.chain
    if (state === 'running') return { kind: 'startsItself' as const, name }
    return current && current !== record.id ? { kind: 'waitsForFirst' as const, name, id: current } : state === 'draft' ? { kind: 'startsChain' as const, name } : null
  })() : null
  const branches = [...new Set((standing.workspace?.repositories ?? []).map((repository) => repository.branch))]
  // Opening another conversation is offered only where the panel is not already in it.
  const started = (conversation: string): void => { if (conversation !== conversationId) openConversation(conversation) }

  const consent = useCommandConsent(projectId, { spec: record.id }, refresh), cannotBuild = useCannotBuild(projectId, standing.noCommits ?? [], refresh)
  // Agreed on the card. With them, it goes on in its conversation; alone, in one of its own, and this one is put away when nothing else waits in it.
  const agreed = useRef((went: Started | undefined): void => { void went })
  agreed.current = (went) => { if (went?.mode === 'live' && went.conversationId) started(went.conversationId) }
  useEffect(() => agreementStore.onDone((inProject, spec, went) => { if (inProject === projectId && spec === record.id) agreed.current(went) }), [projectId, record.id])
  const agreeDecided = useAgreeDecided(), tellNeeds = useTellNeeds()
  const decide = ({ then, needs, seen, by }: Extract<Agreement, { state: 'decide' }>): void => {
    agreementStore.set(projectId, record.id, null)
    if (tellNeeds(needs, [record.id])) return
    if (then === 'live') void consent.ask(() => void agreeDecided(projectId, record.id, 'live', seen, by))
    else { setAgreeing({ seen, by, place: needs.place }); setLaunch('launch') }
  }
  const startLive = (): void => {
    void consent.ask(() => void run('live', async () => {
      started(await startInConversation(projectId, record, 'live', conversationId))
    }))
  }
  // Left to itself: only while something is left of it.
  const stage = standing.summary.intent?.stage
  const canCheck = record.state === 'intent' && record.autoCheck?.state !== 'running' && (stage === 'unread' || ((stage === 'ready' || stage === 'asks') && (openMarks(record).length > 0 || untouchedQuestions(record).length > 0)))
  const more: OverflowActionItem[] = elsewhere ? [] : [
    ...(canCheck ? [{ id: 'auto-check', label: t('card.check.run'), hint: t('autoCheck.explain'), icon: <WandSparkles className="h-3.5 w-3.5" aria-hidden />, onSelect: () => void run('auto-check', () => specApi.autoCheck(projectId, record.id)), testId: 'spec-action-auto-check' }] : []),
    ...(record.state === 'building' || record.state === 'saved' || record.state === 'stopped' ? [{ id: 'rules', label: t('actions.rules'), hint: t('actions.rulesHint'), icon: <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />, onSelect: () => setLaunch('rules'), testId: 'spec-action-rules' }] : []),
    ...(record.state === 'building' ? [{ id: 'stop', label: t('stopBuild.action'), icon: <Square className="h-3.5 w-3.5" aria-hidden />, onSelect: () => setConfirm('stop'), testId: 'spec-action-stop' }] : []),
    ...(untouched && !inChain ? [{ id: 'chain', label: t('chain.add.action'), hint: t('chain.add.hint'), icon: <Link2 className="h-3.5 w-3.5" aria-hidden />, onSelect: () => setChaining(true), testId: 'spec-action-chain' }] : []),
    ...(untouched && inChain && inChain.chain.state !== 'done' ? [{ id: 'unchain', label: t('chain.takeOutAction'), hint: t('chain.takeOutHint'), icon: <Unlink className="h-3.5 w-3.5" aria-hidden />,
      onSelect: () => void run('unchain', () => specApi.changeChain(projectId, inChain.chain.id, { specs: inChain.chain.members.map((member) => member.id).filter((id) => id !== record.id) })), testId: 'spec-action-unchain' }] : []),
    ...(record.state === 'delivered' && !links.pullRequests.length ? [{ id: 'close', label: t('actions.close'), hint: t('actions.closeHint'), onSelect: () => void run('close', () => specApi.close(projectId, record.id)), testId: 'spec-action-close' }] : []),
    ...(record.state === 'delivered' ? [{ id: 'take-back', label: t('actions.takeBack'), hint: t('actions.takeBackHint'), destructive: true, onSelect: () => { setReason(''); setConfirm('take-back') }, testId: 'spec-action-take-back' }] : []),
    ...(record.state === 'intent' || record.state === 'saved' || record.state === 'building' ? [{ id: 'discard', label: t('discard.action'), hint: t('discard.hint'), destructive: true, onSelect: () => setConfirm('discard'), testId: 'spec-action-discard' }] : []),
  ]

  const isIntent = record.state === 'intent', panel = useRef<HTMLDivElement>(null)
  useBeginning(panel, isIntent ? 'intent' : 'spec')
  useOnePress(panel)
  const history = <SpecHistory key={`${projectId}:${record.id}`} projectId={projectId} specId={record.id} readOnly={!!elsewhere} onChanged={refresh} />
  const marks = <><ChainChip projectId={projectId} specId={record.id} /><BuiltElsewhereMark build={elsewhere} atRest={record.state !== 'building'} /></>
  const aside = (
    <div className="flex shrink-0 items-center gap-1">
      {links.pullRequests.map((url, index) => (
        <button key={url} type="button" onClick={() => void openExternalUrl(url)} data-testid="spec-panel-pr" className={cn(QUIET, 'text-foreground')}>
          <ExternalLink className="h-3 w-3" aria-hidden />{links.pullRequests.length > 1 ? t('delivery.pullRequestN', { number: index + 1 }) : t('delivery.pullRequest')}
        </button>
      ))}
      {record.conversationId && !inConversation && (
        <button type="button" onClick={() => { onLeave?.(); openConversation(record.conversationId!) }} data-testid="spec-panel-open-conversation" className={cn(QUIET, 'text-foreground')}><MessageSquare className="h-3 w-3" aria-hidden />{t('actions.openConversation')}</button>
      )}
      <OverflowActions label={t('actions.more')} items={more} disabled={busy !== null} testId="spec-panel-more" />
    </div>
  )

  return (
    <div ref={panel} data-testid="spec-panel" data-spec-id={record.id} data-spec-state={record.state} data-spec-mode={record.mode} className={cn('@container/spec flex min-w-0 flex-col gap-4', className)}>
      {!isIntent && (
        <header tabIndex={-1} className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1.5 outline-none">
          <div className="min-w-0 flex-1">
            {/* As on the card of its Intent: agreeing to it does not move its name. */}
            {heading && (
              <div className="mb-1 flex min-w-0 items-baseline gap-1.5">
                <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{record.id}</span>
                <h2 className="min-w-0 break-words text-strong text-foreground" data-testid="spec-panel-title">{record.title || t('untitled')}</h2>
              </div>
            )}
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
              <StandingPill state={standing.now ?? record.state} standing={standing.now ? undefined : standing.standing} seen={seen} isStarting={!standing.now && !!starting} isReady={!standing.now && !elsewhere && personTasks(standing)[0]?.kind === 'deliver'} quiet={standing.standing === 'watching-ci' || (record.state === 'building' && !standing.usage?.turnLive)} data-testid="spec-panel-state" />
              {(record.state === 'building' || record.state === 'delivered') && record.mode && (
                <span className="inline-flex items-center gap-1" data-testid="spec-panel-mode">{mode === 'alone' ? <TrainTrack className="h-3 w-3" aria-hidden /> : <UserRound className="h-3 w-3" aria-hidden />}{t(`mode.${mode}`)}</span>
              )}
              {branches.map((branch) => <span key={branch} className="inline-flex min-w-0 items-center gap-1 font-mono"><GitBranch className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{branch}</span></span>)}
              {marks}
              {!elsewhere && standing.undoable && undo && <UndoButton busy={busy} testId="spec-undo-agree" onClick={() => takeBack(() => specApi.undoAgree(projectId, record.id))} />}
            </p>
            {!standing.now && <SpecProgressLine standing={standing} there={elsewhere} seen={seen} />}
            {standing.wait && <RailWait projectId={projectId} specId={record.id} wait={standing.wait} className="mt-1" />}
            {standing.wait?.said && <p className="mt-0.5 break-words text-caption text-muted-foreground" data-testid="spec-panel-wait-said">{standing.wait.said}</p>}
            <Agreed record={record} solved={record.notStarted?.code === 'repository_has_no_commits' && !standing.noCommits} />
            {/* Its plan says it where there is one already. */}
            {!inChain && standing.summary.rest?.state === 'writing' && <p role="status" className="mt-0.5 text-caption text-muted-foreground" data-testid="spec-rest">{t('card.restWriting')}</p>}
          </div>
          {aside}
        </header>
      )}

      {(!elsewhere || left) && <SpecPersonTasks projectId={projectId} standing={standing} conversationId={conversationId} readOnly={left} onChanged={refresh} onRelaunch={(asItWas) => setLaunch(asItWas ? 'launch' : 'relaunch')} onStarted={started} />}
      {/* It starts by itself at an hour: when, with how many, and what is missing before then. Or a night left it, and why. Under the card of its chain, that one says it. */}
      {!elsewhere && leads && <SpecHourLine projectId={projectId} specId={record.id} />}
      {elsewhere && !left && <SpecOrders projectId={projectId} standing={standing} build={elsewhere} onRelaunch={() => setLaunch('launch')} />}
      {!elsewhere && <OrdersAbout projectId={projectId} item={`spec/${record.id}`} />}
      {/* Delivered to pull requests of its own, or on a branch of this computer: the person merges it here once it can go in. A Spec of a chain is merged with its chain. */}
      {record.state === 'delivered' && isSomewhere && !inChain && !elsewhere && <MergeRow projectId={projectId} target={{ spec: record.id }} refreshKey={record.updatedAt} onMerged={refresh} />}
      {/* A Spec of a chain: what the chain delivered is merged from any of its Specs once all finished; until then, it says so. */}
      {record.state === 'delivered' && inChain && !elsewhere && (inChain.chain.standing === 'done'
        ? <MergeRow projectId={projectId} target={{ chain: inChain.chain.id }} chainName={inChain.chain.name} refreshKey={`${record.updatedAt}:${inChain.chain.members.map((member) => member.state).join()}`} onMerged={refresh} />
        : <p className="text-caption text-muted-foreground" data-testid="spec-merge-with-chain">{t('merge.chainNotDone', { name: inChain.chain.name })}</p>)}

      {isIntent ? (
        <IntentCard projectId={projectId} standing={standing} heading={heading} marks={(inChain || elsewhere) && <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">{marks}</p>} aside={aside} turnRunning={turnRunning} readOnly={!!elsewhere} inTurn={chainOrder && chainOrder.kind !== 'startsChain' ? t(`chain.${chainOrder.kind}`, chainOrder) : undefined}
          onChanged={refresh} onDecide={decide} onLimits={(seen, by) => { setAgreeing({ seen, by }); setLaunch('launch') }}>{history}</IntentCard>
      ) : (
        <>
          <LeftOut projectId={projectId} record={record} shownIn={conversationId} />
          {record.delivery && (branchNotes.length > 0 || record.delivery.withOpenFindings || record.delivery.unreviewedChanges) && (
            <ul className="list-disc space-y-0.5 pl-4 text-body text-foreground" data-testid="spec-delivery-notes">
              {branchNotes.map((note) => <li key={note}>{note}</li>)}
              {record.delivery.withOpenFindings && <li>{t('delivery.withOpenFindings')}</li>}
              {record.delivery.unreviewedChanges && <li>{t('delivery.unreviewedChanges')}</li>}
            </ul>
          )}
          {/* What was settled without the person comes first while nothing is built yet: it is their moment to look. */}
          {record.state === 'saved' && record.autoCheck && <AutoCheckReport run={record.autoCheck} t={t} />}
          {/* In the order of its card: what it does, what is true when it is done, and then the rest. */}
          <SpecOutcomeSection record={record} />
          <CriteriaSection projectId={projectId} standing={standing} editable={!elsewhere && (record.state === 'saved' || record.state === 'building' || record.state === 'stopped')} onChanged={refresh} />
          <DeliveryGapsSection standing={standing} {...(elsewhere ? { there: its } : { onCommands: () => void consent.review() })} />
          <VerificationSection standing={standing} />
          <ReviewSection record={record} />
          <DecisionsSection record={record} />
          <SpecTextSection projectId={projectId} record={record} />
          <SpecRepositories projectId={projectId} record={record} readOnly={!!elsewhere} onChanged={refresh} />
          {record.state !== 'saved' && record.autoCheck && <AutoCheckReport run={record.autoCheck} t={t} />}
          {record.state !== 'closed' && record.state !== 'discarded' && <RulesSection standing={standing} />}
          <SupervisorSection standing={standing} />
        </>
      )}

      {!isIntent && <SavedFolds record={record}>{history}</SavedFolds>}

      {elsewhere && <footer className="border-t border-border pt-3"><BuiltElsewhereNote build={elsewhere} atRest={record.state === 'stopped' || record.state === 'delivered' ? record.state : undefined} onTaken={refresh} /></footer>}
      {!elsewhere && record.state === 'saved' && chainOrder && chainOrder.kind !== 'startsChain' && (
        <footer className="border-t border-border pt-3" data-testid="spec-panel-chain-order">
          <p className="text-body text-muted-foreground">{t(`chain.${chainOrder.kind}`, chainOrder)}</p>
        </footer>
      )}
      {!elsewhere && record.state === 'saved' && (!chainOrder || chainOrder.kind === 'startsChain') && (
        <footer className={cn('flex flex-wrap items-center justify-end gap-2', leads ? IN_VIEW : 'border-t border-border pt-3')} data-testid="spec-panel-build">
          {/* What they pressed stays there, at work, until it is being built: nothing of it is asked again. */}
          {!starting && <p className="mr-auto min-w-[12rem] flex-1 text-body text-muted-foreground" data-testid="spec-build-note">{cannotBuild ? cannotBuild.why : chainOrder ? t('chain.startsChain', chainOrder) : t('build.prompt')}{cannotBuild?.fix && <> <FixButton {...cannotBuild.fix} /></>}</p>}
          {starting !== 'live' && <Button type="button" variant="outline" size="sm" disabled={busy !== null || !!starting || !!cannotBuild} data-testid="spec-build-alone" onClick={() => setLaunch('launch')}>{starting ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <TrainTrack className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t('build.alone')}</Button>}
          {starting === 'alone' ? null : leads ? (
            <RunPrimaryButton primary={{ id: 'build-live', label: t('build.live'), kind: 'outward' }} disabled={busy !== null || !!starting || !!cannotBuild} data-testid="spec-build-live" onClick={startLive} className={PRIMARY_ACTION}>
              {busy === 'live' || starting ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}{t('build.live')}
            </RunPrimaryButton>
          ) : (
            <Button type="button" variant="outline" size="sm" disabled={busy !== null || !!starting || !!cannotBuild} data-testid="spec-build-live" onClick={startLive}>
              {busy === 'live' || starting ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t('build.live')}
            </Button>
          )}
        </footer>
      )}
      {!elsewhere && !standing.now && (record.state === 'building' || (record.state === 'delivered' && standing.standing !== undefined && standing.standing !== 'delivered')) && (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3" data-testid="spec-panel-mode-switch">
          {/* They wrote to a rail: it is with them, and goes back to it by itself unless they keep it. */}
          <p className="mr-auto min-w-[12rem] flex-1 text-body text-muted-foreground">{t(standing.goesBack ? 'mode.goesBack' : `mode.explain.${mode}`)}</p>
          {(mode === 'alone' || standing.goesBack) && <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="spec-go-live" onClick={startLive}>{busy === 'live' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <UserRound className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t('mode.goLive')}</Button>}
          {mode === 'live' && <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="spec-go-alone" onClick={() => setLaunch('launch')}><TrainTrack className="mr-1.5 h-3.5 w-3.5" aria-hidden />{t('mode.goAlone')}</Button>}
        </footer>
      )}
      {!elsewhere && record.state === 'discarded' && (
        <footer className="flex justify-end border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="spec-restore" onClick={() => void run('restore', () => specApi.restore(projectId, record.id))}>{t('actions.restore')}</Button>
        </footer>
      )}

      <SpecLaunchDialog open={launch !== null} onOpenChange={(open) => { if (!open) { setLaunch(null); setAgreeing(null); refresh() } }} projectId={projectId} standing={standing} conversationId={conversationId} purpose={launch ?? 'launch'} holder={elsewhere?.computer} onStarted={started}
        place={agreeing?.place} onAgree={agreeing ? (then) => agreeDecided(projectId, record.id, then, agreeing.seen, agreeing.by) : undefined} />
      {consent.dialog}
      <AddToChainDialog open={chaining} onOpenChange={setChaining} projectId={projectId} specId={record.id} specState={record.state} conversationId={record.conversationId ?? null} />
      <ConfirmDialog open={confirm === 'discard'} onOpenChange={(open) => { if (!open) setConfirm(null) }} title={t('discard.confirmTitle')} description={t('discard.confirmBody')} confirmLabel={t('discard.action')}
        onConfirm={() => { setConfirm(null); void run('discard', () => specApi.discard(projectId, record.id)) }} testId="spec-discard-confirm" />
      <ConfirmDialog open={confirm === 'stop'} onOpenChange={(open) => { if (!open) setConfirm(null) }} title={t('stopBuild.title')} description={t('stopBuild.body')} confirmLabel={t('stopBuild.confirm')}
        onConfirm={() => { setConfirm(null); void run('stop', () => specApi.stop(projectId, record.id)) }} testId="spec-stop-dialog" confirmTestId="spec-stop-confirm" />
      <ConfirmDialog open={confirm === 'take-back'} onOpenChange={(open) => { if (!open) setConfirm(null) }} title={t('takeBack.confirmTitle')} description={t('takeBack.confirmBody')} confirmLabel={t('actions.takeBack')}
        confirmDisabled={!reason.trim()} onConfirm={() => { setConfirm(null); void run('take-back', () => specApi.takeBack(projectId, record.id, reason.trim())) }} testId="spec-take-back-confirm">
        <input value={reason} onChange={(event) => setReason(event.target.value)} aria-label={t('takeBack.reason')} placeholder={t('takeBack.reasonPlaceholder')} data-testid="spec-take-back-reason"
          className="h-8 w-full rounded-control border border-input bg-background px-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
      </ConfirmDialog>
    </div>
  )
}
