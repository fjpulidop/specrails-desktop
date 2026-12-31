/**
 * What the browser does for the notices: its worker, its permission and its one subscription, which is the same for every tab.
 * It decides nothing (`notices.ts`), and nothing that the browser never answers holds anybody up.
 */
/** How long it has to undo a subscription, and to make one: it asks the company that delivers its notices. */
const UNDO_MS = 5_000, MAKE_MS = 30_000
/** One at a time in the whole browser: two at once would undo the subscription of each other. */
const TURN = 'specrails-notices'

/** What is used of the browser, as it has it. An old one, or a page that is not safe, has only some of it. */
export interface Browser {
  navigator?: Partial<Pick<Navigator, 'userAgent' | 'maxTouchPoints' | 'serviceWorker' | 'locks'>> & { /** Only on an iPhone or iPad: it was opened from the Home Screen. */ standalone?: boolean }
  matchMedia?: (query: string) => { matches: boolean }
  Notification?: Pick<typeof Notification, 'permission' | 'requestPermission'>
  PushManager?: unknown
}

/** A notice on the screen of the phone. `says`: another one about the same thing takes the place of the one before. `opens`: its address in the app, empty when it does not say it. */
export interface Shown { says: string; opens: string }

function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('the browser does not answer')), ms) })]).finally(() => clearTimeout(timer))
}

/** `worker`: the path of the script that shows the notices while nothing of this page is open. */
export function createPush(worker: string, browser: Browser) {
  const { navigator = {}, Notification: notices } = browser, { serviceWorker: workers, locks } = navigator
  let registering: Promise<unknown> | null = null

  const registration = async (): Promise<ServiceWorkerRegistration | undefined> => workers?.getRegistration()
  const find = async (): Promise<PushSubscription | null> => (await registration())?.pushManager?.getSubscription() ?? null
  /** An iPad says that it is a Mac, and no Mac is touched with several fingers. */
  const isAppleMobile = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent ?? '') || (/Macintosh/.test(navigator.userAgent ?? '') && (navigator.maxTouchPoints ?? 0) > 1)
  const isInstalled = (): boolean => navigator.standalone === true || !!browser.matchMedia?.('(display-mode: standalone)').matches

  /** The worker writes down what it opens. An iPhone shows it without the worker, and has the whole address. */
  const opensOf = ({ data, navigate }: Notification & { navigate?: string }): string => String((data as { open?: unknown } | null)?.open ?? navigate?.split('#open=')[1] ?? '')
  const onScreen = async (): Promise<Array<Shown & { notice: Notification }>> => (await (await registration())?.getNotifications() ?? []).map(notice => ({ notice, says: JSON.stringify([notice.tag, notice.title, notice.body]), opens: opensOf(notice) }))

  /** Once in a page: the browser itself looks whether there is a newer one. */
  const register = (): Promise<unknown> => registering ??= Promise.resolve(workers!.register(worker, { scope: './', updateViaCache: 'none' })).catch((error: unknown) => { registering = null; throw error })

  return {
    /** What is missing here to have notices. `install`: on an iPhone or iPad, only what is in the Home Screen has them. */
    lacks: (): 'install' | 'unsupported' | null => isAppleMobile() && !isInstalled() ? 'install' : workers && locks && notices && browser.PushManager ? null : 'unsupported',
    permission: (): NotificationPermission => notices?.permission ?? 'default',
    /** A browser only shows the question right after a tap: whoever calls it has waited for nothing before. */
    ask: (): Promise<NotificationPermission> => notices!.requestPermission(),
    register,
    find: (): Promise<PushSubscription | null> => inTime(find(), UNDO_MS),
    async make(applicationServerKey: Uint8Array<ArrayBuffer>): Promise<PushSubscription> {
      await inTime(register(), MAKE_MS)
      const { pushManager } = await inTime(workers!.ready, MAKE_MS)
      return inTime(pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }), MAKE_MS)
    },
    /** Whatever was given out of it is good for nothing from then on. False: it is still there, as far as is known. It never fails. */
    async undo(): Promise<boolean> {
      const undoing = async (): Promise<boolean> => { const there = await find(); return !there || await there.unsubscribe() || !await find() }
      try { return await inTime(undoing(), UNDO_MS) } catch { return false }
    },
    /** The notices that are on the screen. It never fails. */
    async onScreen(): Promise<Shown[]> { try { return (await inTime(onScreen(), UNDO_MS)).map(({ says, opens }) => ({ says, opens })) } catch { return [] } },
    /** Takes them away. `only`: the ones that say the same as one of these. */
    async clear(only?: readonly Shown[]): Promise<void> {
      if (only?.length === 0) return
      try { for (const { notice, says } of await onScreen()) if (!only || only.some(one => one.says === says)) notice.close() } catch { /* they stay until they are tapped */ }
    },
    /** `ms`: whoever waits for longer than that is told that it failed. */
    inTurn: <T>(work: () => Promise<T>, ms?: number): Promise<T> => locks!.request(TURN, ms === undefined ? {} : { signal: AbortSignal.timeout(ms) }, work) as Promise<T>,
  }
}
export type Push = ReturnType<typeof createPush>
