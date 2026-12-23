/**
 * `crypto` for the server's code when it runs in a page. The browser has the same digests, but only answers
 * them later, and that code asks for them at once: here they are worked out by hand, bit by bit the same.
 * Nothing is sealed or opened with this: the encryption uses the browser's own.
 */
const encoder = new TextEncoder()
type Algorithm = 'sha1' | 'sha256'
type Encoding = 'hex' | 'base64' | 'base64url'
/** What both digest at a time. */
const BLOCK = 64

/** The first 32 bits after the point of a root of a prime: where the numbers of SHA-256 come from. */
const primes = Array.from({ length: 311 }, (_, at) => at + 2).filter((n, _at, all) => !all.some(other => other < n && n % other === 0))
const root = (power: number) => (prime: number): number => { const value = prime ** power; return ((value - Math.floor(value)) * 2 ** 32) | 0 }
const START: Record<Algorithm, number[]> = { sha1: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], sha256: primes.slice(0, 8).map(root(1 / 2)) }
const K = primes.map(root(1 / 3))
const left = (value: number, bits: number): number => (value << bits) | (value >>> (32 - bits)), right = (value: number, bits: number): number => left(value, 32 - bits)

function mix1(state: number[], words: Int32Array): void {
  for (let at = 16; at < 80; at++) words[at] = left(words[at - 3]! ^ words[at - 8]! ^ words[at - 14]! ^ words[at - 16]!, 1)
  let [a, b, c, d, e] = state as [number, number, number, number, number]
  for (let at = 0; at < 80; at++) {
    const [chosen, constant] = at < 20 ? [(b & c) | (~b & d), 0x5a827999] : at < 40 ? [b ^ c ^ d, 0x6ed9eba1] : at < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6]
    const next = (left(a, 5) + chosen + e + constant + words[at]!) | 0
    e = d; d = c; c = left(b, 30); b = a; a = next
  }
  ;[a, b, c, d, e].forEach((value, at) => { state[at] = (state[at]! + value) | 0 })
}
function mix256(state: number[], words: Int32Array): void {
  for (let at = 16; at < 64; at++) {
    const near = words[at - 2]!, far = words[at - 15]!
    words[at] = (words[at - 16]! + (right(far, 7) ^ right(far, 18) ^ (far >>> 3)) + words[at - 7]! + (right(near, 17) ^ right(near, 19) ^ (near >>> 10))) | 0
  }
  let [a, b, c, d, e, f, g, h] = state as [number, number, number, number, number, number, number, number]
  for (let at = 0; at < 64; at++) {
    const one = (h + (right(e, 6) ^ right(e, 11) ^ right(e, 25)) + ((e & f) ^ (~e & g)) + K[at]! + words[at]!) | 0
    const two = ((right(a, 2) ^ right(a, 13) ^ right(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
    h = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0
  }
  ;[a, b, c, d, e, f, g, h].forEach((value, at) => { state[at] = (state[at]! + value) | 0 })
}

function digestOf(algorithm: Algorithm, parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const length = parts.reduce((sum, part) => sum + part.length, 0), padded = new Uint8Array(Math.ceil((length + 9) / BLOCK) * BLOCK)
  let end = 0
  for (const part of parts) { padded.set(part, end); end += part.length }
  padded[length] = 0x80
  const view = new DataView(padded.buffer), state = [...START[algorithm]], words = new Int32Array(80), mix = algorithm === 'sha1' ? mix1 : mix256
  view.setUint32(padded.length - 8, Math.floor(length / 2 ** 29))
  view.setUint32(padded.length - 4, (length * 8) >>> 0)
  for (let block = 0; block < padded.length; block += BLOCK) {
    for (let at = 0; at < 16; at++) words[at] = view.getInt32(block + at * 4)
    mix(state, words)
  }
  const out = new DataView(new ArrayBuffer(state.length * 4))
  state.forEach((value, at) => out.setInt32(at * 4, value))
  return new Uint8Array(out.buffer)
}

const bytesOf = (data: unknown): Uint8Array => {
  if (typeof data === 'string') return encoder.encode(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  throw new TypeError('Only text and bytes can be digested')
}
/** What Node answers with when it is not asked for text. */
const answer = (bytes: Uint8Array, encoding?: Encoding): unknown => { const buffer = Buffer.from(bytes); return encoding ? buffer.toString(encoding) : buffer }
class Digest {
  private readonly parts: Uint8Array[] = []
  constructor(private readonly finish: (parts: readonly Uint8Array[]) => Uint8Array) {}
  update(data: unknown): this { this.parts.push(bytesOf(data).slice()); return this }
  digest(encoding?: Encoding): unknown { return answer(this.finish(this.parts), encoding) }
}
function known(algorithm: string): Algorithm {
  if (algorithm === 'sha1' || algorithm === 'sha256') return algorithm
  throw new Error(`There is no ${algorithm} in the page`)
}

export const createHash = (algorithm: string): Digest => { const name = known(algorithm); return new Digest(parts => digestOf(name, parts)) }
export function createHmac(algorithm: string, key: unknown): Digest {
  const name = known(algorithm), given = bytesOf(key), block = new Uint8Array(BLOCK)
  block.set(given.length > BLOCK ? digestOf(name, [given]) : given)
  return new Digest(parts => digestOf(name, [block.map(byte => byte ^ 0x5c), digestOf(name, [block.map(byte => byte ^ 0x36), ...parts])]))
}
export const randomBytes = (size: number): unknown => answer(crypto.getRandomValues(new Uint8Array(size)))
export const randomUUID = (): string => crypto.randomUUID()
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.reduce((differs, byte, at) => differs | (byte ^ b[at]!), 0) === 0
export default { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual }
