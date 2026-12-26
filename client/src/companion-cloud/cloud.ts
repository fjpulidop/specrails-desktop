/**
 * The cloud server, as a phone asks it. Everything that leaves this page goes through `send`, which only knows
 * the requests of `LEAVES`: whatever is built on top, nothing else gets out. An answer goes in only if it has the
 * shape of one, and no longer than one can be. While the server asks to be left alone (`slow_down`), nothing is sent to it: whoever
 * asks is told the same, from here.
 *
 * Only a look reads (`GET`), so a look can be left halfway: what it was reading is cut. What is being sent never is.
 */
import { z } from 'zod'
import { CloudRefusal, CloudUnreachable, isToWait, type Past } from '../../../server/modules/cloud-profiles/ports'
import { createRests, restAsked } from '../../../server/modules/cloud-profiles/runtime/rests'

const TIMEOUT_MS = 20_000, SLOW_TIMES = 3
/** Of the longest answer: a page of records is 5 MB, and one record may be 2 MB alone. */
const LONGEST_BYTES = 32 * 1024 * 1024

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
/** What a phone says to the server: it reads, asks computers for things in sealed orders, leaves how it is to be told something, and leaves. `self`: only of itself. */
const LEAVES: ReadonlyArray<{ method: string; path: RegExp; self?: true }> = [
  { method: 'POST', path: /^\/auth\/token$/ },
  { method: 'GET', path: /^\/(?:me|devices|profiles)$/ },
  { method: 'GET', path: new RegExp(`^/profiles/${ID}/changes\\?since=\\d{1,16}(?:&past=\\d{1,16})?(?:&tag=[A-Za-z0-9_-]{1,64})?$`) },
  { method: 'POST', path: /^\/orders$/ },
  { method: 'GET', path: /^\/orders\?since=\d{1,16}(?:&after=\d{1,16})?$/ },
  { method: 'DELETE', path: new RegExp(`^/orders/${ID}$`) },
  { method: 'POST', path: /^\/pictures$/ },
  { method: 'GET', path: new RegExp(`^/pictures/${ID}$`) },
  { method: 'DELETE', path: new RegExp(`^/pictures/${ID}$`) },
  { method: 'POST', path: /^\/notices$/ },
  { method: 'DELETE', path: /^\/notices$/ },
  { method: 'DELETE', path: new RegExp(`^/devices/(${ID})$`), self: true },
]

const Id = z.guid(), Key = z.base64().min(1).max(4096), Name = z.string().max(1000), Count = z.int().min(0), Time = Count.max(8.64e15), Tag = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
/** Which key it is. Absent on a server from before keys changed. */
const KeyId = z.string().regex(/^[0-9a-f]{32}$/).nullish()
const OrderState = z.enum(['waiting', 'taken', 'answered', 'cancelled'])
/**
 * In the row of this phone: when it left its boxes, and for which computers. Null: the server has none. Undefined: it says nothing of them, or
 * nothing that is well made, and that spoils nothing of the list.
 */
