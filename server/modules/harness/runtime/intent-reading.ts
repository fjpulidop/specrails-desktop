/**
 * An Intent is read by itself: when its agent presents it, and when the person changes something in it by hand.
 *
 * What the reader marks goes to the agent, in the answer of that same call, and the agent settles it before the person
 * has to look at any of it. What it writes between one message of the person and the next is a cycle: two looks at most,
 * one for a small change or for what they asked for in passing, and then the reading is closed and what is left of it is
 * placed (`closeReading`). Whoever opens a cycle closes it: the end of the agent's turn does, or a minute without a word
 * when no turn is running.
 *
 * All of it lives in memory. After a restart nobody is at it, and the Intent says by itself what is still to be read
 * (`shownIntent`).
 */
import { isAppClosing } from '../../../process-admission'
import { beginReading, closeReading, intentView, isInPassing, lookedAtProject, looksFor, noteReading, noteTheirs } from '../../specs/domain/intent-card'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'
import { SpecRecordError, openMarks, saveSpec, unwrittenWays, type ReaderMark, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, refuseRenumbered, specHash, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { toldApart, type NextStep } from '../domain/intent-answer'
import { getDefiningHost } from './harness-hosts'
import { canBeRead, checkIntent, intentUnread, missionOf, standingOf, whyUnread, type IntentStanding, type ReaderDeps } from './intent-service'
import { intentKey, isUnderWay, noteUnderWay, whenRead } from './intent-shown'
import { forgetLapsed } from './kept-agreements'
import { roomForQuestions } from './plan-questions'
import type { PureModelUsage } from './pure-model'

/** What a call waits for the reader: some clients cut one that takes much longer. */
export const CALL_WAITS_MS = 45_000
/** What the person writes on the card goes to the agent this long after the last of it, all together. */
const GATHERS_MS = 4_000
/** What they change is read once they have been quiet this long. */
const QUIET_MS = 3_000
/** Where no turn ends, how long the marks wait for whoever was given them. */
const UNATTENDED_MS = 60_000
/** A turn that ends may be followed at once by another that was waiting. */
const SOON_MS = 300
/** Somebody is about to agree while the agent writes in what they have just said on the card: it is waited for this long. */
const WRITES_MS = 40_000
/** The steps of a plan are read at the same time, this many at once. */
const READERS = 3

export interface ReadingPorts {
  /** Who reads it, and what they are told besides. */
  readerOf: (record: SpecRecord) => ReaderDeps
  /** Every change of the Intent on the way, for whoever has it in front. */
  onStep: (change: SpecChange) => void
}
interface Place extends ReadingPorts { env: SpecRecordsEnv; id: number }
/** What the agent has to know, and nobody has told it yet. */
interface ToSay {
  /** Marks that came after its call. */
  hasLate: boolean
  /** The marks the person left to it, what they ask for from the card, and whether they decided on it something to be written in. */
  left: ReadonlySet<string>; asked: readonly string[]; hasWritten: boolean
}
const NOTHING_TO_SAY: ToSay = { hasLate: false, left: new Set(), asked: [], hasWritten: false }
interface Cycle extends Place, ToSay {
  /** The mission whose agent defines it. */
  conversationId?: string
  startedAt: number
  looks: number
  /** What was presented last is being gone through, and what comes meanwhile goes on after it. */
  work: Promise<unknown>; working: number
  /** The agent has marks to settle, or is about to be told. */
  settling: boolean
  /** The person changed something: the next call begins another cycle. `unread`: and nobody has read it yet. */
  touched: boolean; unread: boolean
  /** The turn that was started to tell it. */
  told?: string
  timer?: NodeJS.Timeout
}
const cycles = new Map<string, Cycle>()

/** What the one before it had still to say goes on waiting for its turn. */
function begin(place: Place, conversationId: string | undefined): Cycle {
  const { hasLate, left, asked, hasWritten } = cycles.get(intentKey(place.env, place.id)) ?? NOTHING_TO_SAY
  forget(place.env, place.id)
  const cycle: Cycle = { ...place, ...(conversationId ? { conversationId } : {}), startedAt: Date.now(), looks: 0, work: Promise.resolve(), working: 0, settling: false, hasLate, left, asked, hasWritten, touched: false, unread: false }
  cycles.set(intentKey(place.env, place.id), cycle)
  return cycle
}
/** Whatever was going on with it is over: somebody else takes it from here. */
export function forget(env: SpecRecordsEnv, id: number): void {
  const key = intentKey(env, id), cycle = cycles.get(key)
  if (!cycle) return
  clearTimeout(cycle.timer)
  cycles.delete(key)
}
const isLive = (cycle: Cycle): boolean => cycles.get(intentKey(cycle.env, cycle.id)) === cycle
function wait(cycle: Cycle, ms: number): void {
  clearTimeout(cycle.timer)
  cycle.timer = setTimeout(() => goOn(cycle), ms)
  cycle.timer.unref?.()
}
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const complain = ({ id }: Pick<Place, 'id'>, what: string) => (error: unknown): void => { console.error(`[harness] ${what} (Spec ${id}):`, error) }
function announce(place: Place, change: SpecChange): void {
  try { place.onStep(change) } catch (error) { complain(place, 'a change could not be announced')(error) }
}
function write(place: Place, change: (record: SpecRecord, now: string) => SpecRecord): SpecChange {
  const written = changeSpec(SPECRAILS, place.env, place.id, change)
  announce(place, written)
  return written
}

// ── One look ───────────────────────────────────────────────────────────────────────────────

const readings = new Map<string, Promise<unknown>>()
/** One reading at a time for each Intent, whoever asks for it: who comes while it is being read waits, and then only what is left is read. */
export async function inItsTurn<T>(env: SpecRecordsEnv, id: number, read: () => Promise<T>): Promise<T> {
  const key = intentKey(env, id), before = readings.get(key) ?? Promise.resolve()
  const mine = before.then(read, read)
  readings.set(key, mine)
  try { return await mine } finally { if (readings.get(key) === mine) readings.delete(key) }
}
const readers = new Map<string, { busy: number; queue: Array<() => void> }>()
async function withReader<T>(env: SpecRecordsEnv, read: () => Promise<T>): Promise<T> {
  const at = readers.get(env.ticketStorePath) ?? { busy: 0, queue: [] }
  readers.set(env.ticketStorePath, at)
  if (at.busy >= READERS) await new Promise<void>(resolve => { at.queue.push(resolve) })
  else at.busy += 1
  // Whoever ends hands its place on.
  try { return await read() } finally { const next = at.queue.shift(); if (next) next(); else at.busy -= 1 }
}
/** Has it read, when there is something new to read. When it cannot be, the Intent says why, and this throws what `checkIntent` does. */
function look(place: Place, round: number): Promise<IntentStanding> {
  const { env, id } = place
  return inItsTurn(env, id, async () => {
    const { record } = loadSpec(env, id)
    if (!intentUnread(record) || !canBeRead(record)) return standingOf(env, record)
    noteUnderWay('reading', env, id, true)
    try {
      const begun = write(place, (current, now) => beginReading(current, isInPassing(current) ? 2 : round, now)).record
      const read = await withReader(env, () => checkIntent(env, id, place.readerOf(begun)))
      if (read.change) announce(place, read.change)
      return read
    } catch (error) {
      try {
        // Saved, discarded or taken by another computer meanwhile: there is nothing to say of its reading any more. Cut by closing, it stays as after any other restart.
        if (!(error instanceof SpecRecordError) && !isAppClosing()) write(place, (current, now) => noteReading(current, 'failed', now, ...whyUnread(error)))
      } catch { /* why it could not be read is what is told */ } finally { noteUnderWay('reading', env, id, false) }
      throw error
    }
  })
}
/** The reading is over, and what is left of it is placed. */
function close(place: Place): SpecChange {
  try { return write(place, (record, now) => closeReading(record, specHash, now, roomForQuestions(place.env, place.id))) } finally { noteUnderWay('reading', place.env, place.id, false) }
}
/** Nobody is at it any more. What was not read is still to be read, and the Intent says so by itself. */
function leave(place: Place, state: 'done' | 'not-looked' = 'done'): void {
  if (state === 'done' && !isUnderWay('reading', place.env, place.id)) return
  try { write(place, (record, now) => noteReading(record, state, now)) } finally { noteUnderWay('reading', place.env, place.id, false) }
}

// ── What the agent presents ────────────────────────────────────────────────────────────────

export interface PresentedReading {
  next: NextStep
  /** What it has to settle: marks of the reader, and what the person decided or asked for on the card. */
  marks: ReaderMark[]; hasWritten: boolean; asked: readonly string[]
  /** Why it could not be read. */
  detail?: string
  /** A model was called for it. */
  read: boolean
  usage?: PureModelUsage
}
const STANDS: Omit<PresentedReading, 'next'> = { marks: [], hasWritten: false, asked: [], read: false }
export interface PresentedBy {
  conversationId?: string
  /** There is something in the project to look at. */
  hasCode: boolean
  /** A part of it was left out, and is to come. */
  waits?: boolean
  /** Until when the call can wait. */
  until?: number
}
/** Reads what an agent has just presented, or closes the reading of what it settled, and says what it has to do next. */
export async function readPresented(env: SpecRecordsEnv, id: number, ports: ReadingPorts, by: PresentedBy): Promise<PresentedReading> {
  const { conversationId, until = Date.now() + CALL_WAITS_MS } = by, known = cycles.get(intentKey(env, id))
  const goesOn = known && !known.touched && known.conversationId === conversationId && !(conversationId && getDefiningHost()?.wroteSince(conversationId, known.startedAt))
  const cycle = goesOn ? Object.assign(known, { ...ports, env }) : begin({ ...ports, env, id }, conversationId)
  wait(cycle, UNATTENDED_MS)
  const { record } = loadSpec(env, id)
  if (intentView(record, specHash, env.repositories?.()).stage === 'incomplete') { leave(cycle); return { ...STANDS, next: 'incomplete' } }
  // It may never come: it is read as it is, then, once its turn ends.
  if (by.waits) { leave(cycle); cycle.unread = true; return { ...STANDS, next: 'waits' } }
  if (by.hasCode && !lookedAtProject(record)) { leave(cycle, 'not-looked'); return { ...STANDS, next: 'not-looked' } }
  cycle.unread = false
  cycle.working += 1
  const mine = cycle.work.then(() => goThrough(cycle)).finally(() => { cycle.working -= 1 })
  cycle.work = mine
  let timer: NodeJS.Timeout | undefined
  const ended = await Promise.race([mine, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, until - Date.now())) })])
  clearTimeout(timer)
  if (ended) { wait(cycle, UNATTENDED_MS); return ended }
  // Whoever asked is not there any more: what it had to be told is told apart.
  void mine.then(({ next, marks, hasWritten, asked }) => { if (next === 'settle') Object.assign(cycle, { hasLate: marks.length > 0, hasWritten, asked }); wake(cycle) })
  return { ...STANDS, next: 'late' }
}
/** Never rejects: an Intent that could not be read is stored all the same. */
async function goThrough(cycle: Cycle): Promise<PresentedReading> {
  const { env, id } = cycle
  try {
    const { record } = loadSpec(env, id)
    let read: IntentStanding | undefined
    if (cycle.looks < (isInPassing(record) ? 1 : looksFor(record)) && intentUnread(record)) {
      cycle.looks += 1
      read = await look(cycle, cycle.looks)
    }
    const stands = { ...STANDS, read: Boolean(read?.read), ...(read?.usage ? { usage: read.usage } : {}) }
    // Somebody else took it from here.
    if (!isLive(cycle)) return { ...stands, next: 'done' }
    const stored = loadSpec(env, id).record, { hasLate, left, asked } = cycle, marks = openMarks(stored).filter(mark => read || hasLate || left.has(mark.id))
    const hasWritten = cycle.hasWritten || (cycle.touched && unwrittenWays(stored).length > 0)
    Object.assign(cycle, NOTHING_TO_SAY)
    if (marks.length || hasWritten || asked.length) {
      cycle.settling = true
      write(cycle, hasWritten ? noteTheirs : (current, now) => noteReading(current, 'settling', now))
      return { ...stands, next: 'settle', marks, hasWritten, asked }
    }
    cycle.settling = false
    // What they changed meanwhile was not read: it is once this turn ends.
    const after = cycle.unread ? loadSpec(env, id).record : close(cycle).record
    return { ...stands, next: intentView(after, specHash, env.repositories?.()).stage === 'asks' ? 'asks' : 'done' }
  } catch (error) {
    cycle.settling = false
    noteUnderWay('reading', env, id, false)
    return { ...STANDS, next: 'failed', detail: messageOf(error) }
  }
}

