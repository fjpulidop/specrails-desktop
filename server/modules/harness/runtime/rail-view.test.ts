import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, markDelivered, registerProof, saveSpec, setRule, startBuilding, stopBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { LOCAL_OWNERSHIP, type ToldOfSpec } from '../../specs/domain/spec-ownership'
import type { BuildEnv } from './build-service'
import { presentIntent } from './intent-service'
import { restoreTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { onRail, railRows, railStanding, railStandingThere, railWaitRow, specProgress, specUsage, waitsFor, type ConversationFactsReader } from './rail-view'
import { noteDelivery, readRailState, resetRailState, superviseRails, writeRailState, type ConversationFacts, type RailLogLine, type RailPorts, type RailState } from './rail-supervisor'
import { allAccepted, onlyAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv
let conversations: Record<string, ConversationFacts>
const SAVED = '2026-12-18T10:00:00.000Z'
const base = (over: Partial<ConversationFacts> = {}): ConversationFacts => ({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 0.5, turnsEnded: 0, ...over })
const facts: ConversationFactsReader = id => conversations[id]

function spec(conversationId: string, mode: SpecMode | null = 'alone'): number {
  const id = presentIntent(PERSON, env, { conversationId }, { title: `Spec of ${conversationId}`, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }, { text: 'It looks tidy.', kind: 'judgement' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), SAVED); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
  conversations[conversationId] = base()
  return id
}
function ports(capacity = 3): RailPorts {
  let clock = Date.parse('2026-12-18T12:00:00.000Z')
  return { projects: () => [{ projectId: 'p1', env }], conversation: facts, capacity: () => capacity, now: () => new Date(clock += 1000), say: vi.fn(), note: vi.fn(), interrupt: vi.fn(async () => undefined), ci: vi.fn(async () => ({ state: 'pending' as const })), merged: vi.fn(async () => false), changed: vi.fn(), moved: vi.fn(), delivering: () => false }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-view-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  conversations = {}
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => 'content') } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('where a rail stands', () => {
  it('says it in the words a person needs, whatever the supervisor and the provider are doing', () => {
    const working = { turnLive: true, held: 'no' as const }, idle = { turnLive: false, held: 'no' as const }
    expect(railStanding({ state: 'building' }, undefined, idle, false)).toBe('queued')
    expect(railStanding({ state: 'building' }, { started: true }, working, false)).toBe('working')
    // Between two turns it is still working: the supervisor is about to push it.
    expect(railStanding({ state: 'building' }, { started: true }, idle, false)).toBe('working')
    expect(railStanding({ state: 'building' }, { started: true }, working, true)).toBe('delivering')
    expect(railStanding({ state: 'building' }, { started: true }, { turnLive: false, held: 'quota' }, false)).toBe('paused-quota')
    expect(railStanding({ state: 'building' }, { started: true }, { turnLive: false, held: 'network' }, false)).toBe('paused-network')
    // A spending limit used up: the rail waits, but a turn that is running still shows as working.
    expect(railStanding({ state: 'building' }, { started: true }, idle, false, true)).toBe('paused-limit')
    expect(railStanding({ state: 'building' }, undefined, idle, false, true)).toBe('paused-limit')
    expect(railStanding({ state: 'building' }, { started: true }, working, false, true)).toBe('working')
    const delivered = (...pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>) => ({ state: 'delivered' as const, delivery: { deliveredAt: 'then', commits: [], pullRequests } })
    const published = delivered({ repositoryId: 'app', branch: 'feat/1', prUrl: 'https://example.test/pr/1' })
    expect(railStanding(published, { started: true }, idle, false)).toBe('watching-ci')
    // Its pull request's checks failed and the agent is putting it right.
    expect(railStanding(published, { started: true }, working, false)).toBe('working')
    expect(railStanding(published, { started: true, finished: true }, idle, false)).toBe('delivered')
    // On a branch of this computer there are no checks to watch, also before the supervisor writes that it is over.
    expect(railStanding(delivered({ repositoryId: 'app', branch: 'feat/1', local: true }), { started: true }, idle, false)).toBe('delivered')
    // Its engine takes no work: what was delivered needs it only once its checks ask for something.
    const signedOut = { turnLive: false, held: 'signin' as const }
    expect([undefined, 'ci', 'signin'].map(waiting => railStanding(published, { started: true, waiting }, signedOut, false))).toEqual(['watching-ci', 'watching-ci', 'paused-signin'])
    // The limit, as its rail wrote it, for whoever does not read it again.
    expect([idle, working].map(usage => railStanding({ state: 'building' }, { started: true, waiting: 'limit' }, usage, false))).toEqual(['paused-limit', 'working'])
    expect(railStanding({ state: 'stopped' }, { started: true }, working, true)).toBe('stopped')
  })

  it('counts as a rail only a Spec built alone that is not over', () => {
    expect([['alone', 'building'], ['alone', 'delivered'], ['alone', 'stopped'], ['live', 'building'], ['alone', 'closed'], ['alone', 'discarded'], [undefined, 'saved']].map(([mode, state]) => onRail({ mode, state } as never))).toEqual([true, true, true, false, false, false, false])
  })
})

describe('the rails of a project, as rows', () => {
  it('lists every Spec built alone with what it worked and spent, its limits and the last thing the supervisor did', async () => {
    const first = spec('conv-1'), live = spec('conv-live', 'live'), saved = spec('conv-saved', null)
    changeSpec(PERSON, env, first, (record, at) => setRule(registerProof(record, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }, at), 'budget', { minutes: 30, spendUsd: 5 }, at))
    await superviseRails(ports())
    conversations['conv-1'] = base({ turnLive: true, workedMs: 125_000, spentUsd: 1.25 })
    const rows = railRows(env, { facts, delivering: () => false })
    expect(rows).toEqual([{ id: first, title: 'Spec of conv-1', standing: 'working', conversationId: 'conv-1', workedMs: 125_000, spentUsd: 1.25, limit: { minutes: 30, spendUsd: 5 }, criteria: { total: 2, proven: 1 },
      last: { at: expect.any(String), code: 'started' }, updatedAt: loadSpec(env, first).record.updatedAt }])
    expect(rows.map(row => row.id)).not.toContain(live)
    expect(rows.map(row => row.id)).not.toContain(saved)
  })

  it('does not count as proven what a command that is not accepted here proves, unless another computer has the rail', () => {
    const id = spec('conv-1')
    changeSpec(PERSON, env, id, (record, at) => registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test'] } }, at))
    const proven = (commands: BuildEnv['commands'], told?: ToldOfSpec): number => railRows({ ...env, commands, ownership: { ...LOCAL_OWNERSHIP, told: () => told ?? {} } }, { facts, delivering: () => false })[0]!.criteria.proven
    expect(proven(allAccepted)).toBe(1)
    expect(proven(onlyAccepted())).toBe(0)
    expect(proven(onlyAccepted(), { there: null })).toBe(1)
  })

  it('puts first what needs the person and last what is over, and names the rule that stopped a rail', async () => {
    const delivered = spec('conv-done'), working = spec('conv-work'), queued = spec('conv-queue'), stopped = spec('conv-stop')
    const p = ports(2)
    await superviseRails(p)
    changeSpec(PERSON, env, delivered, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40) }, at))
    changeSpec(PERSON, env, stopped, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.' }, at))
    const rows = railRows(env, { facts, delivering: id => id === working })
    expect(rows.map(row => [row.id, row.standing])).toEqual([[stopped, 'stopped'], [working, 'delivering'], [queued, 'queued'], [delivered, 'watching-ci']])
    expect(rows[0]!.stop).toMatchObject({ rule: 'budget', reason: expect.stringContaining('240 minutes') })
    expect(rows[3]).toMatchObject({ prUrl: 'https://example.test/pr/1', limit: { minutes: 240, spendUsd: null } })
  })

  it('leaves out one whose card is in the trash, until it comes back', () => {
    const [deleted, other] = [spec('conv-1'), spec('conv-2')], rows = (): number[] => railRows(env, { facts, delivering: () => false }).map(row => row.id).sort()
    softDeleteTicket(PERSON, env.ticketStorePath, deleted)
    expect(rows()).toEqual([other])
    restoreTicket(PERSON, env.ticketStorePath, deleted)
    expect(rows()).toEqual([deleted, other])
  })

  it('says since when one waits, when it is tried again and what was said; of a session, no hour: it is the person who has to be there', () => {
    const id = spec('conv-1'), failing = { since: SAVED, last: SAVED, tries: 2, next: '2026-12-18T10:02:00.000Z', said: 'It answers 529.', engine: 'claude' }
    const shown = () => { const [{ standing, wait }] = railRows(env, { facts, delivering: () => false }) as [ReturnType<typeof railRows>[number]]; return [standing, wait, waitsFor(env, loadSpec(env, id).record, facts)] }
    expect(shown()).toEqual(['queued', undefined, undefined])
    conversations['conv-1'] = base({ held: 'provider', wait: { ...failing, why: 'provider' } })
    expect(shown()).toEqual(['paused-provider', { since: SAVED, next: failing.next, said: failing.said }, 'claude'])
    // Only it fails: its engine answers the others.
    conversations['conv-1'] = base({ held: 'signin', own: { ...failing, why: 'signin' } })
    expect(shown()).toEqual(['paused-signin', { since: SAVED, said: failing.said }, 'claude'])
    // Finished: it waits for what its delivery needs, whatever its engine says.
    resetRailState(env, id)
    noteDelivery(env, id, { of: 'git', why: 'network', said: 'Could not resolve host: github.com' }, Date.parse(SAVED))
    expect(shown()).toEqual(['paused-network', { since: SAVED, next: '2026-12-18T10:01:00.000Z', said: 'Could not resolve host: github.com' }, 'git'])
  })

  it('says nothing of a wait of one that is not paused, whatever its engine does, nor of what a spending limit holds: nobody tries it again', () => {
    const id = spec('conv-1'), failing = { why: 'signin' as const, since: SAVED, last: SAVED, tries: 2, next: SAVED, said: 'API Error: 401', engine: 'claude' }
    const shown = (delivering = false) => { const { standing, wait } = railRows(env, { facts, delivering: () => delivering })[0]!; return [standing, wait?.said] }
    const written = (state: Partial<RailState>): void => writeRailState(env, id, { ...readRailState(env, id)!, ...state })
    conversations['conv-1'] = base({ held: 'signin', wait: failing })
    resetRailState(env, id)
    noteDelivery(env, id, { of: 'git', why: 'signin', said: 'gh auth login' }, Date.parse(SAVED))
    expect([shown(), shown(true)]).toEqual([['paused-signin', 'gh auth login'], ['delivering', undefined]])
    written({ waiting: 'limit' })
    expect(shown()).toEqual(['paused-limit', undefined])
    noteDelivery(env, id, 'delivered')
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40) }, at))
    expect(shown()).toEqual(['watching-ci', undefined])
    written({ waiting: undefined, finished: true })
    expect(shown()).toEqual(['delivered', undefined])
    const stopped = spec('conv-2')
    noteDelivery(env, stopped, { of: 'git', why: 'signin', said: 'gh auth login' }, Date.parse(SAVED))
    changeSpec(PERSON, env, stopped, (record, at) => stopBuilding(record, { rule: 'person', reason: 'Not now.' }, at))
    expect(railRows(env, { facts, delivering: () => false }).find(row => row.id === stopped)).not.toHaveProperty('wait')
  })

  it('has one row for a wait in its mission, whatever it waits for meanwhile, which says afterwards that it is over', () => {
    const { record } = loadSpec(env, spec('conv-1'))
    const line = (minute: number, code: RailLogLine['code'], detail?: string): RailLogLine => ({ at: `2026-12-18T10:0${minute}:00.000Z`, code, ...(detail ? { detail } : {}) })
    const log = [line(0, 'waiting-queue'), line(1, 'started')]
    expect([railWaitRow(record, { log }), railWaitRow(record, undefined)]).toEqual([null, null])
    log.push(line(2, 'waiting-network', 'No route to host'))
    const key = `rail-wait:${log[2]!.at}`, row = { kind: 'rail-wait', v: 1, since: log[2]!.at }
    expect(railWaitRow(record, { log })).toEqual({ key, row: { ...row, code: 'waiting-network', said: 'No route to host' } })
    log.push(line(3, 'waiting-provider', 'It answers 529.'))
    expect(railWaitRow(record, { log })).toEqual({ key, row: { ...row, code: 'waiting-provider', said: 'It answers 529.' } })
    const over = { key, row: { ...row, code: 'waiting-provider', said: 'It answers 529.', isOver: true } }
    // Nobody waits any more for a Spec that stopped, or that the person has taken up.
    expect([railWaitRow({ ...record, state: 'stopped' }, { log }), railWaitRow({ ...record, mode: 'live' }, { log })]).toEqual([over, over])
    // Its start was taken back: the mission it has now is the one that defined it.
    expect(railWaitRow({ ...record, state: 'intent', mode: undefined }, { log })).toBeNull()
    log.push(line(4, 'resumed'))
    expect(railWaitRow(record, { log })).toEqual(over)
  })

  it('shows no usage when the conversation is gone or nobody can read it, instead of failing', () => {
    const id = spec('conv-1')
    delete conversations['conv-1']
    expect(railRows(env, { facts, delivering: () => false })[0]).toMatchObject({ id, workedMs: 0, spentUsd: null, standing: 'queued' })
    expect(railRows(env, { facts: null, delivering: () => false })[0]).toMatchObject({ id, workedMs: 0, spentUsd: null })
    expect(specUsage(loadSpec(env, id).record, null)).toBeUndefined()
  })

  it('reads a Spec’s usage since it was saved', () => {
    const id = spec('conv-1', 'live')
    const reader = vi.fn(() => base({ workedMs: 9_000, spentUsd: null, turnsEnded: 4, turnLive: true }))
    expect(specUsage(loadSpec(env, id).record, reader)).toEqual({ workedMs: 9_000, spentUsd: null, turns: 4, turnLive: true, held: 'no' })
    expect(reader).toHaveBeenCalledWith('conv-1', SAVED)
  })
})

