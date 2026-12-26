import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PERSON } from '../../specs/domain/spec-history'
import type { RestFailure, SpecRecord, SpecState } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { setDefiningHost, type DefiningHost } from './harness-hosts'
import { presentIntent } from './intent-service'
import { summaryOf } from './intent-shown'
import { presentPlanStep } from './plan-service'
import { REST_KEY, askForRest, restNews, restNotWritten, restTakenBack } from './rest-service'

const LATER = ['Import them from a file.', 'Send the list by mail.'], TEXT = 'Define this too:\n1. Import them from a file.\n2. Send the list by mail.'
let root: string, env: BuildEnv
const host = { busy: vi.fn(() => false), takesMessages: vi.fn(() => true), tell: vi.fn(async () => true), ask: vi.fn<DefiningHost['ask']>(() => true), isWaiting: vi.fn(() => false), isTakenBack: vi.fn(() => false), goOn: vi.fn(() => false), wroteSince: vi.fn(() => false) }
const intent = (over: object = {}): SpecRecord => presentIntent(PERSON, env, { conversationId: 'conv' }, { title: 'Export customers', problem: 'P', outcome: 'O', criteria: [{ text: 'There is a button.' }], later: LATER, ...over }, 'agent').record
const now = (id: number): SpecRecord => loadSpec(env, id).record
const rest = (id: number) => summaryOf(env, now(id)).rest
const put = (id: number, state: SpecState): void => { changeSpec(PERSON, env, id, record => ({ ...record, state })) }
const press = (id: number): void => askForRest(env, id, TEXT, { language: 'en' })
const ends = (why: RestFailure = 'unfinished') => restNotWritten(env, 'conv', () => why).map(({ id }) => id)
const code = (act: () => unknown): string | undefined => { try { act(); return undefined } catch (error) { return (error as { code?: string }).code } }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  vi.resetAllMocks()
  host.takesMessages.mockReturnValue(true); host.ask.mockReturnValue(true)
  setDefiningHost(host)
})
afterEach(() => { setDefiningHost(null); fs.rmSync(root, { recursive: true, force: true }) })

