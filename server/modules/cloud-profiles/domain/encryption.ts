/**
 * The encryption every client uses, so that the server only ever holds what it cannot read.
 * WebCrypto and nothing else: the same file runs in Desktop and in a browser.
 *
 * - A profile has a random key. Records are sealed with it, and even their names are hidden behind it.
 * - The key changes when a device is removed. From version 2 there is another one beside it, only for computers: what is written
 *   carries a mark made with it, so that nobody who may only read can pass off anything as written by a computer.
 * - Each device has its own key pair. The profile's keys travel sealed for each device, by a device it trusts.
 * - The recovery code is one more recipient: it opens the private key of a pair kept, sealed, on the server.
 * - Two devices also write to each other: an order, its replies. Nobody else can read them, or make them.
 * - A phone leaves each computer a box with how to tell it something while it is closed, and the passes to do it.
 *
 * Sealed keys prove who sealed them. Otherwise the server could hand out a key of its own and read what is written with it.
 */
type Bytes = Uint8Array<ArrayBuffer>
const { subtle } = globalThis.crypto
const utf8 = (text: string): Bytes => new TextEncoder().encode(text)
const random = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length))
const join = (...parts: Uint8Array[]): Bytes => {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { whole.set(part, at); at += part.length }
  return whole
}
const VERSION = 'specrails-cloud/1'
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const
const PUBLIC_KEY_BYTES = 65, IV_BYTES = 12, KEY_BYTES = 32, MARK_BYTES = 32
const NONE = new Uint8Array()

/** What a sealed value is for. It only opens in the same place, so the server cannot swap one for another. */
type Context = readonly (string | number)[]
const label = (context: Context): Bytes => utf8(JSON.stringify([VERSION, ...context]))

async function derive(secret: Uint8Array, salt: Uint8Array, context: Context): Promise<Bytes> {
  const key = await subtle.importKey('raw', join(secret), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: join(salt), info: label(context) }, key, 256))
}
const aes = (key: Uint8Array): Promise<CryptoKey> => subtle.importKey('raw', join(key), 'AES-GCM', false, ['encrypt', 'decrypt'])
const hmac = (key: Uint8Array): Promise<CryptoKey> => subtle.importKey('raw', join(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

async function seal(key: CryptoKey, content: Uint8Array, context: Context): Promise<Bytes> {
  const iv = random(IV_BYTES)
  return join(iv, new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(context) }, key, join(content))))
}
async function open(key: CryptoKey, sealed: Uint8Array, context: Context): Promise<Bytes> {
  const bytes = join(sealed)
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: label(context) }, key, bytes.subarray(IV_BYTES)))
}

/** A phone reads and sends orders. A computer also writes, and lets others in. */
export type DeviceKind = 'computer' | 'phone'
/** The private half as bytes, or as a key of WebCrypto that never comes out, which is what a browser keeps. */
export interface OwnKeys { publicKey: Uint8Array; privateKey: Uint8Array | CryptoKey }
export interface KeyPair extends OwnKeys { publicKey: Bytes; privateKey: Bytes }

export async function createKeyPair(): Promise<KeyPair> {
  const pair = await subtle.generateKey(CURVE, true, ['deriveBits'])
  return { publicKey: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)), privateKey: new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey)) }
}
/** For a browser: a private half that no script can copy. IndexedDB keeps it as it is. */
export async function createLockedKeyPair(): Promise<OwnKeys & { publicKey: Bytes; privateKey: CryptoKey }> {
  const pair = await subtle.generateKey(CURVE, false, ['deriveBits'])
  return { publicKey: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)), privateKey: pair.privateKey }
}

const readPrivateKey = async ({ privateKey }: OwnKeys): Promise<CryptoKey> => ArrayBuffer.isView(privateKey) ? subtle.importKey('pkcs8', join(privateKey), CURVE, false, ['deriveBits']) : privateKey

async function agree(privateKey: CryptoKey, publicKey: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', join(publicKey), CURVE, false, []) }, privateKey, 256))
}

