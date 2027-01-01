/**
 * The history of the Specs of one project, in its own database.
 *
 * It is written where Specs are written (`changeSpec`) and where cards are (`mutateStore`), which ask everybody who they
 * are: nothing changes a Spec without leaving a line, or without saying that it is nobody's change (a copy that arrives, a
 * number that moves). What a Spec said before its first line is kept too, and so is what it says when it was changed by
 * something that does not write here.
 *
 * What other computers did arrives as documents (`cloud-profiles/runtime/history-files.ts`): their lines are kept beside
 * the ones of this computer, never mixed with them, and are only what those computers say.
 */
import { createHash, randomUUID } from 'crypto'
import { gunzipSync, gzipSync } from 'zlib'
import type { DbInstance } from '../../../db'
import { HISTORY_ID, HISTORY_LIMITS, SPECRAILS, canonical, changedFields, definitionOf, keptEntries, readComputerName, readDefinition, readHistoryEntry, readTime, whatHappened, type ChangeAuthor, type SpecChangeOperation, type SpecDefinition, type SpecHistoryEntry } from '../domain/spec-history'
import type { SpecRecord } from '../domain/spec-record'
import { readSpecRecord } from './spec-record-store'
import { readStore, type Ticket } from './ticket-store'

/** One line, as it is shown. */
export interface HistoryLine extends Omit<SpecHistoryEntry, 'content' | 'from'> {
  /** Null: this computer. The others are what they call themselves. */
  computer: { id: string; name: string } | null
  /** What the Spec said then is kept here, so it can be read and brought back. */
  kept: boolean
  /** It is how the Spec is now. */
  current: boolean
}
export interface HistoryView {
  changes: HistoryLine[]
  total: number
  /** Changes that are not kept any more, there were too many. */
  older: number
  /** The Spec is not as any of them left it: something that writes no history changed it. */
  unexplained: boolean
  /** To go on from the last one. */
  next: string | null
}
export interface HistoryVersion { line: HistoryLine; content: SpecDefinition; /** What it said before that change, when it is known. */ before: SpecDefinition | null }

/** One card as the store has it, before or after a change. `card`: what it says, written down. */
export interface CardMoment { createdAt: string; updatedAt: string; card: string }
/** A card with its Spec. `isWritten`: false while it is only a card, read as if it had one. */
interface SpecMoment { ticket: Ticket; record: SpecRecord; isWritten: boolean }

/** What is called differently on each computer (`SharedNames` of the cloud profiles, for one Spec). */
export interface HistoryNames { sharedOf(repositoryId: string): string; localOf(sharedId: string): string | undefined; /** Something else whenever `text` or `sharedOf` may answer something else. */ standing(spec: number): string; text(spec: number, text: string): string }
/** What one computer tells the others of the history of one Spec. */
export interface HistoryDocument {
  computer: string
  name: string
  /** Lines that it does not keep any more. */
  older: number
  /** What the person had forgotten, on any computer: the lines, and up to when what each computer said. */
  forgotten: string[]
  cleared: Record<string, string>
  /** Its own lines, oldest first (`SpecHistoryEntry[]`): compressed, base64. */
  entries: string
}

interface HistoryRow { id: number; ticket_id: number | null; card_created_at: string | null; uid: string | null; known: string | null; arrived: string | null; forgotten: string; cleared: string; older: number; gone: number; revision: number }
interface ChangeRow { rowid: number; history_id: number; id: string; computer: string; computer_name: string; at: string; actor: string; via: string; op: SpecChangeOperation; changed: string; ref: string | null; from_id: string | null; content: Buffer | null; told: string | null; defines: number; forgotten: number }

const HERE = ''
const A_DAY = 86_400_000
/** Found, not done: two computers may have found the same thing, and one of the others may say what it was. */
const FOUND: ReadonlySet<string> = new Set(['baseline', 'outside'])
const hashOf = (definition: SpecDefinition): string => createHash('sha256').update(canonical(definition)).digest('hex')
/** The mark of a version as every computer reads it. */
export const toldMark = (definition: SpecDefinition): string => hashOf(readDefinition(definition) ?? definition)
const pack = (value: unknown): Buffer => gzipSync(JSON.stringify(value))
const unpack = (packed: Buffer): unknown => JSON.parse(gunzipSync(packed, { maxOutputLength: HISTORY_LIMITS.unpacked }).toString('utf8'))
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const later = (a: string | undefined, b: string): string => a && a > b ? a : b
/** `at`, or just after the other one. A clock that is set back, or that has not moved, does not put a change before the one it was made on. */
const next = (past: string | undefined, at: string): string => past && at <= past ? new Date(Date.parse(past) + 1).toISOString() : at

