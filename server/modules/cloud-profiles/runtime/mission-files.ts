/**
 * The missions of a shared project as documents, and back (`DocumentSource` in `ports.ts`).
 *
 * They stay in the tables of every other mission, with the same ids on every computer: what arrives is a mission like any
 * other, and what makes it of another computer is its `home_computer`. What never travels (sessions, turns, sub-agents, the
 * files themselves) is not in a document, and what arrives keeps it as it was.
 *
 * Nothing said is lost: a message that the cloud has and this computer has not is put back, and one that is only here goes
 * up. Only what the app writes itself (`system`) can be taken back. A mission is deleted when somebody deleted it, never
 * because its row is missing.
 *
 * It is asked every few seconds: a mission is only read again when something of it, or of what the cloud has of it, changed.
 */
import path from 'path'
import { createHash } from 'crypto'
import type { DbInstance } from '../../../db'
import { archiveAgentConversation, softDeleteAgentConversation } from '../../agents/runtime/agent-store'
import { setMissionHome } from '../../agents/runtime/mission-home'
import { MISSION_PLAN_KIND, forgetMissionPlan } from '../../missions/runtime/mission-plan'
import { documentName, type Json, type JsonObject, type LocalName, type MissionAsk, type MissionDocument, type MissionMessage, type MissionUsage } from '../domain/contract'
import { sameContent } from '../domain/merge'
import type { DocumentSource, ProjectComputers, SharedNames } from '../ports'
import { isObject } from './kept-values'
import { lastActivity } from './mission-space'
import { eachText } from './portable'

export interface MissionFilesDeps {
  /** The app's own database. */
  db: DbInstance
  projectId: string
  computers: ProjectComputers
  names: SharedNames
  /** Since when its agent is working here (ISO), or null. */
  working(conversationId: string): string | null
  /** This computer is building a Spec in it. */
  building(conversationId: string): boolean
  /** The cards that wait for the person in it, made only of its messages and of what was decided of them. */
  asks?(conversationId: string): MissionAsk[]
  /** What a file attached here is called. Null when it is not there any more. */
  fileName(conversationId: string, attachmentId: string): string | null
  broadcast(message: { type: 'agent_conversation_created' | 'agent_conversation_changed'; conversationId: string }): void
  /** What came has moved a mission from here to another computer. */
  lost(conversationId: string, computerId: string): void
  /** What came says that this computer has a mission that another one had. */
  taken(conversationId: string): void
  /** What came has messages that another computer had said in a mission that is already here. Said once of each, however it changes later. */
  late(conversationId: string, messageIds: string[]): void
  now?: () => number
}

/** While its agent works, what it says goes up this often at most. That it starts and that it ends go at once. */
const WORKING_EVERY_MS = 60_000
/** Whoever hears of a new mission reads the whole list again: when many enter together, only of the newest is told. */
const TOLD_ONE_BY_ONE = 5
/**
 * What its rows cannot say of a mission that is not in a project any more. `<mission>`: it was deleted for good before the
 * cloud knew that it had been deleted, so its missing row is not a loss. `<project>/<mission>`: it was the cloud that put
 * it in another one, so it is not for this computer to say that it left.
 */
const GONE_KEY = 'cloud_missions_gone'
/** The row that marks where a session was continued in another one, and what it says of them. */
const HANDOFF = 'session-handoff', HANDOFF_STAYS = ['fromSession', 'toSession', 'providerSession', 'dedupeKey']

const DOCUMENT_KEYS = ['title', 'provider', 'model', 'effort', 'createdAt', 'origin', 'originClient', 'archivedAt', 'favoritedAt', 'home', 'workingSince', 'asks', 'usage', 'messages']
const MESSAGE_KEYS = ['id', 'role', 'content', 'at', 'delivery', 'turnOrigin', 'surface', 'byOrder', 'intent', 'refs', 'files']

interface Row { id: string; title: string | null; provider: string; model: string | null; effort: string | null; origin: string | null; client: string | null; archived: string | null; favorited: string | null; deleted: string | null; project: string | null; home: string | null; since: string | null; created: string; updated: string }
/** `files`: null for what was written here. `delivery`: what the app says of it, `kept` only what its own row does. */
interface Said { id: string; role: string; content: string; at: string; attachments: string | null; refs: string | null; intent: string | null; origin: string | null; surface: string | null; by: string | null; files: string | null; kept: string | null; delivery: string | null }

