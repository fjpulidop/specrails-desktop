/**
 * The demo keeps what the app stores in its own memory. Several demos can be framed by the same page,
 * and all of them share the browser's storage with it: on it, the last one to open would decide the
 * language, the theme and the first screen of the others. It also leaves nothing in the visitor's browser.
 */
class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()
  get length(): number { return this.values.size }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null }
  getItem(key: string): string | null { return this.values.get(String(key)) ?? null }
  setItem(key: string, value: string): void { this.values.set(String(key), String(value)) }
  removeItem(key: string): void { this.values.delete(String(key)) }
  clear(): void { this.values.clear() }
}

/** `Object.keys(localStorage)` lists what is stored, as it does with the browser's. */
const listed = (storage: MemoryStorage): Storage => new Proxy(storage, {
  get: (target, name) => {
    const value = Reflect.get(target, name, target) as unknown
    if (typeof value === 'function') return value.bind(target) as unknown
    return value ?? (typeof name === 'string' ? target.getItem(name) ?? undefined : undefined)
  },
  ownKeys: target => Array.from({ length: target.length }, (_, index) => target.key(index)!),
  getOwnPropertyDescriptor: (target, name) => {
    const value = typeof name === 'string' ? target.getItem(name) : null
    return value === null ? undefined : { value, enumerable: true, configurable: true, writable: true }
  },
})

export function keepOwnStorage(on: Window = window): void {
  for (const name of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(on, name, { configurable: true, value: listed(new MemoryStorage()) })
}
