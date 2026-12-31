/** The mailbox between the devices of an account, as the real server keeps it (`src/orders.ts` there): part of `fake-cloud.ts`. */
import { createHash, randomBytes } from 'crypto'
import { z } from 'zod'
import { CloudRefusal as Refusal } from '../ports'

const HOUR_MS = 3_600_000, DROPPED_AT_ONCE = 20, ORDER_BYTES = 66 * 1024
export const ORDER_ROOM = { waiting: 10, waitingUrgent: 3, perHour: 120, urgentPerHour: 60, orders: 300, bytes: 10 * 1024 * 1024, keptMs: 8 * 24 * HOUR_MS, page: 50, pageBytes: 2 * 1024 * 1024 }

export interface FakeOrder { id: string; accountId: string; from: string; to: string; urgent: boolean; digest: string; body: string | null; reply: string | null; state: 'waiting' | 'taken' | 'answered' | 'cancelled'; createdAt: number; expiresAt: number; changedAt: number }
interface Device { id: string; accountId: string; kind: 'computer' | 'phone'; state: string; mail?: string }
interface Asked { device: Device; body: unknown; params: string[]; query: URLSearchParams }
type Answered = { status?: number; json?: unknown }

const size = (base64: string | null): number => base64 === null ? 0 : Buffer.from(base64, 'base64').length
const Sealed = z.base64().refine(text => size(text) >= 1 && size(text) <= ORDER_BYTES), OpaqueId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const Send = z.object({ id: OpaqueId, to: z.guid().toLowerCase(), urgent: z.boolean().default(false), body: Sealed, expiresInMs: z.int().min(60_000).max(24 * HOUR_MS) })
const Since = z.object({ since: z.coerce.number().int().min(0).default(0), after: z.coerce.number().int().min(0).default(0) })
const Reply = z.object({ body: Sealed.nullable(), final: z.boolean() }).refine(({ body, final }) => body !== null || final)

/** `known`: throws when this server is one that has no such addresses. */
export function orderRoutes({ data, now, known: ifKnown, parse }: { data: { devices: Map<string, Device>; orders: Map<string, FakeOrder> }; now: () => number; known: () => void; parse: <T extends z.ZodType>(schema: T, value: unknown) => z.output<T> }): Array<[method: string, path: RegExp, level: 'approved', bodyLimit: number, answer: (asked: Asked) => Answered]> {
  /** Each account has its own. */
  const keyOf = ({ accountId }: { accountId: string }, id: string): string => `${accountId}/${id}`
  const of = (accountId: string): FakeOrder[] => [...data.orders.values()].filter(order => order.accountId === accountId)
  const nextTime = (accountId: string): number => Math.max(now(), ...of(accountId).map(({ changedAt }) => changedAt + 1))
  const ring = (id: string): void => { const device = data.devices.get(id); if (device) device.mail = randomBytes(8).toString('hex') }
  /** What is over leaves first, of whoever has the most. Nobody has more than half of the room, and one that is being done is never over. */
  function makeRoom(own: Device, bytes: number, at: number): void {
    const drop = (orders: FakeOrder[]): number => orders.sort((a, b) => a.createdAt - b.createdAt).slice(0, DROPPED_AT_ONCE).filter(order => data.orders.delete(keyOf(order, order.id))).length
    drop(of(own.accountId).filter(order => order.createdAt < at - ORDER_ROOM.keptMs))
    for (;;) {
      const all = of(own.accountId), mine = all.filter(({ from }) => from === own.id)
      const fits = (orders: FakeOrder[], part: number): boolean => orders.length < ORDER_ROOM.orders * part && orders.reduce((sum, { body, reply }) => sum + size(body) + size(reply), bytes) <= ORDER_ROOM.bytes * part
      const hasPlace = fits(mine, 1 / 2), sentBy = (id: string): FakeOrder[] => all.filter(({ from }) => from === id)
      if (hasPlace && fits(all, 1)) return
      const senders = hasPlace ? [...new Set(all.map(({ from }) => from))].sort((a, b) => sentBy(b).length - sentBy(a).length || (a < b ? -1 : 1)) : [own.id]
      if (!senders.some(id => drop(sentBy(id).filter(order => order.state !== 'taken' && order.expiresAt < at && order.createdAt < at - HOUR_MS)))) throw new Refusal(429, 'too_many_orders')
    }
  }
  function mine({ device, params }: Asked, role: 'from' | 'to'): FakeOrder {
    const order = data.orders.get(keyOf(device, parse(OpaqueId, params[0])))
    if (!order || order[role] !== device.id) throw new Refusal(404, 'not_found')
    return order
  }
  const routes: ReturnType<typeof orderRoutes> = [
    ['POST', /^\/orders$/, 'approved', Math.ceil(ORDER_BYTES * 1.4), ({ device: own, body: sent }) => {
      const { id, to, urgent, body, expiresInMs } = parse(Send, sent), digest = createHash('sha256').update(body).digest('hex'), known = data.orders.get(keyOf(own, id))
      if (known) {
        if (known.from !== own.id || known.to !== to || known.urgent !== urgent || known.digest !== digest) throw new Refusal(409, 'order_exists')
        return { status: 201, json: { id, state: known.state, expiresAt: known.expiresAt } }
      }
      const target = data.devices.get(to)
      if (to === own.id || target?.accountId !== own.accountId || target.kind !== 'computer' || target.state !== 'approved') throw new Refusal(404, 'not_found')
      const at = nextTime(own.accountId), sentHere = of(own.accountId).filter(({ from }) => from === own.id)
      if (sentHere.filter(order => order.to === to && order.state === 'waiting' && order.urgent === urgent && order.expiresAt > at).length >= (urgent ? ORDER_ROOM.waitingUrgent : ORDER_ROOM.waiting) || sentHere.filter(order => order.urgent === urgent && order.createdAt > at - HOUR_MS).length >= (urgent ? ORDER_ROOM.urgentPerHour : ORDER_ROOM.perHour)) throw new Refusal(429, 'too_many_orders')
      makeRoom(own, size(body), at)
      data.orders.set(keyOf(own, id), { id, accountId: own.accountId, from: own.id, to, urgent, digest, body, reply: null, state: 'waiting', createdAt: at, expiresAt: at + expiresInMs, changedAt: at })
      ring(to)
      return { status: 201, json: { id, state: 'waiting', expiresAt: at + expiresInMs } }
    }],
    ['GET', /^\/orders$/, 'approved', 0, ({ device: own, query }) => {
      const { since, after } = parse(Since, Object.fromEntries(query)), at = now()
      const found = of(own.accountId).filter(order => (order.to === own.id && order.state === 'waiting' && order.expiresAt > at && order.changedAt > after) || (order.from === own.id && order.changedAt > Math.max(since, after))).sort((a, b) => a.changedAt - b.changedAt)
      let bytes = 0
      const page = found.slice(0, ORDER_ROOM.page).filter((order, index) => (bytes += size(order.to === own.id ? order.body : order.reply)) <= ORDER_ROOM.pageBytes || index === 0)
      const shown = (order: FakeOrder): object => { const { id, urgent, createdAt, expiresAt, changedAt } = order; return { id, urgent, createdAt, expiresAt, changedAt } }
      const more = page.length < found.length, last = page.at(-1)?.changedAt ?? after
      return { json: { waiting: page.filter(({ to }) => to === own.id).map(order => ({ ...shown(order), from: order.from, body: order.body })), sent: page.filter(({ to }) => to !== own.id).map(order => ({ ...shown(order), to: order.to, state: order.state, reply: order.reply })), since: more ? last : Math.max(since, last), more } }
    }],
    ['POST', /^\/orders\/([^/]+)\/take$/, 'approved', 0, asked => {
      const order = mine(asked, 'to')
      if (order.state === 'waiting' && order.expiresAt > now()) Object.assign(order, { state: 'taken', changedAt: nextTime(order.accountId) })
      return { json: { taken: order.state === 'taken' } }
    }],
    ['PUT', /^\/orders\/([^/]+)\/reply$/, 'approved', Math.ceil(ORDER_BYTES * 1.4), asked => {
      const { body, final } = parse(Reply, asked.body), order = mine(asked, 'to')
      if (order.reply === body && order.state === (final ? 'answered' : 'taken')) return {}
      if (order.state !== 'taken' && !(final && order.state === 'waiting')) throw new Refusal(409, 'order_changed', { state: order.state })
      Object.assign(order, { reply: body, changedAt: nextTime(order.accountId), ...(final ? { state: 'answered', body: null } : {}) })
      ring(order.from)
      return {}
    }],
    ['DELETE', /^\/orders\/([^/]+)$/, 'approved', 0, asked => {
      const order = mine(asked, 'from')
      if (order.state === 'waiting') { Object.assign(order, { state: 'cancelled', body: null, changedAt: nextTime(order.accountId) }); ring(order.to) }
      return { json: { cancelled: order.state === 'cancelled' } }
    }],
  ]
  return routes.map(([method, path, level, bodyLimit, answer]) => [method, path, level, bodyLimit, asked => { ifKnown(); return answer(asked) }])
}
