/**
 * What stays in this browser when the page is closed (IndexedDB): who this phone is, the records of the
 * profiles as they came, sealed, what was asked of the computers, without a word of what it is about, how they
 * are to tell this phone something, and what of it the person has seen. What opens the records is never written.
 *
 * Several tabs share it. Nobody writes over what it did not read: a copy has a mark that changes with each
 * writing, and whoever comes with an old one is told so. Who the phone is says whose copy it is: after
 * signing out in one tab, another one that was still reading writes nothing.
 */
import type { OrderState } from '../../../server/modules/cloud-profiles/domain/order-state'
import { isQuiet, type OrderKind } from '../../../server/modules/cloud-profiles/domain/orders'
import type { Past } from '../../../server/modules/cloud-profiles/ports'

const NAME = 'specrails-cloud', VERSION = 3
/** The pictures that were seen stay, those that were opened last, up to this. */
const PICTURES_BYTES = 50 * 1024 * 1024
/** Orders that ended are kept while they are among the last ones. */
const ORDERS_KEPT = 50

/** This phone in the account. */
export interface Identity {
  server: string
  token: string
  account: { id: string; name: string }
  /** The id it has in the account. */
  device: string
  publicKey: Uint8Array<ArrayBuffer>
  /** It can be used, never read. */
  privateKey: CryptoKey
  /** The server had let it in, the last time it was asked. */
  entered: boolean
  /** By computer, the key it had the first time it was seen here (base64). Another one that the server gives later is not believed. */
  seen: Record<string, string>
  /** The ones that could let it in while it waited: the person compares with them the letters of that moment. */
  approvers: string[]
  /** The person read the same letters there and here. */
  compared: string[]
  /** They were compared and left the account: nothing of them is believed again. */
  gone: string[]
  /** Computers with an earlier Specrails, which had taken this phone for a computer: the letters are compared once more, until one gives it the keys of a phone. None: there was nothing to tell it by. */
  mistaken?: string[]
  /** By profile, the highest version of its key that was ever held. */
  versions: Record<string, number>
  /** The server has carried orders: one that says later that it does not is not an older one. */
  carries?: true
}
/** What the person wants of the notices on this phone, and what was left for the computers. */
export interface KeptNotices {
  /** Whose it is. */
  device: string
  /** The number of the last boxes. It only grows, also when they are turned off: a computer takes none with a lower one than the last it took. */
  n: number
  /** `off`: the computers that are not to tell anything. One that is compared later may. */
  wanted: { on: boolean; names: boolean; off: string[] }
  /** The subscription of the browser, with what was said of it to the computers in `to`. `signKey` can be used, never read. */
  made?: { endpoint: string; publicKey: string; signKey: CryptoKey; topicKey: string; n: number; /** The first box that said the same: whoever has one from it on is told nothing new by the last one. */ since: number; names: boolean; to: string[]; lang: string; /** By the clock of the server. */ at: number; /** When the last pass ends. */ until: number }
  /** What the server answered that it has. Absent: it has not said, or it has nothing. */
  told?: { changedAt: number; to: string[] }
  /** The last time that another subscription was made because a computer said that this one was no good. */
  repairedAt?: number
  /** The last test that was asked for, of which computer, and when, by the clock of this phone. */
  test?: { id: string; to: string; at: number }
}
/** What the person has seen of what is new (`news.ts`). */
export interface KeptNews {
  /** Whose it is. */
  device: string
  /** The ones that were read at least once: what had happened in them by then is no news. */
  profiles: string[]
  /** By the key of each thing. Zero: it is still there. Otherwise, since when it is not. */
  seen: Record<string, number>
}
/** The pictures that are kept, by what each one is, which says nothing of it. */
type KeptPictures = Record<string, { bytes: number; seenAt: number }>
/** A sign-in that left for the browser's page and has not come back. */
export interface Attempt { state: string; verifier: string; server: string; redirectUri: string; expiresAt: number }

