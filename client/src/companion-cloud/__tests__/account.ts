/**
 * An account of the cloud, in memory: the server as a phone finds it (`docs/clients.md` there), and the computers that seal what is in
 * it with the same functions as Desktop. The server can lie: each test changes what it needs in what is here.
 */
import { gzipSync } from 'node:zlib'
import { createKeyPair, createProfileKey, enteringLetters, firstKeys, keyId, lettersBetween, nextKeys, openNotices, openOrder, openPass, openPicture, profileCipher, sealPicture, sealProfileKeys, sealReply, type KeyPair, type ProfileKeys } from '../../../../server/modules/cloud-profiles/domain/encryption'
import type { Json } from '../../../../server/modules/cloud-profiles/domain/contract'
import { readNoticeBox, type NoticeBox } from '../../../../server/modules/cloud-profiles/domain/notice-box'
import { readAsk, writePictures, type Picture, type PictureAsk } from '../../../../server/modules/cloud-profiles/domain/pictures'
import { readOrder, writeReply, type Order, type OrderReply } from '../../../../server/modules/cloud-profiles/domain/orders'
import { LAPTOP, NOW, STUDIO } from './documents'

const base64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), character => character.charCodeAt(0))
class Refusal extends Error { constructor(readonly status: number, readonly code: string) { super(code) } }

export interface Computer { id: string; name: string; platform: string; keys: KeyPair; state: 'approved' | 'revoked'; seenAt: number }
/** How the computers may tell a phone something, as it left it. */
export interface Left { boxes: Array<{ to: string; body: string }>; passes: Array<{ from: number; body: string }>; changedAt: number }
interface Phone { id: string; name: string; token: string; publicKey: string; state: 'pending' | 'approved'; notices: Left | null }
interface Row { rev: number; seq: number; keyVersion: number; body: string; changedAt: number }
export interface Profile {
  id: string; name: string; keys: ProfileKeys; format: number; seq: number; tags: Map<number, string>
  records: Map<string, Row>; claims: Map<string, { device: string | null; seq: number }>; envelopes: Map<string, { sealedKey: string; sealedBy: string }>
  /** What each record comes from, by its name: each writing adds one. */
  writes: Map<string, Record<string, number>>
}
/** In the mailbox of a computer. `changed`: the server's own count, by which it says what is new. */
export interface Mail { id: string; from: string; to: string; urgent: boolean; state: 'waiting' | 'taken' | 'answered' | 'cancelled'; body: string; reply: string | null; expiresInMs: number; changed: number }
export const PROFILE_ID = '99999999-9999-4999-8999-999999999999', SERVER = 'https://cloud.example'

