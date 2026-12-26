/**
 * One notice, from this computer to the company that delivers the ones of a browser: sealed for that browser (RFC 8291, `aes128gcm`),
 * with the leave that its phone signed (RFC 8292). Nobody on the way reads it, and every one is as long as the others.
 */
import { createCipheriv, createECDH, hkdfSync, randomBytes, type ECDH } from 'crypto'
import https from 'https'
import { isPushAddress } from '../domain/notice-box'
import type { PushMessage, SendPush } from '../ports'

const RECORD_BYTES = 4096, TAG_BYTES = 16
/** What is sealed is always this long: the text, the mark of its end and zeros. So the body is always 2150. */
export const TEXT_BYTES = 2048
/** How long the company keeps it for a phone that is off, in seconds. */
const KEPT_S = 12 * 60 * 60
const TIMEOUT_MS = 8_000

const derived = (secret: Uint8Array, salt: Uint8Array, info: string | Uint8Array, length: number): Buffer => Buffer.from(hkdfSync('sha256', secret, salt, info, length))
/** `made`: only for whoever knows what has to come out. Otherwise another salt and other keys each time. `padTo`: without it, no zeros. */
export function sealPush(text: Uint8Array, { p256dh, auth }: Pick<PushMessage, 'p256dh' | 'auth'>, { padTo = 0, made }: { padTo?: number; made?: { salt: Uint8Array; own: ECDH } } = {}): Buffer {
  const salt = made?.salt ?? randomBytes(16), own = made?.own ?? createECDH('prime256v1')
  if (!made) own.generateKeys()
  const plain = Buffer.alloc(Math.max(text.length + 1, padTo)), ownKey = own.getPublicKey()
  if (plain.length > RECORD_BYTES - TAG_BYTES || (padTo && plain.length > padTo)) throw new Error('the notice is too long')
  plain.set(text)
  // The last record, and here the only one.
  plain[text.length] = 2
  const secret = derived(own.computeSecret(p256dh), auth, Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, ownKey]), 32)
  const cipher = createCipheriv('aes-128-gcm', derived(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derived(secret, salt, 'Content-Encoding: nonce\0', 12))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(RECORD_BYTES)
  return Buffer.concat([salt, size, Buffer.of(ownKey.length), ownKey, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
}

/** `request`: for whoever puts another one in the place of the company. */
export function createPush({ request = https.request, timeoutMs = TIMEOUT_MS }: { request?: typeof https.request; timeoutMs?: number } = {}): SendPush {
  return ({ endpoint, p256dh, auth, pass, publicKey, topic, text }) => new Promise((resolve, reject) => {
    // Looked at again each time that something leaves, whoever kept it meanwhile.
    if (!isPushAddress(endpoint)) throw new Error('not an address of a company that delivers notices')
    const body = sealPush(Buffer.from(text), { p256dh, auth }, { padTo: TEXT_BYTES })
    const headers = { Authorization: `vapid t=${pass}, k=${publicKey}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, TTL: KEPT_S, Urgency: 'high', Topic: topic }
    // Node follows no redirect: whoever sends it to another place is answered as any other refusal.
    const sent = request(endpoint, { method: 'POST', headers, agent: false }, response => {
      resolve({ status: response.statusCode ?? 0, retryAfter: response.headers['retry-after'] ?? null })
      // What else it says is of no use here, and it may never end.
      response.destroy()
    })
    // From the first moment to the answer: one that says a little now and then does not hold it.
    const limit = setTimeout(() => sent.destroy(new Error('nobody answered in time')), timeoutMs)
    limit.unref()
    sent.on('error', reject)
    // Whatever way it ends, it ends: it may be let go of without an error (a 101), and nothing else is sent to that phone meanwhile.
    sent.on('close', () => { clearTimeout(limit); reject(new Error('closed without an answer')) })
    sent.end(body)
  })
}
