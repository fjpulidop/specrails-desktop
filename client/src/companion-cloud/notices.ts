/**
 * How the computers may tell this phone something while its page is closed. The browser gives one subscription; each computer gets, in a
 * box that only it opens, where to send and with which keys, and the server gives out, one at a time, the passes that this phone signs.
 *
 * `step` is the only one that changes anything: it looks at what the person wants, what the browser has, what was left and what the
 * server says, and brings them together. What narrows (without names, without one of the computers, turned off) always undoes the subscription
 * first: whatever was handed out with it is good for nothing, whoever keeps it and whatever the server does.
 *
 * A failure here is only of the notices: nothing else waits for it. Neither the subscription nor a key is ever told, nor written in the console.
 */
import { z } from 'zod'
import { isPushAddress, mayOpen, writeNoticeBox } from '../../../server/modules/cloud-profiles/domain/notice-box'
import { noticeExamples, noticeLang, type NoticeLang } from '../../../server/modules/cloud-profiles/domain/notice-texts'
import type { NoticeEnd } from '../../../server/modules/cloud-profiles/domain/contract'
import { base64url, createProfileKey, sealNotices, sealPass } from '../../../server/modules/cloud-profiles/domain/encryption'
import { CloudRefusal, CloudUnreachable } from '../../../server/modules/cloud-profiles/ports'
import type { ComputerSays } from '../../../server/modules/cloud-profiles/runtime/computer-documents'
import type { Cloud, Credentials } from './cloud'
import type { Identity, Keep, KeptNotices } from './keep'
import type { Push, Shown } from './push'
import { believes, type Session } from './session'
import { base64Of, bytesOf } from './unseal'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** Each pass is good for 23 hours, and they overlap: the one of now always has an hour left. All of them last 41 days. */
const PASSES = 45, PASS_EVERY_MS = 22 * HOUR, PASS_MS = 23 * HOUR, EARLIER_MS = 5 * MINUTE, RENEWED_MS = 7 * DAY
const SENDER = 'https://specrails.dev'
/** The clock of this phone is put right by the one of the server when it is wrong by more than the first, and by less than the second: then it is the server that is wrong. */
const SMALL_SKEW_MS = 2 * MINUTE, LARGE_SKEW_MS = 48 * HOUR
/** Between what leaves by itself and the next: twice as long each time, whatever the server says or refuses. */
const PAUSE_MS = MINUTE, LONGEST_PAUSE_MS = HOUR
/** A computer may say that the subscription is no good because of something else: another one is made once a day at most. */
const REPAIR_MS = DAY
/** What the person does waits this long, at most, for another tab. */
const TURN_MS = 30_000
/** That a test was sent is news for so long since it was asked for: a computer that slept sends it a quarter of an hour later at most. */
const TEST_IS_NEWS_MS = 20 * MINUTE
/** A number that nobody reaches by counting is not one. */
const HIGHEST = 2 ** 31

export interface NoticesState {
  /** `server`: it does not know of notices. */
  can: 'yes' | 'install' | 'blocked' | 'unsupported' | 'server'
  /** What the person wants. */
  on: boolean
  names: boolean
  /** `permission`: the browser took it back, and a tap is needed. `not_told`: the server does not know yet, and it is tried again. `failed`: no subscription could be made, or the one before could not be undone. */
  problem?: 'permission' | 'not_told' | 'failed'
  /** When the computers can tell nothing more unless the page is opened before. */
  until: string | null
  /** In the language of the page. */
  examples: Record<'plain' | 'named', { title: string; body: string }>
  computers: ComputerNotices[]
}
/** `old`: its version knows of no notices. `not_compared`: the person has not compared this phone there. `off`: turned off there. `waiting`: it has not taken the last box yet. */
export interface ComputerNotices { id: string; name: string; wanted: boolean; stands: 'old' | 'not_compared' | 'off' | 'waiting' | 'ready'; /** It does what this phone asks. */ accepts: boolean; last?: { /** Of UTC. */ day: string; /** The moment. One with an earlier Specrails only says the day. */ at?: string; how: NoticeEnd; /** It says how the last test went, which was asked for here some minutes ago. */ test: boolean } }
export type SetNotices = 'done' | 'denied' | 'dismissed' | 'install' | 'unsupported' | 'server' | 'not_told' | 'failed'
export type TestNotices = 'asked' | 'off' | 'server' | 'not_told' | 'failed'

