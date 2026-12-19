// A Spec's place in its chain, wherever a Spec is shown at a glance: the chain's name
// and "2/3". Nothing for a Spec that is in no chain.

import { useTranslation } from 'react-i18next'
import { Link2 } from 'lucide-react'
import { getActiveProjectId } from '../../../../lib/api'
import { cn } from '../../../../lib/utils'
import { useChainOfSpec } from '../../hooks/useSpecChains'

/**
 * `projectId` omitted: the project the app is showing (a card of the board). `compact`: only
 * the place ("2/3"), for rows that have no room for the chain's name; the name is in the tooltip.
 */
export function ChainChip({ projectId, specId, compact = false, className }: { projectId?: string | null; specId: number; compact?: boolean; className?: string }) {
  const { t } = useTranslation('specPanel')
  const found = useChainOfSpec(projectId === undefined ? getActiveProjectId() : projectId, specId)
  if (!found) return null
  const { chain, position, member } = found
  const place = t('chain.place', { name: chain.name, position, total: chain.members.length })
  return (
    <span data-testid="spec-chain-chip" data-chain-id={chain.id} title={member.waitsFor ? `${place} · ${t('chain.waitsFor', { id: member.waitsFor })}` : place}
      className={cn('inline-flex min-w-0 max-w-[16rem] items-center gap-1 text-caption text-muted-foreground', className)}>
      <Link2 className="h-3 w-3 shrink-0" aria-hidden />
      {compact ? <span className="sr-only">{chain.name}</span> : <span className="min-w-0 truncate">{chain.name}</span>}
      <span className="num shrink-0">{position}/{chain.members.length}</span>
    </span>
  )
}
