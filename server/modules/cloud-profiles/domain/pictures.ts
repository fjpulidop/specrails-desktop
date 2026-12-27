/**
 * The pictures of a mission do not travel with it. A phone, or another computer, asks the one that has them for the ones it shows, small, and for the one that
 * the person opens, larger. What both write, and nothing of how it goes.
 */
import { z } from 'zod'
import { LENGTH_BYTES, PICTURE_BYTES } from './encryption'

export const PICTURE_LIMITS = {
  /** Asked for at once. */
  each: 12,
  /** The longest side. */
  small: 360, large: 1600,
  /** One that this computer cannot make smaller goes as it is, if it weighs no more than this. */
  asItIs: { small: 100 * 1024, large: PICTURE_BYTES - 1024 },
  /** Sent with a message. */
  sent: 6,
  /** An ask is of no use after this, nor one that says to be of later. */
  lifeMs: 10 * 60_000, aheadMs: 5 * 60_000,
  /** Of one phone, in an hour. Each one makes this computer work. */
  perHour: 300,
} as const
export type PictureSize = 'small' | 'large'

const Id = z.guid(), Uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** The one of a message with that name, or that its text shows by that path; `nth`: of several alike, which, from 0. */
const Which = z.strictObject({ message: z.string().min(1).max(200), name: z.string().min(1).max(4096), nth: z.int().min(0).max(1000) })
export type WhichPicture = z.infer<typeof Which>
const Ask = z.strictObject({
  v: z.literal(1), at: z.int().min(0).max(8.64e15), profile: Id, project: Id, mission: z.string().regex(Uuid), size: z.enum(['small', 'large']), pictures: z.array(Which).min(1).max(PICTURE_LIMITS.each),
})
export type PictureAsk = z.infer<typeof Ask>
/** `not_there`: this computer does not have it, or it is no picture. `too_large`: it cannot be made to fit. `not_here`: another computer has the mission. */
const Why = z.enum(['not_there', 'too_large', 'not_here', 'too_many'])
export type WhyNoPicture = z.infer<typeof Why>
const TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
/** Only these: it ends in the page of a phone. */
export const isPictureType = (type: string | null): type is (typeof TYPES)[number] => (TYPES as readonly string[]).includes(type ?? '')
const Given = z.union([z.object({ type: z.enum(TYPES), bytes: z.int().min(1) }), z.object({ why: Why })])
const Head = z.object({ v: z.literal(1), pictures: z.array(Given).max(PICTURE_LIMITS.each) })
export type Picture = { type: (typeof TYPES)[number]; content: Uint8Array } | { why: WhyNoPicture }

const text = new TextEncoder()
export const writeAsk = (ask: PictureAsk): Uint8Array => text.encode(JSON.stringify(Ask.parse(ask)))
function parse(content: Uint8Array): unknown { try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content)) } catch { return undefined } }
export function readAsk(content: Uint8Array): PictureAsk | null { return Ask.safeParse(parse(content)).data ?? null }

/** What it says of each one, in the order they were asked for, and then their bytes. One that does not fit any more is left out: it is asked for again. */
export function writePictures(pictures: readonly Picture[]): Uint8Array {
  let left = PICTURE_BYTES - 4096
  const fitting = pictures.map((picture): Picture => { if ('why' in picture) return picture; if (picture.content.length > left) return { why: 'too_large' }; left -= picture.content.length; return picture })
  const head = text.encode(JSON.stringify({ v: 1, pictures: fitting.map(picture => 'why' in picture ? picture : { type: picture.type, bytes: picture.content.length }) }))
  const all = [head, ...fitting.flatMap(picture => 'why' in picture ? [] : [picture.content])], out = new Uint8Array(LENGTH_BYTES + all.reduce((sum, { length }) => sum + length, 0))
  new DataView(out.buffer).setUint32(0, head.length)
  let at = LENGTH_BYTES
  for (const part of all) { out.set(part, at); at += part.length }
  return out
}
/** Null: it is not something that a computer writes. */
export function readPictures(content: Uint8Array): Picture[] | null {
  if (content.length < LENGTH_BYTES) return null
  let at = LENGTH_BYTES + new DataView(content.buffer, content.byteOffset, content.byteLength).getUint32(0)
  const head = Head.safeParse(parse(content.subarray(LENGTH_BYTES, at))).data
  if (!head || content.length !== at + head.pictures.reduce((sum, one) => sum + ('bytes' in one ? one.bytes : 0), 0)) return null
  return head.pictures.map(one => { if ('why' in one) return one; const from = at; at += one.bytes; return { type: one.type, content: content.slice(from, at) } })
}
