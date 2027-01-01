import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { acceptCriteria, applyReaderPass, closeSpec, markDelivered, saveSpec, setRule, startBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { readSpecChain, specRecordDir, writeSpecChain } from '../../specs/runtime/spec-record-store'
import { restoreTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import { RAIL_TEXTS } from '../domain/supervisor'
import type { BuildEnv } from './build-service'
import { presentIntent } from './intent-service'
import { PLAN_KEPT, closeMergedSpecs, noteDelivery, noteHarnessOutcome, noteLateChecks, railLog, readRailState, resetRailState, superviseRails, wakeConflictedDeliveries, writeRailState, type ConversationFacts, type RailPorts } from './rail-supervisor'
import { startRailSupervisor } from './rail-ports'
import { personJoined } from './start-build'
import { storeVerification, writeSpecWorkspace } from './spec-workspace'
import type { CiState } from '../domain/supervisor'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv, content: string, clock: number
let talks: Array<{ kind: 'say' | 'note' | 'interrupt'; to: string; text?: string; key?: string }>
let conversations: Record<string, ConversationFacts>
let ciAnswer: { state: CiState; head?: string; detail?: string }
let capacity: number
let mergedUrls: Set<string>
let closedUrls: Set<string>
let deliveringNow: Set<number>
/** By conversation, why nobody can go on in it. */
let unattended: Record<string, ReturnType<NonNullable<RailPorts['unattended']>>>
const base = (over: Partial<ConversationFacts> = {}): ConversationFacts => ({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 0.5, turnsEnded: 0, ...over })

function ports(): RailPorts {
  return { projects: () => [{ projectId: 'p1', env }], conversation: id => conversations[id], unattended: id => unattended[id] ?? null, capacity: () => capacity, now: () => new Date(clock += 1000),
    say: (to, text, key) => { if (!talks.some(talk => talk.key === key)) talks.push({ kind: 'say', to, text, key }) }, note: (to, text) => { talks.push({ kind: 'note', to, text }) },
    interrupt: vi.fn(async to => { talks.push({ kind: 'interrupt', to }) }), ci: vi.fn(async () => ciAnswer), pullRequest: vi.fn(async (_project: string, url: string) => mergedUrls.has(url) ? 'merged' as const : closedUrls.has(url) ? 'closed' as const : 'open' as const), changed: vi.fn(), moved: vi.fn(), delivering: (_project: string, id: number) => deliveringNow.has(id) }
}
function rail(conversationId: string, mode: SpecMode = 'alone', savedAt = '2026-12-18T10:00:00.000Z'): number {
  const id = presentIntent(PERSON, env, { conversationId }, { title: `Spec of ${conversationId}`, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), savedAt), mode, at, conversationId))
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'spec/x' }], createdAt: savedAt })
  conversations[conversationId] = base()
  return id
}
const said = (about: string): number => talks.filter(talk => talk.kind === 'say' && talk.key?.includes(`:${about}:`)).length
const codes = (id: number): string[] => railLog(env, id).log.map(line => line.code)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-supervisor-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  content = 'c1'; clock = Date.parse('2026-12-18T12:00:00.000Z'); talks = []; conversations = {}; ciAnswer = { state: 'none' }; capacity = 3; mergedUrls = new Set(); closedUrls = new Set(); deliveringNow = new Set(); unattended = {}
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => content) } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('a rail whose mission nobody can go on in', () => {
  const ELSEWHERE = { rule: 'missionElsewhere' as const, reason: 'Its mission goes on in Tower, so nobody builds it here.' }, ARCHIVED = { rule: 'missionArchived' as const, reason: 'Its mission was archived, so nobody goes on building it.' }

  it('stops once and says why, instead of saying for ever that it goes on, and leaves its place to the next one', async () => {
    capacity = 1
    const gone = rail('conv-1', 'alone', '2026-12-18T09:00:00.000Z'), next = rail('conv-2')
    const p = ports(), changed = vi.fn()
    p.changed = changed
    await superviseRails(p)
    expect([codes(gone), codes(next)]).toEqual([['started'], ['waiting-queue']])
    // Another computer has it: there is no conversation here to look at.
    delete conversations['conv-1']; unattended['conv-1'] = ELSEWHERE; talks = []
    for (let pass = 0; pass < 4; pass++) await superviseRails(p)
    expect(loadSpec(env, gone).record).toMatchObject({ state: 'stopped', stop: ELSEWHERE })
    expect(codes(gone)).toEqual(['started', 'stopped'])
    expect(changed.mock.calls.filter(([, change]) => change.record.id === gone)).toHaveLength(1)
    // Nobody is asked to leave written where it was, and the other one starts.
    expect(talks.filter(({ to }) => to === 'conv-1')).toEqual([])
    expect(codes(next)).toContain('started')
  })

  it('an archived one lets the turn that runs end, also a delivery, and then stops', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    unattended['conv-1'] = ARCHIVED; conversations['conv-1'] = base({ turnLive: true })
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 }); deliveringNow.add(id)
    await superviseRails(p)
    expect(loadSpec(env, id).record.state).toBe('building')
    deliveringNow.clear()
    await superviseRails(p)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: ARCHIVED })
    expect(codes(id)).toEqual(['started', 'stopped'])
  })

  it('one that comes back in a moment is waited for, and goes on where it was', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    // On its way here: nothing can be said yet, and nobody has to do anything.
    delete conversations['conv-1']
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    await superviseRails(p)
    expect([loadSpec(env, id).record.state, codes(id)]).toEqual(['building', ['started', 'continued']])
  })

  it('what it delivered stays delivered: its place is free when its checks fail, and nobody is said to have been woken', async () => {
    capacity = 1
    const id = rail('conv-1', 'alone', '2026-12-18T09:00:00.000Z'), next = rail('conv-2'), live = rail('conv-3', 'live'), p = ports()
    await superviseRails(p)
    for (const [index, one] of [id, live].entries()) changeSpec(PERSON, env, one, (record, at) => markDelivered(record, { branch: `spec/${index}`, prUrl: `https://example.test/pr/${index}`, commit: 'sha1' }, at))
    clock = Date.now(); talks = []
    for (const conversation of ['conv-1', 'conv-3']) { delete conversations[conversation]; unattended[conversation] = ELSEWHERE }
    ciAnswer = { state: 'pending' }
    await superviseRails(p)
    ciAnswer = { state: 'conflict', head: 'sha1', detail: 'lint' }
    await superviseRails(p); await superviseRails(p)
    expect(loadSpec(env, id).record.state).toBe('delivered')
    expect(codes(id)).toEqual(['started', 'waiting-ci', 'ended-mission'])
    expect(codes(next)).toContain('started')
    expect(await wakeConflictedDeliveries(p)).toEqual([])
    expect(talks.filter(({ to }) => to !== 'conv-2')).toEqual([])
    // With its mission back, whoever delivered it is woken for the same conflict.
    unattended = {}
    expect((await wakeConflictedDeliveries(p)).map(item => item.id).sort()).toEqual([id, live].sort())
  })
})

