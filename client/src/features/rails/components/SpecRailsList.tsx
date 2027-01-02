// The rails: one row per Spec that is being built with nobody present. Where it stands,
// how long it has worked, what it has spent, and the last thing the supervisor did for
// it. A row opens the Spec's conversation: writing there is how the person steps in.
// A Spec of a chain shown above is said in its chain's row, once, and not again here.
// What is over, completed or cancelled, is behind its own tab (`ArchivedRails`).

import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TrainTrack } from 'lucide-react'
import { RailTrack } from '../../../components/brand/RailTrack'
import { EmptyState } from '../../../components/ui/empty-state'
import { LoadError } from '../../../components/ui/load-error'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { requestOpenMission } from '../../../lib/mission-events'
import { cn } from '../../../lib/utils'
import { BuiltElsewhereMark } from '../../cloud-profiles/components/BuiltElsewhere'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { useLastSeen } from '../../cloud-profiles/hooks/useLastSeen'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import type { BuildView, CloudView } from '../../cloud-profiles/lib/types'
import { ChainCard } from '../../specs/components/spec-chain/ChainCard'
import { RailFacts } from '../../specs/components/spec-panel/RailFacts'
import { RailWait } from '../../specs/components/spec-panel/RailWait'
import { StandingPill } from '../../specs/components/spec-panel/StandingPill'
import { useSpecChains } from '../../specs/hooks/useSpecChains'
import { useSpecRails } from '../../specs/hooks/useSpecRails'
import { chainOver, type RailRow } from '../../specs/lib/spec-record'
import { useArchivedRails } from '../hooks/useArchivedRails'
import { ArchivedRails } from './ArchivedRails'

interface SpecRailsListProps {
  projectId: string
  /** Opens a row that has no conversation to open (the Spec's own document). */
  onOpenSpec?: (specId: number) => void
  className?: string
}

/** `elsewhere`: another computer builds it, and how it goes is what that one says. An older version of the app there says nothing. */
function Row({ projectId, rail, elsewhere, onOpen }: { projectId: string; rail: RailRow; elsewhere: BuildView | null; onOpen: () => void }) {
  const { t } = useTranslation('specPanel')
  const seen = useLastSeen(elsewhere), known = !elsewhere || !!elsewhere.progress
  return (
    <li>
      <button type="button" onClick={onOpen} data-testid="spec-rail-row" data-spec-id={rail.id} data-standing={elsewhere ? 'elsewhere' : rail.standing}
        className="flex w-full min-w-0 flex-col gap-1 px-3 py-(--density-row-y) text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50">
        {/* What a rail waits for takes some words: its title goes under them before it is cut to nothing. */}
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {known && <StandingPill state="building" standing={rail.standing} seen={seen} quiet={rail.standing === 'watching-ci'} />}
          <span className="min-w-0 flex-1 basis-40 truncate text-strong text-foreground">{rail.title || t('untitled')}</span>
          <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{rail.id}</span>
        </span>
        <span className={cn('flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-caption text-muted-foreground', elsewhere ? 'items-center' : 'items-baseline')}>
          {elsewhere && <BuiltElsewhereMark build={elsewhere} short={known} className="max-w-none flex-1 basis-20" />}
          {known ? <RailFacts rail={rail} lineBelow={!!elsewhere} unseen={seen !== null} /> : <span className="num shrink-0">{t('criteria.progress', { proven: rail.criteria.proven, total: rail.criteria.total })}</span>}
        </span>
      </button>
      {rail.wait && <RailWait projectId={projectId} specId={rail.id} wait={rail.wait} className="px-3 pb-2" />}
    </li>
  )
}

type Tab = 'active' | 'archived'
const buildsOf = (cloud: CloudView): BuildView[] => cloud.builds

