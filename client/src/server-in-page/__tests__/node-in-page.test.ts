import * as node from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { pageBufferFrom } from '../node-globals'
import * as page from '../stand-ins/node-crypto'
import { StringDecoder } from '../stand-ins/node-string-decoder'
import * as path from '../stand-ins/node-path'

const TEXTS = ['', 'abc', 'ñandú 山 🦊', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), 'x'.repeat(65), 'a longer one, '.repeat(9000)]

describe('digests in a page', () => {
  it.each(['sha1', 'sha256'])('%s says what Node says', algorithm => {
    for (const text of TEXTS) for (const encoding of ['hex', 'base64', 'base64url'] as const) {
      expect(page.createHash(algorithm).update(text).digest(encoding)).toBe(node.createHash(algorithm).update(text).digest(encoding))
      expect(page.createHmac(algorithm, 'a key').update(text).digest(encoding)).toBe(node.createHmac(algorithm, 'a key').update(text).digest(encoding))
    }
    expect(page.createHmac(algorithm, 'k'.repeat(200)).update('text').digest('hex')).toBe(node.createHmac(algorithm, 'k'.repeat(200)).update('text').digest('hex'))
    const bytes = node.randomBytes(1000)
    expect(page.createHash(algorithm).update(bytes.subarray(0, 300)).update(bytes.subarray(300)).digest('hex')).toBe(node.createHash(algorithm).update(bytes).digest('hex'))
  })
  it('refuses what it cannot digest', () => {
    expect(() => page.createHash('md5')).toThrow('md5')
    expect(() => page.createHash('sha256').update({})).toThrow(TypeError)
  })
  it('compares whole', () => {
    expect([page.timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2)), page.timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 3)), page.timingSafeEqual(Uint8Array.of(1), Uint8Array.of(1, 2))]).toEqual([true, false, false])
  })
})

describe('the Buffer of a page', () => {
  it('writes and reads what Node does', () => {
    const bytes = node.randomBytes(70_000)
    for (const encoding of ['hex', 'base64', 'base64url'] as const) {
      const text = bytes.toString(encoding)
      expect(pageBufferFrom(bytes).toString(encoding)).toBe(text)
      expect(Buffer.from(pageBufferFrom(text, encoding)).equals(bytes)).toBe(true)
    }
    expect(pageBufferFrom(pageBufferFrom('{"o":25,"k":"ñ"}').toString('base64url'), 'base64url').toString('utf8')).toBe('{"o":25,"k":"ñ"}')
  })
})

it('has the paths and the decoder of Node', () => {
  expect([path.join('/cloud', 'a', '../b.json'), path.basename('/cloud/b.json', '.json'), path.dirname('/cloud/b.json'), path.extname('b.json')]).toEqual(['/cloud/b.json', 'b', '/cloud', '.json'])
  const decoder = new StringDecoder(), bytes = new TextEncoder().encode('ñ')
  expect(decoder.write(bytes.subarray(0, 1)) + decoder.write(bytes.subarray(1)) + decoder.end()).toBe('ñ')
})
