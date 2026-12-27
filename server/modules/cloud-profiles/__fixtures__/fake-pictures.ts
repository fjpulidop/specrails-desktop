/** The pictures on their way between the devices of an account, as the real server passes them (`src/pictures.ts` there): part of `fake-cloud.ts`. */
import { randomBytes } from 'crypto'
import { z } from 'zod'
import { CloudRefusal as Refusal } from '../ports'

export interface FakePicture { accountId: string; from: string; to: string; body: string | null; reply: string | null; expiresAt: number }
interface Device { id: string; accountId: string; kind: 'computer' | 'phone'; state: string; mail?: string }
interface Asked { device: Device; body: unknown; params: string[]; query: URLSearchParams }
type Answered = { status?: number; json?: unknown }
const MOST = 1.5 * 1024 * 1024, Send = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), to: z.guid(), body: z.base64(), expiresInMs: z.int().min(60_000).max(3_600_000) }), Reply = z.object({ body: z.base64() })

export function pictureRoutes({ data, now, known: ifKnown, shared, parse }: { data: { devices: Map<string, Device>; pictures: Map<string, FakePicture> }; now: () => number; known: () => void; /** Between computers too. */ shared: () => boolean; parse: <T extends z.ZodType>(schema: T, value: unknown) => z.infer<T> }): Array<[string, RegExp, 'approved', number, (asked: Asked) => Answered]> {
  function mine({ device, params }: Asked, ...roles: Array<'from' | 'to'>): FakePicture {
    const kept = data.pictures.get(params[0]!)
    if (!kept || kept.accountId !== device.accountId || kept.expiresAt <= now() || !roles.some(role => kept[role] === device.id)) throw new Refusal(404, 'not_found')
    return kept
  }
  const routes: ReturnType<typeof pictureRoutes> = [
    ['POST', /^\/pictures$/, 'approved', MOST, ({ device, body: sent }) => {
      const { id, to, body, expiresInMs } = parse(Send, sent), target = data.devices.get(to), expiresAt = now() + expiresInMs
      if (device.kind !== 'phone' && !shared()) throw new Refusal(403, 'phones_only')
      if (to === device.id || target?.accountId !== device.accountId || target.kind !== 'computer' || target.state !== 'approved') throw new Refusal(404, 'not_found')
      data.pictures.set(id, { accountId: device.accountId, from: device.id, to, body, reply: null, expiresAt })
      target.mail = randomBytes(8).toString('hex')
      return { status: 201, json: { id, expiresAt } }
    }],
    ['GET', /^\/pictures$/, 'approved', 0, ({ device }) => ({ json: { waiting: [...data.pictures].filter(([, { to, body, expiresAt }]) => to === device.id && body !== null && expiresAt > now()).map(([id, { from, body }]) => ({ id, from, body })) } })],
    ['GET', /^\/pictures\/([^/]+)$/, 'approved', 0, asked => { const kept = mine(asked, 'from', 'to'); return { json: { body: kept.to === asked.device.id ? kept.body : kept.reply } } }],
    ['PUT', /^\/pictures\/([^/]+)\/reply$/, 'approved', MOST, asked => {
      const kept = mine(asked, 'to'), { body } = parse(Reply, asked.body)
      if (kept.reply === null) Object.assign(kept, { reply: body, body: null })
      return { json: { answered: true } }
    }],
    ['DELETE', /^\/pictures\/([^/]+)$/, 'approved', 0, asked => { try { mine(asked, 'from', 'to'); data.pictures.delete(asked.params[0]!) } catch { /* it had gone */ } return { json: { gone: true } } }],
  ]
  return routes.map(([method, path, who, most, answer]) => [method, path, who, most, asked => { ifKnown(); return answer(asked) }])
}