/** Where a record is in its profile. */
export interface Position { rev: number; changedAt: number }
/** A record as the server gave it. */
export interface SealedRecord extends Position {
  id: string
  keyVersion: number
  body: string
  /** The server went back to a copy and has an older one, or none (`rev: 0`): this one, which is newer, stays, and what comes is compared with that. */
  there?: Position
}
/** Whose turn it is, by the id of what is built. */
export type Turns = Record<string, string>
/** How far a profile is read. */
export interface Cursor {
  /** Which key opens everything in the copy. */
  keyId: string
  since: number
  /** Where the profile was when that was read. */
  past: Past | null
  /** It has been read whole at least once. */
  whole: boolean
  turns: Turns
  /** The server went back to a copy, and everything is being read again: whose turn it is as it says it now, until it is all read. */
  back?: Turns
  /** The records that came and do not open, by id. */
  aside: string[]
  /** Still sealed with an earlier key: a computer may be sealing them again, and nothing goes on without them. */
  waits?: Waits
  /** The ones it went on without: where each one is in the profile, and when they were last asked for. */
  older: Record<string, number>
  olderAt: number
}
/** `which`: the same as long as nothing is sealed. `seenAt`: when the last computer had been seen as this began. `thereAt`: since when one is there. */
export interface Waits { which: string; seenAt: number; thereAt?: number }
export interface Copy { mark: string; cursor: Cursor; records: SealedRecord[] }
/** Something that was asked of a computer. No title, nothing that the person wrote and nothing in the words of that computer: those are only in memory. */
export interface KeptOrder {
  id: string
  /** The computer it was sealed to. */
  to: string
  kind: OrderKind
  profile: string
  /** In the cloud. */
  project: string
  item: string
  seq: number
  at: number
  expiresAt: number
  state: OrderState
  code?: string
  /** The number of the last thing that computer said of it. */
  replies: number
  /** While the server has not said that it has it: it only leaves as it was sealed the first time. */
  body?: string
  /** It went over a direct line: that computer may have done it, whatever is said of it later by who does not know. `isDirect`: and the mailbox does not have it. */
  isTried?: true
  isDirect?: true
  /** It was taken back when nobody could say whether it had left: it is looked for until its time is over. */
  isUnsure?: true
  changedAt: number
}

const asked = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('IndexedDB'))
})