// ── What comes after ───────────────────────────────────────────────────────────────────────

const sameMission = ({ conversationId }: Cycle, all = [...cycles.values()]): Cycle[] => all.filter(each => each.conversationId === conversationId)
/** What waits for it, or for another Intent of its mission, may go on now. */
function wake(cycle: Cycle): void { for (const each of cycle.conversationId ? sameMission(cycle) : [cycle]) wait(each, SOON_MS) }
/** The turn of a mission's agent ended: what was waiting for that goes on, and a reading it left open is closed. */
export function turnEnded(conversationId: string): void { for (const cycle of cycles.values()) if (cycle.conversationId === conversationId) wait(cycle, SOON_MS) }
const hasToTell = (cycle: Cycle): boolean => cycle.hasLate || cycle.hasWritten || cycle.left.size > 0 || cycle.asked.length > 0
/** A wait is over. When nobody is at work on it, what comes next for it: telling its agent, reading what they changed, or closing. */
function goOn(cycle: Cycle): void {
  if (!isLive(cycle) || cycle.working) return
  const host = getDefiningHost(), { conversationId, told } = cycle
  // The end of that turn wakes it. It looks again by itself too, in case nobody says so.
  if (conversationId && (host?.busy(conversationId) || (told && host?.isWaiting(conversationId, told)))) { wait(cycle, UNATTENDED_MS); return }
  if (hasToTell(cycle) || isLeftUnwritten(cycle)) tell(cycle).catch(complain(cycle, 'its agent could not be told'))
  else if (cycle.unread) readTheirs(cycle).catch(complain(cycle, 'what they changed could not be read'))
  else {
    if (cycle.settling) closeQuietly(cycle)
    forget(cycle.env, cycle.id)
  }
}
/** They chose something while the first reading had not said yet with what the rest holds: its agent is told now, once. */
function isLeftUnwritten(cycle: Cycle): boolean {
  if (!cycle.unread || cycle.told || !takesMessages(cycle.conversationId)) return false
  try {
    const { record } = loadSpec(cycle.env, cycle.id)
    if (record.state !== 'intent' || !unwrittenWays(record).length) return false
    leaveToAgent(cycle, true)
    return true
  } catch { return false }
}
/** Tells the agent, in one turn, all that waits for it about any Intent of its mission. */
async function tell(cycle: Cycle): Promise<void> {
  const host = getDefiningHost(), { conversationId } = cycle, all = conversationId ? sameMission(cycle) : [cycle]
  if (all.some(each => each.working)) { wait(cycle, QUIET_MS); return }
  const those = all.filter(hasToTell)
  const said = those.flatMap(each => {
    const { record } = loadSpec(each.env, each.id), marks = openMarks(record).filter(mark => each.hasLate || each.left.has(mark.id))
    return record.state === 'intent' && (each.hasWritten || each.asked.length || marks.length) ? [{ id: each.id, title: record.title, hasWritten: each.hasWritten, asked: each.asked, marks }] : []
  })
  const key = `intent:${said.map(({ id }) => id).join('-')}:${Date.now()}`
  for (const each of those) { clearTimeout(each.timer); Object.assign(each, NOTHING_TO_SAY, { told: key }) }
  const isTold = Boolean(said.length && host && conversationId && await host.tell(conversationId, toldApart(said), key).catch(() => false))
  for (const each of those) {
    // Nobody will take it up.
    if (!isTold) delete each.told
    wait(each, isTold ? UNATTENDED_MS : 0)
  }
}
/** What they changed by hand, once they left it alone. Nobody is there to settle what the reader says of it. */
async function readTheirs(cycle: Cycle): Promise<void> {
  cycle.unread = false
  cycle.working += 1
  let isRead = true
  try { await look(cycle, 1) } catch { isRead = false } finally { cycle.working -= 1 }
  if (!isLive(cycle)) return
  // They went on changing it.
  if (cycle.unread || hasToTell(cycle)) { wait(cycle, QUIET_MS); return }
  if (isRead) closeQuietly(cycle)
  wake(cycle)
  forget(cycle.env, cycle.id)
}
function closeQuietly(cycle: Cycle): void {
  cycle.settling = false
  // There may not be enough of it left to be read. Then it was not.
  try { if (canBeRead(loadSpec(cycle.env, cycle.id).record)) close(cycle); else leave(cycle) }
  // Saved, discarded or taken by another computer meanwhile.
  catch (error) { if (!(error instanceof SpecRecordError)) complain(cycle, 'its reading could not be closed')(error) }
}

