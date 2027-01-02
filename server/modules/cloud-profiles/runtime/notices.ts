/**
 * This computer tells the phones of the person what waits for them, while their app is closed. Each phone leaves a box for each computer,
 * with where to send and with what (`domain/notice-box.ts`), and a pass for today; the server hands them over with who is in the account
 * and opens none of it. After each round it is looked at what this computer wrote (`domain/notice-rule.ts`), noted, and sent from here
 * straight to the company that delivers the notices of that phone.
 *
 * - A box is opened, and something sent with it, only while this computer is in the account and the letters of that phone were compared
 *   here, with that key and not the one that the server lists. Both are asked right before each one leaves.
 * - A phone that has its app in front is told nothing: the app says it (`in-front.ts`).
 * - It only tells: it asks nothing of anybody, and nothing here waits for it. What goes wrong is logged and stays here.
 * - What is in a box is only in memory. After opening Specrails it comes again with the first list.
 */
import { createHmac, randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { localDayOf } from '../../../util/local-day'
import { isAppAuthored } from '../../missions/runtime/person-messages'
import { documentName, parseDocumentName, type ComputerView, type Json, type MissionDocument, type NoticeEnd, type PhoneNotices, type SpecDocument } from '../domain/contract'
import { openNotices, openPass } from '../domain/encryption'
import { isNoticeAddress, noticeAddress, noticePage, readNoticeBox, type NoticeBox } from '../domain/notice-box'
import { addressOf, beganAt, dueFrom, factsIn, isAlone, isNew, lastsUntil, standsNow, type NoticeReading } from '../domain/notice-rule'
import { noticeWords, type NoticeAbout, type NoticeKind } from '../domain/notice-texts'
import { wrongIn } from '../domain/shapes'
import type { DeviceKeys, SendPush } from '../ports'
import { messageOf, titleIn } from './documents'
import { createNoticeLedger, type Changed, type NoticePhone, type Waiting } from './notice-ledger'
import { createInFront, type Happened, type HeardPhone } from './in-front'
import { CloudError } from './refusal'
import type { CloudSession } from './session'
import type { CloudStore } from './store'

export interface NoticesDeps {
  db: DbInstance
  store: CloudStore
  session: DeviceKeys & Pick<CloudSession, 'comparedPhones' | 'listed' | 'listedAt' | 'clockAhead' | 'offers'>
  push: SendPush
  /** The cloud of this computer. */
  server(): string
  now(): number
  /** In the account, and not about to leave it or to be closed. */
  isActive(): boolean
  /** Who this computer is in the account, and who it was before signing in again. */
  ours(): string[]
  /** The person wants to hear nothing of that project of this computer. */
  isMuted(projectId: string): boolean
  /** The night that something was scheduled for: until when what works with nobody there tells nothing. */
  quietUntil?(): number | null
  /** Of a project of the cloud. */
  nameOf(cloudProjectId: string): string
  /** A document of one of them, as this computer would write it now, whatever the last round took. Undefined: it is not here any more, or it cannot be read. */
  asItIs(name: string): Json | undefined
  /** What that phone said over its direct line, the last time. Null: it has had none. */
  heard(phone: string): HeardPhone | null
  /** Who is in the account is asked again, soon, and with it when each phone was seen. */
  askAgain(): void
  /** How one went may be shown. `isAwaited`: whoever asked for it on the phone looks for it in what this computer says of itself. */
  changed(isAwaited: boolean): void
}

const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS
/** When it is tried again after failing so many times. A new subscription may say for a moment that it is not there. */
const AGAIN_MS = { gone: [1, 10, 60], away: [1, 5, 15, 60] } as const
/** So many documents are read without a pause. */
const AT_ONCE = 50
/** More than these for one phone are told together. */
const APART = 3
/** A pass is good for 23 hours, and no clock is exact. */
const PASS_MS = 23 * HOUR_MS, MARGIN_MS = 5 * MINUTE_MS
/** Who is in the account is asked once a minute. When it was longer ago, this computer has slept or nobody answers, and somebody may have been removed meanwhile. */
const LIST_LASTS_MS = 3 * MINUTE_MS
/** A test that was asked for longer ago is of no use to anybody. The phone rings with each one, whoever asks for it here. */
const TEST_LASTS_MS = 15 * MINUTE_MS, TESTS_APART_MS = 10_000
/** The room there is in what is sealed (`adapters/push.ts`). */
const LONGEST_BYTES = 2047
const PASS = /^[\w-]+\.[\w-]+\.[\w-]+$/
/** In UTC, and on the clock of this computer, which is nearly always the one that the person sees on the phone. */
const isSameDay = (one: string, other: string): boolean => one.slice(0, 10) === other.slice(0, 10) && localDayOf(new Date(one)) === localDayOf(new Date(other))

type Listed = NonNullable<ReturnType<CloudSession['listed']>>[number]
interface Held {
  /** As the server gave it, and the key it opened with. */
  given: string
  key: string
  n: number
  box: NoticeBox
  pass: { given: string; from: number; jwt: string } | null
}
/** As it was when something left with it, whatever comes from the phone meanwhile. */
type Way = Held & { pass: NonNullable<Held['pass']> }
/** What waits only while Specrails is open, for so many attempts. `test`: the phone asked for it. */
interface Aside { phone: string; kind: 'removed' | 'test'; thing: string; left: number; nextAt: number; test?: string }
/** `gone`: its browser takes them no more. `refused`: not with that pass. `wrong`: not that one, and it would say the same again. `wait`: it asks for a while. */
type Answer = { as: 'taken' | 'gone' | 'away' | 'refused' | 'wrong' } | { as: 'wait'; ms: number }

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const bytes = (text: string, form: 'base64' | 'base64url'): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, form))
/** A log is sent with a problem report: enough of it to tell a phone from another one. */
const inLog = (phone: string): string => phone.slice(0, 8)
function answerOf({ status, retryAfter }: Awaited<ReturnType<SendPush>>): Answer {
  if (status >= 200 && status < 300) return { as: 'taken' }
  if (status === 404 || status === 410) return { as: 'gone' }
  if (status === 401 || status === 403) return { as: 'refused' }
  if (status >= 500) return { as: 'away' }
  if (status !== 429) return { as: 'wrong' }
  const asked = Number(retryAfter ?? NaN) * 1000
  return { as: 'wait', ms: Math.min(HOUR_MS, Math.max(MINUTE_MS, Number.isFinite(asked) ? asked : 0)) }
}
/** What a phone gets. Whatever were wrong with its names, it goes without them. */
function writeNotice({ app, lang, names }: NoticeBox, kind: NoticeKind, about: Pick<NoticeAbout, 'project' | 'title' | 'count'>, address: string, tag: string): string {
  const navigate = noticePage(app, isNoticeAddress(address) ? address : noticeAddress.inbox)
  const write = (named: boolean): { title: string; text: string } => { const { title, body } = noticeWords(kind, { lang, names: named, ...about }); return { title, text: JSON.stringify({ web_push: 8030, notification: { title, body, navigate, lang, tag } }) } }
  const whole = write(names)
  return whole.title.trim() && Buffer.byteLength(whole.text) <= LONGEST_BYTES ? whole.text : write(false).text
}