describe('the supervisor, running over the rails', () => {
  it('gives a rail its first turn, leaves it alone while it works, and tells it to go on when a turn ends without a delivery', async () => {
    const id = rail('conv-1')
    rail('conv-live', 'live')
    const p = ports()
    expect((await superviseRails(p)).map(item => [item.id, item.action.kind])).toEqual([[id, 'tell']])
    expect(talks).toMatchObject([{ kind: 'say', to: 'conv-1', text: expect.stringContaining('You are alone on it until it is delivered') }])
    conversations['conv-1'] = base({ turnLive: true })
    await superviseRails(p)
    expect(talks).toHaveLength(1)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    content = 'c2'
    await superviseRails(p)
    expect(talks.at(-1)).toMatchObject({ kind: 'say', text: expect.stringContaining('You have neither delivered nor stopped') })
    // The same pass again says nothing new: one message per turn that ended.
    await superviseRails(p)
    expect(said('continue')).toBe(1)
    expect(codes(id)).toEqual(['started', 'continued', 'continued'])
    expect(readRailState(env, id)).toMatchObject({ started: true, turnsSeen: 1, idleTurns: 0, lastContent: 'c2' })
  })

  it('goes on each time the app was closed in the middle of a turn, and counts what that turn had worked', async () => {
    const id = rail('conv-1'), p = ports(), minutes = (count: number): void => { clock += count * 60_000 }
    /** The app closes while its agent works, and opens again: the turn is over and nothing says that it ended. */
    const closed = (): void => { conversations['conv-1'] = base({ workedMs: 0 }); writeRailState(env, id, { ...readRailState(env, id)!, said: { ...readRailState(env, id)!.said!, run: 'another' } }) }
    await superviseRails(p)
    for (const time of [1, 2, 3]) {
      conversations['conv-1'] = base({ turnLive: true, workedMs: 0 }); minutes(10)
      await superviseRails(p)
      closed()
      await superviseRails(p); await superviseRails(p)
      expect([said('start'), said('continue')], `closed ${time} times`).toEqual([1, time])
    }
    expect(readRailState(env, id)!.cut).toMatchObject({ turns: 3 })
    expect(Math.round(readRailState(env, id)!.cut!.workedMs / 60_000)).toBe(30)
    // They count for the time that the Spec has.
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 30, spendUsd: null }, at))
    await superviseRails(p)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'budget' } })
  })

  it('wakes its agent again for the same failing checks when the app was closed while it put them right', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, at))
    ciAnswer = { state: 'failing', head: 'sha1', detail: 'lint' }
    await superviseRails(p); await superviseRails(p)
    expect(said('ci')).toBe(1)
    writeRailState(env, id, { ...readRailState(env, id)!, said: { ...readRailState(env, id)!.said!, run: 'another' } })
    await superviseRails(p); await superviseRails(p)
    expect(said('ci')).toBe(2)
  })

  it('tells whoever shows a rail each time it stands somewhere else, and only then', async () => {
    // Where a rail stands is the supervisor's to know: the Spec does not change when it starts, waits or finishes.
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    expect(p.moved).toHaveBeenCalledTimes(1)
    expect(p.moved).toHaveBeenLastCalledWith('p1', expect.objectContaining({ id }))
    // A pass that does nothing, and one that only repeats a wait already written, say nothing.
    conversations['conv-1'] = base({ turnLive: true })
    await superviseRails(p)
    expect(p.moved).toHaveBeenCalledTimes(1)
    conversations['conv-1'] = base({ held: 'quota', turnsEnded: 1 })
    content = 'c2'
    await superviseRails(p); await superviseRails(p)
    expect(p.moved).toHaveBeenCalledTimes(2)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    // That the wait is over is written once its engine answers: what is said to it now may be refused again.
    await superviseRails(p)
    expect(p.moved).toHaveBeenCalledTimes(2)
    conversations['conv-1'] = base({ turnLive: true, turnsEnded: 1 })
    await superviseRails(p); await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'waiting-quota', 'resumed'])
    expect(p.moved).toHaveBeenCalledTimes(3)
  })

  it('gives its first turn to a rail that was just launched, in its place, without looking at the ones that work', async () => {
    capacity = 2
    const working = rail('conv-1', 'alone', '2026-12-18T09:00:00.000Z')
    const p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    const launched = rail('conv-2'), waits = rail('conv-3', 'alone', '2026-12-18T11:00:00.000Z')
    expect((await superviseRails(p, true)).map(item => [item.id, item.action.kind])).toEqual([[launched, 'tell'], [waits, 'wait']])
    expect([codes(working), codes(launched), codes(waits)]).toEqual([['started'], ['started'], ['waiting-queue']])
    await superviseRails(p)
    expect(codes(working)).toEqual(['started', 'continued'])
  })

  it('lets only as many rails work as there are places, in the order they were saved', async () => {
    capacity = 1
    const second = rail('conv-b', 'alone', '2026-12-18T11:00:00.000Z'), first = rail('conv-a', 'alone', '2026-12-18T10:00:00.000Z')
    const p = ports()
    const pass = await superviseRails(p)
    expect(pass.map(item => [item.id, item.action.kind, 'why' in item.action ? item.action.why : 'about' in item.action ? item.action.about : ''])).toEqual([[first, 'tell', 'start'], [second, 'wait', 'queue']])
    await superviseRails(p)
    expect(codes(second)).toEqual(['waiting-queue'])
    // The first one stops: its place is free.
    changeSpec(PERSON, env, first, (record, at) => ({ ...record, state: 'stopped', updatedAt: at }))
    await superviseRails(p)
    expect(codes(second)).toEqual(['waiting-queue', 'started'])
  })

  it('gives the place that one leaves to the next in line in the same pass, whether it was delivered or stopped', async () => {
    capacity = 1
    const [first, second, third] = ['2026-12-18T09:00:00.000Z', '2026-12-18T10:00:00.000Z', '2026-12-18T11:00:00.000Z'].map((savedAt, index) => rail(`conv-${index + 1}`, 'alone', savedAt)) as [number, number, number], p = ports()
    await superviseRails(p)
    expect([codes(first), codes(second), codes(third)]).toEqual([['started'], ['waiting-queue'], ['waiting-queue']])
    changeSpec(PERSON, env, first, (record, at) => markDelivered(record, { branch: 'spec/1', commit: 'sha1' }, at))
    await superviseRails(p)
    expect([codes(first), codes(second), codes(third)]).toEqual([['started', 'finished'], ['waiting-queue', 'started'], ['waiting-queue']])
    unattended['conv-2'] = { rule: 'missionArchived', reason: 'Its mission was archived.' }
    await superviseRails(p)
    expect([codes(second).at(-1), codes(third)]).toEqual(['stopped', ['waiting-queue', 'started']])
  })

  it('warns once when the budget is nearly used and stops the rail when it is gone, cutting the turn and asking for a last note', async () => {
    const id = rail('conv-1')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 10, spendUsd: null }, at))
    const p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ turnLive: true, workedMs: 9 * 60_000 })
    await superviseRails(p); await superviseRails(p)
    expect(talks.filter(talk => talk.kind === 'note')).toMatchObject([{ text: expect.stringContaining('Most of the time or spend') }])
    conversations['conv-1'] = base({ turnLive: true, workedMs: 10 * 60_000 })
    await superviseRails(p)
    expect(p.interrupt).toHaveBeenCalledExactlyOnceWith('conv-1', 'budget')
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'budget', reason: 'The 10 minutes of work set for this Spec are used up.' } })
    expect(talks.at(-1)).toMatchObject({ kind: 'say', text: expect.stringContaining('record with decide where you are leaving it') })
    expect(p.changed).toHaveBeenCalledTimes(1)
    expect(codes(id)).toEqual(['started', 'warned-budget', 'stopped'])
    // The stop went out with the Spec it changed: it is not told a second time.
    expect(p.moved).toHaveBeenCalledTimes(2)
    // A stopped Spec is no longer a rail.
    const before = talks.length
    await superviseRails(p)
    expect(talks).toHaveLength(before)
  })

  it('stops nothing while Specrails is delivering it: the delivery is not the agent\'s work, and may be about to succeed', async () => {
    const id = rail('conv-1')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 10, spendUsd: null }, at))
    const p = ports()
    await superviseRails(p)
    // The limit is gone, and the gate is running (verification, review, commit).
    conversations['conv-1'] = base({ turnLive: true, workedMs: 11 * 60_000 })
    deliveringNow.add(id)
    expect((await superviseRails(p)).map(item => item.action.kind)).toEqual(['none'])
    expect(talks.some(talk => talk.kind === 'interrupt')).toBe(false)
    expect(loadSpec(env, id).record.state).toBe('building')
    expect(codes(id)).toEqual(['started'])
    // The gate refused it and the work goes on past its limit: now it is stopped.
    deliveringNow.delete(id)
    await superviseRails(p)
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'budget' } })
    expect(codes(id)).toEqual(['started', 'stopped'])
  })

  it('leaves a delivery that succeeded as delivered: the limit then only ends the rail', async () => {
    const id = rail('conv-1')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 10, spendUsd: null }, at))
    const p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ turnLive: true, workedMs: 11 * 60_000 })
    deliveringNow.add(id)
    await superviseRails(p)
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', commit: 'sha1' }, at))
    deliveringNow.delete(id)
    conversations['conv-1'] = base({ turnsEnded: 1, workedMs: 11 * 60_000 })
    await superviseRails(p)
    expect(loadSpec(env, id).record.state).toBe('delivered')
    expect(loadSpec(env, id).record.stop).toBeUndefined()
    expect(codes(id)).not.toContain('stopped')
  })

  it('says to change approach when turns end with nothing changed, and then stops', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    for (let turn = 1; turn <= 7; turn++) { conversations['conv-1'] = base({ turnsEnded: turn }); await superviseRails(p) }
    expect(codes(id)).toEqual(['started', 'continued', 'continued', 'continued', 'warned-no-progress', 'continued', 'continued', 'stopped'])
    expect(loadSpec(env, id).record.stop).toMatchObject({ rule: 'noProgress', reason: '6 turns in a row ended without anything changing.' })
  })

  it('says why its agent cannot work and leaves it, instead of trying again and again', async () => {
    const id = rail('conv-1'), p = ports()
    /** Its agent ends its turn at once with that failure, and is looked at `seconds` later. */
    const fails = async (failure: ConversationFacts['failure'], seconds = 15): Promise<void> => {
      conversations['conv-1'] = base({ turnsEnded: conversations['conv-1'].turnsEnded + 1, ...(failure ? { failure } : {}) })
      clock += seconds * 1000
      await superviseRails(p)
    }
    await superviseRails(p)
    await fails({ code: 'signin', said: 'Please run /login' })
    // It never read what it was to begin with: it is told that again, not that it goes on.
    expect([said('start'), said('continue')]).toEqual([1, 1])
    expect(talks.filter(({ kind }) => kind === 'say').map(({ text }) => text)).toEqual([RAIL_TEXTS.start, RAIL_TEXTS.start])
    await fails({ code: 'signin', said: 'Please run /login' })
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'noProgress', code: 'signin', reason: 'The provider of its agent asks the person to sign in.' } })
    expect(codes(id)).toEqual(['started', 'continued', 'stopped'])
    // There is nobody to ask where the work is left.
    expect(said('stopped')).toBe(0)
  })

  it('gives its agent time before the last try, and forgets what failed as soon as a turn does something', async () => {
    const id = rail('conv-1'), p = ports(), failure = { code: 'failed' as const, said: 'The model does not exist.' }
    const ends = async (over: Partial<ConversationFacts>): Promise<number> => {
      conversations['conv-1'] = base({ turnsEnded: conversations['conv-1'].turnsEnded + 1, ...over })
      await superviseRails(p)
      return talks.filter(({ kind }) => kind === 'say').length
    }
    await superviseRails(p)
    expect([await ends({ failure }), await ends({ failure })]).toEqual([2, 2])
    clock += 30_000; await superviseRails(p)
    expect(talks).toHaveLength(2)
    clock += 60_000; await superviseRails(p)
    expect(talks).toHaveLength(3)
    // It worked and then failed: that is another matter, and the count begins again.
    content = 'c2'
    await ends({ failure }); await ends({ failure }); await ends({ failure })
    expect(loadSpec(env, id).record.state).toBe('building')
    clock += 90_000; await superviseRails(p)
    await ends({ failure })
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { code: 'failed', reason: failure.said } })
    // Launched again, nothing of it is remembered.
    resetRailState(env, id)
    expect(readRailState(env, id)).not.toHaveProperty('failing')
  })

  it('counts the same verification failing on the same content', async () => {
    const id = rail('conv-1')
    const p = ports()
    writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'spec/x', excludes: ['.env.local'] }], createdAt: '2026-12-18T10:00:00.000Z' })
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    storeVerification(env.projectHome, id, { standing: { candidateHash: 'c1', deliverable: false, status: 'failed', at: '', repeats: 3, fingerprint: 'f', summary: '' } })
    await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'warned-no-progress'])
    // It names the content as the verification does, without what is not the work: any other name would never be the same.
    expect(vi.mocked(env.verification.identify).mock.calls[0]![0].repositories[0]!.exclude).toContain('.env.local')
    // The content moved: an old failure says nothing about it.
    content = 'c2'
    conversations['conv-1'] = base({ turnsEnded: 2 })
    storeVerification(env.projectHome, id, { standing: { candidateHash: 'c1', deliverable: false, status: 'failed', at: '', repeats: 9, fingerprint: 'f', summary: '' } })
    await superviseRails(p)
    expect(codes(id).at(-1)).toBe('continued')
  })

  it('waits while the provider or the network holds the work, writing it once', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ held: 'quota', turnsEnded: 1 })
    content = 'c2'
    await superviseRails(p)
    // Nor is its state written again and again: it may wait for days.
    const file = path.join(specRecordDir(env.projectHome, id), 'supervisor.json'), long = new Date(0)
    fs.utimesSync(file, long, long)
    await superviseRails(p)
    expect(fs.statSync(file).mtimeMs).toBe(0)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    await superviseRails(p)
    expect([codes(id), said('continue')]).toEqual([['started', 'waiting-quota'], 1])
    conversations['conv-1'] = base({ turnLive: true, turnsEnded: 1 })
    await superviseRails(p); await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'waiting-quota', 'resumed'])
  })

  it('cuts the turn that runs when its list leaves free what is left of the plan, and goes on with its work once there is more, with no turn counted against it', async () => {
    const id = rail('conv-1')
    let kept = false, going = false
    const p: RailPorts = { ...ports(), holds: () => kept ? 'plan' : null, delivering: () => going }, cuts = (): string[] => vi.mocked(p.interrupt).mock.calls.map(([, by]) => by)
    await superviseRails(p)
    conversations['conv-1'] = base({ turnLive: true })
    kept = true
    // A delivery is about to end: it is not the agent who works.
    going = true
    await superviseRails(p)
    expect(cuts()).toEqual([])
    going = false
    await superviseRails(p)
    expect(cuts()).toEqual(['plan'])
    conversations['conv-1'] = base({ turnsEnded: 1 })
    await superviseRails(p); await superviseRails(p)
    const state = readRailState(env, id)!
    expect([codes(id), state.log.at(-1)!.detail, state.waiting, state.idleTurns, said('continue')]).toEqual([['started', 'waiting-quota'], PLAN_KEPT, 'plan', 0, 0])
    kept = false
    await superviseRails(p)
    expect([codes(id).at(-1), said('continue'), readRailState(env, id)!.waiting]).toEqual(['waiting-quota', 1, undefined])
  })

  it('holds every rail of a project while one of its spending limits is used up, says why once, and goes on when it resets', async () => {
    const started = rail('conv-1')
    const waiting = rail('conv-2', 'alone', '2026-12-18T11:00:00.000Z')
    let spent: string | null = null
    const p = { ...ports(), limitSpent: () => spent }
    await superviseRails(p)
    spent = "Today's spend of $20.00 has reached the project's daily limit of $20.00."
    conversations['conv-1'] = base({ turnsEnded: 1 })
    content = 'c2'
    await superviseRails(p); await superviseRails(p)
    expect(codes(started)).toEqual(['started', 'waiting-limit'])
    expect(railLog(env, started).last).toMatchObject({ code: 'waiting-limit', detail: spent })
    expect(said('continue')).toBe(0)
    spent = null
    await superviseRails(p)
    expect(said('continue')).toBe(2)
    conversations['conv-1'] = base({ turnLive: true, turnsEnded: 1 })
    await superviseRails(p)
    expect(codes(started)).toEqual(['started', 'waiting-limit', 'resumed'])
    expect(codes(waiting)[0]).toBe('started')
  })

  it('stops when Specrails itself keeps failing, and forgets failures after a success', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    noteHarnessOutcome(env, id, true); noteHarnessOutcome(env, id, false); noteHarnessOutcome(env, id, true)
    conversations['conv-1'] = base({ turnsEnded: 1 }); content = 'c2'
    await superviseRails(p)
    expect(loadSpec(env, id).record.state).toBe('building')
    // Closing cuts what was going on, and Specrails did not fail for that.
    beginAppProcessQuiescence()
    try { noteHarnessOutcome(env, id, true) } finally { resetProcessAdmissionForTests() }
    expect(readRailState(env, id)!.harnessFailures).toBe(1)
    noteHarnessOutcome(env, id, true)
    conversations['conv-1'] = base({ turnsEnded: 2 }); content = 'c3'
    await superviseRails(p)
    expect(loadSpec(env, id).record.stop).toMatchObject({ rule: 'specrailsFailure' })
  })

  it('after a delivery, wakes the agent once for failing checks and finishes when they pass', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, at))
    conversations['conv-1'] = base({ turnsEnded: 1 })
    ciAnswer = { state: 'pending', head: 'sha1' }
    await superviseRails(p); await superviseRails(p)
    ciAnswer = { state: 'failing', head: 'sha1', detail: 'test: 2 failed' }
    await superviseRails(p); await superviseRails(p)
    expect(said('ci')).toBe(1)
    expect(talks.at(-1)!.text).toContain('test: 2 failed')
    // The agent fixed it and delivered again: a new commit, whose checks then pass.
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { commit: 'sha2' }, at))
    conversations['conv-1'] = base({ turnsEnded: 2 })
    ciAnswer = { state: 'passing', head: 'sha2' }
    await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'waiting-ci', 'woken-ci', 'waiting-ci', 'finished'])
    // Each of those is a place the rail stood: whoever shows it was told five times, the last when it finished.
    expect(p.moved).toHaveBeenCalledTimes(5)
    const before = talks.length
    await superviseRails(p)
    expect(talks).toHaveLength(before)
    expect(p.moved).toHaveBeenCalledTimes(5)
    expect(railLog(env, id).last).toMatchObject({ code: 'finished' })
  })

  it('ends a delivered rail once when its limit runs out, without stopping it or speaking to the agent again', async () => {
    const id = rail('conv-1')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 3, spendUsd: null }, at))
    const p = ports()
    await superviseRails(p)
    // It delivered just inside its limit; the next pass finds the limit used up.
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, at))
    conversations['conv-1'] = base({ turnsEnded: 1, workedMs: 3 * 60_000 + 9_000 })
    ciAnswer = { state: 'failing', head: 'sha1', detail: 'test: 2 failed' }
    const said0 = talks.length
    for (let pass = 0; pass < 4; pass++) await superviseRails(p)
    expect(talks).toHaveLength(said0)
    expect(codes(id)).toEqual(['started', 'ended-budget'])
    const record = loadSpec(env, id).record
    expect(record.state).toBe('delivered')
    expect(record.stop).toBeUndefined()
    expect(readRailState(env, id)).toMatchObject({ finished: true })
    // What its checks said then stays written: whoever tells how it ended says no more than that.
    expect(railLog(env, id).last).toEqual({ at: expect.any(String), code: 'ended-budget', checks: 'failing' })
    expect(p.interrupt).not.toHaveBeenCalled()
  })

  it.each([
    ['fail', async () => ({ state: 'failing' as const }), { code: 'ended-budget', checks: 'failing' }], ['still run', async () => ({ state: 'pending' as const }), { code: 'ended-budget', checks: 'pending' }],
    ['cannot be read', async () => { throw new Error('no network') }, { code: 'ended-budget', checks: 'pending' }],
    ['pass', async () => ({ state: 'passing' as const }), { code: 'finished' }], ['are none', async () => ({ state: 'none' as const }), { code: 'finished', checks: 'none' }],
  ])('cuts the turn of a delivered rail that is still working when its limit runs out, and then looks at its checks: they %s', async (_how, ci, last) => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, at))
    conversations['conv-1'] = base({ turnLive: true, workedMs: 241 * 60_000 })
    p.ci = vi.fn(async () => { expect(p.interrupt).toHaveBeenCalledTimes(1); return ci() })
    await superviseRails(p); await superviseRails(p)
    expect(p.interrupt).toHaveBeenCalledExactlyOnceWith('conv-1', 'budget')
    expect(p.ci).toHaveBeenCalledTimes(1)
    expect(railLog(env, id).log.slice(1)).toEqual([{ at: expect.any(String), ...last }])
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })

  it('does not stop work that reached its delivery while the stop was being decided', async () => {
    const id = rail('conv-1')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 3, spendUsd: null }, at))
    const p = ports()
    await superviseRails(p)
    conversations['conv-1'] = base({ turnLive: true, workedMs: 4 * 60_000 })
    // The gate delivers between the supervisor's look and its stop.
    p.interrupt = vi.fn(async () => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', commit: 'sha1' }, at)) })
    await superviseRails(p)
    const record = loadSpec(env, id).record
    expect(record.state).toBe('delivered')
    expect(record.stop).toBeUndefined()
    expect(talks.filter(talk => talk.text?.includes('has been stopped'))).toHaveLength(0)
    expect(codes(id)).toEqual(['started'])
  })

  it('starts over when a Spec is relaunched, keeping what it wrote before', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    changeSpec(PERSON, env, id, (record, at) => ({ ...record, state: 'stopped', updatedAt: at }))
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at))
    resetRailState(env, id)
    conversations['conv-1'] = base({ turnsEnded: 4 })
    await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'started'])
    expect(said('start')).toBe(2)
  })
})

