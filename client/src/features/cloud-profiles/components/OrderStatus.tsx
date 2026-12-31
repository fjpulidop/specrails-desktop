import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { cn } from '../../../lib/utils'
import { useCloudAction } from '../hooks/useCloudAction'
import { useOrders } from '../hooks/useOrders'
import { cloudApi } from '../lib/cloud-api'
import { isWaiting, orderStateWords, orderWhyWords, orderWords } from '../lib/order-words'
import type { OrderView } from '../lib/types'

/** Takes back what the other computer is not known to have begun. */
export function CancelOrder({ order }: { order: OrderView }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  if (order.direction !== 'out' || !isWaiting(order)) return null
  return (
    <Button type="button" variant="ghost" size="sm" disabled={busy !== null} aria-label={t('orders.cancelLabel', { what: orderWords(t, order) })} data-testid={`order-cancel-${order.id}`}
      onClick={() => void run('cancel-order', () => cloudApi.cancelOrder(order.id))}>
      {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('orders.cancel')}
    </Button>
  )
}

/**
 * What was asked of another computer from here, where it was asked: each thing, what it waits for or how it ended, and why.
 * `within`: it is inside of what it is about, whose name is not said again; what was done can be seen right there, so that it was
 * done is only said to who listens.
 */
export function OrderStatus({ orders, within = false, className }: { orders: readonly OrderView[]; within?: boolean; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  // Always there: what changes in it is read out.
  return (
    <ul role="status" className={within && orders.every(({ state }) => state === 'done') ? 'sr-only' : cn('w-full space-y-1 empty:hidden', className)} data-testid="order-status">
      {orders.map((order) => {
        const why = orderWhyWords(t, order)
        return (
          <li key={order.id} className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-caption', within && order.state === 'done' && 'sr-only')} data-testid={`order-${order.id}`} data-state={order.state}>
            <span className="min-w-[12rem] flex-1 break-words text-muted-foreground"><span className="text-foreground">{orderWords(t, within ? { ...order, title: '' } : order)}</span>{' · '}{orderStateWords(t, order)}{why && <>. {why}</>}</span>
            <CancelOrder order={order} />
          </li>
        )
      })}
    </ul>
  )
}

/** The same, of one thing that this computer has: what was asked about it, while it waits to begin on another one. */
export function OrdersAbout({ projectId, item, className }: { projectId: string; item: string; className?: string }) {
  return <OrderStatus orders={useOrders(projectId, item).orders} className={className} />
}