const without = (value: JsonObject, keys: readonly string[]): JsonObject => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))
const parsed = (text: string | null): Json => { try { return text ? JSON.parse(text) as Json : null } catch { return null } }
const listOf = (text: string | null): Json[] => { const value = parsed(text); return Array.isArray(value) ? value : value === null ? [] : [value] }
const isAbsolute = (value: Json): boolean => typeof value === 'string' && (path.posix.isAbsolute(value) || path.win32.isAbsolute(value))
/** The ids of the app. Any other would be a name that nobody understands. */
const ID = /^[0-9a-f-]{36}$/
const idOf = (local: LocalName): string => local.slice('mission/'.length)
const nameOf = (id: string): LocalName => `mission/${id}`

const goneOf = (db: DbInstance): string[] => listOf((db.prepare('SELECT value FROM desktop_settings WHERE key = ?').get(GONE_KEY) as { value: string } | undefined)?.value ?? null) as string[]
const saveGone = (db: DbInstance, ids: readonly string[]): void => { db.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(GONE_KEY, JSON.stringify(ids)) }
const noteGone = (db: DbInstance, entry: string): void => saveGone(db, [...new Set([...goneOf(db), entry])])
/** It was deleted for good here. If the cloud still has it, or is about to, that it was a deletion is written down until it knows. */
export function missionDeletedForGood(db: DbInstance, conversationId: string): void {
  // Where this was never on there is nothing to look at.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cloud_documents'").get()) return
  const isThere = db.prepare("SELECT 1 FROM cloud_documents WHERE name LIKE ? AND content <> 'null' UNION ALL SELECT 1 FROM cloud_outbox WHERE instr(batch, ?) > 0 LIMIT 1").get(documentName('%', nameOf(conversationId)), `/${conversationId}"`)
  if (isThere) noteGone(db, conversationId)
}