describe('what waits for the same, once somebody gets past it', () => {
  const at = (minutes: number): string => new Date(Date.parse('2026-12-18T12:00:00.000Z') + minutes * 60_000).toISOString()
  /** What a conversation says while the session of its engine is expired, and nothing is worth a try for a while. */
  const signedOut = (): ConversationFacts => base({ turnsEnded: 1, held: 'signin', wait: { why: 'signin', since: at(0), last: at(0), tries: 6, next: at(30), engine: 'claude' } })
  const missing = { of: 'claude', why: 'signin' as const, said: 'Please run claude auth login' }
  /** One that waits to go on and one that is finished and waits for its reviewer, both for the same session. */
  async function both(): Promise<{ builds: number; finished: number; p: RailPorts; asked: number[] }> {
    const builds = rail('conv-1'), finished = rail('conv-2'), asked: number[] = [], p = { ...ports(), deliverAgain: (_project: string, id: number) => { asked.push(id) } }
    await superviseRails(p)
    conversations['conv-1'] = signedOut(); conversations['conv-2'] = signedOut()
    for (const _ of [1, 2, 3, 4, 5, 6]) noteDelivery(env, finished, missing, Date.parse(at(0)))
    await superviseRails(p); await superviseRails(p)
    expect([asked, said('continue'), codes(builds).at(-1), codes(finished).at(-1)]).toEqual([[], 0, 'waiting-signin', 'waiting-delivery'])
    return { builds, finished, p, asked }
  }

  it('a delivery whose reviewer answered: a turn is tried without waiting for its hour, and what went out waits for nothing', async () => {
    const { finished, p } = await both()
    changeSpec(PERSON, env, finished, (record, when) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, when))
    noteDelivery(env, finished, 'delivered')
    // Known at once, and not when it is looked at again.
    expect(readRailState(env, finished)).toMatchObject({ waiting: 'ci', log: expect.arrayContaining([expect.objectContaining({ code: 'waiting-ci' })]) })
    expect(readRailState(env, finished)).not.toHaveProperty('deliver')
    ciAnswer = { state: 'pending' }
    await superviseRails(p); await superviseRails(p)
    expect([said('continue'), codes(finished)]).toEqual([1, ['started', 'waiting-delivery', 'waiting-ci']])
  })

  it('one that went out on its branch, with no pull request, has no checks to say anything of', async () => {
    const { finished, p } = await both()
    changeSpec(PERSON, env, finished, (record, when) => markDelivered(record, { branch: 'spec/x', commit: 'sha1' }, when))
    noteDelivery(env, finished, 'delivered')
    expect([readRailState(env, finished)!.waiting, codes(finished)]).toEqual([undefined, ['started', 'waiting-delivery']])
    ciAnswer = { state: 'none' }
    await superviseRails(p)
    expect([readRailState(env, finished)!.finished, codes(finished)]).toEqual([true, ['started', 'waiting-delivery', 'finished']])
  })

  it('one that its agent delivers in its turn keeps its place until that turn ends', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    noteDelivery(env, id, 'delivered')
    expect([readRailState(env, id)!.waiting, codes(id)]).toEqual([undefined, ['started']])
  })

  it('a turn that its engine answers: what is finished goes out, asked once', async () => {
    const { finished, p, asked } = await both()
    conversations['conv-1'] = base({ turnLive: true, turnsEnded: 1 }); conversations['conv-2'] = base({ turnsEnded: 1 })
    await superviseRails(p); await superviseRails(p)
    expect(asked).toEqual([finished])
    // Its reviewer still does not answer: it goes back to its own hour.
    noteDelivery(env, finished, missing, Date.parse(at(0)))
    await superviseRails(p)
    expect(asked).toEqual([finished])
  })
})

