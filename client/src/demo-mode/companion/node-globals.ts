/** The little of Node's `Buffer` the mobile gateway counts bytes with. Loaded before the server's code. */
class PageBuffer extends Uint8Array {
  static byteLength(text: string): number { return new TextEncoder().encode(text).length }
  static isBuffer(value: unknown): boolean { return value instanceof PageBuffer }
}
const from = (value: string | ArrayLike<number>): PageBuffer => new PageBuffer(typeof value === 'string' ? new TextEncoder().encode(value) : value)
const page = globalThis as unknown as { Buffer?: unknown }
page.Buffer ??= new Proxy(PageBuffer, { get: (target, key) => key === 'from' ? from : Reflect.get(target, key) as unknown })
export {}

/** The server reads its settings from the environment: in the demo there are none. */
if (!('process' in globalThis)) Object.assign(globalThis, { process: { env: {}, platform: 'darwin' } })
