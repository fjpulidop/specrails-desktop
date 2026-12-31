/**
 * The cloud server over HTTPS: one method per request, and two ways to fail (`ports.ts`). It decides nothing and repeats
 * nothing: whoever asks knows what can be sent twice. An answer goes in only if it is what the server says it answers:
 * part of it is written down next to the keys, or used as the name of something. When the server asks to be left alone
 * (`slow_down`), nothing is sent to it until then, whoever asks: they are told the same, from here.
 */
import { z } from 'zod'
import { CloudRefusal, CloudUnreachable, isToWait, type CloudApi } from '../ports'
import { createRests, restAsked, type Rests } from './rests'

/** Writing and reading pages of changes move megabytes: they are given three times as long. */
const TIMEOUT_MS = 20_000, SLOW_TIMES = 3

const Id = z.guid(), Key = z.base64().min(1), Name = z.string(), Count = z.int().min(0), Time = Count.max(8.64e15), Tag = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
/** The first version of the server says nothing of these: all of its profiles have their first key, and nothing but computers signs in to it. */
const KeyId = z.string().regex(/^[0-9a-f]{32}$/).nullable().default(null), Kind = z.enum(['computer', 'phone']).default('computer')
const Account = z.object({ id: Id, name: Name }), Device = z.object({ id: Id, state: z.enum(['pending', 'approved']) }), Claim = z.object({ id: z.string(), device: Id.nullable(), epoch: Count })
const OrderState = z.enum(['waiting', 'taken', 'answered', 'cancelled'])
/** In the row of a phone, in base64: the server takes no box over 4 KB, nor a pass over 1 KB. One that is not well made is as if nothing was said of them: the list goes in all the same. */
const Notices = z.object({ body: Key.max(5464), pass: z.object({ from: Time, body: Key.max(1368) }).nullable() }).nullable().optional().catch(undefined)
const Answers = {
  token: z.object({ token: z.string().min(1), account: Account, device: Device }),
  me: z.object({ account: Account, device: Device, recovery: z.object({ publicKey: Key }).nullable(), approvers: z.array(z.object({ id: Id, name: Name, publicKey: Key })).optional(), features: z.array(z.string()).optional() }),
  devices: z.object({ devices: z.array(z.object({ id: Id, name: Name, platform: z.string(), kind: Kind, publicKey: Key, state: z.enum(['pending', 'approved', 'revoked']), createdAt: Time, seenAt: Time, notices: Notices })) }),
  removed: z.object({ recovery: z.boolean() }),
  missing: z.object({ missing: z.array(z.object({ profileId: Id, keyVersion: Count, keyId: KeyId, recipientId: Id, kind: z.enum(['device', 'recovery']), publicKey: Key })) }),
  recovery: z.object({ sealedKey: Key, envelopes: z.array(z.object({ profileId: Id, keyVersion: Count, keyId: KeyId, sealedKey: Key })) }),
  keys: z.object({ keyVersion: Count, keyId: KeyId, keyring: Key.nullable(), envelopes: z.array(z.object({ sealedKey: Key, sealedBy: Id })) }),
  toReseal: z.object({ keyVersion: Count, keyId: KeyId, records: z.array(z.object({ id: z.string(), rev: Count, keyVersion: Count, body: z.string() })), after: z.string().nullable(), more: z.boolean() }),
  resealed: z.object({ left: Count }),
  profiles: z.object({ mail: Tag.nullable().optional(), profiles: z.array(z.object({ id: Id, sealedName: Key, format: Count, keyVersion: Count, keyId: KeyId, seq: Count, tag: Tag, role: z.string(), sealedKey: Key.nullable(), sealedBy: Id.nullable() })) }),
  created: z.object({ id: Id }),
  changes: z.object({ seq: Count, tag: Tag.nullable(), past: z.object({ since: Count, tag: Tag }).optional(), more: z.boolean(), format: Count, keyId: KeyId, records: z.array(z.object({ id: z.string(), rev: Count, seq: Count, keyVersion: Count, body: z.string(), claim: z.string().nullable(), device: Id, changedAt: Time })), claims: z.array(Claim) })
    .refine(page => page.more || page.tag !== null),
  sent: z.object({ state: OrderState }), taken: z.object({ taken: z.boolean() }), cancelled: z.object({ cancelled: z.boolean() }),
  pictures: z.object({ waiting: z.array(z.object({ id: z.string().max(100), from: Id, body: z.string().nullable() })).max(1000) }),
  picture: z.object({ body: z.string().nullable() }), pictureAsked: z.object({ expiresAt: Time }), pictureAnswered: z.object({ answered: z.literal(true) }), pictureGone: z.object({ gone: z.literal(true) }),
  orders: z.object({
    waiting: z.array(z.object({ id: Tag, from: Id, body: Key.nullable(), expiresAt: Time })), since: Count, more: z.boolean(),
    sent: z.array(z.object({ id: Tag, to: Id, state: OrderState, reply: Key.nullable(), expiresAt: Time })),
  }),
  written: z.object({ seq: Count, records: z.array(z.object({ id: z.string(), rev: Count })), changedAt: Time }),
}

