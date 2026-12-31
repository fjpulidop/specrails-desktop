import { describe, expect, it } from 'vitest'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { ORDER_KINDS, type Order, type OrderKind } from '../domain/orders'
import { answerOf, callsOf, deliveredOr, stoppedOr, whyNotDelivered } from './order-kinds'

const M = '11111111-0000-4000-8000-000000000001', about = { id: 'order-1', projectId: 'shop', isBuilding: false }
const calls = (order: object, change: object = {}) => callsOf(order as Order & { kind: Exclude<OrderKind, 'check'> }, { ...about, ...change }).map(({ method, route, body }) => [method, route, body])

describe('what each order is here', () => {
  it('is one of the routes of the app, with nothing that arrived but what its schema lets in', () => {
    const engine = { provider: 'claude' }, spec = '/projects/shop/tickets/7', chain = '/projects/shop/spec-chains/K1', mission = `/agent/conversations/${M}`
    expect(calls({ kind: 'spec.start', item: 'spec/7', engine })).toEqual([['POST', `${spec}/build/start`, { mode: 'alone', engine }]])
    expect(calls({ kind: 'spec.stop', item: 'spec/7' })).toEqual([['POST', `${spec}/build/stop-by-person`, {}]])
    expect(calls({ kind: 'spec.answer', item: 'spec/7', change: 'A1', accept: false })).toEqual([['POST', `${spec}/record/amendments/A1/decide`, { accept: false }]])
    expect(calls({ kind: 'spec.deliver', item: 'spec/7', acceptFindings: ['F1'] })).toEqual([['POST', `${spec}/build/deliver`, { byPerson: true, acceptFindings: ['F1'], waitMs: 0 }]])
    expect(calls({ kind: 'chain.launch', item: 'chain/K1' })).toEqual([['POST', `${chain}/launch`, {}]])
    expect(calls({ kind: 'chain.hold', item: 'chain/K1' })).toEqual([['POST', `${chain}/hold`, {}]])
    // The app knows a message by the order that brought it: a second time it is the same one.
    expect(calls({ kind: 'mission.send', item: `mission/${M}`, text: 'Hi' })).toEqual([['POST', `${mission}/send`, { text: 'Hi', queueId: 'order-1' }]])
    expect(callsOf({ kind: 'mission.send', item: `mission/${M}`, text: 'Hi' } as never, { id: 'order-1', projectId: 'atlas', isBuilding: false, attached: ['a1'] })[0]!.body).toEqual({ text: 'Hi', queueId: 'order-1', attachments: { ids: ['a1'] } })
    expect(calls({ kind: 'mission.stop', item: `mission/${M}` })).toEqual([['POST', `${mission}/abort`, { keepQueue: true, waitMs: 25_000 }]])
  })

  it('stops what it discards only when it is being built', () => {
    const order = { kind: 'spec.discard', item: 'spec/7' }, discard = ['POST', '/projects/shop/tickets/7/record/discard', {}]
    expect(calls(order)).toEqual([discard])
    expect(calls(order, { isBuilding: true })).toEqual([['POST', '/projects/shop/tickets/7/build/stop-by-person', {}], discard])
  })

  it('answers a card with the words of its own option, or puts it away', () => {
    const card = { card: 'msg-1:options:0', options: ['Yes', 'No'], seen: 's' }, order = { kind: 'mission.card', item: `mission/${M}`, card: card.card }
    expect(calls({ ...order, answer: 1 }, { card })).toEqual([['POST', `/agent/conversations/${M}/send`, { text: 'No', queueId: 'order-1' }]])
    expect(calls({ ...order, card: 'msg-1:workspace-plan:2', answer: 'dismiss' }, { card })).toEqual([['PATCH', `/agent/conversations/${M}/messages/msg-1/intent`, { kind: 'workspace-plan', proposalIndex: 2, status: 'dismissed' }]])
  })

  it('has one for every kind but the question', () => {
    for (const kind of ORDER_KINDS.filter(one => one !== 'check')) expect(calls({ kind, item: kind.startsWith('mission') ? `mission/${M}` : kind.startsWith('chain') ? 'chain/K1' : 'spec/7', change: 'A1', card: 'a:options:0', answer: 0, text: 'x' }, { card: { card: 'a:options:0', options: ['x'], seen: 's' } }), kind).not.toEqual([])
  })
})

describe('how it ended', () => {
  it('is a refusal when the app said no, in its own words, and a failure when it broke', () => {
    expect(answerOf({ status: 202, body: {} })).toBeNull()
    expect(answerOf({ status: 409, body: { error: 'rail-full', detail: 'Two are being built.' } })).toEqual({ v: 1, state: 'refused', code: 'rail-full', detail: 'Two are being built.' })
    expect(answerOf({ status: 400, body: { error: 'The Spec has no criteria.' } })).toEqual({ v: 1, state: 'refused', code: 'refused', detail: 'The Spec has no criteria.' })
    // That it was asked too much is said as an order says it, and not in the words of that computer.
    expect(answerOf({ status: 409, body: { error: 'cloud-slow-down', detail: 'Try again in a moment.' } })).toEqual({ v: 1, state: 'refused', code: 'too_many' })
    expect(whyNotDelivered(new SpecRecordError('cloud-slow-down', 'Try again in a moment.'))).toEqual({ v: 1, state: 'refused', code: 'too_many' })
    expect(answerOf({ status: 404, body: 'x' })).toEqual({ v: 1, state: 'refused', code: 'refused' })
    expect(answerOf({ status: 500, body: { error: 'boom' } })).toEqual({ v: 1, state: 'failed', code: 'failed', detail: 'boom' })
    // What the answer says travels sealed, and still no more than what somebody reads.
    expect(answerOf({ status: 409, body: { error: 'x', detail: 'y'.repeat(9_000) } })!.detail).toHaveLength(500)
  })

  it('is not known of an agent that has not said that it stopped', () => {
    expect([{ aborted: true, status: 'stopped' }, { aborted: true, status: 'over' }, { aborted: false }, null].map(stoppedOr)).toEqual(Array(4).fill({ v: 1, state: 'done' }))
    expect([{ aborted: true, status: 'unconfirmed' }, { aborted: true, status: 'stopping' }].map(stoppedOr)).toEqual(Array(2).fill({ v: 1, state: 'unknown' }))
  })

  it('is what the gate said of a delivery', () => {
    expect(deliveredOr({ delivered: true })).toEqual({ v: 1, state: 'done' })
    expect(deliveredOr({ delivered: false, findings: [{ id: 'F2' }], reason: 'It has no header' })).toEqual({ v: 1, state: 'refused', code: 'findings', detail: 'It has no header' })
    expect(deliveredOr({ delivered: false, step: 'verification', reason: 'A test fails' })).toEqual({ v: 1, state: 'refused', code: 'verification', detail: 'A test fails' })
    expect([deliveredOr(undefined), deliveredOr('x')].map(({ state }) => state)).toEqual(['failed', 'failed'])
    expect(whyNotDelivered(new SpecRecordError('stopped', 'It was stopped.'))).toEqual({ v: 1, state: 'refused', code: 'stopped', detail: 'It was stopped.' })
    expect(whyNotDelivered(new Error('git broke'))).toMatchObject({ state: 'failed', detail: 'git broke' })
  })
})
