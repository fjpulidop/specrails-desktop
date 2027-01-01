import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-spec-card-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { startDesktop, type FakeDesktop } from '../tools/__fixtures__/wp2-desktop'
import { registerV2Surface } from '../index'

const AT = '2026-05-04T10:00:00.000Z', HASH = 'a'.repeat(64)
const criteria = Array.from({ length: 5 }, (_, n) => ({ id: `C${n + 1}`, text: `With a cart of ${(n + 1) * 10} euros, it says how much is missing for a free delivery, beside the total.`, kind: 'checkable', accepted: true, proposedBy: 'agent', shown: 'A test draws that cart in both languages.' }))
const intent = {
  schemaVersion: 1, id: 7, state: 'intent', title: 'How much is missing for a free delivery', problem: 'The customer does not know it.', outcome: 'The cart says it.',
  criteria: [...criteria, { ...criteria[0], id: 'C6', text: 'It says it in the header.', retiredBy: 'A1' }], constraints: [], outOfScope: [], openQuestions: [],
  decisions: [{ id: 'D1', text: 'It is said from the first product.', reason: 'So they know soon.', at: AT, by: 'agent', defining: true }, { id: 'D2', text: 'It is said from the second one.', reason: 'Over.', at: AT, by: 'agent', defining: true, replacedBy: 'D1' }],
  marks: [{ id: 'M1', about: 'criterion', criterionId: 'C1', text: 'Which of the two carts? '.repeat(30), state: 'resolved', at: AT }, { id: 'M2', about: 'criterion', criterionId: 'C2', text: 'Gift cards too?', state: 'open', at: AT }],
  amendments: [], proofs: [], findings: [{ id: 'R1', text: 'Over.', state: 'closed' }], reviews: [], rules: {}, ruleChanges: [], counters: { C: 6, D: 1, A: 1, R: 1, M: 2 }, createdAt: AT, updatedAt: AT, wordedAt: AT,
  readerSeen: { body: HASH, criteria: Object.fromEntries(criteria.map(({ id }) => [id, HASH])), fullAt: AT }, reading: { state: 'done', round: 1, startedAt: AT, endedAt: AT },
  found: { at: AT, today: 'It shows the total.', places: Array.from({ length: 8 }, (_, n) => ({ path: `src/cart/part-${n}.js`, symbol: 'draw', why: 'It draws one part of the cart.' })), reuse: ['The texts are in both languages.'], commands: ['npm test'] },
}
let h: Harness, desktop: FakeDesktop, client: Client
beforeEach(async () => {
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }] })
  desktop = await startDesktop(h)
  desktop.on('GET', '/projects/p1/tickets/7/record', { record: intent, persisted: true, summary: { id: 7, state: 'intent', criteria: { total: 5 }, missing: [], intent: { stage: 'asks', version: 'v1' } }, rules: { keepTheBar: true }, changed: [] })
})
afterEach(async () => { await client.close(); await desktop.close() })
const read = async (args: Record<string, unknown> = {}) => {
  registerV2Surface(h.server, h.ctx, { inApp: false }); client = await h.connect()
  return (await call(client, 'specrails_specs', { action: 'record', ref: 'spec:shop-api/7', ...args })).envelope
}

