// What the person can ask from here about a chain that another of their computers builds: to hold it, and to launch it again
// there. The computer that has it does it, once it finds the order.

import { useTranslation } from 'react-i18next'
import { Loader2, Pause, Play } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { cn } from '../../../../lib/utils'
import { OrderStatus } from '../../../cloud-profiles/components/OrderStatus'
import { useAskable, useOrders } from '../../../cloud-profiles/hooks/useOrders'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import type { SpecChain } from '../../lib/spec-record'

export function ChainOrders({ projectId, chain, build, className }: { projectId: string; chain: SpecChain; build: BuildView; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const at = useAskable(build.computer.id, projectId)
  const { orders, busy, asked, ask } = useOrders(projectId, `chain/${chain.id}`)
  if (!at) return null
  const { computer: { id: to, name: computer }, why } = at
  const kind = chain.state === 'running' && chain.standing !== 'done' ? 'chain.hold' : chain.state === 'held' ? 'chain.launch' : null
  const Icon = kind === 'chain.hold' ? Pause : Play
  return (
    <section className={cn('flex flex-wrap items-center justify-end gap-2', className)} data-testid="chain-orders" aria-label={t('orders.there.ask', { computer })}>
      <p className="mr-auto min-w-[12rem] flex-1 text-caption text-muted-foreground">{why === 'notAccepting' ? t('orders.there.howToAllow', { computer }) : why ? t('common:labelled', { label: computer, value: t(`orders.where.${why}`) }) : kind ? t('orders.there.ask', { computer }) : ''}</p>
      {!why && kind && (
        <Button type="button" variant="outline" size="sm" disabled={busy !== null || asked('chain.hold', 'chain.launch')} data-testid={kind === 'chain.hold' ? 'chain-order-hold' : 'chain-order-launch'} onClick={() => void ask({ to, kind })}>
          {busy ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Icon className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{t(kind === 'chain.hold' ? 'orders.there.hold' : 'orders.there.launch')}
        </Button>
      )}
      <OrderStatus orders={orders} />
    </section>
  )
}