describe('the first turn that is answered', () => {
  it('is said to begin a Spec that only waited since it was launched, also when it has to wait for a place in between', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    writeRailState(env, id, { ...readRailState(env, id)!, log: [] })
    conversations['conv-1'] = base({ held: 'signin', turnsEnded: 1 })
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 })
    capacity = 0
    await superviseRails(p)
    capacity = 1
    await superviseRails(p)
    expect([codes(id), said('continue')]).toEqual([['waiting-signin', 'waiting-queue', 'started'], 1])
    // From then on it goes on, whatever it was told first.
    conversations['conv-1'] = base({ held: 'signin', turnsEnded: 2 })
    await superviseRails(p)
    conversations['conv-1'] = base({ turnLive: true, turnsEnded: 2 })
    await superviseRails(p)
    expect(codes(id).slice(-2)).toEqual(['waiting-signin', 'resumed'])
  })
})

describe('what somebody else leaves written of a rail during a look, which takes seconds', () => {
  it('its delivery, that could not go out: that stays, with what the look saw, and its agent is not told to go on', async () => {
    const id = rail('conv-1'), p = ports(), missing = { of: 'git', why: 'network' as const, said: 'Could not resolve host: github.com' }
    await superviseRails(p)
    conversations['conv-1'] = base({ turnsEnded: 1 }); talks = []
    env.verification.identify = vi.fn(async () => { noteHarnessOutcome(env, id, true); noteDelivery(env, id, missing, clock); return 'c2' })
    await superviseRails(p)
    expect(talks).toEqual([])
    expect(readRailState(env, id)).toMatchObject({ turnsSeen: 1, lastContent: 'c2', harnessFailures: 1, deliver: { ...missing, tries: 1 }, waiting: 'network' })
  })

  it('the person, who asks for its pull request to be put right: its agent is not told of the same checks again', async () => {
    const id = rail('conv-1'), p = ports()
    await superviseRails(p)
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/1', commit: 'sha1' }, at))
    talks = []
    const asked = { resolving: { reason: 'checks-failing' as const, head: 'sha1', at: '2026-12-18T12:01:00.000Z' }, wokenFor: 'sha1' }
    p.ci = vi.fn(async () => { writeRailState(env, id, { ...readRailState(env, id)!, ...asked }); return { state: 'failing' as const, head: 'sha1' } })
    await superviseRails(p); await superviseRails(p)
    expect(talks).toEqual([])
    expect(readRailState(env, id)).toMatchObject(asked)
  })

  it('the person, who writes to its agent as it is told to go on: it is remembered that it left its rail then', async () => {
    const id = rail('conv-1'), p = ports()
    p.say = async () => { personJoined(env, 'conv-1'); return 'started' }
    await superviseRails(p)
    expect(loadSpec(env, id).record.mode).toBe('live')
    expect(readRailState(env, id)).toMatchObject({ started: true, leftAt: expect.any(String) })
  })

  it('the person, who launches it again before it is its turn to be looked at: it begins as one that was just launched', async () => {
    rail('conv-1', 'alone', '2026-12-18T09:00:00.000Z')
    const id = rail('conv-2'), p = ports()
    await superviseRails(p)
    conversations['conv-1'] = conversations['conv-2'] = base({ turnsEnded: 1 })
    env.verification.identify = vi.fn(async () => content).mockImplementationOnce(async () => { resetRailState(env, id); return content })
    await superviseRails(p)
    expect(readRailState(env, id)).toMatchObject({ started: false })
    await superviseRails(p)
    expect(codes(id)).toEqual(['started', 'started'])
  })
})