/** Every text of a definition, and the repositories it names, said in another way. */
function reworded(definition: SpecDefinition, text: (text: string) => string, repository: (id: string) => string): SpecDefinition {
  const all = (value: unknown): unknown => typeof value === 'string' ? text(value) : Array.isArray(value) ? value.map(all) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'id' || key === 'kind' ? item : all(item)])) : value
  return Object.fromEntries(Object.entries(definition).map(([field, value]) => [field, field === 'repositories' ? (value as string[]).map(repository) : all(value)])) as unknown as SpecDefinition
}

export type SpecHistory = ReturnType<typeof createSpecHistory>
export function createSpecHistory({ db, projectHome, ticketStorePath, now = () => new Date() }: { db: DbInstance; projectHome: string; ticketStorePath: () => string; now?: () => Date }) {
  // ── The rows ─────────────────────────────────────────────────────────────────────────────

  const byCard = db.prepare('SELECT * FROM spec_histories WHERE ticket_id = ? AND card_created_at = ? AND gone = 0 ORDER BY id LIMIT 1')
  const byUid = db.prepare('SELECT * FROM spec_histories WHERE uid = ? ORDER BY gone, ticket_id IS NULL, id LIMIT 1')
  const byId = db.prepare('SELECT * FROM spec_histories WHERE id = ?')
  const changesOf = db.prepare('SELECT rowid, * FROM spec_changes WHERE history_id = ? ORDER BY at, id')
  const insertChange = db.prepare(`INSERT OR IGNORE INTO spec_changes (history_id, id, computer, computer_name, at, actor, via, op, changed, ref, from_id, content, told, defines, forgotten)
    VALUES (@history, @id, @computer, @name, @at, @actor, @via, @op, @changed, @ref, @from, @content, @told, @defines, @forgotten)`)

  /** The document made of each history, while neither it nor the names of things change. */
  const made = new Map<number, { mark: string; document: HistoryDocument | null }>()

  const rowOf = (id: number, createdAt: string): HistoryRow | undefined => byCard.get(id, createdAt) as HistoryRow | undefined
  const rows = (row: HistoryRow): ChangeRow[] => changesOf.all(row.id) as ChangeRow[]
  function begin(fields: { ticket?: number; createdAt?: string; uid?: string }): HistoryRow {
    const { lastInsertRowid } = db.prepare('INSERT INTO spec_histories (ticket_id, card_created_at, uid) VALUES (?, ?, ?)').run(fields.ticket ?? null, fields.createdAt ?? null, fields.uid ?? null)
    return byId.get(lastInsertRowid) as HistoryRow
  }
  function write(row: HistoryRow, entry: SpecHistoryEntry, from: { computer?: string; name?: string; told?: string | null } = {}): void {
    insertChange.run({
      history: row.id, id: entry.id, computer: from.computer ?? HERE, name: from.name ?? '', at: entry.at, actor: entry.actor, via: entry.via, op: entry.op, changed: JSON.stringify(entry.changed), ref: entry.ref ?? null, from: entry.from ?? null,
      content: entry.content ? pack(entry.content) : null, told: from.told ?? null, defines: entry.content || entry.forgotten ? 1 : 0, forgotten: entry.forgotten ? 1 : 0,
    })
  }
  const update = (row: HistoryRow, fields: Partial<Omit<HistoryRow, 'id' | 'revision'>>): void => {
    const names = Object.keys(fields)
    db.prepare(`UPDATE spec_histories SET ${names.map(name => `${name} = @${name}, `).join('')}revision = revision + 1 WHERE id = @id`).run({ ...fields, id: row.id })
  }
  const contentOf = (row: ChangeRow | undefined): SpecDefinition | null => { if (!row?.content) return null; try { return readDefinition(unpack(row.content)) } catch { return null } }
  const forgottenOf = (row: HistoryRow): string[] => JSON.parse(row.forgotten) as string[]
  const clearedOf = (row: HistoryRow): Record<string, string> => JSON.parse(row.cleared) as Record<string, string>

  /** The line that left the Spec as it is known to be. */
  function standing(row: HistoryRow, all: ChangeRow[]): ChangeRow | undefined {
    if (row.arrived) { const saying = all.filter(change => change.told === row.arrived); return saying.filter(({ op }) => !FOUND.has(op)).at(-1) ?? saying.at(0) }
    return all.filter(change => change.computer === HERE && change.defines).at(-1)
  }
  /**
   * Another computer left it so, and no line of any of them says who. Where something was forgotten or cleared it may have been
   * that: then nothing is said of it, or what the person wanted gone would be written down again at the next change.
   */
  const isNobodys = (row: HistoryRow, all: ChangeRow[]): boolean => row.arrived !== null && !standing(row, all) && row.cleared === '{}' && !all.some(({ forgotten }) => forgotten)
  /** What its Spec says when it is cleared is as it was left, whoever did: it is not found, and written down, at its next change. */
  function leftAsItIs(row: HistoryRow): Partial<HistoryRow> {
    const spec = row.ticket_id === null ? null : nowOf(row.ticket_id), is = spec?.createdAt === row.card_created_at && spec ? hashOf(spec.definition) : row.known
    return is === row.known ? {} : { known: is, arrived: null }
  }
  function prune(row: HistoryRow): number {
    const own = rows(row).filter(change => change.computer === HERE).map(change => ({ ...change, defines: change.defines === 1 }))
    if (own.length <= HISTORY_LIMITS.entries) return row.older
    const kept = new Set(keptEntries(own, HISTORY_LIMITS.entries).map(({ rowid }) => rowid)), out = own.filter(({ rowid }) => !kept.has(rowid))
    for (const { rowid } of out) db.prepare('DELETE FROM spec_changes WHERE rowid = ?').run(rowid)
    return row.older + out.length
  }

  // ── What changes here ────────────────────────────────────────────────────────────────────

  interface Moment { definition: SpecDefinition; at: string }
  const note = db.transaction((by: ChangeAuthor, card: { id: number; createdAt: string }, before: Moment | null, after: SpecDefinition | null, what: ReturnType<typeof whatHappened>): void => {
    if (before && after && !by.op && !what && hashOf(before.definition) === hashOf(after)) return
    const known = rowOf(card.id, card.createdAt), isNew = !known, row = known ?? begin({ ticket: card.id, createdAt: card.createdAt })
    const was = before && hashOf(before.definition), is = after && hashOf(after), moved = after !== null && (before ? was !== is : row.known !== is)
    const op = by.op ?? what?.op ?? (!after ? 'trashed' : before ? 'edited' : isNew ? 'created' : 'restored')
    const all = isNew ? [] : rows(row)
    // What was cleared goes up to a moment: whatever comes after it is later.
    const past = later(clearedOf(row)[HERE], all.filter(change => change.computer === HERE).at(-1)?.at ?? '')
    let last = standing(row, all), at = next(past, now().toISOString())
    // What nobody said is told apart: it is of whoever did it, and not of who changes the Spec now.
    if (before && (isNew || row.known !== was || (moved && isNobodys(row, all)))) {
      const begins = !all.length && row.cleared === '{}'
      const found: SpecHistoryEntry = { id: randomUUID(), at: next(past, before.at < at ? before.at : at), actor: 'unknown', via: 'outside', op: begins ? 'baseline' : 'outside', changed: begins ? [] : changedFields(contentOf(last), before.definition), ...(last ? { from: last.id } : {}), content: before.definition }
      write(row, found, { told: row.known === was ? row.arrived : null })
      last = { id: found.id } as ChangeRow
      at = next(found.at, at)
    }
    write(row, {
      id: randomUUID(), at, actor: by.actor, via: by.via, op, changed: what?.changed ?? (moved && before ? changedFields(before.definition, after) : []),
      ...(by.ref ?? what?.ref ? { ref: by.ref ?? what?.ref } : {}), ...(moved && last ? { from: last.id } : {}), ...(moved ? { content: after! } : {}),
    })
    update(row, { older: prune(row), ...(after ? { known: is, arrived: moved ? null : row.arrived } : {}) })
  })

  const recordAt = (id: number): SpecRecord | undefined => readSpecRecord(projectHome, id)
  /** What the Spec says now, or null when there is none. */
  function nowOf(id: number): { definition: SpecDefinition; createdAt: string } | null {
    const ticket = readStore(ticketStorePath()).tickets[String(id)]
    return ticket ? { definition: definitionOf(ticket, recordAt(id)), createdAt: ticket.created_at } : null
  }

  return {
    /** Cards were written by themselves: made, edited, moved to the trash or out of it. */
    cards(by: ChangeAuthor, before: ReadonlyMap<string, CardMoment>, after: ReadonlyMap<string, CardMoment>): void {
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        const was = before.get(id), is = after.get(id)
        if (was?.card === is?.card && was?.createdAt === is?.createdAt) continue
        const { createdAt } = is ?? was!, record = recordAt(Number(id)), says = ({ card }: CardMoment): SpecDefinition => definitionOf(JSON.parse(card) as object, record)
        // Another card under the same number is another history: nothing says how one became the other.
        note(by, { id: Number(id), createdAt }, was?.createdAt === createdAt ? { definition: says(was), at: readTime(was.updatedAt) ?? createdAt } : null, is ? says(is) : null, null)
      }
    },
    /** A Spec was changed, and its card with it. `before`: null for a new one. */
    spec(by: ChangeAuthor, before: SpecMoment | null, after: Omit<SpecMoment, 'isWritten'>): void {
      const { id, created_at: createdAt } = after.ticket
      note(by, { id, createdAt }, before && { definition: definitionOf(before.ticket, before.isWritten ? before.record : undefined), at: readTime(before.isWritten ? before.record.updatedAt : before.ticket.updated_at) ?? createdAt },
        definitionOf(after.ticket, after.record), before && whatHappened(before.record, after.record))
    },

    // ── What arrives, moves and goes ───────────────────────────────────────────────────────

    /** The person chose between what two computers had written. `before`: null when it had been deleted here, and they have it back. */
    chosen(by: ChangeAuthor, card: { id: number; createdAt: string }, before: Moment | null, after: SpecDefinition): void { note(before ? by : { ...by, op: 'restored' }, card, before, after, null) },
    /**
     * This computer has a version that another one wrote: nobody changed anything here. `told`: the version as it came, and `here`, as
     * this computer says it; `wasTold` and `was`, the one before. `merged`: it is not what the other one had, but what comes out of both;
     * unless that is what was here, it is a change of its own.
     */
    arrived(card: { id: number; createdAt: string; uid: string }, { told, here, was, wasTold, merged }: { told: SpecDefinition; here: SpecDefinition; was?: Moment; wasTold?: SpecDefinition; merged: boolean }): void {
      db.transaction(() => {
        const known = rowOf(card.id, card.createdAt), is = hashOf(here), before = was && hashOf(was.definition)
        // The same, though this computer may have another name now for something in it.
        if (wasTold && toldMark(wasTold) === toldMark(told)) {
          if (known && known.known === before && before !== is) update(known, { known: is })
          if (known && card.uid) link(known, card.uid)
          return
        }
        if (merged && was && before !== is) { note({ ...SPECRAILS, via: 'merge', op: 'merged' }, card, was, here, null); return }
        const mine = known ?? begin({ ticket: card.id, createdAt: card.createdAt })
        if (card.uid) link(mine, card.uid)
        const row = byId.get(mine.id) as HistoryRow
        // What this computer said itself and comes back is still its own.
        const arrived = row.known === is && row.arrived === null ? null : toldMark(told)
        if (row.known !== is || row.arrived !== arrived) update(row, { known: is, arrived })
      })()
    },
    /** For good: nothing of it stays here, and the others are told when its name in the cloud is known. */
    removed(id: number, createdAt: string): void {
      db.transaction(() => {
        const row = rowOf(id, createdAt)
        if (!row) return
        db.prepare('DELETE FROM spec_changes WHERE history_id = ?').run(row.id)
        if (row.uid) update(row, { gone: 1, known: null, arrived: null })
        else db.prepare('DELETE FROM spec_histories WHERE id = ?').run(row.id)
      })()
    },

    // ── What is shown ──────────────────────────────────────────────────────────────────────

    now: nowOf,
    view(id: number, { limit = 50, after }: { limit?: number; after?: string } = {}): HistoryView | null {
      const spec = nowOf(id)
      if (!spec) return null
      const row = rowOf(id, spec.createdAt)
      if (!row) return { changes: [], total: 0, older: 0, unexplained: false, next: null }
      const all = rows(row), last = standing(row, all), isKnown = row.known === hashOf(spec.definition)
      const lines = shown(all).reverse(), from = after === undefined ? 0 : lines.findIndex(change => change.id === after) + 1
      const page = lines.slice(from, from + limit)
      return {
        changes: page.map(change => lineOf(change, isKnown && change.id === last?.id)), total: lines.length, older: row.older,
        // Where nothing was ever written there is nothing to explain.
        unexplained: !isKnown || (all.length > 0 && isNobodys(row, all)), next: from + limit < lines.length ? page.at(-1)?.id ?? null : null,
      }
    },
    version(id: number, change: string): HistoryVersion | null {
      const spec = nowOf(id), row = spec && rowOf(id, spec.createdAt)
      if (!spec || !row) return null
      const all = rows(row), found = shown(all).find(entry => entry.id === change), content = contentOf(found)
      if (!found || !content) return null
      return { line: lineOf(found, row.known === hashOf(spec.definition) && standing(row, all)?.id === change), content, before: contentOf(all.find(entry => entry.id === found.from_id)) }
    },
    /** What a version said is forgotten, here and on the computers that hear of it; that there was a change stays. False: there is no such line. */
    forget(id: number, change: string): boolean {
      const spec = nowOf(id), row = spec && rowOf(id, spec.createdAt)
      if (!row || !shown(rows(row)).some(entry => entry.id === change && entry.defines)) return false
      db.transaction(() => { update(row, { forgotten: JSON.stringify(union(forgottenOf(row), forgetAll(row, [change]))) }) })()
      return true
    },
    /** All of it goes, here and on the computers that hear of it. The line that stays says that it was cleared, by whom and when. */
    clear(id: number, by: ChangeAuthor): boolean {
      const spec = nowOf(id), row = spec && rowOf(id, spec.createdAt)
      if (!row) return false
      db.transaction(() => {
        const cleared = clearedOf(row)
        for (const { computer, at } of rows(row)) cleared[computer] = later(cleared[computer], at)
        db.prepare('DELETE FROM spec_changes WHERE history_id = ?').run(row.id)
        write(row, { id: randomUUID(), at: next(cleared[HERE], now().toISOString()), actor: by.actor, via: by.via, op: 'cleared', changed: [] })
        update(row, { cleared: JSON.stringify(cleared), older: 0, ...leftAsItIs(row) })
      })()
      return true
    },

    // ── What travels ───────────────────────────────────────────────────────────────────────

    /** Changes whenever what is told may have. */
    mark(): string { return JSON.stringify(db.prepare('SELECT COUNT(*) AS count, MAX(id) AS last, SUM(revision) AS changes FROM spec_histories').get()) },
    /**
     * What this computer tells the others, by `<uid>/<computer>`. `specs`: the ones that have a name in the cloud. `there`: what the
     * cloud has under one of them, of any computer. Null: its Spec was deleted for good, so nobody's history of it stays.
     */
    documents(me: { key: string; name: string }, names: HistoryNames, specs: ReadonlyArray<{ id: number; createdAt: string; uid: string }>, there: (uid: string) => string[]): Map<string, HistoryDocument | null> {
      const told = new Map<string, HistoryDocument | null>(), apart = new Map((db.prepare('SELECT * FROM spec_histories WHERE ticket_id IS NULL OR gone = 1').all() as HistoryRow[]).map(row => [row.uid!, row]))
      for (const spec of apart.size ? specs.filter(({ uid }) => apart.has(uid)) : []) db.transaction(() => {
        const row = rowOf(spec.id, spec.createdAt), waiting = apart.get(spec.uid)!, here = nowOf(spec.id)
        if (row) { link(row, spec.uid); return }
        if (waiting.gone) return
        // Nothing of it was written here until now: what it says is explained by what arrived, or by nobody. One in the trash says nothing, and takes it along if it is deleted.
        update(waiting, { ticket_id: spec.id, card_created_at: spec.createdAt, ...(here ? { known: hashOf(here.definition), arrived: toldMark(leaving(spec.id, here.definition, names)) } : {}) })
      })()
      // A deleted one is remembered, for what a computer that was away tells of it later.
      for (const { uid } of db.prepare('SELECT uid FROM spec_histories WHERE gone = 1').all() as Array<{ uid: string }>) for (const name of there(uid)) told.set(name, null)
      for (const spec of specs) {
        const row = rowOf(spec.id, spec.createdAt)
        if (!row) continue
        if (row.uid !== spec.uid) db.transaction(() => link(row, spec.uid))()
        const document = documentOf(byId.get(row.id) as HistoryRow, me, names)
        if (document) told.set(`${spec.uid}/${me.key}`, document)
      }
      return told
    },
    /** What a computer tells arrives. It says of itself, and of nobody else, what it did; and what the person had forgotten there. The Spec it is about, if it is here. */
    take(place: { uid: string; computer: string }, me: string | null, content: unknown, names: HistoryNames): number | null {
      const said = readHistoryDocument(content)
      if (!said || said.computer !== place.computer) return null
      return db.transaction((): number | null => {
        const row = (byUid.get(place.uid) as HistoryRow | undefined) ?? begin({ uid: place.uid })
        if (row.gone) return null
        const isOurs = place.computer === me, computer = isOurs ? HERE : place.computer
        const cleared = clearedOf(row), forgotten = union(union(forgottenOf(row), forgetAll(row, said.forgotten)), said.forgotten), soon = new Date(now().getTime() + A_DAY).toISOString(), here = rows(row)
        for (const [other, at] of Object.entries(said.cleared)) {
          const whose = other === me ? HERE : other
          // Never what is still to come: up to about now, or to the last thing that a computer with its clock ahead had said.
          if (at <= later(here.filter(({ computer }) => computer === whose).at(-1)?.at, soon)) cleared[whose] = later(cleared[whose], at)
        }
        if (!isOurs) db.prepare('DELETE FROM spec_changes WHERE history_id = ? AND computer = ?').run(row.id, computer)
        const isForgotten = new Set(forgotten)
        for (const entry of said.entries) {
          if (cleared[computer] && entry.at <= cleared[computer]) continue
          const mark = entry.content ? toldMark(entry.content) : null
          const kept = isForgotten.has(entry.id) && (entry.content || entry.forgotten) ? { ...entry, content: undefined, forgotten: true as const } : entry
          write(row, { ...kept, ...(kept.content ? { content: reworded(kept.content, text => text, id => names.localOf(id) ?? id) } : {}) }, { computer, name: isOurs ? '' : said.name, told: mark })
        }
        dropCleared(row, cleared)
        update(row, { forgotten: JSON.stringify(forgotten), cleared: JSON.stringify(cleared), older: isOurs ? Math.max(row.older, said.older) : row.older, ...(JSON.stringify(cleared) === row.cleared ? {} : leftAsItIs(row)) })
        return row.ticket_id
      })()
    },
  }

  // ── Between them ─────────────────────────────────────────────────────────────────────────

  function union(known: string[], more: string[]): string[] { return [...new Set([...known, ...more])].slice(-HISTORY_LIMITS.forgotten) }
  /** Those lines and every other one that says the same: a version may have been found by two computers, or come back later. Their ids. */
  function forgetAll(row: HistoryRow, changes: readonly string[]): string[] {
    const all = changes.length ? rows(row) : [], named = all.filter(({ id, content }) => content && changes.includes(id))
    if (!named.length) return []
    const markOf = (change: ChangeRow): string | null => { const content = contentOf(change); return content && hashOf(content) }
    const marks = new Set(named.flatMap(change => [change.told, markOf(change)]).filter(mark => mark !== null))
    const out = all.filter(change => change.content && (changes.includes(change.id) || marks.has(change.told ?? '') || marks.has(markOf(change) ?? '')))
    for (const { rowid } of out) db.prepare('UPDATE spec_changes SET content = NULL, told = NULL, forgotten = 1 WHERE rowid = ?').run(rowid)
    return out.map(({ id }) => id)
  }
  function dropCleared(row: HistoryRow, cleared: Record<string, string>): void {
    for (const [computer, at] of Object.entries(cleared)) db.prepare('DELETE FROM spec_changes WHERE history_id = ? AND computer = ? AND at <= ?').run(row.id, computer, at)
  }
  /**
   * The history of this card is the one the cloud has under that name: what had arrived of it before the card is joined to it. It may have been
   * deleted here, and be here again because another computer had changed it meanwhile, with the same name or a new one: what the person had
   * erased of it stays so.
   */
  function link(row: HistoryRow, uid: string): void {
    const was = row, others = db.prepare('SELECT * FROM spec_histories WHERE id <> ? AND (gone = 1 OR ticket_id IS NULL) AND (uid = ? OR (ticket_id = ? AND card_created_at = ?))').all(row.id, uid, row.ticket_id, row.card_created_at) as HistoryRow[]
    for (const other of others) {
      const cleared = clearedOf(row)
      for (const [computer, at] of Object.entries(clearedOf(other))) cleared[computer] = later(cleared[computer], at)
      const forgotten = union(union(forgottenOf(row), forgottenOf(other)), forgetAll(row, forgottenOf(other)))
      // Under another name it is still deleted, for what a computer that was away tells of it later.
      if (other.uid === uid) {
        db.prepare('UPDATE OR IGNORE spec_changes SET history_id = ? WHERE history_id = ?').run(row.id, other.id)
        db.prepare('DELETE FROM spec_changes WHERE history_id = ?').run(other.id)
        db.prepare('DELETE FROM spec_histories WHERE id = ?').run(other.id)
      }
      forgetAll(row, forgotten)
      dropCleared(row, cleared)
      row = { ...row, forgotten: JSON.stringify(forgotten), cleared: JSON.stringify(cleared) }
    }
    if (row.uid !== uid || row.forgotten !== was.forgotten || row.cleared !== was.cleared || others.some(other => other.uid === uid)) update(row, { uid, forgotten: row.forgotten, cleared: row.cleared, ...(row.cleared === was.cleared ? {} : leftAsItIs(row)) })
  }
  /** Found here, and somebody says what it was: only theirs is shown. */
  function shown(all: ChangeRow[]): ChangeRow[] {
    return all.filter((change, at) => !FOUND.has(change.op) || !change.told || !all.some((other, place) => other.id !== change.id && other.told === change.told && (!FOUND.has(other.op) || place < at)))
  }
  function lineOf(change: ChangeRow, current: boolean): HistoryLine {
    return {
      id: change.id, at: change.at, actor: change.actor as HistoryLine['actor'], via: change.via as HistoryLine['via'], op: change.op, changed: JSON.parse(change.changed) as string[],
      ...(change.ref ? { ref: change.ref } : {}), ...(change.forgotten ? { forgotten: true as const } : {}),
      computer: change.computer === HERE ? null : { id: change.computer, name: change.computer_name }, kept: change.content !== null, current,
    }
  }

  function leaving(spec: number, content: SpecDefinition, names: HistoryNames): SpecDefinition { return reworded(content, text => names.text(spec, text), names.sharedOf) }
  function documentOf(row: HistoryRow, me: { key: string; name: string }, names: HistoryNames): HistoryDocument | null {
    const mark = JSON.stringify([row.revision, row.uid, me, names.standing(row.ticket_id!)]), known = made.get(row.id)
    if (known?.mark === mark) return known.document
    const own = rows(row).filter(change => change.computer === HERE), told = new Map<string, SpecDefinition>()
    for (const change of own) {
      const content = contentOf(change)
      if (!content) continue
      const said = leaving(row.ticket_id!, content, names), saidMark = toldMark(said)
      told.set(change.id, said)
      if (change.told !== saidMark) db.prepare('UPDATE spec_changes SET told = ? WHERE rowid = ?').run(saidMark, change.rowid)
    }
    const all = rows(row), visible = new Set(shown(all).map(({ id }) => id))
    // What was found here and another computer explains is not told, and what came after it came after what that one says.
    const explained = new Map(all.filter(({ id }) => !visible.has(id)).map(({ id, told: mark }) => [id, all.find(other => visible.has(other.id) && other.told === mark)?.id ?? id]))
    const mine = own.filter(({ id }) => visible.has(id)).map(change => ({ ...change, from_id: explained.get(change.from_id ?? '') ?? change.from_id }))
    const cleared = Object.fromEntries(Object.entries(clearedOf(row)).map(([computer, at]) => [computer || me.key, at])), forgotten = forgottenOf(row)
    const document = mine.length || forgotten.length || Object.keys(cleared).length ? { computer: me.key, name: readComputerName(me.name), older: row.older, forgotten, cleared, entries: packed(mine, told, names, row.ticket_id!) } : null
    made.set(row.id, { mark, document })
    return document
  }
  /** Every line goes; of what they said, as much as fits: how it began, how it was saved, how it is, and then the newest. */
  function packed(own: ChangeRow[], told: ReadonlyMap<string, SpecDefinition>, names: HistoryNames, spec: number): string {
    const line = (change: ChangeRow, content?: SpecDefinition): SpecHistoryEntry => ({
      id: change.id, at: change.at, actor: change.actor as SpecHistoryEntry['actor'], via: change.via as SpecHistoryEntry['via'], op: change.op, changed: JSON.parse(change.changed) as string[],
      ...(change.ref ? { ref: names.text(spec, change.ref) } : {}), ...(change.from_id ? { from: change.from_id } : {}), ...(change.forgotten ? { forgotten: true as const } : content ? { content } : {}),
    })
    const heavy = own.filter(({ id }) => told.has(id)), always = [heavy.at(-1), heavy.filter(({ op }) => op === 'saved').at(-1), heavy[0]]
    const travels = new Set<string>()
    let size = pack(own.map(change => line(change))).length
    for (const change of [...always, ...heavy.reverse()]) {
      const weight = change && !travels.has(change.id) ? pack(told.get(change.id)).length : 0
      if (change && size + weight <= HISTORY_LIMITS.packed) { travels.add(change.id); size += weight }
    }
    return pack(own.map(change => line(change, travels.has(change.id) ? told.get(change.id) : undefined))).toString('base64')
  }
}