/** Only the owner of the private key opens it, and only `shared`, a secret of the two, could have sealed it. The first bytes are a public key used once. */
async function sealFor(recipient: Uint8Array, shared: Uint8Array, content: Uint8Array, context: Context): Promise<Bytes> {
  const once = await subtle.generateKey(CURVE, true, ['deriveBits'])
  const oncePublic = new Uint8Array(await subtle.exportKey('raw', once.publicKey))
  const key = await derive(join(await agree(once.privateKey, recipient), shared), join(oncePublic, recipient), context)
  return join(oncePublic, await seal(await aes(key), content, context))
}
async function openAs(own: OwnKeys, shared: Uint8Array, sealed: Uint8Array, context: Context): Promise<Bytes> {
  const oncePublic = sealed.subarray(0, PUBLIC_KEY_BYTES)
  const key = await derive(join(await agree(await readPrivateKey(own), oncePublic), shared), join(oncePublic, own.publicKey), context)
  return open(await aes(key), sealed.subarray(PUBLIC_KEY_BYTES), context)
}

/** The keys of a profile at one version. */
export interface ProfileKeys {
  version: number
  /** Seals the content. */
  key: Bytes
  /** Gives the ids. It comes from the key of version 1 and stays the same for ever, so that no id ever changes. */
  names: Bytes
  /** Marks what is written. A phone does not have it, and version 1 has none: null in both. */
  writers: Bytes | null
}
export const createProfileKey = (): Bytes => random(KEY_BYTES)
/** Version 1, which every profile starts with, is one key for everything. */
export const firstKeys = async (profileId: string, key: Uint8Array): Promise<ProfileKeys> => ({ version: 1, key: join(key), names: await derive(key, NONE, ['ids', profileId]), writers: null })
/** New ones, that owe nothing to the ones before except the ids. */
export function nextKeys(current: ProfileKeys, version: number): ProfileKeys {
  if (!Number.isSafeInteger(version) || version <= current.version) throw new Error('a new key takes a higher version')
  return { version, key: random(KEY_BYTES), names: current.names, writers: random(KEY_BYTES) }
}
/**
 * Which key it is, for anyone to see: two computers may give the same version to different ones. What a computer receives is the key
 * of the profile only if it gives the id that the server says. Version 1 has none, and requests leave it out.
 */
