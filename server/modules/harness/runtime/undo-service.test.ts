import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mocked } from 'vitest'
import { agree, noteNotStarted } from '../../specs/domain/intent-card'
import { AGENT, PERSON, SPECRAILS } from '../../specs/domain/spec-history'
import { startBuilding, stopBuilding, type SpecMode, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { adoptChainOf, createChain, launchChainByPerson, loadChain, updateChain } from './chain-service'
import { presentIntent } from './intent-service'
import { keepAgreement, keptAgreement } from './kept-agreements'
import { readSpecWorkspace, readTakenBack, writeSpecWorkspace, writeTakenBack, type SpecWorkspace } from './spec-workspace'
import { workspaceToGoOn } from './taken-back'
import { clearAllTakenBack, isUndoable, undoAgreement, undoPlan, type UndoPorts } from './undo-service'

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
    projectId: 'p1', commits: vi.fn(async () => ({ made: false, loose: false })), leftovers: vi.fn(async () => []), did: vi.fn(() => []), setAside: vi.fn(async () => undefined), stopProcesses: vi.fn(async () => undefined), standing: vi.fn(async () => 'checkout'), remove: vi.fn(async () => undefined),
    unqueue: vi.fn(), leave: vi.fn(async () => undefined), idle: vi.fn(async () => undefined), missionOf: vi.fn(() => 'm1'), putAway: vi.fn(), goOn: vi.fn(), changed: vi.fn(), chainMoved: vi.fn(),
  } as unknown as Mocked<UndoPorts>
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'info').mockImplementation(() => undefined)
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

  it('leaves on the disk a checkout with something that is in no branch, says where it is, and builds nothing in it again', async () => {
    const id = built('one'), at = path.join(root, 'one')
    writeState(id)
    ports.leave.mockRejectedValue(new Error('it does not answer'))
    // Something that was still running makes a commit.
    ports.stopProcesses.mockImplementation(async () => { ports.commits.mockResolvedValue({ made: true, loose: true }) })
    expect(await undo(id)).toMatchObject({ record: { state: 'intent' }, keptIn: [at] })
    expect([ports.remove.mock.calls.length, readSpecWorkspace(env.projectHome, id), readTakenBack(env.projectHome).map(item => item.path)]).toEqual([0, undefined, [at]])
    // It goes once nothing of it would be lost, the next time the project opens.
    ports.stopProcesses.mockResolvedValue(undefined); ports.commits.mockResolvedValue({ made: true, loose: false })
    await clearAllTakenBack(env.projectHome, ports)
    expect([ports.remove.mock.calls.length, readTakenBack(env.projectHome)]).toEqual([1, []])
  })
  it('says in which branch what the checks had left is now', async () => {
    const id = built('one')
    ports.setAside.mockResolvedValue('spec/one-set-aside-spec-1')
    expect((await undo(id)).keptIn).toEqual(['spec/one-set-aside-spec-1'])
    expect(ports.remove).toHaveBeenCalledTimes(1)
  })
  it('is refused, and never fails, when what is there cannot be read', async () => {
    const id = built('one')
    ports.leftovers.mockRejectedValue(new Error('index file smaller than expected'))
    expect(await isUndoable(env, now(id), ports)).toBe(false)
    await expect(undo(id)).rejects.toMatchObject({ code: 'being-built' })
  })
  it('is refused once its agent wrote there, also what the project keeps out of git', async () => {
    const id = built('one'), did = (what: string, wrote = true): void => { ports.did.mockReturnValue([{ what, wrote }]) }
    for (const elsewhere of [path.join(root, 'notes.md'), path.join(root, 'one-more', 'a.js'), '../a.js']) { did(elsewhere); expect(await isUndoable(env, now(id), ports)).toBe(true) }
    did(path.join(root, 'one', 'data', 'customers.db'), false)
    expect(await isUndoable(env, now(id), ports)).toBe(true)
    for (const there of [path.join(root, 'one', 'data', 'customers.db'), 'data/customers.db']) { did(there); expect(await isUndoable(env, now(id), ports)).toBe(false) }
  })

  it('does not take away the checkout another Spec of its chain is built in', async () => {
    const done = built('shared', { mode: 'alone' }), next = built('shared', { mode: 'alone', title: 'Import' })
    rewrite(done, record => ({ ...record, state: 'delivered' }))
    expect((await undo(next)).record.state).toBe('intent')
    expect([ports.remove.mock.calls.length, !!readSpecWorkspace(env.projectHome, next), !!readSpecWorkspace(env.projectHome, done)]).toEqual([0, false, true])
  })

  it('waits for the turn that said it, and takes away only what that start had cut when they agreed again meanwhile', async () => {
    const id = built('one')
    writeState(id)
    let ends = (): void => undefined
    ports.idle.mockImplementation(() => new Promise(resolve => { ends = resolve }))
    expect((await undo(id, 'm1')).record.state).toBe('intent')
    // Whatever they start now does not go on where that one was.
    expect([ports.leave.mock.calls.length, ports.remove.mock.calls.length, workspaceToGoOn(env.projectHome, now(id))]).toEqual([0, 0, undefined])
    rewrite(id, (record, at) => startBuilding(agree(record, { then: 'live', via: 'app' }, at), 'live', at, 'm1'))
    writeSpecWorkspace(env.projectHome, id, { createdAt: '2026-12-22T10:05:00.000Z', repositories: [checkout('one-2')] })
    ends()
    await vi.waitFor(() => expect(ports.remove).toHaveBeenCalledTimes(1))
    // The session of the new one stays open, and what it left running goes on.
    expect([ports.remove.mock.calls[0]![0].path, ports.stopProcesses.mock.calls, ports.leave.mock.calls.length]).toEqual([path.join(root, 'one'), [[undefined, [path.join(root, 'one')]]], 0])
    expect([now(id).state, readSpecWorkspace(env.projectHome, id)?.repositories[0]?.path]).toEqual(['building', path.join(root, 'one-2')])
  })
  it('finishes at the next opening what closing Specrails left half done', async () => {
    const id = built('one'), other = built('two', { title: 'Import' }), item = (spec: number, name: string) => ({ ...checkout(name), spec, since: '2026-12-22T10:00:00.000Z' })
    rewrite(id, (record, at) => ({ ...record, state: 'intent', updatedAt: at }))
    // Of the first one the Spec was an Intent again already; of the second one nothing had been taken back.
    writeTakenBack(env.projectHome, [item(id, 'one'), item(other, 'two')])
    expect([workspaceToGoOn(env.projectHome, now(id)), !!workspaceToGoOn(env.projectHome, now(other))]).toEqual([undefined, true])
    await clearAllTakenBack(env.projectHome, ports)
    expect([ports.remove.mock.calls.map(([{ name, path: at }]) => [name, at]), readTakenBack(env.projectHome)]).toEqual([[['shop', path.join(root, 'one')]], []])
    expect([readSpecWorkspace(env.projectHome, id), !!readSpecWorkspace(env.projectHome, other)]).toEqual([undefined, true])
  })
  it('deletes a folder that is no checkout any more only when it was taking it off the disk', async () => {
    const id = built('one')
    rewrite(id, (record, at) => ({ ...record, state: 'intent', updatedAt: at }))
    writeTakenBack(env.projectHome, [{ ...checkout('one'), spec: id, since: '2026-12-22T10:00:00.000Z' }])
    ports.standing.mockResolvedValue('remains')
    await clearAllTakenBack(env.projectHome, ports)
    expect([ports.remove.mock.calls.length, ports.setAside.mock.calls.length, readTakenBack(env.projectHome).length]).toEqual([0, 0, 1])
    // It goes until only something of it is left, and that goes the next time.
    ports.standing.mockResolvedValue('checkout'); ports.remove.mockRejectedValueOnce(new Error('a file is open'))
    await clearAllTakenBack(env.projectHome, ports)
    ports.standing.mockResolvedValue('remains')
    await clearAllTakenBack(env.projectHome, ports)
    expect([ports.remove.mock.calls.length, readTakenBack(env.projectHome)]).toEqual([2, []])
  })

  /** A session of its own is open for it. */
  function writeState(id: number): void { fs.writeFileSync(path.join(env.projectHome, 'specs', String(id), 'build-session.json'), JSON.stringify({ generation: 0, conversationId: 'm1' })) }
})