type Made = NonNullable<KeptNotices['made']>
type Subscription = Pick<Made, 'endpoint' | 'publicKey' | 'signKey' | 'topicKey'>
/** `permission`: the browser does not say that it may. */
type Outcome = 'done' | 'not_told' | 'failed' | 'permission' | 'unsupported'

const Change = z.object({ on: z.boolean().optional(), names: z.boolean().optional(), computers: z.record(z.string(), z.boolean()).optional() })
function readChange(text: string): z.infer<typeof Change> | null { try { return Change.safeParse(JSON.parse(text)).data ?? null } catch { return null } }
const isSame = (some: readonly string[], others: readonly string[]): boolean => some.length === others.length && some.every(one => others.includes(one))
/** Never its message: what a browser says of a subscription may have its address in it. */
const warn = (error: unknown): void => console.warn('[cloud] the notices are not up to date:', error instanceof CloudRefusal ? error.code : (error as Error)?.name)

export interface NoticesDeps {
  keep: Keep
  cloud: Cloud
  session: Session
  push: Push
  /** What a computer says of itself. */
  saysOf(computer: string): ComputerSays | null
  /** What the computers say has been read: until then, that one says nothing means nothing. */
  isRead(): boolean
  /** The address of the page: what a notice opens. */
  page: string
  /** The one that the page is in now. */
  language(): string
  now?: () => number
  /** There may be something else to show. */
  changed(): Promise<void>
}
export function createNotices({ keep, cloud, session, push, saysOf, isRead, page, language, now = Date.now, changed }: NoticesDeps) {
  const langNow = (): NoticeLang => noticeLang(language())
  let kept: KeptNotices | undefined, isStopped = false
  /** The server has shown since the page opened that it knows of notices. One that says nothing afterwards changes nothing of what is shown. */
  let isKnown = false
  /** The subscription is of a company that no computer would send to. */
  let isElsewhere = false
  let last: Outcome | undefined, byHand = 0, isWaiting = false
  /** The computers were told the language that this page is in. Another one afterwards is of a page that was opened later: the two would say theirs by turns. */
  let isSpoken = false
  /** When something last left, or was tried, and how long nothing else does by itself. */
  let triedAt = -Infinity, pause = 0
  /** What the server has may not be what it was last told: something left, and nobody answered. */
  let isUnsure = false
  /** What it was told the last time that this was looked at, here or in another tab, and since when: a list that was asked for before says what there was before. */
  let told = '', toldAt = 0
  /** Of what is on the screen of the phone, what the app can say by now, with the page in front. And whether it has not looked yet since it was shown. */
  let sayable: readonly Shown[] = [], isJustShown = false

  // ── What is known ────────────────────────────────────────────────────────────────────────

  const isMine = (): boolean => !!kept && kept.device === session.identity()?.device
  /** The computers that may tell something, as the person wants it. */
  const wantedOf = (own: Identity | undefined, { off }: KeptNotices['wanted']): string[] => own ? own.compared.filter(id => believes(own, id) && !off.includes(id)) : []
  /** With no computer that may, it is off. */
  const isOn = (some = kept, own = session.identity()): boolean => !!some?.wanted.on && wantedOf(own, some.wanted).length > 0
  /** What the server says of this phone, if it was asked for after it was told the last thing. Undefined: it says nothing that counts. */
  function saidNow(): { changedAt: number; to: string[] } | null | undefined { const row = session.row(); return row && row.asked > toldAt ? row.notices : undefined }
  /** The server has what it was given, or nothing if it is off, as far as it has said. */
  function isTold(some: KeptNotices | undefined, on: boolean): boolean {
    const said = saidNow()
    if (!on) return said === undefined ? !some?.told && !isUnsure : said === null
    return !!some?.made && !!some.told && (said === undefined || (said !== null && said.changedAt === some.told.changedAt && isSame(said.to, some.told.to)))
  }
  /** And what it was given is what the person wants now. */
  function isInStep(some: KeptNotices | undefined, own: Identity | undefined): boolean {
    const on = isOn(some, own), made = some?.made
    return isTold(some, on) && (!on || (!!made && made.names === some!.wanted.names && (made.lang === langNow() || isSpoken) && isSame(wantedOf(own, some!.wanted), made.to)))
  }
  function can(): NoticesState['can'] | null {
    isKnown ||= session.offers('notices') === true || session.row()?.notices !== undefined
    const isServer = isKnown || (isMine() && !!kept!.told)
    if (!session.isIn() || (!isServer && session.offers('notices') === null)) return null
    // No computer takes a box that opens another page.
    return !isServer ? 'server' : push.lacks() ?? (isElsewhere || !mayOpen(page, cloud.server) ? 'unsupported' : push.permission() === 'denied' ? 'blocked' : 'yes')
  }
  function problem(on: boolean): NoticesState['problem'] {
    if (on && (push.permission() !== 'granted' || last === 'permission')) return 'permission'
    return last === 'failed' ? 'failed' : byHand || isInStep(isMine() ? kept : undefined, session.identity()) ? undefined : 'not_told'
  }
  function computers(): ComputerNotices[] {
    const me = session.identity()!.device, some = isMine() ? kept : undefined, made = some?.made, test = some?.test && Math.abs(now() - some.test.at) < TEST_IS_NEWS_MS ? some.test : undefined
    // With an earlier box that said the same it tells the same: the last one may be there only because of another computer.
    const isGood = (n: number): boolean => !!made && n >= made.since && n <= made.n
    return session.known().filter(({ compared }) => compared).map(({ id, name }) => {
      // What did not work with an earlier one is put right by the last one.
      const says = saysOf(id), mine = says?.notices?.[me], end = mine?.last && (mine.last.how === 'taken' ? isGood(mine.last.n) : mine.last.n === made?.n) ? mine.last : undefined
      const stands = !says && !isRead() ? 'waiting' : !says?.notices ? 'old' : !mine ? 'not_compared' : !mine.sends ? 'off' : isGood(mine.n) ? 'ready' : 'waiting'
      return { id, name, wanted: !some?.wanted.off.includes(id), stands, accepts: !!says?.accepts.includes(me), ...(end ? { last: { day: end.day, ...(end.at ? { at: end.at } : {}), how: end.how, test: !!end.test && end.test === test?.id && test.to === id } } : {}) }
    })
  }

  // ── Bringing it in step ──────────────────────────────────────────────────────────────────

  /** The hour, as the server has it: the companies that deliver the notices refuse a pass of another day. */
  function rightNow(): number { const skew = session.row()?.skew ?? 0, off = Math.abs(skew); return now() - (off >= SMALL_SKEW_MS && off <= LARGE_SKEW_MS ? skew : 0) }
  /** Something may leave: the server has listed this phone and knows of notices, and it is not too soon. What it says that it knows is asked for less often: it may be of the version before. */
  const mayLeave = (): boolean => session.row()?.notices !== undefined && Math.abs(now() - triedAt) >= pause
  function tried(): void { triedAt = now(); pause = Math.min(pause * 2 || PAUSE_MS, LONGEST_PAUSE_MS) }
  function wasTold(some: KeptNotices | undefined): void { told = JSON.stringify(some?.told ?? null); toldAt = session.turn() }
  async function change(device: string, changing: (kept: KeptNotices) => KeptNotices): Promise<KeptNotices | undefined> { return kept = await keep.changeNotices(device, changing) }
  const without = ({ made: _made, ...rest }: KeptNotices): KeptNotices => rest

  async function subscribe(): Promise<Subscription | null> {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) as CryptoKeyPair, publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
    const { endpoint } = await push.make(publicKey)
    return isPushAddress(endpoint) ? { endpoint, publicKey: base64url(publicKey), signKey: pair.privateKey, topicKey: base64url(createProfileKey()) } : null
  }
  /** One for each day, from a little before now. */
  async function passesOf({ endpoint, signKey }: Pick<Subscription, 'endpoint' | 'signKey'>, key: Uint8Array, place: { accountId: string; phoneId: string; n: number }, at: number): Promise<Array<{ from: number; body: string }>> {
    const text = (value: object): string => base64url(new TextEncoder().encode(JSON.stringify(value))), head = text({ typ: 'JWT', alg: 'ES256' }), aud = new URL(endpoint).origin, first = Math.floor((at - EARLIER_MS) / 1000) * 1000
    return Promise.all(Array.from({ length: PASSES }, async (_, day) => {
      const from = first + day * PASS_EVERY_MS, said = `${head}.${text({ aud, exp: (from + PASS_MS) / 1000, sub: SENDER })}`
      const signed = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signKey, new TextEncoder().encode(said)))
      return { from, body: base64Of(await sealPass(`${said}.${base64url(signed)}`, key, { ...place, from })) }
    }))
  }

  /** `test`: the computer that is asked for one. One at a time in the whole browser: what is kept is read again here. */
  async function step(test?: string): Promise<Outcome> {
    const found = await keep.notices(), own = found.identity?.server === cloud.server ? found.identity : undefined, me = session.identity()?.device
    // Another tab signed in or out: this one knows who it is at its next look.
    if (own && own.device !== me) return last ?? 'done'
    let there = await push.find(), isStuck = false
    const undo = async (): Promise<boolean> => { if (there && !isStuck) { if (await push.undo()) there = null; else isStuck = true } return !there }
    // Of nobody, or of a page that closed before writing it down.
    if (there && there.endpoint !== (own && found.kept?.made?.endpoint)) await undo()
    if (!own) return there ? 'failed' : 'done'
    kept = found.kept
    isSpoken ||= kept?.made?.lang === langNow()
    if (JSON.stringify(kept?.told ?? null) !== told) wasTold(kept)
    // Not let in yet: there is nobody to leave anything for.
    if (!own.entered) return last ?? 'done'

    const who: Credentials = { token: own.token, device: own.device }, on = isOn(kept, own)
    // It has stood for a while: a server that agrees only by turns, or a browser that forgets each subscription, would start it again every time.
    if (saidNow() !== undefined && isTold(kept, on) && Math.abs(now() - triedAt) >= LONGEST_PAUSE_MS) pause = 0
    if (!on) {
      const isUndone = await undo()
      if (kept?.made) await change(own.device, without)
      if (!isTold(kept, false) && mayLeave()) await forget(who)
      return !isUndone ? 'failed' : isTold(kept, false) ? 'done' : 'not_told'
    }
    // One that nobody wrote down is still there: the browser gives no other.
    if (isStuck) return 'failed'

    const wanted = kept!.wanted, to = wantedOf(own, wanted), made = kept!.made
    if (made && ((made.names && !wanted.names) || made.to.some(id => !to.includes(id)))) {
      // Nothing new is said while what was said before is still good.
      if (!await undo()) return 'failed'
      await change(own.device, without)
    }
    if (push.permission() !== 'granted') return 'permission'
    // Once a day by the phone's own clock: the server moves the other one.
    const at = rightNow(), isBroken = !!made && !!there && isRefused(own, made) && Math.abs(now() - (kept?.repairedAt ?? -Infinity)) >= REPAIR_MS
    const same = there && !isBroken ? made : undefined
    // Also when they were made with a clock that was ahead: none is good until then.
    if (same && !test && isInStep(kept, own) && at >= same.at - EARLIER_MS && at - same.at < RENEWED_MS) return 'done'
    if (!mayLeave()) {
      if (there) return !test && isInStep(kept, own) ? 'done' : 'not_told'
      // What was told is of a subscription that is not there any more: nothing gets here.
      return last === 'failed' || last === 'permission' ? last : kept?.made ? 'failed' : 'not_told'
    }

    tried()
    if (same) return leave(own, who, same, to, wanted.names, at, test)
    if (!await undo()) return 'failed'
    if (isBroken) await change(own.device, before => ({ ...before, repairedAt: now() }))
    let fresh: Subscription | null
    try { fresh = await subscribe() } catch (error) {
      warn(error)
      // Some browsers want a tap for each one, although they may show them.
      return (error as Error)?.name === 'NotAllowedError' ? 'permission' : 'failed'
    }
    if (fresh) return leave(own, who, fresh, to, wanted.names, at, test)
    isElsewhere = true
    await push.undo()
    await change(own.device, before => ({ ...without(before), wanted: { ...before.wanted, on: false } }))
    return 'unsupported'
  }

  /** A computer that has the last box says that its notices do not get here. */
  const isRefused = (own: Identity, made: Made): boolean => own.compared.some(id => { const end = believes(own, id) ? saysOf(id)?.notices?.[own.device]?.last : undefined; return end?.n === made.n && (end.how === 'gone' || end.how === 'refused') })

  /** A box for each of these computers, and the passes, in the place of all that the server has. */
  async function leave(own: Identity, who: Credentials, { endpoint, publicKey, signKey, topicKey }: Subscription, to: string[], names: boolean, at: number, test?: string): Promise<Outcome> {
    const lang = langNow(), said = own.compared.flatMap(id => believes(own, id) ? saysOf(id)?.notices?.[own.device]?.n ?? [] : []).filter(n => n <= HIGHEST)
    const n = (await change(own.device, before => ({ ...before, n: Math.max(before.n, ...said) + 1 })))?.n, there = await push.find()
    // Signed out meanwhile in another tab, or taken away by the browser itself.
    if (n === undefined || there?.endpoint !== endpoint) { await push.undo(); return 'failed' }
    const phone = { id: own.device, publicKey: own.publicKey, privateKey: own.privateKey }, accountId = own.account.id, passKey = createProfileKey(), keyOf = (name: PushEncryptionKeyName): string => base64url(new Uint8Array(there.getKey(name)!))
    const box = { v: 1 as const, endpoint, p256dh: keyOf('p256dh'), auth: keyOf('auth'), publicKey, passKey: base64url(passKey), topicKey, app: page, lang, names }, asked = test ? { id: base64url(crypto.getRandomValues(new Uint8Array(16))), at } : null
    const passes = await passesOf({ endpoint, signKey }, passKey, { accountId, phoneId: own.device, n }, at)
    const boxes = await Promise.all(to.map(async id => ({ to: id, body: base64Of(await sealNotices(writeNoticeBox({ ...box, ...(asked && id === test ? { test: asked } : {}) }), phone, { id, publicKey: bytesOf(own.seen[id]!) }, accountId, n)) })))

    const isStill = await change(own.device, ({ told: _told, ...before }) => {
      const was = before.made, isSame = !!was && was.endpoint === endpoint && was.names === names && was.lang === lang && at < was.until
      return { ...before, made: { endpoint, publicKey, signKey, topicKey, n, since: isSame ? was.since : n, names, to, lang, at, until: passes.at(-1)!.from + PASS_MS }, ...(asked ? { test: { id: asked.id, to: test!, at: now() } } : {}) }
    })
    if (!isStill) { await push.undo(); return 'failed' }
    isUnsure = true
    // It may be in another one by now.
    isSpoken = lang === langNow()
    try {
      const { changedAt, kept: has } = await cloud.leaveNotices(who, { boxes, passes })
      isUnsure = false
      if (changedAt !== null && has.length) await change(own.device, before => ({ ...before, told: { changedAt, to: has } }))
      wasTold(kept)
      return kept?.told ? 'done' : 'not_told'
    } catch (error) { return untold(error) }
  }
  async function forget(who: Credentials): Promise<void> {
    tried()
    try {
      await cloud.forgetNotices(who)
      isUnsure = false
      if (kept?.told) await change(who.device, ({ told: _told, ...before }) => before)
      wasTold(kept)
    } catch (error) { untold(error) }
  }
  function untold(error: unknown): Outcome {
    // One that refuses it has not taken it.
    if (!(error instanceof CloudUnreachable)) isUnsure = false
    warn(error)
    return 'not_told'
  }

  /** `hand`: the person asked for it. It never fails: what goes wrong is tried again with the next list. */
  async function bring({ hand = false, test }: { hand?: boolean; test?: string } = {}): Promise<Outcome> {
    // One that is waiting for its turn will look at everything then.
    if (isStopped || (isWaiting && !hand)) return last ?? 'done'
    if (push.lacks()) return 'unsupported'
    if (!hand) isWaiting = true
    let how: Outcome
    // The pause ends in its turn: something that was leaving by itself until then starts another one.
    try { how = await push.inTurn(() => { if (hand) pause = 0; else isWaiting = false; return isStopped ? Promise.resolve<Outcome>('done') : step(test) }, hand ? TURN_MS : undefined) } catch (error) {
      if (!hand) isWaiting = false
      if (!isStopped) warn(error)
      how = 'failed'
    }
    last = how
    if (!isStopped) await changed()
    return how
  }

  return {
    /** What is kept of whoever is in now, to show it before anybody answers. */
    async load(): Promise<void> {
      last = undefined; pause = 0; isUnsure = false
      try { ({ kept } = await keep.notices()) } catch (error) { warn(error) }
      wasTold(kept)
    },
    /** Undefined: nobody is in, or the server has not said yet whether it knows of notices. */
    state(): NoticesState | undefined {
      const is = can()
      if (!is) return undefined
      const some = isMine() ? kept : undefined, on = isOn(some), wrong = problem(on)
      return { can: is, on, names: !!some?.wanted.names, ...(wrong ? { problem: wrong } : {}), until: some?.made ? new Date(some.made.until).toISOString() : null, examples: noticeExamples(langNow()), computers: computers() }
    },
    bring,
    /** The page is opened, or shown again. What is on the screen stays there: until the server answers, the app does not know what it said. */
    async shown(): Promise<void> {
      isJustShown = true
      // The browser has the file of the worker from the last time, which may be another one by now.
      if (!push.lacks() && isOn()) await push.register().catch(warn)
    },
    /** What is on the screen as a look begins: once it ends well the app says all that, and nothing that came later. */
    onScreen: (): Promise<Shown[]> => push.lacks() ? Promise.resolve([]) : push.onScreen(),
    /** Such a look ended well, with the page in front. `isOver`: something that waited for the person does not any more. The rest stays while the page is in front: there may be nobody there. */
    async looked(there: readonly Shown[], isOver: boolean): Promise<void> {
      const isFirst = isJustShown
      sayable = there; isJustShown = false
      if (isFirst || isOver) await push.clear(there)
    },
    /** Nobody sees the page any more. Whoever did has no use for the notices of what they have seen. The rest stays: the app may not have had time to say it. */
    hidden(isUnseen: (address: string) => boolean): void { void push.clear(sayable.filter(({ opens }) => !isUnseen(opens))); sayable = [] },
    /** The page is in another language: the computers are told, and the examples are shown in it. */
    async speak(): Promise<void> {
      isSpoken = false
      byHand++
      await bring({ hand: true })
      byHand--
      await changed()
    },
    /** Whoever was here leaves: nothing that was handed out is good any more. It does not wait for its turn: there may be somebody who never ends. */
    async undo(): Promise<boolean> { void push.clear(); return push.lacks() ? true : push.undo() },

    async set(text: string): Promise<SetNotices> {
      const asked = readChange(text), is = can()
      if (!asked || !is) return 'failed'
      if (asked.on && is !== 'yes' && is !== 'blocked') return is
      byHand++
      try {
        if (asked.on) { const said = await push.ask(); if (said !== 'granted') return said === 'denied' ? 'denied' : 'dismissed' }
        const own = session.identity(), hadNames = !!kept?.wanted.names
        if (!own || !await change(own.device, before => {
          const off = new Set(before.wanted.off)
          for (const [id, may] of Object.entries(asked.computers ?? {})) if (own.compared.includes(id)) off[may ? 'delete' : 'add'](id)
          const wanted = { on: asked.on ?? before.wanted.on, names: asked.names ?? before.wanted.names, off: [...off] }
          // Turning it on with every computer off would do nothing, and without the last one it is off: one that is compared later turns nothing on by itself.
          return { ...before, wanted: wantedOf(own, wanted).length ? wanted : asked.on && !asked.computers ? { ...wanted, off: [] } : { ...wanted, on: false } }
        })) return 'failed'
        // What they no longer want is not left on the screen, neither what comes until the subscription is undone.
        const isLess = !isOn() || (hadNames && !kept!.wanted.names)
        if (isLess) void push.clear()
        const how = await bring({ hand: true })
        if (isLess) await push.clear()
        return how === 'permission' ? push.permission() === 'denied' ? 'denied' : 'dismissed' : how
      } catch (error) { warn(error); return 'failed' } finally { byHand--; await changed() }
    },
    async test(computer: string): Promise<TestNotices> {
      const is = can()
      if (!is) return 'failed'
      if (is === 'server') return 'server'
      const there = computers().find(({ id }) => id === computer)
      // It would not send it: how it stands says why.
      if (!isOn() || !there?.wanted || !['waiting', 'ready'].includes(there.stands) || push.permission() !== 'granted') return 'off'
      byHand++
      try {
        const how = await bring({ hand: true, test: computer })
        return how === 'done' && kept?.told?.to.includes(computer) ? 'asked' : how === 'done' || how === 'not_told' ? 'not_told' : 'failed'
      } finally { byHand--; await changed() }
    },
    stop(): void { isStopped = true },
  }
}
export type Notices = ReturnType<typeof createNotices>
