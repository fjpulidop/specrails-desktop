import { createHash } from 'crypto'
import { describe, expect, it } from 'vitest'
import { ORDER_KINDS, ORDER_LIMITS, Order, isUrgent, lifeOf, readOrder, readReply, seenHash, seenOfCard, seenToAnswer, seenToDeliver, seenToDiscard, seenToHold, seenToLaunch, seenToStart, seenToStop, writeOrder, writeReply, type OrderKind } from './orders'

const PROFILE = '0b6f2d53-8d43-4f0e-9d3c-3d1f5f0a1b2c', PROJECT = '7c9e6679-7425-40de-944b-e07fc1f90ae7', OTHER = '550e8400-e29b-41d4-a716-446655440000', MISSION = `mission/${OTHER}`
const SEEN = 'a'.repeat(43)
const base = { v: 1, seq: 5, at: 1_000, expiresAt: 2_000, profile: PROFILE, project: PROJECT }
const every: Record<OrderKind, object> = {
  check: { item: 'chain/K1' },
  'spec.start': { item: 'spec/16', seen: SEEN, engine: { provider: 'claude', model: 'claude-opus-5[1m]', effort: 'high' }, from: OTHER, commands: ['0'.repeat(64)] },
  'spec.stop': { item: 'spec/16', seen: SEEN },
  'spec.answer': { item: 'spec/16', seen: SEEN, change: 'A2', accept: false },
  'spec.deliver': { item: 'spec/16', seen: SEEN, acceptFindings: ['R1'] },
  'spec.discard': { item: 'spec/16', seen: SEEN },
  'chain.launch': { item: 'chain/K1', seen: SEEN },
  'chain.hold': { item: 'chain/K1', seen: SEEN },
  'mission.send': { item: MISSION, seen: 'm-1', text: 'Use the other one' },
  'mission.card': { item: MISSION, seen: SEEN, card: 'm-1:options:0', answer: 1 },
  'mission.stop': { item: MISSION },
}
const of = (kind: OrderKind, more: object = {}): object => ({ ...base, kind, ...every[kind], ...more })
const read = (value: unknown): Order | null => readOrder(new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)))

describe('what an order says', () => {
  it.each(ORDER_KINDS)('%s goes and comes as it was written', kind => {
    const order = of(kind) as Order
    expect(readOrder(writeOrder(order))).toEqual(order)
  })
  it.each(ORDER_KINDS)('%s with anything that is not known is not taken', kind => {
    for (const more of [{ route: '/api/projects' }, { tool: 'specs' }, { path: '/etc' }, { v: 2 }, { seq: 0 }, { seq: 1.5 }, { at: -1 }, { at: '1000' }, { project: '../x' }, { profile: '' }, { kind: 'spec.purge' }, { __proto__x: 1 }]) expect(read(of(kind, more)), JSON.stringify(more)).toBeNull()
  })
  it('takes nothing that is not one of the list, or is not whole', () => {
    for (const kind of ['spec.merge', 'settings', 'rules', 'project.open', '', null, 7]) expect(read({ ...of('check'), kind })).toBeNull()
    for (const content of ['', '{', '[]', 'null', '"check"']) expect(read(content)).toBeNull()
    expect(readOrder(new Uint8Array([0xff, 0xfe]))).toBeNull()
    for (const kind of ORDER_KINDS) for (const field of Object.keys(every[kind]).filter(field => !['engine', 'from', 'commands'].includes(field))) expect(read(of(kind, { [field]: undefined })), `${kind} without ${field}`).toBeNull()
  })
  it('an item is of its own kind, and never a way out of its project', () => {
    for (const item of ['chain/K1', 'spec/0', 'spec/01', 'spec/1/../2', `spec/${'9'.repeat(10)}`, 'mission/x', 'rules', 'spec/16\n']) expect(read(of('spec.stop', { item })), item).toBeNull()
    expect(read(of('chain.hold', { item: 'spec/16' }))).toBeNull()
    expect(read(of('mission.stop', { item: `mission/${'0'.repeat(36)}` }))).toBeNull()
  })
  it('a message has something in it, and an end', () => {
    expect(read(of('mission.send', { text: 'x'.repeat(ORDER_LIMITS.text) }))).not.toBeNull()
    for (const text of ['x'.repeat(ORDER_LIMITS.text + 1), '', ' \n ']) expect(read(of('mission.send', { text }))).toBeNull()
  })
  it('who builds it cannot be taken for an option of a command', () => {
    for (const engine of [{ provider: '--yolo' }, { provider: 'claude', model: '-c' }, { provider: 'claude', effort: 'high\n--x' }, { provider: 'claude', model: '$(x)' }, { provider: 'claude', path: '/x' }, {}]) expect(read(of('spec.start', { engine })), JSON.stringify(engine)).toBeNull()
  })
  it('commands are only the hashes of what was seen', () => {
    for (const commands of [['npm test'], ['A'.repeat(64)], [1], 'x', Array(ORDER_LIMITS.commands + 1).fill('0'.repeat(64))]) expect(read(of('spec.start', { commands }))).toBeNull()
  })
  it('what stops something waits little', () => {
    expect(ORDER_KINDS.filter(isUrgent)).toEqual(['spec.stop', 'mission.stop'])
    expect([lifeOf('spec.stop'), lifeOf('spec.start')]).toEqual([600_000, 3_600_000])
  })
})

