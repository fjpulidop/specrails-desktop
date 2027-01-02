/**
 * Keeps the documents of this computer and the ones of a profile in step.
 *
 * A round is: bring what changed, merge it with what changed here, take the turns of what is being built here, publish, and
 * give back the turns that are no longer needed. It is done again until nothing is left and what this computer did has come
 * back in the feed. Rounds of one profile never overlap. What is in the files is in `documents.ts`; whose turn it is, in `turns.ts`.
 *
 * What makes it safe to stop anywhere:
 * - Local files are written before the database remembers it. Doing it twice gives the same result, because merging again
 *   what is already merged changes nothing.
 * - A batch is written down before it is sent, and sent again with the same `changeId` until there is an answer.
 * - Nothing of the person is overwritten: what collides is kept as a conflict (`domain/merge.ts`).
 * - A server that goes back to a copy is noticed: by the tag of the last change known, and because what this computer did
 *   or heard since then does not come back, or what comes in its place was not written over it. What was decided on what is
 *   known is sent with it (`past`), so that a server that went back meanwhile does none of it.
 * - Nothing is read or written with keys that are not the good ones of the profile (`KeyStanding`). What was going to be sent is still in
 *   the files, and goes with the new ones. What a record is by the keys it is sealed with is in `sealed-records.ts`.
 */
import { randomUUID } from 'crypto'
import type { ProfileCipher } from '../domain/encryption'
import { OwnershipError, type Buildable } from '../../specs/domain/spec-ownership'
import { FORMAT, FORMAT_WITH_KEYS, LIMITS, documentName, parseDocumentName, prefixesOf, type CloudNotice, type Json, type JsonObject, type LocalName, type SpecDocument, type SyncProblem } from '../domain/contract'
import { isLeftAlone } from '../domain/left-alone'
import { sameContent } from '../domain/merge'
import { CloudRefusal, type CloudApi, type CloudKeys, type Past, type ProjectFiles, type WireClaim } from '../ports'
import { breather, createDocuments, inOrderOfNeed, isAnother, isHistory, isMission, itemOf, localOf, messageOf, missionTitle, shortName, together, type Arrived } from './documents'
import { createMissionSpace, type LeftOut } from './mission-space'
import { writeSealed } from './sealed'
import { KeysChanged, RECOVERY_DOCUMENT, WaitsForSeal, createSealedRecords, isUnread, type Unread } from './sealed-records'
import type { CloudStore, OutboxBatch, StoredAside, StoredDocument, StoredProject, Writes } from './store'
import { createHolders, createTurns, isAboutSession } from './turns'

export interface SyncDeps {
  api: CloudApi
  store: CloudStore
  keys: CloudKeys
  /** Throws when the project cannot be read now: nothing of it may then be taken for deleted. */
  files: (projectId: string) => ProjectFiles
  preferences: { read(): JsonObject; write(content: JsonObject): void }
  /** Another computer took what was being built here: its agents must stop, and its checkouts are no longer in use. */
  taken: (projectId: string, item: Buildable, computer: string) => void
  /** This computer has just taken it from another one: what nobody is building any more waits for the person. It may be asked twice. */
  tookOver: (projectId: string, item: Buildable, computer: string) => void
  notice: (notice: CloudNotice) => void
  computerName: (deviceId: string) => string
  /** It has not been seen for a while (`GONE_AFTER_MS`). */
  isGone: (deviceId: string) => boolean
  /** It wrote something then, by the clock of the server, and may still be doing what it says there (`AT_IT_MS`). */
  isAtIt: (deviceId: string, wroteAt: number) => boolean
  /** It is not in the account any more. */
  hasLeft: (deviceId: string) => boolean
  /** What the cloud has of a profile is here, and nothing that follows from it has been published yet. */
  brought?: (profileId: string) => void
  /** Who this computer was in the account before signing in again: what it was building is still its own. */
  formerly?: () => string[]
  profileName?: (profileId: string) => string | null
  /** What this computer says of itself in a profile. */
  computer?: (profileId: string) => Array<{ name: string; content: Json }>
  now?: () => Date
}
export interface SyncStatus { /** Documents that are different here and could be sent. */ pending: number; /** The first thing that is wrong: of the whole profile, or of one of its projects or documents. */ problem?: SyncProblem }
export type CloudSync = ReturnType<typeof createCloudSync>
/** What a document takes of its profile. */
const sizeOf = (name: string, content: Json, writes: Writes): number => Buffer.byteLength(writeSealed({ name, content, writes })) + 64

/** A profile with several computers writing at once settles in two or three. */
const MAX_PASSES = 12
/** What only a change can solve is also tried again by itself, this often. */
const RETRY_MS = 60_000
/** A computer that has what this one is waiting for may be sealing it again right now. */
const SEAL_RETRY_MS = 10_000
/** The person went on without it: it may still come, and nobody waits for it. */
const LEFT_RETRY_MS = 10 * 60_000
/** So many are named; the rest only counted. */
const UNOPENED_TOLD = 100
/** Something no server has: it only answers a batch that it already had. */
const NO_FORMAT = 1_000_000

/** Specs or chains already under way here have a number the cloud uses for something else. */
export class NumbersTaken extends Error { constructor(readonly names: string[]) { super(names.map(shortName).join(', ')); this.name = 'NumbersTaken' } }
/** Another computer took it out of the cloud. */
export class ProjectGone extends Error { constructor() { super('The project is no longer in the cloud'); this.name = 'ProjectGone' } }
/** The whole profile has to wait. */
class SyncStopped extends Error { constructor(readonly problem: SyncProblem) { super(`${problem.code}${problem.detail ? `: ${problem.detail}` : ''}`); this.name = 'SyncStopped' } }
const wrong = (detail: string): SyncStopped => new SyncStopped({ code: 'server', detail })
const isRewound = (error: unknown): boolean => error instanceof CloudRefusal && error.code === 'rewound'

