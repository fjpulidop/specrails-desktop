/**
 * The cloud server in memory, for tests: the same rules, refusals and answers as the real one (specrails-cloud, `src/`),
 * reached through `fetch`. It can also fail like a network and lie like a dishonest host: everything it holds is in `data`.
 * So `structuredClone(cloud.data)` is a backup, and `Object.assign(cloud.data, structuredClone(copy))` puts it back.
 */
import { createHash, randomBytes, randomUUID } from 'crypto'
import { z } from 'zod'
import { CloudRefusal as Refusal, type WireClaim } from '../ports'
import { createFakeNotices, type FakeNotices } from './fake-notices'
import { orderRoutes, type FakeOrder } from './fake-orders'
import { pictureRoutes, type FakePicture } from './fake-pictures'

export const FAKE_LIMITS = {
  recordBytes: 2 * 1024 * 1024, batchRecords: 100, batchBytes: 6 * 1024 * 1024, pageBytes: 4 * 1024 * 1024, pageRecords: 500,
  profileBytes: 50 * 1024 * 1024, profileRecords: 20_000, profileClaims: 20_000, history: 100_000, profiles: 20, devices: 20, phones: 5, pendingDevices: 5, keyringBytes: 64 * 1024, resealBytes: 64,
}
const CODE_MS = 60_000, PENDING_MS = 24 * 3_600_000, SEEN_EVERY_MS = 60_000, BATCH_MS = 60 * 24 * 3_600_000, MAX_FAILED_PROOFS = 5, FORMAT_WITH_KEYS = 2
/** Where the web app is received back: whatever signs in from there is a phone. */
export const WEB_APP = 'https://companion.specrails.dev/'
/** What the server that comes after the first one says that it can do. */
export const ALL_FEATURES = ['orders', 'keys', 'phones', 'account', 'notices']

type DeviceKind = 'computer' | 'phone'
interface FakeDevice { id: string; accountId: string; name: string; platform: string; kind: DeviceKind; publicKey: string; token: string | null; state: 'pending' | 'approved' | 'revoked'; used: boolean; failedProofs: number; createdAt: number; seenAt: number; /** Another one each time there is something for it in its mailbox. */ mail?: string }
interface FakeRecord { id: string; rev: number; seq: number; keyVersion: number; body: string; bytes: number; claim: string | null; device: string; changedAt: number }
interface FakeEnvelope { keyVersion: number; senderId: string; sealedKey: string }
interface FakeClaim extends WireClaim { seq: number }
interface Written { seq: number; records: Array<{ id: string; rev: number }>; changedAt: number }
interface FakeProfile {
  id: string; accountId: string; sealedName: string; format: number; keyVersion: number; keyId: string | null; keyring: string | null; seq: number; tag: string; bytes: number; createdAt: number
  /** The tag of each number it has been at. */
  history: Map<number, string>
  /** By recipient: a device, or the account for its recovery key. One from each sender, in the order they came. */
  envelopes: Map<string, FakeEnvelope[]>
  records: Map<string, FakeRecord>
  claims: Map<string, FakeClaim>
  batches: Map<string, { answer: Written; at: number }>
}
interface FakeData {
  accounts: Map<string, { id: string; person: string; name: string }>
  codes: Map<string, { accountId: string; challenge: string; redirectUri: string; expiresAt: number }>
  devices: Map<string, FakeDevice>
  /** By account. */
  recovery: Map<string, { publicKey: string; sealedKey: string; proof: string; deviceId: string }>
  profiles: Map<string, FakeProfile>
  orders: Map<string, FakeOrder>
  pictures: Map<string, FakePicture>
  /** By phone. */
  notices: Map<string, FakeNotices>
}

const digest = (text: string): string => createHash('sha256').update(text).digest('base64url')
const size = (base64: string): number => Buffer.from(base64, 'base64').length
const newTag = (): string => randomBytes(8).toString('hex')
/** What the real one does not put in order comes by its ids, which say nothing of what was first. */
const byIds = <T extends { profileId: string; recipientId?: string }>(items: T[]): T[] => { const key = (item: T): string => `${item.profileId} ${item.recipientId ?? ''}`; return items.sort((a, b) => key(a) < key(b) ? -1 : 1) }
const shown = ({ id, device, epoch }: WireClaim): WireClaim => ({ id, device, epoch })

const binary = (min: number, max: number) => z.base64().refine(text => size(text) >= min && size(text) <= max)
const Uuid = z.guid().toLowerCase(), OpaqueId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), Challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const PublicKey = binary(32, 256), SealedKey = binary(32, 1024), DeviceName = z.string().trim().min(1).max(100), Epoch = z.int().min(1)
const isLoopback = (text: string): boolean => { try { const url = new URL(text); return ['127.0.0.1', '[::1]'].includes(url.hostname) && text === `http://${url.host}/api/cloud/callback` } catch { return false } }
const Authorize = z.object({ redirect_uri: z.string().max(255), state: z.string().min(16).max(200), code_challenge: Challenge })
/** What a phone may ask. Anything else is refused to it. */
const PHONE_MAY: ReadonlyArray<[method: string, path: RegExp]> = [
  ['GET', /^\/(?:me|devices|profiles\/?|orders|profiles\/[^/]+\/changes|profiles\/[^/]+\/claims\/[^/]+)$/], ['POST', /^\/orders$/], ['DELETE', /^\/orders\/[^/]+$/],
]
/** And this, since it carries notices. */
const NOTICES = /^\/notices$/
const Token = z.object({ code: Challenge, codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/), redirectUri: z.string().max(255), device: z.object({ name: DeviceName, platform: z.string().trim().min(1).max(32), publicKey: PublicKey }) })
const Tag = z.string().regex(/^[0-9a-f]{16}$/), Past = z.object({ since: z.int().min(0), tag: Tag }).optional()
const KeyId = z.string().regex(/^[0-9a-f]{32}$/), Key = KeyId.nullable().default(null), KeyVersion = z.int().min(1).max(2 ** 31 - 1)
const distinct = (items: string[]): boolean => new Set(items).size === items.length
const Turn = z.object({ epoch: Epoch, past: Past }), Since = z.object({ since: z.coerce.number().int().min(0).default(0), past: z.coerce.number().int().min(0).optional(), tag: Tag.optional() })
  .refine(({ since, past = since }) => past >= since)

