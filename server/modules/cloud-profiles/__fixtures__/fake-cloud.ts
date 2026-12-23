/**
 * The cloud server in memory, for tests: the same rules, refusals and answers as the real one (specrails-cloud, `src/`),
 * reached through `fetch`. It can also fail like a network and lie like a dishonest host: everything it holds is in `data`.
 * So `structuredClone(cloud.data)` is a backup, and `Object.assign(cloud.data, structuredClone(copy))` puts it back.
 */
import { createHash, randomBytes, randomUUID } from 'crypto'
import { z } from 'zod'
import { CloudRefusal as Refusal, type WireClaim } from '../ports'
import { orderRoutes, type FakeOrder } from './fake-orders'

export const FAKE_LIMITS = {
  recordBytes: 2 * 1024 * 1024, batchRecords: 100, batchBytes: 6 * 1024 * 1024, pageBytes: 4 * 1024 * 1024, pageRecords: 500,
  profileBytes: 50 * 1024 * 1024, profileRecords: 20_000, profileClaims: 20_000, history: 100_000, profiles: 20, devices: 20, pendingDevices: 5,
}
const CODE_MS = 60_000, PENDING_MS = 24 * 3_600_000, SEEN_EVERY_MS = 60_000, BATCH_MS = 60 * 24 * 3_600_000, MAX_FAILED_PROOFS = 5

interface FakeDevice { id: string; accountId: string; name: string; platform: string; publicKey: string; token: string | null; state: 'pending' | 'approved' | 'revoked'; used: boolean; failedProofs: number; createdAt: number; seenAt: number; /** Another one each time there is something for it in its mailbox. */ mail?: string }
interface FakeRecord { id: string; rev: number; seq: number; body: string; bytes: number; claim: string | null; device: string; changedAt: number }
interface FakeClaim extends WireClaim { seq: number }
interface Written { seq: number; records: Array<{ id: string; rev: number }>; changedAt: number }
interface FakeProfile {
  id: string; accountId: string; sealedName: string; format: number; keyVersion: number; seq: number; tag: string; bytes: number; createdAt: number
  /** The tag of each number it has been at. */
  history: Map<number, string>
  /** By recipient: a computer, or the account for its recovery key. */
  envelopes: Map<string, { keyVersion: number; senderId: string; sealedKey: string }>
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
const Authorize = z.object({ redirect_uri: z.string().max(255).refine(isLoopback), state: z.string().min(16).max(200), code_challenge: Challenge })
const Token = z.object({ code: Challenge, codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/), redirectUri: z.string().max(255), device: z.object({ name: DeviceName, platform: z.string().trim().min(1).max(32), publicKey: PublicKey }) })
const Tag = z.string().regex(/^[0-9a-f]{16}$/), Past = z.object({ since: z.int().min(0), tag: Tag }).optional()
const Turn = z.object({ epoch: Epoch, past: Past }), Since = z.object({ since: z.coerce.number().int().min(0).default(0), past: z.coerce.number().int().min(0).optional(), tag: Tag.optional() })
  .refine(({ since, past = since }) => past >= since)

type Level = 'anyone' | 'signed in' | 'approved'
interface Asked { device: FakeDevice; body: unknown; params: string[]; query: URLSearchParams }
type Route = [method: string, path: RegExp, level: Level, bodyLimit: number, answer: (asked: Asked) => { status?: number; json?: unknown }]