export type Notices = ReturnType<typeof createNotices>
export function createNotices(deps: NoticesDeps) {
  const { store, session, now } = deps, ledger = createNoticeLedger(deps.db), inFront = createInFront(deps)
  const boxes = new Map<string, Held>()
  /** The ones that are not used: they are not opened again, and are told in the log once. */
  const unused = new Set<string>()
  /** Until when each phone is left alone, and why. */
  const rests = new Map<string, { until: number; as?: 'gone' | 'away' }>()
  /** What was refused with 401 or 403: nothing more goes with it. */
  const refused = new Map<string, { n: number; pass: string }>()
  const sending = new Map<string, Promise<unknown>>()
  /** When each phone was last tried from here. */
  const testedAt = new Map<string, number>()
  let asides: Aside[] = []
  /** The last list that was looked at, and whether what it brought is already here. */
  let seen: readonly Listed[] | null = null, isRead = false
  let isOffered = false, isStopped = false, timer: NodeJS.Timeout | undefined
  /** Since when each project is open here. The ones that are open the first time that it is looked at were so before Specrails started: null until then. */
  let openSince: ReadonlyMap<string, number> | null = null
  /** The last thing that could be said: that it cannot be read now is no news. */
  let said: Record<string, PhoneNotices> = {}

  const failed = (what: string, error: unknown): void => { if (!isStopped) console.error(`[cloud-profiles] ${what} failed:`, messageOf(error)) }
  /** Nobody who asks for something here is stopped by what goes wrong with a notice. */
  function quietly<T>(what: string, work: () => T, otherwise: T): T { try { return work() } catch (error) { failed(what, error); return otherwise } }
  /** The key whose letters were compared here, of a phone. Not in the account, nobody. */
  const phoneOf = (id: string): string | null => { const who = session.self() && session.compared(id); return who && who.kind === 'phone' ? b64(who.publicKey) : null }
  function letBoxesGo(): void { inFront.forget(); boxes.clear(); unused.clear(); rests.clear(); refused.clear(); asides = []; seen = null; isRead = false }
  function dropPhone(id: string): void {
    boxes.delete(id); rests.delete(id); refused.delete(id)
    asides = asides.filter(({ phone }) => phone !== id)
    if (ledger.phone(id).onSince) ledger.setOn(id, null)
    ledger.empty(id)
  }

  // ── What the phones leave ────────────────────────────────────────────────────────────────

  /** With each list of who is in the account. */
  async function takeList(): Promise<void> {
    const listed = session.listed()
    inFront.look()
    if (!listed || listed === seen) return
    seen = listed
    isOffered ||= session.offers('notices') || listed.some(({ notices }) => notices !== undefined)
    const approved = listed.filter(({ state }) => state === 'approved')
    for (const { id } of ledger.phones()) if (!approved.some(device => device.id === id)) dropPhone(id)
    for (const { id, notices } of approved) {
      const key = phoneOf(id)
      // Left out, the server says nothing of them: what there is stands.
      if (!key || notices === null) { if (boxes.has(id) || ledger.phone(id).onSince) dropPhone(id) } else if (notices) await take(id, key, notices)
    }
    if (seen === listed) isRead = true
  }
  async function take(id: string, key: string, { body, pass }: NonNullable<Listed['notices']>): Promise<void> {
    const own = session.self(), isStill = (): boolean => !isStopped && session.self()?.id === own?.id && phoneOf(id) === key
    if (!own) return
    const before = boxes.get(id), name = `${id} ${key} ${body}`
    if ((before?.given !== body || before.key !== key) && !unused.has(name)) {
      const opened = await openBox(id, key, body, own)
      if (!isStill()) return
      if (opened) {
        ledger.transaction(() => {
          // What the subscription of before did not take is tried with this one.
          if (opened.n > ledger.phone(id).n) { ledger.tryNow(id, now()); rests.delete(id); refused.delete(id) }
          ledger.setNumber(id, opened.n)
          if (!ledger.phone(id).onSince) ledger.setOn(id, now())
        })
        boxes.set(id, { given: body, key, pass: null, ...opened })
        askedOnPhone(id, opened.box)
      } else {
        // A server may give a different one each time, and there would be no end to them.
        if (unused.size >= 100) unused.clear()
        unused.add(name)
        console.warn(`[cloud-profiles] what phone ${inLog(id)} left for its notices is not used`)
      }
    }
    const held = boxes.get(id)
    if (!held || (pass && held.pass?.given === pass.body && held.pass.from === pass.from)) return
    held.pass = null
    if (!pass) return
    const jwt = await openPass(bytes(pass.body, 'base64'), bytes(held.box.passKey, 'base64url'), { accountId: own.accountId, phoneId: id, n: held.n, from: pass.from }).catch(() => '')
    if (PASS.test(jwt)) held.pass = { given: pass.body, from: pass.from, jwt }
  }
  /** Null: it does not open, something in it is wrong, or it is one of before. */
  async function openBox(id: string, key: string, body: string, own: NonNullable<ReturnType<DeviceKeys['self']>>): Promise<{ n: number; box: NoticeBox } | null> {
    try {
      const { n, content } = await openNotices(bytes(body, 'base64'), own, { id, publicKey: bytes(key, 'base64') }, own.accountId), box = readNoticeBox(content, deps.server())
      return box && n >= ledger.phone(id).n ? { n, box } : null
    } catch { return null }
  }
  /** It is noted before it leaves: closed in the middle, it is not sent again. */
  function askedOnPhone(id: string, { test }: NoticeBox): void {
    const { sends, tested } = ledger.phone(id)
    if (!test || !sends || test.id === tested || Math.abs(now() - session.clockAhead() - test.at) > TEST_LASTS_MS) return
    ledger.setTested(id, test.id)
    asides.push({ phone: id, kind: 'test', thing: 'test', left: 2, nextAt: now(), test: test.id })
  }
  /** What can be sent with now: what that phone left, with the key that is compared at this moment, and a pass whose hour it is. */
  function wayTo(id: string): Way | null {
    const held = boxes.get(id), there = now() - session.clockAhead()
    return held?.pass && held.key === phoneOf(id) && held.pass.from - MARGIN_MS <= there && there < held.pass.from + PASS_MS - MARGIN_MS ? { ...held, pass: held.pass } : null
  }

  // ── What there is to tell ────────────────────────────────────────────────────────────────

  /** One that has not the shape it should says nothing (`documents.ts`). */
  function contentOf(profile: string, name: string): Json { const content = store.document(profile, name)?.content ?? null; return content !== null && wrongIn(name, content) === null ? content : null }
  function hereNow(name: string): Json | undefined { const content = deps.asItIs(name); return content && wrongIn(name, content) !== null ? undefined : content }
  /** `contentIn`: where the other documents of that project are read. */
  const readingOf = (profile: string, project: string, contentIn = (name: string): Json => contentOf(profile, name)): NoticeReading => ({
    here: session.self()?.id ?? '',
    spec: number => contentIn(documentName(project, `spec/${number}`)) as unknown as SpecDocument | null,
    isChained: number => store.documents(profile, documentName(project, 'chain/')).some(({ content }) => ((content as { specs?: number[] } | null)?.specs ?? []).includes(number)),
    isAutomatic: ({ content, refs }) => isAppAuthored(content, refs),
    isCut: mission => ['aborted', 'failed'].includes(ledger.lastTurn(mission)?.status ?? ''),
  })
  /** One that is not open here tells nothing either. */
  function isQuiet(name: string): boolean { const projectId = store.project(parseDocumentName(name)!.cloudProjectId)?.projectId; return !projectId || deps.isMuted(projectId) }
  /** Everything this computer has written since the last time, in every profile. The first time it is all there is: whoever uses the app meanwhile does not wait for the end. */
  async function look(): Promise<void> {
    const ours = deps.ours(), phones = ledger.phones().filter(({ id, sends, onSince }) => sends && onSince && phoneOf(id)), told = new Set<string>(), before = openSince
    openSince = new Map(store.projects().flatMap(({ id, projectId }) => projectId ? [[id, before ? before.get(id) ?? now() : 0]] : []))
    // The Specs first: the mission of one that has something to say does not say too that its agent answered.
    for (const { id } of store.profiles()) for (let changed = ledger.changed(id, ours); changed.length; changed = changed.slice(AT_ONCE)) {
      ledger.transaction(() => { for (const one of changed.slice(0, AT_ONCE)) quietly(`looking for something to tell in ${one.name}`, () => lookAt(id, one, ours, phones, told), undefined) })
      if (changed.length <= AT_ONCE) break
      await new Promise(resolve => { setImmediate(resolve) })
      if (!deps.isActive()) return
    }
  }
  function lookAt(profile: string, changed: Changed, ours: readonly string[], phones: readonly NoticePhone[], told: Set<string>): void {
    const { name, recordId, before, mark } = changed, place = parseDocumentName(name)
    if (!place) return
    const content = contentOf(profile, name), known = ledger.facts(profile, name), found = factsIn(name, content, readingOf(profile, place.cloudProjectId)).filter(({ fact }) => isNew(fact, known))
    const holder = place.kind === 'mission' ? (content as unknown as MissionDocument | null)?.home : store.claim(profile, recordId)?.deviceId
    // Written by another computer: that one tells it, or nobody does.
    const isMine = mark > (before ?? 0) && (!holder || ours.includes(holder))
    const tells = isMine && found.length && !isQuiet(name) ? found.find(fact => lastsUntil(fact, now()) > now()) : undefined
    // Seen for the first time, it is news for the phones that were on when it began, if its project was already open here. What there was before is only noted.
    const isNews = ({ onSince }: NoticePhone): boolean => before !== null || beganAt(content) >= Math.max(onSince!, openSince!.get(place.cloudProjectId) ?? Infinity)
    const hearers = tells ? phones.filter(phone => (!tells.to || tells.to === phone.id) && isNews(phone)) : []
    // What happens in a silent night is told after it, however long it is.
    const quiet = deps.quietUntil?.() ?? null, hushed = quiet !== null && isAlone(name, content) ? quiet + HOUR_MS : 0
    ledger.transaction(() => {
      ledger.look(profile, changed)
      for (const { fact } of found) ledger.note(profile, name, fact, now())
      if (!tells || !hearers.length || (tells.kind === 'answers' && told.has(place.key!))) return
      for (const { id } of hearers) ledger.queue({ phone: id, profile, name, fact: tells.fact, kind: tells.kind, until: Math.max(lastsUntil(tells, now()), hushed), nextAt: dueFrom(tells, now()) })
      const mission = place.kind === 'spec' ? (content as unknown as SpecDocument).mission : undefined
      if (mission) told.add(mission)
    })
  }

  // ── Sending ──────────────────────────────────────────────────────────────────────────────

  /** A clock that was put back would leave it for days. */
  const dueAt = (moment: number): number => moment > now() + HOUR_MS ? now() : moment
  /** Whatever is due goes, one at a time for each phone. Nobody waits for it. */
  function pump(): void {
    clearTimeout(timer)
    if (isStopped) return
    if (!session.self()) return letBoxesGo()
    if (!deps.isActive()) return
    ledger.dropOver(now())
    // The next round asks who is in the account, and comes back here with it.
    const listedAt = session.listedAt()
    if (listedAt !== null && Math.abs(now() - listedAt) > LIST_LASTS_MS) return
    const next = [...new Set([...asides.map(({ phone }) => phone), ...ledger.waitedFor()])].filter(id => !sending.has(id)).flatMap(id => attend(id) ?? [])
    if (!next.length) return
    timer = setTimeout(() => quietly('sending notices', pump, undefined), Math.max(0, Math.min(...next) - now()))
    // It does not keep the process alive.
    timer.unref()
  }
  /** When there will be something to do for it. Null: nothing by itself, until a round brings something. */
  function attend(id: string): number | null {
    if (!phoneOf(id)) { dropPhone(id); return null }
    const rows = ledger.waiting(id), mine = asides.filter(({ phone }) => phone === id), test = mine.find(({ kind }) => kind === 'test'), others = mine.filter(aside => aside !== test)
    if (test && dueAt(test.nextAt) <= now()) { deliverAside(test); return null }
    // The person waits for a test; all the rest waits as a whole.
    const later = (...moments: number[]): number | null => { const all = [...moments, ...(test ? [test.nextAt] : [])]; return all.length ? Math.min(...all) : null }
    const { n, last } = ledger.phone(id), way = wayTo(id), no = refused.get(id)
    if ((last?.how === 'gone' && last.n === n) || (no && way && no.n === way.n && no.pass === way.pass.given)) return later()
    const rest = Math.max(dueAt(rests.get(id)?.until ?? 0), ...rows.filter(({ tries }) => tries > 0).map(({ nextAt }) => dueAt(nextAt)))
    if (rest > now()) return later(rest)
    const aside = others.find(({ nextAt }) => dueAt(nextAt) <= now())
    if (aside) { deliverAside(aside); return null }
    const quiet = deps.quietUntil?.() ?? null, isHushed = ({ profile, name }: Waiting): boolean => quiet !== null && quiet > now() && isAlone(name, contentOf(profile, name))
    const due = rows.filter(row => dueAt(row.nextAt) <= now() && !isHushed(row) && canBeTold(row) && !isSaidThere(row))
    if (!due.length) return later(...(rows.some(isHushed) ? [quiet!] : []), ...[...rows, ...others].map(({ nextAt }) => dueAt(nextAt)).filter(moment => moment > now()))
    // Somebody may be looking at it there at this moment.
    const unsure = inFront.unsureUntil(id)
    if (unsure !== null) return later(unsure)
    if (!way) {
      // Before the first list it is not known what the phone left.
      if (isRead) noteEnd(id, 'no_pass')
      return later()
    }
    const together = due.length > APART, [first] = due, rowsOfIt = together ? due : [first!], itself = addressOf(first!.name)
    // All of them are in Needs you, what waits and what only happened.
    const send = (): Promise<Answer> => together ? post(id, way, 'several', { count: due.length }, 'several', noticeAddress.inbox) : post(id, way, first!.kind, whatItIs(first!), itself, itself)
    inTurn(id, async () => { settle(id, way, rowsOfIt, await send()) })
    return null
  }
  /**
   * Looked at again right before it leaves: what was answered meanwhile is not told. As the last round left it, because it may have been answered
   * elsewhere; and as it is here at this moment, because that round may be a minute old, or older while the cloud does not answer.
   */
  function canBeTold(row: Waiting): boolean {
    const { profile, name } = row, { cloudProjectId } = parseDocumentName(name)!
    let stands = standsNow(name, contentOf(profile, name), row, readingOf(profile, cloudProjectId))
    if (stands === 'yes') {
      const content = hereNow(name)
      // Not here, or not to be read: the next round says what became of it.
      stands = content === undefined ? 'later' : standsNow(name, content, row, readingOf(profile, cloudProjectId, other => hereNow(other) ?? null))
    }
    if (stands === 'over' || isQuiet(name)) { ledger.drop(row); return false }
    return stands === 'yes'
  }
  /** The phone has it in front of the person already: it is not told again. */
  function isSaidThere(row: Waiting): boolean {
    const isSaid = inFront.hasSaid(row.phone, happened(row))
    if (isSaid) ledger.drop(row)
    return isSaid
  }
  /** Whoever had the mission on the screen when its agent ended has read its answer, though this computer looked at it a moment later. */
  function happened({ profile, name, fact, kind, since }: Waiting): Happened {
    const { kind: place, key, cloudProjectId } = parseDocumentName(name)!
    if (place !== 'mission') return { since }
    const answeredAt = kind === 'answers' ? factsIn(name, contentOf(profile, name), readingOf(profile, cloudProjectId)).find(other => other.fact === fact)?.at : undefined, endedAt = ledger.lastTurn(key!)?.endedAt
    // One that ended before the answer was written is another one. Messages are kept by the second.
    return { since, on: { mission: key!, from: answeredAt && endedAt && endedAt >= answeredAt ? Math.min(endedAt, since) : since } }
  }
  const whatItIs = ({ profile, name }: Waiting): Pick<NoticeAbout, 'project' | 'title'> => ({ project: deps.nameOf(parseDocumentName(name)!.cloudProjectId), title: titleIn(contentOf(profile, name)) })

  /** One request at a time for each phone. Whatever happens in it, the rest goes on. */
  function inTurn<T>(id: string, work: () => Promise<T>): Promise<T | undefined> {
    const turn = work().catch(error => {
      failed('a notice', error)
      // How it went could not be written down. Sent again with each round, the phone would not stop ringing.
      rests.set(id, { until: now() + HOUR_MS })
      return undefined
    }).finally(() => { if (sending.get(id) === turn) sending.delete(id); quietly('sending notices', pump, undefined) })
    sending.set(id, turn)
    return turn
  }
  /** `thing`: what it is about. Whoever tells of the same, and whatever it says, the later one takes the place of the one before. */
  async function post(id: string, { box, pass }: Way, kind: NoticeKind, about: Pick<NoticeAbout, 'project' | 'title' | 'count'>, thing: string, address: string): Promise<Answer> {
    const { endpoint, p256dh, auth, publicKey } = box, topic = createHmac('sha256', bytes(box.topicKey, 'base64url')).update(thing).digest('base64url').slice(0, 32)
    const sent = deps.push({ endpoint, p256dh: bytes(p256dh, 'base64url'), auth: bytes(auth, 'base64url'), publicKey, pass: pass.jwt, topic, text: writeNotice(box, kind, about, address, topic) })
    const answer = await sent.catch(() => null), as: Answer = answer ? answerOf(answer) : { as: 'away' }
    if (as.as !== 'taken' && !isStopped) console.warn(`[cloud-profiles] a notice for phone ${inLog(id)} was not taken: ${new URL(endpoint).hostname} ${answer?.status ?? 'does not answer'}`)
    return as
  }
  /** How one went, for whoever is shown it. */
  function noteEnd(id: string, how: NoticeEnd, { n = ledger.phone(id).n, test }: { n?: number; test?: string } = {}): void {
    const { last } = ledger.phone(id), at = new Date(now()).toISOString(), isAsToday = last?.how === how && last.n === n && isSameDay(last.told, at)
    // It goes on being so with every round.
    if (how === 'no_pass' && test === undefined && isAsToday && !last.wasTest) return
    // The phones are told of the first of the day that went so: written again with each one, the server would see when each one leaves.
    ledger.setLast(id, { n, told: isAsToday && !test ? last.told : at, how, at, test: test || last?.test || null, wasTest: test !== undefined })
    deps.changed(!!test)
  }
  /** Its browser takes them, so what waited goes on. */
  function goesOn(id: string): void { rests.delete(id); refused.delete(id); ledger.tryNow(id, now()) }
  function restOf(id: string, as: 'gone' | 'away', before: number): { tries: number; until: number | null } {
    const why = rests.get(id)?.as, tries = why && why !== as ? 1 : before + 1, again: readonly number[] = AGAIN_MS[as], wait = again[tries - 1] ?? (as === 'away' ? again.at(-1)! : null)
    return { tries, until: wait === null ? null : now() + wait * MINUTE_MS }
  }
  function settle(id: string, way: Way, rows: readonly Waiting[], answer: Answer): void {
    // Closed meanwhile: it is still written down, and is sent when Specrails opens, in the place of this one.
    if (isStopped) return
    const { n } = way
    if (answer.as === 'taken' || answer.as === 'wrong') {
      for (const row of rows) ledger.drop(row)
      if (answer.as === 'taken') goesOn(id)
      return noteEnd(id, endOf[answer.as], { n })
    }
    // The phone has left another subscription meanwhile: it goes with that one, at once.
    if (boxes.get(id)?.n !== n) return
    if (answer.as === 'refused') { refused.set(id, { n, pass: way.pass.given }); return noteEnd(id, 'refused', { n }) }
    if (answer.as === 'wait') {
      const until = now() + answer.ms
      rests.set(id, { ...rests.get(id), until })
      for (const row of rows) ledger.tryAgain(row, row.tries, until)
      return
    }
    const { as } = answer, { tries, until } = restOf(id, as, Math.max(...rows.map(row => row.tries)))
    if (until === null) return noteEnd(id, 'gone', { n })
    rests.set(id, { until, as })
    for (const row of rows) ledger.tryAgain(row, tries, until)
    if (tries >= AGAIN_MS.away.length) noteEnd(id, 'unreachable', { n })
  }

  const endOf = { taken: 'taken', gone: 'gone', refused: 'refused', wrong: 'refused', away: 'unreachable', wait: 'unreachable' } as const satisfies Record<Answer['as'], NoticeEnd>
  /** Of a notice that is asked for once: how it went, and what that says of the ones that wait. */
  async function once(id: string, kind: Aside['kind'], thing: string): Promise<{ how: NoticeEnd; n?: number; answer?: Answer }> {
    const way = wayTo(id)
    if (!way) return { how: 'no_pass' }
    const answer = await post(id, way, kind, {}, thing, noticeAddress.notices)
    if (!isStopped) {
      if (answer.as === 'taken') goesOn(id)
      if (answer.as === 'refused') refused.set(id, { n: way.n, pass: way.pass.given })
      if (answer.as === 'wait') rests.set(id, { ...rests.get(id), until: now() + answer.ms })
    }
    return { how: endOf[answer.as], n: way.n, answer }
  }
  function deliverAside(aside: Aside): void {
    const { phone, kind, thing, test } = aside
    aside.left--
    aside.nextAt = now() + MINUTE_MS
    void inTurn(phone, async () => {
      const { how, n, answer } = await once(phone, kind, thing), isOver = aside.left <= 0 || answer?.as === 'taken' || answer?.as === 'refused' || answer?.as === 'wrong'
      if (isOver) asides = asides.filter(other => other !== aside)
      if (isOver && !isStopped) noteEnd(phone, how, { n, test })
    })
  }

  return {
    /** After each round, whatever came of it. It never fails. */
    async attend(): Promise<void> {
      if (isStopped) return
      if (!deps.isActive()) { if (!session.self()) letBoxesGo(); return }
      try { await takeList() } catch (error) { failed('reading what the phones left for their notices', error) }
      if (!deps.isActive()) return
      try { await look() } catch (error) { failed('looking for something to tell', error) }
      quietly('sending notices', pump, undefined)
    },
    /** What this computer says of it to each phone whose letters were compared here (`computer-documents.ts`). */
    said: (): Record<string, PhoneNotices> => said = quietly('saying how the notices go', () => Object.fromEntries(session.comparedPhones().sort().map(id => {
      const { n, sends, last } = ledger.phone(id), day = last?.told.slice(0, 10)
      return [id, { n, sends, ...(last && { last: { n: last.n, day: day!, how: last.how, ...(last.told !== day && { at: last.told }), ...(last.test && { test: last.test }) } }) }]
    })), said),
    /** For the screens of this computer. Undefined: there is nothing to show of that one. */
    view: (id: string): ComputerView['notices'] => quietly('showing how the notices go', () => {
      isOffered ||= session.offers('notices')
      if (!isOffered || !phoneOf(id)) return undefined
      const { onSince, sends, last } = ledger.phone(id)
      return { on: onSince !== null, sends, ...(last && { last: { at: last.at, how: last.how, test: last.wasTest } }) }
    }, undefined),
    /** The person lets this computer tell that phone things, or not. What waited is forgotten. */
    send(id: string, on: boolean): void {
      ledger.setSends(id, on)
      if (!on) { ledger.empty(id); asides = asides.filter(({ phone }) => phone !== id) }
    },
    /** One attempt, now, whatever waits. */
    async test(id: string): Promise<{ how: NoticeEnd }> {
      const needOn = (): void => { if (!phoneOf(id)) throw new CloudError('not_compared'); if (!ledger.phone(id).sends || !boxes.has(id)) throw new CloudError('notices_off') }
      needOn()
      if (Math.abs(now() - (testedAt.get(id) ?? -Infinity)) < TESTS_APART_MS) throw new CloudError('slow_down')
      testedAt.set(id, now())
      while (sending.has(id)) await sending.get(id)
      needOn()
      const done = await inTurn(id, async () => { const { how, n } = await once(id, 'test', 'test'); if (!isStopped) noteEnd(id, how, { n, test: '' }); return how })
      return { how: done ?? 'unreachable' }
    },
    /** The person removed another computer from here: until their phones open the app, it still could write to them. It has the key of the tags too: with one that it could make, it would put another notice in the place of this one. */
    removed(): void {
      quietly('telling that a computer was removed', () => {
        for (const { id, sends, onSince } of ledger.phones()) if (sends && onSince && phoneOf(id)) asides.push({ phone: id, kind: 'removed', thing: `removed/${randomUUID()}`, left: 3, nextAt: now() })
        pump()
      }, undefined)
    },
    /** The same person signed in again: this computer is another one, and no phone has left anything for it yet. */
    signedInAgain(): void { letBoxesGo(); quietly('forgetting the notices', ledger.signedInAgain, undefined) },
    /** Another person, or nobody: nothing of it is remembered. */
    letGo(): void { letBoxesGo(); said = {}; quietly('forgetting the notices', ledger.clear, undefined) },
    /** Signed out: what the phones left is not kept, and nothing more leaves. */
    signedOut: letBoxesGo,
    /** What is on its way is not waited for. */
    stop(): void { isStopped = true; clearTimeout(timer); letBoxesGo() },
  }
}