export function SpecRailsList({ projectId, onOpenSpec, className }: SpecRailsListProps) {
  const { t } = useTranslation('specPanel')
  const [tab, setTab] = useState<Tab>('active')
  const archive = useArchivedRails(projectId)
  const { rails, capacity, limitSpent, loading, error, refresh } = useSpecRails(projectId)
  // The chains of the project come first: a chain is launched here, and says which of its Specs is on a rail now.
  // One that finished stays in sight until its pull request is merged and its Specs close.
  const chains = useSpecChains(projectId).filter((chain) => !chainOver(chain))
  const builds = useCloud(buildsOf)
  const elsewhere = new Map(rails.map(({ id }) => [id, builtElsewhere({ builds }, projectId, { spec: id })]))
  // One that another computer builds takes no place here.
  const here = rails.filter(({ id }) => !elsewhere.get(id))
  const working = here.filter((rail) => rail.standing === 'working' || rail.standing === 'delivering').length
  // Each Spec once: a rail of a chain shown above is said in its chain's row, with what its own row said.
  const byId = new Map(rails.filter(({ id }) => { const there = elsewhere.get(id); return !there || there.progress }).map((rail) => [rail.id, rail]))
  const inChains = new Set(chains.flatMap((chain) => chain.members.map((member) => member.id)))
  const alone = rails.filter((rail) => !inChains.has(rail.id))
  const chainList = chains.length > 0 && (
    <div className="shrink-0" data-testid="spec-chains">
      <h3 className="px-3 pb-1 pt-0.5 text-label text-muted-foreground">{t('chain.heading')}</h3>
      <div className="flex flex-col gap-2 pb-2">
        {chains.map((chain) => <ChainCard key={chain.id} projectId={projectId} chain={chain} rails={byId} onOpenSpec={onOpenSpec} />)}
      </div>
    </div>
  )
  const list = (): ReactNode => {
    if (chainList && !rails.length) return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{chainList}</div>
    if (loading && !rails.length) return <div className="flex h-24 items-center justify-center"><RailTrack running className="w-16" aria-label={t('loading')} /></div>
    if (error && !rails.length) return <LoadError message={t('errors.unreachable')} onRetry={() => refresh()} className="m-3" testId="spec-rails-error" />
    if (!rails.length) {
      const words = archive.rails?.length ? 'rails.noneActive' : 'rails.empty'
      return <EmptyState className="m-3" data-testid="spec-rails-empty" icon={<TrainTrack className="h-5 w-5" />} title={t(`${words}.title`)} description={t(`${words}.description`)} />
    }
    return (
      <div className={cn('flex min-h-0 flex-1 flex-col', chainList ? 'overflow-y-auto' : '')}>
        {limitSpent && (
          <p role="status" className="mx-3 mb-1.5 shrink-0 rounded-control border border-accent-warning/30 bg-accent-warning/10 px-2.5 py-1.5 text-caption text-accent-warning" data-testid="spec-rails-limit-spent">
            {t('rails.limitSpent', { detail: limitSpent })}
          </p>
        )}
        {chainList}
        <p className="num shrink-0 px-3 pb-1.5 pt-0.5 text-caption text-muted-foreground" data-testid="spec-rails-summary">{t('rails.summary', { count: here.length, working, capacity })}</p>
        {alone.length > 0 && (
          <ul className={cn('divide-y divide-border/50 border-y border-border/50', chainList ? 'shrink-0' : 'min-h-0 flex-1 overflow-y-auto')}>
            {alone.map((rail) => <Row key={rail.id} projectId={projectId} rail={rail} elsewhere={elsewhere.get(rail.id) ?? null} onOpen={() => { if (rail.conversationId) requestOpenMission(rail.conversationId); else onOpenSpec?.(rail.id) }} />)}
          </ul>
        )}
      </div>
    )
  }
  return (
    <div className={cn('flex min-h-0 flex-col', className)} data-testid="spec-rails-list">
      <SegmentedControl<Tab> stretch value={tab} onChange={setTab} label={t('rails.tabs.label')} className="mx-3 mb-2" options={[
        { value: 'active', label: t('rails.tabs.active'), testId: 'spec-rails-tab-active', ...(loading ? {} : { count: chains.length + alone.length }) },
        { value: 'archived', label: t('rails.tabs.archived'), testId: 'spec-rails-tab-archived', ...(archive.rails ? { count: archive.rails.length } : {}) },
      ]} />
      {tab === 'active' ? list() : <ArchivedRails {...archive} onOpenSpec={onOpenSpec} />}
    </div>
  )
}
