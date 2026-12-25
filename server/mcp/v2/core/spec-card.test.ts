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
  decisions: [{ id: 'D1', text: 'It is said from the first product.', reason: 'So they know soon.', at: AT, by: 'agent', defining: true }],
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
  it('says all that its card asks the person to agree to, and none of what only the host keeps', async () => {
    const { data, page, warnings } = await read()
    expect([page, warnings]).toEqual([undefined, undefined])
    expect(data.record).toEqual({ id: 7, state: 'intent', title: intent.title, problem: intent.problem, outcome: intent.outcome, criteria, decisions: intent.decisions, marks: [intent.marks[1]], found: { today: 'It shows the total.' } })
  })

  it('is whole in the detail, and for the phone, which draws it', async () => {
    expect((await read({ view: 'detail' })).data).toMatchObject({ record: { criteria: intent.criteria, readerSeen: intent.readerSeen, found: intent.found }, rules: { keepTheBar: true } })
    await client.close()
    h.ctx.sessionState = { ...h.ctx.sessionState, companion: true, responseCapTokens: 100_000 }
    expect((await call(client = await h.connect(), 'specrails_specs', { action: 'record', ref: 'spec:shop-api/7' })).envelope.data).toMatchObject({ record: { marks: intent.marks, counters: intent.counters }, rules: { keepTheBar: true } })
  })
})
