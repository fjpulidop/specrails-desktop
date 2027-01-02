/** A phone for tests, as the web app on it does things: it asks to come in, shows its letters, reads what it was given, and asks a computer for things, and lets it tell it things while it is closed. */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'crypto'
import type { SealedContent } from '../domain/contract'
import { createKeyPair, enteringLetters, openProfileKeys, openReply, phoneCipher, sealNotices, sealOrder, sealPass, type ProfileKeys } from '../domain/encryption'
import type { NoticeBox } from '../domain/notice-box'
import { isUrgent, lifeOf, readReply, writeOrder, type Order, type OrderReply, type OrderSays } from '../domain/orders'
import { createCloudApi } from '../runtime/cloud-api'
import { readSealed } from '../runtime/sealed'
import { WEB_APP, type FakeCloud } from './fake-cloud'

const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

export interface TestPhone {
  id: string
  /** The ones it shows for a computer that could let it in. */
  letters(computerId: string): Promise<string>
  /** The person compared on it the letters of a computer that is in, or came in later. */
  compared(computerId: string, publicKey: string): void
  /** What it was given of a profile, by a computer whose letters were compared. Null: nothing. */
  keys(profileId: string, computerId: string): Promise<ProfileKeys | null>
  /** Everything in a profile, as it reads it. */
  read(profileId: string, computerId: string): Promise<SealedContent[]>
  /** It asks that computer for something of a project of the cloud. What it answers: the id of the order. */
  ask(computerId: string, place: { profile: string; project: string }, says: OrderSays): Promise<string>
  /** The same without leaving it anywhere. */
  seal(computerId: string, place: { profile: string; project: string }, says: OrderSays): Promise<{ id: string; body: string }>
  /** Leaves in the mailbox one that is sealed already. */
  mail(computerId: string, sealed: { id: string; body: string }, kind: OrderSays['kind']): Promise<void>
  /** What a computer said of it over a direct line. */
  opens(computerId: string, order: string, body: string): Promise<OrderReply | null>
  /** What it has to say first over the direct line that it asked for last. Null: it got none. */
  pass(): Promise<string | null>
  /** Its page is in front of somebody, and looks at what is new. */
  looks(): Promise<void>
  /** The last thing that computer said of it, or null. */
  heard(order: string): Promise<OrderReply | null>
  /** It lets those computers, and nobody else, tell it things: a box for each one, and the passes of the days that come. What it left. */
  leave(computers: string[], change?: Leaving): Promise<{ n: number; box: NoticeBox }>
  /** It wants no notices any more. */
  leaveNothing(): Promise<void>
}
export interface Leaving {
  /** Without it, one more than the last time. */
  n?: number
  /** What is different in the box, also when it is wrong. */
  box?: { [Field in keyof NoticeBox]?: unknown }
  /** What is different only in the box of one of them. */
  only?: { [computer: string]: { [Field in keyof NoticeBox]?: unknown } }
  /** From when the first pass is good, by the clock of the server. The next ones, every 22 hours. */
  from?: number
}
const HOUR_MS = 3_600_000
/** The app leaves 45. */
const PASSES = 4
/** What a browser gives when the person says yes, and the key that the phone signs with. */
function subscribe(): { box: Omit<NoticeBox, 'test'>; pass(from: number): string } {
  const random = (many: number): string => randomBytes(many).toString('base64url'), browser = generateKeyPairSync('ec', { namedCurve: 'P-256' }), own = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const raw = ({ publicKey }: typeof own): string => { const { x, y } = publicKey.export({ format: 'jwk' }); return Buffer.concat([Buffer.of(4), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]).toString('base64url') }
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return {
    box: { v: 1, endpoint: `https://fcm.googleapis.com/fcm/send/${random(16)}`, p256dh: raw(browser), auth: random(16), publicKey: raw(own), passKey: random(32), topicKey: random(32), app: WEB_APP, lang: 'en', names: true },
    pass(from) { const said = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: 'https://fcm.googleapis.com', exp: Math.floor((from + 23 * HOUR_MS) / 1000), sub: 'https://specrails.dev' })}`; return `${said}.${sign('sha256', Buffer.from(said), { key: own.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}` },
  }
}
export async function phone(cloud: FakeCloud, name = 'Phone', person?: string): Promise<TestPhone> {
  const own = await createKeyPair(), verifier = randomBytes(32).toString('base64url')
  const asked = new URLSearchParams({ redirect_uri: WEB_APP, state: randomBytes(16).toString('hex'), code_challenge: createHash('sha256').update(verifier).digest('base64url') })
  const { code } = cloud.signIn(`${cloud.url}/v1/auth/authorize?${asked}`, person)
  let token: string | null = null
  const api = createCloudApi({ server: () => cloud.url, token: () => token, fetch: cloud.fetch })
  const given = await api.token({ code: code!, codeVerifier: verifier, redirectUri: WEB_APP, device: { name, platform: 'web', publicKey: Buffer.from(own.publicKey).toString('base64') } })
  token = given.token
  /** The first key seen of each computer, as the person compared it. */
  const seen = new Map<string, string>()
  const keyOf = async (id: string): Promise<Uint8Array> => {
    for (const { id, publicKey } of (await api.me()).approvers ?? []) if (!seen.has(id)) seen.set(id, publicKey)
    return bytes(seen.get(id)!)
  }
  let seq = 0, number = 0, last: string | null = null
  const subscription = subscribe()
  async function notices(method: 'POST' | 'DELETE', sent?: object): Promise<void> {
    const { status } = await cloud.fetch(`${cloud.url}/v1/notices`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(sent && { body: JSON.stringify(sent) }) })
    if (status !== 200) throw new Error(`the notices were answered with ${status}`)
  }
  const self: TestPhone = {
    id: given.device.id,
    letters: async computerId => enteringLetters({ publicKey: await keyOf(computerId) }, { publicKey: own.publicKey, kind: 'phone' }, given.account.id),
    compared: (id, publicKey) => { seen.set(id, publicKey) },
    async keys(profileId, computerId) {
      const listed = (await api.profiles()).find(({ id }) => id === profileId)
      return listed?.sealedKey ? openProfileKeys(bytes(listed.sealedKey), { ...own, recipientId: given.device.id, kind: 'phone' }, { publicKey: await keyOf(computerId) }, profileId, listed.keyVersion) : null
    },
    async read(profileId, computerId) {
      const cipher = await phoneCipher(profileId, (await self.keys(profileId, computerId))!), { records } = await api.changes(profileId, 0, null)
      return Promise.all(records.map(async ({ id, rev, body, keyVersion }) => readSealed(new TextDecoder().decode(await cipher.open(id, rev, bytes(body), keyVersion)))))
    },
    async seal(computerId, place, says) {
      const id = randomUUID(), at = cloud.now(), content = writeOrder({ v: 1, seq: seq = Math.max(at, seq + 1), at, expiresAt: at + lifeOf(says.kind), ...place, ...says } as Order)
      const body = await sealOrder(content, { ...own, id: given.device.id }, { id: computerId, publicKey: await keyOf(computerId) }, { accountId: given.account.id, orderId: id })
      return { id, body: Buffer.from(body).toString('base64') }
    },
    async ask(computerId, place, says) { const sealed = await self.seal(computerId, place, says); await self.mail(computerId, sealed, says.kind); return last = sealed.id },
    pass: async () => last === null ? null : (await self.heard(last))?.pass ?? null,
    async looks() { await api.profiles() },
    async mail(computerId, { id, body }, kind) { await api.sendOrder({ id, to: computerId, urgent: isUrgent(kind), body, expiresInMs: lifeOf(kind) }) },
    async opens(computerId, order, body) { return readReply((await openReply(bytes(body), { ...own, id: given.device.id }, { id: computerId, publicKey: await keyOf(computerId) }, { accountId: given.account.id, orderId: order })).content) },
    async heard(order) {
      const found = (await api.orders(0)).sent.find(({ id }) => id === order)
      return found?.reply ? readReply((await openReply(bytes(found.reply), { ...own, id: given.device.id }, { id: found.to, publicKey: await keyOf(found.to) }, { accountId: given.account.id, orderId: order })).content) : null
    },
    async leave(computers, { n = number + 1, box: change = {}, only = {}, from = cloud.now() - 5 * 60_000 } = {}) {
      number = n
      const accountId = given.account.id, box = { ...subscription.box, ...change } as NoticeBox, text = (sealed: Uint8Array): string => Buffer.from(sealed).toString('base64')
      const boxes = await Promise.all(computers.map(async to => ({ to, body: text(await sealNotices(new TextEncoder().encode(JSON.stringify({ ...box, ...only[to] })), { ...own, id: given.device.id }, { id: to, publicKey: await keyOf(to) }, accountId, n)) })))
      const passes = await Promise.all(Array.from({ length: PASSES }, async (_, index) => { const start = from + index * 22 * HOUR_MS; return { from: start, body: text(await sealPass(subscription.pass(start), new Uint8Array(Buffer.from(box.passKey, 'base64url')), { accountId, phoneId: given.device.id, n, from: start })) } }))
      await notices('POST', { boxes, passes })
      return { n, box }
    },
    leaveNothing: () => notices('DELETE'),
  }
  return self
}
