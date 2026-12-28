/** The missions of a computer of the tests: its real database, what its agents are doing, and what its windows were told. */
import type { DbInstance } from '../../../db'
import { missionElsewhere } from '../../agents/runtime/mission-home'
import type { Json, JsonObject, MissionAsk, MissionDocument, MissionMessage } from '../domain/contract'
import type { DocumentSource, ProjectComputers, SharedNames } from '../ports'
import { createMissionFiles } from '../runtime/mission-files'

export interface Missions {
  /** By mission, since when its agent is working here. As in the app, it stops when the mission goes on in another computer. */
  working: Map<string, string>
  /** Whether this computer builds a Spec in that mission. */
  building(id: string): boolean
  /** What each of its agents used. */
  agents(id: string): Json
  /** What it asks the person. */
  asks(id: string): MissionAsk[]
  /** By id, what an attached file is called. */
  files: Map<string, string>
  told: Array<{ type: string; conversationId: string }>
  lost: Array<{ id: string; computer: string }>
  taken: string[]
  /** The messages of another computer that its agents were told had arrived late. */
  late: string[]
  source(projectId: string, computers: ProjectComputers, names?: SharedNames): DocumentSource
  open(id: string, projectId: string, change?: Record<string, string | null>): void
  /** `at`: as SQLite says it, to the second. */
  say(mission: string, id: string, content: string, change?: Record<string, string | null>): void
  said(mission: string): string[]
  row(id: string): Record<string, string | number | null> | undefined
  set(id: string, change: Record<string, string | null>): void
}
export const SAME_NAMES: SharedNames = { sharedOf: id => id, localOf: id => id, portable: text => text, ofSpec: () => ({ standing: '', text: text => text }) }
/** The id of a mission that a test calls by a short name. */
export const idOf = (name: string): string => `00000000-0000-4000-8000-${Buffer.from(name).toString('hex').padStart(12, '0')}`
export const SAID_AT = '2026-12-22 10:00:00'

/** `now`: when it is for this computer. `heard`: what its conversations are told, `lost <id>` and `taken <id>`, in order. */
export function missionsOf(db: DbInstance, now: () => number = Date.now, heard: (news: string) => void = () => {}): Missions {
  const put = (table: string, row: Record<string, string | null>): void => { const names = Object.keys(row); db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(name => `@${name}`).join(', ')})`).run(row) }
  const self: Missions = {
    working: new Map(), building: () => false, agents: () => null, asks: () => [], files: new Map(), told: [], lost: [], taken: [], late: [],
    source: (projectId, computers, names = SAME_NAMES) => createMissionFiles({
      db, projectId, computers, names, now, working: id => self.working.get(id) ?? null, building: id => self.building(id), asks: id => self.asks(id), agents: id => self.agents(id), fileName: (_id, attachment) => self.files.get(attachment) ?? null,
      broadcast: message => { self.told.push(message) }, lost: (id, computer) => { self.lost.push({ id, computer }); self.working.delete(id); heard(`lost ${id}`) }, taken: id => { self.taken.push(id); heard(`taken ${id}`) }, late: (_id, ids) => { self.late.push(...ids) },
    }),
    open: (id, projectId, change = {}) => put('agent_conversations', { id, title: `Mission ${id}`, provider: 'claude', model: 'opus', pinned_project_id: projectId, created_at: SAID_AT, updated_at: SAID_AT, ...change }),
    say: (mission, id, content, change = {}) => put('agent_messages', { id, conversation_id: mission, role: 'user', content, created_at: SAID_AT, ...change }),
    said: mission => (db.prepare('SELECT content FROM agent_messages WHERE conversation_id = ? ORDER BY created_at, rowid').all(mission) as Array<{ content: string }>).map(({ content }) => content),
    row: id => db.prepare('SELECT * FROM agent_conversations WHERE id = ?').get(id) as ReturnType<Missions['row']>,
    set: (id, change) => { db.prepare(`UPDATE agent_conversations SET ${Object.keys(change).map(name => `${name} = @${name}`).join(', ')} WHERE id = @id`).run({ ...change, id }) },
  }
  return self
}
/** The missions of one project of a computer, in the words of the tests of who has each one. */
export class ProjectMissions {
  private changes = 0
  /** `bind`: one process, several computers, and the names are those of this one. */
  constructor(private missions: Missions, private projectId: string, private computer: string, private bind: () => void) {}
  add(id: string, ...texts: string[]): void { this.missions.open(id, this.projectId); for (const text of texts) this.say(id, text) }
  /** Whoever says it: the person here, or the agent of a turn that was still settling. */
  say(id: string, text: string): void { this.missions.say(id, `${this.computer}-${++this.changes}`, text) }
  texts(id: string): string[] { return this.missions.said(id).sort() }
  /** The name of the computer that has it; null: this one. */
  homeOf(id: string): string | null { this.bind(); const elsewhere = missionElsewhere(this.missions.row(id) as Parameters<typeof missionElsewhere>[0]); return elsewhere ? elsewhere.coming ? 'coming' : elsewhere.name : null }
}
export const message = (id: string, content: string, change: Partial<MissionMessage> = {}): MissionMessage => ({ id, role: 'user', content, at: SAID_AT, ...change })
export const mission = (home: string, messages: MissionMessage[], change: Partial<MissionDocument> = {}): Json => ({ title: 'Checkout', provider: 'claude', model: 'opus', createdAt: SAID_AT, home, messages, ...change }) as unknown as JsonObject
