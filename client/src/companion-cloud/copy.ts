/**
 * The copy of one profile: what its computers wrote in it, opened in memory. It is read as Desktop's sync does
 * (`cloud-profiles/runtime/sync.ts`), and writes nothing: news come by pages, each one stays in the browser with
 * how far it goes, and a server that goes back to an older copy does not take away what was known.
 */
import { parseDocumentName, type Json, type MissionDocument } from '../../../server/modules/cloud-profiles/domain/contract'
import { KeyNotHeld } from '../../../server/modules/cloud-profiles/domain/encryption'
import type { Fact } from '../../../server/modules/cloud-profiles/domain/notice-rule'
import { wrongIn } from '../../../server/modules/cloud-profiles/domain/shapes'
import { isComputerDocument } from '../../../server/modules/cloud-profiles/runtime/computer-documents'
import { lastActivity } from '../../../server/modules/cloud-profiles/runtime/mission-space'
import { CloudRefusal, type Past } from '../../../server/modules/cloud-profiles/ports'
import type { Cloud, Credentials, ListedProfile, Page } from './cloud'
import type { Cursor, Keep, Position, SealedRecord, Waits } from './keep'
import { factsOfMission } from './news'
import type { OpenProfile } from './session'
import { unseal } from './unseal'

type Writes = Record<string, number>
/** One document. Of a mission, everything but its messages: they are most of a profile, and are opened again when somebody reads them. */
export interface Held extends Position {
  id: string
  name: string
  /** Null: it was deleted. */
  content: Json
  /** Of a mission, when something was last said in it, and what it has to tell the person. */
  lastAt?: string
  facts?: Fact[]
  writes: Writes
  there?: Position
  /** It opens and has not the shape it should: it is not used. */
  wrong?: true
  /** It says that this computer was taken out of the account. */
  removed?: string
  sealed?: SealedRecord
}
export type Reading = 'preparing' | 'first' | 'ready'

/** Computers may take minutes to seal everything again with a new key: it is asked for less and less often. */
const AGAIN_MS = 10_000, LEAST_OFTEN_MS = 2 * 60_000
/** With a computer there and nothing sealed in this long, no computer has what is left as the server has it: the rest is read without it. */
const GIVEN_UP_MS = 3 * 60_000
/** Sealing again is no news, so what was left is asked for again from time to time, or when the person asks. */
const LOOK_AGAIN_MS = 60 * 60_000, ASKED_AGAIN_MS = 60_000
/** How many are opened at a time, so that the page goes on answering. */
const AT_ONCE = 50

/** The server went back to an older copy of everything. */
class WentBack extends Error {}
const isRewound = (error: unknown): boolean => error instanceof WentBack || (error instanceof CloudRefusal && error.code === 'rewound')
const comesFrom = (later: Writes, earlier: Writes): boolean => Object.entries(earlier).every(([device, mark]) => (later[device] ?? 0) >= mark)
const writesOf = (writes: unknown): Writes => writes !== null && typeof writes === 'object' ? Object.fromEntries(Object.entries(writes).filter((entry): entry is [string, number] => typeof entry[1] === 'number')) : {}
/** Of what the computers write about whom they trust, only this counts: a key is believed because it was compared here. */
const removedIn = (name: string, content: Json): string | undefined => (content as { removed?: unknown } | null)?.removed === true ? /^trust\/([0-9a-f-]{36})$/.exec(name)?.[1] : undefined
const start = (keyId: string): Cursor => ({ keyId, since: 0, past: null, whole: false, turns: {}, aside: [], older: {}, olderAt: 0 })

