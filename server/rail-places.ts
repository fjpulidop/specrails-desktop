/** The places for what is built with nobody there: how many there are on this computer, and how many are taken, whatever the project. */
import type { DbInstance } from './db'
import { getDesktopSetting } from './desktop-db'
import { hasPlace, lookedAfter } from './modules/harness/runtime/rail-supervisor'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import type { SpecRecordsEnv } from './modules/specs/runtime/spec-records'

/** The usual, when nobody has said how many Specs are built alone at once. */
const PLACES = 2
export function railCapacity(db: DbInstance): number {
  const most = Number(getDesktopSetting(db, 'harness_rail_capacity'))
  return Number.isInteger(most) && most > 0 ? most : PLACES
}
export function railPlaces(db: DbInstance, projects: ReadonlyArray<Pick<SpecRecordsEnv, 'projectHome' | 'ticketStorePath' | 'ownership'>>): { running: number; most: number } {
  const most = railCapacity(db), taken = projects.flatMap(env => listSpecRecords(env.projectHome).filter(record => hasPlace(env, record)).filter(lookedAfter(env))).length
  return { running: Math.min(taken, most), most }
}