// ── The person's hand ──────────────────────────────────────────────────────────────────────

/**
 * They decided something that is not whole in it yet, and somebody has to write what it changes: an answer or another way of
 * a decision in their own words, or a way with which its reader did not say that the rest holds.
 */
function wroteOnCard(before: SpecRecord, after: SpecRecord): boolean {
  const unwritten = unwrittenWays(before)
  return unwrittenWays(after).some(way => !unwritten.includes(way)) || after.openQuestions.some(item => item.answer !== undefined && item.settledBy === 'person' && !item.options?.some(option => option.text === item.answer) && before.openQuestions.find(each => each.question === item.question)?.answer !== item.answer)
    || after.decisions.some(item => item.turned !== undefined && item.text !== item.otherwise?.text && before.decisions.find(each => each.id === item.id)?.text !== item.text)
}
/** The agent of its mission is about to be told something: until it has written it in, the Intent is not ready. `hasWritten`: it is what they decided. */
function leaveToAgent(cycle: Cycle, hasWritten = cycle.hasWritten): void {
  Object.assign(cycle, { settling: true, hasWritten })
  noteUnderWay('reading', cycle.env, cycle.id, true)
  write(cycle, hasWritten ? noteTheirs : (record, now) => noteReading(record, 'settling', now))
}
const takesMessages = (conversationId: string | undefined): boolean => Boolean(conversationId && getDefiningHost()?.takesMessages(conversationId))
/**
 * The person changed an Intent. What they decided goes to its agent when it is not whole in it yet, and the rest is read
 * again once they leave it alone, so that it is read by the time they agree. One that was never read waits for them to ask.
 */
