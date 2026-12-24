import { createDecipheriv, createECDH, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, sign, verify } from 'crypto'
import http from 'http'
import type https from 'https'
import type { AddressInfo } from 'net'
import { afterEach, describe, expect, it } from 'vitest'
import { noticeAddress, noticePage, COMPANION_PAGE } from '../domain/notice-box'
import { NOTICE_KINDS, noticeWords } from '../domain/notice-texts'
import type { PushMessage } from '../ports'
import { createPush, sealPush, TEXT_BYTES } from './push'

const b64u = (text: string): Buffer => Buffer.from(text, 'base64url')
/** What the browser does with it (RFC 8291 § 3.4, RFC 8188 § 2). */
function openPush(body: Buffer, browser: ReturnType<typeof createECDH>, auth: Buffer): { text: string; zeros: number } {
  const salt = body.subarray(0, 16), from = body.subarray(21, 21 + body[20]!), sealed = body.subarray(21 + body[20]!)
  const key = (secret: Uint8Array, with_: Uint8Array, info: Uint8Array | string, length: number): Buffer => Buffer.from(hkdfSync('sha256', secret, with_, info, length))
  const secret = key(browser.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), browser.getPublicKey(), from]), 32)
  const decipher = createDecipheriv('aes-128-gcm', key(secret, salt, 'Content-Encoding: aes128gcm\0', 16), key(secret, salt, 'Content-Encoding: nonce\0', 12))
  decipher.setAuthTag(sealed.subarray(-16))
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]), end = plain.lastIndexOf(2)
  expect(plain.subarray(end + 1).every(byte => byte === 0)).toBe(true)
  return { text: plain.subarray(0, end).toString(), zeros: plain.length - end - 1 }
}
function browser() { const keys = createECDH('prime256v1'); keys.generateKeys(); return { keys, auth: randomBytes(16) } }

/** The company, on this machine: what it is asked for, and what it answers. */
const running: http.Server[] = []
afterEach(() => { for (const server of running.splice(0)) { server.closeAllConnections(); server.close() } })
type Asked = { method: string; path: string; headers: http.IncomingHttpHeaders; body: Buffer }
async function company(answer: (response: http.ServerResponse) => void) {
  const asked: Asked[] = [], addresses: string[] = []
  const server = http.createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', part => parts.push(part)).on('end', () => { asked.push({ method: request.method!, path: request.url!, headers: request.headers, body: Buffer.concat(parts) }); answer(response) })
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  running.push(server)
  const { port } = server.address() as AddressInfo
  const request = ((address: string, options: https.RequestOptions, heard: (response: http.IncomingMessage) => void) => { addresses.push(address); return http.request({ ...options, host: '127.0.0.1', port, path: new URL(address).pathname }, heard) }) as unknown as typeof https.request
  return { asked, addresses, request }
}
const { keys, auth } = browser()
const message = (change: Partial<PushMessage> = {}): PushMessage => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/one', p256dh: keys.getPublicKey(), auth, pass: 'a.b.c', publicKey: 'BKey', topic: 'about-this', text: '{"web_push":8030}', ...change })

