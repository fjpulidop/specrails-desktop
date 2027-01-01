// One chain: its name, where it stands and how far it is, and each of its Specs in the
// order they are built. What the person does to a chain is here: launch it, hold it,
// rename it, dissolve it, and change the order of what has not started.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, GitBranch, Loader2, Pause, Play, Square, WandSparkles } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { OverflowActions } from '../../../../components/ui/overflow-actions'
import { RunStatePill } from '../../../../components/ui/run-state/run-state-pill'
import { requestOpenMission } from '../../../../lib/mission-events'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { cn } from '../../../../lib/utils'
import { BuiltElsewhereMark, BuiltElsewhereNote } from '../../../cloud-profiles/components/BuiltElsewhere'
import { OrdersAbout } from '../../../cloud-profiles/components/OrderStatus'
import { useHasLeft, useLastSeen } from '../../../cloud-profiles/hooks/useLastSeen'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import { useChainBuiltElsewhere, useSpecTurnElsewhere } from '../../hooks/useBuiltElsewhere'
import { useSpecSummaries } from '../../hooks/useSpecSummaries'
import { heldWords } from '../../lib/refusal-words'
import { specApi } from '../../lib/spec-record-api'
import { chainPause, chainRunState, type ChainMember, type RailRow, type SpecChain } from '../../lib/spec-record'
import { FixButton } from '../intent-card/CardGesture'
import { UndoButton } from '../spec-panel/Agreed'
import { useSpecAction, useUndo } from '../spec-panel/spec-actions'
import { RailFacts } from '../spec-panel/RailFacts'
import { RailWait } from '../spec-panel/RailWait'
import { StandingPill } from '../spec-panel/StandingPill'
import { stopWords } from '../spec-panel/spec-words'
import { useCommandConsent } from '../spec-panel/CommandsElsewhere'
import { useChainChanges } from './chain-changes'
import { ChainLaunchDialog } from './ChainLaunchDialog'
import { HourLine } from '../../../schedule/components/SpecHourLine'
import { ChainOrders } from './ChainOrders'
import { PlanAutoCheck } from './PlanAutoCheck'
import { useChainCannotBuild } from './use-chain-cannot-build'
import { MergeRow } from '../spec-merge/MergeRow'

/** What Auto Check settled in each Spec, in the words of its report. */
const SETTLED = ['reworded', 'added', 'delegated'] as const
const QUIET = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'

/** What the rail of a Spec has done, here or on the computer that builds it. */
function MemberFacts({ projectId, rail }: { projectId: string; rail: RailRow }) {
  return <RailFacts rail={rail} lineBelow unseen={useLastSeen(useSpecTurnElsewhere(projectId, rail.id)) !== null} />
}
/** How one Spec of the chain stands, and the computer that has it when it is not the one that has the `chain`. */
function MemberStanding({ projectId, member, chain, isStarting }: { projectId: string; member: ChainMember; chain: BuildView | null; isStarting: boolean }) {
  const elsewhere = useSpecTurnElsewhere(projectId, member.id), seen = useLastSeen(elsewhere)
  return (
    <>
      {/* How its rail stands says more than its state: "Delivered" while its checks are still watched would read as done. */}
      <StandingPill state={member.state} standing={member.standing} seen={seen} isStarting={isStarting} quiet />
      {elsewhere && elsewhere.computer.id !== chain?.computer.id && <BuiltElsewhereMark build={elsewhere} short />}
    </>
  )
}

interface ChainCardProps {
  projectId: string
  chain: SpecChain
  /** Opens a Spec that has no conversation to open (its own document). */
  onOpenSpec?: (specId: number) => void
  /** The conversation the card is shown in: a Spec built there is not offered as somewhere else to go. */
  conversationId?: string | null
  /** The Spec shown beside the card, when the surface shows one (the plan of a conversation). */
  selectedSpecId?: number | null
  /** The project's rails, when the surface has them: a Spec on one says here what its rail has done, and is not listed again. */
  rails?: ReadonlyMap<number, RailRow>
  /** Nothing of it is built: the plan the person agreed to can be taken back whole. */
  undoable?: boolean
  className?: string
}