const comesFrom = (later: Writes, earlier: Writes): boolean => Object.entries(earlier).every(([device, mark]) => (later[device] ?? 0) >= mark)

/** Everything that changed since a number, already open. */
interface Feed { seq: number; tag: string | null; format: number; records: Arrived[]; /** The ones that are not used. */ unread: Unread[]; claims: WireClaim[] }
interface Outgoing { name: string; recordId: string; content: Json; stored: StoredDocument | undefined }
interface Last { /** How everything here stood. */ standing: string; at: number; /** It did not finish. */ again: boolean; /** Something waits for a change. */ stuck: boolean; /** Something was left out, sealed with earlier keys: who has it may seal it again, and nothing says so. */ left?: boolean; /** Everything waits: this is of the whole profile. */ problem?: SyncProblem; /** For the good keys. */ keyless?: boolean }

/** They go after everything else and by themselves, with a share of the profile each, and nothing waits for them. */
const goesApart = (document: { name: string }): boolean => isMission(document) || isHistory(document)

export function createCloudSync(deps: SyncDeps) {
  const { api, store, keys } = deps
  const now = deps.now ?? (() => new Date())
  const queues = new Map<string, Promise<unknown>>()
  const statuses = new Map<string, SyncStatus>()
  const last = new Map<string, Last>()
  const holders = createHolders(store, keys, deps.formerly ?? (() => []))
  const documents = createDocuments({ ...deps, computer: deps.computer ?? (() => []), now, elsewhere: holders.elsewhere, isHere: holders.isHere, isStartedHere: holders.isStartedHere, isOurs: holders.isOurs })
  const { trouble, labelOf } = documents
  const space = createMissionSpace(store, sizeOf)
  /** By profile, the missions and histories that do not fit in it. They are not waiting for anything: nobody can do anything about them but make room. */
  const leftOut = new Map<string, LeftOut>()
  /** What this computer knows of a profile, and decides on. */
  const pastOf = (profileId: string): Past | undefined => { const known = store.profile(profileId); return known?.tag ? { since: known.seq, tag: known.tag } : undefined }
  const sealed = createSealedRecords({ api, store, keys, pastOf, now })
  /** The profiles where the person goes on without what is still sealed with earlier keys. */
  const without = new Set<string>()
  // A free turn is given whatever was known: everything is read again before anything starts with it.
  const onPast: CloudApi = { ...api, takeover: (profileId, id, epoch) => api.takeover(profileId, id, epoch, pastOf(profileId)), release: (profileId, id, epoch) => api.release(profileId, id, epoch, pastOf(profileId)) }
  const turns = createTurns({ ...deps, api: onPast, now, documents, holders, inOrder, settle: settleFor, again: profileId => { const before = last.get(profileId); if (before) before.again = true } })

  /** What this computer writes has a mark of its own. What is only sent again, because the server went back to a copy, has none: nobody has to take it for a change. */
  const markOf = (profileId: string): Writes => { const here = keys.deviceId(); return here ? { [here]: store.nextMark(profileId, now().getTime()) } : {} }

  /** One thing at a time for each profile; a failure does not stop what waits behind it. */
  function inOrder<T>(profileId: string, work: () => Promise<T>): Promise<T> {
    const next = (queues.get(profileId) ?? Promise.resolve()).then(work, work)
    queues.set(profileId, next.catch(() => undefined))
    return next
  }

  // ── Bringing changes ─────────────────────────────────────────────────────────────────────

  async function read(profileId: string, cipher: ProfileCipher, since: number, tag: string | null): Promise<Feed> {
    const feed: Feed = { seq: since, tag, format: FORMAT, records: [], unread: [], claims: [] }
    for (let more = true, past: Past | undefined; more;) {
      const page = await api.changes(profileId, feed.seq, feed.tag, past);
      ({ more, past } = page)
      if (page.keyId !== keys.keyId(profileId)) throw new KeysChanged()
      if (page.seq < feed.seq || (more && page.seq === feed.seq)) throw wrong('the feed does not go on')
      for (const record of await Promise.all(page.records.map(record => sealed.read(profileId, cipher, record, without.has(profileId))))) if (isUnread(record)) feed.unread.push(record); else feed.records.push(record)
      feed.claims.push(...page.claims)
      Object.assign(feed, { seq: page.seq, tag: page.tag, format: page.format })
    }
    return feed
  }
  /** Its numbers are used again after going back to a copy, so what they are compared with is when each thing was written. */
  function wentBack(profileId: string, { records, unread, claims }: Feed): boolean {
    const written = new Map([...records, ...unread].map(record => [record.recordId, record])), claimed = new Set(claims.map(claim => claim.id))
    return [...records, ...unread].some(record => { const before = store.documentByRecord(profileId, record.recordId); return !!before && (record.rev < before.rev || record.changedAt < before.changedAt || (record.rev === before.rev && record.changedAt !== before.changedAt) || (before.fresh && !isUnread(record) && !comesFrom(record.writes, before.writes))) })
      || store.freshDocuments(profileId).some(({ recordId, changedAt }) => (written.get(recordId)?.changedAt ?? -1) < changedAt)
      || store.allClaims(profileId).some(claim => claim.fresh && !claimed.has(claim.id))
  }

  /** Everything there is until now. `again`: it already had to start from the beginning in this round. */
  async function bring(profileId: string, cipher: ProfileCipher, again: { rewound: boolean }): Promise<void> {
    const profile = store.profile(profileId)
    if (!profile) throw new SyncStopped({ code: 'no_key' })
    let feed: Feed | null = null
    try { feed = await read(profileId, cipher, profile.seq, profile.tag) } catch (error) { if (!isRewound(error)) throw error }
    // It does answer: a batch that is still on its way is one it breaks with.
    store.clearOutbox(profileId)
    if (feed && wentBack(profileId, feed)) feed = null
    const rewound = !feed, whole = rewound || (profile.whole && profile.seq > 0)
    if (rewound) {
      if (again.rewound) throw wrong('it keeps going back')
      again.rewound = true
    }
    if (!feed || whole) feed = await read(profileId, cipher, 0, null)
    const { records, unread, claims } = feed, writers = new Map([...records, ...unread].map(record => [record.recordId, record.device]))
    // Who holds what first: it decides how the records are merged.
    turns.heard(profileId, claims, { writer: id => { const device = writers.get(id); return device && !holders.isOurs(device) ? device : undefined } })
    if (whole) { const claimed = new Set(claims.map(claim => claim.id)); turns.heard(profileId, store.allClaims(profileId).filter(claim => !claimed.has(claim.id)).map(({ id }) => ({ id, device: null, epoch: 0 }))) }
    turns.tellLosses(profileId)
    if (rewound) {
      const there = new Set([...records, ...unread].map(record => record.recordId))
      for (const document of store.documents(profileId)) if (!there.has(document.recordId)) store.saveDocument(profileId, { ...document, rev: 0, changedAt: 0, owed: true, fresh: true })
      for (const { recordId } of store.asides(profileId)) if (!there.has(recordId)) store.forgetAside(profileId, recordId)
    }
    if (unread.filter(record => sealed.putAside(profileId, record)).length) tellUnopened(profileId)
    for (const { name, content } of records) await keys.openTrust(profileId, name, content)
    // Each record is finished before the next one, so that stopping here repeats at most the one it was on.
    documents.expect(profileId, records)
    const breathe = breather()
    // The histories and the missions, which come the last, do not depend on what is done here meanwhile.
    for (const record of inOrderOfNeed(records, documents.takesAPlace)) { if (isMission(record) || isHistory(record)) await breathe(); receive(profileId, record, records, rewound) }
    store.transaction(() => {
      store.saveProfile({ id: profileId, position: profile.position, format: feed.format })
      store.setSeq(profileId, feed.seq, feed.tag)
    })
  }
  const unopenedIn = (profileId: string): StoredAside[] => store.asides(profileId).filter(({ why }) => why === 'unopened')
  /** Each one is told by the name it is known by here: what does not open does not say its own. */
  function tellUnopened(profileId: string): void {
    const all = unopenedIn(profileId)
    const items = all.flatMap(({ recordId }) => { const { name = '', content = null } = store.documentByRecord(profileId, recordId) ?? {}, place = parseDocumentName(name), { title } = ((content as JsonObject | null)?.record ?? {}) as { title?: string }; return place ? [{ kind: place.kind, ...(place.key ? { key: place.key } : {}), ...(typeof title === 'string' ? { title } : {}) }] : [] })
    console.warn(`[cloud-profiles] ${all.length} records of profile ${profileId} do not open, so they are not used`)
    deps.notice({ code: 'unopened', at: now().toISOString(), projectId: '', name: deps.profileName?.(profileId) ?? '', count: all.length, items: items.slice(0, UNOPENED_TOLD) })
  }
  function receive(profileId: string, arrived: Arrived, coming: readonly Arrived[], rewound: boolean): void {
    if (arrived.out) documents.takenOut(profileId, arrived)
    const { rev, changedAt } = arrived, before = store.documentByRecord(profileId, arrived.recordId), aside = store.aside(profileId, arrived.recordId)
    if (aside && (aside.why !== 'shape' || rev !== aside.rev || changedAt !== aside.changedAt)) store.forgetAside(profileId, arrived.recordId)
    if (!before) return documents.arrive(profileId, arrived, coming, false)
    // One this computer wrote or has already brought. Not one that could not be used and now can: it is what is known of it that is of before.
    if (rev === before.rev && changedAt === before.changedAt && (!aside || aside.why === 'shape')) return
    const record = { ...arrived, writes: together(before.writes, arrived.writes) }, { writes } = record
    if (!documents.isUsable(record)) {
      // The server went back to it, and what came after is known here: that is sent again.
      const isOlder = rewound && documents.isUsable(before) && comesFrom(before.writes, arrived.writes)
      return isOlder ? store.saveDocument(profileId, { ...before, rev, changedAt, writes, owed: true, fresh: true }) : documents.arrive(profileId, record, coming, false)
    }
    // Written without having seen what is known here: over something that did not open there or that this computer was putting right, or that was still sealed with earlier keys.
    const isUnseen = (!!aside || before.owed || keys.keyId(profileId) !== null) && !comesFrom(arrived.writes, before.writes)
    // What this computer knew is of another past: the server has just gone back, or it did before and did not have this any more.
    const otherPast = rewound || before.rev === 0 || isUnseen
    // There that number was of something else. Whoever wrote it may have known both, so `writes` does not tell.
    if (otherPast && itemOf(parseDocumentName(record.name)?.local ?? 'meta') && before.content !== null && record.content !== null && isAnother(before.content, record.content)) return documents.arrive(profileId, record, coming, true)
    // The same content, whatever its number: it is only noted. Not a chain whose numbers are now of other Specs.
    if (sameContent(record.content, before.content) && !(otherPast && documents.wentWithItsSpec(profileId, record.name))) return store.saveDocument(profileId, { ...before, rev, changedAt, writes, owed: false, fresh: true })
    // Older than what this computer knew: in the copy that the server went back to, or sent again since by somebody who had not heard.
    const isBehind = comesFrom(before.writes, arrived.writes) && (rewound || ((before.rev === 0 || before.owed) && !comesFrom(arrived.writes, before.writes)))
    // Written after the server went back, by a computer that did not know what this one did: they have nothing in common.
    if (!isBehind) return documents.arrive(profileId, record, coming, otherPast && !comesFrom(arrived.writes, before.writes))
    // What was known is sent again, unless another computer has its turn: then it is as that one has it.
    const isTheirs = holders.elsewhere(profileId, arrived.recordId) !== null
    if (isTheirs && !before.applied) return documents.arrive(profileId, record, coming, true)
    store.saveDocument(profileId, { ...before, rev, changedAt, content: isTheirs ? record.content : before.content, writes, owed: !isTheirs, fresh: true })
  }

  // ── Publishing ───────────────────────────────────────────────────────────────────────────

  /** What the cloud should have and does not. */
  async function outgoing(profileId: string, cipher: ProfileCipher): Promise<Outgoing[]> {
    const files = documents.readAll(profileId).filter(({ stored }) => !stored || stored.applied), names = new Set(files.map(document => document.name))
    // What another computer has by now waits for nothing here: it is as that one says. And how to seal for the recovery code is only told as the session
    // says it: as it was before the keys changed, whoever only reads would have it.
    const owed = store.owedDocuments(profileId).filter(document => !names.has(document.name) && (document.name !== RECOVERY_DOCUMENT || keys.keyId(profileId) === null) && holders.elsewhere(profileId, document.recordId) === null)
    const all = [...files, ...owed.map(stored => ({ name: stored.name, content: stored.content, stored }))]
    const changed = all.filter(({ content, stored }) => stored ? stored.rev === 0 || stored.owed || !sameContent(content, stored.content) : content !== null)
    return Promise.all(changed.map(async document => ({ ...document, recordId: document.stored?.recordId ?? await cipher.id(document.name) })))
  }

  /** By profile, the batch that the server broke with. */
  const unsure = new Map<string, string>()
  /**
   * Sends what is written in the outbox. `again`: something has to be brought first, because the server knows more, went back to
   * a copy or breaks with it. Anything else it says no to is its word for why. Until it is answered nothing is brought, so what
   * is known is still what the batch was made on.
   */
  async function deliver(profileId: string, cipher: ProfileCipher): Promise<'done' | 'again' | CloudRefusal> {
    const batch = store.outbox(profileId)
    if (!batch) return 'done'
    const keyId = keys.keyId(profileId) ?? undefined, isOfThese = batch.keyId === keyId, written: string[] = [], breathe = breather()
    // Made for the keys of before, it is only asked whether it got there: what it says is not sealed with others. If it did not, it is made again from what is here.
    for (const { name, content, writes } of batch.documents) { await breathe(); written.push(isOfThese ? writeSealed({ name, content, writes, ...(content === null && documents.endOf(profileId, name) && { out: true }) }) : '') }
    const records = await Promise.all(batch.documents.map(async ({ recordId, rev, claim }, at) => ({
      id: recordId, rev, claim, body: Buffer.from(await cipher.seal(recordId, rev + 1, new TextEncoder().encode(written[at]))).toString('base64'),
    })))
    let changedAt: number
    try { ({ changedAt } = await api.write(profileId, { changeId: batch.changeId, format: isOfThese ? batch.format : NO_FORMAT, ...(keyId && { keyId }), past: pastOf(profileId), epochs: batch.epochs, records })) }
    catch (error) {
      if (!(error instanceof CloudRefusal) || isAboutSession(error) || error.code === 'not_found') throw error
      if (error.status >= 500) {
        // It may have written it before, so it is sent once more as it is. After that it only waits while the server answers nothing, or it would keep everything else from coming.
        if (unsure.get(profileId) === batch.changeId) return 'again'
        unsure.set(profileId, batch.changeId)
        throw error
      }
      store.clearOutbox(profileId)
      if (error.code === 'key_changed') throw new KeysChanged()
      if (error.code === 'claimed') turns.heard(profileId, (error.details.claims ?? []) as WireClaim[])
      return ['stale', 'claimed', 'format_mismatch', 'rewound'].includes(error.code) ? 'again' : error
    }
    store.transaction(() => {
      for (const { name, recordId, rev, content, writes } of batch.documents) {
        const place = parseDocumentName(name), before = store.document(profileId, name)
        // Its project may have been closed here since it was written.
        const quiet = documents.atRest(profileId, { name, recordId, content })
        store.forgetAside(profileId, recordId)
        store.saveDocument(profileId, { ...before, name, recordId, rev: rev + 1, changedAt, content: quiet ?? content, applied: before ? before.applied : !place || !!store.project(place.cloudProjectId)?.projectId, owed: quiet !== null, fresh: true, writes })
      }
      store.clearOutbox(profileId)
    })
    return 'done'
  }

  /**
   * Which histories fit in the share they have of the profile. What is there is never taken out for others. One that says that something
   * was forgotten goes in any case: until it does, the other computers still have it.
   */
  function chooseHistories(profileId: string, changed: Outgoing[]): { going: Outgoing[]; out: Outgoing[] } {
    let { records, length } = changed.length ? store.roomOf(profileId, 'history') : { records: 0, length: 0 }
    const going: Outgoing[] = [], out: Outgoing[] = [], lengthOf = (content: Json | undefined): number => content === undefined ? 0 : Buffer.byteLength(JSON.stringify(content))
    const forgets = (content: Json | undefined): string => { const { forgotten = [], cleared = {} } = (content ?? {}) as JsonObject; return JSON.stringify([forgotten, cleared]) }
    for (const item of changed) {
      const isNew = !item.stored?.rev, growth = lengthOf(item.content) - (isNew ? 0 : lengthOf(item.stored!.content))
      if (growth > 0 && forgets(item.content) === forgets(item.stored?.content) && (length + growth > LIMITS.historyBytes || (isNew && records >= LIMITS.historyRecords))) { out.push(item); continue }
      going.push(item); length += growth; if (isNew) records++
    }
    return { going, out }
  }
  /** What could not be sent is noted, each with its own reason. False: something has to be brought first. */
  async function publish(profileId: string, cipher: ProfileCipher): Promise<boolean> {
    const { format } = store.profile(profileId)!, changed = inOrderOfNeed(await outgoing(profileId, cipher)).filter(({ recordId }) => holders.elsewhere(profileId, recordId) === null), sizes = new Map<string, number>()
    if (changed.length && format > FORMAT_WITH_KEYS) throw new SyncStopped({ code: 'format' })
    // What has just arrived may say that somebody who had them was removed.
    if (keys.standing(profileId) !== 'good') throw new KeysChanged()
    const histories = chooseHistories(profileId, changed.filter(isHistory)), { going, out } = await space.choose(profileId, changed.filter(isMission)), all = [...changed.filter(document => !goesApart(document)), ...histories.going, ...going]
    for (const { name } of histories.out) out.set(name, { why: 'full', title: '' })
    leftOut.set(profileId, out)
    if (!all.length) { tellLeftOut(profileId, out); return true }
    const mark = markOf(profileId), breathe = breather()
    const growth = ({ name, stored }: OutboxBatch['documents'][number] & Pick<Outgoing, 'stored'>): number => sizes.get(name)! - (stored?.rev ? sizeOf(name, stored.content, stored.writes) : 0)
    type Ready = OutboxBatch['documents'][number] & Pick<Outgoing, 'stored'>
    let full = false
    /** There is no room for it. Of a mission or a history, which are not what the profile is for, it is as of the others that do not fit. */
    const noRoomFor = ({ name, content }: Ready): void => { if (goesApart({ name })) out.set(name, { why: 'full', title: missionTitle(content) }); else trouble(profileId).set(name, { code: 'full', detail: labelOf(name) }) }
    /** The Specs a chain names that the cloud has never had. Until they are there, somebody else may use their numbers, and the chain would mean theirs. */
    const unknownThere = new Set(all.filter(({ content, stored }) => content !== null && !stored?.rev).map(({ name }) => name))
    const waitsFor = ({ name, content }: { name: string; content: Json }): string[] => {
      const place = parseDocumentName(name), { specs } = (place?.kind === 'chain' ? content ?? {} : {}) as { specs?: number[] }, end = content === null ? documents.endOf(profileId, name) : undefined
      // Until the cloud says that its project is out, a computer with an earlier version would take it for something that somebody deleted in it.
      if (end?.owed) return [end.name]
      return (specs ?? []).map(id => documentName(place!.cloudProjectId, `spec/${id}`)).filter(spec => unknownThere.has(spec) && !store.recordOf(profileId, spec)?.rev)
    }
    /** What a batch is refused for is of some of it: it is sent by halves until it is known of which. */
    const send = async (asked: Ready[]): Promise<boolean> => {
      const going = new Set(asked.map(({ name }) => name)), batch = asked.filter(document => waitsFor(document).every(name => going.has(name)))
      if (!batch.length) return true
      if (full && batch.length === 1 && growth(batch[0]!) > 0) { noRoomFor(batch[0]!); return true }
      const epochs: Record<string, number> = {}
      for (const { claim } of batch) { const epoch = claim ? holders.epochOf(profileId, claim) : undefined; if (claim && epoch !== undefined) epochs[claim] = epoch }
      const keyId = keys.keyId(profileId)
      store.saveOutbox(profileId, { changeId: randomUUID(), format, ...(keyId && { keyId }), epochs, documents: batch.map(({ stored: _, ...document }) => document) })
      const answer = await deliver(profileId, cipher)
      if (!(answer instanceof CloudRefusal)) return answer === 'done'
      if (batch.length === 1) {
        if (answer.code === 'profile_full') { full = true; noRoomFor(batch[0]!) }
        // Nothing of a Spec waits for its history.
        else if (isHistory(batch[0]!)) noRoomFor(batch[0]!)
        else trouble(profileId).set(batch[0]!.name, { code: 'server', detail: `${labelOf(batch[0]!.name)}: ${answer.code}` })
        return true
      }
      // What makes the profile smaller, or grow less, fits first, and a chain goes after the Specs it waits for.
      const sorted = answer.code === 'profile_full' ? [...batch].sort((a, b) => Number(waitsFor(a).length > 0) - Number(waitsFor(b).length > 0) || growth(a) - growth(b)) : batch, half = Math.ceil(sorted.length / 2)
      return await send(sorted.slice(0, half)) && await send(sorted.slice(half))
    }
    let batch: Ready[] = [], bytes = 0
    for (const { name, recordId, content: own, stored } of all) {
      await breathe()
      const place = parseDocumentName(name)
      // The identity of a Spec is given the first time it is published.
      const content = place?.kind === 'spec' && own !== null && !(own as unknown as SpecDocument).uid ? { ...(own as JsonObject), uid: randomUUID() } : own, writes = { ...stored?.writes, ...(stored && sameContent(content, stored.content) ? {} : mark) }, weight = sizeOf(name, content, writes), apart = goesApart({ name })
      sizes.set(name, weight)
      if (weight > LIMITS.recordBytes) { if (isHistory({ name })) out.set(name, { why: 'full', title: '' }); else trouble(profileId).set(name, { code: 'too_large', detail: labelOf(name) }); continue }
      // A batch is kept as it is read, before it is sealed: of missions, that is much longer. And whatever happens to them or to a history, nothing else goes with them.
      const kept = apart ? Math.max(weight, Buffer.byteLength(JSON.stringify(content))) : weight
      if (batch.length && (batch.length >= LIMITS.batchRecords || bytes + kept > LIMITS.batchBytes || [isMission, isHistory].some(is => is(batch[0]!) !== is({ name })))) { if (!await send(batch)) return false; batch = []; bytes = 0 }
      // With no room for one, there is none for the ones where something was said before.
      const ready = { name, recordId, rev: stored?.rev ?? store.aside(profileId, recordId)?.rev ?? 0, content, claim: place && itemOf(place.local) ? recordId : null, writes, stored }
      if (apart && full && growth(ready) > 0) { noRoomFor(ready); continue }
      batch.push(ready); bytes += kept
    }
    const done = !batch.length || await send(batch)
    tellLeftOut(profileId, out)
    return done
  }
  /** Missions that do not fit are told, and they do not stop anything: a profile where something waits for ever would look as if it did not work. A history that does not fit is whole on this computer, and nobody misses it. */
  function tellLeftOut(profileId: string, out: LeftOut): void {
    const at = now().toISOString(), missions = [...out].filter(([name]) => isMission({ name }))
    if (missions.some(([, { why }]) => why === 'full')) deps.notice({ code: 'missions_out', at, projectId: '', why: 'full', name: deps.profileName?.(profileId) ?? '' })
    for (const [name, { why, title }] of missions) if (why === 'too_large') deps.notice({ code: 'missions_out', at, projectId: store.project(parseDocumentName(name)!.cloudProjectId)?.projectId ?? '', why, name: title })
  }

  // ── A round ──────────────────────────────────────────────────────────────────────────────

  async function round(profileId: string): Promise<Last> {
    for (let isAsked = false; ; isAsked = true) {
      const cipher = await keys.cipher(profileId)
      if (!cipher || !keys.deviceId()) throw new SyncStopped({ code: 'no_key' })
      const how = keys.standing(profileId)
      if (how !== 'good') throw new SyncStopped(how === 'waiting' ? { code: 'waiting_key' } : { code: 'server', detail: 'keys_owed' })
      try { return await roundWith(profileId, cipher) } catch (error) {
        if (!(error instanceof KeysChanged)) throw error
        if (isAsked) throw wrong('its keys keep changing')
        // Another computer has just changed them, or somebody has just been removed: they are looked for, or changed, and it goes on.
        await keys.refresh()
      }
    }
  }
  async function roundWith(profileId: string, cipher: ProfileCipher): Promise<Last> {
    const again = { rewound: false }, at = now().getTime(), orAgain = (error: unknown): null => { if (isRewound(error)) return null; throw error }
    trouble(profileId).clear()
    // What was already on its way goes first: until its answer is known, nothing can be compared.
    await deliver(profileId, cipher)
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      try { await bring(profileId, cipher, again) } catch (error) {
        if (!(error instanceof WaitsForSeal)) throw error
        // Whoever has what this one waits for may be waiting in turn for what is here.
        await sealed.sealAgain(profileId, cipher).catch(orAgain)
        throw new SyncStopped({ code: 'waiting_seal' })
      }
      const standing = await act(profileId, cipher).catch(orAgain)
      // Once what is here is published: what is written again now does not have to be sealed again.
      if (standing !== null && await sealed.sealAgain(profileId, cipher).catch(orAgain) === false) { without.delete(profileId); return { standing, at, again: false, stuck: trouble(profileId).size > 0, left: sealed.waits(profileId) } }
    }
    throw wrong('it keeps changing')
  }
  /** Everything there is has been brought: what follows from it. How everything here stood, or null when something has to be brought again. */
  async function act(profileId: string, cipher: ProfileCipher): Promise<string | null> {
    await turns.takeBack(profileId)
    await documents.catchUp(profileId)
    if (await turns.finishTaking(profileId)) return null
    documents.forgetGone(profileId)
    documents.tidy(profileId)
    deps.brought?.(profileId)
    const standing = documents.standing(profileId)
    if (!await turns.claimUnderWay(profileId, cipher) || !await publish(profileId, cipher)) return null
    const unsent = await outgoing(profileId, cipher)
    statuses.set(profileId, { pending: waiting(profileId, unsent) })
    // Once more, to see it come back. A turn is given back only then: what was done with it is in what is known.
    if (store.hasFresh(profileId)) return null
    await turns.giveBack(profileId, new Set(unsent.map(document => document.name)))
    return store.hasFresh(profileId) ? null : standing
  }
  /** Never throws for what is a state of the profile; does for the network and the session, which are everyone's. */
  async function settle(profileId: string): Promise<SyncStatus> {
    try {
      last.set(profileId, await round(profileId))
      store.setSynced(profileId, now().toISOString())
    } catch (error) {
      last.delete(profileId)
      if (isAboutSession(error)) throw error
      const problem: SyncProblem = error instanceof SyncStopped ? error.problem : error instanceof CloudRefusal ? { code: 'server', detail: error.code } : { code: 'local', detail: messageOf(error) }
      const keyless = problem.code === 'waiting_key' || problem.detail === 'keys_owed'
      last.set(profileId, { standing: '', at: now().getTime(), again: problem.code !== 'format' && problem.code !== 'waiting_seal' && !keyless, stuck: true, problem, keyless })
      await count(profileId).catch(() => undefined)
    }
    const problem = last.get(profileId)?.problem ?? [...trouble(profileId).values()][0], status = { pending: statuses.get(profileId)?.pending ?? 0, ...(problem ? { problem } : {}) }
    statuses.set(profileId, status)
    return status
  }
  async function count(profileId: string): Promise<void> {
    const cipher = await keys.cipher(profileId)
    if (cipher) statuses.set(profileId, { ...statuses.get(profileId), pending: waiting(profileId, await outgoing(profileId, cipher)) })
  }
  /** How many of them will go: a mission or a history that does not fit is not on its way. */
  const waiting = (profileId: string, unsent: Outgoing[]): number => unsent.filter(({ name }) => !leftOut.get(profileId)?.has(name)).length

  /** Those that this computer has as they were before. */
  const unopenedHere = (profileId: string): StoredAside[] => unopenedIn(profileId).filter(({ recordId }) => !!store.documentByRecord(profileId, recordId))

  /** What stops a project, or one document of it, from being in step: its own, or the whole profile's. What is wrong with others does not matter. */
  function problemOf(profileId: string, cloudProjectId?: string, local?: LocalName): SyncProblem | undefined {
    const before = last.get(profileId)
    if (!before || before.problem) return before?.problem ?? { code: 'server', detail: 'it has not been asked yet' }
    return cloudProjectId === undefined ? undefined : trouble(profileId).get(cloudProjectId) ?? (local === undefined ? undefined : trouble(profileId).get(documentName(cloudProjectId, local)))
  }
  async function settleFor(profileId: string, cloudProjectId: string, local?: LocalName): Promise<void> {
    await settle(profileId)
    const problem = problemOf(profileId, cloudProjectId, local)
    if (problem) throw new OwnershipError('cloud-not-ready', `This project is not in step with its profile (${problem.code}${problem.detail ? `: ${problem.detail}` : ''}).`)
  }

  return {
    ...turns.ownership,
    /** Brings and publishes everything of a profile. */
    sync: (profileId: string): Promise<SyncStatus> => inOrder(profileId, () => settle(profileId)),
    /** The same, and says what stops this project, or this document of it, from being in step. Undefined: nothing. */
    upToDate: (profileId: string, cloudProjectId?: string, local?: LocalName): Promise<SyncProblem | undefined> => inOrder(profileId, async () => { await settle(profileId); return problemOf(profileId, cloudProjectId, local) }),
    problemOf,
    /** Whether a round has anything to do, given where the server says the profile is. */
    needsRound(profileId: string, there: { seq: number; tag: string | null }): boolean {
      const profile = store.profile(profileId), before = last.get(profileId)
      if (!profile || !before || before.again || profile.whole || profile.seq !== there.seq || profile.tag !== there.tag || store.outbox(profileId) || store.hasFresh(profileId)) return true
      if (before.stuck ? before.keyless && keys.standing(profileId) === 'good' : sealed.isDue(profileId)) return true
      const every = before.stuck ? before.problem?.code === 'waiting_seal' ? SEAL_RETRY_MS : RETRY_MS : before.left ? LEFT_RETRY_MS : Infinity
      return (before.standing !== '' && before.standing !== documents.standing(profileId)) || Math.abs(now().getTime() - before.at) >= every
    },
    /** The person does not wait for what is still sealed with earlier keys and this computer never had. It is taken if somebody seals it again later. */
    goOnWithout: (profileId: string): Promise<SyncStatus> => inOrder(profileId, () => { without.add(profileId); return settle(profileId) }),
    /** The person wants what this computer has where the cloud has something that does not open. */
    writeOver: (profileId: string): Promise<SyncStatus> => inOrder(profileId, () => {
      const mark = markOf(profileId)
      store.transaction(() => { for (const { recordId } of unopenedHere(profileId)) { const known = store.documentByRecord(profileId, recordId)!; store.saveDocument(profileId, { ...known, writes: { ...known.writes, ...mark }, owed: true }); store.forgetAside(profileId, recordId) } })
      return settle(profileId)
    }),
    /** What the cloud has and does not open. `known`: how many of them this computer has as they were before. */
    unopened: (profileId: string): { all: number; known: number } => ({ all: unopenedIn(profileId).length, known: unopenedHere(profileId).length }),
    /** As of the last round, this computer has read all that there is in the profile, and could use it. */
    isWhole: (profileId: string): boolean => !problemOf(profileId) && !store.asides(profileId).length,
    /** All of that is in the files of this project too: it could not be if they cannot be written, or its number is in use here. */
    isInFiles: (project: StoredProject): boolean => store.documents(project.profileId, ...prefixesOf(project.id)).every(document => document.applied || document.content === null),
    /** A project was removed from this computer: the cloud and the other computers keep it, and what this one was building in it. */
    gone(project: StoredProject): void { store.transaction(() => { store.unapply(project.profileId, prefixesOf(project.id)); documents.rest(project) }) },
    /** Asked of what is stored, and of nothing else: the files ask it while they are being read. */
    hasTurn(projectId: string, spec: number): boolean {
      const project = store.projectOf(projectId), record = project && store.recordOf(project.profileId, documentName(project.id, `spec/${spec}`))
      return !!record && holders.isHere(project!.profileId, record.recordId)
    },
    /** The server says that this computer has a turn that it never asked for. */
    isGiven: (profileId: string, id: string): boolean => holders.isGiven(store.claim(profileId, id)),
    status: (profileId: string): SyncStatus | undefined => statuses.get(profileId),
    /** Without a connection: how much is waiting for one. */
    measure: (profileId: string): Promise<void> => inOrder(profileId, async () => { if (last.get(profileId)?.standing !== documents.standing(profileId)) await count(profileId) }),
    /** This computer signed in again, as another one: whom to trust is in what it already had, and everything is read from the beginning. */
    signedInAgain(): void {
      for (const profile of store.profiles()) {
        store.readWhole(profile.id)
        for (const { name, content } of store.documents(profile.id, 'trust/')) if (content !== null) keys.learnTrust(profile.id, name, content)
      }
    },
    /** Runs `work` when no round of the profile is running. */
    alone: <T>(profileId: string, work: () => Promise<T> | T): Promise<T> => inOrder(profileId, async () => work()),

    /** A project of this computer becomes one that was already in the cloud: everything the cloud has of it is merged into its files. `accepts`: the person asked to open it, and with it what it runs. */
    async open(cloudProjectId: string, projectId: string, accepts: boolean): Promise<SyncStatus> {
      const profileId = store.project(cloudProjectId)?.profileId
      if (!profileId) throw new ProjectGone()
      return inOrder(profileId, async () => {
        const project = store.project(cloudProjectId), prefixes = prefixesOf(cloudProjectId)
        if (!project) throw new ProjectGone()
        const source = deps.files(projectId), cipher = await keys.cipher(profileId), moving: Array<{ id: string; name: string }> = []
        // The chains that this computer moves until now, when the project was only here. Not one that another computer had when it was last seen.
        for (const { item, here } of cipher ? source.underWay() : []) {
          const chain = 'chain' in item && source.readOne(localOf(item), () => undefined) as JsonObject | undefined
          if (!chain || !('chain' in item) || !(chain.state === 'running' || (here && !isLeftAlone(chain)))) continue
          const name = documentName(cloudProjectId, localOf(item)), id = await cipher!.id(name)
          if (holders.elsewhere(profileId, id) === null) moving.push({ id, name })
        }
        store.transaction(() => {
          store.unapply(profileId, prefixes)
          store.saveProject({ id: cloudProjectId, profileId, projectId })
          for (const { id, name } of moving) { store.nameClaim(profileId, id, name); store.noteAsked(profileId, id, true) }
        })
        try {
          documents.leaveOutUnusable(profileId, cloudProjectId)
          // Which repository is which comes first: everything else names them.
          const meta = store.document(profileId, documentName(cloudProjectId, 'meta'))
          if (meta?.content && documents.isUsable(meta)) source.write('meta', meta.content)
          // Before touching anything else: what is already under way here cannot take another number.
          const taken = store.documents(profileId, documentName(cloudProjectId, '')).flatMap(document => {
            const { local } = parseDocumentName(document.name) ?? {}
            if (!local) return []
            const mine = itemOf(local) ? source.readOne(local, () => undefined) : undefined
            return mine !== undefined && isAnother(mine, document.content) && !source.canRename(local) ? [local] : []
          })
          if (taken.length) throw new NumbersTaken(taken)
          // Opening it is accepting what it runs, as it is now: what another computer writes in it later waits to be accepted here.
          if (accepts) source.acceptCommands(new Map(store.documents(profileId, documentName(cloudProjectId, '')).flatMap(({ name, content }) => { const place = parseDocumentName(name); return place && content !== null ? [[place.local, content] as const] : [] })))
        } catch (error) { store.saveProject({ id: cloudProjectId, profileId, projectId: null }); throw error }
        // Without anybody to ask, what is known of it enters all the same: the account may have been deleted meanwhile, and then nobody else would bring it.
        try { return await settle(profileId) } catch (error) { await documents.catchUp(profileId); throw error }
      })
    },
    /** Takes a project out of the cloud, for every computer. Its files stay in each of them, as a local project. What cannot be done now, the rounds finish. */
    async erase(cloudProjectId: string): Promise<void> {
      const profileId = store.project(cloudProjectId)?.profileId
      if (!profileId) return
      await inOrder(profileId, async () => {
        await settleFor(profileId, cloudProjectId)
        // Somebody else did it meanwhile.
        if (!store.project(cloudProjectId)) return
        const prefixes = prefixesOf(cloudProjectId), holder = store.claims(profileId).map(claim => parseDocumentName(store.nameOf(profileId, claim.id) ?? '')?.cloudProjectId === cloudProjectId ? holders.elsewhere(profileId, claim.id) : null).find(device => device !== null)
        if (holder) { const computer = deps.computerName(holder); throw new OwnershipError('built-elsewhere', `${computer || 'Another computer'} is building something of this project.`, [computer]) }
        const mark = markOf(profileId)
        store.transaction(() => {
          store.unapply(profileId, prefixes)
          for (const document of store.documents(profileId, ...prefixes)) if (document.content !== null) store.saveDocument(profileId, { ...document, content: null, writes: { ...document.writes, ...mark }, owed: true })
          store.forgetProject(cloudProjectId)
        })
        await settle(profileId)
      })
    },
    /** Everything known is about to be forgotten: all that is open here goes on as local projects. */
    letGo(): void { for (const project of store.projects()) documents.letGo(project) },
    /** Here it goes on as a local project; the cloud and the other computers keep it. What it is building stays its own until another one takes it. */
    async leave(cloudProjectId: string): Promise<void> {
      const profileId = store.project(cloudProjectId)?.profileId
      if (profileId) await inOrder(profileId, async () => {
        const project = store.project(cloudProjectId), prefixes = prefixesOf(cloudProjectId)
        if (!project) return
        documents.letGo(project)
        store.transaction(() => {
          if (store.documents(profileId, ...prefixes).length) { store.saveProject({ id: cloudProjectId, profileId, projectId: null }); store.unapply(profileId, prefixes); documents.rest(project); return }
          // Nothing of it ever got to the cloud, so there is nothing to keep there.
          if (store.outbox(profileId)?.documents.some(({ name }) => prefixes.some(prefix => name.startsWith(prefix)))) store.clearOutbox(profileId)
          store.forgetProject(cloudProjectId)
        })
      })
    },
  }
}
