/**
 * `crypto` for the server's code when it runs inside the demo's page: ids, and digests that only
 * have to tell one content from another. Nothing here protects anything, and nothing leaves the page.
 */
const encoder = new TextEncoder()

/** 256 bits from eight runs of a 32-bit mix over the content. */
function digestOf(text: string): Uint8Array {
  const input = encoder.encode(text), out = new Uint8Array(32)
  for (let word = 0; word < 8; word++) {
    let h = 0x811c9dc5 ^ Math.imul(word + 1, 0x9e3779b1)
    for (const byte of input) { h = Math.imul(h ^ byte, 0x01000193); h ^= h >>> 13 }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h ^= h >>> 15
    for (let at = 0; at < 4; at++) out[word * 4 + at] = (h >>> (at * 8)) & 0xff
  }
  return out
}
const hex = (bytes: Uint8Array): string => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
class Bytes extends Uint8Array {
  toString(encoding?: string): string { return encoding === 'hex' ? hex(this) : encoding === 'base64url' ? base64(this).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : base64(this) }
}
class Digest {
  constructor(private text: string) {}
  update(data: unknown): this { this.text += `\u0000${typeof data === 'string' ? data : String(data)}`; return this }
  digest(encoding?: string): unknown { const bytes = new Bytes(digestOf(this.text)); return encoding ? bytes.toString(encoding) : bytes }
}

export const createHash = (algorithm: string): Digest => new Digest(algorithm)
export const createHmac = (algorithm: string, key: unknown): Digest => new Digest(`${algorithm}:${String(key)}`)
export const randomBytes = (size: number): Bytes => crypto.getRandomValues(new Bytes(size))
export const randomUUID = (): string => crypto.randomUUID()
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
export default { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual }
