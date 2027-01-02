import { describe, expect, it } from 'vitest'
import { MOBILE_MCP_ACTIONS } from '../../../mobile/mobile-mcp'
import { CARRIED, byItsId, isOfSchedule, renamedAll, isCallRead, isCarried, itemOfCall, readCallAnswer, renamed } from './phone-calls'

const M = '11111111-1111-4111-8111-111111111111', THERE = { id: '22222222-2222-4222-8222-222222222222', slug: 'shop' }, HERE = { id: 'p1', slug: 'the-shop' }

describe('what a phone does from afar', () => {
  it('is only what a phone that is connected directly may do', () => {
    for (const [tool, actions] of Object.entries(CARRIED)) for (const action of actions) expect(MOBILE_MCP_ACTIONS[tool]?.has(action), `${tool} ${action}`).toBe(true)
    expect([isCarried('specrails_specs', { action: 'record' }), isCarried('specrails_specs', { action: 'purge' }), isCarried('toString', { action: 'x' })]).toEqual([true, false, false])
  })
  it.each([
    [{ ref: '17' }, 'spec/17'], [{ ref: 'spec:shop/3' }, 'spec/3'], [{ ref: 'spec:3' }, 'spec/3'], [{ ref: `mission:${M}` }, `mission/${M}`], [{ options: { chain: 'K2', op: 'agree_chain' } }, 'chain/K2'],
    [{ options: { chain: 'chain:shop/K2' } }, 'chain/K2'], [{ options: { mission: `mission:${M}` } }, `mission/${M}`], [{ ref: 'spec:shop/0' }, 'project'], [{ ref: 'mission:other' }, 'project'], [{}, 'project'], [{ ref: 7, options: null }, 'project'],
  ])('%j is about %s', (args, item) => expect(itemOfCall(args as never)).toBe(item))
  it('knows what only reads: nothing has to come back for it', () => {
    const op = (name?: string): boolean => isCallRead({ action: 'record', options: { op: name } })
    expect([op(), op('state'), op('merge_state'), op('agree'), op('item'), isCallRead({ action: 'code_read' }), isCallRead({ action: 'send' })]).toEqual([true, true, true, false, false, true, false])
    // A file waits for the message that carries it. The one of a Spec is there for everybody.
    expect([isCallRead({ action: 'attach', ref: `mission:${M}` }), isCallRead({ action: 'attach', ref: 'spec:atlas/4' })]).toEqual([true, false])
  })
  it('calls the project as each device does, and leaves every other word as it was', () => {
    const said = { project: THERE.id, ref: 'spec:shop/3', refs: ['chain:shop/K1', 'project:shop', `inbox:${THERE.id}:stopped:1`, 'spec:other/3', `mission:${M}`], message: 'spec:shop/3 is late', options: { text: 'shop' } }
    const there = renamed(said, THERE, HERE)
    expect(there).toEqual({ project: 'p1', ref: 'spec:the-shop/3', refs: ['chain:the-shop/K1', 'project:the-shop', 'inbox:p1:stopped:1', 'spec:other/3', `mission:${M}`], message: said.message, options: { text: 'shop' } })
    expect(renamed(there, HERE, THERE)).toEqual(said)
    expect(renamed({ ref: `spec:${THERE.id}/3` }, THERE, HERE)).toEqual({ ref: 'spec:the-shop/3' })
    // Two of them may be called the same, one on each side.
    const both = [[byItsId('c1'), { id: 'l1', slug: 'blog' }], [byItsId('c2'), { id: 'l2', slug: 'shop' }]] as const
    expect(renamedAll(renamedAll({ refs: ['spec:c1/1', 'spec:c2/2'] }, both), both.map(([there, here]) => [here, there] as const))).toEqual({ refs: ['spec:c1/1', 'spec:c2/2'] })
  })
  it('reads an answer, and nothing that is not one', () => {
    // A card that proposes an hour is read until they say yes to it.
    const card = { action: 'card_decide', ref: `mission:${M}`, cardId: 'm1:schedule-plan:0', decision: 'approve' }
    expect([isOfSchedule('specrails_missions', card), isCallRead(card), isCallRead({ ...card, confirm: 'c' }), isCallRead({ ...card, decision: 'dismiss' }), itemOfCall(card)]).toEqual([true, true, false, false, `mission/${M}`])
    expect(isCallRead({ ...card, cardId: 'm1:workspace-plan:0' })).toBe(false)
    expect(readCallAnswer('{"status":200,"json":{"ok":true},"after":1,"other":2}')).toEqual({ status: 200, json: { ok: true }, after: 1 })
    for (const wrong of ['', '[]', 'null', '{"status":1,"json":{}}', '{"status":200}']) expect(readCallAnswer(wrong)).toBeNull()
  })
})