export function afterTheirHand(env: SpecRecordsEnv, before: SpecRecord, after: SpecRecord, ports: ReadingPorts): void {
  const { id } = after
  forgetLapsed(env, [id])
  if (after.state !== 'intent') { forget(env, id); noteUnderWay('reading', env, id, false); return }
  const known = cycles.get(intentKey(env, id)), hasWritten = wroteOnCard(before, after)
  // While it is read for the first time nothing says yet what the reader saw.
  const unread = intentUnread(after) && (Boolean(after.readerSeen) || isUnderWay('reading', env, id))
  if (!known && !hasWritten && !unread) return
  const cycle = known ?? begin({ ...ports, env, id }, missionOf(env, after))
  Object.assign(cycle, { ...ports, env, touched: true, unread })
  if (hasWritten && takesMessages(cycle.conversationId)) leaveToAgent(cycle, true)
  wait(cycle, hasToTell(cycle) ? GATHERS_MS : QUIET_MS)
}
/** The person leaves a mark to the agent, or asks it for something from the card. False: its mission takes no messages. */
export function askAgent(env: SpecRecordsEnv, id: number, ports: ReadingPorts, asked: { mark?: string; text?: string }): boolean {
  const { record } = loadSpec(env, id), conversationId = missionOf(env, record)
  if (record.state !== 'intent' || !takesMessages(conversationId)) return false
  forgetLapsed(env, [id])
  const cycle = cycles.get(intentKey(env, id)) ?? begin({ ...ports, env, id }, conversationId)
  Object.assign(cycle, { ...ports, env, touched: true })
  if (asked.mark) cycle.left = new Set([...cycle.left, asked.mark])
  if (asked.text) cycle.asked = [...cycle.asked, asked.text]
  leaveToAgent(cycle)
  wait(cycle, GATHERS_MS)
  return true
}