describe('a rail whose limit ran out while its checks were running', () => {
  /** Delivered, and over. */
  async function ended(conversationId: string, commit: string, prUrl = 'https://example.test/pr/1'): Promise<number> {
    const id = rail(conversationId)
    await superviseRails(ports())
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl, commit }, at))
    conversations[conversationId] = base({ turnsEnded: 1, workedMs: 241 * 60_000 }); ciAnswer = { state: 'pending', head: commit }
    await superviseRails(ports())
    expect(railLog(env, id).last).toMatchObject({ code: 'ended-budget', checks: 'pending' })
    talks = []
    return id
  }

  it.each([
    ['pass', 'passing', [{ code: 'ended-budget', checks: 'pending' }, { code: 'finished' }]], ['fail', 'failing', [{ code: 'ended-budget', checks: 'failing' }]],
  ] as const)('has written once that they %s, when they end, and nobody is woken for it', async (_how, state, log) => {
    const id = await ended('conv-1', 'sha1'), at = railLog(env, id).last!.at, p = ports()
    for (const other of ['pending', 'conflict', 'none'] as const) { ciAnswer = { state: other, head: 'sha1' }; await noteLateChecks(p) }
    p.ci = vi.fn(async () => { throw new Error('no network') }); await noteLateChecks(p)
    expect([railLog(env, id).log.length, vi.mocked(p.moved).mock.calls.length]).toEqual([2, 0])
    p.ci = vi.fn(async () => ({ state, head: 'sha1', detail: 'Failing: lint' }))
    await noteLateChecks(p); await noteLateChecks(p)
    expect(railLog(env, id).log.slice(1).map(({ at: _at, ...line }) => line)).toEqual(log)
    expect(railLog(env, id).last!.at > at).toBe(true)
    expect([vi.mocked(p.ci).mock.calls.length, vi.mocked(p.moved).mock.calls.map(([, record]) => record.id), readRailState(env, id)!.finished, talks]).toEqual([1, [id], true, []])
  })

  it('says nothing more once somebody has gone on with it, also while its checks were being read', async () => {
    const touches: Array<(id: number) => void> = [
      id => { changeSpec(PERSON, env, id, (record, at) => closeSpec(record, at)) },
      id => { changeSpec(PERSON, env, id, (record, at) => startBuilding({ ...record, state: 'stopped' }, 'alone', at)); resetRailState(env, id) },
      // Its agent was asked to put it right.
      id => { writeRailState(env, id, { ...readRailState(env, id)!, finished: false }) },
    ]
    for (const [index, touch] of touches.entries()) {
      const before = await ended(`before-${index}`, `sha${index}`, `https://example.test/pr/${index}`), during = await ended(`during-${index}`, `sha${index}b`, `https://example.test/pr/${index}b`), p = ports()
      touch(before)
      p.ci = vi.fn(async (_project, { id }) => { touch(id); return { state: 'passing' as const } })
      await noteLateChecks(p)
      expect([vi.mocked(p.ci).mock.calls.map(([, { id }]) => id), codes(before).includes('finished'), codes(during).includes('finished'), vi.mocked(p.moved).mock.calls.length], String(touch)).toEqual([[during], false, false, 0])
    }
  })

  it('is told by what it delivered: the next one of its chain may pass with it inside, and what somebody else put there is theirs', async () => {
    const first = await ended('conv-1', 'sha1'), last = await ended('conv-2', 'sha2'), p = ports()
    for (const state of ['passing', 'failing'] as const) { ciAnswer = { state, head: 'by hand' }; await noteLateChecks(p) }
    expect([first, last].map(id => railLog(env, id).last!.checks)).toEqual(['pending', 'pending'])
    ciAnswer = { state: 'failing', head: 'sha2' }; await noteLateChecks(p)
    expect([first, last].map(id => railLog(env, id).last!.checks)).toEqual(['pending', 'failing'])
    ciAnswer = { state: 'passing', head: 'sha2' }; await noteLateChecks(p)
    expect(codes(first).at(-1)).toBe('finished')
  })

  it('is looked at by the supervisor, less often than the rails', async () => {
    const id = await ended('conv-1', 'sha1'), supervisor = startRailSupervisor(ports(), 1, undefined, 1)
    ciAnswer = { state: 'passing', head: 'sha1' }
    try { await vi.waitFor(() => { expect(codes(id).at(-1)).toBe('finished') }) } finally { supervisor.stop() }
  })

  it('waits with the merges for a GitHub that does not answer, which is asked once: the rails are looked at meanwhile', async () => {
    await ended('conv-1', 'sha1')
    const p = ports(), id = rail('conv-2')
    p.pullRequest = vi.fn(() => new Promise<never>(() => undefined))
    p.say = to => { conversations[to] = base({ ...conversations[to], turnLive: true }) }
    const supervisor = startRailSupervisor(p, 1, undefined, 1)
    try {
      await vi.waitFor(() => { expect(p.pullRequest).toHaveBeenCalled(); expect(codes(id)).toEqual(['started']) })
      conversations['conv-2'] = base({ turnsEnded: 1 })
      await vi.waitFor(() => { expect(codes(id)).toEqual(['started', 'continued']) })
      expect(p.pullRequest).toHaveBeenCalledTimes(1)
    } finally { supervisor.stop() }
  })
})