describe('what comes after an Intent, defined too', () => {
  it('can be asked for while there is something, and somebody to write it', () => {
    const { id } = intent()
    expect(rest(id)).toEqual({ state: 'offered' })
    host.takesMessages.mockReturnValue(false)
    expect(rest(id)).toBeUndefined()
    expect(code(() => press(id))).toBe('invalid-state')
    host.takesMessages.mockReturnValue(true)
    // Another computer has it, or it is agreed to already: here nobody asks for it.
    const ownership = new FakeOwnership()
    ownership.away.set(`#${id}`, 'the laptop')
    env = { ...env, ownership } as BuildEnv
    expect(rest(id)).toBeUndefined()
    expect(code(() => press(id))).toBe('built-elsewhere')
    env = { ...env, ownership: undefined } as BuildEnv
    for (const state of ['saved', 'building', 'stopped', 'delivered', 'discarded'] as const) {
      put(id, state)
      expect(rest(id), state).toBeUndefined()
      expect(code(() => press(id)), state).toBe('not-an-intent')
    }
    expect(host.ask).not.toHaveBeenCalled()
  })
  it('is not there when nothing comes after it, nor when nobody defined it in a mission', () => {
    const { id } = intent({ later: [] }), alone = presentIntent(PERSON, env, {}, { title: 'Print', outcome: 'O', later: LATER }, 'person').record.id
    expect([rest(id), rest(alone)]).toEqual([undefined, undefined])
    expect([code(() => press(id)), code(() => press(alone))]).toEqual(['changed-since', 'invalid-state'])
  })

  it('is said in its mission as something of theirs, once, and is being written from then on, also with their yes', () => {
    const { id } = intent()
    press(id)
    expect(host.ask).toHaveBeenCalledWith('conv', TEXT, expect.stringMatching(new RegExp(`^${REST_KEY}${id}:`)), { language: 'en' })
    expect(rest(id)).toEqual({ state: 'writing' })
    press(id)
    expect(host.ask).toHaveBeenCalledTimes(1)
    // Nothing of the Intent changes by asking.
    expect(now(id)).toMatchObject({ state: 'intent', later: LATER })
    for (const state of ['saved', 'building'] as const) { put(id, state); expect(rest(id), state).toEqual({ state: 'writing' }) }
  })
  it('stays as it was when it could not be said', () => {
    const { id } = intent()
    host.ask.mockReturnValueOnce(false)
    expect(code(() => press(id))).toBe('invalid-state')
    expect(rest(id)).toEqual({ state: 'offered' })
    host.ask.mockImplementationOnce(() => { throw new Error('its queue is full') })
    expect(() => press(id)).toThrow('its queue is full')
    expect(rest(id)).toEqual({ state: 'offered' })
  })

  it('is told to its agent as its turn begins, and not before it has the message', () => {
    const { id } = intent()
    expect(restNews(env, 'conv')).toEqual({ text: '', again: [] })
    press(id)
    host.isWaiting.mockReturnValue(true)
    expect(restNews(env, 'conv').text).toBe('')
    host.isWaiting.mockReturnValue(false)
    const { text, again } = restNews(env, 'conv')
    expect(text).toContain(`Spec ${id} is step 1 just as it stands`)
    expect(text).toContain('1. Import them from a file.\n2. Send the list by mail.')
    expect(again).toEqual([])
    expect(restNews(env, 'another').text).toBe('')
    // Given up meanwhile: there is nothing to go on from.
    put(id, 'discarded')
    expect(restNews(env, 'conv').text).toBe('')
  })
  it('goes after the last step when it is one of a plan', () => {
    const first = intent({ later: [] }), second = presentPlanStep(PERSON, env, 'conv', 2, { title: 'Import customers', outcome: 'O', later: LATER }, 'agent', 'Customers').record
    expect(rest(second.id)).toEqual({ state: 'offered' })
    press(second.id)
    const { text } = restNews(env, 'conv')
    expect(text).toContain(`Spec ${second.id} is step 2 just as it stands`)
    expect(text).toContain('{ steps: [{ step: 3, takes: [1]')
    expect(rest(first.id)).toBeUndefined()
  })

  it('says why it was not written, and is asked for again', () => {
    const { id } = intent()
    press(id)
    // It has not begun with it: it still will.
    host.isWaiting.mockReturnValue(true)
    expect(ends()).toEqual([])
    host.isWaiting.mockReturnValue(false)
    expect(ends('quota')).toEqual([id])
    expect(rest(id)).toEqual({ state: 'failed', why: 'quota' })
    expect(ends('stopped')).toEqual([])
    // Whatever they write next, its agent takes it up.
    expect(restNews(env, 'conv')).toMatchObject({ text: expect.stringContaining('just as it stands'), again: [{ id }] })
    expect(rest(id)).toEqual({ state: 'writing' })
    ends('provider')
    press(id)
    expect(host.ask).toHaveBeenCalledTimes(2)
    expect(rest(id)).toEqual({ state: 'writing' })
  })
  it('is not taken up by itself once they stopped its agent', () => {
    const { id } = intent()
    press(id)
    ends('stopped')
    expect(restNews(env, 'conv')).toEqual({ text: '', again: [] })
    expect(rest(id)).toEqual({ state: 'failed', why: 'stopped' })
  })
  it('goes on where it was when it only waits for the network', () => {
    const { id } = intent()
    press(id); ends('network')
    host.goOn.mockReturnValueOnce(true)
    press(id)
    expect(host.goOn).toHaveBeenCalledWith('conv')
    expect(host.ask).toHaveBeenCalledTimes(1)
    expect(rest(id)).toEqual({ state: 'writing' })
    // It waits no more: it is said again.
    ends('network'); press(id)
    expect(host.ask).toHaveBeenCalledTimes(2)
  })
  it('is offered as before when they take the message back', () => {
    const { id } = intent()
    press(id)
    expect(restTakenBack(env, 'conv')).toEqual([])
    host.isTakenBack.mockReturnValue(true)
    expect(restTakenBack(env, 'conv').map(record => record.id)).toEqual([id])
    expect(rest(id)).toEqual({ state: 'offered' })
  })
})