export function createMissionFiles(deps: MissionFilesDeps): DocumentSource {
  const { db, projectId, computers, names, working } = deps
  /** The same, as the others are told it. */
  const toldWorking = (id: string): string | null => computers.isLeaving?.() ? null : working(id)
  const now = deps.now ?? Date.now
  const ROW = 'id, title, provider, model, reasoning_effort AS effort, origin, origin_client AS client, archived_at AS archived, favorited_at AS favorited, deleted_at AS deleted, pinned_project_id AS project, home_computer AS home, home_working_since AS since, created_at AS created, updated_at AS updated'
  const oneRow = db.prepare(`SELECT ${ROW} FROM agent_conversations WHERE id = ?`), projectRows = db.prepare(`SELECT ${ROW} FROM agent_conversations WHERE pinned_project_id = ? ORDER BY updated_at DESC, id`)
  const said = db.prepare(`SELECT m.id, m.role, m.content, m.created_at AS at, m.attachment_ids AS attachments, m.context_refs AS refs, m.intent, m.turn_origin AS origin, m.surface, m.by_order AS by, m.remote_files AS files, m.source_delivery_status AS kept, COALESCE(i.status, m.source_delivery_status) AS delivery
    FROM agent_messages m LEFT JOIN agent_inputs i ON i.message_id = m.id AND i.status <> 'pending' WHERE m.conversation_id = ? ORDER BY m.created_at, m.rowid`)
  // As the supervisor counts them (`railTotals` in `server/index.ts`): the turns and the time are of its agent, the spend is all there is.
  const used = db.prepare("SELECT COUNT(*) AS runs, COALESCE(SUM(surface IN ('agent-chat', 'flow')), 0) AS turns, COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN duration_ms END), 0) AS worked, SUM(total_cost_usd) AS spent FROM agent_invocations WHERE conversation_id = ? AND finished_at IS NOT NULL")
  const rowOf = (id: string): Row | undefined => oneRow.get(id) as Row | undefined
  const saidIn = (id: string): Said[] => said.all(id) as Said[]
  const isElsewhere = ({ home }: Row): boolean => !!home && !computers.isHere(home)

  // ── What changed ─────────────────────────────────────────────────────────────────────────

  // It starts from the missions of the project (`CROSS JOIN`): left to choose, SQLite reads every message of the app once for each project.
  const MINE = 'WITH mine AS MATERIALIZED (SELECT id FROM agent_conversations WHERE pinned_project_id = ?)'
  const changes = db.prepare('SELECT total_changes() AS made'), counted = [
    // The length of a text is in the header of its row: the text is not read.
    `${MINE} SELECT m.conversation_id AS id, COUNT(*), MAX(m.rowid), SUM(octet_length(m.content)), SUM(octet_length(m.intent)) FROM mine CROSS JOIN agent_messages m ON m.conversation_id = mine.id GROUP BY m.conversation_id`,
    `${MINE} SELECT i.conversation_id AS id, SUM(i.status = 'interrupted'), SUM(i.status = 'cancelled') FROM mine CROSS JOIN agent_inputs i ON i.conversation_id = mine.id WHERE i.message_id IS NOT NULL GROUP BY i.conversation_id`,
    `${MINE} SELECT v.conversation_id AS id, COUNT(*), SUM(v.duration_ms), SUM(v.total_cost_usd) FROM mine CROSS JOIN agent_invocations v ON v.conversation_id = mine.id WHERE v.finished_at IS NOT NULL GROUP BY v.conversation_id`,
    // What is changed where it stands, and may be as long as before: the rows of the app, and what a message names.
    `${MINE} SELECT m.conversation_id AS id, CASE WHEN m.role = 'system' THEN m.content END, m.context_refs FROM mine CROSS JOIN agent_messages m ON m.conversation_id = mine.id WHERE m.role = 'system' OR m.context_refs IS NOT NULL ORDER BY m.conversation_id, m.rowid`,
  ].map(sql => db.prepare(sql).raw())
  let counts: { made: string; versions: Map<string, string> } | undefined
  /** By mission of the project, deleted ones too, all that its document is made of, in a short text. Nothing is asked twice while nobody writes in the database. */
  function versions(): Map<string, string> {
    const made = `${(changes.get() as { made: number }).made}:${db.pragma('data_version', { simple: true }) as number}`
    if (counts?.made === made) return counts.versions
    const all = new Map((projectRows.all(projectId) as Row[]).filter(({ id }) => ID.test(id)).map(row => [row.id, createHash('sha1').update(JSON.stringify(row))]))
    for (const query of counted) for (const [id, ...values] of query.iterate(projectId) as Iterable<[string, ...unknown[]]>) all.get(id)?.update(JSON.stringify(values))
    counts = { made, versions: new Map([...all].map(([id, hash]) => [id, hash.digest('hex')])) }
    return counts.versions
  }

  // ── A mission on its way out ─────────────────────────────────────────────────────────────

  /** The name of the folder is not the same there, nor is the id of the project: it is left out, and put back when it enters. What is of another project is only what it was called. */
  function leavingRef(ref: Json): Json[] {
    if (!isObject(ref)) return []
    const { scope, metadata, detail: _shown, ...rest } = ref, { kind, label, token } = rest, id = String(rest.id ?? ''), own = kind === 'project' || kind === 'alias'
    if ((isObject(scope) && scope.projectId && scope.projectId !== projectId) || (own && !id.includes(projectId)) || isAbsolute(id)) return [{ kind, id: label, label, token } as JsonObject]
    const more = isObject(metadata) ? Object.fromEntries(Object.entries(metadata).filter(([key, value]) => !isAbsolute(value) && !(own && (key === 'path' || key === 'slug')))) : {}
    return [{
      ...rest, id: own ? id.replace(projectId, '') : id,
      ...(isObject(scope) ? { scope: { ...without(scope, scope.projectId ? ['projectId'] : []), ...(typeof scope.repositoryId === 'string' ? { repositoryId: names.sharedOf(scope.repositoryId) } : {}) } } : {}),
      ...(Object.keys(more).length ? { metadata: more } : {}),
    }]
  }
  function enteringRef(ref: Json): Json {
    if (!isObject(ref)) return ref
    const { scope } = ref
    return {
      ...ref, ...((ref.kind === 'project' && ref.id === '') || (ref.kind === 'alias' && ref.id === 'current:') ? { id: `${ref.id}${projectId}` } : {}),
      ...(isObject(scope) ? { scope: { ...(Object.hasOwn(scope, 'projectId') ? {} : { projectId }), ...scope, ...(typeof scope.repositoryId === 'string' ? { repositoryId: names.localOf(scope.repositoryId) ?? scope.repositoryId } : {}) } } : {}),
    }
  }
  /** Everything else goes as it was said: a text is not a path, and changing what is in it could not be undone on the other side. */
  function leavingText({ role, content }: Pick<Said, 'role' | 'content'>): string {
    if (role !== 'system' || !content.includes(`"${HANDOFF}"`)) return content
    const row = parsed(content)
    return isObject(row) && row.kind === HANDOFF ? JSON.stringify(without(row, HANDOFF_STAYS)) : content
  }
  const leavingIntent = (intent: string | null): Json[] => eachText(listOf(intent), text => names.portable(text)) as Json[]
  const leavingRefs = (refs: string | null): Json[] => listOf(refs).flatMap(leavingRef)
  const leavingDelivery = ({ delivery }: Said): MissionMessage['delivery'] => delivery === 'interrupted' || delivery === 'cancelled' ? delivery : undefined
  function filesOf(id: string, message: Said, told: MissionMessage | undefined): string[] {
    if (message.files !== null) return listOf(message.files) as string[]
    // A file that was deleted here since then still was in it.
    return told?.files ?? (listOf(message.attachments) as string[]).flatMap(attachment => { try { return deps.fileName(id, attachment) ?? [] } catch { return [] } })
  }
  function leavingMessage(id: string, message: Said, told: MissionMessage | undefined): MissionMessage {
    const { role, at, origin, surface, by } = message, delivery = leavingDelivery(message), intent = leavingIntent(message.intent), refs = leavingRefs(message.refs), files = filesOf(id, message, told)
    return {
      // What a newer Specrails added is not lost by passing through here.
      ...(told ? without(told as unknown as JsonObject, MESSAGE_KEYS) : {}),
      id: message.id, role: role as MissionMessage['role'], content: leavingText(message), at,
      ...(delivery ? { delivery } : {}), ...(origin ? { turnOrigin: origin as MissionMessage['turnOrigin'] } : {}), ...(surface === 'mcp' ? { surface } : {}), ...(by ? { byOrder: by } : {}),
      ...(intent.length ? { intent } : {}), ...(refs.length ? { refs } : {}), ...(files.length ? { files } : {}),
    }
  }
  function usedHere(id: string): MissionUsage | undefined {
    const { runs, turns, worked, spent } = used.get(id) as { runs: number; turns: number; worked: number; spent: number | null }
    return runs ? { workedMs: worked, spentUsd: spent === null ? null : Math.round(spent * 1e6) / 1e6, turns } : undefined
  }
  function leaving(row: Row, before: MissionDocument | undefined, here: string): MissionDocument {
    const elsewhere = isElsewhere(row), since = elsewhere ? row.since : toldWorking(row.id), told = new Map((before?.messages ?? []).map(message => [message.id, message]))
    // Each computer tells its own part. What this one told under another identity is in what it tells now.
    const mine = usedHere(row.id) ?? before?.usage?.[here], usage = { ...Object.fromEntries(Object.entries(before?.usage ?? {}).filter(([id]) => !computers.isHere(id))), ...(mine ? { [here]: mine } : {}) }
    // What waits there is for that computer to say. Nothing does while its agent works, nor once it is archived.
    const asks = elsewhere ? before?.asks : since || row.archived || computers.isLeaving?.() || !computers.carriesOrders?.() ? undefined : deps.asks?.(row.id)
    return {
      ...(before ? without(before as unknown as JsonObject, DOCUMENT_KEYS) : {}),
      title: row.title, provider: row.provider, model: row.model, createdAt: row.created, home: elsewhere ? row.home! : here,
      ...(row.effort ? { effort: row.effort } : {}), ...(row.origin === 'mcp' ? { origin: 'mcp' as const } : {}), ...(row.client ? { originClient: row.client } : {}),
      ...(row.archived ? { archivedAt: row.archived } : {}), ...(row.favorited ? { favoritedAt: row.favorited } : {}),
      ...(since ? { workingSince: since } : {}), ...(asks?.length ? { asks } : {}), ...(Object.keys(usage).length ? { usage } : {}),
      messages: saidIn(row.id).map(message => leavingMessage(row.id, message, told.get(message.id))),
    }
  }
  const asDocument = (content: Json | undefined): MissionDocument | undefined => isObject(content) ? content as unknown as MissionDocument : undefined

  /** `null`: it was deleted, or it is of another project now. Undefined: there is nothing to say of it. */
  function readOne(local: LocalName, there: (local: LocalName) => Json | undefined): Json | undefined {
    const here = computers.here(), id = idOf(local), row = rowOf(id), before = there(local)
    if (!here) return undefined
    if (row && !row.deleted && row.project === projectId) return leaving(row, asDocument(before), here) as unknown as Json
    if (!before) return undefined
    // Its row was lost: it is not a deletion.
    const gone = goneOf(db)
    if (!row) return gone.includes(id) ? null : before
    if (!row.deleted && gone.includes(`${projectId}/${id}`)) return undefined
    // One whose project was removed from this computer has not been moved by anybody.
    return db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId) ? null : undefined
  }

  // ── A mission that arrives ───────────────────────────────────────────────────────────────

  const insert = db.prepare(`INSERT INTO agent_messages (id, conversation_id, role, content, created_at, context_refs, intent, turn_origin, surface, by_order, remote_files, source_delivery_status)
    VALUES (@id, @mission, @role, @content, @at, @refs, @intent, @origin, @surface, @by, @files, @kept) ON CONFLICT (id) DO NOTHING`)
  // The search index is made again when its text is written, also the same one: it is written only when it is another.
  const rewrite = db.prepare('UPDATE agent_messages SET role = ?, content = ? WHERE id = ? AND conversation_id = ?')
  const annotate = db.prepare('UPDATE agent_messages SET created_at = @at, context_refs = @refs, intent = @intent, turn_origin = @origin, surface = @surface, by_order = @by, remote_files = @files, source_delivery_status = @kept WHERE id = @id AND conversation_id = @mission')
  /** `remote_files` is never null in what another computer wrote: that is how it is known that the person did not write it here. */
  function entering(id: string, message: MissionMessage, mine: Said | undefined): Omit<Said, 'attachments' | 'delivery'> {
    const { role, content, at, delivery, turnOrigin, surface, byOrder, intent, refs, files } = message
    // What has not changed stays as this computer says it.
    const asItWas = (local: Json[], travelled: Json | undefined): boolean => !!mine && sameContent(local, travelled ?? [])
    return {
      id: message.id, role, at, content: mine && leavingText(mine) === content ? mine.content : content,
      refs: asItWas(leavingRefs(mine?.refs ?? null), refs) ? mine!.refs : refs?.length ? JSON.stringify(refs.map(enteringRef)) : null,
      intent: asItWas(leavingIntent(mine?.intent ?? null), intent) ? mine!.intent : intent ? JSON.stringify(intent) : null,
      origin: turnOrigin && ['user', 'subagent', 'system'].includes(turnOrigin) ? turnOrigin : null, surface: surface === 'mcp' ? surface : null,
      // Who sent what was written into this one is said here: were it lost on the way back, it would pass for what the person said in front of it.
      by: mine && mine.files === null ? mine.by : byOrder ?? null,
      files: mine && mine.files === null ? null : JSON.stringify(files ?? []), kept: mine && leavingDelivery(mine) === delivery ? mine.kept : delivery ?? null,
    }
  }
  /** The rows of one second are read in the order of their numbers: where that is not the order they travel in, they get new ones. */
  function putInOrder(id: string, messages: readonly MissionMessage[]): void {
    const place = new Map(messages.map((message, at) => [message.id, at])), rows = db.prepare('SELECT id, created_at AS at FROM agent_messages WHERE conversation_id = ? ORDER BY created_at, rowid').all(id) as Array<{ id: string; at: string }>
    const placeOf = (row: { id: string }): number => place.get(row.id) ?? Infinity
    for (let from = 0, to = 0; from < rows.length; from = to) {
      while (to < rows.length && rows[to]!.at === rows[from]!.at) to++
      const second = rows.slice(from, to), right = [...second].sort((a, b) => placeOf(a) - placeOf(b) || 0)
      if (right.every((row, at) => row === second[at])) continue
      for (const row of right) db.prepare('UPDATE agent_messages SET rowid = (SELECT MAX(rowid) + 1 FROM agent_messages) WHERE id = ?').run(row.id)
    }
  }
  /** `onlyLost`: what is not here is put back, and the rest stays as it is. The ones that somebody said and were not here. */
  function enterMessages(id: string, messages: readonly MissionMessage[], onlyLost = false): string[] {
    const mine = new Map(saidIn(id).map(message => [message.id, message])), coming = new Set(messages.map(message => message.id))
    const added: string[] = []
    let plan = false
    const isPlan = (message: { role: string; content: string }): boolean => message.role === 'system' && message.content.includes(`"${MISSION_PLAN_KIND}"`)
    for (const message of messages) {
      const before = mine.get(message.id)
      if (onlyLost && (before || message.role === 'system')) continue
      const row = entering(id, message, before)
      if (!before) { insert.run({ ...row, mission: id }); if (row.role !== 'system') added.push(row.id) } else {
        const { attachments: _files, delivery: _said, ...known } = before, isSaid = row.content !== before.content || row.role !== before.role
        if (sameContent(row as unknown as Json, known as unknown as Json)) continue
        if (isSaid) rewrite.run(row.role, row.content, row.id, id)
        const { role: _role, content: _content, ...rest } = row
        annotate.run({ ...rest, mission: id })
      }
      plan ||= isPlan(message)
    }
    // What somebody said here and is not in it goes up in the next round. What the app wrote was taken back.
    if (!onlyLost) for (const message of mine.values()) if (message.role === 'system' && !coming.has(message.id)) { db.prepare('DELETE FROM agent_messages WHERE id = ?').run(message.id); plan ||= isPlan(message) }
    putInOrder(id, messages)
    if (plan) forgetMissionPlan(id)
    return added
  }
  const enterMission = db.prepare(`INSERT INTO agent_conversations (id, title, provider, model, reasoning_effort, origin, origin_client, archived_at, favorited_at, pinned_project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, provider = excluded.provider, model = excluded.model, reasoning_effort = excluded.reasoning_effort, origin = excluded.origin, origin_client = excluded.origin_client, archived_at = excluded.archived_at,
      favorited_at = excluded.favorited_at, pinned_project_id = excluded.pinned_project_id, created_at = excluded.created_at, updated_at = MAX(updated_at, excluded.updated_at), deleted_at = NULL`)

  /** Its agent works here, or this computer builds a Spec in it, also between one turn and the next. Not once another computer has it: the turn that was told to stop is only ending. */
  const isInUse = (row: Row): boolean => !isElsewhere(row) && (!!working(row.id) || deps.building(row.id))
  function enter(id: string, document: MissionDocument): void {
    const before = rowOf(id), here = computers.isHere(document.home), wasElsewhere = !!before && isElsewhere(before)
    // Archived, nothing is said in it any more: while this computer is at work in it, it goes up again as it is here.
    const isKept = !!document.archivedAt && here && !!before && !before.archived && isInUse(before)
    db.transaction(() => {
      if (before?.project && before.project !== projectId) noteGone(db, `${before.project}/${id}`)
      enterMission.run(id, document.title, document.provider, document.model, document.effort ?? null, document.origin === 'mcp' ? 'mcp' : null, document.originClient ?? null, isKept ? null : document.archivedAt ?? null, document.favoritedAt ?? null, projectId, document.createdAt, lastActivity(document))
      setMissionHome(db, id, here ? null : document.home, document.workingSince ?? null)
      const added = enterMessages(id, document.messages)
      // With the messages or not at all: nothing would say later that its agent has not heard them.
      if (before && !wasElsewhere && here && added.length) deps.late(id, added)
    })()
    tell(id, !before || !!before.deleted)
    if (!before) return
    try { if (wasElsewhere && here) deps.taken(id); else if (!wasElsewhere && !here) deps.lost(id, document.home) }
    catch (error) { console.error('[cloud-profiles] a mission changed hands and what follows from it failed:', error) }
  }
  /** Another computer deleted it: it can be restored here for as long as any other. */
  function remove(id: string): void {
    const row = rowOf(id)
    // It may be in another project already. And what this computer is at work in is not taken from under it: it goes up again.
    if (!row || row.deleted || row.project !== projectId || isInUse(row)) return
    db.transaction(() => { archiveAgentConversation(db, id); softDeleteAgentConversation(db, id) })()
    tell(id, false)
  }

  // ── Telling the windows ──────────────────────────────────────────────────────────────────

  let news = new Map<string, boolean>(), telling: NodeJS.Immediate | undefined
  /** However many of its messages changed, once. */
  function tell(id: string, created: boolean): void {
    news.set(id, created || news.get(id) === true)
    telling ??= setImmediate(() => {
      const all = [...news], added = all.filter(([, created]) => created).map(([id]) => id)
      news = new Map(); telling = undefined
      const send = (type: 'agent_conversation_created' | 'agent_conversation_changed', conversationId: string): void => { try { deps.broadcast({ type, conversationId }) } catch (error) { console.error('[cloud-profiles] the windows could not be told of a mission:', error) } }
      for (const id of added.length > TOLD_ONE_BY_ONE ? added.slice(-1) : added) send('agent_conversation_created', id)
      for (const [id, created] of all) if (!created) send('agent_conversation_changed', id)
    })
  }

  // ── All of them ──────────────────────────────────────────────────────────────────────────

  /** By mission, how it stood here and what the cloud had of it when both were the same, or when there was nothing to say of it. */
  const settled = new Map<string, { here: string; there: string | undefined }>()
  /** By mission, the minute of its turn that is being told, and what the cloud had before that. */
  const live = new Map<string, { since: string; minute: number; there: string | undefined }>()
  const minuteOf = (since: string): number => Math.floor((now() - Date.parse(since)) / WORKING_EVERY_MS) || 0
  /** Its agent is working, that is known there, and something of this minute has gone up already. */
  function isHeld(id: string, there: string | undefined, before: () => Json | undefined): boolean {
    const since = toldWorking(id)
    if (!since) { live.delete(id); return false }
    const minute = minuteOf(since), told = live.get(id)
    if (told?.since === since && told.minute === minute) return told.there !== there && asDocument(before())?.workingSince === since
    live.set(id, { since, minute, there })
    return false
  }
  function putBack(id: string, before: MissionDocument): boolean {
    const mine = new Set(saidIn(id).map(message => message.id))
    if (!before.messages.some(message => message.role !== 'system' && !mine.has(message.id))) return false
    db.transaction(() => enterMessages(id, before.messages, true))()
    tell(id, false)
    return true
  }
  /** Of one that the cloud has and is not among the ones of this project. */
  function readMissing(local: LocalName, there: (local: LocalName) => Json | undefined): Json | undefined {
    const content = readOne(local, there), id = idOf(local), before = asDocument(there(local))
    if (content === null || !before) { if (!before) forgetGone(id, `${projectId}/${id}`); return content }
    if (content !== undefined && !rowOf(id)) enter(id, before)
    return undefined
  }
  const forgetGone = (...entries: string[]): void => { const gone = goneOf(db); if (gone.some(entry => entries.includes(entry))) saveGone(db, gone.filter(entry => !entries.includes(entry))) }

  return {
    kinds: ['mission'],
    read(there, versionsThere) {
      const here = computers.here(), documents = new Map<LocalName, Json>()
      if (!here) return documents
      const all = versions()
      const ids = new Set([...all.keys(), ...[...versionsThere?.keys() ?? []].filter(local => local.startsWith('mission/')).map(idOf)])
      for (const id of settled.keys()) if (!ids.has(id)) { settled.delete(id); live.delete(id) }
      for (const id of ids) {
        const local = nameOf(id), standing = `${here}|${toldWorking(id) ?? ''}|${all.get(id) ?? ''}`, version = versionsThere?.get(local), before = settled.get(id)
        // Without the versions of what the cloud has, whoever asks compares by itself.
        if (versionsThere && before?.here === standing && before.there === version) continue
        if (versionsThere && isHeld(id, version, () => there(local))) continue
        if (all.has(id)) forgetGone(`${projectId}/${id}`)
        const known = asDocument(there(local))
        let content = all.has(id) ? readOne(local, there) : readMissing(local, there)
        if (content && known && putBack(id, known)) content = readOne(local, there)
        if (content !== undefined && !(known && content && versionsThere && sameContent(content, known as unknown as Json))) documents.set(local, content)
        else if (versionsThere) settled.set(id, { here: standing, there: version })
      }
      return documents
    },
    readOne,
    write(local, content) { if (content === null) remove(idOf(local)); else enter(idOf(local), content as unknown as MissionDocument) },
    fingerprint() {
      const here = computers.here()
      return here ? [here, String(!!computers.carriesOrders?.()), ...[...versions()].map(([id, version]) => { const since = toldWorking(id); return since ? `${id}:${since}:${minuteOf(since)}` : version })].join('\n') : ''
    },
  }
}
