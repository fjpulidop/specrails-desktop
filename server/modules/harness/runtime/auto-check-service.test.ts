import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { proposeIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, summarizeSpec, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { refuseDuringAutoCheck, startAutoCheck, stopAutoCheck } from './auto-check-service'
import { shownIntent } from './intent-shown'
import { presentIntent, type ReaderDeps } from './intent-service'
import type { PureModelRequest, PureModelResult } from './pure-model'
import { PERSON } from '../../specs/domain/spec-history'

let root: string
let env: SpecRecordsEnv
let id: number
let steps: SpecRecord[]
let asked: PureModelRequest[]
type Answer = object[] | Error | ((request: PureModelRequest) => Promise<object[]>)
let answers: Answer[]
const usage = { model: 'm', provider: 'claude', costUsd: 0.01, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }
const deps = (): ReaderDeps => ({ projectId: 'p1', project: { slug: 'proj', path: root }, provider: 'claude', model: 'sonnet', runModel: vi.fn(async (request: PureModelRequest): Promise<PureModelResult> => {
  asked.push(request)
  const next = answers.shift() ?? []
  if (next instanceof Error) throw next
  return { ...usage, text: JSON.stringify({ marks: typeof next === 'function' ? await next(request) : next }) }
}) })
const run = () => startAutoCheck(PERSON, env, id, deps(), (change: SpecChange) => { steps.push(change.record) })
const now = (): SpecRecord => loadSpec(env, id).record
const vague = (n: number) => [{ about: 'criterion', criterion: 'C1', text: 'Vague.', suggestion: `Wording ${n}.` }]
const untilAborted = (request: PureModelRequest) => new Promise<object[]>((_, reject) => { request.signal!.addEventListener('abort', () => reject(new Error('aborted'))) })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-check-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  steps = []; asked = []; answers = []
  id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export', problem: 'By hand.', outcome: 'A CSV.', criteria: [{ text: 'There is a button.' }], openQuestions: [{ question: 'Comma?' }] }, 'agent').record.id
})
afterEach(async () => { await stopAutoCheck(env, id, 'person'); fs.rmSync(root, { recursive: true, force: true }) })

describe('Auto Check', () => {
  it('reads, settles and reads again what is new until nothing is marked, and saves', async () => {
    answers = [[...vague(1), { about: 'question', text: 'Which columns?' }], []]
    const started = run()
    expect(started.record.autoCheck).toMatchObject({ state: 'running', pass: 0 })
    await started.done
    expect(asked).toHaveLength(2)
    expect(now()).toMatchObject({ state: 'saved', criteria: [{ id: 'C1', text: 'Wording 1.', accepted: true }], openQuestions: [{ question: 'Comma?', delegated: true }, { question: 'Which columns?', delegated: true }], autoCheck: { state: 'saved', pass: 2 } })
    // Every reading is told as it starts, so the count is on screen while it lasts.
    expect(steps.map(step => step.autoCheck!.pass)).toEqual([0, 1, 1, 2, 2, 2])
  })
  it('does not read again when all the reader left were questions', async () => {
    answers = [[{ about: 'question', text: 'Which columns?' }]]
    await run().done
    expect(asked).toHaveLength(1)
    expect(now()).toMatchObject({ state: 'saved', autoCheck: { pass: 1 } })
  })
  it('stops after four readings with the last suggestions left for the person', async () => {
    answers = [vague(1), vague(2), vague(3), vague(4), vague(5)]
    await run().done
    expect(asked).toHaveLength(4)
    expect(now()).toMatchObject({ state: 'intent', criteria: [{ text: 'Wording 3.' }], autoCheck: { state: 'needs-you', reason: 'passes', pass: 4 } })
    expect(summarizeSpec(now()).autoCheck).toEqual({ state: 'needs-you', pass: 4, maxPasses: 4, reason: 'passes' })
    // Once the person goes on by themselves, how it ended is not news any more.
    await new Promise(resolve => setTimeout(resolve, 5))
    changeSpec(PERSON, env, id, (record, at) => proposeIntent(record, { title: 'Export it' }, 'person', at))
    expect(summarizeSpec(now()).autoCheck).toBeUndefined()
  })
  it('stops at a mark it has no wording for', async () => {
    answers = [[{ about: 'coverage', text: 'Nothing says it downloads.' }]]
    await run().done
    expect(now()).toMatchObject({ state: 'intent', autoCheck: { state: 'needs-you', reason: 'marks' } })
  })
  it('stops when the person says so, and keeps what it settled; meanwhile nobody else reads or saves', async () => {
    answers = [untilAborted]
    run()
    expect(run().record.autoCheck).toMatchObject({ state: 'running' })
    expect(asked).toHaveLength(1)
    expect(() => refuseDuringAutoCheck(env, id)).toThrow(expect.objectContaining({ code: 'auto-checking' }))
    await stopAutoCheck(env, id, 'person')
    expect(now()).toMatchObject({ state: 'intent', criteria: [{ accepted: true }], autoCheck: { state: 'stopped', reason: 'person', pass: 1 } })
    expect(() => refuseDuringAutoCheck(env, id)).not.toThrow()
  })
  it('gives way to an edit made while it was being read', async () => {
    answers = [async () => { await new Promise(resolve => setTimeout(resolve, 5)); changeSpec(PERSON, env, id, (record, at) => proposeIntent(record, { title: 'Mine' }, 'person', at)); return vague(1) }]
    await run().done
    expect(now()).toMatchObject({ state: 'intent', title: 'Mine', criteria: [{ text: 'There is a button.' }], autoCheck: { state: 'stopped', reason: 'edited' } })
  })
  it('writes nothing on the Spec of another computer that took its number meanwhile', async () => {
    answers = [untilAborted]
    const { done } = run()
    const theirs: SpecRecord = { ...now(), title: 'Theirs', createdAt: '2026-12-01T00:00:00.000Z', autoCheck: { state: 'needs-you', reason: 'marks', pass: 2, maxPasses: 4, startedAt: '', changes: [] } }
    // As the number is given away: it is told to stop, and the other one is written before it has done so.
    const stopped = stopAutoCheck(env, id, 'edited')
    writeSpecRecord(env.projectHome, { ...now(), id: 9 })
    writeSpecRecord(env.projectHome, theirs)
    await Promise.all([stopped, done])
    expect(now()).toEqual(theirs)
    expect(steps.some(step => step.title === 'Theirs')).toBe(false)
  })
  it('says when it was Specrails that failed', async () => {
    answers = [new Error('no network'), new Error('no network')]
    await run().done
    expect(now().autoCheck).toMatchObject({ state: 'failed', reason: 'specrails', detail: expect.stringContaining('no network') })
  })
  it('shows as interrupted one that was running when the server closed', () => {
    const left = { ...now(), autoCheck: { state: 'running' as const, pass: 2, maxPasses: 4, startedAt: '', changes: [] } }
    expect(shownIntent(env, left).autoCheck).toMatchObject({ state: 'stopped', reason: 'interrupted', pass: 2 })
  })
})