export function ChainCard({ projectId, chain, onOpenSpec, conversationId, selectedSpecId, rails, undoable = false, className }: ChainCardProps) {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const { busy, run } = useSpecAction(), takeBack = useUndo(run, conversationId)
  const changes = useChainChanges(projectId, chain, run)
  // Another computer builds it: nothing of it is changed from here.
  const elsewhere = useChainBuiltElsewhere(projectId, chain.id), seen = useLastSeen(elsewhere), left = useHasLeft()(elsewhere?.computer.id ?? '')
  const current = chain.members.find((member) => member.id === chain.current)
  // Nobody knows whether it goes on there, or the Spec it is at says what it waits for.
  const moves = chain.standing === 'working' || chain.standing === 'checks', lastSeen = moves && seen, pause = moves && seen === '' ? 'paused-network' : chainPause(chain)
  const [launching, setLaunching] = useState(false)
  const consent = useCommandConsent(projectId, { chain: chain.id })
  const [discarding, setDiscarding] = useState(false)
  // Its pull request was closed without being merged: launch it again (a new pull request) or give it up.
  const prClosed = chain.heldReason === 'prClosed'
  // Held while its last Spec was being built, and that one finished: there is nothing left to launch.
  const isHeld = chain.state === 'held' && chain.standing !== 'done'
  // Held because there was no commit to start from: it is made from here, and once there is one that reason is gone.
  const noCommit = isHeld && !elsewhere && chain.heldStart?.code === 'repository_has_no_commits', bare = useChainCannotBuild(projectId, chain, noCommit)
  const heldReason = isHeld && chain.heldReason && !(noCommit && bare.isKnown && !bare.off) ? bare.off?.why ?? heldWords(t, chain) : null
  const unsaved = chain.members.filter((member) => member.state === 'intent').length
  const walking = chain.autoCheck?.state === 'running', isStarting = !!chain.starting
  const summaries = useSpecSummaries(projectId), isGrowing = chain.members.some(({ id }) => summaries.get(id)?.rest?.state === 'writing')
  const stopped = chain.standing === 'stopped' ? current : undefined, asking = chain.standing === 'asks' ? current : undefined

  const open = (member: ChainMember): void => {
    if (member.conversationId && member.conversationId !== conversationId) requestOpenMission(member.conversationId)
    else onOpenSpec?.(member.id)
  }

  return (
    <section data-testid="spec-chain" data-chain-id={chain.id} data-chain-standing={chain.standing} className={cn('flex min-w-0 flex-col', className)}>
      <header tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-(--density-row-y) outline-none">
        <RunStatePill state={isStarting ? 'working' : lastSeen ? 'queued' : pause ? 'paused' : chainRunState(prClosed ? 'stopped' : chain.standing)} label={isStarting ? t('standing.starting') : lastSeen ? tc('elsewhere.seen', { when: lastSeen }) : pause ? t(`standing.${pause}`) : prClosed ? t('chain.prClosed.standing') : t(`chain.standing.${chain.standing}`)} quiet={chain.standing === 'checks'} data-testid="chain-standing" />
        {/* The name keeps room of its own: in a narrow column it goes under a long state, and what follows it under the name. */}
        <h3 className="min-w-0 flex-1 basis-40 truncate text-strong text-foreground" title={chain.name} data-testid="chain-name">{chain.name}</h3>
        {/* A plan has nothing finished to count yet: it says how many Specs it holds. */}
        <span className="num shrink-0 text-caption text-muted-foreground" data-testid="chain-progress">{chain.state === 'draft' ? t('chain.count', { count: chain.total }) : t('chain.progress', { done: chain.done, total: chain.total })}</span>
        {chain.prUrl && <button type="button" onClick={() => void openExternalUrl(chain.prUrl!)} data-testid="chain-pr" className={cn(QUIET, 'text-foreground')}><ExternalLink className="h-3 w-3" aria-hidden />{t('chain.pullRequest')}</button>}
        {!elsewhere && <>
        {undoable && <UndoButton busy={busy} testId="chain-undo" onClick={() => takeBack(() => specApi.undoPlan(projectId, chain.id))} />}
        {/* One Intent has its own button: this one is for a plan with several to go through. */}
        {chain.state === 'draft' && !walking && unsaved > 1 && (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} title={t('chain.autoCheck.explain')} data-testid="chain-auto-check" onClick={() => void run('auto-check', () => specApi.autoCheckChain(projectId, chain.id))}>
            {busy === 'auto-check' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <WandSparkles className="mr-1.5 h-3 w-3" aria-hidden />}{t('chain.autoCheck.start', { count: unsaved })}
          </Button>
        )}
        {walking && (
          <Button type="button" variant="outline" size="sm" disabled={busy === 'stop-auto-check'} data-testid="chain-auto-check-stop" onClick={() => void run('stop-auto-check', () => specApi.stopAutoCheckChain(projectId, chain.id))}>
            <Square className="mr-1.5 h-3 w-3" aria-hidden />{t('autoCheck.stop')}
          </Button>
        )}
        {chain.state === 'draft' && (
          <Button type="button" size="sm" disabled={busy !== null || chain.standing !== 'ready' || isStarting} data-testid="chain-launch" onClick={() => setLaunching(true)}>{isStarting ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t('chain.launch')}</Button>
        )}
        {/* Every Spec finished and Specrails has not closed the chain yet: there is nothing left to hold. */}
        {chain.state === 'running' && chain.standing !== 'done' && (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="chain-hold" onClick={() => void run('hold', () => specApi.holdChain(projectId, chain.id))}>
            {busy === 'hold' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Pause className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t('chain.hold')}
          </Button>
        )}
        {prClosed && (
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} data-testid="chain-discard" onClick={() => setDiscarding(true)}>{t('chain.prClosed.discard')}</Button>
        )}
        {isHeld && (
          <Button type="button" size="sm" disabled={busy !== null || !!bare.off} data-testid="chain-launch-again" onClick={() => void consent.ask(() => void run('launch-again', () => specApi.launchChain(projectId, chain.id)))}>
            {busy === 'launch-again' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{prClosed ? t('chain.prClosed.relaunch') : t('chain.launchAgain')}
          </Button>
        )}
        {chain.state !== 'done' && chain.standing !== 'done' && <OverflowActions label={t('chain.more')} items={changes.more} disabled={busy !== null} testId="chain-more" />}
        </>}
      </header>
      {elsewhere && <BuiltElsewhereNote build={elsewhere} className="px-3 pb-1.5" />}
      {elsewhere && !left && <ChainOrders projectId={projectId} chain={chain} build={elsewhere} className="px-3 pb-1.5" />}
      {!elsewhere && <OrdersAbout projectId={projectId} item={`chain/${chain.id}`} className="px-3 pb-1.5" />}
      {(isHeld || stopped || asking || (chain.state === 'draft' && unsaved > 0) || chain.branch) && (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 pb-1.5 text-caption text-muted-foreground" data-testid="chain-note">
          {prClosed ? <span className="min-w-0 text-foreground">{t('chain.prClosed.note')}</span>
            : heldReason ? <span className="min-w-0 text-foreground">{t('chain.heldBySpecrails', { reason: heldReason })}{bare.off?.fix && <> <FixButton {...bare.off.fix} /></>}</span>
            : stopped ? <span className="min-w-0 text-foreground">{t('chain.stoppedAt', { id: stopped.id })}</span>
            : asking ? <span className="min-w-0 text-foreground">{t('chain.asksAt', { id: asking.id })}</span>
            : isHeld ? <span className="min-w-0">{t('chain.heldHint')}</span>
            : chain.state === 'draft' && unsaved > 0 ? <span className="min-w-0">{t('chain.planHint', { count: unsaved })}</span> : null}
          {chain.branch && <span className="inline-flex min-w-0 items-center gap-1 font-mono"><GitBranch className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{chain.branch}</span></span>}
        </p>
      )}
      <PlanAutoCheck chain={chain} className="px-3 pb-1.5" />
      {!elsewhere && <HourLine projectId={projectId} what={{ chain: chain.id }} className="mx-3 border-t" />}
      {/* Every Spec finished: the pull request they share, or the branch where there is no remote, is the person's to merge once it can go in. */}
      {chain.standing === 'done' && !elsewhere && chain.members.some((member) => member.state === 'delivered') && <MergeRow projectId={projectId} target={{ chain: chain.id }} refreshKey={`${chain.updatedAt}:${chain.members.map((member) => member.state).join()}`} className="mx-3 mb-2" />}
      {chain.members.length === 0 ? <p className="px-3 pb-2 text-caption text-muted-foreground">{t('chain.empty')}</p> : (
        <ol className="divide-y divide-border/50 border-y border-border/50">
          {chain.members.map((member, index) => {
            const stop = member.stop ? stopWords(t, member.stop) : null
            const rail = member.waitsFor === undefined ? rails?.get(member.id) : undefined
            const actions = elsewhere ? [] : changes.ofMember(index)
            return (
              <li key={member.id} className="flex min-w-0 flex-wrap items-center gap-x-1 pr-2" data-testid="chain-member" data-spec-id={member.id} data-spec-state={member.state}>
                {/* Two lines at any width: what it is, then how it stands. */}
                <button type="button" onClick={() => open(member)} aria-label={t('chain.open', { id: member.id })} aria-current={selectedSpecId === member.id ? 'true' : undefined}
                  className={cn('flex min-w-0 flex-1 flex-col gap-1 px-3 py-(--density-row-y) text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50', selectedSpecId === member.id && 'bg-muted/60')}>
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="num w-4 shrink-0 text-right text-caption text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{member.title || t('untitled')}</span>
                    <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{member.id}</span>
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pl-6 text-caption text-muted-foreground">
                    <MemberStanding projectId={projectId} member={member} chain={elsewhere} isStarting={isStarting && member.id === chain.current} />
                    {/* On a rail: what it has done, as the rails list said it, so each Spec is said once. */}
                    {rail ? <MemberFacts projectId={projectId} rail={rail} /> : <>
                      {member.criteria.total > 0 && member.state !== 'intent' && member.state !== 'saved' && member.state !== 'discarded' && <span className="num shrink-0">{t('criteria.progress', { proven: member.criteria.proven, total: member.criteria.total })}</span>}
                      {chain.state === 'draft' && member.autoCheck && member.autoCheck.state !== 'running' && (
                        <span className="min-w-0 break-words" data-testid="chain-member-auto-check">
                          {[t('autoCheck.passes', { count: member.autoCheck.pass }), ...(member.state === 'intent' && (member.autoCheck.state === 'needs-you' || member.autoCheck.state === 'failed') ? [t('chain.autoCheck.needsYou')] : []), ...SETTLED.flatMap((kind) => member.autoCheck!.settled[kind] ? [t(`autoCheck.count.${kind}`, { count: member.autoCheck!.settled[kind] })] : [])].join(' · ')}
                        </span>
                      )}
                      {(stop || member.asks || member.waitsFor !== undefined) && <span className="min-w-0 flex-1 truncate" data-testid="chain-member-line">{stop ? `${stop.headline}. ${stop.detail}` : member.asks ? t('card.state.asks', { count: member.asks }) : t('chain.waitsFor', { id: member.waitsFor })}</span>}
                    </>}
                  </span>
                </button>
                {actions.length > 0 && <OverflowActions label={t('chain.memberActions', { id: member.id })} items={actions} disabled={busy !== null} testId={`chain-member-more-${member.id}`} />}
                {rail?.wait && <RailWait projectId={projectId} specId={member.id} wait={rail.wait} className="basis-full pb-2 pl-9" />}
              </li>
            )
          })}
        </ol>
      )}
      {isGrowing && <p role="status" className="px-3 py-1.5 text-caption text-muted-foreground" data-testid="chain-rest">{t('card.restWriting')}</p>}

      {consent.dialog}
      <ChainLaunchDialog open={launching} onOpenChange={setLaunching} projectId={projectId} chain={chain} />
      {changes.dialogs}
      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title={t('chain.prClosed.discardTitle', { name: chain.name })} description={t('chain.prClosed.discardBody')} confirmLabel={t('chain.prClosed.discard')}
        onConfirm={() => { setDiscarding(false); void run('discard', () => specApi.discardChain(projectId, chain.id)) }} testId="chain-discard-dialog" confirmTestId="chain-discard-confirm" />
    </section>
  )
}
