import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DbInstance } from './db'
import { initDesktopDb, setDesktopSetting } from './desktop-db'
import { railPlaces } from './rail-places'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { presentIntent } from './modules/harness/runtime/intent-service'
import { fresh, writeRailState, type RailState } from './modules/harness/runtime/rail-supervisor'
import { agree } from './modules/specs/domain/intent-card'
import { PERSON } from './modules/specs/domain/spec-history'
import { markDelivered, startBuilding, stopBuilding, type SpecMode } from './modules/specs/domain/spec-record'
import { changeSpec } from './modules/specs/runtime/spec-records'
import { softDeleteTicket } from './modules/specs/runtime/ticket-trash'

let root: string, env: BuildEnv, db: DbInstance
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-places-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  db = initDesktopDb(':memory:')
})
afterEach(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }) })

function built(title: string, state?: Partial<RailState>, mode: SpecMode = 'alone'): number {
  const { id } = presentIntent(PERSON, env, {}, { title, problem: 'By hand.', outcome: 'A file.', criteria: [{ text: 'There is a button.' }] }, 'person').record
  changeSpec(PERSON, env, id, (record, at) => startBuilding(agree({ ...record, readerSeen: 'read' }, { then: mode, via: 'app' }, at), mode, at, `of-${id}`))
  if (state) writeRailState(env, id, { ...fresh(), ...state })
  return id
}
const places = (most: number) => { setDesktopSetting(db, 'harness_rail_capacity', String(most)); return railPlaces(db, [env]) }

it('counts who has a place, never who waits for one', () => {
  built('Export the customers', { started: true })
  built('Import the customers', { waiting: 'queue' })
  built('Send the invoice', { waiting: 'limit' })
  built('Filter the orders', undefined, 'live')
  expect(places(1)).toEqual({ running: 1, most: 1 })
  expect(places(3)).toEqual({ running: 1, most: 3 })
  // What was started just now takes the next one, if there is any.
  built('Print the label')
  expect([places(1), places(3)]).toEqual([{ running: 1, most: 1 }, { running: 2, most: 3 }])
})

it('leaves the place of what stopped, finished or went to the trash to the next one', () => {
  const stopped = built('Export the customers', { started: true })
  changeSpec(PERSON, env, stopped, (record, at) => stopBuilding(record, { rule: 'person', reason: 'Not now.' }, at))
  built('Import the customers', { started: true, finished: true })
  softDeleteTicket(PERSON, env.ticketStorePath, built('Send the invoice', { started: true }))
  expect(places(1)).toEqual({ running: 0, most: 1 })
})

it('counts a delivered one only while its pull request may still need it, also before anybody writes down that it finished', () => {
  const deliver = (id: number, prUrl?: string): unknown => changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: `spec/${id}`, commit: 'sha1', ...(prUrl ? { prUrl } : {}) }, at))
  deliver(built('Export the customers', { started: true }))
  expect(places(2)).toEqual({ running: 0, most: 2 })
  deliver(built('Import the customers', { started: true }), 'https://example.test/pr/2')
  expect(places(2)).toEqual({ running: 1, most: 2 })
})