describe('a Spec that more than one computer has worked on', () => {
  const step = { number: 3, of: 7, text: 'Tests' }, others = { workedMs: 600_000, spentUsd: 2, turns: 4 }
  const told = (what: ToldOfSpec): void => { env = { ...env, ownership: { ...LOCAL_OWNERSHIP, told: () => what } } }

  it('adds up what all of them did, apart from what the limits count here', () => {
    const id = spec('conv-1')
    conversations['conv-1'] = base({ workedMs: 60_000, spentUsd: 0.5, turnsEnded: 1, workingSince: SAVED, turnLive: true, step })
    told({ others })
    expect(railRows(env, { facts, delivering: () => false })).toMatchObject([{ id, workedMs: 60_000, spentUsd: 0.5, total: { workedMs: 660_000, spentUsd: 2.5, turns: 5 }, workingSince: SAVED, step }])
    told({})
    expect(railRows(env, { facts, delivering: () => false })[0]).not.toHaveProperty('total')
    // Nothing has been done here yet: what the others did is not lost.
    expect(specUsage({ conversationId: undefined, savedAt: SAVED, createdAt: SAVED }, facts, { others })).toEqual({ workedMs: 0, spentUsd: null, turns: 0, turnLive: false, held: 'no', total: others })
  })

  it('shows one that another computer has as that one says, with the time of the turn that runs there', () => {
    spec('conv-1')
    const now = Date.parse(SAVED) + 60_000, there = { ...others, workingSince: SAVED, step }
    expect(specUsage({ conversationId: 'conv-1', createdAt: SAVED }, facts, { there, others: { workedMs: 1_000, spentUsd: null, turns: 1 } }, now)).toEqual({ ...others, workedMs: 660_000, turnLive: true, held: 'no', workingSince: SAVED, step, total: { workedMs: 661_000, spentUsd: 2, turns: 5 } })
    const standing = (there: ToldOfSpec['there']): string => { told({ there }); return railRows(env, { facts, delivering: () => true, limitSpent: () => 'spent' })[0]!.standing }
    expect([standing({ ...others, held: 'quota' }), standing({ ...others, limitSpent: true }), standing({ ...others, delivering: true }), standing(null)]).toEqual(['paused-quota', 'paused-limit', 'delivering', 'queued'])
    expect(railRows(env, { facts, delivering: () => false })[0]).toMatchObject({ workedMs: 0, spentUsd: null })
    // Which of them it is, when that computer says it better.
    expect((['provider', 'signin', 'engine'] as const).map(why => standing({ ...others, held: 'network', why }))).toEqual(['paused-provider', 'paused-signin', 'paused-engine'])
  })

  it('does not say that one works when its computer has not been seen for a while', async () => {
    spec('conv-1')
    await superviseRails(ports())
    const standing = (what: ToldOfSpec): string => { told(what); return railRows(env, { facts, delivering: () => false })[0]!.standing }
    expect([standing({ there: { ...others, workingSince: SAVED } }), standing({ there: others, gone: true }), standing({ there: null, gone: true })]).toEqual(['working', 'paused-network', 'paused-network'])
  })

  it('nobody watches the checks of what a computer delivered before it left, whatever its rail was doing', () => {
    const published = { state: 'delivered' as const, delivery: { deliveredAt: 'then', commits: [], pullRequests: [{ repositoryId: 'app', branch: 'feat/1', prUrl: 'https://example.test/pr/1' }] } }
    const standing = (rail?: { started: boolean; waiting: string }): string => railStandingThere(published, rail, { there: { ...others, held: 'network' } })
    expect([standing(), standing({ started: true, waiting: 'ci' }), railStandingThere(published, { started: true }, { there: others })]).toEqual(['paused-network', 'paused-network', 'watching-ci'])
  })
})