describe('sealing a notice', () => {
  it('gives the bytes of the example of RFC 8291', () => {
    const own = createECDH('prime256v1')
    own.setPrivateKey(b64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'))
    const sealed = sealPush(Buffer.from('When I grow up, I want to be a watermelon'), { p256dh: b64u('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'), auth: b64u('BTBZMqHH6r4Tts7J_aSIgg') }, { made: { salt: b64u('DGv6ra1nlYgDCS1FRnbzlw'), own } })
    expect(sealed.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  })
  it('gives always the same length, whatever it says, and never the same bytes', () => {
    const { keys, auth } = browser(), seal = (text: string): Buffer => sealPush(Buffer.from(text), { p256dh: keys.getPublicKey(), auth }, { padTo: TEXT_BYTES })
    for (const text of ['', 'short', '終'.repeat(400), 'x'.repeat(2047)]) {
      const sealed = seal(text)
      expect(sealed.length).toBe(2150)
      expect(openPush(sealed, keys, auth)).toEqual({ text, zeros: 2047 - Buffer.byteLength(text) })
    }
    expect(seal('short').equals(seal('short'))).toBe(false)
    expect(() => seal('x'.repeat(2048))).toThrow('too long')
  })
  it('has room for the longest notice there is, in every language', () => {
    const page = noticePage(COMPANION_PAGE, noticeAddress.mission('f'.repeat(36), 'f'.repeat(36))), name = '\u{1F9D1}‍'.repeat(200)
    for (const lang of ['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'] as const) for (const kind of NOTICE_KINDS) {
      const { title, body } = noticeWords(kind, { lang, names: true, project: name, title: name, count: 999 })
      expect(Buffer.byteLength(JSON.stringify({ web_push: 8030, notification: { title, body, navigate: page, lang, tag: 'x'.repeat(32) } }))).toBeLessThan(1024)
    }
  })
})

describe('one notice to its company', () => {
  it('is one request with what they ask for, and what the browser opens is what was written', async () => {
    const there = await company(response => { response.writeHead(201).end() }), text = '{"web_push":8030,"notification":{"title":"Hola"}}'
    // As the phone signs it.
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), { x, y } = publicKey.export({ format: 'jwk' }), own = Buffer.concat([Buffer.of(4), b64u(x!), b64u(y!)]).toString('base64url')
    const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url'), said = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: 'https://fcm.googleapis.com', exp: 1_800_000_000, sub: 'https://specrails.dev' })}`
    const pass = `${said}.${sign('sha256', Buffer.from(said), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
    expect(await createPush({ request: there.request })(message({ pass, publicKey: own, text }))).toEqual({ status: 201, retryAfter: null })
    const [{ method, path, headers, body }] = there.asked as [Asked]
    expect([method, path, there.addresses]).toEqual(['POST', '/fcm/send/one', ['https://fcm.googleapis.com/fcm/send/one']])
    expect(headers).toMatchObject({ 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', 'content-length': '2150', ttl: '43200', urgency: 'high', topic: 'about-this' })
    expect(body.length).toBe(2150)
    expect(openPush(body, keys, auth).text).toBe(text)
    // What the company does with the pass: the key that goes with it is the one that signed it.
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.authorization!)!, [head, claims, signature] = token!.split('.')
    const raw = b64u(key!), signer = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } })
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: signer, dsaEncoding: 'ieee-p1363' }, b64u(signature!))).toBe(true)
  })
  it('goes nowhere else: not to another place that says to be one of them, nor where they send it', async () => {
    const there = await company(response => { response.writeHead(307, { Location: 'https://elsewhere.test/' }).end() }), push = createPush({ request: there.request })
    for (const endpoint of ['https://fcm.googleapis.com.evil.test/fcm/send/one', 'https://fcm.googleapis.com:8443/fcm/send/one', 'https://user@fcm.googleapis.com/fcm/send/one', 'http://fcm.googleapis.com/fcm/send/one', 'https://142.250.1.95/fcm/send/one', 'https://127.0.0.1/fcm/send/one', 'https://fcm.googleapis.com/other', 'https://evilpush.apple.com/x', ''])
      await expect(push(message({ endpoint })), endpoint).rejects.toThrow('not an address of a company')
    expect(there.asked).toEqual([])
    expect(await push(message())).toEqual({ status: 307, retryAfter: null })
    expect(there.asked).toHaveLength(1)
  })
  it('says how it was answered and for how long to wait, without waiting for the rest of what they say', async () => {
    const there = await company(response => { response.writeHead(429, { 'Retry-After': '120' }); response.write('x'.repeat(4096)) })
    expect(await createPush({ request: there.request })(message())).toEqual({ status: 429, retryAfter: '120' })
  })
  it('gives up on one that hangs, or that is not there', async () => {
    const there = await company(() => undefined)
    await expect(createPush({ request: there.request, timeoutMs: 50 })(message())).rejects.toThrow('nobody answered in time')
    // Node lets go of whoever wants to speak another protocol, and says it to nobody.
    const other = await company(response => { response.socket!.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: other\r\nConnection: Upgrade\r\n\r\n') })
    await expect(createPush({ request: other.request, timeoutMs: 500 })(message())).rejects.toThrow('closed without an answer')
    const away = ((_address: string, options: https.RequestOptions, heard: () => void) => http.request({ ...options, host: '127.0.0.1', port: 1 }, heard)) as unknown as typeof https.request
    await expect(createPush({ request: away })(message())).rejects.toThrow()
  })
})
