/** The little of Node's `Buffer` that the server's code uses in a page. Loaded before it. */
type Encoding = 'utf8' | 'utf-8' | 'hex' | 'base64' | 'base64url'
class PageBuffer extends Uint8Array {
  static byteLength(text: string): number { return new TextEncoder().encode(text).length }
  static isBuffer(value: unknown): boolean { return value instanceof PageBuffer }
  toString(encoding: Encoding = 'utf8'): string {
    if (encoding === 'hex') return Array.from(this, byte => byte.toString(16).padStart(2, '0')).join('')
    if (encoding === 'utf8' || encoding === 'utf-8') return new TextDecoder().decode(this)
    let characters = ''
    // Not all at once: a function takes only so many arguments.
    for (let at = 0; at < this.length; at += 0x8000) characters += String.fromCharCode(...this.subarray(at, at + 0x8000))
    const text = btoa(characters)
    return encoding === 'base64' ? text : text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
}
function bytesOf(text: string, encoding: Encoding): Uint8Array {
  if (encoding === 'utf8' || encoding === 'utf-8') return new TextEncoder().encode(text)
  if (encoding === 'hex') return Uint8Array.from(text.match(/[0-9a-f]{2}/gi) ?? [], pair => parseInt(pair, 16))
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '')), character => character.charCodeAt(0))
}
const from = (value: string | ArrayLike<number>, encoding: Encoding = 'utf8'): PageBuffer => new PageBuffer(typeof value === 'string' ? bytesOf(value, encoding) : value)
const page = globalThis as unknown as { Buffer?: unknown }
page.Buffer ??= new Proxy(PageBuffer, { get: (target, key) => key === 'from' ? from : Reflect.get(target, key) as unknown })
export { from as pageBufferFrom }

/** The server reads its settings from the environment: in a page there are none. */
if (!('process' in globalThis)) Object.assign(globalThis, { process: { env: {}, platform: 'darwin' } })