describe('watching a delivery made with the person present', () => {
  const deliverLive = (id: number): void => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/y', prUrl: 'https://example.test/pr/9', commit: 'sha1' }, at)) }

  it('tells its agent once when the checks fail, so the person hears of it, and stops watching once they pass', async () => {
    const id = rail('conv-live', 'live')
    deliverLive(id)
    const p = ports()
    ciAnswer = { state: 'failing', head: 'sha1', detail: 'CHANGELOG.md: add a line' }
    await superviseRails(p); await superviseRails(p)
    expect(said('ci')).toBe(1)
    expect(talks.at(-1)).toMatchObject({ to: 'conv-live', text: expect.stringContaining('The person is here') })
    expect(talks.at(-1)!.text).toContain('CHANGELOG.md: add a line')
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { commit: 'sha2' }, at))
    ciAnswer = { state: 'passing', head: 'sha2' }
    await superviseRails(p)
    expect(codes(id)).toEqual(['woken-ci', 'waiting-ci', 'finished'])
    // Nothing about limits, progress or starting is ever said to a live build.
    expect(talks.filter(talk => talk.kind === 'say')).toHaveLength(1)
  })

  it('takes no place while its checks are watched, even when it began on a rail and the person took it live', async () => {
    capacity = 1
    const taken = rail('conv-taken')
    const p = ports()
    await superviseRails(p)
    expect(codes(taken)).toEqual(['started'])
    // The person goes on with it live and delivers: its checks are watched, and it works no more.
    changeSpec(PERSON, env, taken, (record, at) => ({ ...record, mode: 'live' as const, updatedAt: at }))
    deliverLive(taken)
    ciAnswer = { state: 'failing', head: 'sha1' }
    const next = rail('conv-next')
    await superviseRails(p)
    expect(codes(next)).toEqual(['started'])
  })

  it('takes no place from the rails, and leaves alone a delivery older than a day', async () => {
    capacity = 1
    const working = rail('conv-rail'), live = rail('conv-live', 'live')
    deliverLive(live)
    ciAnswer = { state: 'failing', head: 'sha1' }
    const p = ports()
    await superviseRails(p)
    expect(codes(working)).toEqual(['started'])
    const old = rail('conv-old', 'live')
    deliverLive(old)
    clock = Date.now() + 25 * 60 * 60 * 1000
    const before = (p.ci as ReturnType<typeof vi.fn>).mock.calls.length
    await superviseRails(p)
    expect((p.ci as ReturnType<typeof vi.fn>).mock.calls.slice(before).some(([, record]) => (record as { id: number }).id === old)).toBe(false)
  })
})

describe('a delivery another merge left in conflict', () => {
  const deliverTo = (id: number, url: string, commit: string): void => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: url, commit }, at)) }

  it('wakes the agent that delivered last, once per head, and watches its next delivery again', async () => {
    const finished = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    deliverTo(finished, 'https://example.test/pr/1', 'sha1')
    conversations['conv-1'] = base({ turnsEnded: 1 })
    ciAnswer = { state: 'passing', head: 'sha1' }
    await superviseRails(p)
    expect(codes(finished)).toContain('finished')
    // Another pull request went in first: this one no longer merges.
    clock = Date.now()
    ciAnswer = { state: 'conflict', head: 'sha1', detail: 'CHANGELOG.md' }
    expect(await wakeConflictedDeliveries(p)).toEqual([{ projectId: 'p1', id: finished }])
    // It is told in the look at the rails, where its place, its engine and the limits count.
    await superviseRails(p); await superviseRails(p)
    expect(talks.at(-1)).toMatchObject({ to: 'conv-1', text: expect.stringContaining('no longer merges cleanly') })
    expect([await wakeConflictedDeliveries(p), said('conflict')]).toEqual([[], 1])
    expect(readRailState(env, finished)).toMatchObject({ finished: false, conflictFor: 'sha1' })
    // It brought its branch up to date and delivered again: its checks are read like any delivery's.
    deliverTo(finished, 'https://example.test/pr/1', 'sha2')
    ciAnswer = { state: 'passing', head: 'sha2' }
    await superviseRails(p)
    expect(codes(finished).slice(-3)).toEqual(['woken-conflict', 'waiting-ci', 'finished'])
  })

  it('wakes only the last Spec of a shared pull request, and nothing delivered more than a week ago', async () => {
    const first = rail('conv-a'), second = rail('conv-b')
    // Both in the same millisecond, as a fast machine delivers them: the later Spec still counts as the last.
    const at = new Date().toISOString()
    changeSpec(PERSON, env, first, record => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/7', commit: 'sha1' }, at))
    changeSpec(PERSON, env, second, record => markDelivered(record, { branch: 'spec/x', prUrl: 'https://example.test/pr/7', commit: 'sha2' }, at))
    const live = rail('conv-live', 'live')
    deliverTo(live, 'https://example.test/pr/8', 'sha3')
    ciAnswer = { state: 'conflict', head: 'sha9' }
    clock = Date.now()
    const woken = await wakeConflictedDeliveries(ports())
    expect(woken.map(item => item.id).sort()).toEqual([second, live].sort())
    expect(talks.find(talk => talk.to === 'conv-live')!.text).toContain('The person is here')
    talks = []
    clock = Date.now() + 8 * 24 * 60 * 60 * 1000
    ciAnswer = { state: 'conflict', head: 'sha10' }
    expect(await wakeConflictedDeliveries(ports())).toEqual([])
  })
})