export type FakeCloud = ReturnType<typeof startFakeCloud>
/** `features`: what it says it knows how to do. None: the first version. */
export function startFakeCloud(options: { limits?: Partial<typeof FAKE_LIMITS>; features?: string[] } = {}) {
  const limits = { ...FAKE_LIMITS, ...options.limits }
  const data: FakeData = { accounts: new Map(), codes: new Map(), devices: new Map(), recovery: new Map(), profiles: new Map(), orders: new Map() }
  const failures: Array<{ when: 'before' | 'after' | 'broken'; path?: RegExp }> = []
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
  const holds = (profile: FakeProfile, recipientId: string): boolean => profile.envelopes.get(recipientId)?.keyVersion === profile.keyVersion
  const forgetEnvelopes = (recipientId: string): void => { for (const profile of data.profiles.values()) profile.envelopes.delete(recipientId) }
  function missing(accountId: string): Array<{ profileId: string; keyVersion: number; recipientId: string; kind: 'device' | 'recovery'; publicKey: string }> {
    const recovery = data.recovery.get(accountId)
    const recipients = [
      ...devicesOf(accountId).filter(device => device.state === 'approved').map(device => ({ recipientId: device.id, kind: 'device' as const, publicKey: device.publicKey })),
      ...(recovery ? [{ recipientId: accountId, kind: 'recovery' as const, publicKey: recovery.publicKey }] : []),
    ]
    return byIds(profilesOf(accountId).flatMap(profile => recipients.filter(({ recipientId }) => !holds(profile, recipientId)).map(recipient => ({ profileId: profile.id, keyVersion: profile.keyVersion, ...recipient }))))
  }
  function profileOf({ device, params }: Asked): FakeProfile {
    const profile = data.profiles.get(parse(Uuid, params[0]))
    if (!profile || profile.accountId !== device.accountId) throw new Refusal(404, 'not_found')
    return profile
  }

  /** With nothing to protect and nobody to ask, the first computer is trusted. One that never used its token does not count: it may not have received it. */
  function startsEmpty(accountId: string): boolean {
    if (data.recovery.has(accountId) || profilesOf(accountId).length) return false
    for (const device of devicesOf(accountId)) if (device.state === 'approved' && !device.used) data.devices.delete(device.id)
    return !devicesOf(accountId).some(device => device.state === 'approved')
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

  const KB = 1024
  const routes: Route[] = [
    ['POST', /^\/auth\/token$/, 'anyone', 10 * KB, ({ body }) => {
      const { code, codeVerifier, redirectUri, device } = parse(Token, body), login = data.codes.get(code)
      // Asking spends it, also with a wrong secret.
      data.codes.delete(code)
      if (!login || login.expiresAt < now() || login.redirectUri !== redirectUri || digest(codeVerifier) !== login.challenge) throw new Refusal(400, 'invalid_code')
      return transaction(() => {
        const account = data.accounts.get(login.accountId)!, state = startsEmpty(account.id) ? 'approved' as const : 'pending' as const
        const known = devicesOf(account.id).reverse()
        if (known.filter(other => other.state === 'approved').length >= limits.devices) throw new Refusal(409, 'too_many_devices')
        for (const [index, other] of known.filter(other => other.state === 'pending').entries()) if (expired(other) || index >= limits.pendingDevices - 1) data.devices.delete(other.id)
        const id = randomUUID(), token = `srcloud_${randomBytes(32).toString('base64url')}`, at = now()
        data.devices.set(id, { id, accountId: account.id, ...device, token, state, used: false, failedProofs: 0, createdAt: at, seenAt: at })
        return { status: 201, json: { token, account: { id: account.id, name: account.name }, device: { id, state } } }
      })
    }],

    ['GET', /^\/me$/, 'signed in', 0, ({ device }) => {
      const recovery = data.recovery.get(device.accountId)
      return { json: {
        account: { id: device.accountId, name: data.accounts.get(device.accountId)!.name }, device: { id: device.id, state: device.state },
        recovery: recovery ? { publicKey: recovery.publicKey } : null,
        ...(options.features && { features: options.features }),
        ...(device.state === 'pending' && { approvers: devicesOf(device.accountId).filter(other => other.state === 'approved').map(({ id, name, publicKey }) => ({ id, name, publicKey })) }),
      } }
    }],
    ['DELETE', /^\/devices\/([^/]+)$/, 'signed in', 0, ({ device: own, params }) => {
      const id = parse(Uuid, params[0])
      if (id !== own.id && own.state !== 'approved') throw new Refusal(403, 'device_pending')
      return transaction(() => {
        const target = data.devices.get(id)
        if (!target || target.accountId !== own.accountId) throw new Refusal(404, 'not_found')
        if (target.state === 'pending') data.devices.delete(id)
        else {
          Object.assign(target, { state: 'revoked', token: null })
          forgetEnvelopes(id)
          for (const order of [...data.orders.values()]) if (order.from === id || order.to === id) data.orders.delete(order.id)
          // Whoever has the removed computer may know the code it set.
          if (id !== own.id && data.recovery.get(own.accountId)?.deviceId === id) { data.recovery.delete(own.accountId); forgetEnvelopes(own.accountId) }
          const readers = [...devicesOf(own.accountId).filter(other => other.state === 'approved').map(other => other.id), ...(data.recovery.has(own.accountId) ? [own.accountId] : [])]
          const lost = profilesOf(own.accountId).filter(profile => !readers.some(reader => holds(profile, reader)))
          if (lost.length) throw new Refusal(409, 'only_key', { profiles: lost.map(profile => profile.id) })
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
      return { json: { sealedKey: recovery.sealedKey, envelopes: byIds(profilesOf(device.accountId).flatMap(profile => { const envelope = profile.envelopes.get(device.accountId); return envelope ? [{ profileId: profile.id, keyVersion: envelope.keyVersion, sealedKey: envelope.sealedKey }] : [] })) } }
    }],

    ['GET', /^\/devices$/, 'approved', 0, ({ device }) => ({ json: { devices: devicesOf(device.accountId).filter(known => !expired(known)).map(({ id, name, platform, publicKey, state, createdAt, seenAt }) => ({ id, name, platform, publicKey, state, createdAt, seenAt })) } })],
    ['PATCH', /^\/devices\/([^/]+)$/, 'approved', 10 * KB, ({ device, params, body }) => {
      const { name } = parse(z.object({ name: DeviceName }), body), target = data.devices.get(parse(Uuid, params[0]))
      if (!target || target.accountId !== device.accountId) throw new Refusal(404, 'not_found')
      target.name = name
      return {}
    }],
    ['POST', /^\/devices\/([^/]+)\/approve$/, 'approved', 0, ({ device, params }) => {
      const target = data.devices.get(parse(Uuid, params[0]))
      if (!target || target.accountId !== device.accountId || target.state === 'revoked' || expired(target)) throw new Refusal(404, 'not_found')
      target.state = 'approved'
      return {}
    }],
    ['GET', /^\/envelopes\/missing$/, 'approved', 0, ({ device }) => ({ json: { missing: missing(device.accountId) } })],
    ['PUT', /^\/envelopes$/, 'approved', KB * KB, ({ device, body }) => {
      const { envelopes } = parse(z.object({ envelopes: z.array(z.object({ profileId: Uuid, recipientId: Uuid, keyVersion: Epoch, sealedKey: SealedKey })).min(1).max(limits.profiles * limits.devices) }), body)
      for (const { profileId, recipientId, keyVersion, sealedKey } of envelopes) {
        // One that is already there stays: two computers may fill the same gap at once.
        if (missing(device.accountId).some(gap => gap.profileId === profileId && gap.recipientId === recipientId && gap.keyVersion === keyVersion)) data.profiles.get(profileId)!.envelopes.set(recipientId, { keyVersion, senderId: device.id, sealedKey })
      }
      return {}
    }],
    ['PUT', /^\/recovery$/, 'approved', 100 * KB, ({ device, body }) => {
      const input = parse(z.object({ publicKey: PublicKey, sealedKey: SealedKey, proof: binary(32, 32), envelopes: z.array(z.object({ profileId: Uuid, sealedKey: SealedKey })).max(limits.profiles) }), body)
      const sealed = new Map(input.envelopes.map(envelope => [envelope.profileId, envelope.sealedKey])), profiles = profilesOf(device.accountId)
      const left = profiles.filter(profile => !sealed.has(profile.id)).map(profile => profile.id)
      if (left.length) throw new Refusal(409, 'envelopes_missing', { profiles: left })
      data.recovery.set(device.accountId, { publicKey: input.publicKey, sealedKey: input.sealedKey, proof: input.proof, deviceId: device.id })
      for (const profile of profiles) profile.envelopes.set(device.accountId, { keyVersion: profile.keyVersion, senderId: device.id, sealedKey: sealed.get(profile.id)! })
      return {}
    }],

    ['GET', /^\/profiles\/?$/, 'approved', 0, ({ device }) => ({ json: { ...(options.features?.includes('orders') && { mail: device.mail ?? null }), profiles: profilesOf(device.accountId).map(profile => {
      const envelope = holds(profile, device.id) ? profile.envelopes.get(device.id) : undefined
      return { id: profile.id, sealedName: profile.sealedName, format: profile.format, keyVersion: profile.keyVersion, seq: profile.seq, tag: profile.tag, role: 'owner', sealedKey: envelope?.sealedKey ?? null, sealedBy: envelope?.senderId ?? null }
    }) } })],
    ['POST', /^\/profiles\/?$/, 'approved', 10 * KB, ({ device, body }) => {
      const input = parse(z.object({ id: Uuid, sealedName: binary(1, 1024), format: Epoch, sealedKey: SealedKey }), body)
      if (profilesOf(device.accountId).length >= limits.profiles) throw new Refusal(409, 'too_many_profiles')
      const same = data.profiles.get(input.id)
      // Sent again after losing the answer: it is the same one if it holds the same key.
      if (same && same.envelopes.get(device.id)?.sealedKey !== input.sealedKey) throw new Refusal(409, 'profile_exists')
      if (!same) {
        data.profiles.set(input.id, {
          id: input.id, accountId: device.accountId, sealedName: input.sealedName, format: input.format, keyVersion: 1, seq: 0, tag: newTag(), bytes: 0, createdAt: now(), history: new Map(),
          envelopes: new Map([[device.id, { keyVersion: 1, senderId: device.id, sealedKey: input.sealedKey }]]), records: new Map(), claims: new Map(), batches: new Map(),
        })
      }
      return { status: 201, json: { id: input.id } }
    }],
    ['PATCH', /^\/profiles\/([^/]+)$/, 'approved', 10 * KB, asked => {
      const { sealedName, format } = parse(z.object({ sealedName: binary(1, 1024).optional(), format: Epoch.optional() }), asked.body), profile = profileOf(asked)
      if (format !== undefined && format < profile.format) throw new Refusal(409, 'format_mismatch', { format: profile.format })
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
        seq: until, ...(more ? { tag: null, past: { since: profile.seq, tag: profile.tag } } : { tag: profile.tag }), more, format: profile.format,
        records: candidates.filter(record => record.seq <= until).map(({ bytes: _, ...record }) => ({ ...record, keyVersion: profile.keyVersion })),
        claims: after(profile.claims).filter(claim => claim.seq <= until).map(shown),
      } }
    }],
    ['POST', /^\/profiles\/([^/]+)\/changes$/, 'approved', Math.ceil(limits.batchBytes * 1.4), asked => {
      const input = parse(z.object({
        changeId: OpaqueId, format: Epoch, past: Past, epochs: z.record(OpaqueId, Epoch).default({}),
        records: z.array(z.object({ id: OpaqueId, rev: z.int().min(0), body: binary(1, limits.recordBytes), claim: OpaqueId.nullable().optional() })).min(1).max(limits.batchRecords),
      }).refine(({ records }) => new Set(records.map(record => record.id)).size === records.length, { error: 'repeated record' })
        .refine(({ records }) => records.reduce((sum, record) => sum + size(record.body), 0) <= limits.batchBytes, { error: 'batch too large' }), asked.body)
      const { device } = asked, profile = profileOf(asked)
      const written = profile.batches.get(input.changeId)
      if (written) return { json: written.answer }
      stillThere(profile, input.past)
      if (input.format !== profile.format) throw new Refusal(409, 'format_mismatch', { format: profile.format })
      const stale = input.records.filter(record => record.rev !== (profile.records.get(record.id)?.rev ?? 0))
      if (stale.length) throw new Refusal(409, 'stale', { records: stale.map(({ id }) => ({ id, rev: profile.records.get(id)?.rev ?? 0 })) })

      // What is being built only its holder may change. And a turn the client relies on must still be its own, even if the claim is free again.
      const covering = input.records.flatMap(record => [record.claim, profile.records.get(record.id)?.claim]).filter(id => id != null)
      const lost = [...new Set([...covering, ...Object.keys(input.epochs)])].map(id => profile.claims.get(id) ?? { id, device: null, epoch: 0 })
        .filter(claim => (claim.device !== null || claim.id in input.epochs) && (claim.device !== device.id || claim.epoch !== input.epochs[claim.id]))
      if (lost.length) throw new Refusal(409, 'claimed', { claims: lost.map(shown) })

      const bytes = input.records.reduce((sum, record) => sum + size(record.body) - (profile.records.get(record.id)?.bytes ?? 0), profile.bytes)
      if (bytes > limits.profileBytes || profile.records.size + input.records.filter(record => record.rev === 0).length > limits.profileRecords) throw new Refusal(413, 'profile_full')
      const at = now()
      let seq = advance(profile, input.records.length)
      for (const { id, rev, body, claim } of input.records) profile.records.set(id, { id, rev: rev + 1, seq: seq++, body, bytes: size(body), claim: claim === undefined ? profile.records.get(id)?.claim ?? null : claim, device: device.id, changedAt: at })
      profile.bytes = bytes
      const answer: Written = { seq: profile.seq, records: input.records.map(({ id, rev }) => ({ id, rev: rev + 1 })), changedAt: at }
      for (const [id, batch] of profile.batches) if (batch.at < at - BATCH_MS) profile.batches.delete(id)
      profile.batches.set(input.changeId, { answer, at })
      return { json: answer }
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
    ...(options.features?.includes('orders') ? orderRoutes({ data, now, parse }) : []),
  ]

  function signedIn(authorization: string | null): FakeDevice {
    const token = /^Bearer (srcloud_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1], at = now()
    const device = token && [...data.devices.values()].find(known => known.token === token)
    if (!device || expired(device)) throw new Refusal(401, 'signed_out')
    if (!cloud.invited.has(data.accounts.get(device.accountId)!.person)) throw new Refusal(403, 'not_invited')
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
      if (error instanceof Refusal) return Response.json({ error: error.code, ...error.details }, { status: error.status })
      throw error
    }
  }

  const cloud = {
    url: 'https://cloud.test',
    data,
    limits,
    /** Who may sign in. */
    invited: new Set(['ana']),
    github: 'ok' as 'ok' | 'refused' | 'down',
    /** Nothing gets through. */
    offline: false,
    /** `POST /v1/profiles`, in the order they were sent, the lost ones too. */
    requests: [] as string[],
    /** The next ones (of those matching `path`, if given) get no answer: `before` they do anything, or `after` it is done. `broken`: the server answers that it failed, and did nothing. */
    failNext(when: 'before' | 'after' | 'broken', { times = 1, path }: { times?: number; path?: RegExp } = {}): void { for (let time = 0; time < times; time++) failures.push({ when, ...(path && { path }) }) },
    /** Time goes by. */
    pass(ms: number): void { ahead += ms },
    /** The browser and GitHub, from the address Desktop opens to what comes back to it. */
    signIn(address: string, person = 'ana'): { state: string; code?: string; error?: string } {
      const url = new URL(address)
      if (url.origin !== cloud.url || url.pathname !== '/v1/auth/authorize') throw new Error(`not the sign-in address: ${address}`)
      const { redirect_uri: redirectUri, state, code_challenge: challenge } = Authorize.parse(Object.fromEntries(url.searchParams))
      if (cloud.github !== 'ok') return { state, error: cloud.github === 'down' ? 'github_unavailable' : 'access_denied' }
      if (!cloud.invited.has(person)) return { state, error: 'not_invited' }
      let account = [...data.accounts.values()].find(known => known.person === person)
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
      const failure = index < 0 ? undefined : failures.splice(index, 1)[0]!.when
      if (cloud.offline || failure === 'before') throw new TypeError('fetch failed')
      if (failure === 'broken') return Response.json({ error: 'internal' }, { status: 500 })
      const answer = respond(method, url, new Headers(init?.headers), init?.body as string | undefined)
      if (failure) throw new TypeError('fetch failed')
      return answer
    }) as typeof fetch,
  }
  return cloud
}