type Level = 'anyone' | 'signed in' | 'approved'
interface Asked { device: FakeDevice; body: unknown; params: string[]; query: URLSearchParams }
type Route = [method: string, path: RegExp, level: Level, bodyLimit: number, answer: (asked: Asked) => { status?: number; json?: unknown }]

export type FakeCloud = ReturnType<typeof startFakeCloud>
/** `features`: what it says it knows how to do. None: the first version, which does nothing of what came later. */
export function startFakeCloud(options: { limits?: Partial<typeof FAKE_LIMITS>; features?: string[] } = {}) {
  const limits = { ...FAKE_LIMITS, ...options.limits }, recipients = limits.devices + limits.phones + limits.pendingDevices + 1
  const knows = (feature: string): boolean => cloud.features?.includes(feature) ?? false
  const data: FakeData = { accounts: new Map(), codes: new Map(), devices: new Map(), recovery: new Map(), profiles: new Map(), orders: new Map(), pictures: new Map(), notices: new Map() }
  const failures: Array<{ when: 'before' | 'after' | 'broken' | 'slow'; path?: RegExp; retryInMs: number }> = []
  let ahead = 0, last = 0
  // Never the same twice, so that what was created first is always listed first.
  const now = (): number => last = Math.max(last + 1, Date.now() + ahead)

  function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
    const result = schema.safeParse(value)
    if (result.success) return result.data
    throw new Refusal(400, 'invalid_request', { issues: result.error.issues.slice(0, 5).map(issue => ({ path: issue.path.join('.'), message: issue.message })) })
  }
  /** All of it or nothing, as in the database. */
  function transaction<T>(work: () => T): T {
    const before = structuredClone(data)
    try { return work() } catch (error) { Object.assign(data, before); throw error }
  }

  const devicesOf = (accountId: string): FakeDevice[] => [...data.devices.values()].filter(device => device.accountId === accountId).sort((a, b) => a.createdAt - b.createdAt)
  const profilesOf = (accountId: string): FakeProfile[] => [...data.profiles.values()].filter(profile => profile.accountId === accountId).sort((a, b) => a.createdAt - b.createdAt)
  const expired = (device: FakeDevice): boolean => device.state === 'pending' && device.createdAt < now() - PENDING_MS
  const envelopesFor = (profile: FakeProfile, recipientId: string): FakeEnvelope[] => (profile.envelopes.get(recipientId) ?? []).filter(({ keyVersion }) => keyVersion === profile.keyVersion)
  const putIn = (profile: FakeProfile, recipientId: string, senderId: string, sealedKey: string): void => { profile.envelopes.set(recipientId, [...envelopesFor(profile, recipientId), { keyVersion: profile.keyVersion, senderId, sealedKey }]) }
  const forgetEnvelopes = (recipientId: string): void => { for (const profile of data.profiles.values()) profile.envelopes.delete(recipientId) }
  /** `mine`: the ones that this device has not given it to. Without it, the ones that nobody has. A phone is given nothing of version 1. */
  function missing(accountId: string, mine?: string): Array<{ profileId: string; keyVersion: number; keyId?: string | null; recipientId: string; kind: 'device' | 'recovery'; publicKey: string }> {
    const recovery = data.recovery.get(accountId)
    const wanted = [
      ...devicesOf(accountId).filter(device => device.state === 'approved').map(device => ({ recipientId: device.id, kind: 'device' as const, publicKey: device.publicKey, phone: device.kind === 'phone' })),
      ...(recovery ? [{ recipientId: accountId, kind: 'recovery' as const, publicKey: recovery.publicKey, phone: false }] : []),
    ]
    const has = (profile: FakeProfile, recipientId: string): boolean => envelopesFor(profile, recipientId).some(({ senderId }) => mine === undefined || senderId === mine)
    return byIds(profilesOf(accountId).flatMap(profile => wanted.filter(({ recipientId, phone }) => (profile.keyVersion > 1 || !phone) && !has(profile, recipientId)).map(({ phone: _, ...recipient }) => ({ profileId: profile.id, keyVersion: profile.keyVersion, ...(knows('keys') && { keyId: profile.keyId }), ...recipient }))))
  }
  /** Its keys, its orders and its notices go with it; the name stays. */
  function removeDevice(accountId: string, id: string): 'pending' | 'in' {
    const target = data.devices.get(id)
    if (!target || target.accountId !== accountId) throw new Refusal(404, 'not_found')
    if (target.state === 'pending') { data.devices.delete(id); return 'pending' }
    Object.assign(target, { state: 'revoked', token: null })
    forgetEnvelopes(id)
    for (const [key, order] of data.orders) if (order.from === id || order.to === id) data.orders.delete(key)
    notices.forget(id)
    return 'in'
  }
  /** Whether somebody who can give it to others still holds the key of every profile: a phone cannot. */
  function stillReadable(accountId: string): void {
    const readers = [...devicesOf(accountId).filter(other => other.state === 'approved' && other.kind === 'computer').map(other => other.id), ...(data.recovery.has(accountId) ? [accountId] : [])]
    const lost = profilesOf(accountId).filter(profile => !readers.some(reader => envelopesFor(profile, reader).length))
    if (lost.length) throw new Refusal(409, 'only_key', { profiles: lost.map(profile => profile.id) })
  }
  /** What is sealed with another key would be read by whoever was removed, or by nobody. */
  function sameKey(profile: FakeProfile, keyId: string | null): void {
    if (knows('keys') && keyId !== profile.keyId) throw new Refusal(409, 'key_changed', { keyVersion: profile.keyVersion, keyId: profile.keyId })
  }
  function profileOf({ device, params }: Asked): FakeProfile {
    const profile = data.profiles.get(parse(Uuid, params[0]))
    if (!profile || profile.accountId !== device.accountId) throw new Refusal(404, 'not_found')
    return profile
  }

  /** With nothing to protect and nobody to ask, the first computer is trusted. One that never used its token does not count: it may not have received it. */
  function startsEmpty(accountId: string): boolean {
    if (data.recovery.has(accountId) || profilesOf(accountId).length) return false
    const computers = (): FakeDevice[] => devicesOf(accountId).filter(device => device.kind === 'computer' && device.state === 'approved')
    for (const device of computers()) if (!device.used) data.devices.delete(device.id)
    return !computers().length
  }

  /** The only way a profile moves on: `changes` numbers more, of which it gives the first, and a tag that no other past of it has. */
  function advance(profile: FakeProfile, changes = 1): number {
    const first = profile.seq + 1
    profile.seq += changes
    profile.history.set(profile.seq, profile.tag = newTag())
    return first
  }

  /** It went back to a copy: what whoever asks remembers no longer matches. */
  function stillThere(profile: FakeProfile, past: { since: number; tag?: string } | undefined): void {
    if (!past) return
    const { since, tag } = past, another = since > 0 && tag !== undefined && since >= profile.seq - limits.history && profile.history.get(since) !== tag
    if (since > profile.seq || another) throw new Refusal(409, 'rewound', { seq: profile.seq })
  }

  function changeClaim(asked: Asked, past: z.output<typeof Past>, decide: (claim: FakeClaim | undefined) => { device: string | null; epoch: number } | null): { json: WireClaim } {
    const id = parse(OpaqueId, asked.params[1]), profile = profileOf(asked), claim = profile.claims.get(id)
    const next = decide(claim)
    if (!next) return { json: shown(claim!) }
    stillThere(profile, past)
    if (!claim && profile.claims.size >= limits.profileClaims) throw new Refusal(413, 'profile_full')
    profile.claims.set(id, { id, ...next, seq: advance(profile) })
    return { json: shown({ id, ...next }) }
  }

  /** The first version has no such address. */
  const NOT_THERE = Symbol('not there')
  const ifKnown = (feature: string): void => { if (!knows(feature)) throw NOT_THERE }

  const notices = createFakeNotices({ data, now, parse, known: () => ifKnown('notices') })
  /** Left out, the server says nothing of them: null is that there is none. */
  function noticesTo(own: FakeDevice, id: string): { notices?: object | null } { const row = notices.rowOf(own, id); return row === undefined ? {} : { notices: row } }

  const KB = 1024
  const routes: Route[] = [
    ['POST', /^\/auth\/token$/, 'anyone', 10 * KB, ({ body }) => {
      const { code, codeVerifier, redirectUri, device } = parse(Token, body), login = data.codes.get(code)
      // Asking spends it, also with a wrong secret.
      data.codes.delete(code)
      if (!login || login.expiresAt < now() || login.redirectUri !== redirectUri || digest(codeVerifier) !== login.challenge) throw new Refusal(400, 'invalid_code')
      return transaction(() => {
        // From where it signed in, never from what it says that it is.
        const account = data.accounts.get(login.accountId)!, kind: DeviceKind = isLoopback(login.redirectUri) ? 'computer' : 'phone'
        const state = kind === 'computer' && startsEmpty(account.id) ? 'approved' as const : 'pending' as const
        // Without computers there was nobody to answer for the phones that are left.
        if (state === 'approved') for (const other of devicesOf(account.id)) if (other.kind === 'phone') data.devices.delete(other.id)
        const known = devicesOf(account.id).filter(other => other.kind === kind).reverse()
        if (known.filter(other => other.state === 'approved').length >= (kind === 'phone' ? limits.phones : limits.devices)) throw new Refusal(409, 'too_many_devices')
        for (const [index, other] of known.filter(other => other.state === 'pending').entries()) if (expired(other) || index >= limits.pendingDevices - 1) data.devices.delete(other.id)
        const id = randomUUID(), token = `srcloud_${randomBytes(32).toString('base64url')}`, at = now()
        data.devices.set(id, { id, accountId: account.id, ...device, kind, token, state, used: false, failedProofs: 0, createdAt: at, seenAt: at })
        return { status: 201, json: { token, account: { id: account.id, name: account.name }, device: { id, state, ...(knows('phones') && { kind }) } } }
      })
    }],

    ['GET', /^\/me$/, 'signed in', 0, ({ device }) => {
      const recovery = data.recovery.get(device.accountId)
      return { json: {
        account: { id: device.accountId, name: data.accounts.get(device.accountId)!.name }, device: { id: device.id, state: device.state, ...(knows('phones') && { kind: device.kind }) },
        recovery: recovery ? { publicKey: recovery.publicKey } : null,
        ...(cloud.features && { features: cloud.features }),
        ...(device.state === 'pending' && { approvers: devicesOf(device.accountId).filter(other => other.state === 'approved' && other.kind === 'computer').map(({ id, name, publicKey }) => ({ id, name, publicKey })) }),
      } }
    }],
    ['DELETE', /^\/account$/, 'approved', 0, ({ device: { accountId } }) => {
      ifKnown('account')
      data.accounts.delete(accountId); data.recovery.delete(accountId)
      for (const things of [data.codes, data.devices, data.profiles] as Array<Map<string, { accountId: string }>>) for (const [id, thing] of things) if (thing.accountId === accountId) things.delete(id)
      for (const [key, order] of data.orders) if (!data.devices.has(order.from) || !data.devices.has(order.to)) data.orders.delete(key)
      for (const id of data.notices.keys()) if (!data.devices.has(id)) data.notices.delete(id)
      return {}
    }],
    ['DELETE', /^\/devices\/([^/]+)$/, 'signed in', 0, ({ device: own, params }) => {
      const id = parse(Uuid, params[0])
      if (id !== own.id && own.state !== 'approved') throw new Refusal(403, 'device_pending')
      return transaction(() => {
        if (removeDevice(own.accountId, id) === 'in') {
          // Whoever has the removed computer may know the code it set.
          if (id !== own.id && data.recovery.get(own.accountId)?.deviceId === id) { data.recovery.delete(own.accountId); forgetEnvelopes(own.accountId) }
          stillReadable(own.accountId)
        }
        return { json: { recovery: data.recovery.has(own.accountId) } }
      })
    }],
    ['POST', /^\/recovery\/use$/, 'signed in', 10 * KB, ({ device, body }) => {
      const { proof } = parse(z.object({ proof: binary(32, 32) }), body), recovery = data.recovery.get(device.accountId)
      if (!recovery) throw new Refusal(409, 'no_recovery')
      if (proof !== recovery.proof) {
        if (++device.failedProofs >= MAX_FAILED_PROOFS && device.state === 'pending') data.devices.delete(device.id)
        throw new Refusal(403, 'wrong_recovery_code')
      }
      if (device.state === 'pending') Object.assign(device, { state: 'approved', failedProofs: 0 })
      return { json: { sealedKey: recovery.sealedKey, envelopes: byIds(profilesOf(device.accountId).flatMap(profile => envelopesFor(profile, device.accountId).map(({ keyVersion, sealedKey }) => ({ profileId: profile.id, keyVersion, ...(knows('keys') && { keyId: profile.keyId }), sealedKey })))) } }
    }],

    ['GET', /^\/devices$/, 'approved', 0, ({ device }) => ({ json: { devices: devicesOf(device.accountId).filter(known => !expired(known)).map(({ id, name, platform, kind, publicKey, state, createdAt, seenAt }) => ({ id, name, platform, ...(knows('phones') && { kind }), publicKey, state, createdAt, seenAt, ...(knows('notices') && noticesTo(device, id)) })) } })],
    ['PATCH', /^\/devices\/([^/]+)$/, 'approved', 10 * KB, ({ device, params, body }) => {
      const { name } = parse(z.object({ name: DeviceName }), body), target = data.devices.get(parse(Uuid, params[0]))
      if (!target || target.accountId !== device.accountId) throw new Refusal(404, 'not_found')
      target.name = name
      return {}
    }],
    ['POST', /^\/devices\/([^/]+)\/approve$/, 'approved', 0, ({ device, params }) => {
      const target = data.devices.get(parse(Uuid, params[0]))
      if (!target || target.accountId !== device.accountId || target.state === 'revoked' || expired(target)) throw new Refusal(404, 'not_found')
      if (target.state === 'pending' && target.kind === 'phone' && devicesOf(device.accountId).filter(other => other.kind === 'phone' && other.state === 'approved').length >= limits.phones) throw new Refusal(409, 'too_many_devices')
      target.state = 'approved'
      return {}
    }],
    ['GET', /^\/envelopes\/missing$/, 'approved', 0, ({ device, query }) => {
      const { mine } = parse(z.object({ mine: z.literal('1').optional() }), Object.fromEntries(query))
      return { json: { missing: missing(device.accountId, knows('keys') && mine ? device.id : undefined) } }
    }],
    ['PUT', /^\/envelopes$/, 'approved', KB * KB, ({ device, body }) => {
      const { envelopes } = parse(z.object({ envelopes: z.array(z.object({ profileId: Uuid, recipientId: Uuid, keyVersion: Epoch, keyId: Key, sealedKey: SealedKey })).min(1).max(limits.profiles * recipients) }), body)
      for (const { profileId, recipientId, keyVersion, keyId, sealedKey } of envelopes) {
        // One from each sender, and the first of each stays. The first version kept only one for each recipient.
        if (missing(device.accountId, knows('keys') ? device.id : undefined).some(gap => gap.profileId === profileId && gap.recipientId === recipientId && gap.keyVersion === keyVersion && (gap.keyId === undefined || gap.keyId === keyId))) putIn(data.profiles.get(profileId)!, recipientId, device.id, sealedKey)
      }
      return {}
    }],
    ['PUT', /^\/recovery$/, 'approved', 100 * KB, ({ device, body }) => {
      const input = parse(z.object({ publicKey: PublicKey, sealedKey: SealedKey, proof: binary(32, 32), envelopes: z.array(z.object({ profileId: Uuid, keyId: Key, sealedKey: SealedKey })).max(limits.profiles) }), body)
      const sealed = new Map(input.envelopes.map(envelope => [envelope.profileId, envelope])), profiles = profilesOf(device.accountId)
      const left = profiles.filter(profile => !sealed.has(profile.id)).map(profile => profile.id)
      if (left.length) throw new Refusal(409, 'envelopes_missing', { profiles: left })
      const changed = knows('keys') ? profiles.filter(profile => sealed.get(profile.id)!.keyId !== profile.keyId) : []
      if (changed.length) throw new Refusal(409, 'key_changed', { profiles: changed.map(({ id, keyVersion, keyId }) => ({ id, keyVersion, keyId })) })
      data.recovery.set(device.accountId, { publicKey: input.publicKey, sealedKey: input.sealedKey, proof: input.proof, deviceId: device.id })
      forgetEnvelopes(device.accountId)
      for (const profile of profiles) putIn(profile, device.accountId, device.id, sealed.get(profile.id)!.sealedKey)
      return {}
    }],

    ['GET', /^\/profiles\/?$/, 'approved', 0, ({ device }) => ({ json: { ...(knows('orders') && { mail: device.mail ?? null }), profiles: profilesOf(device.accountId).map(profile => {
      // Of its envelopes, the first that came.
      const [envelope] = envelopesFor(profile, device.id)
      return { id: profile.id, sealedName: profile.sealedName, format: profile.format, keyVersion: profile.keyVersion, ...(knows('keys') && { keyId: profile.keyId }), seq: profile.seq, tag: profile.tag, role: 'owner', sealedKey: envelope?.sealedKey ?? null, sealedBy: envelope?.senderId ?? null }
    }) } })],
    ['POST', /^\/profiles\/?$/, 'approved', 10 * KB, ({ device, body }) => {
      const input = parse(z.object({ id: Uuid, sealedName: binary(1, 1024), format: Epoch, sealedKey: SealedKey }), body)
      if (profilesOf(device.accountId).length >= limits.profiles) throw new Refusal(409, 'too_many_profiles')
      const same = data.profiles.get(input.id)
      // Sent again after losing the answer: it is the same one if it holds the same key.
      if (same && !same.envelopes.get(device.id)?.some(({ sealedKey }) => sealedKey === input.sealedKey)) throw new Refusal(409, 'profile_exists')
      if (!same) {
        data.profiles.set(input.id, {
          id: input.id, accountId: device.accountId, sealedName: input.sealedName, format: input.format, keyVersion: 1, keyId: null, keyring: null, seq: 0, tag: newTag(), bytes: 0, createdAt: now(), history: new Map(),
          envelopes: new Map([[device.id, [{ keyVersion: 1, senderId: device.id, sealedKey: input.sealedKey }]]]), records: new Map(), claims: new Map(), batches: new Map(),
        })
      }
      return { status: 201, json: { id: input.id } }
    }],
    ['PATCH', /^\/profiles\/([^/]+)$/, 'approved', 10 * KB, asked => {
      const { sealedName, format, keyId } = parse(z.object({ sealedName: binary(1, 1024).optional(), format: Epoch.optional(), keyId: Key }), asked.body), profile = profileOf(asked)
      if (format !== undefined && format < profile.format) throw new Refusal(409, 'format_mismatch', { format: profile.format })
      if (sealedName) sameKey(profile, keyId)
      Object.assign(profile, { format: format ?? profile.format, sealedName: sealedName ?? profile.sealedName })
      return {}
    }],
    ['DELETE', /^\/profiles\/([^/]+)$/, 'approved', 0, asked => { data.profiles.delete(profileOf(asked).id); return {} }],

    ['GET', /^\/profiles\/([^/]+)\/changes$/, 'approved', 0, asked => {
      const { since, past = since, tag } = parse(Since, Object.fromEntries(asked.query)), profile = profileOf(asked)
      stillThere(profile, { since: past, tag })
      const after = <T extends { seq: number }>(items: Map<string, T>): T[] => [...items.values()].filter(item => item.seq > since).sort((a, b) => a.seq - b.seq)
      const candidates = after(profile.records).slice(0, limits.pageRecords)
      let bytes = 0
      const fits = candidates.findIndex((record, index) => (bytes += record.bytes) > limits.pageBytes && index > 0)
      const more = fits > 0 || candidates.length === limits.pageRecords
      const until = fits > 0 ? candidates[fits - 1]!.seq : more ? candidates.at(-1)!.seq : profile.seq
      return { json: {
        seq: until, ...(more ? { tag: null, past: { since: profile.seq, tag: profile.tag } } : { tag: profile.tag }), more, format: profile.format, ...(knows('keys') && { keyVersion: profile.keyVersion, keyId: profile.keyId }),
        records: candidates.filter(record => record.seq <= until).map(({ bytes: _, ...record }) => record),
        claims: after(profile.claims).filter(claim => claim.seq <= until).map(shown),
      } }
    }],
    ['POST', /^\/profiles\/([^/]+)\/changes$/, 'approved', Math.ceil(limits.batchBytes * 1.4), asked => {
      const input = parse(z.object({
        changeId: OpaqueId, format: Epoch, keyId: Key, past: Past, epochs: z.record(OpaqueId, Epoch).default({}),
        records: z.array(z.object({ id: OpaqueId, rev: z.int().min(0), body: binary(1, limits.recordBytes), claim: OpaqueId.nullable().optional() })).min(1).max(limits.batchRecords),
      }).refine(({ records }) => new Set(records.map(record => record.id)).size === records.length, { error: 'repeated record' })
        .refine(({ records }) => records.reduce((sum, record) => sum + size(record.body), 0) <= limits.batchBytes, { error: 'batch too large' }), asked.body)
      const { device } = asked, profile = profileOf(asked)
      const written = profile.batches.get(input.changeId)
      if (written) return { json: written.answer }
      stillThere(profile, input.past)
      if (input.format !== profile.format) throw new Refusal(409, 'format_mismatch', { format: profile.format })
      sameKey(profile, input.keyId)
      const stale = input.records.filter(record => record.rev !== (profile.records.get(record.id)?.rev ?? 0))
      if (stale.length) throw new Refusal(409, 'stale', { records: stale.map(({ id }) => ({ id, rev: profile.records.get(id)?.rev ?? 0 })) })

      // What is being built only its holder may change. And a turn the client relies on must still be its own, even if the claim is free again.
      const covering = input.records.flatMap(record => [record.claim, profile.records.get(record.id)?.claim]).filter(id => id != null)
      const lost = [...new Set([...covering, ...Object.keys(input.epochs)])].map(id => profile.claims.get(id) ?? { id, device: null, epoch: 0 })
        .filter(claim => (claim.device !== null || claim.id in input.epochs) && (claim.device !== device.id || claim.epoch !== input.epochs[claim.id]))
      if (lost.length) throw new Refusal(409, 'claimed', { claims: lost.map(shown) })

      const bytes = input.records.reduce((sum, record) => sum + size(record.body) - (profile.records.get(record.id)?.bytes ?? 0), profile.bytes)
      // Sealing again may have left it over the limit: what makes it smaller always goes in.
      if (bytes > (knows('keys') ? Math.max(limits.profileBytes, profile.bytes) : limits.profileBytes) || profile.records.size + input.records.filter(record => record.rev === 0).length > limits.profileRecords) throw new Refusal(413, 'profile_full')
      const at = now()
      let seq = advance(profile, input.records.length)
      for (const { id, rev, body, claim } of input.records) profile.records.set(id, { id, rev: rev + 1, seq: seq++, keyVersion: profile.keyVersion, body, bytes: size(body), claim: claim === undefined ? profile.records.get(id)?.claim ?? null : claim, device: device.id, changedAt: at })
      profile.bytes = bytes
      const answer: Written = { seq: profile.seq, records: input.records.map(({ id, rev }) => ({ id, rev: rev + 1 })), changedAt: at }
      for (const [id, batch] of profile.batches) if (batch.at < at - BATCH_MS) profile.batches.delete(id)
      profile.batches.set(input.changeId, { answer, at })
      return { json: answer }
    }],

    ['POST', /^\/keys$/, 'approved', limits.profiles * (recipients * 1500 + Math.ceil(limits.keyringBytes * 1.4) + 2048), asked => {
      ifKnown('keys')
      const { device: own, body } = asked, { accountId } = own
      const input = parse(z.object({
        remove: Uuid.optional(), recovery: z.enum(['keep', 'drop']), without: z.array(Uuid).max(recipients).default([]), skipped: z.array(Uuid).max(limits.profiles).default([]),
        profiles: z.array(z.object({
          id: Uuid, seq: z.int().min(0), tag: Tag.optional(), from: KeyVersion, to: KeyVersion, keyId: KeyId, sealedName: binary(1, 1024), keyring: binary(1, limits.keyringBytes),
          envelopes: z.array(z.object({ recipientId: Uuid, sealedKey: SealedKey })).min(1).max(recipients),
        })).max(limits.profiles),
      }).refine(({ remove, recovery }) => !remove || recovery === 'drop', { error: 'the recovery code goes with the device' })
        .refine(({ profiles }) => profiles.every(({ from, to }) => to > from), { error: 'a new key takes a higher version' })
        .refine(({ profiles, skipped }) => distinct([...profiles.map(({ id }) => id), ...skipped]), { error: 'repeated profile' })
        .refine(({ profiles }) => profiles.every(({ envelopes }) => distinct(envelopes.map(({ recipientId }) => recipientId))), { error: 'repeated recipient' }), body)
      if (input.remove === own.id) throw new Refusal(400, 'invalid_request')
      return transaction(() => {
        if (input.remove) removeDevice(accountId, input.remove)
        const code = data.recovery.has(accountId), keep = code && input.recovery === 'keep'
        // Whoever changes the keys has everything that was written.
        const profiles = profilesOf(accountId), given = new Map(input.profiles.map(profile => [profile.id, profile]))
        const asRead = (profile: FakeProfile): boolean => {
          const read = given.get(profile.id)
          return read ? read.from === profile.keyVersion && read.seq === profile.seq && (read.tag ?? profile.tag) === profile.tag : input.skipped.includes(profile.id)
        }
        const changed = [...profiles.filter(profile => !asRead(profile)).map(({ id }) => id), ...[...given.keys(), ...input.skipped].filter(id => !profiles.some(profile => profile.id === id))]
        if (changed.length) throw new Refusal(409, 'keys_changed', { profiles: changed })
        const wanted = [...devicesOf(accountId).filter(({ state }) => state === 'approved').map(({ id }) => id), ...(keep ? [accountId] : [])]
        const forgotten = wanted.filter(id => !input.without.includes(id) && input.profiles.some(({ envelopes }) => !envelopes.some(({ recipientId }) => recipientId === id)))
        if (forgotten.length) throw new Refusal(409, 'envelopes_missing', { recipients: forgotten })
        if (code && !keep) { data.recovery.delete(accountId); forgetEnvelopes(accountId) }
        for (const profile of profiles) {
          const next = given.get(profile.id)
          if (!next) continue
          Object.assign(profile, { keyVersion: next.to, keyId: next.keyId, keyring: next.keyring, sealedName: next.sealedName, format: Math.max(profile.format, FORMAT_WITH_KEYS), envelopes: new Map() })
          for (const { recipientId, sealedKey } of next.envelopes) if (wanted.includes(recipientId)) putIn(profile, recipientId, own.id, sealedKey)
          advance(profile)
        }
        stillReadable(accountId)
        return { json: { recovery: keep } }
      })
    }],
    ['GET', /^\/profiles\/([^/]+)\/keys$/, 'approved', 0, asked => {
      ifKnown('keys')
      const profile = profileOf(asked)
      return { json: { keyVersion: profile.keyVersion, keyId: profile.keyId, keyring: profile.keyring, envelopes: envelopesFor(profile, asked.device.id).map(({ sealedKey, senderId }) => ({ sealedKey, sealedBy: senderId })) } }
    }],
    ['GET', /^\/profiles\/([^/]+)\/reseal$/, 'approved', 0, asked => {
      ifKnown('keys')
      const { after = '' } = parse(z.object({ after: OpaqueId.optional() }), Object.fromEntries(asked.query)), profile = profileOf(asked)
      const candidates = [...profile.records.values()].filter(record => record.keyVersion < profile.keyVersion && record.id > after).sort((a, b) => a.id < b.id ? -1 : 1).slice(0, limits.pageRecords)
      let bytes = 0
      const page = candidates.filter((record, index) => (bytes += record.bytes) <= limits.pageBytes || index === 0)
      return { json: { keyVersion: profile.keyVersion, keyId: profile.keyId, records: page.map(({ id, rev, keyVersion, body }) => ({ id, rev, keyVersion, body })), after: page.at(-1)?.id ?? null, more: page.length < candidates.length || page.length === limits.pageRecords } }
    }],
    ['POST', /^\/profiles\/([^/]+)\/reseal$/, 'approved', Math.ceil(limits.batchBytes * 1.4), asked => {
      ifKnown('keys')
      const { keyId, past, records } = parse(z.object({
        keyId: Key, past: Past, records: z.array(z.object({ id: OpaqueId, rev: z.int().min(1), body: binary(1, limits.recordBytes + limits.resealBytes) })).min(1).max(limits.batchRecords),
      }).refine(({ records: given }) => distinct(given.map(({ id }) => id)), { error: 'repeated record' })
        .refine(({ records: given }) => given.reduce((sum, record) => sum + size(record.body), 0) <= limits.batchBytes, { error: 'batch too large' }), asked.body), profile = profileOf(asked)
      stillThere(profile, past)
      sameKey(profile, keyId)
      for (const { id, rev, body } of records) {
        const before = profile.records.get(id), bytes = size(body)
        if (!before || before.keyVersion >= profile.keyVersion || before.rev !== rev || bytes > before.bytes + limits.resealBytes) continue
        profile.bytes += bytes - before.bytes
        Object.assign(before, { body, bytes, keyVersion: profile.keyVersion })
      }
      return { json: { left: [...profile.records.values()].filter(({ keyVersion }) => keyVersion < profile.keyVersion).length } }
    }],

    ['GET', /^\/profiles\/([^/]+)\/claims\/([^/]+)$/, 'approved', 0, asked => {
      const id = parse(OpaqueId, asked.params[1]), claim = profileOf(asked).claims.get(id)
      if (!claim) throw new Refusal(404, 'not_found')
      return { json: shown(claim) }
    }],
    ['POST', /^\/profiles\/([^/]+)\/claims\/([^/]+)\/acquire$/, 'approved', 0, asked => changeClaim(asked, undefined, claim => {
      if (claim?.device === asked.device.id) return null
      if (claim?.device) throw new Refusal(409, 'claimed', { claims: [shown(claim)] })
      return { device: asked.device.id, epoch: (claim?.epoch ?? 0) + 1 }
    })],
    ['POST', /^\/profiles\/([^/]+)\/claims\/([^/]+)\/takeover$/, 'approved', 10 * KB, asked => {
      const { epoch, past } = parse(Turn, asked.body)
      return changeClaim(asked, past, claim => {
        if (!claim) throw new Refusal(404, 'not_found')
        if (claim.device === asked.device.id && claim.epoch === epoch + 1) return null
        if (!claim.device || claim.device === asked.device.id || claim.epoch !== epoch) throw new Refusal(409, 'claim_changed', { claims: [shown(claim)] })
        return { device: asked.device.id, epoch: epoch + 1 }
      })
    }],
    ['POST', /^\/profiles\/([^/]+)\/claims\/([^/]+)\/release$/, 'approved', 10 * KB, asked => {
      const { epoch, past } = parse(Turn, asked.body)
      return changeClaim(asked, past, claim => {
        if (!claim) throw new Refusal(404, 'not_found')
        if (!claim.device && claim.epoch === epoch) return null
        if (claim.device !== asked.device.id || claim.epoch !== epoch) throw new Refusal(409, 'claim_changed', { claims: [shown(claim)] })
        return { device: null, epoch }
      })
    }],
    // The first version knows nothing of them.
    ...orderRoutes({ data, now, parse, known: () => ifKnown('orders') }),
    ...pictureRoutes({ data, now, parse, known: () => ifKnown('pictures'), shared: () => knows('shared_pictures') }),
    ...notices.routes,
  ]

  function signedIn(authorization: string | null): FakeDevice {
    const token = /^Bearer (srcloud_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1], at = now()
    const device = token && [...data.devices.values()].find(known => known.token === token)
    if (!device || expired(device)) throw new Refusal(401, 'signed_out')
    const { person } = data.accounts.get(device.accountId)!
    if (cloud.blocked.has(person)) throw new Refusal(403, 'blocked')
    if (!cloud.invited.has(person)) throw new Refusal(403, 'not_invited')
    if (!device.used || device.seenAt < at - SEEN_EVERY_MS) Object.assign(device, { seenAt: at, used: true })
    return device
  }
  function respond(method: string, url: URL, headers: Headers, sent: string | undefined): Response {
    try {
      const path = url.pathname.replace(/^\/v1/, '')
      if (path === url.pathname) return new Response(null, { status: 404 })
      const route = routes.find(([verb, pattern]) => verb === method && pattern.test(path))
      const [, pattern, level, bodyLimit, answer] = route ?? [method, /^/, path.startsWith('/auth/') ? 'anyone' : 'approved', 0, null] as const
      const device = level === 'anyone' ? undefined : signedIn(headers.get('authorization'))
      if (device?.kind === 'phone' && !PHONE_MAY.some(([verb, may]) => verb === method && may.test(path)) && !(knows('notices') && ['POST', 'DELETE'].includes(method) && NOTICES.test(path)) && !(method === 'DELETE' && path.toLowerCase() === `/devices/${device.id}`)) throw new Refusal(403, 'computers_only')
      if (level === 'approved' && device!.state !== 'approved') throw new Refusal(403, 'device_pending')
      if (!answer) return new Response(null, { status: 404 })
      let body: unknown
      if (bodyLimit && sent !== undefined && headers.get('content-type')?.startsWith('application/json')) {
        if (Buffer.byteLength(sent) > bodyLimit) throw new Refusal(413, 'too_large')
        try { body = JSON.parse(sent) } catch { throw new Refusal(400, 'invalid_request') }
      }
      const { status = 200, json } = answer({ device: device!, body, params: pattern.exec(path)!.slice(1).map(decodeURIComponent), query: url.searchParams })
      return json === undefined ? new Response(null, { status: 204 }) : Response.json(json, { status })
    } catch (error) {
      if (error === NOT_THERE) return new Response(null, { status: 404 })
      if (error instanceof Refusal) return Response.json({ error: error.code, ...error.details }, { status: error.status })
      throw error
    }
  }

  const cloud = {
    url: 'https://cloud.test',
    data,
    limits,
    /** What it says it knows how to do. A server is published over the one before with everything that it had. */
    features: options.features,
    /** Who may sign in. */
    invited: new Set(['ana']),
    /** Who may not use it, invited or not. */
    blocked: new Set<string>(),
    /** The places are taken: only who has an account gets in. */
    full: false,
    github: 'ok' as 'ok' | 'refused' | 'down',
    /** Nothing gets through; or, whoever asks has `no network`. */
    offline: false as boolean | 'no network',
    /** `POST /v1/profiles`, in the order they were sent, the lost ones too. */
    requests: [] as string[],
    /** The next ones (of those matching `path`, if given) get no answer: `before` they do anything, or `after` it is done. `broken`: the server answers that it failed, and did nothing. `slow`: that too much was asked, and in how long it can be asked again. */
    failNext(when: 'before' | 'after' | 'broken' | 'slow', { times = 1, path, retryInMs = 30_000 }: { times?: number; path?: RegExp; retryInMs?: number } = {}): void { for (let time = 0; time < times; time++) failures.push({ when, retryInMs, ...(path && { path }) }) },
    /** It does not fail any more. */
    mend(): void { failures.length = 0 },
    /** What time it is for it. */
    now,
    /** Time goes by. */
    pass(ms: number): void { ahead += ms },
    /** The browser and GitHub, from the address Desktop opens to what comes back to it. */
    signIn(address: string, person = 'ana'): { state: string; code?: string; error?: string } {
      const url = new URL(address)
      if (url.origin !== cloud.url || url.pathname !== '/v1/auth/authorize') throw new Error(`not the sign-in address: ${address}`)
      const { redirect_uri: redirectUri, state, code_challenge: challenge } = Authorize.parse(Object.fromEntries(url.searchParams))
      if (!isLoopback(redirectUri) && !(knows('phones') && redirectUri === WEB_APP)) throw new Error(`not an address that it goes back to: ${redirectUri}`)
      if (cloud.github !== 'ok') return { state, error: cloud.github === 'down' ? 'github_unavailable' : 'access_denied' }
      if (cloud.blocked.has(person)) return { state, error: 'blocked' }
      if (!cloud.invited.has(person)) return { state, error: 'not_invited' }
      let account = [...data.accounts.values()].find(known => known.person === person)
      if (!account && cloud.full) return { state, error: 'no_room' }
      if (!account) data.accounts.set((account = { id: randomUUID(), person, name: person }).id, account)
      const code = randomBytes(32).toString('base64url')
      data.codes.set(code, { accountId: account.id, challenge, redirectUri, expiresAt: now() + CODE_MS })
      return { state, code }
    },
    fetch: (async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input), method = init?.method ?? 'GET', name = `${method} ${url.pathname}`
      cloud.requests.push(name)
      await Promise.resolve()
      init?.signal?.throwIfAborted()
      const index = failures.findIndex(failure => !failure.path || failure.path.test(name))
      const { when: failure, retryInMs = 0 } = index < 0 ? {} : failures.splice(index, 1)[0]!
      if (cloud.offline === 'no network') throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })
      if (cloud.offline || failure === 'before') throw new TypeError('fetch failed')
      if (failure === 'slow') return Response.json({ error: 'slow_down', retryInMs }, { status: 429, headers: { 'Retry-After': String(Math.ceil(retryInMs / 1000)) } })
      if (failure === 'broken') return Response.json({ error: 'internal' }, { status: 500 })
      const answer = respond(method, url, new Headers(init?.headers), init?.body as string | undefined)
      if (failure) throw new TypeError('fetch failed')
      return answer
    }) as typeof fetch,
  }
  return cloud
}
