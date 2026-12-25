import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agree } from '../../specs/domain/intent-card'
import { AGENT, PERSON } from '../../specs/domain/spec-history'
import { startBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { aboutToStart, tellClosedBeforeStart } from './about-to-start'
import type { BuildEnv } from './build-service'
import { createChain, launchChainByPerson } from './chain-service'
import { presentIntent } from './intent-service'

let root: string, env: BuildEnv
const now = (id: number): SpecRecord => loadSpec(env, id).record
function intent(title = 'Export the customers'): number {
  return presentIntent(AGENT, env, {}, { title, problem: 'By hand.', outcome: 'A file.', criteria: [{ text: 'There is a button.' }] }, 'agent').record.id
}
const sayYes = (id: number, then: 'live' | 'alone' = 'alone'): void => { changeSpec(PERSON, env, id, (record, at) => agree({ ...record, readerSeen: 'read' }, { then, via: 'app' }, at)) }
/** Whoever was starting it never answers: Specrails closed. */
const closedWhile = (item: Parameters<typeof aboutToStart>[1], work: () => void = () => undefined): void => { void aboutToStart(env.projectHome, item, 'alone', () => { work(); return new Promise(() => undefined) }) }
const notes = (): boolean => fs.existsSync(path.join(env.projectHome, 'about-to-start.json'))

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'about-to-start-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

describe('closing between their yes and the start of its building', () => {
  it('leaves nothing written once it started, or could not', async () => {
    const id = intent()
    expect(await aboutToStart(env.projectHome, { spec: id }, 'live', async () => { sayYes(id, 'live'); return notes() })).toBe(true)
    await expect(aboutToStart(env.projectHome, { spec: id }, 'live', async () => { throw new Error('no room') })).rejects.toThrow('no room')
    expect(notes()).toBe(false)
    tellClosedBeforeStart(env)
    expect(now(id).notStarted).toBeUndefined()
  })

  it('is told on a Spec that is still saved, and on no other', () => {
    const left = intent(), asIntent = intent('Import'), started = intent('Filter')
    closedWhile({ spec: left }, () => sayYes(left))
    closedWhile({ spec: asIntent })
    closedWhile({ spec: started }, () => { sayYes(started); changeSpec(PERSON, env, started, (record, at) => startBuilding(record, 'alone', at, 'rail-1')) })
    closedWhile({ spec: 99 })
    tellClosedBeforeStart(env)
    expect([left, asIntent, started].map(id => [now(id).state, now(id).notStarted?.code])).toEqual([['saved', 'closed-before-start'], ['intent', undefined], ['building', undefined]])
    expect(now(left).notStarted).toMatchObject({ mode: 'alone', reason: 'Specrails closed before it started.' })
    expect(notes()).toBe(false)
  })

  it('is told on the first step of a plan that was not launched yet', () => {
    const planned = (...titles: string[]): { chain: string; steps: number[] } => { const steps = titles.map(intent); return { chain: createChain(env, { name: 'In and out', specs: steps }).id, steps } }
    const left = planned('One', 'Two'), launched = planned('Three', 'Four')
    closedWhile({ chain: left.chain }, () => left.steps.forEach(id => sayYes(id)))
    closedWhile({ chain: launched.chain }, () => { launched.steps.forEach(id => sayYes(id)); launchChainByPerson(PERSON, env, launched.chain) })
    tellClosedBeforeStart(env)
    expect([...left.steps, ...launched.steps].map(id => !!now(id).notStarted)).toEqual([true, false, false, false])
  })
})
