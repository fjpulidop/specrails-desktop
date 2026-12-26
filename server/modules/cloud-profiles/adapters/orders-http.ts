/**
 * What the person asks of another of their computers, and who may ask this one (the table is in `domain/contract.ts`). An order is the
 * person's: the agent of a mission sends none, nor does anything that came from outside, be it another order or a phone, which sends its own.
 */
import type { Router } from 'express'
import type { OrderRequest } from '../domain/contract'
import { CloudError } from '../runtime/refusal'
import type { CloudProfiles } from '../runtime/service'
import { cloudRoute, textOf } from './http'

/** What an order may carry. What each kind takes, and how long it may be, is for its schema (`domain/orders.ts`). */
const CARRIES = ['seen', 'engine', 'change', 'accept', 'acceptFindings', 'text', 'card', 'answer'] as const

export function registerOrderRoutes(router: Router, service: () => CloudProfiles | null): void {
  const route = cloudRoute(router, service)
  // Whom this computer obeys is what everything else hangs from: it is said here, by hand.
  route('put', '/computers/:id/orders', 'window', (cloud, { accept }, id) => {
    if (typeof accept !== 'boolean') throw new CloudError('bad_request', 'accept is true or false')
    cloud.orders.accept(id, accept)
  })
  route('get', '/orders', 'anyone', (cloud, { before, size }) => cloud.orders.page(before === undefined ? undefined : textOf(before, 'before'), size === undefined ? undefined : Number(size)))
  route('post', '/orders', 'here', async (cloud, body) => ({
    order: await cloud.orders.send({
      to: textOf(body.to, 'to'), projectId: textOf(body.projectId, 'projectId'), kind: textOf(body.kind, 'kind'), item: textOf(body.item, 'item'),
      ...Object.fromEntries(CARRIES.flatMap(name => body[name] === undefined ? [] : [[name, body[name]]])),
    } as OrderRequest),
  }))
  route('get', '/orders/:id', 'anyone', (cloud, _query, id) => ({ order: cloud.orders.one(id) }))
  route('post', '/orders/:id/cancel', 'here', async (cloud, _body, id) => ({ order: await cloud.orders.cancel(id) }))
  route('get', '/missions/:id/asks', 'anyone', (cloud, _query, id) => cloud.orders.asksOf(id))
}
