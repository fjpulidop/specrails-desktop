/**
 * The missions of a project of a test computer, as documents: their rows are in its database, as in the app, and what is said
 * in them, in memory. The real one is `runtime/mission-files.ts`.
 */
import type { DbInstance } from '../../../db'
import { bindMissionHomes, missionElsewhere, setMissionHome } from '../../agents/runtime/mission-home'
import type { Json, LocalName, MissionDocument } from '../domain/contract'
import type { Computers, DocumentSource } from '../ports'

const AT = '2026-12-22 10:00:00'
interface Row { id: string; home_computer: string | null; home_working_since: string | null; deleted_at: string | null }

export class MemoryMissions implements DocumentSource {
  kinds = ['mission'] as const
  private said = new Map<string, MissionDocument['messages']>()
  private changes = 0
  /** Known when the files of the project are asked for. */
  computers: Computers = { here: () => null, isHere: () => false, nameOf: () => '' }
  constructor(private db: DbInstance, private projectId: string, private computer: string, private tell: { lost(id: string): void; taken(id: string): void }) {}

  /** One process, several computers: the names are those of this one. */
  private row(id: string): Row | undefined { bindMissionHomes(this.computers); return this.db.prepare('SELECT id, home_computer, home_working_since, deleted_at FROM agent_conversations WHERE id = ?').get(id) as Row | undefined }
  private insert(id: string): void { this.db.prepare("INSERT INTO agent_conversations (id, provider, pinned_project_id) VALUES (?, 'claude', ?)").run(id, this.projectId) }
  add(id: string, ...texts: string[]): void { this.insert(id); this.said.set(id, []); for (const text of texts) this.say(id, text) }
  /** Whoever says it: the person here, or the agent of a turn that was still settling. */
  say(id: string, text: string): void { this.said.get(id)!.push({ id: `${this.computer}-${++this.changes}`, role: 'user', content: text, at: AT }) }
  texts(id: string): string[] { return (this.said.get(id) ?? []).map(({ content }) => content).sort() }
  /** Its name; null: this computer has it. */
  homeOf(id: string): string | null { const elsewhere = missionElsewhere(this.row(id)!); return elsewhere ? elsewhere.coming ? 'coming' : elsewhere.name : null }

  read(): Map<LocalName, Json> { return new Map([...this.said.keys()].flatMap(id => { const content = this.readOne(`mission/${id}`); return content === undefined ? [] : [[`mission/${id}`, content] as const] })) }
  readOne(local: LocalName): Json | undefined {
    const row = this.row(local.slice('mission/'.length))
    if (!row) return undefined
    if (row.deleted_at) return null
    const elsewhere = missionElsewhere(row), isElsewhere = elsewhere && !elsewhere.coming
    // One that is being taken says already that it is of this computer.
    return { title: null, provider: 'claude', model: null, createdAt: AT, home: isElsewhere ? elsewhere.computerId : this.computers.here()!, ...(isElsewhere && elsewhere.workingSince ? { workingSince: elsewhere.workingSince } : {}), messages: structuredClone(this.said.get(row.id) ?? []) } as unknown as Json
  }
  write(local: LocalName, content: Json): void {
    const id = local.slice('mission/'.length), document = content as unknown as MissionDocument | null
    this.changes++
    if (!document) { this.db.prepare('UPDATE agent_conversations SET deleted_at = ? WHERE id = ?').run(AT, id); return }
    const before = this.row(id), wasHere = before !== undefined && !missionElsewhere(before)
    if (!before) this.insert(id)
    this.said.set(id, structuredClone(document.messages))
    const isHere = this.computers.isHere(document.home)
    if (!setMissionHome(this.db, id, isHere ? null : document.home, document.workingSince ?? null)) return
    if (isHere) this.tell.taken(id); else if (wasHere) this.tell.lost(id)
  }
  fingerprint(): string { return JSON.stringify([this.changes, this.db.prepare('SELECT id, home_computer, home_working_since, deleted_at FROM agent_conversations WHERE pinned_project_id = ? ORDER BY id').all(this.projectId)]) }
}