export interface CopyDeps { profile: string; keep: Keep; cloud: Cloud; credentials: () => Credentials; now?: () => number }
export function createCopy({ profile, keep, cloud, credentials, now = Date.now }: CopyDeps) {
  let opened: OpenProfile | null = null, cursor = start('')
  /** Of what is in the browser. Null: nothing of this is there yet. */
  let mark: string | null = null
  /** There is no room in the browser, or it lets nothing be written: it is all read again the next time. */
  let onlyHere = false
  let held = new Map<string, Held>()
  /** When it began to wait here, and when it asks again. */
  let waiting: { since: number; next: number } | null = null
  /** The names of what is not as it was, until somebody asks for them: also what came before the server stopped answering. */
  let news = new Set<string>()

  async function open(cipher: OpenProfile['cipher'], record: SealedRecord): Promise<Held> {
    const { name, content, writes } = await unseal(cipher, record), { id, rev, changedAt, there } = record
    const place = parseDocumentName(name), known = (!!place && place.kind !== 'history') || isComputerDocument(name), wrong = known && wrongIn(name, content) !== null
    const base = { id, rev, changedAt, name, writes: writesOf(writes), ...(there ? { there } : {}) }
    if (wrong) return { ...base, content: null, wrong }
    // What is of no use here is only remembered, to compare it with what comes.
    if (!known) { const removed = removedIn(name, content); return { ...base, content: null, ...(removed ? { removed } : {}) } }
    return place?.kind === 'mission' && content ? { ...base, content: { ...content as object, messages: [] }, sealed: record, lastAt: lastActivity(content as unknown as MissionDocument), facts: factsOfMission(name, content) } : { ...base, content }
  }
  async function each<From, To>(items: readonly From[], work: (item: From) => Promise<To>): Promise<To[]> {
    const done: To[] = []
    for (let at = 0; at < items.length; at += AT_ONCE) done.push(...await Promise.all(items.slice(at, at + AT_ONCE).map(work)))
    return done
  }

  /** What another tab, or this one another day, left in the browser. */
  async function load(by: OpenProfile): Promise<void> {
    const before = held
    held = new Map(); cursor = start(by.keyId); mark = null
    // What an earlier key sealed is not even opened: it is all read again, and takes its place.
    const kept = await keep.copy(profile).catch(() => undefined), usable = kept?.cursor.keyId === by.keyId
    if (kept && usable) {
      try {
        held = new Map((await each(kept.records, record => open(by.cipher, record))).map(document => [document.id, document]))
        ;({ mark, cursor } = kept)
      } catch { await keep.drop(profile).catch(() => undefined) }
    }
    for (const id of new Set([...before.keys(), ...held.keys()])) {
      const one = before.get(id), other = held.get(id)
      if (one?.rev !== other?.rev || one?.changedAt !== other?.changedAt) news.add((other ?? one)!.name)
    }
  }

  /** With another key, everything begins again from what the browser has of it. */
  async function recall(by: OpenProfile): Promise<boolean> {
    if (opened?.keyId === by.keyId) return false
    waiting = null
    await load(by)
    opened = by
    return true
  }

  /** What to do with a record that has just come. */
  async function receive(record: Page['records'][number], by: OpenProfile, back: boolean): Promise<{ kept: SealedRecord; document: Held } | { moved: { id: string; there: Position } } | 'known' | 'waits' | 'aside'> {
    const { id, rev, keyVersion, body, changedAt } = record, before = held.get(id), position = before?.there ?? before
    if (position && rev === position.rev && changedAt === position.changedAt) return 'known'
    // Its numbers are used again after going back to a copy.
    if (position && !back && (rev <= position.rev || changedAt < position.changedAt)) throw new WentBack()
    const kept: SealedRecord = { id, rev, keyVersion, body, changedAt }
    let document: Held
    try { document = await open(by.cipher, kept) }
    catch (error) {
      if (!(error instanceof KeyNotHeld)) return 'aside'
      // What the computers say of the recovery code is never sealed again: it is not for a phone.
      return id === await by.cipher.id('trust/recovery') ? 'known' : 'waits'
    }
    if (!before) return { kept, document }
    // Each one says, sealed in it, what it comes from: the server cannot pass off an old one as the last.
    const says = Object.keys(document.writes).length > 0
    const isOlder = says ? comesFrom(before.writes, document.writes) && !comesFrom(document.writes, before.writes) : back && changedAt <= before.changedAt
    return isOlder ? { moved: { id, there: { rev, changedAt } } } : { kept, document }
  }

  /** Undefined: nothing waits for its key, or a computer is there and does nothing about it, and the rest is read without it. */
  function waitsFor(sealed: ReadonlyArray<[id: string, seq: number]>, seenAt: number): Waits | undefined {
    if (!sealed.length || cursor.whole || Object.keys(cursor.older).length) return undefined
    const which = `${sealed[0]![1]} ${sealed.length}`, before = cursor.waits?.which === which ? cursor.waits : { which, seenAt }
    if (before.thereAt === undefined) return seenAt > before.seenAt ? { ...before, thereAt: now() } : before
    return now() - before.thereAt < GIVEN_UP_MS ? before : undefined
  }

  /** One page, and how far the profile is read after it. False: another tab went on meanwhile, and nothing of this one was used. */
  async function take(page: Page, by: OpenProfile, seen: Set<string>, seenAt: number): Promise<boolean> {
    const { back } = cursor, records: SealedRecord[] = [], documents: Held[] = [], moved: Array<{ id: string; there: Position }> = [], aside = new Set(cursor.aside), older = { ...cursor.older }, sealed: Array<[string, number]> = []
    const received = await each(page.records, async record => ({ record, what: await receive(record, by, !!back) }))
    for (const { record: { id, seq }, what } of received) {
      seen.add(id); aside.delete(id); delete older[id]
      if (what === 'waits') sealed.push([id, seq])
      else if (what === 'aside') aside.add(id)
      else if (what === 'known') continue
      else if ('moved' in what) moved.push(what.moved)
      else { records.push(what.kept); documents.push(what.document) }
    }
    sealed.sort(([, one], [, other]) => one - other)
    const waits = waitsFor(sealed, seenAt), olderAt = Object.keys(cursor.older).length ? cursor.olderAt : now()
    if (!waits) Object.assign(older, Object.fromEntries(sealed))
    const isLast = !page.more && !waits, past: Past = page.more ? page.past! : { since: page.seq, tag: page.tag! }
    if (isLast && back) for (const { id } of held.values()) if (!seen.has(id)) moved.push({ id, there: { rev: 0, changedAt: 0 } })
    const said = { ...(back ?? cursor.turns) }
    for (const { id, device } of page.claims) if (device) said[id] = device; else delete said[id]
    const turns = back && !isLast ? cursor.turns : said
    const next: Cursor = {
      // What waits is asked for again from there: it has the same place once it is sealed again.
      keyId: by.keyId, since: waits ? sealed[0]![1] - 1 : page.seq, past, whole: cursor.whole || isLast,
      turns, ...(back && !isLast ? { back: said } : {}), aside: [...aside], ...(waits ? { waits } : {}), older, olderAt,
    }

    if (!onlyHere) {
      const made = crypto.randomUUID()
      try {
        if (!await keep.save(credentials().device, profile, mark, { mark: made, cursor: next }, records, moved)) return false
        mark = made
      } catch (error) {
        // No room, or a browser that keeps nothing: the person can read all the same.
        console.warn('[cloud] this browser cannot keep the copy:', (error as Error)?.name)
        onlyHere = true; mark = null
        await keep.drop(profile).catch(() => undefined)
      }
    }
    for (const id of new Set([...Object.keys(turns), ...Object.keys(cursor.turns)])) if (turns[id] !== cursor.turns[id]) { const document = documents.find(item => item.id === id) ?? held.get(id); if (document) news.add(document.name) }
    for (const document of documents) { held.set(document.id, document); news.add(document.name) }
    for (const { id, there } of moved) { const document = held.get(id); if (document) held.set(id, { ...document, there }) }
    cursor = next
    waiting = waits ? { since: waiting?.since ?? now(), next: 0 } : null
    return true
  }

  async function bring(by: OpenProfile, seenAt: number): Promise<void> {
    let again = false, seen = new Set<string>()
    for (;;) {
      try {
        const { since } = cursor, page = await cloud.changes(credentials(), profile, since, cursor.past)
        // The key has just changed: the list of profiles says which one it is now.
        if ((page.keyId ?? null) !== by.keyId) return
        if (page.seq < since || (page.more && page.seq === since)) throw new Error('the feed does not go on')
        if (!await take(page, by, seen, seenAt)) { await load(by); return }
        if (cursor.waits || !page.more) return
      } catch (error) {
        if (!isRewound(error)) throw error
        if (again) throw new Error('it keeps going back', { cause: error })
        again = true; seen = new Set()
        // What was known stays, to be compared with what the server has now.
        cursor = { ...cursor, since: 0, past: null, back: {}, aside: [], older: {} }
      }
    }
  }

  return {
    profile,
    /** What this browser already had of it, before anything is asked. */
    recall: async (by: OpenProfile): Promise<void> => { await recall(by) },
    /**
     * Brings what there is until now, with what opens it. `hurry`: also when it was going to wait a little more for a key. `seenAt`:
     * when the server saw the last of the computers.
     */
    async look(listed: Pick<ListedProfile, 'seq' | 'tag'>, by: OpenProfile, { hurry = false, seenAt = 0 }: { hurry?: boolean; seenAt?: number } = {}): Promise<void> {
      // A browser that does not answer has not another copy: what is in the memory is as good as it was.
      if (!await recall(by) && !onlyHere && await keep.mark(profile).catch(() => mark ?? undefined) !== (mark ?? undefined)) await load(by)
      opened = by
      if (waiting && !hurry && now() < waiting.next) return
      const isLast = cursor.whole && !cursor.back && cursor.past?.since === cursor.since, left = Object.values(cursor.older)
      if (isLast && left.length && now() - cursor.olderAt >= (hurry ? ASKED_AGAIN_MS : LOOK_AGAIN_MS)) cursor = { ...cursor, since: Math.min(...left) - 1, olderAt: now() }
      if (!isLast || listed.seq !== cursor.since || listed.tag !== cursor.past?.tag) await bring(by, seenAt)
      if (waiting) waiting.next = now() + Math.min(LEAST_OFTEN_MS, Math.max(AGAIN_MS, now() - waiting.since))
    },
    /** The names of the documents that are not as they were the last time somebody asked. */
    changed(): Set<string> { const names = news; news = new Set(); return names },
    /** `preparing`: a computer is still sealing its records with the new key. */
    reading: (): Reading => cursor.whole ? 'ready' : cursor.waits ? 'preparing' : 'first',
    /** How many things of it cannot be read. */
    unreadable: (): number => cursor.aside.length + Object.keys(cursor.older).length + [...held.values()].filter(({ wrong }) => wrong).length,
    /** What there is, by its name. */
    documents: (): Held[] => [...held.values()].filter(({ content }) => content !== null),
    /** The computers that the others took out of the account. */
    removed: (): string[] => [...held.values()].flatMap(({ removed }) => removed ?? []),
    /** The computer that has the turn of a document. */
    turnOf: (id: string): string | null => cursor.turns[id] ?? null,
    /** A mission with its messages. */
    async mission({ sealed }: Held): Promise<Json> { return opened && sealed ? (await unseal(opened.cipher, sealed)).content : null },
    id: (name: string): Promise<string> | null => opened?.cipher.id(name) ?? null,
  }
}
export type ProfileCopy = ReturnType<typeof createCopy>
