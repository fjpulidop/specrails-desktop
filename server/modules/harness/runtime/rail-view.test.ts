import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, markDelivered, registerProof, saveSpec, setRule, startBuilding, stopBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { presentIntent } from './intent-service'
import { onRail, railRows, railStanding, specUsage, type ConversationFactsReader } from './rail-view'
import { superviseRails, type ConversationFacts, type RailPorts } from './rail-supervisor'

let root: string, env: BuildEnv
let conversations: Record<string, ConversationFacts>
const SAVED = '2026-12-18T10:00:00.000Z'
const base = (over: Partial<ConversationFacts> = {}): ConversationFacts => ({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 0.5, turnsEnded: 0, ...over })
const facts: ConversationFactsReader = id => conversations[id]

function spec(conversationId: string, mode: SpecMode | null = 'alone'): number {
  const id = presentIntent(env, { conversationId }, { title: `Spec of ${conversationId}`, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }, { text: 'It looks tidy.', kind: 'judgement' }] }, 'person').record.id
  changeSpec(env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), SAVED); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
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
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }),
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
    expect(railStanding({ state: 'delivered' }, { started: true }, idle, false)).toBe('watching-ci')
    // Its pull request's checks failed and the agent is putting it right.
    expect(railStanding({ state: 'delivered' }, { started: true }, working, false)).toBe('working')
    expect(railStanding({ state: 'delivered' }, { started: true, finished: true }, idle, false)).toBe('delivered')
    expect(railStanding({ state: 'stopped' }, { started: true }, working, true)).toBe('stopped')
  })

  it('counts as a rail only a Spec built alone that is not over', () => {
    expect([['alone', 'building'], ['alone', 'delivered'], ['alone', 'stopped'], ['live', 'building'], ['alone', 'closed'], ['alone', 'discarded'], [undefined, 'saved']].map(([mode, state]) => onRail({ mode, state } as never))).toEqual([true, true, true, false, false, false, false])
  })
})

describe('the rails of a project, as rows', () => {
  it('lists every Spec built alone with what it worked and spent, its limits and the last thing the supervisor did', async () => {
    const first = spec('conv-1'), live = spec('conv-live', 'live'), saved = spec('conv-saved', null)
    changeSpec(env, first, (record, at) => setRule(registerProof(record, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }, at), 'budget', { minutes: 30, spendUsd: 5 }, at))
    await superviseRails(ports())
    conversations['conv-1'] = base({ turnLive: true, workedMs: 125_000, spentUsd: 1.25 })
    const rows = railRows(env, { facts, delivering: () => false })
    expect(rows).toEqual([{ id: first, title: 'Spec of conv-1', standing: 'working', conversationId: 'conv-1', workedMs: 125_000, spentUsd: 1.25, limit: { minutes: 30, spendUsd: 5 }, criteria: { total: 2, proven: 1 },
      last: { at: expect.any(String), code: 'started' }, updatedAt: loadSpec(env, first).record.updatedAt }])
    expect(rows.map(row => row.id)).not.toContain(live)
    expect(rows.map(row => row.id)).not.toContain(saved)
  })

  it('puts first what needs the person and last what is over, and names the rule that stopped a rail', async () => {
    const delivered = spec('conv-done'), working = spec('conv-work'), queued = spec('conv-queue'), stopped = spec('conv-stop')
    const p = ports(2)
    await superviseRails(p)
    changeSpec(env, delivered, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40) }, at))
    changeSpec(env, stopped, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.' }, at))
    const rows = railRows(env, { facts, delivering: id => id === working })
    expect(rows.map(row => [row.id, row.standing])).toEqual([[stopped, 'stopped'], [working, 'delivering'], [queued, 'queued'], [delivered, 'watching-ci']])
    expect(rows[0]!.stop).toMatchObject({ rule: 'budget', reason: expect.stringContaining('240 minutes') })
    expect(rows[3]).toMatchObject({ prUrl: 'https://example.test/pr/1', limit: { minutes: 240, spendUsd: null } })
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
