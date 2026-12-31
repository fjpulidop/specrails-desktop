import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { proposeIntent } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import { startAutoCheck, stopAutoCheck } from './auto-check-service'
import type { BuildEnv } from './build-service'
import { chainView, createChain, dissolveChain, loadChain, updateChain, type ChainView } from './chain-service'
import { presentIntent, type ReaderDeps } from './intent-service'
import { startPlanAutoCheck, stopPlanAutoCheck } from './plan-auto-check-service'
import type { PureModelRequest, PureModelResult } from './pure-model'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv, ids: number[], chainId: string, moves: ChainView[]
let read: (request: PureModelRequest, nth: number) => Promise<object[]>
let asked: number
const usage = { model: 'm', provider: 'claude', costUsd: 0.01, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }
const deps = (): ReaderDeps => ({ projectId: 'p1', project: { slug: 'proj', path: root }, provider: 'claude', model: 'sonnet', runModel: vi.fn(async (request: PureModelRequest): Promise<PureModelResult> => ({ ...usage, text: JSON.stringify({ marks: await read(request, ++asked) }) })) })
const start = () => startPlanAutoCheck(env, chainId, { readerOf: deps, onStep: (_change: SpecChange) => undefined, onMove: chain => { moves.push(chainView(env, chain)) } })
const intent = (title: string, over: object = {}): number => presentIntent(PERSON, env, {}, { title, problem: 'P', outcome: 'O', criteria: [{ text: `${title} is there.` }], ...over }, 'agent').record.id
const states = (): string[] => ids.map(id => loadSpec(env, id).record.state)
const shown = (): ChainView => chainView(env, loadChain(env, chainId))
const untilAborted = (request: PureModelRequest) => new Promise<object[]>((_, reject) => { request.signal!.addEventListener('abort', () => reject(new Error('aborted'))) })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-auto-check-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  moves = []; asked = 0; read = async () => []
  ids = [intent('One'), intent('Two'), intent('Three')]
  chainId = createChain(env, { name: 'Plan', specs: ids }).id
})
afterEach(async () => { try { await stopPlanAutoCheck(env, chainId) } catch { /* dissolved */ } fs.rmSync(root, { recursive: true, force: true }) })

describe('Auto Check of a whole plan', () => {
  it('goes through every Intent in order, saves each one and launches nothing', async () => {
    read = async (_request, nth) => nth === 1 ? [{ about: 'question', text: 'Which?', who: 'builder' }] : []
    const { done } = start()
    expect(shown().autoCheck).toMatchObject({ state: 'running', total: 3 })
    await done
    expect(states()).toEqual(['saved', 'saved', 'saved'])
    expect(moves.map(move => [move.autoCheck!.state, move.autoCheck!.current, move.autoCheck!.done])).toEqual([['running', ids[0], 0], ['running', ids[1], 1], ['running', ids[2], 2], ['done', undefined, 3]])
    expect(shown()).toMatchObject({ state: 'draft', standing: 'ready', autoCheck: { state: 'done', left: [] }, members: [{ autoCheck: { state: 'saved', pass: 1, settled: { accepted: 1, delegated: 1 } } }, {}, {}] })
    expect(start).toThrow('already saved')
  })
  it('leaves an Intent that needs the person and goes on with the next', async () => {
    changeSpec(PERSON, env, ids[0]!, (record, at) => proposeIntent(record, { outcome: '' }, 'person', at))
    read = async (_request, nth) => nth === 1 ? [{ about: 'coverage', text: 'Something is missing.' }] : []
    await start().done
    expect(states()).toEqual(['intent', 'intent', 'saved'])
    expect(shown()).toMatchObject({ autoCheck: { state: 'done', left: [ids[0], ids[1]] }, members: [{}, { autoCheck: { state: 'needs-you' } }, {}] })
  })
  it('stops as a whole, from the plan or from the Spec it is on', async () => {
    read = request => untilAborted(request)
    const first = start()
    expect(start().done).toBe(first.done)
    await vi.waitFor(() => expect(asked).toBe(1))
    await stopPlanAutoCheck(env, chainId)
    expect(shown().autoCheck).toMatchObject({ state: 'stopped', left: ids })
    const again = start()
    await vi.waitFor(() => expect(asked).toBe(2))
    await stopAutoCheck(env, ids[0]!, 'person')
    await again.done
    expect(asked).toBe(2)
    expect(shown().autoCheck).toMatchObject({ state: 'stopped' })
  })
  it('goes on after an Intent that was edited under it', async () => {
    read = (request, nth) => nth === 1 ? untilAborted(request) : Promise.resolve([])
    const { done } = start()
    await vi.waitFor(() => expect(asked).toBe(1))
    await stopAutoCheck(env, ids[0]!, 'edited')
    await done
    expect(states()).toEqual(['intent', 'saved', 'saved'])
  })
  it('does not go on when Specrails cannot have an Intent read', async () => {
    read = async () => { throw new Error('no provider') }
    await start().done
    expect(states()).toEqual(['intent', 'intent', 'intent'])
    expect(shown().autoCheck).toMatchObject({ state: 'failed', left: ids })
    expect(loadSpec(env, ids[1]!).record.autoCheck).toBeUndefined()
  })
  it('begins no other when it was closing that cut the one it was on', async () => {
    read = async () => { beginAppProcessQuiescence(); throw new Error('cut') }
    try { await start().done } finally { resetProcessAdmissionForTests() }
    expect(loadSpec(env, ids[1]!).record.autoCheck).toBeUndefined()
  })
  it('follows the plan as it changes, joins an Auto Check that already runs, and ends with a dissolved plan', async () => {
    let release = (): void => undefined
    read = (_request, nth) => nth === 1 ? new Promise(resolve => { release = () => resolve([]) }) : Promise.resolve([])
    startAutoCheck(PERSON, env, ids[0]!, deps(), () => undefined)
    await vi.waitFor(() => expect(asked).toBe(1))
    const { done } = start()
    updateChain(env, chainId, { specs: [ids[0]!, ids[2]!] })
    release()
    await done
    expect(states()).toEqual(['saved', 'intent', 'saved'])
    ids = [intent('Four'), intent('Five')]
    chainId = createChain(env, { name: 'Other', specs: ids }).id
    read = () => new Promise(resolve => { release = () => resolve([]) })
    asked = 0
    const other = start()
    await vi.waitFor(() => expect(asked).toBe(1))
    dissolveChain(env, chainId)
    release()
    await other.done
    expect(states()).toEqual(['saved', 'intent'])
  })
})
