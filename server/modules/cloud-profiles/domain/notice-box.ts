/**
 * What a phone leaves for each computer, so that it can tell it something while its app is closed: where to send, with which keys and in
 * which words. And what a notice may open there.
 *
 * The phone looks at it before sealing it (`sealNotices`). The computer that opens it believes nothing in it until it has looked at all of
 * it: with it, it will write to an address that somebody else chose. Whatever is wrong, none of it is used.
 *
 * It runs in a browser too: nothing of Node here.
 */
import { z } from 'zod'
import { noticeLang } from './notice-texts'

/** Only the companies that deliver the notices of browsers: no box takes a computer to any other place. */
export function isPushAddress(address: string): boolean {
  let url: URL
  try { url = new URL(address) } catch { return false }
  const { protocol, username, password, port, hostname, pathname, href } = url
  // As it is written: what the browser would put in order (a user with no name, `..`, the usual port) was never given by one of them.
  if (href !== address || address.length > 1024 || protocol !== 'https:' || username || password || port || address.includes('#') || hostname.length > 100) return false
  return (hostname === 'fcm.googleapis.com' && /^\/(?:fcm\/send|wp)\//.test(pathname)) || hostname === 'updates.push.services.mozilla.com' || /^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(hostname)
}

/** Companion's page in the cloud. */
export const COMPANION_PAGE = 'https://companion.specrails.dev/'
const PAGE_HERE = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/$/
/** What a tap may open: Companion, or a page of this same machine while the cloud is on it too, as when everything is tried together. */
export const mayOpen = (page: string, server: string): boolean => page === COMPANION_PAGE || (PAGE_HERE.test(page) && PAGE_HERE.test(`${server.replace(/\/+$/, '')}/`))

/** So many bytes, in base64url without padding. */
const bytes = (many: number) => z.string().regex(new RegExp(`^[\\w-]{${Math.ceil(many * 4 / 3)}}$`))
/** A public key of P-256 in 65 bytes, the first one a 4. */
const PublicKey = z.string().regex(/^B[\w-]{86}$/)
export const NoticeBox = z.object({
  v: z.literal(1),
  /** The ones of the subscription of its browser. */
  endpoint: z.string().refine(isPushAddress), p256dh: PublicKey, auth: bytes(16),
  /** The one that the phone sends with, and the key of the passes that it has signed with its private half (`openPass`). */
  publicKey: PublicKey, passKey: bytes(32),
  /** The same for every computer: what is about the same thing takes the place of the one before, whichever sends it. */
  topicKey: bytes(32),
  app: z.string(), lang: z.string().transform(noticeLang), names: z.boolean(),
  /** The person asked this computer for a test, at that moment of the server's clock. */
  test: z.object({ id: bytes(16), at: z.int().min(0).max(8.64e15) }).optional(),
})
export type NoticeBox = z.infer<typeof NoticeBox>
const decoder = new TextDecoder('utf-8', { fatal: true })
export const writeNoticeBox = (box: NoticeBox): Uint8Array => new TextEncoder().encode(JSON.stringify(NoticeBox.parse(box)))
/** `server`: the cloud of whoever opens it. Null when anything is missing or wrong. What is not known here is of a newer Companion, and is left out. */
export function readNoticeBox(content: Uint8Array, server: string): NoticeBox | null {
  try { const read = NoticeBox.safeParse(JSON.parse(decoder.decode(content))); return read.success && mayOpen(read.data.app, server) ? read.data : null } catch { return null }
}

// ── What it opens ──────────────────────────────────────────────────────────────────────────

/** What a notice may open in the app. The projects and the missions by their ids in the cloud. It only shows something: it orders nothing, and any page may make one up. */
export const isNoticeAddress = (address: string): boolean =>
  /^(?:mission\/[0-9a-f-]{36}\/[0-9a-f-]{36}|spec\/[0-9a-f-]{36}\/[1-9]\d{0,8}|chain\/[0-9a-f-]{36}\/K[1-9]\d{0,5}|inbox|notices)$/.test(address)
export const noticeAddress = {
  mission: (project: string, mission: string): string => `mission/${project}/${mission}`,
  spec: (project: string, spec: number): string => `spec/${project}/${spec}`,
  /** `chain`: `K1`. */
  chain: (project: string, chain: string): string => `chain/${project}/${chain}`,
  /** What needs the person. */
  inbox: 'inbox',
  /** The settings of the notices. */
  notices: 'notices',
} as const
/** The whole address, as the notice carries it. After `#`, so that whoever serves the page is never told. */
export const noticePage = (app: string, address: string): string => `${app}#open=${address}`
