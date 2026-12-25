import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mocked } from 'vitest'
import { agree } from '../../specs/domain/intent-card'
import { AGENT, PERSON, SPECRAILS } from '../../specs/domain/spec-history'
import { startBuilding, stopBuilding, type SpecMode, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { createChain, launchChainByPerson, loadChain } from './chain-service'
import { presentIntent } from './intent-service'
import { keepAgreement, keptAgreement } from './kept-agreements'
import { readSpecWorkspace, writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'
import { isUndoable, undoAgreement, undoPlan, type UndoPorts } from './undo-service'

let root: string, env: BuildEnv, ports: Mocked<UndoPorts>
const now = (id: number): SpecRecord => loadSpec(env, id).record
const rewrite = (id: number, change: (record: SpecRecord, at: string) => SpecRecord): void => { changeSpec(SPECRAILS, env, id, change) }
const checkout = (name: string) => ({ id: 'shop', name: 'shop', path: path.join(root, name), branch: `spec/${name}`, baseSha: 'base' }) as SpecWorkspace['repositories'][number]
/** They said yes, and it is being built in `where`. */
function built(where: string, { mode = 'live', title = 'Export the customers', builder = 'm1' }: { mode?: SpecMode; title?: string; builder?: string } = {}): number {
  const id = saved(title, mode)
  rewrite(id, (record, at) => startBuilding(record, mode, at, builder))
  writeSpecWorkspace(env.projectHome, id, { createdAt: '2026-12-22T10:00:00.000Z', repositories: [checkout(where)] })
  return id
}
function saved(title = 'Export the customers', then: SpecMode | 'save' = 'save'): number {
  const { id } = presentIntent(AGENT, env, {}, { title, problem: 'By hand.', outcome: 'A file.', criteria: [{ text: 'There is a button.' }] }, 'agent').record
  changeSpec(PERSON, env, id, (record, at) => agree({ ...record, conversationId: 'm1', readerSeen: 'read' }, { then, via: 'app' }, at))
  return id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'undo-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  ports = {
    projectId: 'p1', head: vi.fn(async () => 'base'), leftovers: vi.fn(async () => []), did: vi.fn(() => []), setAside: vi.fn(async () => undefined), stopProcesses: vi.fn(async () => undefined), remove: vi.fn(async () => undefined),
    unqueue: vi.fn(), leave: vi.fn(async () => undefined), idle: vi.fn(async () => undefined), missionOf: vi.fn(() => 'm1'), putAway: vi.fn(), goOn: vi.fn(), changed: vi.fn(), chainMoved: vi.fn(),
  } as unknown as Mocked<UndoPorts>
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
const undo = (id: number, mission?: string) => undoAgreement(PERSON, env, id, ports, mission ? { mission } : {})

describe('taking back the start of a build', () => {
  it('is for what is being built with its checkouts here to look at', async () => {
    const stopped = built('one')
    rewrite(stopped, (record, at) => stopBuilding(record, { rule: 'person', reason: 'Not now.' }, at))
    await expect(undo(stopped)).rejects.toMatchObject({ code: 'invalid-state' })
    const away = built('two', { title: 'Import' })
    writeSpecWorkspace(env.projectHome, away, { ...readSpecWorkspace(env.projectHome, away)!, left: { at: '2026-12-22T11:00:00.000Z' } } as SpecWorkspace)
    expect(await isUndoable(env, now(away), ports)).toBe(false)
    await expect(undo(away)).rejects.toMatchObject({ code: 'being-built' })
    expect(ports.leave).not.toHaveBeenCalled()
  })

  it('loses nothing of what its agent does until its turn ends: it goes on instead', async () => {
    const id = built('one')
    ports.leave.mockImplementation(async () => { ports.leftovers.mockResolvedValue(['export.js']) })
    writeState(id)
    await expect(undo(id)).rejects.toMatchObject({ code: 'being-built' })
    expect([now(id).state, ports.goOn.mock.calls.length, ports.remove.mock.calls.length]).toEqual(['building', 1, 0])
    expect(readSpecWorkspace(env.projectHome, id)).toBeDefined()
  })

  it('leaves a checkout where something appears while it is being taken away, for its next start', async () => {
    const id = built('one')
    writeState(id)
    ports.leave.mockRejectedValue(new Error('it does not answer'))
    // Something that was still running makes a commit.
    ports.stopProcesses.mockImplementation(async () => { ports.head.mockResolvedValue('another') })
    expect((await undo(id)).state).toBe('intent')
    expect([ports.setAside.mock.calls.length, ports.remove.mock.calls.length, readSpecWorkspace(env.projectHome, id)?.repositories[0]?.path]).toEqual([1, 0, path.join(root, 'one')])
    // And one that cannot be looked at stays too.
    const other = built('two', { title: 'Import' })
    ports.head.mockResolvedValue('base')
    ports.stopProcesses.mockRejectedValue(new Error('no permission'))
    expect((await undo(other)).state).toBe('intent')
    expect([ports.remove.mock.calls.length, !!readSpecWorkspace(env.projectHome, other)]).toEqual([0, true])
  })

  it('does not take away the checkout another Spec of its chain is built in', async () => {
    const done = built('shared', { mode: 'alone' }), next = built('shared', { mode: 'alone', title: 'Import' })
    rewrite(done, record => ({ ...record, state: 'delivered' }))
    expect((await undo(next)).state).toBe('intent')
    expect([ports.remove.mock.calls.length, !!readSpecWorkspace(env.projectHome, next), !!readSpecWorkspace(env.projectHome, done)]).toEqual([0, false, true])
  })

  it('waits for the turn that said it, and takes nothing away when they agreed again meanwhile', async () => {
    const id = built('one')
    let ends = (): void => undefined
    ports.idle.mockImplementation(() => new Promise(resolve => { ends = resolve }))
    expect((await undo(id, 'm1')).state).toBe('intent')
    expect([ports.leave.mock.calls.length, ports.remove.mock.calls.length]).toEqual([0, 0])
    rewrite(id, (record, at) => startBuilding(agree(record, { then: 'live', via: 'app' }, at), 'live', at, 'm1'))
    ends()
    await new Promise(resolve => { setTimeout(resolve, 20) })
    expect([ports.remove.mock.calls.length, now(id).state, !!readSpecWorkspace(env.projectHome, id)]).toEqual([0, 'building', true])
  })

  /** A session of its own is open for it. */
  function writeState(id: number): void { fs.writeFileSync(path.join(env.projectHome, 'specs', String(id), 'build-session.json'), JSON.stringify({ generation: 0, conversationId: 'm1' })) }
})

describe('taking back a whole plan', () => {
  const plan = (...specs: number[]): string => createChain(env, { name: 'In and out', specs, conversationId: 'm1' }).id
  it('stops a yes that waits for the reading, and nothing else changes', async () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps), moved = vi.fn()
    keepAgreement(env, { chain }, { then: 'alone', stop: () => undefined, moved })
    expect((await undoPlan(PERSON, env, chain, ports)).records.map(({ state }) => state)).toEqual(['saved', 'saved'])
    expect([keptAgreement(env, { chain }), moved.mock.calls.length, ports.chainMoved.mock.calls.length]).toEqual([null, 1, 0])
  })
  it('takes back only its launch when they had saved it before', async () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps)
    launchChainByPerson(PERSON, env, chain)
    const { chain: back, records } = await undoPlan(PERSON, env, chain, ports)
    expect([back.state, records.map(({ state }) => state)]).toEqual(['draft', ['saved', 'saved']])
  })
  it('is all of it or nothing: the chain goes on when one of its steps gets work on the way', async () => {
    const steps = [saved('Export the customers', 'alone'), saved('Import', 'alone')], chain = plan(...steps)
    launchChainByPerson(PERSON, env, chain)
    rewrite(steps[0]!, (record, at) => startBuilding(record, 'alone', at, 'builder'))
    writeSpecWorkspace(env.projectHome, steps[0]!, { createdAt: '2026-12-22T10:00:00.000Z', repositories: [checkout('one')] })
    // The first look finds nothing done, and the next one does.
    ports.leftovers.mockResolvedValueOnce([]).mockResolvedValue(['export.js'])
    await expect(undoPlan(PERSON, env, chain, ports)).rejects.toMatchObject({ code: 'being-built' })
    expect([loadChain(env, chain).state, steps.map(id => now(id).state)]).toEqual(['running', ['building', 'saved']])
    ports.leftovers.mockResolvedValue([])
    expect((await undoPlan(PERSON, env, chain, ports)).records.map(({ state }) => state)).toEqual(['intent', 'intent'])
    expect(loadChain(env, chain).state).toBe('draft')
  })
})
