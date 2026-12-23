/**
 * Which computer of the person has each mission. One that is not shared, or that was never on another
 * computer, is of this one, and nothing here changes it. `server/modules/cloud-profiles` binds the names;
 * without it (tests, the feature switched off) a mission of another computer still is of another one.
 */
import type { DbInstance } from '../../../db'

/** Another computer has it: here it can only be read, until it is continued here. */
export interface MissionElsewhere {
  computerId: string
  /** Empty when that computer is not in the account any more, or nobody is signed in. */
  name: string
  /** Its agent is working there since. */
  workingSince?: string
}
export interface MissionHomes {
  /** Also under the identity this computer had before signing in again. */
  isHere(computerId: string): boolean
  nameOf(computerId: string): string
}
let homes: MissionHomes = { isHere: () => false, nameOf: () => '' }
export function bindMissionHomes(bound: MissionHomes | null): void { homes = bound ?? { isHere: () => false, nameOf: () => '' } }

export function missionElsewhere(row: { home_computer?: string | null; home_working_since?: string | null }): MissionElsewhere | undefined {
  const { home_computer: computerId, home_working_since: since } = row
  return !computerId || homes.isHere(computerId) ? undefined : { computerId, name: homes.nameOf(computerId), ...(since ? { workingSince: since } : {}) }
}
/** `null`: this computer has it. It is not activity of the mission: its place in the lists stays. Whether anything changed. */
export function setMissionHome(db: DbInstance, conversationId: string, computerId: string | null, workingSince: string | null = null): boolean {
  const since = computerId === null ? null : workingSince
  return db.prepare('UPDATE agent_conversations SET home_computer = ?, home_working_since = ? WHERE id = ? AND (home_computer IS NOT ? OR home_working_since IS NOT ?)').run(computerId, since, conversationId, computerId, since).changes > 0
}
