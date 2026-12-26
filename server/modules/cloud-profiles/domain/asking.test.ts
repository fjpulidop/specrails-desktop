import { describe, expect, it } from 'vitest'
import { saysOf, seenNow, specsIn, whyNotAsked } from './asking'
import { ORDER_KINDS, seenToDiscard, seenToHold, seenToLaunch, seenToStart } from './orders'

const spec = (id: number, state = 'saved') => ({ card: { id, title: `Spec ${id}` }, record: { id, title: `Spec ${id}`, state, rules: {} } })
const documents: Record<string, unknown> = { 'spec/1': spec(1), 'spec/2': spec(2, 'stopped'), 'chain/K1': { id: 'K1', createdAt: 'x', state: 'held', specs: [2, 9, 1] }, rules: { review: true } }
const read = (local: string): unknown => documents[local]

describe('whether a computer can be asked', () => {
  it('is said by the first thing that is missing', () => {
    const there = { app: '1', accepts: true, projects: ['a'] }
    expect([whyNotAsked({ there }), whyNotAsked({ compared: true }), whyNotAsked({ compared: true, there: { ...there, accepts: false } }), whyNotAsked({ compared: true, there }, 'b')]).toEqual(['notCompared', 'older', 'notAccepting', 'noProject'])
    expect([whyNotAsked({ compared: true, there }), whyNotAsked({ compared: true, there }, 'a')]).toEqual([null, null])
  })
})

describe('what was seen', () => {
  it('is of the documents that everybody has: of a chain, with each of its Specs in order', () => {
    expect(specsIn('chain/K1', read)).toEqual([documents['spec/2'], documents['spec/1']])
    expect(specsIn('spec/1', read)).toEqual([documents['spec/1']])
    expect(specsIn('chain/K7', read)).toEqual([])
    expect(seenNow('spec.start', 'spec/1', read)).toBe(seenToStart(documents['spec/1'], documents.rules))
    expect(seenNow('spec.discard', 'spec/1', read)).toBe(seenToDiscard(documents['spec/1']))
    expect(seenNow('chain.launch', 'chain/K1', read)).toBe(seenToLaunch(documents['chain/K1'], [documents['spec/2'], documents['spec/1']], documents.rules))
    expect(seenNow('chain.hold', 'chain/K1', read)).toBe(seenToHold(documents['chain/K1']))
  })
  it('is said by the computer that is at it for everything else', () => {
    const own = ['spec.start', 'spec.discard', 'chain.launch', 'chain.hold']
    for (const kind of ORDER_KINDS.filter(kind => !own.includes(kind))) expect(seenNow(kind, 'spec/1', read), kind).toBeNull()
  })
})

describe('what an order says', () => {
  const engine = { provider: 'claude', model: undefined, effort: 'high' }
  it('is what its kind says, and nothing else that came with it', () => {
    const all = { seen: 's', engine, change: 'A1', accept: true, acceptFindings: ['R1'], text: 'Go', card: 'm:options:0', answer: 1, route: '/api' }, where = { to: 'pc', holder: 'mac' }
    const says = (kind: (typeof ORDER_KINDS)[number], item = 'spec/1') => saysOf({ ...all, kind, item }, where)
    expect(says('check')).toEqual({ kind: 'check', item: 'spec/1' })
    expect(says('spec.start')).toEqual({ kind: 'spec.start', item: 'spec/1', seen: 's', engine: { provider: 'claude', effort: 'high' }, from: 'mac' })
    expect(says('chain.launch', 'chain/K1')).toMatchObject({ kind: 'chain.launch', from: 'mac' })
    for (const kind of ['spec.stop', 'spec.discard', 'chain.hold'] as const) expect(says(kind)).toEqual({ kind, item: 'spec/1', seen: 's' })
    expect(says('spec.answer')).toEqual({ kind: 'spec.answer', item: 'spec/1', seen: 's', change: 'A1', accept: true })
    expect(says('spec.deliver')).toEqual({ kind: 'spec.deliver', item: 'spec/1', seen: 's', acceptFindings: ['R1'] })
    expect(says('mission.send')).toEqual({ kind: 'mission.send', item: 'spec/1', seen: 's', text: 'Go' })
    expect(says('mission.card')).toEqual({ kind: 'mission.card', item: 'spec/1', seen: 's', card: 'm:options:0', answer: 1 })
    expect(says('mission.stop')).toEqual({ kind: 'mission.stop', item: 'spec/1' })
  })
  it('names whom it is taken from only when that is another one, and its commands only when somebody says them', () => {
    const start = (holder: string | null, commands?: string[]) => saysOf({ kind: 'spec.start', item: 'spec/1', seen: 's' }, { to: 'pc', holder, ...(commands ? { commands } : {}) })
    expect([start(null), start('pc')]).toEqual([{ kind: 'spec.start', item: 'spec/1', seen: 's' }, { kind: 'spec.start', item: 'spec/1', seen: 's' }])
    expect(start('mac', ['h'])).toEqual({ kind: 'spec.start', item: 'spec/1', seen: 's', from: 'mac', commands: ['h'] })
  })
})