describe('closing what was merged', () => {
  const deliver = (id: number, pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>): void => {
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', ...(pullRequests[0]?.prUrl ? { prUrl: pullRequests[0].prUrl } : {}), pullRequests, commit: 'c'.repeat(40) }, at))
  }

  it('closes a delivered Spec once every one of its pull requests is merged, whoever built it', async () => {
    const alone = rail('conv-1'), live = rail('conv-2', 'live'), building = rail('conv-3')
    deliver(alone, [{ repositoryId: 'app', branch: 'spec/x', prUrl: 'https://example.test/pr/1' }, { repositoryId: 'api', branch: 'spec/x', prUrl: 'https://example.test/pr/2' }])
    deliver(live, [{ repositoryId: 'app', branch: 'spec/y', prUrl: 'https://example.test/pr/3' }])
    const p = ports()
    mergedUrls = new Set(['https://example.test/pr/1', 'https://example.test/pr/3'])
    expect(await closeMergedSpecs(p)).toEqual([{ projectId: 'p1', id: live, state: 'closed' }])
    expect(loadSpec(env, alone).record.state).toBe('delivered')
    expect(loadSpec(env, live).record.state).toBe('closed')
    expect(loadSpec(env, building).record.state).toBe('building')
    mergedUrls.add('https://example.test/pr/2')
    expect(await closeMergedSpecs(p)).toEqual([{ projectId: 'p1', id: alone, state: 'closed' }])
    expect(loadSpec(env, alone).record.state).toBe('closed')
    expect(p.changed).toHaveBeenCalledTimes(2)
    // A closed Spec is no rail any more: the supervisor has nothing to say to it.
    expect(await superviseRails(p)).toEqual([expect.objectContaining({ id: building })])
  })

  it('stops a delivered Spec whose pull request was closed without being merged, so it can be launched again or discarded', async () => {
    const first = rail('conv-1'), second = rail('conv-2'), unread = rail('conv-3')
    const pr = 'https://example.test/pr/266'
    deliver(first, [{ repositoryId: 'app', branch: 'feat/chain', prUrl: pr }])
    deliver(second, [{ repositoryId: 'app', branch: 'feat/chain', prUrl: pr }])
    deliver(unread, [{ repositoryId: 'app', branch: 'spec/z', prUrl: 'https://example.test/pr/9' }])
    const p = ports()
    // Open: nothing moves.
    expect(await closeMergedSpecs(p)).toEqual([])
    closedUrls = new Set([pr])
    // A reading that fails changes nothing either, and it is one for the two that share it.
    vi.mocked(p.pullRequest).mockClear()
    ;(p.pullRequest as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => 'unknown')
    expect(await closeMergedSpecs(p)).toEqual([])
    expect(p.pullRequest).toHaveBeenCalledTimes(2)
    expect((await closeMergedSpecs(p)).map(item => item.id).sort()).toEqual([first, second].sort())
    for (const id of [first, second]) {
      expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'prClosed' } })
      expect(loadSpec(env, id).record.delivery).toBeUndefined()
    }
    expect(loadSpec(env, unread).record.state).toBe('delivered')
  })

  it('holds the chain whose pull request was closed, so it neither goes on nor says it is done', async () => {
    const first = rail('conv-1'), second = rail('conv-2')
    const pr = 'https://example.test/pr/268'
    deliver(first, [{ repositoryId: 'app', branch: 'feat/chain', prUrl: pr }])
    deliver(second, [{ repositoryId: 'app', branch: 'feat/chain', prUrl: pr }])
    writeSpecChain(env.projectHome, { id: 'K2', name: 'Web', specs: [first, second], state: 'done', createdAt: '', updatedAt: '', launchedAt: '', doneAt: '' })
    const p = { ...ports(), chainMoved: vi.fn() }
    closedUrls = new Set([pr])
    await closeMergedSpecs(p)
    expect(readSpecChain(env.projectHome, 'K2')).toMatchObject({ state: 'held', heldReason: 'prClosed' })
    expect(p.chainMoved).toHaveBeenCalledTimes(1)
  })

  it('leaves a chain that another computer has to that one, and goes on looking at the rest', async () => {
    const mine = rail('conv-1'), next = rail('conv-2'), pr = 'https://example.test/pr/268', other = 'https://example.test/pr/269'
    deliver(mine, [{ repositoryId: 'app', branch: 'feat/a', prUrl: pr }]); deliver(next, [{ repositoryId: 'app', branch: 'feat/b', prUrl: other }])
    writeSpecChain(env.projectHome, { id: 'K2', name: 'Web', specs: [mine], state: 'running', createdAt: '', updatedAt: '', launchedAt: '' })
    const ownership = new FakeOwnership()
    env.ownership = ownership; ownership.away.set('K2', 'Mac A')
    const p = { ...ports(), chainMoved: vi.fn() }
    closedUrls = new Set([pr, other])
    expect((await closeMergedSpecs(p)).map(item => item.id).sort()).toEqual([mine, next].sort())
    expect(readSpecChain(env.projectHome, 'K2')!.state).toBe('running')
    expect(p.chainMoved).not.toHaveBeenCalled()
  })

  it('closes what stayed on a branch of this computer once it is in the branch it goes into, and with a pull request too only when both are', async () => {
    const alone = rail('conv-1'), both = rail('conv-2'), unread = rail('conv-3')
    deliver(alone, [{ repositoryId: 'app', branch: 'spec/x', local: true }])
    deliver(both, [{ repositoryId: 'app', branch: 'spec/y', local: true }, { repositoryId: 'api', branch: 'spec/y', prUrl: 'https://example.test/pr/2' }])
    deliver(unread, [{ repositoryId: 'app', branch: 'spec/z', local: true }])
    const isIn = new Set<number>(), branches = vi.fn(async (_project: string, { id }: { id: number }) => { if (id === unread) throw new Error('no such repository'); return [isIn.has(id) ? 'merged' as const : 'open' as const] })
    const p = { ...ports(), branches }
    expect(await closeMergedSpecs(p)).toEqual([])
    // The person merged them by hand.
    isIn.add(alone).add(both)
    expect(await closeMergedSpecs(p)).toEqual([{ projectId: 'p1', id: alone, state: 'closed' }])
    expect(loadSpec(env, both).record.state).toBe('delivered')
    mergedUrls.add('https://example.test/pr/2')
    expect(await closeMergedSpecs(p)).toEqual([{ projectId: 'p1', id: both, state: 'closed' }])
    expect(loadSpec(env, unread).record.state).toBe('delivered')
  })

  it('leaves alone a delivery whose branch cannot be looked at, and one GitHub cannot be asked about', async () => {
    const local = rail('conv-1'), unknown = rail('conv-2')
    deliver(local, [{ repositoryId: 'app', branch: 'spec/x', local: true }])
    deliver(unknown, [{ repositoryId: 'app', branch: 'spec/y', prUrl: 'https://example.test/pr/9' }])
    const p = { ...ports(), pullRequest: vi.fn(async () => { throw new Error('gh is not signed in') }) }
    expect(await closeMergedSpecs(p)).toEqual([])
    expect(p.pullRequest).toHaveBeenCalledTimes(1)
    expect(loadSpec(env, local).record.state).toBe('delivered')
    expect(loadSpec(env, unknown).record.state).toBe('delivered')
  })
})