/** `onNewer`: a newer version of this page took its place in another tab, and this one can keep nothing more. */
export async function openKeep(factory: IDBFactory = indexedDB, onNewer: () => void = () => undefined) {
  /** This page keeps nothing more: it was closed, or a newer version took its place. */
  let isOver = false
  async function connect(): Promise<IDBDatabase> {
    const opening = factory.open(NAME, VERSION)
    opening.onupgradeneeded = ({ oldVersion }) => {
      const { result } = opening
      if (oldVersion < 1) {
        result.createObjectStore('own')
        result.createObjectStore('attempts', { keyPath: 'state' })
        result.createObjectStore('copies')
        result.createObjectStore('records', { keyPath: ['profile', 'id'] })
      }
      if (oldVersion < 2) result.createObjectStore('orders', { keyPath: 'id' })
      if (oldVersion < 3) result.createObjectStore('pictures')
    }
    const opened = await asked(opening)
    // It cannot go on while this one holds it.
    opened.onversionchange = () => { isOver = true; opened.close(); onNewer() }
    return opened
  }
  let db = await connect(), connecting: Promise<void> | null = null
  /** Browsers let go of it by themselves, as when the page has been in the background for a while. */
  async function connectAgain(): Promise<void> {
    try { db = await connect() } catch (error) {
      if ((error as Error)?.name === 'VersionError') { isOver = true; onNewer() }
      throw error
    } finally { connecting = null }
    if (isOver) db.close()
  }

  type Stores = 'own' | 'attempts' | 'copies' | 'records' | 'orders' | 'pictures'
  /** All of it or nothing. What `work` returns is good once everything is written. */
  async function step<T>(stores: Stores[], mode: IDBTransactionMode, work: (store: (name: Stores) => IDBObjectStore) => Promise<T>): Promise<T> {
    let transaction: IDBTransaction
    try { transaction = db.transaction(stores, mode) } catch (error) {
      if (isOver || (error as Error)?.name !== 'InvalidStateError') throw error
      await (connecting ??= connectAgain())
      transaction = db.transaction(stores, mode)
    }
    const finished = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB'))
    })
    finished.catch(() => undefined)
    let result: T
    try { result = await work(name => transaction.objectStore(name)) }
    catch (error) { try { transaction.abort() } catch { /* it had already failed by itself */ } throw transaction.error ?? error }
    await finished
    return result
  }
  const ofProfile = (profile: string): IDBKeyRange => IDBKeyRange.bound([profile], [profile, []])
  const identityIn = (own: IDBObjectStore): Promise<Identity | undefined> => asked(own.get('identity') as IDBRequest<Identity | undefined>)
  const isStill = async (device: string, own: IDBObjectStore): Promise<boolean> => (await identityIn(own))?.device === device
  const newestFirst = (a: KeptOrder, b: KeptOrder): number => b.seq - a.seq
  /** Changes one of the things that are kept of whoever is in. Undefined: it is not `device` any more, and nothing was written. Nor is one that comes back as it was. */
  const changeOwn = <T extends { device: string }>(name: string, device: string, first: Omit<T, 'device'>, change: (kept: T) => T): Promise<T | undefined> => step(['own'], 'readwrite', async store => {
    if (!await isStill(device, store('own'))) return undefined
    const kept = await asked(store('own').get(name) as IDBRequest<T | undefined>), before = kept?.device === device ? kept : { ...first, device } as T, after = change(before)
    if (after !== before) await asked(store('own').put(after, name))
    return after
  })

  return {
    identity: (): Promise<Identity | undefined> => step(['own'], 'readonly', store => identityIn(store('own'))),
    /** A new one, with nothing of whoever was here before. */
    enter: (identity: Identity): Promise<void> => step(['own', 'copies', 'records', 'orders', 'pictures'], 'readwrite', async store => {
      for (const name of ['own', 'copies', 'records', 'orders', 'pictures'] as const) store(name).clear()
      await asked(store('own').put(identity, 'identity'))
    }),
    /** Changes what is known by the one that is signed in now. Undefined: it is not `device` any more. */
    change: (device: string, change: (identity: Identity) => Identity): Promise<Identity | undefined> => step(['own'], 'readwrite', async store => {
      const before = await identityIn(store('own'))
      if (before?.device !== device) return undefined
      const after = change(before)
      await asked(store('own').put(after, 'identity'))
      return after
    }),
    /** `device`: only if it is still that one. */
    wipe: (device?: string): Promise<void> => step(['own', 'attempts', 'copies', 'records', 'orders', 'pictures'], 'readwrite', async store => {
      if (device !== undefined && !await isStill(device, store('own'))) return
      for (const name of ['own', 'attempts', 'copies', 'records', 'orders', 'pictures'] as const) await asked(store(name).clear())
    }),

    begin: (attempt: Attempt, now: number): Promise<void> => step(['attempts'], 'readwrite', async store => {
      for (const { state, expiresAt } of await asked(store('attempts').getAll() as IDBRequest<Attempt[]>)) if (expiresAt < now) store('attempts').delete(state)
      await asked(store('attempts').add(attempt))
    }),
    /** It is only good once, whoever asks for it. */
    take: (state: string): Promise<Attempt | undefined> => step(['attempts'], 'readwrite', async store => {
      const attempt = await asked(store('attempts').get(state) as IDBRequest<Attempt | undefined>)
      if (attempt) await asked(store('attempts').delete(state))
      return attempt
    }),

    mark: (profile: string): Promise<string | undefined> => step(['copies'], 'readonly', async store => (await asked(store('copies').get(profile) as IDBRequest<Omit<Copy, 'records'> | undefined>))?.mark),
    copy: (profile: string): Promise<Copy | undefined> => step(['copies', 'records'], 'readonly', async store => {
      const [copy, records] = await Promise.all([asked(store('copies').get(profile) as IDBRequest<Omit<Copy, 'records'> | undefined>), asked(store('records').getAll(ofProfile(profile)) as IDBRequest<SealedRecord[]>)])
      return copy && { ...copy, records }
    }),
    /**
     * Records and how far they go, in one step. `from`: the mark of the copy they were read for; null for the first ones that its
     * key opens. False: another tab went on meanwhile, or signed out, and nothing was written.
     */
    save: (device: string, profile: string, from: string | null, { mark, cursor }: Omit<Copy, 'records'>, records: readonly SealedRecord[], moved: ReadonlyArray<{ id: string; there: Position }> = []): Promise<boolean> => step(['own', 'copies', 'records'], 'readwrite', async store => {
      const [identity, before] = await Promise.all([identityIn(store('own')), asked(store('copies').get(profile) as IDBRequest<Omit<Copy, 'records'> | undefined>)])
      if (identity?.device !== device || (from === null ? before?.cursor.keyId === cursor.keyId : before?.mark !== from)) return false
      if (from === null) store('records').delete(ofProfile(profile))
      for (const { id, rev, keyVersion, body, changedAt } of records) store('records').put({ profile, id, rev, keyVersion, body, changedAt })
      for (const { id, there } of moved) {
        const record = await asked(store('records').get([profile, id]) as IDBRequest<SealedRecord | undefined>)
        if (record) store('records').put({ ...record, there })
      }
      await asked(store('copies').put({ mark, cursor }, profile))
      return true
    }),
    /** Of a profile that is not in the account any more, or a copy that is broken. */
    drop: (profile: string): Promise<void> => step(['copies', 'records'], 'readwrite', async store => {
      store('records').delete(ofProfile(profile))
      await asked(store('copies').delete(profile))
    }),

    /** Moves the last number that was given to an order, in one step: two tabs never give the same one. Undefined: it is not `device` any more. */
    number: (device: string, next: (last: number) => number): Promise<number | undefined> => step(['own'], 'readwrite', async store => {
      if (!await isStill(device, store('own'))) return undefined
      const seq = next(await asked(store('own').get('seq') as IDBRequest<number | undefined>) ?? 0)
      await asked(store('own').put(seq, 'seq'))
      return seq
    }),
    /** Who is in and what is kept of the notices, as they are at one moment. */
    notices: (): Promise<{ identity?: Identity; kept?: KeptNotices }> => step(['own'], 'readonly', async store => {
      const [identity, kept] = await Promise.all([identityIn(store('own')), asked(store('own').get('notices') as IDBRequest<KeptNotices | undefined>)])
      return { ...(identity ? { identity } : {}), ...(kept && kept.device === identity?.device ? { kept } : {}) }
    }),
    changeNotices: (device: string, change: (kept: KeptNotices) => KeptNotices): Promise<KeptNotices | undefined> => changeOwn('notices', device, { n: 0, wanted: { on: false, names: false, off: [] } }, change),
    changeNews: (device: string, change: (kept: KeptNews) => KeptNews): Promise<KeptNews | undefined> => changeOwn('news', device, { profiles: [], seen: {} }, change),
    /** False: it is not `device` any more, and nothing was written. */
    addOrder: (device: string, order: KeptOrder, isOver: (order: KeptOrder) => boolean): Promise<boolean> => step(['own', 'orders'], 'readwrite', async store => {
      if (!await isStill(device, store('own'))) return false
      await asked(store('orders').add(order))
      const all = (await asked(store('orders').getAll() as IDBRequest<KeptOrder[]>)).sort(newestFirst)
      // What only looks is not to push out what was asked.
      for (const looks of [true, false]) for (const old of all.filter(({ kind }) => isQuiet(kind) === looks).slice(ORDERS_KEPT)) if (isOver(old)) await asked(store('orders').delete(old.id))
      return true
    }),
    /** `change` is given the order as it is then, whatever another tab did with it, and answers how it is now; null: the same. Undefined: there is none. */
    changeOrder: (device: string, id: string, change: (order: KeptOrder) => KeptOrder | null): Promise<KeptOrder | undefined> => step(['own', 'orders'], 'readwrite', async store => {
      const before = await isStill(device, store('own')) ? await asked(store('orders').get(id) as IDBRequest<KeptOrder | undefined>) : undefined, after = before && change(before)
      if (after) await asked(store('orders').put(after))
      return after ?? before
    }),
    /** One that never got there. What another tab made of it meanwhile stays, and is answered. */
    dropOrder: (device: string, id: string): Promise<KeptOrder | undefined> => step(['own', 'orders'], 'readwrite', async store => {
      const there = await isStill(device, store('own')) ? await asked(store('orders').get(id) as IDBRequest<KeptOrder | undefined>) : undefined
      if (there?.state !== 'sending') return there
      await asked(store('orders').delete(id))
      return undefined
    }),
    /** The last ones first. None when it is not `device` any more. */
    orders: (device: string): Promise<KeptOrder[]> => step(['own', 'orders'], 'readonly', async store => await isStill(device, store('own')) ? (await asked(store('orders').getAll() as IDBRequest<KeptOrder[]>)).sort(newestFirst) : []),

    /** One that was kept, sealed. It is now the one that was seen last. */
    picture: (device: string, key: string, now: number): Promise<Uint8Array<ArrayBuffer> | undefined> => step(['own', 'pictures'], 'readwrite', async store => {
      if (!await isStill(device, store('own'))) return undefined
      const [body, list = {}] = await Promise.all([asked(store('pictures').get(key) as IDBRequest<Uint8Array<ArrayBuffer> | undefined>), asked(store('own').get('pictures') as IDBRequest<KeptPictures | undefined>)])
      if (body && list[key]) store('own').put({ ...list, [key]: { ...list[key], seenAt: now } }, 'pictures')
      return body
    }),
    /** `most`: what all of them may take. The ones that nobody has seen for longest leave first. */
    keepPicture: (device: string, key: string, body: Uint8Array<ArrayBuffer>, now: number, most = PICTURES_BYTES): Promise<void> => step(['own', 'pictures'], 'readwrite', async store => {
      if (!await isStill(device, store('own')) || body.length > most) return
      const list: KeptPictures = { ...await asked(store('own').get('pictures') as IDBRequest<KeptPictures | undefined>), [key]: { bytes: body.length, seenAt: now } }
      let all = Object.values(list).reduce((sum, { bytes }) => sum + bytes, 0)
      for (const [old, { bytes }] of Object.entries(list).sort(([, a], [, b]) => a.seenAt - b.seenAt)) {
        if (all <= most) break
        if (old === key) continue
        all -= bytes; delete list[old]; store('pictures').delete(old)
      }
      store('pictures').put(body, key)
      await asked(store('own').put(list, 'pictures'))
    }),

    copies: (): Promise<string[]> => step(['copies'], 'readonly', async store => (await asked(store('copies').getAllKeys())).map(String)),
    close(): void { isOver = true; db.close() },
  }
}
export type Keep = Awaited<ReturnType<typeof openKeep>>