describe('what it answers', () => {
  it('goes and comes, and what a newer version adds is left out', () => {
    expect(readReply(writeReply({ v: 1, state: 'refused', code: 'out_of_order', seq: 9 }))).toEqual({ v: 1, state: 'refused', code: 'out_of_order', seq: 9 })
    expect(readReply(new TextEncoder().encode(JSON.stringify({ v: 1, state: 'done', more: 1 })))).toEqual({ v: 1, state: 'done' })
    for (const wrong of [{ state: 'done' }, { v: 1, state: 'maybe' }, { v: 1, state: 'refused', code: '<b>' }, { v: 1, state: 'failed', detail: 'x'.repeat(501) }]) expect(readReply(new TextEncoder().encode(JSON.stringify(wrong)))).toBeNull()
  })
})

describe('what says that it was seen', () => {
  const record = { state: 'saved', title: 'Pay', problem: 'p', outcome: 'o', criteria: [{ id: 'C1', text: 'It pays', kind: 'checkable', accepted: true, proposedBy: 'person' }], constraints: [], outOfScope: [], openQuestions: [], rules: { budget: { minutes: 60, spendUsd: null } }, updatedAt: '1' }
  const spec = { uid: 'u', card: { id: 16, title: 'Pay', labels: ['a'] }, record }
  const chain = { id: 'K1', name: 'n', createdAt: 'c', updatedAt: 'x', state: 'draft', specs: [16, 17] }
  const rules = { budget: { minutes: 240, spendUsd: null } }

  it('is the same text whatever the order it was written in, and whatever goes on around it', () => {
    const turned = { record: Object.fromEntries(Object.entries({ ...record, updatedAt: '2', findings: [] }).reverse()), card: { labels: ['a'], title: 'Pay', id: 16 }, uid: 'u', progress: { x: {} }, rail: {} }
    expect(seenToStart(turned, rules)).toBe(seenToStart(spec, rules))
  })
  it('is another one when what is started, or its rules, is another', () => {
    const now = seenToStart(spec, rules)
    for (const [is, other] of [
      ['a criterion', seenToStart({ ...spec, record: { ...record, criteria: [{ ...record.criteria[0], text: 'It pays twice' }] } }, rules)],
      ['its limit', seenToStart({ ...spec, record: { ...record, rules: {} } }, rules)],
      ['the limit of the project', seenToStart(spec, { budget: { minutes: null, spendUsd: null } })],
      ['its state', seenToStart({ ...spec, record: { ...record, state: 'stopped', stop: { rule: 'person', reason: 'r', at: 'now' } } }, rules)],
    ] as const) expect(other, is).not.toBe(now)
  })
  it('one that stopped and was started again is not the one that was seen', () => {
    const at = (time: string): object => ({ ...spec, record: { ...record, state: 'stopped', stop: { rule: 'person', reason: 'r', at: time } } })
    for (const seen of [seenToStop, seenToDiscard]) { expect(seen(at('1'))).not.toBe(seen(at('2'))); expect(seen(at('1'))).not.toBe(seen(spec)) }
  })
  it('a chain is its Specs, how it stands and the rules of each one', () => {
    const now = seenToLaunch(chain, [spec, spec], rules)
    expect(seenToLaunch({ ...chain, name: 'other', updatedAt: 'y' }, [spec, spec], rules)).toBe(now)
    for (const other of [seenToLaunch({ ...chain, state: 'held' }, [spec, spec], rules), seenToLaunch({ ...chain, specs: [17, 16] }, [spec, spec], rules), seenToLaunch({ ...chain, createdAt: 'd' }, [spec, spec], rules), seenToLaunch(chain, [spec, { ...spec, record: { ...record, rules: {} } }], rules)]) expect(other).not.toBe(now)
    expect(seenToHold(chain)).not.toBe(seenToHold({ ...chain, state: 'running' }))
  })
  it('is also written as a page of the phone does that was open since before a Spec said all that it says now', () => {
    const full = { ...spec, record: { ...record, criteria: [{ ...record.criteria[0], shown: 'A test' }], openQuestions: [{ question: 'Who pays?', answer: 'The shop', options: [{ text: 'The shop', recommended: true }], changes: 'The fee', settledBy: 'person' }],
      decisions: [{ id: 'D1', text: 'In cents', reason: 'No rounding', at: 't', by: 'agent', defining: true }], seeing: 'Pay with a card', completes: 'The receipt', later: ['Paying by phone'], careful: ['Prices are cents'] } }
    // To the letter: that page is never changed.
    const told = '{"criteria":[{"id":"C1","kind":"checkable","text":"It pays"}],"labels":["a"],"openQuestions":[{"answer":"The shop","changes":"The fee","options":[{"recommended":true,"text":"The shop"}],"question":"Who pays?","settledBy":"person"}],"outcome":"o","problem":"p","title":"Pay"},{"budget":{"minutes":60,"spendUsd":null}}'
    expect(seenToStart(full, rules, true)).toBe(`["specrails start",${told},"saved",null,{"budget":{"minutes":240,"spendUsd":null}}]`)
    expect(seenToLaunch(chain, [full], rules, true)).toBe(`["specrails launch","K1","c","draft",[16,17],[[${told}]],{"budget":{"minutes":240,"spendUsd":null}}]`)
    expect(seenToStart(full, rules)).not.toBe(seenToStart(full, rules, true))
    // Of one that says nothing of that, both write the same.
    expect([seenToStart(spec, rules, true), seenToLaunch(chain, [spec, spec], rules, true)]).toEqual([seenToStart(spec, rules), seenToLaunch(chain, [spec, spec], rules)])
  })
  it('what was asked: a change, what was verified with what blocks it, and a card', () => {
    expect(seenToAnswer({ id: 'A1', after: 'x' })).not.toBe(seenToAnswer({ id: 'A1', after: 'y' }))
    expect(seenToDeliver('h', ['R2', 'R1'])).toBe(seenToDeliver('h', ['R1', 'R2']))
    expect(new Set([seenToDeliver('h', []), seenToDeliver('h', ['R1']), seenToDeliver('g', ['R1'])]).size).toBe(3)
    expect(seenOfCard('m:options:0', ['Yes', 'No'])).not.toBe(seenOfCard('m:options:0', ['No', 'Yes']))
  })
  it('says something of what has no shape, instead of failing', () => {
    for (const nothing of [null, undefined, [], 'x', { record: null, card: null }]) for (const text of [seenToStart(nothing, null), seenToStop(nothing), seenToDiscard(nothing), seenToHold(nothing), seenToLaunch(nothing, [nothing], nothing)]) expect(text).toMatch(/^\["specrails /)
  })
  it('its hash is the SHA-256 that anybody else makes of it', async () => {
    for (const text of ['', 'á', seenToStart(spec, rules)]) expect(await seenHash(text)).toBe(createHash('sha256').update(text).digest('base64url'))
  })
})