export async function createAccount({ page = 1000 }: { page?: number } = {}) {
  const account = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Ana' }
  const computers = new Map<string, Computer>(), phones: Phone[] = [], profiles = new Map<string, Profile>(), codes = new Map<string, { challenge: string; redirectUri: string }>()
  const requests: Array<{ method: string; path: string; headers: Record<string, string>; body: unknown }> = []
  const mail = new Map<string, Mail>(), replies = new Map<string, number>()
  const pictures = new Map<string, { to: string; body: string; reply: string | null; isGone?: true }>()
  let gives: ((ask: PictureAsk) => Picture[]) | null = null
  let features: string[] | undefined = ['orders', 'keys', 'phones'], counted = 0, clock = NOW, tags = 0, isDown = false, rest = 0, answering: ((path: string, answer: unknown) => unknown) | null = null, changes = 0
  for (const [id, name, platform] of [[STUDIO, 'Studio', 'darwin'], [LAPTOP, 'Laptop', 'win32']] as const) computers.set(id, { id, name, platform, keys: await createKeyPair(), state: 'approved', seenAt: NOW - 1000 })

  function advance(profile: Profile): number { profile.seq++; profile.tags.set(profile.seq, `t${++tags}`); return profile.seq }
  async function seal(profile: Profile, name: string, content: Json, by: string): Promise<void> {
    const cipher = await profileCipher(profile.id, profile.keys), id = await cipher.id(name), before = profile.records.get(id), rev = (before?.rev ?? 0) + 1
    const writes = { ...profile.writes.get(name) }
    writes[by] = (writes[by] ?? 0) + 1
    profile.writes.set(name, writes)
    const plain = JSON.stringify({ name, content, writes })
    // A long mission goes compressed (`cloud-profiles/runtime/sealed.ts`).
    const text = name.startsWith('mission/') && content && plain.length > 1500 ? JSON.stringify({ name, writes, content: { gz: gzipSync(JSON.stringify(content)).toString('base64') } }) : plain
    profile.records.set(id, { rev, seq: advance(profile), keyVersion: profile.keys.version, body: base64(await cipher.seal(id, rev, new TextEncoder().encode(text))), changedAt: ++clock })
  }

  const world = {
    pictures,
    /** What the computers do when they are asked for pictures. Null: they are off. */
    givesPictures(how: ((ask: PictureAsk) => Picture[]) | null): void { gives = how },
    /** The one that a message brought, as its computer opens it. */
    async pictureSent(id: string): Promise<Uint8Array> { const { to, body } = pictures.get(id)!, phone = phones.at(-1)!; return openPicture(bytes(body), { ...computers.get(to)!.keys, id: to }, { id: phone.id, publicKey: bytes(phone.publicKey) }, { accountId: account.id, pictureId: id, what: 'sent' }) },
    account, computers, phones, profiles, requests, codes, mail,
    /** What the server says that it knows how to do. Undefined: it says nothing, as one from before. */
    knows(what: string[] | undefined): void { features = what },
    phone: (): Phone => phones.at(-1)!,
    /** The server does not answer. */
    down(down = true): void { isDown = down },
    /** It attends nothing more, and asks to be left alone for this long. */
    slow(ms = 0): void { rest = ms },
    /** The computers go on asking it for what is new. */
    seen(at: number): void { for (const computer of computers.values()) if (computer.state === 'approved') computer.seenAt = at },
    /** What time it is for the server. */
    time(at: number): void { clock = at },
    /** The passes and the box that a phone left for a computer, as that computer opens them. Null: there are none. */
    async noticesFor(computer: string): Promise<{ n: number; box: NoticeBox; passes: Array<{ from: number; pass: string }> } | null> {
      const phone = world.phone(), left = phone.notices, sealed = left?.boxes.find(({ to }) => to === computer)
      if (!left || !sealed) return null
      const { n, content } = await openNotices(bytes(sealed.body), { ...computers.get(computer)!.keys, id: computer }, { id: phone.id, publicKey: bytes(phone.publicKey) }, account.id), box = readNoticeBox(content, SERVER)
      if (!box) throw new Error('a computer would not take that box')
      const key = bytes(box.passKey.replace(/-/g, '+').replace(/_/g, '/'))
      return { n, box, passes: await Promise.all(left.passes.map(async ({ from, body }) => ({ from, pass: await openPass(bytes(body), key, { accountId: account.id, phoneId: phone.id, n, from }) }))) }
    },
    /** Another thing instead of what it would answer. */
    lie(lying: ((path: string, answer: unknown) => unknown) | null): void { answering = lying },

    /** With the key already changed once: before that, a phone is given nothing. */
    async profile(name: string, documents: Record<string, Json>, { id = PROFILE_ID, version = 2 }: { id?: string; version?: number } = {}): Promise<Profile> {
      const first = await firstKeys(id, createProfileKey()), profile: Profile = { id, name, keys: version > 1 ? nextKeys(first, version) : first, format: version > 1 ? 2 : 1, seq: 0, tags: new Map([[0, `t${++tags}`]]), records: new Map(), claims: new Map(), envelopes: new Map(), writes: new Map() }
      profiles.set(id, profile)
      for (const [document, content] of Object.entries(documents)) await seal(profile, document, content, STUDIO)
      return profile
    },
    write: (profile: Profile, name: string, content: Json, by = STUDIO): Promise<void> => seal(profile, name, content, by),
    async turn(profile: Profile, name: string, device: string | null): Promise<void> { profile.claims.set(await (await profileCipher(profile.id, profile.keys)).id(name), { device, seq: advance(profile) }) },
    /** Every key that a phone may have, sealed by a computer. */
    async give(profile: Profile, by = STUDIO): Promise<void> {
      const { id, publicKey } = world.phone()
      profile.envelopes.set(id, { sealedBy: by, sealedKey: base64(await sealProfileKeys(profile.keys, computers.get(by)!.keys, { publicKey: bytes(publicKey), recipientId: id, kind: 'phone' }, profile.id)) })
    },
    /**
     * As when a computer is removed: a new key, and nothing sealed with it yet. Answers how to seal it again, all `but` these: what no
     * computer has as it is there stays under the earlier key. It is no change of the record, so nothing else of it moves.
     */
    async newKey(profile: Profile): Promise<(but?: string[]) => Promise<void>> {
      const old = await profileCipher(profile.id, profile.keys)
      profile.keys = nextKeys(profile.keys, profile.keys.version + 1); profile.envelopes.clear()
      const next = await profileCipher(profile.id, profile.keys)
      return async (but = []) => {
        const left = await Promise.all(but.map(name => next.id(name)))
        for (const [id, record] of profile.records) {
          if (record.keyVersion === profile.keys.version || left.includes(id)) continue
          const plain = await old.open(id, record.rev, bytes(record.body), record.keyVersion)
          profile.records.set(id, { ...record, keyVersion: profile.keys.version, body: base64(await next.seal(id, record.rev, plain)) })
        }
      }
    },
    /** What the person reads on the computer when this phone asks to enter, or once both are in. */
    entering: (computer = STUDIO): Promise<string> => enteringLetters({ publicKey: computers.get(computer)!.keys.publicKey }, { publicKey: bytes(world.phone().publicKey), kind: 'phone' }, account.id),
    between: (computer: string): Promise<string> => lettersBetween({ publicKey: computers.get(computer)!.keys.publicKey, kind: 'computer' }, { publicKey: bytes(world.phone().publicKey), kind: 'phone' }, account.id),
    /** The person says yes on a computer, which gives the keys. */
    async letIn(by = STUDIO): Promise<void> { world.phone().state = 'approved'; for (const profile of profiles.values()) if (profile.keys.version > 1) await world.give(profile, by) },

    /** An order, as the computer that it is for opens it. Null: it does not open there, or is not one. */
    async opened(id: string, by = mail.get(id)!.to): Promise<Order | null> {
      const { from, body } = mail.get(id)!, phone = phones.find(one => one.id === from) ?? world.phone()
      try { return readOrder(await openOrder(bytes(body), { ...computers.get(by)!.keys, id: by }, { id: from, publicKey: bytes(phone.publicKey) }, { accountId: account.id, orderId: id })) } catch { return null }
    },
    /** One that came over a direct line, as the computer at its other end opens it. */
    async openedOver(id: string, body: string, by = STUDIO): Promise<Order | null> {
      const phone = world.phone()
      try { return readOrder(await openOrder(bytes(body), { ...computers.get(by)!.keys, id: by }, { id: phone.id, publicKey: bytes(phone.publicKey) }, { accountId: account.id, orderId: id })) } catch { return null }
    },
    /** What a computer answers, sealed. `about`: the order that it is sealed for, when it is not that one. */
    async sealed(id: string, reply: OrderReply | Uint8Array, { by = mail.get(id)!.to, n = (replies.get(id) ?? 0) + 1, about = id }: { by?: string; n?: number; about?: string } = {}): Promise<string> {
      const phone = world.phone()
      replies.set(id, n)
      return base64(await sealReply(reply instanceof Uint8Array ? reply : writeReply(reply), { ...computers.get(by)!.keys, id: by }, { id: phone.id, publicKey: bytes(phone.publicKey) }, { accountId: account.id, orderId: about }, n))
    },
    take(id: string): void { Object.assign(mail.get(id)!, { state: 'taken', changed: ++counted }) },
    /** The computer says it, and the server keeps it. */
    async answer(id: string, reply: OrderReply, how: { by?: string; n?: number; about?: string } = {}): Promise<void> {
      const sealed = await world.sealed(id, reply, how)
      Object.assign(mail.get(id)!, { state: reply.state === 'running' ? 'taken' : 'answered', reply: sealed, changed: ++counted })
    },
    /** The mailbox is another one, which counts from the beginning. */
    emptyMail(): void { mail.clear(); counted = 0 },
    /** The server says something else of it. */
    mark(id: string, change: Partial<Mail>): void { Object.assign(mail.get(id)!, change, { changed: ++counted }) },

    /** What the browser brings back after signing in at `address`. */
    signedIn(address: string): string {
      const query = new URL(address).searchParams, code = `code-${codes.size}`
      codes.set(code, { challenge: query.get('code_challenge')!, redirectUri: query.get('redirect_uri')! })
      return `#code=${code}&state=${query.get('state')}`
    },
    fetch: (async (address: string, init: RequestInit = {}) => {
      const url = new URL(address), path = url.pathname.replace(/^\/v1/, ''), method = init.method ?? 'GET', headers = init.headers as Record<string, string>, body = init.body ? JSON.parse(String(init.body)) as Record<string, never> : undefined
      requests.push({ method, path: path + url.search, headers, body })
      if (isDown) throw new TypeError('Failed to fetch')
      if (rest) return new Response(JSON.stringify({ error: 'slow_down', retryInMs: rest }), { status: 429 })
      const reply = (status: number, answer: unknown): Response => new Response(answer === undefined ? null : JSON.stringify(answer), { status })
      try { const answer = await handle(method, path, url.searchParams, headers, body), said = answering ? answering(path, answer) : answer; return method === 'DELETE' ? reply(200, said ?? {}) : reply(method === 'POST' ? 201 : 200, said) } catch (error) {
        if (!(error instanceof Refusal)) throw error
        return reply(error.status, { error: error.code })
      }
    }) as unknown as typeof fetch,
  }

  async function handle(method: string, path: string, query: URLSearchParams, headers: Record<string, string>, body: Record<string, never> | undefined): Promise<unknown> {
    if (method === 'POST' && path === '/auth/token') {
      const { code, codeVerifier, redirectUri, device } = body as unknown as { code: string; codeVerifier: string; redirectUri: string; device: { name: string; platform: string; publicKey: string } }, asked = codes.get(code)
      codes.delete(code)
      const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      if (!asked || asked.challenge !== challenge || asked.redirectUri !== redirectUri) throw new Refusal(400, 'invalid_code')
      phones.push({ id: crypto.randomUUID(), name: device.name, token: `token-${phones.length}`, publicKey: device.publicKey, state: 'pending', notices: null })
      return { token: world.phone().token, account, device: { id: world.phone().id, state: 'pending' } }
    }
    const phone = phones.find(({ token }) => headers.Authorization === `Bearer ${token}`)
    if (!phone) throw new Refusal(401, 'signed_out')
    if (path === '/me' && method === 'GET') return {
      account, device: { id: phone.id, state: phone.state, kind: 'phone' }, ...(features ? { features } : {}), recovery: null,
      ...(phone.state === 'pending' ? { approvers: [...computers.values()].filter(({ state }) => state === 'approved').map(({ id, name, keys }) => ({ id, name, publicKey: base64(keys.publicKey) })) } : {}),
    }
    if (method === 'DELETE' && path === `/devices/${phone.id}`) { phones.splice(phones.indexOf(phone), 1); return undefined }
    if (phone.state !== 'approved') throw new Refusal(403, 'device_pending')
    const picture = /^\/pictures(?:\/([^/]+))?$/.exec(path)
    if (picture && features?.includes('pictures')) {
      if (method === 'POST') {
        const { id, to, body: sealed } = body as unknown as { id: string; to: string; body: string }
        if (computers.get(to)?.state !== 'approved') throw new Refusal(404, 'not_found')
        pictures.set(id, { to, body: sealed, reply: null })
        return { id, expiresAt: 0 }
      }
      const kept = pictures.get(picture[1]!)
      if (method === 'DELETE') { if (kept) kept.isGone = true; return { gone: true } }
      if (!kept || kept.isGone) throw new Refusal(404, 'not_found')
      // The computer answers when it looks, which is now, if it is on.
      if (kept.reply === null && gives) {
        const place = { accountId: account.id, pictureId: picture[1]! }, own = { ...computers.get(kept.to)!.keys, id: kept.to }, to = { id: phone.id, publicKey: bytes(phone.publicKey) }
        kept.reply = base64(await sealPicture(writePictures(gives(readAsk(await openPicture(bytes(kept.body), own, to, { ...place, what: 'ask' }))!)), own, to, { ...place, what: 'answer' }))
      }
      return { body: kept.reply }
    }
    const order = /^\/orders\/([^/]+)$/.exec(path)?.[1]
    if (path === '/orders' && method === 'POST') {
      const { id, to, urgent, body: sealed, expiresInMs } = body as unknown as Mail, before = mail.get(id)
      if (before) { if (before.from !== phone.id || before.body !== sealed || before.to !== to) throw new Refusal(409, 'order_exists'); return { id, state: before.state, expiresAt: 0 } }
      if (computers.get(to)?.state !== 'approved') throw new Refusal(404, 'not_found')
      if (expiresInMs < 60_000 || expiresInMs > 24 * 3_600_000) throw new Refusal(400, 'bad_request')
      if ([...mail.values()].filter(one => one.state === 'waiting' && one.to === to && one.from === phone.id && !one.urgent).length >= 10 && !urgent) throw new Refusal(429, 'too_many_orders')
      mail.set(id, { id, from: phone.id, to, urgent, state: 'waiting', body: sealed, reply: null, expiresInMs, changed: ++counted })
      return { id, state: 'waiting', expiresAt: 0 }
    }
    if (order && method === 'DELETE') {
      const mine = mail.get(order)
      if (mine?.from !== phone.id) throw new Refusal(404, 'not_found')
      if (mine.state === 'waiting') Object.assign(mine, { state: 'cancelled', changed: ++counted })
      return { cancelled: mine.state === 'cancelled' }
    }
    if (path === '/orders' && method === 'GET') {
      const from = Math.max(Number(query.get('since')), Number(query.get('after') ?? 0)), later = [...mail.values()].filter(one => one.from === phone.id && one.changed > from).sort((a, b) => a.changed - b.changed), sent = later.slice(0, Math.min(50, page))
      return { waiting: [], sent: sent.map(({ id, to, urgent, state, reply, changed }) => ({ id, to, urgent, state, reply, createdAt: NOW, expiresAt: NOW, changedAt: changed })), since: sent.at(-1)?.changed ?? from, more: later.length > sent.length }
    }
    if (path === '/notices' && features?.includes('notices')) {
      if (method === 'DELETE') { phone.notices = null; return { changedAt: null, kept: [] } }
      const { boxes, passes } = body as unknown as Left, kept = boxes.filter(({ to }) => computers.get(to)?.state === 'approved').map(({ to }) => to).sort(), changedAt = clock + ++changes
      phone.notices = kept.length ? { boxes: boxes.filter(({ to }) => kept.includes(to)), passes, changedAt } : null
      return { changedAt, kept }
    }
    if (method !== 'GET') throw new Refusal(403, 'computers_only')
    if (path === '/devices') return { devices: [...[...computers.values()].map(({ keys, ...computer }) => ({ ...computer, kind: 'computer', publicKey: base64(keys.publicKey) })), ...phones.map(({ id, name, publicKey, state, notices }) => ({
      id, name, publicKey, state, kind: 'phone', platform: 'web', seenAt: clock, ...(id === phone.id && features?.includes('notices') ? { notices: notices && { changedAt: notices.changedAt, to: notices.boxes.map(({ to }) => to).sort() } } : {}),
    }))] }
    if (path === '/profiles') return { mail: null, profiles: await Promise.all([...profiles.values()].map(async ({ id, name, keys, format, seq, tags: known, envelopes }) => ({
      id, format, keyVersion: keys.version, keyId: await keyId(id, keys), seq, tag: known.get(seq), role: 'owner', sealedName: base64(await (await profileCipher(id, keys)).sealName(name)), sealedKey: null, sealedBy: null, ...envelopes.get(phone.id),
    }))) }
    const profile = profiles.get(/^\/profiles\/([^/]+)\/changes$/.exec(path)?.[1] ?? '')
    if (!profile) throw new Refusal(404, 'not_found')
    const since = Number(query.get('since')), past = Number(query.get('past') ?? since), tag = query.get('tag')
    if (past > profile.seq || (tag && profile.tags.get(past) !== tag)) throw new Refusal(409, 'rewound')
    const later = [...profile.records].map(([id, record]) => ({ id, ...record })).filter(({ seq }) => seq > since).sort((a, b) => a.seq - b.seq), records = later.slice(0, page), more = later.length > page, until = more ? records.at(-1)!.seq : profile.seq
    return {
      seq: until, more, ...(more ? { tag: null, past: { since: profile.seq, tag: profile.tags.get(profile.seq) } } : { tag: profile.tags.get(profile.seq) }), format: profile.format, keyVersion: profile.keys.version, keyId: await keyId(profile.id, profile.keys),
      records, claims: [...profile.claims].filter(([, { seq }]) => seq > since && seq <= until).map(([id, { device }]) => ({ id, device, epoch: 1 })),
    }
  }
  return world
}
export type Account = Awaited<ReturnType<typeof createAccount>>