const Notices = z.object({ changedAt: Time, to: z.array(Id).max(100) }).nullable().optional().catch(undefined)
const State = z.enum(['pending', 'approved']), Account = z.object({ id: Id, name: Name })
const Answers = {
  token: z.object({ token: z.string().min(1).max(4096), account: Account, device: z.object({ id: Id, state: State }) }),
  me: z.object({ account: Account, device: z.object({ id: Id, state: State }), approvers: z.array(z.object({ id: Id, name: Name, publicKey: Key })).max(100).optional(), features: z.array(Name).max(100).optional() }),
  devices: z.object({ devices: z.array(z.object({ id: Id, name: Name, platform: Name, publicKey: Key, state: z.enum(['pending', 'approved', 'revoked']), seenAt: Time, kind: z.enum(['computer', 'phone']).optional(), notices: Notices })).max(1000) }),
  profiles: z.object({ profiles: z.array(z.object({ id: Id, sealedName: z.base64().min(1).max(100_000), format: Count, keyVersion: Count, keyId: KeyId, seq: Count, tag: Tag, sealedKey: Key.nullable(), sealedBy: Id.nullable() })).max(1000) }),
  changes: z.object({
    seq: Count, tag: Tag.nullable(), past: z.object({ since: Count, tag: Tag }).optional(), more: z.boolean(), keyId: KeyId,
    records: z.array(z.object({ id: z.string().max(100), rev: Count, seq: Count, keyVersion: Count, body: z.string(), changedAt: Time })),
    claims: z.array(z.object({ id: z.string().max(100), device: Id.nullable() })),
  }).refine(page => page.more ? page.past : page.tag !== null),
  pictureSent: z.object({ expiresAt: Time }), picture: z.object({ body: z.base64().nullable() }), pictureGone: z.object({ gone: z.literal(true) }),
  sent: z.object({ state: OrderState }), cancelled: z.object({ cancelled: z.boolean() }),
  /** What came for this phone is left out: nobody asks it for anything. */
  orders: z.object({ sent: z.array(z.object({ id: z.string().max(100), to: Id, state: OrderState, reply: z.base64().max(200_000).nullable() })).max(1000), since: Time, more: z.boolean() }),
  /** `kept`: the computers that have their box now. */
  notices: z.object({ changedAt: Time.nullable(), kept: z.array(Id).max(100) }),
}
export type Listed = z.infer<typeof Answers.devices>['devices'][number]
export type ListedProfile = z.infer<typeof Answers.profiles>['profiles'][number]
export type Page = z.infer<typeof Answers.changes>
/** What the mailbox says of an order that left from here. */
export type HeardOrder = z.infer<typeof Answers.orders>['sent'][number]

async function textOf(answer: Response): Promise<string> {
  const reader = answer.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  for (let length = 0; ;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    length += value.length
    if (length > LONGEST_BYTES) { await reader.cancel(); throw new CloudUnreachable('an answer that does not end') }
    text += decoder.decode(value, { stream: true })
  }
}