/** The number of a Spec changed: its history goes with it. Inside whatever changes the rest of the database. */
/** The last time that a Spec was started on this computer, and who asked for it. Ready to be asked many times. */
export function lastStartedOf(db: DbInstance): (spec: number) => { at: string; by?: string; isByHand?: true } | undefined {
  const last = db.prepare("SELECT c.at, c.actor, c.via, c.ref FROM spec_changes c JOIN spec_histories h ON h.id = c.history_id WHERE h.ticket_id = ? AND h.gone = 0 AND c.computer = '' AND c.op = 'started' ORDER BY c.at DESC, c.rowid DESC LIMIT 1")
  return spec => {
    const row = last.get(spec) as { at: string; actor: string; via: string; ref: string | null } | undefined
    return row && { at: row.at, ...(row.via === 'schedule' && row.ref ? { by: row.ref } : row.actor === 'person' ? { isByHand: true as const } : {}) }
  }
}
/** The last time that what a Spec asks for changed, whoever did it and wherever. */
export function lastEditedOf(db: DbInstance): (spec: number) => string | undefined {
  const last = db.prepare("SELECT MAX(c.at) AS at FROM spec_changes c JOIN spec_histories h ON h.id = c.history_id WHERE h.ticket_id = ? AND h.gone = 0 AND c.defines = 1 AND c.op IN ('edited', 'amended', 'merged', 'outside')")
  return spec => (last.get(spec) as { at: string | null }).at ?? undefined
}

