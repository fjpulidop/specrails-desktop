/**
 * The browser of a phone as `push.ts` finds it: its permission, its worker, the one subscription that all its tabs share, the notices
 * that are on the screen, and its locks. Each test changes what it needs in what is here.
 */
import { base64url } from '../../../../server/modules/cloud-profiles/domain/encryption'
import { COMPANION_PAGE } from '../../../../server/modules/cloud-profiles/domain/notice-box'
import type { Browser } from '../push'

export const ANDROID = 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36'
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const failure = (name: string): Error => Object.assign(new Error(`${name} of https://fcm.googleapis.com/fcm/send/secret`), { name })
const later = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

export interface Subscribed { endpoint: string; /** The one that the phone sends with. */ key: string; p256dh: string; auth: string }

export function createBrowser({ userAgent = ANDROID, host = 'https://fcm.googleapis.com/fcm/send/' }: { userAgent?: string; host?: string } = {}) {
  /** Every subscription there has been, in order, and the one there is. */
  const made: Subscribed[] = [], calls: string[] = [], waiting: Array<() => void> = []
  let there: Subscribed | null = null, registration: object | undefined, held = false, before: Promise<unknown> | null = null
  const world = {
    made, calls,
    there: (): Subscribed | null => there,
    /** The browser forgets it by itself, as when the person takes the permission away. */
    drop(): void { there = null },
    permission: 'default' as NotificationPermission,
    /** What the person answers to the question. */
    answer: 'granted' as NotificationPermission,
    /** `unsubscribe()` fails, always or only the next time, or never answers. */
    stuck: null as 'fails' | 'fails once' | 'hangs' | null,
    /** `subscribe()` fails with an error of this name. */
    refuses: null as string | null,
    /** Something happens in between: just after there is a new subscription, or when somebody looks at the one there is. */
    onMade: null as (() => Promise<void>) | null, onFound: null as (() => Promise<void>) | null,
    /** What each notice on the screen says, which is its tag and what it opens too. An iPhone has two with the same one. */
    shown: [] as string[],
    /** Nobody holds the lock nor waits for it, and nothing is about to ask for it. */
    async settled(): Promise<void> { for (let quiet = 0; quiet < 25; quiet = held || waiting.length ? 0 : quiet + 1) await later() },
    /** Another tab holds the lock until it is told to let go. */
    async hold(): Promise<() => void> { let free = (): void => undefined; await new Promise<void>(taken => { void locks.request('specrails-notices', {}, () => { taken(); return new Promise<void>(resolve => { free = resolve }) }) }); return free },
    /** Whatever comes from now on waits for this. */
    slow(until: Promise<unknown> | null): void { before = until },
  }
  const locks = {
    async request(name: string, { signal }: { signal?: AbortSignal }, work: () => Promise<unknown>): Promise<unknown> {
      if (name !== 'specrails-notices') throw new Error(`nobody knows the lock ${name}`)
      while (held) await new Promise<void>((resolve, reject) => { waiting.push(resolve); signal?.addEventListener('abort', () => { waiting.splice(waiting.indexOf(resolve), 1); reject(signal.reason as Error) }) })
      held = true
      try { return await work() } finally { held = false; waiting.shift()?.() }
    },
  }
  const asSeen = (one: Subscribed) => ({
    endpoint: one.endpoint,
    getKey: (name: 'p256dh' | 'auth') => { const text = atob(one[name].replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(text, character => character.charCodeAt(0)).buffer },
    async unsubscribe(): Promise<boolean> {
      calls.push('unsubscribe')
      await before
      if (world.stuck === 'fails') throw failure('AbortError')
      if (world.stuck === 'fails once') { world.stuck = null; throw failure('AbortError') }
      if (world.stuck === 'hangs') return new Promise(() => undefined)
      await later()
      if (there !== one) return false
      there = null
      return true
    },
  })
  const pushManager = {
    getSubscription: async () => { await later(); const found = there && asSeen(there); await world.onFound?.(); return found },
    async subscribe({ userVisibleOnly, applicationServerKey }: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) {
      calls.push('subscribe')
      await later()
      if (world.permission !== 'granted' || !userVisibleOnly) throw failure('NotAllowedError')
      if (world.refuses) throw failure(world.refuses)
      // One at a time, and only for the key that it was made with.
      if (there && there.key !== base64url(applicationServerKey)) throw failure('InvalidStateError')
      const { publicKey } = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as CryptoKeyPair
      there = { endpoint: `${host}${crypto.randomUUID()}`, key: base64url(applicationServerKey), p256dh: base64url(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))), auth: base64url(crypto.getRandomValues(new Uint8Array(16))) }
      made.push(there)
      const seen = asSeen(there)
      await world.onMade?.()
      return seen
    },
  }
  /** An iPhone shows it without the worker, which is who writes down what it opens. */
  const opening = (address: string): object => userAgent === IPHONE ? { data: null, navigate: `${COMPANION_PAGE}#open=${address}` } : { data: { open: address } }
  const workers = {
    async register(path: string, options: { scope: string; updateViaCache: string }) { calls.push(`register ${path} ${options.scope} ${options.updateViaCache}`); await later(); return registration ??= { pushManager, getNotifications: async () => world.shown.map(says => ({ tag: says, title: says, body: '', ...opening(says), close: () => { world.shown.splice(world.shown.indexOf(says), 1) } })) } },
    getRegistration: async () => { await later(); return registration },
    get ready() { return registration ? Promise.resolve(registration) : new Promise(() => undefined) },
  }
  return Object.assign(world, {
    browser: {
      navigator: { userAgent, maxTouchPoints: 5, serviceWorker: workers, locks },
      Notification: { get permission() { return world.permission }, requestPermission: () => { calls.push('ask'); return Promise.resolve(world.answer).then(answer => { if (world.permission === 'default') world.permission = answer; return world.permission }) } },
      PushManager: class {},
    } as unknown as Browser,
  })
}
export type FakeBrowser = ReturnType<typeof createBrowser>