export interface Credentials { token: string; device: string }
export function createCloud({ server, fetch: ask = globalThis.fetch.bind(globalThis), timeoutMs = TIMEOUT_MS, now = Date.now }: { server: string; fetch?: typeof fetch; timeoutMs?: number; now?: () => number }) {
  const base = `${server.replace(/\/+$/, '')}/v1`, rests = createRests(now), reads = new Set<AbortController>()
  let isLeft = false

  async function send<T>(expected: z.ZodType<T>, method: string, path: string, { who, body, slow }: { who?: Credentials; body?: unknown; slow?: true } = {}): Promise<T> {
    const allowed = LEAVES.find(leaves => leaves.method === method && leaves.path.test(path))
    if (!allowed || (allowed.self && allowed.path.exec(path)![1] !== who?.device)) throw new Error('Nothing like that leaves this page')
    const left = rests.left(base)
    if (left) throw new CloudRefusal(429, 'slow_down', { retryInMs: left })
    const isRead = method === 'GET'
    if (isRead && isLeft) throw new CloudUnreachable('left halfway')
    const stops = new AbortController(), timer = setTimeout(() => stops.abort(new DOMException('', 'TimeoutError')), slow ? timeoutMs * SLOW_TIMES : timeoutMs)
    if (isRead) reads.add(stops)
    let status: number, text: string, retryAfter: string | null
    try {
      const answer = await ask(base + path, {
        method, mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        // The token is for this server only: it is never carried to wherever a redirect points.
        redirect: 'error',
        signal: stops.signal,
        headers: { ...(who && { Authorization: `Bearer ${who.token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      status = answer.status; retryAfter = answer.headers.get('Retry-After')
      text = await textOf(answer)
    } catch (error) {
      if (error instanceof CloudUnreachable) throw error
      // Only its name: the message of a malformed header quotes the header, and the token with it.
      throw new CloudUnreachable((error as Error)?.name)
    } finally { clearTimeout(timer); reads.delete(stops) }
    let answer: unknown
    try { answer = JSON.parse(text) } catch { throw new CloudUnreachable(`HTTP ${status}, not JSON`) }
    const refusal = (answer as { error?: unknown } | null)?.error
    // Its words are single ones: a sentence is a proxy on the way.
    if (status >= 400 && typeof refusal === 'string' && /^[a-z_]{1,40}$/.test(refusal)) {
      const no = new CloudRefusal(status, refusal)
      if (isToWait(no)) rests.leave(base, restAsked(answer as Record<string, unknown>, retryAfter))
      throw no
    }
    const read = expected.safeParse(answer)
    if (status < 200 || status >= 300 || !read.success) throw new CloudUnreachable(`HTTP ${status}, not an answer of Specrails Cloud`)
    return read.data
  }

  return {
    server,
    /** For how long it still asks to be left alone, in ms. */
    rest: (): number => rests.left(base),
    /** Nobody waits any more for what is being read: it ends at once, and nothing else is read until `goOn`. */
    leaveOff(): void { isLeft = true; for (const stops of reads) stops.abort() },
    goOn(): void { isLeft = false },
    isLeft: (): boolean => isLeft,
    /** Where the browser goes to sign in. */
    signInAddress: (query: { redirectUri: string; state: string; challenge: string }): string =>
      `${base}/auth/authorize?${new URLSearchParams({ redirect_uri: query.redirectUri, state: query.state, code_challenge: query.challenge })}`,
    token: (body: { code: string; codeVerifier: string; redirectUri: string; device: { name: string; platform: string; publicKey: string } }) => send(Answers.token, 'POST', '/auth/token', { body }),
    me: (who: Credentials) => send(Answers.me, 'GET', '/me', { who }),
    devices: async (who: Credentials) => (await send(Answers.devices, 'GET', '/devices', { who })).devices,
    profiles: async (who: Credentials) => (await send(Answers.profiles, 'GET', '/profiles', { who })).profiles,
    /** What came after `since`. `past`: where the profile was when that was read; the server refuses it (`rewound`) if it is no longer there. */
    changes: (who: Credentials, profile: string, since: number, past: Past | null) =>
      send(Answers.changes, 'GET', `/profiles/${profile}/changes?since=${since}${past ? `${past.since === since ? '' : `&past=${past.since}`}&tag=${past.tag}` : ''}`, { who, slow: true }),
    /** The same one, with the same bytes, as many times as it takes. */
    sendOrder: async (who: Credentials, order: { id: string; to: string; urgent: boolean; body: string; expiresInMs: number }) => (await send(Answers.sent, 'POST', '/orders', { who, body: order })).state,
    /** What became of the ones that left from here. `after`: where the page before ended. */
    orders: (who: Credentials, since: number, after?: number) => send(Answers.orders, 'GET', `/orders?since=${since}${after === undefined ? '' : `&after=${after}`}`, { who }),
    /** False: a computer had already taken it. */
    cancelOrder: async (who: Credentials, id: string): Promise<boolean> => (await send(Answers.cancelled, 'DELETE', `/orders/${id}`, { who })).cancelled,
    /** Something for a computer that this phone compared, sealed: what it is asked for, or a picture that a message will name. It is not kept there. */
    sendPicture: async (who: Credentials, picture: { id: string; to: string; body: string; expiresInMs: number }): Promise<void> => { await send(Answers.pictureSent, 'POST', '/pictures', { who, body: picture, slow: true }) },
    /** What that computer answered. Null: nothing yet. */
    picture: async (who: Credentials, id: string): Promise<string | null> => (await send(Answers.picture, 'GET', `/pictures/${id}`, { who, slow: true })).body,
    dropPicture: async (who: Credentials, id: string): Promise<void> => { await send(Answers.pictureGone, 'DELETE', `/pictures/${id}`, { who }) },
    /** How each computer may tell this phone something, and the passes to do it with: they take the place of all that there was. */
    leaveNotices: (who: Credentials, notices: { boxes: Array<{ to: string; body: string }>; passes: Array<{ from: number; body: string }> }) => send(Answers.notices, 'POST', '/notices', { who, body: notices }),
    /** No computer may any more. */
    forgetNotices: async (who: Credentials): Promise<void> => { await send(Answers.notices, 'DELETE', '/notices', { who }) },
    /** This phone leaves the account. */
    leave: async (who: Credentials): Promise<void> => { await send(z.unknown(), 'DELETE', `/devices/${who.device}`, { who }) },
  }
}
export type Cloud = ReturnType<typeof createCloud>