export interface CloudApiOptions {
  server: () => string
  token: () => string | null
  fetch?: typeof fetch
  timeoutMs?: number
  /** Until when each server is left alone. Whoever asks the same one with several tokens shares it. */
  rests?: Rests
}
interface Request { body?: unknown; slow?: boolean; anonymous?: boolean }

export function createCloudApi({ server, token, fetch: send = globalThis.fetch, timeoutMs = TIMEOUT_MS, rests = createRests(Date.now) }: CloudApiOptions): CloudApi {
  async function exchange(method: string, path: string, { body, slow, anonymous }: Request): Promise<{ status: number; answer: unknown }> {
    const bearer = anonymous ? null : token()
    if (!anonymous && !bearer) throw new CloudRefusal(401, 'signed_out')
    const there = server(), left = rests.left(there)
    if (left) throw new CloudRefusal(429, 'slow_down', { retryInMs: left })
    let status: number, text: string, retryAfter: string | null
    try {
      const answer = await send(`${there.replace(/\/+$/, '')}/v1${path}`, {
        method,
        // The token is for this server only: it is never carried to wherever a redirect points.
        redirect: 'manual',
        signal: AbortSignal.timeout(slow ? timeoutMs * SLOW_TIMES : timeoutMs),
        headers: { Accept: 'application/json', 'User-Agent': 'specrails-desktop', ...(bearer && { Authorization: `Bearer ${bearer}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      status = answer.status
      retryAfter = answer.headers.get('retry-after')
      text = await answer.text()
    } catch (error) {
      // Only its name: the message of a malformed header quotes the header, and the token with it.
      const { name, cause } = error as Error & { cause?: { code?: unknown } }
      throw new CloudUnreachable(typeof cause?.code === 'string' ? cause.code : name)
    }
    if (status === 204) return { status, answer: undefined }
    let answer: unknown
    try { answer = JSON.parse(text) } catch { throw new CloudUnreachable(`HTTP ${status}, not JSON`) }
    const { error, ...details } = (answer !== null && typeof answer === 'object' ? answer : {}) as Record<string, unknown>
    // Its words are single ones: a sentence is a proxy on the way.
    if (status >= 400 && typeof error === 'string' && /^[a-z_]{1,40}$/.test(error)) {
      const refusal = new CloudRefusal(status, error, details)
      if (isToWait(refusal)) rests.leave(there, restAsked(details, retryAfter))
      throw refusal
    }
    return { status, answer }
  }
  const notOurs = (status: number): CloudUnreachable => new CloudUnreachable(`HTTP ${status}, not an answer of Specrails Cloud`)
  async function ask<T>(expected: z.ZodType<T>, method: string, path: string, request: Request = {}): Promise<T> {
    const { status, answer } = await exchange(method, path, request), read = expected.safeParse(answer)
    if (status < 200 || status >= 300 || !read.success) throw notOurs(status)
    return read.data
  }
  /** Something with nothing to answer. Done is only what the server says is done, with its own 204. */
  async function tell(method: string, path: string, body?: unknown): Promise<void> {
    const { status } = await exchange(method, path, { body })
    if (status !== 204) throw notOurs(status)
  }
  const device = (id: string): string => `/devices/${encodeURIComponent(id)}`
  const profile = (id: string): string => `/profiles/${encodeURIComponent(id)}`
  const claim = (profileId: string, id: string): string => `${profile(profileId)}/claims/${encodeURIComponent(id)}`
  const order = (id: string): string => `/orders/${encodeURIComponent(id)}`
  const picture = (id: string): string => `/pictures/${encodeURIComponent(id)}`

  return {
    token: input => ask(Answers.token, 'POST', '/auth/token', { body: input, anonymous: true }),
    me: () => ask(Answers.me, 'GET', '/me'),
    devices: async () => (await ask(Answers.devices, 'GET', '/devices')).devices,
    renameDevice: (id, name) => tell('PATCH', device(id), { name }),
    approveDevice: id => tell('POST', `${device(id)}/approve`),
    removeDevice: id => ask(Answers.removed, 'DELETE', device(id)),
    missingEnvelopes: async mine => (await ask(Answers.missing, 'GET', `/envelopes/missing${mine ? '?mine=1' : ''}`)).missing,
    putEnvelopes: envelopes => tell('PUT', '/envelopes', { envelopes }),
    putRecovery: input => tell('PUT', '/recovery', input),
    useRecovery: proof => ask(Answers.recovery, 'POST', '/recovery/use', { body: { proof } }),
    profiles: async heard => { const { mail, profiles } = await ask(Answers.profiles, 'GET', '/profiles'); heard?.(mail); return profiles },
    createProfile: async input => { await ask(Answers.created, 'POST', '/profiles', { body: input }) },
    updateProfile: (id, input) => tell('PATCH', profile(id), input),
    deleteProfile: id => tell('DELETE', profile(id)),
    deleteAccount: () => tell('DELETE', '/account'),
    profileKeys: id => ask(Answers.keys, 'GET', `${profile(id)}/keys`),
    changeKeys: input => ask(Answers.removed, 'POST', '/keys', { body: input, slow: true }),
    toReseal: (profileId, after) => ask(Answers.toReseal, 'GET', `${profile(profileId)}/reseal${after ? `?after=${encodeURIComponent(after)}` : ''}`, { slow: true }),
    reseal: (profileId, input) => ask(Answers.resealed, 'POST', `${profile(profileId)}/reseal`, { body: input, slow: true }),
    changes: (profileId, since, tag, past) => ask(Answers.changes, 'GET', `${profile(profileId)}/changes?since=${since}${past ? `&past=${past.since}&tag=${encodeURIComponent(past.tag)}` : tag ? `&tag=${encodeURIComponent(tag)}` : ''}`, { slow: true }),
    write: (profileId, batch) => ask(Answers.written, 'POST', `${profile(profileId)}/changes`, { body: batch, slow: true }),
    async claim(profileId, id) {
      try { return await ask(Claim, 'GET', claim(profileId, id)) }
      catch (error) { if (error instanceof CloudRefusal && error.status === 404 && error.code === 'not_found') return null; throw error }
    },
    acquire: (profileId, id) => ask(Claim, 'POST', `${claim(profileId, id)}/acquire`),
    takeover: (profileId, id, epoch, past) => ask(Claim, 'POST', `${claim(profileId, id)}/takeover`, { body: { epoch, past } }),
    release: (profileId, id, epoch, past) => ask(Claim, 'POST', `${claim(profileId, id)}/release`, { body: { epoch, past } }),
    sendOrder: input => ask(Answers.sent, 'POST', '/orders', { body: input }),
    orders: (since, after) => ask(Answers.orders, 'GET', `/orders?since=${since}${after === undefined ? '' : `&after=${after}`}`, { slow: true }),
    takeOrder: async id => (await ask(Answers.taken, 'POST', `${order(id)}/take`)).taken,
    answerOrder: (id, body, final) => tell('PUT', `${order(id)}/reply`, { body, final }),
    cancelOrder: async id => (await ask(Answers.cancelled, 'DELETE', order(id))).cancelled,
    askPictures: async input => { await ask(Answers.pictureAsked, 'POST', '/pictures', { body: input }) },
    pictures: () => ask(Answers.pictures, 'GET', '/pictures'),
    picture: async id => (await ask(Answers.picture, 'GET', picture(id), { slow: true })).body,
    answerPicture: async (id, body) => { await ask(Answers.pictureAnswered, 'PUT', `${picture(id)}/reply`, { body: { body }, slow: true }) },
    dropPicture: async id => { await ask(Answers.pictureGone, 'DELETE', picture(id)) },
  }
}
