/**
 * What the person asks of another of their computers, and who may ask this one (the table is in `domain/contract.ts`). An order is the
 * person's: the agent of a mission sends none, nor does anything that came from outside, be it a phone or another order.
 */
import type { Router } from 'express'
import { onlyPersonHere, onlyWindow } from '../../../caller'
import type { OrderRequest } from '../domain/contract'
import { CloudError } from '../runtime/refusal'
import type { CloudProfiles } from '../runtime/service'
import { cloudRoute, textOf } from './http'

/** What an order may carry. What each kind takes, and how long it may be, is for its schema (`domain/orders.ts`). */
const CARRIES = ['seen', 'engine', 'change', 'accept', 'acceptFindings', 'text', 'card', 'answer'] as const

export function registerOrderRoutes(router: Router, service: () => CloudProfiles | null): void {
  // Letting another computer in is what everything else hangs from: it is done here, by hand.
  router.put('/cloud/computers/:id/orders', onlyWindow)
  for (const path of ['/cloud/orders', '/cloud/orders/:id/cancel']) router.post(path, onlyPersonHere)

  const route = cloudRoute(router, service)
  route('put', '/computers/:id/orders', (cloud, { accept }, id) => {
    if (typeof accept !== 'boolean') throw new CloudError('bad_request', 'accept is true or false')
    cloud.orders.accept(id, accept)
  })
  route('get', '/orders', (cloud, { before, size }) => cloud.orders.page(before === undefined ? undefined : textOf(before, 'before'), size === undefined ? undefined : Number(size)))
  route('post', '/orders', async (cloud, body) => ({
    order: await cloud.orders.send({
      to: textOf(body.to, 'to'), projectId: textOf(body.projectId, 'projectId'), kind: textOf(body.kind, 'kind'), item: textOf(body.item, 'item'),
      ...Object.fromEntries(CARRIES.flatMap(name => body[name] === undefined ? [] : [[name, body[name]]])),
    } as OrderRequest),
  }))
  route('get', '/orders/:id', (cloud, _query, id) => ({ order: cloud.orders.one(id) }))
  route('post', '/orders/:id/cancel', async (cloud, _body, id) => ({ order: await cloud.orders.cancel(id) }))
  route('get', '/missions/:id/asks', (cloud, _query, id) => cloud.orders.asksOf(id))
}
