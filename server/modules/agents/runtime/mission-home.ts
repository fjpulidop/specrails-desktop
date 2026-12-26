/**
 * Which computer of the person has each mission. One that is not shared, or that was never on another
 * computer, is of this one, and nothing here changes it. `server/modules/cloud-profiles` binds the names. Where the
 * feature is switched off nobody could bring one here, so every mission is of this computer until it is on again.
 */
import type { DbInstance } from '../../../db'

/** Another computer has it: here it can only be read, until it is continued here. */
export interface MissionElsewhere {
  computerId: string
  /** Empty when that computer is not in the account any more, or nobody is signed in. */
  name: string
  /** Its agent is working there since, as that computer said last. */
  workingSince?: string
  /** Beside it: that computer has not been seen for a while, so nobody can say that it still works. */
  gone?: true
  /** It is being brought here: this computer asked for it, and the cloud has not taken note yet. The computer named is this one. */
  coming?: true
}
export interface MissionHomes {
  /** Also under the identity this computer had before signing in again. */
  isHere(computerId: string): boolean
  nameOf(computerId: string): string
  /** It has not been seen for a while, or is not in the account any more. */
  isGone?(computerId: string): boolean
  /** Another computer is working in it, or is building a Spec in it. Absent: nobody knows of any. */
  isLive?(conversationId: string): boolean
}
const NOBODY: MissionHomes = { isHere: () => false, nameOf: () => '' }
let homes: MissionHomes | 'all-here' = NOBODY
/** `all-here`: profiles are switched off. What the rows say is kept for when they are on again. */
export function bindMissionHomes(bound: MissionHomes | 'all-here' | null): void { homes = bound ?? NOBODY }

/**
 * `home_computer` is empty for what this computer has. Its own id there means that it is being taken: what it publishes already
 * says so, but nothing can be said in it until the cloud has it, or two computers could write at once.
 */
export function missionElsewhere(row: { home_computer?: string | null; home_working_since?: string | null }): MissionElsewhere | undefined {
  const { home_computer: computerId, home_working_since: since } = row
  if (!computerId || homes === 'all-here') return undefined
  return { computerId, name: homes.nameOf(computerId), ...(homes.isHere(computerId) ? { coming: true as const } : since ? { workingSince: since, ...(homes.isGone?.(computerId) ? { gone: true as const } : {}) } : {}) }
}
/** It is live, and not here: like one that is live here, it cannot be put away. */
export const missionLiveElsewhere = (conversationId: string): boolean => homes !== 'all-here' && homes.isLive?.(conversationId) === true
/**
 * `null`: this computer has it; one that is being taken stays so until `settleMissionHome`. It is not activity of the mission: its
 * place in the lists stays. Whether anything changed.
 */
export function setMissionHome(db: DbInstance, conversationId: string, computerId: string | null, workingSince: string | null = null): boolean {
  const since = computerId === null ? null : workingSince
  if (computerId === null && rowOf(db, conversationId)?.elsewhere?.coming) return false
  return db.prepare('UPDATE agent_conversations SET home_computer = ?, home_working_since = ? WHERE id = ? AND (home_computer IS NOT ? OR home_working_since IS NOT ?)').run(computerId, since, conversationId, computerId, since).changes > 0
}
/** The cloud has it as of this computer: from now on it can be written in. */
export function settleMissionHome(db: DbInstance, conversationId: string): boolean {
  return db.prepare('UPDATE agent_conversations SET home_computer = NULL, home_working_since = NULL WHERE id = ? AND home_computer IS NOT NULL').run(conversationId).changes > 0
}
interface HomeRow { id: string; pinned_project_id: string | null; home_computer: string | null; home_working_since: string | null }
export interface MissionHome { id: string; projectId: string | null; elsewhere?: MissionElsewhere }
const mapHome = (row: HomeRow): MissionHome => { const elsewhere = missionElsewhere(row); return { id: row.id, projectId: row.pinned_project_id, ...(elsewhere ? { elsewhere } : {}) } }
function rowOf(db: DbInstance, conversationId: string): (MissionHome & { deleted: boolean }) | undefined {
  const row = db.prepare('SELECT id, pinned_project_id, home_computer, home_working_since, deleted_at FROM agent_conversations WHERE id = ?').get(conversationId) as HomeRow & { deleted_at: string | null } | undefined
  return row && { ...mapHome(row), deleted: row.deleted_at !== null }
}
/** Undefined when it is not here, or is in the trash. */
export function missionHome(db: DbInstance, conversationId: string): MissionHome | undefined {
  const row = rowOf(db, conversationId)
  if (!row || row.deleted) return undefined
  const { deleted: _deleted, ...home } = row
  return home
}
/** Those that this computer does not have, or not yet; of one project, or of all of them. */
export function missionsElsewhere(db: DbInstance, projectId?: string): MissionHome[] {
  return (db.prepare('SELECT id, pinned_project_id, home_computer, home_working_since FROM agent_conversations WHERE home_computer IS NOT NULL AND (? IS NULL OR pinned_project_id = ?)').all(projectId ?? null, projectId ?? null) as HomeRow[]).map(mapHome)
}
/** One code for everything that would write in it from here. */
export const MISSION_ELSEWHERE = 'mission-elsewhere'
export class MissionElsewhereError extends Error {
  readonly code = MISSION_ELSEWHERE
  readonly status = 409
  constructor(readonly elsewhere: MissionElsewhere) { super(elsewhereText(elsewhere)); this.name = 'MissionElsewhereError' }
}
export function elsewhereText({ name, coming }: MissionElsewhere): string {
  if (coming) return 'This mission is being brought to this computer. Try again in a moment.'
  return `This mission is on ${name ? `your computer ${name}` : 'another of your computers'}: here it can only be read. Continue it here to go on with it.`
}