describe('what this computer tells the others of a Spec', () => {
  const record = { conversationId: 'conv-1', savedAt: SAVED, createdAt: SAVED, state: 'building', mode: 'alone' } as const, now = { delivering: false, limitSpent: () => false }
  const step = { number: 1, of: 2, text: 'Form' }

  it('does not change with the clock: only when a turn, a step, a wait or a delivery does', () => {
    const at = (workedMs: number) => specProgress(record, () => base({ workedMs, endedMs: 60_000, turnLive: true, workingSince: SAVED, step, turnsEnded: 2 }), now)
    expect(at(61_000)).toEqual({ workedMs: 60_000, spentUsd: 0.5, turns: 2, workingSince: SAVED, step })
    expect(at(999_000)).toEqual(at(61_000))
  })

  it('says why its agent waits, and nothing of what it waits for once the Spec is over', () => {
    const idle = base({ held: 'network', step })
    expect(specProgress(record, () => idle, { delivering: true, limitSpent: () => true })).toMatchObject({ held: 'network', delivering: true, limitSpent: true, step })
    // Somebody is there: a live build does not wait for the limit.
    expect(specProgress({ ...record, mode: 'live' }, () => idle, { delivering: false, limitSpent: () => true })).not.toHaveProperty('limitSpent')
    expect(specProgress({ ...record, state: 'delivered' }, () => idle, { delivering: false, limitSpent: () => true })).toEqual({ workedMs: 60_000, spentUsd: 0.5, turns: 0 })
    expect([specProgress({ ...record, conversationId: undefined }, facts, now), specProgress(record, () => undefined, now), specProgress(record, null, now)]).toEqual([null, null, null])
    // What its list holds it for. Another version reads that a limit is used up; this one, that it was its hour.
    const held = (hold: 'hour' | 'limit' | 'plan', facts = base({})) => specProgress(record, () => facts, { ...now, hold })!
    expect(held('hour')).toMatchObject({ limitSpent: true, why: 'hour' })
    expect([held('limit'), held('plan')]).toEqual([expect.objectContaining({ limitSpent: true }), expect.objectContaining({ held: 'quota' })])
    expect(held('hour', base({ turnLive: true, workingSince: SAVED }))).not.toHaveProperty('limitSpent')
    expect(railStanding(record, { started: true }, specUsage(record, null, { there: held('plan') }), false)).toBe('paused-quota')
    expect(railStandingThere(record, { started: true }, { there: held('hour') })).toBe('paused-hour')
    // An older app knows two words: the better one goes beside, and it is what this version shows.
    const signedOut = specProgress(record, () => base({ held: 'signin' }), now)!
    expect(signedOut).toMatchObject({ held: 'network', why: 'signin' })
    expect(railStanding(record, { started: true }, specUsage(record, null, { there: signedOut }), false)).toBe('paused-signin')
    // Finished, it waits for what its delivery needs.
    const deliver = { of: 'git', why: 'signin' as const, said: 'gh auth login', since: SAVED, tries: 2, next: SAVED }
    expect(specProgress(record, () => base(), { ...now, deliver })).toMatchObject({ held: 'network', why: 'signin' })
  })
})
