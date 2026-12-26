/**
 * A page that is closed at any moment while it does something about the notices: just before each thing that it asks of the browser,
 * of what is kept and of the server. Whatever it was, the next page that is opened leaves everything whole.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeptNotices } from '../keep'
import { createAccount } from './account'
import { createBrowser, type FakeBrowser } from './browser'
import { ATLAS, atlas, LAPTOP, NOW, STUDIO } from './documents'
import { closeAll, later, letIn, openPhone, type Phone } from './phone'

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE
afterEach(() => { closeAll(); vi.restoreAllMocks() })

const never = <T>(): Promise<T> => new Promise<T>(() => undefined)
/** From then on nothing that is kept is read or written. */
const GONE = { objectStore: () => new Proxy({}, { get: () => () => ({}) }), abort: () => undefined } as unknown as IDBTransaction

/** A phone that may show notices, with two computers compared and no page open. */
async function world() {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const browser = createBrowser(), clock = { now: NOW }, account = await createAccount(), profile = await account.profile('Work', atlas()), now = (): number => clock.now
  account.knows(['orders', 'keys', 'phones', 'notices'])
  browser.permission = 'granted'
  const settle = async (page: Phone): Promise<void> => { await page.door.refresh(); await browser.settled() }
  const first = await openPhone(account, { browser, now }), { db } = first
  await letIn(account, first)
  await first.door.confirm(LAPTOP, await account.between(LAPTOP))
  await settle(first)
  first.door.close()
  return {
    account, browser, clock, profile, settle, me: account.phone().id,
    /** The subscription that a computer says is no good. */
    noGood: '',
    kept: (): KeptNotices | undefined => (db.rows('own') as KeptNotices[]).find(row => 'wanted' in row),
    async open(): Promise<Phone> { const page = await openPhone(account, { db, browser, now }); await settle(page); return page },
    async after(ms: number, page: Phone): Promise<void> { clock.now += ms; account.time(clock.now); await settle(page) },
    /** Does something in a page that is closed just before the `at`th thing that it asks for. True: it had ended by then. */
    async closedAt(at: number, act: (page: Phone) => Promise<unknown>): Promise<boolean> {
      let asked = -Infinity, close = (): void => undefined
      const closed = new Promise<void>(resolve => { close = resolve }), isClosed = (): boolean => { if (++asked === at) close(); return asked >= at }
      const factory = { open(name: string, version: number) {
        const request = db.factory.open(name, version)
        let found: IDBDatabase
        return Object.defineProperty(request, 'result', { get: () => found, set(opened: IDBDatabase) { const real = opened.transaction.bind(opened); found = Object.assign(opened, { transaction: (stores: string[], mode: IDBTransactionMode) => isClosed() ? GONE : real(stores, mode) }) } })
      } } as unknown as IDBFactory
      const { navigator, ...rest } = browser.browser, workers = navigator!.serviceWorker!, locks = navigator!.locks!
      const subscription = (one: PushSubscription | null) => one && { endpoint: one.endpoint, getKey: one.getKey, unsubscribe: () => isClosed() ? never() : one.unsubscribe() }
      const worker = (one: ServiceWorkerRegistration | undefined) => one && { getNotifications: () => one.getNotifications(), pushManager: {
        getSubscription: () => isClosed() ? never() : one.pushManager.getSubscription().then(subscription),
        subscribe: (options: PushSubscriptionOptionsInit) => isClosed() ? never() : one.pushManager.subscribe(options).then(subscription),
      } }
      const page = await openPhone({ ...account, fetch: ((address: string, init?: RequestInit) => isClosed() ? never() : account.fetch(address, init)) as typeof fetch }, { db: { ...db, factory }, now, browser: { ...browser, browser: { ...rest, navigator: {
        ...navigator,
        serviceWorker: { register: workers.register, getRegistration: async () => worker(await workers.getRegistration()), get ready() { return workers.ready.then(worker) } },
        // Its turn ends with it.
        locks: { request: (name: string, options: LockOptions, work: () => Promise<unknown>) => locks.request(name, options, () => Promise.race([work(), closed])) },
      } } } as unknown as FakeBrowser })
      await settle(page)
      asked = 0
      const isDone = await Promise.race([act(page).then(() => true), closed.then(() => false)])
      page.door.close()
      for (let turn = 0; turn < 20; turn++) await later()
      return isDone
    },
  }
}
type World = Awaited<ReturnType<typeof world>>
const change = (some: object) => (page: Phone): Promise<unknown> => page.door.setNotices(JSON.stringify(some))

