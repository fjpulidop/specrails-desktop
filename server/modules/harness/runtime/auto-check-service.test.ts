import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { applyReaderPass, proposeIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, specHash, summarizeSpec, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { refuseDuringAutoCheck, startAutoCheck, stopAutoCheck } from './auto-check-service'
import { presentIntent, type ReaderDeps } from './intent-service'
import { shownIntent, whenRead } from './intent-shown'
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
const vague = (wording: string) => [{ about: 'criterion', criterion: 'C1', text: 'Vague.', suggestion: wording }]
const untilAborted = (request: PureModelRequest) => new Promise<object[]>((_, reject) => { request.signal!.addEventListener('abort', () => reject(new Error('aborted'))) })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-check-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  steps = []; asked = []; answers = []
  id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export', problem: 'By hand.', outcome: 'A CSV.', criteria: [{ text: 'There is a button.' }] }, 'agent').record.id
})
afterEach(async () => { await stopAutoCheck(env, id, 'person'); fs.rmSync(root, { recursive: true, force: true }) })

describe('Auto Check', () => {
  it('reads, settles, reads once more what that changed, and saves', async () => {
    answers = [[...vague('One.'), { about: 'question', text: 'Which columns?', who: 'project' }], []]
    const started = run()
    expect(started.record.autoCheck).toMatchObject({ state: 'running', pass: 0 })
    await started.done
    expect(asked).toHaveLength(2)
    expect(now()).toMatchObject({ state: 'saved', criteria: [{ id: 'C1', text: 'One.', accepted: true }], openQuestions: [{ question: 'Which columns?', delegated: true }], autoCheck: { state: 'saved', pass: 2 } })
    // Every reading is told as it starts, so the count is on screen while it lasts.
    expect(steps.map(step => step.autoCheck!.pass)).toEqual([0, 1, 1, 2, 2, 2])
  })
  it('does not read again when nothing was reworded', async () => {
    answers = [[{ about: 'question', text: 'Which columns?', who: 'builder' }]]
    await run().done
    expect(asked).toHaveLength(1)
    expect(now()).toMatchObject({ state: 'saved', autoCheck: { pass: 1 } })
  })
  it('reads twice at most, and takes what the last reading suggests', async () => {
    answers = [vague('One.'), vague('Another.'), vague('Yet another.')]
    await run().done
    expect(asked).toHaveLength(2)
    expect(now()).toMatchObject({ state: 'saved', criteria: [{ text: 'Another.' }], autoCheck: { state: 'saved', pass: 2, maxPasses: 2 } })
  })
  it('stops at what only the person can answer, asked of them on the card', async () => {
    answers = [[{ about: 'question', text: 'Who may see it?', who: 'person' }]]
    await run().done
    expect(now()).toMatchObject({ state: 'intent', openQuestions: [{ question: 'Who may see it?' }], autoCheck: { state: 'needs-you', reason: 'marks', pass: 1 } })
    expect(summarizeSpec(now()).autoCheck).toEqual({ state: 'needs-you', pass: 1, maxPasses: 2, reason: 'marks' })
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
  it('settles what was already marked without another reading, when nothing changed since', async () => {
    changeSpec(PERSON, env, id, (record, at) => applyReaderPass(record, [{ about: 'question', text: 'Which columns?', who: 'builder' }], specHash, at))
    await run().done
    expect(asked).toHaveLength(0)
    expect(now()).toMatchObject({ state: 'saved', openQuestions: [{ question: 'Which columns?', delegated: true }] })
  })
  it('stops when the person says so, and keeps what it settled; meanwhile nobody else reads or saves', async () => {
    answers = [untilAborted]
    run()
    expect(run().record.autoCheck).toMatchObject({ state: 'running' })
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    expect(() => refuseDuringAutoCheck(env, id)).toThrow(expect.objectContaining({ code: 'auto-checking' }))
    await stopAutoCheck(env, id, 'person')
    expect(now()).toMatchObject({ state: 'intent', criteria: [{ accepted: true }], autoCheck: { state: 'stopped', reason: 'person', pass: 1 } })
    expect(() => refuseDuringAutoCheck(env, id)).not.toThrow()
  })
  it('gives way to an edit made while it was being read', async () => {
    answers = [async () => { await new Promise(resolve => setTimeout(resolve, 5)); changeSpec(PERSON, env, id, (record, at) => proposeIntent(record, { title: 'Mine' }, 'person', at)); return vague('One.') }]
    await run().done
    expect(now()).toMatchObject({ state: 'intent', title: 'Mine', criteria: [{ text: 'There is a button.' }], autoCheck: { state: 'stopped', reason: 'edited' } })
  })
  it('writes nothing on the Spec of another computer that took its number meanwhile', async () => {
    answers = [untilAborted]
    const { done } = run()
    const theirs: SpecRecord = { ...now(), title: 'Theirs', createdAt: '2026-12-01T00:00:00.000Z', autoCheck: { state: 'needs-you', reason: 'marks', pass: 2, maxPasses: 2, startedAt: '', changes: [] } }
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
    const left = { ...now(), autoCheck: { state: 'running' as const, pass: 2, maxPasses: 2, startedAt: '', changes: [] } }
    expect(shownIntent(env, left).autoCheck).toMatchObject({ state: 'stopped', reason: 'interrupted', pass: 2 })
  })
  it('did not fail when it was closing that cut it', async () => {
    answers = [async () => { beginAppProcessQuiescence(); throw new Error('cut') }, new Error('cut')]
    try {
      await run().done
      expect(shownIntent(env, now()).autoCheck).toMatchObject({ state: 'stopped', reason: 'interrupted' })
      expect(now().reading?.state).not.toBe('failed')
    } finally { resetProcessAdmissionForTests() }
  })
  it('lets whoever waits for the reading go on once it has ended', async () => {
    answers = [untilAborted]
    run()
    const waited = whenRead(env, id).then(() => now().autoCheck!.state)
    await stopAutoCheck(env, id, 'person')
    expect(await waited).toBe('stopped')
  })
})