export const keyId = async (profileId: string, { version, key }: ProfileKeys): Promise<string | null> =>
  version === 1 ? null : Array.from((await derive(key, NONE, ['key-id', profileId])).subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('')

/** What a device is given: 32 bytes at version 1, and after it 96 for a computer or the recovery key, 64 for a phone. */
function packed({ version, key, names, writers }: ProfileKeys, kind: DeviceKind): Bytes {
  if (version === 1) {
    if (kind === 'phone') throw new Error('version 1 has nothing to tell a phone from a computer')
    return key
  }
  if (!writers) throw new Error('only a computer gives the keys')
  return kind === 'phone' ? join(key, names) : join(key, names, writers)
}
const envelope = (profileId: string, keyVersion: number, recipientId: string): Context => ['envelope', profileId, keyVersion, recipientId]
/**
 * `from` is the pair of the device that seals, or what the computers share to seal for the recovery key. `kind` is the one the
 * person compared, never what the server says: a phone that passed for a computer would be given the writers' key.
 */
export async function sealProfileKeys(keys: ProfileKeys, from: OwnKeys | RecoverySeal, to: { publicKey: Uint8Array; recipientId: string; kind: DeviceKind }, profileId: string): Promise<Bytes> {
  const shared = 'seal' in from ? from.seal : await agree(await readPrivateKey(from), to.publicKey)
  return sealFor(to.publicKey, shared, packed(keys, to.kind), envelope(profileId, keys.version, to.recipientId))
}
/** Fails unless `from`, whose key the person has compared, sealed it, and it holds exactly what one's own kind is given. */
export async function openProfileKeys(sealed: Uint8Array, own: OwnKeys & { recipientId: string; kind: DeviceKind }, from: { publicKey: Uint8Array } | RecoverySeal, profileId: string, keyVersion: number): Promise<ProfileKeys> {
  const shared = 'seal' in from ? from.seal : await agree(await readPrivateKey(own), from.publicKey)
  const opened = await openAs(own, shared, sealed, envelope(profileId, keyVersion, own.recipientId)), phone = own.kind === 'phone'
  if (opened.length !== KEY_BYTES * (keyVersion === 1 ? 1 : phone ? 2 : 3) || (phone && keyVersion === 1)) throw new Error('not the keys that this device is given')
  if (keyVersion === 1) return firstKeys(profileId, opened)
  return { version: keyVersion, key: opened.slice(0, KEY_BYTES), names: opened.slice(KEY_BYTES, 2 * KEY_BYTES), writers: phone ? null : opened.slice(2 * KEY_BYTES) }
}
/** Kept by the computers in a sealed record, next to the recovery public key: any of them can add a new profile to the code. */
export interface RecoverySeal { seal: Bytes }

/** For computers only: what a phone also receives, but must not open, is sealed under a key that comes from the writers' one. */
function computersKey(purpose: string, { version, writers }: ProfileKeys, profileId: string): Promise<CryptoKey> {
  if (!writers) throw new Error('only for a computer, and from version 2')
  return derive(writers, NONE, [purpose, profileId, version]).then(aes)
}
/**
 * How the seal goes in that record from version 2, because phones read it too: with the seal and the help of the server, a phone
 * could make up the keys that whoever enters with the code is given.
 */
export async function hideRecoverySeal({ seal: secret }: RecoverySeal, keys: ProfileKeys, profileId: string): Promise<Bytes> {
  return seal(await computersKey('recovery-seal', keys, profileId), secret, ['recovery-seal', profileId, keys.version])
}
export async function openRecoverySeal(hidden: Uint8Array, keys: ProfileKeys, profileId: string): Promise<RecoverySeal> {
  return { seal: await open(await computersKey('recovery-seal', keys, profileId), hidden, ['recovery-seal', profileId, keys.version]) }
}

/** What goes with the keys of a version. */
export interface Keyring {
  /** The devices that had been removed when these keys were made: they do not have them. */
  out: string[]
  /** The keys before these, to open what is still sealed with them. */
  old: { version: number; key: Bytes }[]
}
export async function sealKeyring({ out, old }: Keyring, keys: ProfileKeys, profileId: string): Promise<Bytes> {
  return seal(await computersKey('keyring', keys, profileId), utf8(JSON.stringify({ out, old: old.map(({ version, key }) => ({ version, key: base64(key) })) })), ['keyring', profileId, keys.version])
}
/** Keys whose ring does not open are not used. */
export async function openKeyring(sealed: Uint8Array, keys: ProfileKeys, profileId: string): Promise<Keyring> {
  const { out, old } = JSON.parse(new TextDecoder().decode(await open(await computersKey('keyring', keys, profileId), sealed, ['keyring', profileId, keys.version]))) as { out: string[]; old: { version: number; key: string }[] }
  const ring = { out, old: old.map(({ version, key }) => ({ version, key: Uint8Array.from(atob(key), character => character.charCodeAt(0)) })) }
  if (!Array.isArray(out) || out.some(id => typeof id !== 'string') || ring.old.some(({ version, key }) => !Number.isSafeInteger(version) || key.length !== KEY_BYTES)) throw new Error('not a keyring')
  return ring
}

/** The record is not broken: its key has not arrived, or it is no longer the one of the profile. */
export class KeyNotHeld extends Error { constructor(readonly version: number) { super(`the key of version ${version} is not at hand`) } }

export interface ProfileCipher {
  /** The version of the key it seals with. */
  readonly version: number
  /** The id a record or a claim has on the server, from its readable name (`atlas/spec/16`). */
  id(name: string): Promise<string>
  /** `rev` is the revision the record will have once written, so that an old version cannot be passed off as the last one. */
  seal(id: string, rev: number, content: Uint8Array): Promise<Bytes>
  /**
   * `version` is the one the record says: under any but the current one it fails with `KeyNotHeld`. A computer also refuses what
   * does not carry the writers' mark. A phone cannot check it.
   */
  open(id: string, rev: number, sealed: Uint8Array, version: number): Promise<Bytes>
  /** What an earlier key seals proves nothing, because the devices that were removed have it too: it is only good to compare it with the copy that was already here. */
  openOlder(id: string, rev: number, sealed: Uint8Array, version: number): Promise<Bytes>
  sealName(name: string): Promise<Bytes>
  openName(sealed: Uint8Array): Promise<string>
}

/** `old`: the keys of the ring. Without them it opens only what the current one seals. */
export async function profileCipher(profileId: string, keys: ProfileKeys, old: Keyring['old'] = []): Promise<ProfileCipher> {
  // Without it nothing could be told from what a phone makes up: never taken for granted, however it got lost.
  if (keys.version > 1 && !keys.writers) throw new Error("the writers' key is missing")
  return cipherOf(profileId, keys, old)
}
/** What a phone does with a profile: it reads. */
export async function phoneCipher(profileId: string, { version, key, names }: ProfileKeys): Promise<Pick<ProfileCipher, 'version' | 'id' | 'open' | 'openName'>> {
  const { id, open, openName } = await cipherOf(profileId, { version, key, names, writers: null }, [])
  return { version, id, open, openName }
}
async function cipherOf(profileId: string, { version, key, names, writers }: ProfileKeys, old: Keyring['old']): Promise<ProfileCipher> {
  const contentKey = async (from: Uint8Array): Promise<CryptoKey> => aes(await derive(from, NONE, ['content', profileId]))
  const [content, ids, marks] = await Promise.all([contentKey(key), hmac(names), version > 1 && writers && derive(writers, NONE, ['writers', profileId]).then(hmac)])
  /** The mark covers where it goes, the version and the sealed bytes, as they are. */
  const marked = (place: Context, sealed: Uint8Array): Bytes => join(label(['mark', ...place, version]), sealed)
  const sealWith = async (bytes: Uint8Array, place: Context): Promise<Bytes> => {
    const sealed = await seal(content, bytes, place)
    return marks ? join(sealed, new Uint8Array(await subtle.sign('HMAC', marks, marked(place, sealed)))) : sealed
  }
  const openWith = async (whole: Uint8Array, place: Context): Promise<Bytes> => {
    if (version === 1) return open(content, whole, place)
    const sealed = whole.subarray(0, -MARK_BYTES)
    if (marks && !await subtle.verify('HMAC', marks, join(whole.subarray(-MARK_BYTES)), marked(place, sealed))) throw new Error('not written by a computer of this profile')
    return open(content, sealed, place)
  }
  const record = (id: string, rev: number): Context => ['record', profileId, id, rev]
  return {
    version,
    id: async name => base64url(new Uint8Array(await subtle.sign('HMAC', ids, utf8(name)))),
    seal: (id, rev, bytes) => sealWith(bytes, record(id, rev)),
    open: async (id, rev, sealed, of) => { if (of !== version) throw new KeyNotHeld(of); return openWith(sealed, record(id, rev)) },
    openOlder: async (id, rev, sealed, of) => {
      // More than one may have had that number: a server that goes back to a copy leaves two.
      const held = of < version ? old.filter(known => known.version === of) : [], bytes = of === 1 ? sealed : sealed.subarray(0, -MARK_BYTES)
      if (!held.length) throw new KeyNotHeld(of)
      return Promise.any(held.map(async known => open(await contentKey(known.key), bytes, record(id, rev))))
    },
    sealName: name => sealWith(utf8(name), ['name', profileId]),
    openName: async sealed => new TextDecoder().decode(await openWith(sealed, ['name', profileId])),
  }
}

/** One of two devices that write to each other. `id` is the one it has in the account. */
export interface Peer { id: string; publicKey: Uint8Array }
/** The order they write about. */
export interface OrderPlace { accountId: string; orderId: string }

// The size of a message says what it is about. All of them have one of these.
const PADDED = [1, 4, 16, 64].map(kilobytes => kilobytes * 1024)
export const LENGTH_BYTES = 4
const uint32 = (value: number): Bytes => { const bytes = new Uint8Array(LENGTH_BYTES); new DataView(bytes.buffer).setUint32(0, value); return bytes }
const readUint32 = (bytes: Uint8Array): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
/** What fits in an order or a reply. */
export const ORDER_BYTES = PADDED.at(-1)! - LENGTH_BYTES
function pad(content: Uint8Array, sizes = PADDED): Bytes {
  const size = sizes.find(size => content.length + LENGTH_BYTES <= size)
  if (!size) throw new Error('too long')
  return join(uint32(content.length), content, new Uint8Array(size - LENGTH_BYTES - content.length))
}
function unpad(padded: Uint8Array, sizes = PADDED): Bytes {
  if (!sizes.includes(padded.length) || readUint32(padded) > padded.length - LENGTH_BYTES) throw new Error('not a padded message')
  return padded.slice(LENGTH_BYTES, LENGTH_BYTES + readUint32(padded)) as Bytes
}

const order = ({ accountId, orderId }: OrderPlace, from: string, to: string): Context => ['order', accountId, orderId, from, to]
/** Only `to` opens it, and only `own` could have sealed it: that is how a computer knows who orders. Sent again, it is these same bytes. */
export async function sealOrder(content: Uint8Array, own: OwnKeys & Peer, to: Peer, place: OrderPlace): Promise<Bytes> {
  return sealFor(to.publicKey, await agree(await readPrivateKey(own), to.publicKey), pad(content), order(place, own.id, to.id))
}
/** `from`: the device that the server names, with the key that the person compared here. */
export async function openOrder(sealed: Uint8Array, own: OwnKeys & Peer, from: Peer, place: OrderPlace): Promise<Bytes> {
  return unpad(await openAs(own, await agree(await readPrivateKey(own), from.publicKey), sealed, order(place, from.id, own.id)))
}
const reply = ({ accountId, orderId }: OrderPlace, from: string, to: string, n: number): Context => ['reply', accountId, orderId, from, to, n]
/** `n` grows with each reply to the same order. It travels in front, so that whoever ordered knows an old one from the last. */
export async function sealReply(content: Uint8Array, own: OwnKeys & Peer, to: Peer, place: OrderPlace, n: number): Promise<Bytes> {
  return join(uint32(n), await sealFor(to.publicKey, await agree(await readPrivateKey(own), to.publicKey), pad(content), reply(place, own.id, to.id, n)))
}
/** Whoever ordered refuses an `n` that is not above the last one it had. */
export async function openReply(sealed: Uint8Array, own: OwnKeys & Peer, from: Peer, place: OrderPlace): Promise<{ n: number; content: Bytes }> {
  const n = readUint32(sealed)
  return { n, content: unpad(await openAs(own, await agree(await readPrivateKey(own), from.publicKey), sealed.subarray(LENGTH_BYTES), reply(place, from.id, own.id, n))) }
}

// Always the same size, whatever they carry.
/** The pictures on their way that they write about. `ask`: what a phone asks for. `sent`: one of its own. `answer`: what a computer gives it. */
export interface PicturePlace { accountId: string; pictureId: string; what: 'ask' | 'sent' | 'answer' }
const ASKED = [1024, 4096], PICTURES = [16, 64, 256, 1024].map(kilobytes => kilobytes * 1024)
const pictureSizes = ({ what }: PicturePlace): number[] => what === 'ask' ? ASKED : PICTURES
/** What fits at once. */
export const PICTURE_BYTES = PICTURES.at(-1)! - LENGTH_BYTES
const pictures = ({ accountId, pictureId, what }: PicturePlace, from: string, to: string): Context => ['picture', accountId, pictureId, what, from, to]
export async function sealPicture(content: Uint8Array, own: OwnKeys & Peer, to: Peer, place: PicturePlace): Promise<Bytes> {
  return sealFor(to.publicKey, await agree(await readPrivateKey(own), to.publicKey), pad(content, pictureSizes(place)), pictures(place, own.id, to.id))
}
export async function openPicture(sealed: Uint8Array, own: OwnKeys & Peer, from: Peer, place: PicturePlace): Promise<Bytes> {
  return unpad(await openAs(own, await agree(await readPrivateKey(own), from.publicKey), sealed, pictures(place, from.id, own.id)), pictureSizes(place))
}

const BOX = [2048], PASS = [512]
const notices = (accountId: string, phoneId: string, computerId: string, n: number): Context => ['notices', accountId, phoneId, computerId, n]
/**
 * What a phone leaves for one computer: only `to` opens it, and only the phone could have sealed it. `n` grows each time that the phone
 * leaves its boxes, and is the same in all of them. It travels in front, so that the computer knows an old one from the last.
 */
export async function sealNotices(content: Uint8Array, own: OwnKeys & Peer, to: Peer, accountId: string, n: number): Promise<Bytes> {
  return join(uint32(n), await sealFor(to.publicKey, await agree(await readPrivateKey(own), to.publicKey), pad(content, BOX), notices(accountId, own.id, to.id, n)))
}
/**
 * `from`: the phone that the server names, with the key that the person compared here. With the one that the server lists, it could make
 * up a phone of its own. The computer refuses an `n` below the highest that it has taken from that phone.
 */
export async function openNotices(sealed: Uint8Array, own: OwnKeys & Peer, from: Peer, accountId: string): Promise<{ n: number; content: Bytes }> {
  const n = readUint32(sealed)
  return { n, content: unpad(await openAs(own, await agree(await readPrivateKey(own), from.publicKey), sealed.subarray(LENGTH_BYTES), notices(accountId, from.id, own.id, n)), BOX) }
}

/** Where a pass goes: the phone that signed it, the number of the boxes that carry its key, and from when it is good. */
export interface PassPlace { accountId: string; phoneId: string; n: number; from: number }
const pass = ({ accountId, phoneId, n, from }: PassPlace): Context => ['notice-pass', accountId, phoneId, n, from]
/**
 * What the phone signs for its computers to send with. One seal for all of them: the key, of 32 bytes, goes in each box. The server
 * gives them out one at a time, and can use none.
 */
export async function sealPass(jwt: string, passKey: Uint8Array, place: PassPlace): Promise<Bytes> {
  return seal(await aes(passKey), pad(utf8(jwt), PASS), pass(place))
}
export async function openPass(sealed: Uint8Array, passKey: Uint8Array, place: PassPlace): Promise<string> {
  return new TextDecoder().decode(unpad(await open(await aes(passKey), sealed, pass(place)), PASS))
}

/** A phone and a computer that also talk without the cloud. */
export interface DirectLink {
  accountId: string
  /** The ids the two have in the account. */
  computerId: string
  phoneId: string
  /** What names this very link, each side with what it knows by itself, and a random value of the phone. */
  link: readonly string[]
}
async function directKey(own: OwnKeys, other: { publicKey: Uint8Array }, { accountId, computerId, phoneId }: DirectLink): Promise<CryptoKey> {
  return hmac(await derive(await agree(await readPrivateKey(own), other.publicKey), NONE, ['direct', accountId, computerId, phoneId]))
}
/** The computer proves over a direct link which one of the account it is. Anyone else can say the same words, not make this. */
export async function directProof(own: OwnKeys, phone: { publicKey: Uint8Array }, link: DirectLink): Promise<Bytes> {
  return new Uint8Array(await subtle.sign('HMAC', await directKey(own, phone, link), label(link.link)))
}
export async function isDirectProof(proof: Uint8Array, own: OwnKeys, computer: { publicKey: Uint8Array }, link: DirectLink): Promise<boolean> {
  return subtle.verify('HMAC', await directKey(own, computer, link), join(proof), label(link.link))
}

// Without I, L, O and U: nothing to confuse when it is copied by hand.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
function spell(bytes: Uint8Array): string {
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  return bits.match(/.{5}/g)!.map(group => ALPHABET[parseInt(group, 2)]).join('').match(/.{4}/g)!.join('-')
}

interface RecoverySecrets { proof: Bytes; key: CryptoKey }
async function recoverySecrets(code: string, accountId: string): Promise<RecoverySecrets> {
  const clean = code.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
  if (clean.length !== 32 || [...clean].some(character => !ALPHABET.includes(character))) throw new Error('not a recovery code')
  const secret = utf8(clean), salt = utf8(accountId)
  const [proof, key] = await Promise.all([derive(secret, salt, ['recovery', 'proof']), derive(secret, salt, ['recovery', 'key'])])
  return { proof, key: await aes(key) }
}

/** 160 random bits: too many to guess, so it needs no slow password hashing. The code is shown once and never sent. */
export async function createRecovery(accountId: string): Promise<{ code: string; publicKey: Bytes; sealedKey: Bytes; proof: Bytes } & RecoverySeal> {
  const code = spell(random(20)), secret = random(32)
  const [pair, { proof, key }] = await Promise.all([createKeyPair(), recoverySecrets(code, accountId)])
  return { code, publicKey: pair.publicKey, proof, seal: secret, sealedKey: await seal(key, join(secret, pair.publicKey, pair.privateKey), ['recovery', accountId]) }
}
export const recoveryProof = async (code: string, accountId: string): Promise<Bytes> => (await recoverySecrets(code, accountId)).proof
/** The recovery key is given what a computer is. */
export async function openRecovery(code: string, accountId: string, sealedKey: Uint8Array): Promise<KeyPair & RecoverySeal & { recipientId: string; kind: 'computer' }> {
  const opened = await open((await recoverySecrets(code, accountId)).key, sealedKey, ['recovery', accountId])
  return { seal: opened.slice(0, 32), publicKey: opened.slice(32, 32 + PUBLIC_KEY_BYTES), privateKey: opened.slice(32 + PUBLIC_KEY_BYTES), recipientId: accountId, kind: 'computer' }
}

/**
 * The same letters on both screens mean that each has the other's real key. Half stands for each key, so a match cannot be found by
 * trying pairs, and each try is made slow: the server has minutes, not years. Each half is over both keys: by itself, a key with the
 * letters of a device that is already in could be looked for during months.
 */
async function letters(halves: readonly { publicKey: Uint8Array; salt: Context }[]): Promise<string> {
  return spell(join(...await Promise.all(halves.map(async ({ publicKey, salt }) => {
    const key = await subtle.importKey('raw', join(publicKey), 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: label(salt), iterations: 300_000 }, key, 40))
  }))))
}
/** One side of the letters. */
export interface Compared { publicKey: Uint8Array; kind: DeviceKind }
/** When a computer lets a device in. That it is a phone is part of what is spelled: the server cannot pass it off as a computer. */
export function enteringLetters(approver: { publicKey: Uint8Array }, newcomer: Compared, accountId: string): Promise<string> {
  const both = `${accountId} ${base64(approver.publicKey)} ${base64(newcomer.publicKey)}`, kind = newcomer.kind === 'phone' ? ['phone'] : []
  return letters([{ publicKey: approver.publicKey, salt: ['pairing', 'approver', both, ...kind] }, { publicKey: newcomer.publicKey, salt: ['pairing', 'newcomer', both, ...kind] }])
}
/** Between two that are already in, where none lets the other in: the keys put themselves in order, so both spell the same. */
export function lettersBetween(one: Compared, other: Compared, accountId: string): Promise<string> {
  const [first, second] = [one, other].map(({ publicKey, kind }) => ({ publicKey, kind, name: base64(publicKey) })).sort((a, b) => a.name < b.name ? -1 : 1) as [Compared & { name: string }, Compared & { name: string }]
  const both = [accountId, first.name, first.kind, second.name, second.kind]
  return letters([{ publicKey: first.publicKey, salt: ['between', 'first', ...both] }, { publicKey: second.publicKey, salt: ['between', 'second', ...both] }])
}

function base64(bytes: Uint8Array): string { return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) }
export const base64url = (bytes: Uint8Array): string => base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
