/** What each phone leaves so that the computers can tell it things while its app is closed, as the real server keeps it (`src/notices.ts` there): part of `fake-cloud.ts`. */
import { z } from 'zod'
import { CloudRefusal as Refusal } from '../ports'

export const NOTICE_ROOM = { boxes: 25, boxBytes: 4096, passes: 60, passBytes: 1024 }

/** Of one phone. `boxes`: by computer. */
export interface FakeNotices { boxes: Map<string, string>; passes: Array<{ from: number; body: string }>; changedAt: number }
interface Device { id: string; accountId: string; kind: 'computer' | 'phone'; state: string }
type Route = [method: string, path: RegExp, level: 'approved', bodyLimit: number, answer: (asked: { device: Device; body: unknown }) => { json: unknown }]

const size = (base64: string): number => Buffer.from(base64, 'base64').length
const binary = (max: number) => z.base64().refine(text => size(text) >= 1 && size(text) <= max)
const distinct = (items: unknown[]): boolean => new Set(items).size === items.length
const SetNotices = z.object({
  boxes: z.array(z.object({ to: z.guid().toLowerCase(), body: binary(NOTICE_ROOM.boxBytes) })).min(1).max(NOTICE_ROOM.boxes).refine(boxes => distinct(boxes.map(({ to }) => to))),
  passes: z.array(z.object({ from: z.int().min(1).max(8.64e15), body: binary(NOTICE_ROOM.passBytes) })).min(1).max(NOTICE_ROOM.passes).refine(passes => distinct(passes.map(({ from }) => from))),
})
const SET_NOTICES_BYTES = Math.ceil((NOTICE_ROOM.boxes * NOTICE_ROOM.boxBytes + NOTICE_ROOM.passes * NOTICE_ROOM.passBytes) * 1.4)

/** `known`: throws when this server is one that has no such addresses. */
export function createFakeNotices({ data, now, known: ifKnown, parse }: { data: { devices: Map<string, Device>; notices: Map<string, FakeNotices> }; now: () => number; known: () => void; parse: <T extends z.ZodType>(schema: T, value: unknown) => z.output<T> }) {
  const isIn = (id: string): boolean => data.devices.get(id)?.state === 'approved'
  /** What it left for the computers, and what the phones left for it. When a phone left the last ones. */
  function forget(id: string): number {
    const changed = [...data.notices].flatMap(([phone, { boxes, changedAt }]) => (phone === id && boxes.size) || boxes.has(id) ? [changedAt] : [])
    data.notices.delete(id)
    for (const { boxes } of data.notices.values()) boxes.delete(id)
    return Math.max(0, ...changed)
  }
  const ofPhone = (device: Device): void => { ifKnown(); if (device.kind !== 'phone') throw new Refusal(403, 'phones_only') }
  const routes: Route[] = [
    ['POST', /^\/notices$/, 'approved', SET_NOTICES_BYTES, ({ device: own, body }) => {
      ofPhone(own)
      const { boxes, passes } = parse(SetNotices, body), changedAt = Math.max(now(), forget(own.id) + 1)
      const kept = boxes.filter(({ to }) => { const target = data.devices.get(to); return target?.accountId === own.accountId && target.kind === 'computer' && target.state === 'approved' }).sort((a, b) => a.to < b.to ? -1 : 1)
      if (kept.length) data.notices.set(own.id, { boxes: new Map(kept.map(({ to, body: box }) => [to, box])), passes, changedAt })
      return { json: { changedAt, kept: kept.map(({ to }) => to) } }
    }],
    ['DELETE', /^\/notices$/, 'approved', 0, ({ device: own }) => { ofPhone(own); forget(own.id); return { json: { changedAt: null, kept: [] } } }],
  ]
  return {
    routes,
    forget,
    /** What the row of a device says to whoever asks. Undefined: nothing of notices. */
    rowOf(own: Device, id: string): object | null | undefined {
      const { kind, state } = data.devices.get(id)!, left = data.notices.get(id)
      if (own.kind === 'phone') { const to = [...left?.boxes.keys() ?? []].filter(isIn).sort(); return id !== own.id ? undefined : to.length ? { changedAt: left!.changedAt, to } : null }
      if (kind !== 'phone' || state !== 'approved') return undefined
      const body = left?.boxes.get(own.id), [pass] = (left?.passes ?? []).filter(({ from }) => from <= now()).sort((a, b) => b.from - a.from)
      return body === undefined ? null : { body, pass: pass ?? null }
    },
  }
}
