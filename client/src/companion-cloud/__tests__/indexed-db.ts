/**
 * IndexedDB as a browser has it, in memory: what `keep.ts` uses of it. Several tabs share one by opening it several times. A step
 * is written whole or not at all, steps wait for each other, and one is over as soon as it asks for nothing more.
 */
type Key = IDBValidKey
interface Store { keyPath: string | string[] | null; rows: Map<string, { key: Key; value: unknown }> }
class Range { constructor(readonly lower: Key, readonly upper: Key) {} static bound(lower: Key, upper: Key): Range { return new Range(lower, upper) } }

/** As the browser orders them: numbers, then texts, then lists. */
function compare(a: Key, b: Key): number {
  const kind = (key: Key): number => Array.isArray(key) ? 2 : typeof key === 'string' ? 1 : 0
  if (kind(a) !== kind(b)) return kind(a) - kind(b)
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let at = 0; at < Math.min(a.length, b.length); at++) { const by = compare(a[at]!, b[at]!); if (by) return by }
    return a.length - b.length
  }
  return a === b ? 0 : a < b ? -1 : 1
}
const failure = (name: string): Error => Object.assign(new Error(name), { name })

export function createIndexedDb() {
  const stores = new Map<string, Store>(), open = new Set<{ onversionchange: (() => void) | null; lose: () => void }>()
  let version = 0, last: Promise<unknown> = Promise.resolve(), full = '', silent = ''
  ;(globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = Range

  function transactionOver(names: string[], mode: IDBTransactionMode) {
    const waiting: Array<{ answer: () => void; give: (why: Error) => void }> = [], draft = new Map(names.map(name => { const { keyPath, rows } = stores.get(name)!; return [name, { keyPath, rows: new Map(rows) }] }))
    let over = false
    const transaction = {
      error: null as Error | null, oncomplete: null as (() => void) | null, onabort: null as (() => void) | null,
      abort(why: Error | null = null): void { if (over) throw failure('InvalidStateError'); over = true; transaction.error = why
        for (const { give } of waiting.splice(0)) give(failure('AbortError'))
        queueMicrotask(() => transaction.onabort?.())
      },
      objectStore(name: string) {
        const store = draft.get(name)
        if (!store) throw failure('NotFoundError')
        const ask = <T>(work: (rows: Store['rows']) => T) => {
          if (over) throw failure('TransactionInactiveError')
          const request = { result: undefined as T | undefined, error: null as Error | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null }
          const give = (why: Error): void => { request.error = why; request.onerror?.() }
          waiting.push({ give, answer: () => {
            if (name === silent) { give(failure('UnknownError')); if (!over) transaction.abort(failure('UnknownError')); return }
            try { request.result = work(store.rows) } catch (error) { give(error as Error); if (!over) transaction.abort(error as Error); return }
            request.onsuccess?.()
          } })
          return request
        }
        const write = <T>(work: (rows: Store['rows']) => T) => { if (mode !== 'readwrite') throw failure('ReadOnlyError'); return ask(work) }
        const keyOf = (value: unknown, key?: Key): Key => key ?? (Array.isArray(store.keyPath) ? store.keyPath.map(name => (value as Record<string, Key>)[name]!) : (value as Record<string, Key>)[store.keyPath!]!)
        const found = (rows: Store['rows'], within?: Range) => [...rows.values()].filter(({ key }) => !within || (compare(key, within.lower) >= 0 && compare(key, within.upper) <= 0)).sort((a, b) => compare(a.key, b.key))
        const put = (value: unknown, key?: Key, isNew = false) => {
          // The browser copies it when it is asked, not when it writes it.
          const copy = structuredClone(value)
          return write(rows => {
            const own = keyOf(copy, key), id = JSON.stringify(own)
            if (isNew && rows.has(id)) throw failure('ConstraintError')
            if (name === full) throw failure('QuotaExceededError')
            rows.set(id, { key: own, value: copy })
          })
        }
        return {
          get: (key: Key) => ask(rows => structuredClone(rows.get(JSON.stringify(key))?.value)),
          getAll: (within?: Range) => ask(rows => found(rows, within).map(({ value }) => structuredClone(value))),
          getAllKeys: () => ask(rows => found(rows).map(({ key }) => key)),
          put: (value: unknown, key?: Key) => put(value, key), add: (value: unknown) => put(value, undefined, true),
          delete: (which: Key | Range) => write(rows => { if (which instanceof Range) for (const { key } of found(rows, which)) rows.delete(JSON.stringify(key)); else rows.delete(JSON.stringify(which)) }),
          clear: () => write(rows => rows.clear()),
        }
      },
    }
    /** One request at a time; between them, whoever asked goes on. */
    const run = async (): Promise<void> => {
      for (const [name, { rows }] of stores) if (draft.has(name)) draft.get(name)!.rows = new Map(rows)
      const next = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
      await next()
      while (!over && waiting.length) { waiting.shift()!.answer(); await next() }
      if (over) return
      over = true
      if (mode === 'readwrite') for (const [name, { rows }] of draft) stores.get(name)!.rows = rows
      transaction.oncomplete?.()
    }
    last = last.then(run)
    return transaction
  }

  const factory = {
    open(_name: string, wanted: number) {
      const request = { result: undefined as unknown, error: null as Error | null, onupgradeneeded: null as ((event: { oldVersion: number }) => void) | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null }
      let closed = false
      const db = {
        onversionchange: null as (() => void) | null,
        createObjectStore: (name: string, { keyPath = null }: { keyPath?: Store['keyPath'] } = {}) => { stores.set(name, { keyPath, rows: new Map() }) },
        transaction: (names: string[], mode: IDBTransactionMode) => { if (closed) throw failure('InvalidStateError'); return transactionOver(names, mode) },
        close: () => { closed = true; open.delete(db) },
        lose: () => { closed = true; open.delete(db) },
      }
      setImmediate(() => {
        if (wanted < version) { request.error = failure('VersionError'); request.onerror?.(); return }
        if (wanted > version) for (const other of [...open]) other.onversionchange?.()
        request.result = db
        if (wanted > version) request.onupgradeneeded?.({ oldVersion: version })
        version = wanted; open.add(db)
        request.onsuccess?.()
      })
      return request
    },
  } as unknown as IDBFactory

  return {
    factory,
    /** Everything that is written, as it is. */
    rows: (name: string): unknown[] => [...stores.get(name)?.rows.values() ?? []].map(({ value }) => value),
    /** Nothing more can be written in this store. */
    noMoreRoom(name = 'records'): void { full = name },
    /** Nothing of this store can be read or written. */
    silent(name: string): void { silent = name },
    /** The browser lets go of every connection by itself, as when the page has been in the background for a while. */
    lose(): void { for (const db of [...open]) db.lose() },
  }
}
