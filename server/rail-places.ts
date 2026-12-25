/** The places for what is built with nobody there: how many there are on this computer, and how many are taken, whatever the project. */
import type { DbInstance } from './db'
import { getDesktopSetting } from './desktop-db'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { buildsHere, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'

/** The usual, when nobody has said how many Specs are built alone at once. */
const PLACES = 2
export function railCapacity(db: DbInstance): number {
  const most = Number(getDesktopSetting(db, 'harness_rail_capacity'))
  return Number.isInteger(most) && most > 0 ? most : PLACES
}
export function railPlaces(db: DbInstance, projects: ReadonlyArray<Pick<SpecRecordsEnv, 'projectHome' | 'ownership'>>): { running: number; most: number } {
  const running = projects.flatMap(env => listSpecRecords(env.projectHome).filter(({ id, mode, state }) => mode === 'alone' && state === 'building' && buildsHere(env, { spec: id }))).length
  return { running, most: railCapacity(db) }
}
