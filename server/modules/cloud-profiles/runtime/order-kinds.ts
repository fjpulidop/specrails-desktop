/**
 * What each order is on this computer: one of the app's own routes, with its checks, called as what it is, an order of another
 * computer of the person or of their phone. The list is this one: nothing that arrives says a route.
 */
import type { Order, OrderKind, OrderOf, OrderReply, OrderRefusalCode } from '../domain/orders'
import type { MissionAsk } from '../domain/contract'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { refused } from './order-runner'

export interface OrderCall { method: 'POST' | 'PATCH'; route: string; body: object }
/** `id`: the order's own, by which the app knows a message that it already has. */
interface About { id: string; projectId: string; /** Being built here now. */ isBuilding: boolean; /** The card that is answered. */ card?: MissionAsk; /** The pictures that came with the message, as attachments here. */ attached?: string[] }
type Doing = Exclude<OrderKind, 'check' | 'call' | 'connect'>

const keyOf = (item: string): string => encodeURIComponent(item.slice(item.indexOf('/') + 1))
const spec = ({ projectId }: About, item: string): string => `/projects/${encodeURIComponent(projectId)}/tickets/${keyOf(item)}`
const chain = ({ projectId }: About, item: string): string => `/projects/${encodeURIComponent(projectId)}/spec-chains/${keyOf(item)}`
const mission = (item: string): string => `/agent/conversations/${keyOf(item)}`
const post = (route: string, body: object = {}): OrderCall => ({ method: 'POST', route, body })
const engineOf = ({ engine }: { engine?: object }): object => engine ? { engine } : {}
/** Longer than what an agent that is there takes to stop, or to be given up. */
const STOP_WAIT_MS = 25_000

const CALLS: { [K in Doing]: (order: OrderOf<K>, about: About) => OrderCall[] } = {
  // Always alone: nobody is in front of it here.
  'spec.start': (order, about) => [post(`${spec(about, order.item)}/build/start`, { mode: 'alone', ...engineOf(order) })],
  'spec.stop': (order, about) => [post(`${spec(about, order.item)}/build/stop-by-person`)],
  'spec.answer': (order, about) => [post(`${spec(about, order.item)}/record/amendments/${encodeURIComponent(order.change)}/decide`, { accept: order.accept })],
  // It takes minutes: how it ends is asked of the delivery itself (`OrderHost.deliveryOf`).
  'spec.deliver': (order, about) => [post(`${spec(about, order.item)}/build/deliver`, { byPerson: true, acceptFindings: order.acceptFindings, waitMs: 0 })],
  'spec.discard': (order, about) => [...(about.isBuilding ? [post(`${spec(about, order.item)}/build/stop-by-person`)] : []), post(`${spec(about, order.item)}/record/discard`)],
  'chain.launch': (order, about) => [post(`${chain(about, order.item)}/launch`, engineOf(order))],
  'chain.hold': (order, about) => [post(`${chain(about, order.item)}/hold`)],
  'mission.send': (order, about) => [post(`${mission(order.item)}/send`, { text: order.text, queueId: about.id, seen: order.seen, ...(about.attached?.length ? { attachments: { ids: about.attached } } : {}) })],
  'mission.card': (order, about) => {
    const [message, kind, index] = order.card.split(':')
    return order.answer === 'dismiss' ? [{ method: 'PATCH', route: `${mission(order.item)}/messages/${encodeURIComponent(message!)}/intent`, body: { kind, proposalIndex: Number(index), status: 'dismissed' } }] : [post(`${mission(order.item)}/send`, { text: about.card!.options[order.answer], queueId: about.id })]
  },
  'mission.stop': order => [post(`${mission(order.item)}/abort`, { keepQueue: true, waitMs: STOP_WAIT_MS })],
}
export const callsOf = (order: Order & { kind: Doing }, about: About): OrderCall[] => (CALLS[order.kind] as (order: Order, about: About) => OrderCall[])(order, about)

const CODE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const text = (value: unknown): string | undefined => typeof value === 'string' && value ? value.slice(0, 500) : undefined
const failed = (detail?: string): OrderReply => ({ v: 1, state: 'failed', code: 'failed', ...(detail ? { detail } : {}) })
export const DONE: OrderReply = { v: 1, state: 'done' }
/** A no in the words of the app. The cloud asking that computer to wait is what an order already has a word for, which whoever asked is told in their language. */
export const saidNo = (code: string, detail?: string): OrderReply => code === 'cloud-slow-down' ? refused('too_many') : { v: 1, state: 'refused', code, ...(detail ? { detail } : {}) }
/** What the app said no to is a refusal, in its own words. What broke is a failure. Null: it was done. */
export function answerOf({ status, body }: { status: number; body: unknown }): OrderReply | null {
  if (status < 400) return null
  const { error, detail } = (body && typeof body === 'object' ? body : {}) as { error?: unknown; detail?: unknown }
  if (status >= 500) return failed(text(detail) ?? text(error))
  const code = typeof error === 'string' && CODE.test(error) ? error : 'refused', why = text(detail) ?? (code === error ? undefined : text(error))
  return saidNo(code, why)
}
/** An agent that was asked to stop and has not said that it did may go on: nobody is told that it is done. */
export const stoppedOr = (said: unknown): OrderReply => ['stopping', 'unconfirmed'].includes((said as { status?: string } | null)?.status ?? '') ? { v: 1, state: 'unknown' } : DONE
/** How the gate ended (`DeliverOutcome`, or what the route says of it). */
export function deliveredOr(outcome: unknown): OrderReply {
  const { delivered, step, reason, findings } = (outcome && typeof outcome === 'object' ? outcome : {}) as { delivered?: unknown; step?: unknown; reason?: unknown; findings?: unknown }
  if (delivered === true) return DONE
  if (delivered !== false) return failed()
  return refused(Array.isArray(findings) && findings.length ? 'findings' : (typeof step === 'string' && CODE.test(step) ? step : 'refused') as OrderRefusalCode, text(reason))
}
/** What cut a delivery: a no of the app (it was stopped, another computer took it), or something that broke. */
export const whyNotDelivered = (error: unknown): OrderReply => error instanceof SpecRecordError ? saidNo(error.code, error.message.slice(0, 500)) : failed(text(error instanceof Error ? error.message : undefined))