describe('a Spec whose card is in the trash', () => {
  const deliver = (id: number, url: string): void => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: url, commit: 'sha1' }, at)) }

  it('is left alone, with its place free, and goes on when it comes back', async () => {
    capacity = 1
    const deleted = rail('conv-1', 'alone', '2026-12-18T09:00:00.000Z'), next = rail('conv-2'), p = ports()
    softDeleteTicket(PERSON, env.ticketStorePath, deleted)
    await superviseRails(p)
    expect([codes(deleted), codes(next)]).toEqual([[], ['started']])
    restoreTicket(PERSON, env.ticketStorePath, deleted)
    capacity = 2
    await superviseRails(p)
    expect(codes(deleted)).toEqual(['started'])
  })

  it('is neither closed nor woken by what happens to its pull request, which is seen when it comes back', async () => {
    const id = rail('conv-1'), url = 'https://example.test/pr/1', p = ports()
    deliver(id, url)
    softDeleteTicket(PERSON, env.ticketStorePath, id)
    clock = Date.now(); mergedUrls = new Set([url]); ciAnswer = { state: 'conflict', head: 'sha1' }
    expect([await closeMergedSpecs(p), await wakeConflictedDeliveries(p)]).toEqual([[], []])
    expect(loadSpec(env, id).record.state).toBe('delivered')
    restoreTicket(PERSON, env.ticketStorePath, id)
    expect(await closeMergedSpecs(p)).toEqual([{ projectId: 'p1', id, state: 'closed' }])
  })

  it('is looked after while a chain counts on it: the next one waits for its checks', async () => {
    const id = rail('conv-1'), p = ports()
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Web', specs: [id], state: 'running', createdAt: '', updatedAt: '', launchedAt: '' })
    await superviseRails(p)
    deliver(id, 'https://example.test/pr/1')
    softDeleteTicket(PERSON, env.ticketStorePath, id)
    conversations['conv-1'] = base({ turnsEnded: 1 }); ciAnswer = { state: 'passing', head: 'sha1' }
    await superviseRails(p)
    expect(codes(id)).toContain('finished')
  })
})

describe('what a pass costs', () => {
  it('reads nothing of the checkout of a rail that finished: it is only remembered as finished', async () => {
    const id = rail('conv-1')
    const p = ports()
    await superviseRails(p)
    writeRailState(env, id, { ...readRailState(env, id)!, finished: true })
    const read = vi.spyOn(fs, 'readFileSync')
    try {
      await superviseRails(p)
      expect(read.mock.calls.map(call => path.basename(String(call[0])))).not.toContain('workspace.json')
    } finally { read.mockRestore() }
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); env.ownership = ownership })
  const deliverTo = (id: number, url: string): void => { changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/x', prUrl: url, commit: 'sha1' }, at)) }

  it('pushes only the rails this computer builds, and another computer\'s take none of its places', async () => {
    capacity = 1
    const theirs = rail('conv-theirs', 'alone', '2026-12-18T09:00:00.000Z'), mine = rail('conv-mine')
    const p = ports()
    await superviseRails(p)
    expect(talks.map(talk => talk.to)).toEqual(['conv-theirs'])
    // It is another computer's now: the place it had is free, and nothing more is said to its agent here.
    ownership.away.set(`#${theirs}`, 'MacBook')
    conversations['conv-theirs'] = base({ turnsEnded: 5 })
    expect((await superviseRails(p)).map(item => item.id)).toEqual([mine])
    expect(talks.map(talk => talk.to)).toEqual(['conv-theirs', 'conv-mine'])
  })

  it('neither closes nor wakes what another computer delivered, nor what nobody has the turn of', async () => {
    const theirs = rail('conv-1'), nobodys = rail('conv-2'), mine = rail('conv-3')
    for (const [index, id] of [theirs, nobodys, mine].entries()) deliverTo(id, `https://example.test/pr/${index}`)
    ownership.away.set(`#${theirs}`, 'MacBook'); ownership.free.add(`#${nobodys}`)
    const p = ports()
    clock = Date.now()
    ciAnswer = { state: 'conflict', head: 'sha1' }
    expect((await wakeConflictedDeliveries(p)).map(item => item.id)).toEqual([mine])
    mergedUrls = new Set(['https://example.test/pr/0', 'https://example.test/pr/1', 'https://example.test/pr/2'])
    expect((await closeMergedSpecs(p)).map(item => item.id)).toEqual([mine])
    expect(p.pullRequest).toHaveBeenCalledTimes(1)
  })
  it('says and writes nothing of a Spec another computer took while it was being looked at, and goes on with the others', async () => {
    const byContent = rail('conv-1', 'alone', '2026-12-18T07:00:00.000Z'), byChecks = rail('conv-2', 'alone', '2026-12-18T08:00:00.000Z'), byStop = rail('conv-3', 'alone', '2026-12-18T09:00:00.000Z'), byEnd = rail('conv-5', 'alone', '2026-12-18T09:30:00.000Z'), mine = rail('conv-4')
    capacity = 5
    const p = ports()
    await superviseRails(p)
    deliverTo(byChecks, 'https://example.test/pr/2'); deliverTo(byEnd, 'https://example.test/pr/5')
    talks = []; vi.mocked(p.moved).mockClear()
    const before = [byContent, byChecks, byEnd].map(id => readRailState(env, id))
    // Each is lost at another moment of the same pass: while its content is read, its checks are, its turn is cut, and its checks once it was.
    conversations['conv-1'] = base({ turnsEnded: 1 })
    env.verification.identify = vi.fn(async () => { ownership.away.set(`#${byContent}`, 'MacBook'); return content })
    p.ci = vi.fn(async (_project, { id }) => { ownership.away.set(`#${id}`, 'MacBook'); return { state: 'failing' as const, head: 'sha1' } })
    conversations['conv-3'] = conversations['conv-5'] = base({ turnLive: true, workedMs: 24 * 60 * 60 * 1000 })
    p.interrupt = vi.fn(async to => { if (to === 'conv-3') ownership.away.set(`#${byStop}`, 'MacBook') })
    changeSpec(PERSON, env, byStop, (record, at) => setRule(record, 'budget', { minutes: 1, spendUsd: null }, at))
    conversations['conv-4'] = base({ turnsEnded: 0 })
    for (let pass = 0; pass < 3; pass++) await superviseRails(p)
    expect(talks.filter(talk => talk.kind === 'say').map(talk => talk.to)).toEqual(['conv-4', 'conv-4', 'conv-4'].slice(0, talks.filter(talk => talk.kind === 'say').length))
    expect([byContent, byChecks, byEnd].map(id => readRailState(env, id))).toEqual(before)
    expect([p.ci, p.interrupt].map(asked => vi.mocked(asked).mock.calls.length)).toEqual([2, 2])
    expect(vi.mocked(p.moved).mock.calls.map(([, { id }]) => id)).not.toContain(byEnd)
    expect(loadSpec(env, byStop).record.state).toBe('building')
    expect(readRailState(env, mine)!.log.length).toBeGreaterThan(1)
  })

  it('leaves a delivery another computer took while GitHub was asked about it, and still settles the ones after it', async () => {
    const lost = rail('conv-1'), mine = rail('conv-2')
    deliverTo(lost, 'https://example.test/pr/1'); deliverTo(mine, 'https://example.test/pr/2')
    mergedUrls = new Set(['https://example.test/pr/1', 'https://example.test/pr/2'])
    clock = Date.now()
    const p = ports(), ask = p.pullRequest
    p.ci = vi.fn(async (_project, record) => { if (record.id === lost) ownership.away.set(`#${lost}`, 'MacBook'); return { state: 'conflict' as const, head: 'sha1' } })
    expect((await wakeConflictedDeliveries(p)).map(item => item.id)).toEqual([mine])
    expect(readRailState(env, lost)).toBeUndefined()
    ownership.away.clear()
    p.pullRequest = vi.fn(async (project, url) => { if (url.endsWith('/1')) ownership.away.set(`#${lost}`, 'MacBook'); return ask(project, url) })
    expect((await closeMergedSpecs(p)).map(item => item.id)).toEqual([mine])
    expect(loadSpec(env, lost).record.state).toBe('delivered')
  })

  it('does not write what the supervisor remembers of a Spec another computer has', async () => {
    const id = rail('conv-1')
    await superviseRails(ports())
    const before = readRailState(env, id)
    ownership.away.set(`#${id}`, 'MacBook')
    noteHarnessOutcome(env, id, true); resetRailState(env, id)
    expect(readRailState(env, id)).toEqual(before)
  })
})