describe('taking back a whole plan', () => {
  const plan = (...specs: number[]): string => createChain(env, { name: 'In and out', specs, conversationId: 'm1' }).id
  it('stops a yes that waits for the reading, and nothing else changes', async () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps), moved = vi.fn()
    keepAgreement(env, { chain }, { then: 'alone', at: '2026-12-22T10:00:00.000Z', stop: () => undefined, moved })
    expect((await undoPlan(PERSON, env, chain, ports)).records.map(({ state }) => state)).toEqual(['saved', 'saved'])
    expect([keptAgreement(env, { chain }), moved.mock.calls.length, ports.chainMoved.mock.calls.length]).toEqual([null, 1, 0])
  })
  it.each([
    ['whole', (chain: string) => undoPlan(PERSON, env, chain, ports)], ['by the only step that was started', (_chain: string, [first]: number[]) => undo(first!)],
  ])('takes back too the yes that waited for them to answer what a later step asks (%s)', async (_how, act) => {
    const first = saved('Export the customers', 'live'), later = presentIntent(AGENT, env, {}, { title: 'Import', problem: 'By hand.', outcome: 'A list.', criteria: [{ text: 'There is a button.' }] }, 'agent').record.id, chain = plan(first, later)
    rewrite(first, (record, at) => startBuilding(record, 'live', at, 'm1'))
    adoptChainOf(env, first)
    writeSpecWorkspace(env.projectHome, first, { createdAt: '2026-12-22T10:00:00.000Z', repositories: [checkout('one')] })
    keepAgreement(env, { spec: later }, { then: 'save', asks: true, at: '2026-12-22T10:00:00.000Z', stop: () => undefined, moved: () => undefined })
    expect(loadChain(env, chain).state).toBe('running')
    await act(chain, [first, later])
    expect([loadChain(env, chain).state, now(first).state, keptAgreement(env, { spec: later })]).toEqual(['draft', 'intent', null])
  })
  it('takes back only its launch when they had saved it before', async () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps)
    launchChainByPerson(PERSON, env, chain)
    const { chain: back, records } = await undoPlan(PERSON, env, chain, ports)
    expect([back.state, records.map(({ state }) => state)]).toEqual(['draft', ['saved', 'saved']])
  })
  it('launching it forgets what kept a step of it from starting before', () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps)
    rewrite(steps[0]!, (record, at) => noteNotStarted(record, 'alone', { reason: 'It has no commits.' }, at))
    launchChainByPerson(PERSON, env, chain)
    expect(loadSpec(env, steps[0]!).record.notStarted).toBeUndefined()
  })
  it('holds the plan when a step of it stays saved, or it would start the same one again by itself', async () => {
    const steps = [saved(), saved('Import')], chain = plan(...steps)
    launchChainByPerson(PERSON, env, chain)
    for (const [index, id] of steps.entries()) { rewrite(id, (record, at) => startBuilding(record, 'alone', at, `builder-${index}`)); writeSpecWorkspace(env.projectHome, id, { createdAt: '2026-12-22T10:00:00.000Z', repositories: [checkout('shared')] }) }
    rewrite(steps[0]!, record => ({ ...record, state: 'delivered' }))
    const { record, held } = await undo(steps[1]!)
    expect([record.state, held]).toEqual(['saved', loadChain(env, chain).name])
    // As when they hold it themselves: it is their own act, so nothing asks for them.
    expect([loadChain(env, chain).state, loadChain(env, chain).heldReason, ports.chainMoved.mock.calls.length]).toEqual(['held', undefined, 1])
  })
  it('is all of it or nothing: the chain goes on when one of its steps gets work on the way', async () => {
    const steps = [saved('Export the customers', 'alone'), saved('Import', 'alone')], chain = plan(...steps)
    launchChainByPerson(PERSON, env, chain)
    rewrite(steps[0]!, (record, at) => startBuilding(record, 'alone', at, 'builder'))
    writeSpecWorkspace(env.projectHome, steps[0]!, { createdAt: '2026-12-22T10:00:00.000Z', repositories: [checkout('one')] })
    // The first look finds nothing done, and the next one does. Meanwhile they give it another name in another window.
    ports.leftovers.mockResolvedValueOnce([]).mockImplementation(async () => { updateChain(env, chain, { name: 'Out and in' }); return ['export.js'] })
    await expect(undoPlan(PERSON, env, chain, ports)).rejects.toMatchObject({ code: 'being-built' })
    expect([loadChain(env, chain).state, loadChain(env, chain).name, steps.map(id => now(id).state)]).toEqual(['running', 'Out and in', ['building', 'saved']])
    ports.leftovers.mockResolvedValue([])
    expect((await undoPlan(PERSON, env, chain, ports)).records.map(({ state }) => state)).toEqual(['intent', 'intent'])
    expect(loadChain(env, chain).state).toBe('draft')
  })
})