export function moveSpecHistory(db: DbInstance, from: number, to: number): void {
  db.prepare('UPDATE spec_histories SET ticket_id = ?, revision = revision + 1 WHERE ticket_id = ? AND gone = 0').run(to, from)
}

/** Two that tell the same: how it was compressed, and how the computer is called, are nothing to tell again. */
export function tellsTheSame(some: unknown, other: unknown): boolean {
  // Nearly always they are the same to the letter, and there is one of these for every Spec: then neither is opened.
  if (canonical(some) === canonical(other)) return true
  const [a, b] = [some, other].map(readHistoryDocument), said = ({ older, forgotten, cleared, entries }: NonNullable<typeof a>): string => canonical([older, [...forgotten].sort(), cleared, entries])
  return !!a && !!b && a.computer === b.computer && said(a) === said(b)
}

/** What another computer tells, as far as it has the shape of it. Null: it is not a history. */
export function readHistoryDocument(content: unknown): Omit<HistoryDocument, 'entries'> & { entries: SpecHistoryEntry[] } | null {
  if (!isObject(content) || typeof content.computer !== 'string' || typeof content.entries !== 'string' || content.entries.length > HISTORY_LIMITS.packed * 4) return null
  let entries: unknown
  try { entries = unpack(Buffer.from(content.entries, 'base64')) } catch { return null }
  if (!Array.isArray(entries) || entries.length > HISTORY_LIMITS.entries * 5) return null
  const cleared = isObject(content.cleared) ? Object.entries(content.cleared).slice(0, HISTORY_LIMITS.computers) : []
  return {
    computer: content.computer, name: readComputerName(content.name), older: Number.isSafeInteger(content.older) && (content.older as number) > 0 ? content.older as number : 0,
    forgotten: (Array.isArray(content.forgotten) ? content.forgotten.slice(-HISTORY_LIMITS.forgotten) : []).filter((id): id is string => typeof id === 'string' && HISTORY_ID.test(id)),
    cleared: Object.fromEntries(cleared.flatMap(([computer, at]) => { const time = readTime(at); return HISTORY_ID.test(computer) && time ? [[computer, time]] : [] })),
    entries: entries.flatMap(entry => readHistoryEntry(entry) ?? []),
  }
}