describe('a page that is closed at any moment', () => {
  /** `before`: how the person had them. `moments`: at least so many were tried, so that this does not end up trying nothing. */
  it.each<[what: string, before: object, act: (page: Phone, all: World) => Promise<unknown>, moments: number]>([
    ['turning them on', { on: false }, change({ on: true }), 9],
    ['turning them off', { on: true }, change({ on: false }), 8],
    ['with names', { on: true, names: false }, change({ names: true }), 8],
    ['without names', { on: true, names: true }, change({ names: false }), 12],
    ['without one of the computers', { on: true, computers: { [LAPTOP]: true } }, change({ computers: { [LAPTOP]: false } }), 12],
    ['when the passes are made again', { on: true }, async (page, all) => all.after(8 * DAY, page), 15],
    ['when the subscription is no good', { on: true }, async (page, all) => {
      const { n, endpoint } = all.kept()!.made!
      all.noGood = endpoint
      await all.account.write(all.profile, `computer/${STUDIO}`, { app: '5.0.0', accepts: [], projects: [ATLAS], notices: { [all.me]: { n, sends: true, last: { n, day: '2026-03-02', how: 'gone' } } } }, STUDIO)
      await all.after(2 * DAY, page)
    }, 20],
  ])('%s', async (_what, before, act, moments) => {
    const all = await world(), { account, browser } = all
    let at = 0
    for (let isDone = false; !isDone;) {
      const first = await all.open()
      await first.door.setNotices(JSON.stringify(before))
      await all.after(2 * MINUTE, first)
      first.door.close()
      const old = all.kept()?.made
      isDone = await all.closedAt(++at, page => act(page, all))
      const next = await all.open()
      await all.after(2 * MINUTE, next)
      const { made, wanted } = all.kept()!, left = account.phone().notices, there = browser.there()
      expect([next.state().notices!.problem, !!there, !!made, !!left], `closed before the ${at}th`).toEqual([undefined, wanted.on, wanted.on, wanted.on])
      if (wanted.on) {
        const to = [STUDIO, LAPTOP].filter(id => !wanted.off.includes(id))
        expect([made!.endpoint, made!.names, made!.to, left!.boxes.map(one => one.to)]).toEqual([there!.endpoint, wanted.names, to, to])
        for (const id of to) expect(await account.noticesFor(id)).toMatchObject({ n: made!.n, box: { endpoint: there!.endpoint, names: wanted.names } })
        // What was handed out with more than what is wanted now is good for nothing.
        if (old && ((old.names && !wanted.names) || old.to.some(id => !to.includes(id)))) expect(there!.endpoint).not.toBe(old.endpoint)
        expect(there!.endpoint).not.toBe(all.noGood)
      }
      next.door.close()
    }
    expect(at).toBeGreaterThan(moments)
  }, 30_000)

  it('signing out', async () => {
    let at = 0
    for (let isDone = false; !isDone;) {
      const all = await world(), { browser } = all, first = await all.open()
      await change({ on: true })(first)
      first.door.close()
      isDone = await all.closedAt(++at, page => page.door.signOut())
      const next = await all.open(), isIn = next.state().session === 'in'
      expect([isIn && at > 1, browser.there()?.endpoint, next.state().notices?.on]).toEqual([false, all.kept()?.made?.endpoint, isIn || undefined])
      next.door.close()
    }
    expect(at).toBeGreaterThan(5)
  }, 30_000)
})
