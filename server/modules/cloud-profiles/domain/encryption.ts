/**
 * The encryption every client uses, so that the server only ever holds what it cannot read.
 * WebCrypto and nothing else: the same file runs in Desktop and in a browser.
 *
 * - A profile has one random key. Records are sealed with it, and even their names are hidden behind it.
 * - Each device has its own key pair. The profile's key travels sealed for each device, by a device it trusts.
 * - The recovery code is one more recipient: it opens the private key of a pair kept, sealed, on the server.
 *
 * A sealed profile key proves who sealed it. Otherwise the server could hand out a key of its own and read what is written with it.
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
const PUBLIC_KEY_BYTES = 65, IV_BYTES = 12

/** What a sealed value is for. It only opens in the same place, so the server cannot swap one for another. */
type Context = readonly (string | number)[]
const label = (context: Context): Bytes => utf8(JSON.stringify([VERSION, ...context]))

async function derive(secret: Uint8Array, salt: Uint8Array, context: Context): Promise<Bytes> {
  const key = await subtle.importKey('raw', join(secret), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: join(salt), info: label(context) }, key, 256))
}
const aes = (key: Uint8Array): Promise<CryptoKey> => subtle.importKey('raw', join(key), 'AES-GCM', false, ['encrypt', 'decrypt'])

async function seal(key: CryptoKey, content: Uint8Array, context: Context): Promise<Bytes> {
  const iv = random(IV_BYTES)
  return join(iv, new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(context) }, key, join(content))))
}
async function open(key: CryptoKey, sealed: Uint8Array, context: Context): Promise<Bytes> {
  const bytes = join(sealed)
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: label(context) }, key, bytes.subarray(IV_BYTES)))
}

export interface KeyPair { publicKey: Bytes; privateKey: Bytes }

export async function createKeyPair(): Promise<KeyPair> {
  const pair = await subtle.generateKey(CURVE, true, ['deriveBits'])
  return { publicKey: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)), privateKey: new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey)) }
}

const readPrivateKey = (own: KeyPair): Promise<CryptoKey> => subtle.importKey('pkcs8', own.privateKey, CURVE, false, ['deriveBits'])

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
async function openAs(own: KeyPair, shared: Uint8Array, sealed: Uint8Array, context: Context): Promise<Bytes> {
  const oncePublic = sealed.subarray(0, PUBLIC_KEY_BYTES)
  const key = await derive(join(await agree(await readPrivateKey(own), oncePublic), shared), join(oncePublic, own.publicKey), context)
  return open(await aes(key), sealed.subarray(PUBLIC_KEY_BYTES), context)
}

const envelope = (profileId: string, keyVersion: number, recipientId: string): Context => ['envelope', profileId, keyVersion, recipientId]
export const createProfileKey = (): Bytes => random(32)
/** `from` is the pair of the device that seals, or what the devices share to seal for the recovery key. */
export async function sealProfileKey(profileKey: Uint8Array, from: KeyPair | RecoverySeal, to: { publicKey: Uint8Array; recipientId: string }, profileId: string, keyVersion: number): Promise<Bytes> {
  const shared = 'seal' in from ? from.seal : await agree(await readPrivateKey(from), to.publicKey)
  return sealFor(to.publicKey, shared, profileKey, envelope(profileId, keyVersion, to.recipientId))
}
/** Fails unless `from`, whose key the person or a trusted device has checked, sealed it. */
export async function openProfileKey(sealed: Uint8Array, own: KeyPair & { recipientId: string }, from: { publicKey: Uint8Array } | RecoverySeal, profileId: string, keyVersion: number): Promise<Bytes> {
  const shared = 'seal' in from ? from.seal : await agree(await readPrivateKey(own), from.publicKey)
  return openAs(own, shared, sealed, envelope(profileId, keyVersion, own.recipientId))
}
/** Kept by the devices in a sealed record, next to the recovery public key: any of them can add a new profile to the code. */
export interface RecoverySeal { seal: Bytes }

export interface ProfileCipher {
  /** The id a record or a claim has on the server, from its readable name (`atlas/spec/16`). */
  id(name: string): Promise<string>
  /** `rev` is the revision the record will have once written, so that an old version cannot be passed off as the last one. */
  seal(id: string, rev: number, content: Uint8Array): Promise<Bytes>
  open(id: string, rev: number, sealed: Uint8Array): Promise<Bytes>
  sealName(name: string): Promise<Bytes>
  openName(sealed: Uint8Array): Promise<string>
}

export async function profileCipher(profileId: string, profileKey: Uint8Array): Promise<ProfileCipher> {
  const none = new Uint8Array()
  const [content, names] = await Promise.all([derive(profileKey, none, ['content', profileId]), derive(profileKey, none, ['ids', profileId])])
  const key = await aes(content)
  const mac = await subtle.importKey('raw', names, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return {
    id: async name => base64url(new Uint8Array(await subtle.sign('HMAC', mac, utf8(name)))),
    seal: (id, rev, bytes) => seal(key, bytes, ['record', profileId, id, rev]),
    open: (id, rev, sealed) => open(key, sealed, ['record', profileId, id, rev]),
    sealName: name => seal(key, utf8(name), ['name', profileId]),
    openName: async sealed => new TextDecoder().decode(await open(key, sealed, ['name', profileId])),
  }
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
export async function openRecovery(code: string, accountId: string, sealedKey: Uint8Array): Promise<KeyPair & RecoverySeal & { recipientId: string }> {
  const opened = await open((await recoverySecrets(code, accountId)).key, sealedKey, ['recovery', accountId])
  return { seal: opened.slice(0, 32), publicKey: opened.slice(32, 32 + PUBLIC_KEY_BYTES), privateKey: opened.slice(32 + PUBLIC_KEY_BYTES), recipientId: accountId }
}

/**
 * Shown on both computers when one lets the other in. The same letters on both mean that each has the other's real key.
 * Half stands for each key, so a match cannot be found by trying pairs, and each try is made slow: the server has minutes, not years.
 */
export async function pairingCode(approver: Uint8Array, newcomer: Uint8Array, accountId: string): Promise<string> {
  const half = async (role: string, publicKey: Uint8Array): Promise<Bytes> => {
    const key = await subtle.importKey('raw', join(publicKey), 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: label(['pairing', role, accountId]), iterations: 300_000 }, key, 40))
  }
  return spell(join(...await Promise.all([half('approver', approver), half('newcomer', newcomer)])))
}

export function base64url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
