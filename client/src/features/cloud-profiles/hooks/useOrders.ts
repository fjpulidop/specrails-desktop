import { useMemo } from 'react'
import { cloudApi } from '../lib/cloud-api'
import { askable, isAsked, ordersOf } from '../lib/order-words'
import type { ComputerView, OrderKind, OrderRequest, OrderView } from '../lib/types'
import type { WhyNotAsked } from '../lib/order-words'
import { useCloud } from './useCloud'
import { useCloudAction } from './useCloudAction'

/** Whether something of a project can be asked of a computer, and why not. Null: there is nobody to ask, or the cloud does not carry it yet. */
export function useAskable(computerId: string | undefined, projectId: string | null): { computer: ComputerView; why: WhyNotAsked | null } | null {
  const computers = useCloud((cloud) => cloud.computers), projects = useCloud((cloud) => cloud.projects), orders = useCloud((cloud) => cloud.orders)
  return useMemo(() => askable({ computers, projects, orders }, computerId, projectId), [computers, projects, orders, computerId, projectId])
}

/**
 * What the person asks of another computer about one thing (`spec/7`, `chain/K1`, `mission/<id>`): what was asked and goes on or has just
 * ended, and the way to ask for more. `ask` answers undefined when it was refused, which it has told already.
 */
export function useOrders(projectId: string, item: string): {
  orders: OrderView[]
  /** What is being sent now. */
  busy: string | null
  /** One of these was asked and goes on. */
  asked: (...kinds: OrderKind[]) => boolean
  ask: (order: Omit<OrderRequest, 'projectId' | 'item'>) => Promise<OrderView | undefined>
} {
  const sent = useCloud((cloud) => cloud.orders.sent), { busy, run } = useCloudAction()
  const orders = useMemo(() => ordersOf(sent, projectId, item), [sent, projectId, item])
  return {
    orders, busy,
    asked: (...kinds) => isAsked(orders, ...kinds),
    ask: (order) => run(`order:${order.kind}`, async () => (await cloudApi.sendOrder({ ...order, projectId, item })).order),
  }
}