// ── Read now ───────────────────────────────────────────────────────────────────────────────

/** Somebody is about to agree, or asks for the reading: what was not read is read, and the reading is closed. */
export async function readNow(env: SpecRecordsEnv, id: number, deps: ReaderDeps, onStep: (change: SpecChange) => void = () => {}): Promise<IntentStanding> {
  const place: Place = { env, id, readerOf: () => deps, onStep }, known = cycles.get(intentKey(env, id))
  if (known && (known.settling || hasToTell(known))) {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([whenRead(env, id), new Promise<void>(resolve => { timer = setTimeout(resolve, WRITES_MS) })])
    clearTimeout(timer)
  }
  // Nobody else is waited for: whoever asks has what is left of it in front.
  forget(env, id)
  const standing = await look(place, 1), { record, read, usage } = standing
  const isClosed = !read && (!record.reading || record.reading.state === 'done') && !openMarks(record).some(mark => mark.about === 'question')
  if (record.state !== 'intent' || !canBeRead(record) || isClosed) { noteUnderWay('reading', env, id, false); return standing }
  // It was changed while it was being read. Whoever did it has that read too, or whoever asks again.
  if (intentUnread(record)) { if (!cycles.has(intentKey(env, id))) leave(place); return standing }
  const change = close(place)
  return standingOf(env, change.record, { change, read, ...(usage ? { usage } : {}) })
}
/** The person saves the Intent as it stands: what was not read is read first, and it is refused while something is missing or marked. */
export async function saveIntent(author: ChangeAuthor, env: SpecRecordsEnv, id: number, deps: ReaderDeps, onStep?: (change: SpecChange) => void): Promise<IntentStanding> {
  const refuseIfRenumbered = refuseRenumbered(env, { spec: id })
  const { read, usage } = await readNow(env, id, deps, onStep)
  refuseIfRenumbered()
  const change = changeSpec(author, env, id, (record, at) => saveSpec(record, at, env.repositories?.()))
  return standingOf(env, change.record, { change, read, ...(usage ? { usage } : {}) })
}