describe('a Spec, read by an assistant', () => {
  it('says all that its card asks the person to agree to, and none of what is over or only the host keeps', async () => {
    const { data, page, warnings } = await read()
    expect([page, warnings]).toEqual([undefined, undefined])
    expect(data.record).toEqual({ id: 7, state: 'intent', title: intent.title, problem: intent.problem, outcome: intent.outcome, criteria, decisions: [intent.decisions[0]], marks: [intent.marks[1]], found: { today: 'It shows the total.' } })
  })

  it('says what a choice changes, and not what it took out to put it back; and what the folder of the person lacks', async () => {
    const base = [{ repositoryId: 'main', ref: 'origin/main', behind: 14 }], options = [{ text: 'It does.', recommended: true }, { text: 'It does not.', drop: ['C5'], outcome: 'The cart says it without gift cards.' }]
    const took = { criteria: [{ place: 4, was: criteria[4] }], outcome: { was: intent.outcome, is: options[1]!.outcome } }, turned = { text: 'From the first product.', reason: 'So they know soon.', at: AT }
    const record = { ...intent, openQuestions: [{ question: 'Do gift cards count?', options, answer: 'It does not.', settledBy: 'person', took }], decisions: [{ ...intent.decisions[0], turned: { ...turned, took } }], found: { ...intent.found, base }, cameFrom: ['m-0'] }
    desktop.on('GET', '/projects/p1/tickets/7/record', { record, persisted: true, summary: { id: 7, state: 'intent', criteria: { total: 4 }, missing: [], intent: { stage: 'ready', version: 'v3' } }, rules: {}, changed: [] })
    const { data } = await read()
    expect(data.record).toMatchObject({ openQuestions: [{ question: 'Do gift cards count?', options, answer: 'It does not.', settledBy: 'person' }], found: { today: 'It shows the total.', base } })
    expect(data.record.decisions[0].turned).toEqual(turned)
    expect([data.record.openQuestions[0].took, data.record.cameFrom]).toEqual([undefined, undefined])
  })

  it('has every criterion and decision of the largest one there is, which has no pages to go on with', async () => {
    const eight = Array.from({ length: 8 }, (_, n) => ({ ...criteria[n % 5], id: `C${n + 1}` })), four = Array.from({ length: 4 }, (_, n) => ({ ...intent.decisions[0], id: `D${n + 1}`, otherwise: { text: 'Only from the third product, when there is something to add to it.' } }))
    const asked = Array.from({ length: 3 }, (_, n) => ({ id: `Q${n + 1}`, question: 'Does a gift card count for the free delivery?', options: [{ text: 'It does, like any other product of the shop.', recommended: true, criteria: ['With a gift card of 50 euros the delivery is free.'] }, { text: 'It does not: it is sent by mail.' }] }))
    desktop.on('GET', '/projects/p1/tickets/7/record', { record: { ...intent, criteria: eight, decisions: four, openQuestions: asked }, persisted: true, summary: { id: 7, state: 'intent', criteria: { total: 8 }, missing: [], intent: { stage: 'ready', version: 'v2' } }, rules: {}, changed: [] })
    const { data, page, warnings } = await read()
    expect([page, warnings]).toEqual([undefined, undefined])
    expect(data.record).toMatchObject({ criteria: eight, decisions: four, openQuestions: asked })
  })

  it('is whole in the detail, and for the phone, which draws it', async () => {
    expect((await read({ view: 'detail' })).data).toMatchObject({ record: { criteria: intent.criteria, decisions: intent.decisions, readerSeen: intent.readerSeen, found: intent.found }, rules: { keepTheBar: true } })
    await client.close()
    h.ctx.sessionState = { ...h.ctx.sessionState, companion: true, responseCapTokens: 100_000 }
    expect((await call(client = await h.connect(), 'specrails_specs', { action: 'record', ref: 'spec:shop-api/7' })).envelope.data).toMatchObject({ record: { marks: intent.marks, counters: intent.counters }, rules: { keepTheBar: true } })
  })
})

describe('what a project builds with nobody there, read by an assistant', () => {
  const said = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', wait = { since: AT, next: AT, said }
  const conversationId = '3f0b2c56-7d3e-4c0e-9a35-0b1d5b3f1a40', title = intent.title

  it('has every rail in the answer when a dozen of them wait for the same, which has no pages to go on with', async () => {
    const rails = Array.from({ length: 12 }, (_, n) => ({
      id: n + 1, title, standing: 'paused-provider', conversationId, workedMs: 3_541_234, spentUsd: 4.2134, limit: { minutes: 120, spendUsd: 25 }, wait,
      step: { number: 3, of: 7, text: 'Say it beside the total.' }, criteria: { total: 5, proven: 2 }, last: { at: AT, code: 'waiting-provider', detail: said }, updatedAt: AT,
    }))
    desktop.on('GET', '/projects/p1/spec-rails', { rails, capacity: 4 })
    const { data, page, warnings } = await read({ ref: undefined, project: 'shop-api', options: { op: 'rails' } })
    expect([page, warnings]).toEqual([undefined, undefined])
    expect(data.rails.map(({ id, hold }: { id: number; hold: { kind: string } }) => [id, hold.kind])).toEqual(rails.map(({ id }) => [id, 'provider']))
  })

  it('has every chain, with all its Specs, when the one that each is at waits', async () => {
    const chains = Array.from({ length: 4 }, (_, n) => ({
      id: `K${n + 1}`, name: title, standing: 'working', total: 6, done: 0, current: n * 6 + 1, conversationId, createdAt: AT, updatedAt: AT, launchedAt: AT, branch: 'feat/how-much-is-missing', builtBy: { provider: 'claude', model: 'opus', effort: 'high' }, kept: null,
      members: Array.from({ length: 6 }, (_, m) => ({ id: n * 6 + m + 1, title, criteria: { total: 5, proven: 0 }, finished: false, ...(m ? { state: 'saved', waitsFor: n * 6 + 1 } : { state: 'building', mode: 'alone', conversationId, standing: 'paused-provider', wait }) })),
    }))
    desktop.on('GET', '/projects/p1/spec-chains', { chains })
    const { data, page, warnings } = await read({ ref: undefined, project: 'shop-api', options: { op: 'chains' } })
    expect([page, warnings]).toEqual([undefined, undefined])
    expect(data.chains.map(({ id, state, members }: { id: string; state: { hold: { kind: string } }; members: unknown[] }) => [id, state.hold.kind, members.length])).toEqual(chains.map(({ id }) => [id, 'provider', 6]))
  })
})
