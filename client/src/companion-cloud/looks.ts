/** When the server is asked what is new: more often while somebody is using the page, and never while nobody sees it. */
const IN_USE_MS = 10_000, IDLE_MS = 60_000
/** The person is letting this phone in on a computer, and waits to see it here. */
const WAITING_MS = 5_000
/** After this long without touching anything, nobody is using it. */
const STILL_USED_MS = 2 * 60_000

/** What happens around the page. */
export interface Around {
  isHidden(): boolean
  /** `used`: somebody touches it, or it is shown or hidden. `online`: there is a network again. Answers how to stop. */
  listen(heard: (what: 'used' | 'online') => void): () => void
}
export const thisPage: Around = {
  isHidden: () => document.visibilityState === 'hidden',
  listen(heard) {
    const used = (): void => heard('used'), online = (): void => heard('online'), events: Array<[EventTarget, string, () => void]> = [[document, 'visibilitychange', used], [window, 'pointerdown', used], [window, 'keydown', used], [window, 'online', online]]
    for (const [target, name, listener] of events) target.addEventListener(name, listener, { passive: true })
    return () => { for (const [target, name, listener] of events) target.removeEventListener(name, listener) }
  },
}

export interface LooksDeps {
  /** It never fails. One at a time. */
  look(hurry: boolean): Promise<void>
  /** The one that is under way ends at once, without having read everything. */
  leaveOff?(): void
  isWaiting(): boolean
  /** How soon, at most, while something is awaited that comes with a look. */
  awaited?(): number | null
  /** The page was hidden, and somebody sees it again; or nobody sees it any more. */
  shown?(): void
  hidden?(): void
  /** There is a network again, or another one. */
  online?(): void
  around: Around
  now?: () => number
}
export function createLooks({ look, leaveOff, isWaiting, awaited = () => null, shown, hidden, online, around, now = Date.now }: LooksDeps) {
  let running: Promise<void> | null = null, next: Promise<void> | null = null, hurried = false, stopped = false, wasHidden = around.isHidden()
  let usedAt = now(), endedAt = -Infinity, timer: ReturnType<typeof setTimeout> | undefined

  const pace = (): number => Math.min(Math.abs(now() - usedAt) > STILL_USED_MS ? IDLE_MS : isWaiting() ? WAITING_MS : IN_USE_MS, awaited() ?? Infinity)
  function plan(): void {
    clearTimeout(timer)
    if (stopped || running || around.isHidden()) return
    // The clock of the phone may have been put back: it never waits more than its turn.
    const turn = pace()
    timer = setTimeout(() => void run(), Math.min(turn, Math.max(0, endedAt + turn - now())))
  }
  function run(): Promise<void> {
    if (stopped) return Promise.resolve()
    // Whoever asks while one is going on wants what there is from now on.
    if (running) return next ??= running.then(() => { next = null; return run() })
    clearTimeout(timer)
    const hurry = hurried
    hurried = false
    return running = look(hurry).finally(() => { running = null; endedAt = now(); plan() })
  }
  function used(): void { usedAt = now(); plan() }
  const deaf = around.listen(what => {
    const isHidden = around.isHidden(), isOther = isHidden !== wasHidden
    wasHidden = isHidden
    if (isOther && isHidden) hidden?.()
    // Whoever tapped a notice may come with nothing but this. What was read before is old, also a moment ago, and nobody may ever answer what was being asked when the phone slept.
    if (isOther && !isHidden) { usedAt = now(); shown?.(); if (running) leaveOff?.(); void run() }
    else if (what === 'used') used()
    else if (!isHidden) { online?.(); void run() }
    // As soon as somebody sees the page.
    else endedAt = -Infinity
  })

  return {
    used,
    /** What is awaited may be something else now. */
    plan,
    /** Now, also what was going to wait a little more. */
    look(): Promise<void> { hurried = true; return run() },
    stop(): void { stopped = true; clearTimeout(timer); deaf() },
  }
}
