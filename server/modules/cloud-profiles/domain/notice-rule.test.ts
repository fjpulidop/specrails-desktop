import { describe, expect, it } from 'vitest'
import type { Json, MissionMessage, SpecDocument } from './contract'
import { addressOf, dueFrom, factsIn, isNew, isWaiting, lastsUntil, standsNow, type Fact, type NoticeReading } from './notice-rule'

const P = '11111111-1111-4111-8111-111111111111', M = '22222222-2222-4222-8222-222222222222'
const SPEC = `project/${P}/spec/15`, CHAIN = `project/${P}/chain/K1`, MISSION = `mission/${P}/${M}`
const T1 = '2026-12-24T10:00:00.000Z', T2 = '2026-12-24T11:00:00.000Z', T3 = '2026-12-24T12:00:00.000Z', HOUR = 3_600_000

const reading = (change: Partial<NoticeReading> = {}): NoticeReading => ({ here: 'mac', spec: () => null, isChained: () => false, isAutomatic: ({ content }) => content === 'automatic', isCut: () => false, ...change })
const spec = (record: object, rest: object = {}): Json => ({ uid: 'u', card: {}, record: { state: 'building', amendments: [], ...record }, ...rest }) as unknown as Json
type Line = [code: string, at: string, checks?: string]
const rail = (...log: Line[]): object => ({ rail: { started: true, finished: true, log: log.map(([code, at, checks]) => ({ code, at, ...(checks && { checks }) })) } })
const delivered = (...log: Line[]): Json => spec({ mode: 'alone', state: 'delivered' }, rail(...log))
const told = (content: Json, name = SPEC, how = reading()): string[] => factsIn(name, content, how).map(({ kind, fact }) => `${kind} ${fact}`)

describe('what a Spec has to tell', () => {
  it('is that it stopped: what only the person can do waits for them, and the rest is a failure', () => {
    const stopped = (rule: string): string[] => told(spec({ state: 'stopped', stop: { rule, reason: 'x', at: T1 } }))
    expect(stopped('personOnly')).toEqual([`waits_you stopped:personOnly:${T1}`])
    for (const rule of ['machine', 'keepTheBar', 'budget', 'noProgress', 'specrailsFailure']) expect(stopped(rule)).toEqual([`stopped stopped:${rule}:${T1}`])
    // The person did it, knows it, or it goes on in another place.
    for (const rule of ['person', 'prClosed', 'missionElsewhere', 'missionArchived', 'cardDeleted', 'one that comes later']) expect(stopped(rule), rule).toEqual([])
    expect(told(spec({ state: 'building', stop: { rule: 'machine', reason: 'x', at: T1 } }))).toEqual([])
  })
  it('is what waits for a word of the person, by what this computer says of it and not another', () => {
    expect(told(spec({ amendments: [{ id: 'A1', state: 'accepted' }, { id: 'A2', state: 'pending' }] }))).toEqual(['waits_change amendment:A2'])
    const part = { workedMs: 0, spentUsd: null, turns: 0, asks: { delivery: { waits: 'word', seen: 's1' } } }
    expect(told(spec({}, { progress: { mac: part } }))).toEqual(['waits_delivery delivery:word:s1'])
    expect(told(spec({}, { progress: { pc: part } }))).toEqual([])
  })
  it('is that what it needs to go on waits for the person, when it is the one that asks for all, once for each time', () => {
    const asks = (of: string, why = 'signin', since = T1): object => ({ rail: { started: true, finished: false, log: [{ code: 'started', at: T1 }, { code: `waiting-${why}`, at: since }], asks: { of, why, since, said: 'x' } } })
    for (const state of ['building', 'delivered']) expect(factsIn(SPEC, spec({ mode: 'alone', state }, asks('claude')), reading()), state).toEqual([{ fact: `asks:signin:claude:${T1}`, kind: 'waits_you', at: Date.parse(T1) }])
    expect([told(spec({ mode: 'alone' }, asks('git', 'engine'))), told(spec({ mode: 'alone' }, asks('claude', 'signin', T2)))]).toEqual([[`waits_you asks:engine:git:${T1}`], [`waits_you asks:signin:claude:${T2}`]])
    // The rest of the ones that wait for the same say nothing, and neither does a wait that ends by itself.
    for (const code of ['waiting-signin', 'waiting-engine', 'waiting-quota', 'waiting-network', 'waiting-provider', 'waiting-delivery']) expect(told(spec({ mode: 'alone' }, { rail: { started: true, finished: false, log: [{ code, at: T1 }] } })), code).toEqual([])
    // It is with the person now, or it is over: what its rail had written down asks for nothing.
    expect([told(spec({ mode: 'live' }, asks('claude'))), told(spec({ mode: 'alone', state: 'closed' }, asks('claude'))), told(spec({ mode: 'alone', state: 'stopped', stop: { rule: 'person', reason: 'x', at: T2 } }, asks('claude')))]).toEqual([[], [], []])
  })
  it('is how its rail ended when it was built alone, once for each time that it ran', () => {
    expect(told(delivered(['started', T1], ['woken-ci', T1], ['finished', T2]))).toEqual([`ready ready:${T1}`])
    // Woken by a conflict days later, it ends once more: it is the same run, and it was already told.
    expect(told(delivered(['started', T1], ['finished', T1], ['woken-conflict', T2], ['finished', T3]))).toEqual([`ready ready:${T1}`])
    expect(told(delivered(['started', T1], ['finished', T1], ['started', T2], ['finished', T3]))).toEqual([`ready ready:${T2}`])
    for (const code of ['ended-mission', 'stopped', 'waiting-limit', 'woken-conflict', 'warned-budget']) expect(told(delivered(['started', T1], [code, T2])), code).toEqual([])
    expect(told(spec({ mode: 'live', state: 'delivered' }, rail(['started', T1], ['finished', T2])))).toEqual([])
    expect(told(spec({ mode: 'alone', state: 'delivered' }, { rail: { started: true, finished: false, log: [{ code: 'finished', at: T1 }] } }))).toEqual([])
    expect(told(spec({ mode: 'alone', state: 'delivered' }))).toEqual([])
  })
  it.each(['ended-budget', 'ended-failure'])('is that it did not pass its checks only when they were failing (%s), and never when they may have passed', code => {
    const ended = (checks?: string): string[] => told(delivered(['started', T1], [code, T2, checks]))
    expect(ended('failing')).toEqual([`ended ended:${code}:${T1}`])
    // They still run, they cannot because of a conflict, or it was written down before what they said was.
    for (const checks of ['pending', 'conflict', undefined, 'one that comes later']) expect(ended(checks), checks).toEqual([`ended_limit ended_limit:${code}:${T1}`])
  })
  it('is how its checks ended too, when they were still running as it reached its limit, also in a chain', () => {
    for (const how of [reading(), reading({ isChained: () => true })]) {
      const known = new Set(factsIn(SPEC, delivered(['started', T1], ['ended-budget', T2, 'pending']), how).map(({ fact }) => fact)), after = (...log: Line[]): Fact[] => factsIn(SPEC, delivered(['started', T1], ...log), how).filter(({ fact }) => isNew(fact, known))
      expect(after(['ended-budget', T3, 'failing'])).toEqual([{ fact: `ended:ended-budget:${T1}`, kind: 'ended', at: Date.parse(T3) }])
      expect(after(['ended-budget', T2, 'pending'], ['finished', T3])).toEqual([{ fact: `ready:${T1}`, kind: 'ready', at: Date.parse(T3) }])
    }
  })
  it('of a chain is not that it is ready, but everything else', () => {
    const chained = reading({ isChained: number => number === 15 })
    expect(told(delivered(['started', T1], ['finished', T2]), SPEC, chained)).toEqual([])
    expect(told(delivered(['started', T1], ['ended-budget', T2, 'failing']), SPEC, chained)).toEqual([`ended ended:ended-budget:${T1}`])
    expect(told(delivered(['started', T1], ['ended-budget', T2]), SPEC, chained)).toEqual([`ended_limit ended_limit:ended-budget:${T1}`])
    expect(told(spec({ state: 'stopped', stop: { rule: 'machine', reason: 'x', at: T1 } }), SPEC, chained)).toHaveLength(1)
  })
  it('goes from what presses most to what presses least', () => {
    const document = spec({ mode: 'alone', state: 'stopped', stop: { rule: 'personOnly', reason: 'x', at: T1 }, amendments: [{ id: 'A1', state: 'pending' }] }, { progress: { mac: { workedMs: 0, spentUsd: null, turns: 0, asks: { delivery: { waits: 'findings', seen: 's' } } } } })
    expect(factsIn(SPEC, document, reading()).map(({ kind }) => kind)).toEqual(['waits_you', 'waits_change', 'waits_delivery'])
  })
  it('is nothing when it was deleted, was never defined, or is of something else', () => {
    expect([told(null), told({ uid: 'u', card: {} }), told(spec({}), `project/${P}/meta`), told({}, 'preferences')]).toEqual([[], [], [], []])
  })
})

describe('what a chain has to tell', () => {
  const chain = (change: object = {}): Json => ({ id: 'K1', name: 'First', state: 'done', specs: [16, 17], doneAt: T2, ...change }) as unknown as Json
  const members = (...states: Json[]): NoticeReading => reading({ spec: number => states[number - 16] as unknown as SpecDocument ?? null })
  const good = delivered(['started', T1], ['finished', T1])
  it('is that it is over, when something came out of it and none of its Specs said that it went badly', () => {
    expect(told(chain(), CHAIN, members(good, good))).toEqual([`ready_chain done:${T2}`])
    expect(told(chain(), CHAIN, members(good, spec({ state: 'closed' })))).toHaveLength(1)
    for (const checks of ['failing', 'pending', undefined]) expect(told(chain(), CHAIN, members(good, delivered(['started', T1], ['ended-failure', T1, checks]))), checks).toEqual([])
    expect(told(chain(), CHAIN, members(spec({ state: 'discarded' }), spec({ state: 'discarded' })))).toEqual([])
    // Built live, the person was there all along.
    const live = spec({ mode: 'live', state: 'delivered' })
    expect([told(chain(), CHAIN, members(live, spec({ mode: 'live', state: 'closed' }))), told(chain(), CHAIN, members(live, good)).length]).toEqual([[], 1])
    for (const state of ['draft', 'running', 'held']) expect(told(chain({ state }), CHAIN, members(good, good)), state).toEqual([])
  })
  it('is that it waits for their answer, while its next step is an Intent that asks them something', () => {
    const waits = chain({ state: 'running', doneAt: undefined, asking: { spec: 17, at: T2 } }), asks = members(good, spec({ state: 'intent' }))
    expect(told(waits, CHAIN, asks)).toEqual([`waits_card asks:17:${T2}`])
    const [fact] = factsIn(CHAIN, waits, asks)
    expect([standsNow(CHAIN, waits, fact!, asks), isWaiting(fact!)]).toEqual(['yes', true])
    // They have answered, or it is held.
    expect(standsNow(CHAIN, waits, fact!, members(good, spec({ state: 'building' })))).toBe('over')
    expect(told({ ...(waits as object), state: 'held' } as Json, CHAIN, asks)).toEqual([])
  })
})

describe('what a mission has to tell', () => {
  const message = (id: string, change: Partial<MissionMessage> = {}): MissionMessage => ({ id, role: 'user', content: 'x', at: '2026-12-24 10:00:00', ...change })
  const answer = (change: Partial<MissionMessage> = {}): MissionMessage => message('a1', { role: 'assistant', at: '2026-12-24 10:05:00', ...change })
  const mission = (messages: MissionMessage[], rest: object = {}): Json => ({ title: 'Checkout', home: 'mac', messages, ...rest }) as unknown as Json
  const facts = (...given: Parameters<typeof mission>): Fact[] => factsIn(MISSION, mission(...given), reading())
  it('is each card that waits', () => {
    expect(facts([], { asks: [{ card: 'c1', seen: 's1' }, { card: 'c2', seen: 's2' }] }).map(({ kind, fact }) => [kind, fact])).toEqual([['waits_card', 'card:c1:s1'], ['waits_card', 'card:c2:s2']])
  })
  it('is that the agent answered, only for the phone that wrote the last thing', () => {
    expect(facts([message('q1', { byOrder: 'phone' }), answer()])).toEqual([{ fact: 'answer:q1', kind: 'answers', at: Date.parse('2026-12-24T10:05:00Z'), to: 'phone' }])
    // What Specrails says by itself is not the person's.
    expect(facts([message('q1', { byOrder: 'phone' }), message('q2', { turnOrigin: 'wake' as MissionMessage['turnOrigin'] }), answer()]).map(({ fact }) => fact)).toEqual(['answer:q1'])
    for (const [why, messages, rest] of [
      ['written on a computer', [message('q1'), answer()], {}], ['later on a computer', [message('q1', { byOrder: 'phone' }), answer(), message('q2')], {}],
      ['it still works', [message('q1', { byOrder: 'phone' }), answer()], { workingSince: T1 }], ['nothing said yet', [message('q1', { byOrder: 'phone' }), answer({ content: '  ' })], {}],
      ['it was answered before', [answer(), message('q1', { byOrder: 'phone' })], {}], ['not taken yet', [message('q1', { byOrder: 'phone', delivery: 'queued' as MissionMessage['delivery'] }), answer()], {}],
    ] as Array<[string, MissionMessage[], object]>) expect(facts(messages, rest), why).toEqual([])
  })
  it('is not what it had said when its turn was stopped or failed, by what the mission says of that turn', () => {
    const asked = message('q1', { byOrder: 'phone' }), ends = (turn: string, status = 'stopped'): MissionMessage => message(`end-${turn}`, { role: 'system', turn, content: JSON.stringify({ kind: 'turn-end', v: 1, status }) })
    const told = (...messages: MissionMessage[]): string[] => facts([asked, ...messages]).map(({ fact }) => fact)
    expect([told(answer({ turn: 't1' }), ends('t1')), told(answer({ turn: 't1' }), ends('t1', 'failed'))]).toEqual([[], []])
    // It goes on, and that is its answer. That a later turn of its own is cut does not take it back.
    expect(told(answer({ turn: 't1' }), ends('t1'), answer({ id: 'a2', turn: 't2' }))).toEqual(['answer:q1'])
    expect(told(answer({ turn: 't1' }), ends('t2'))).toEqual(['answer:q1'])
    // What it did is a line of its own, and says nothing of how it ended.
    expect(told(answer({ turn: 't1' }), message('w1', { role: 'system', turn: 't1', content: '{"kind":"turn-work"}' }))).toEqual(['answer:q1'])
  })
})

describe('a fact', () => {
  it('is told once, and one that lost its version only when nothing of that word was known', () => {
    expect([isNew('ready:1', new Set()), isNew('ready:1', new Set(['ready:1'])), isNew('ready:2', new Set(['ready:1']))]).toEqual([true, false, true])
    const cut = delivered(['woken-ci', T1], ['finished', T2])
    expect([told(cut), told(delivered(['woken-ci', T1], ['ended-budget', T2]))]).toEqual([['ready ready:?'], ['ended_limit ended_limit:?']])
    expect([isNew('ready:?', new Set(['ended:ended-budget:1'])), isNew('ready:?', new Set(['ready:1'])), isNew('ready:?', new Set(['ready:?']))]).toEqual([true, false, false])
  })
  it('lasts six hours since it happened, or a day while it waits, and what can be answered at the computer gives a minute', () => {
    const now = Date.parse(T3), at = Date.parse(T1)
    expect((['stopped', 'ended', 'ended_limit', 'ready', 'ready_chain', 'answers'] as const).map(kind => [lastsUntil({ kind, at }, now) - at, dueFrom({ kind }, now) - now])).toEqual(Array(6).fill([6 * HOUR, 0]))
    expect((['waits_change', 'waits_card', 'waits_delivery'] as const).map(kind => [lastsUntil({ kind, at: null }, now) - now, dueFrom({ kind }, now) - now])).toEqual(Array(3).fill([24 * HOUR, 60_000]))
    expect([lastsUntil({ kind: 'waits_you', at }, now) - now, dueFrom({ kind: 'waits_you' }, now) - now]).toEqual([24 * HOUR, 0])
  })
  it('still waits, will wait again when its agent ends its turn, or is over', () => {
    const card = { fact: 'card:c1:s1', kind: 'waits_card' } as const, delivery = { fact: 'delivery:word:s1', kind: 'waits_delivery' } as const, how = reading()
    const mission = (rest: object): Json => ({ home: 'mac', messages: [], ...rest }) as unknown as Json, part = (rest: object): Json => spec({}, { progress: { mac: { workedMs: 0, spentUsd: null, turns: 0, ...rest } } })
    expect([mission({ asks: [{ card: 'c1', seen: 's1' }] }), mission({ workingSince: T1 }), mission({}), null].map(content => standsNow(MISSION, content, card, how))).toEqual(['yes', 'later', 'over', 'over'])
    expect([part({ asks: { delivery: { waits: 'word', seen: 's1' } } }), part({ workingSince: T1 }), part({ delivering: true }), part({ asks: { delivery: { waits: 'word', seen: 's2' } } })].map(content => standsNow(SPEC, content, delivery, how))).toEqual(['yes', 'later', 'later', 'over'])
  })
  it('that asks for what its agent needs is over as soon as the Spec goes on, or asks for something else', () => {
    const asks = (of: string, since: string): Json => spec({ mode: 'alone' }, { rail: { started: true, finished: false, log: [], asks: { of, why: 'signin', since } } }), fact = { fact: `asks:signin:claude:${T1}`, kind: 'waits_you' } as const
    expect([asks('claude', T1), asks('claude', T2), asks('git', T1), spec({ mode: 'alone' }, { rail: { started: true, finished: false, log: [] } })].map(content => standsNow(SPEC, content, fact, reading()))).toEqual(['yes', 'over', 'over', 'over'])
  })
  it('of something that happened stands while nobody has seen to it', () => {
    const how = reading(), stop = { fact: `stopped:machine:${T1}`, kind: 'stopped' } as const, ready = { fact: `ready:${T1}`, kind: 'ready' } as const, done = { fact: `done:${T2}`, kind: 'ready_chain' } as const, answered = { fact: 'answer:q1', kind: 'answers' } as const
    const stopped = (at: string): Json => spec({ state: 'stopped', stop: { rule: 'machine', reason: 'x', at } })
    expect([stopped(T1), stopped(T2), spec({ state: 'building' }), null].map(content => standsNow(SPEC, content, stop, how))).toEqual(['yes', 'over', 'over', 'over'])
    // A conflict that its agent is solving, or that it is in a chain now, does not undo it.
    const solving = spec({ mode: 'alone', state: 'delivered' }, { rail: { started: true, finished: false, log: [{ code: 'started', at: T1 }, { code: 'woken-conflict', at: T2 }] } })
    expect([delivered(['started', T1], ['finished', T2]), solving].map(content => standsNow(SPEC, content, ready, how))).toEqual(['yes', 'yes'])
    expect(standsNow(SPEC, delivered(['started', T1], ['finished', T2]), ready, reading({ isChained: () => true }))).toBe('yes')
    expect([delivered(['started', T2], ['finished', T3]), delivered(['started', T1], ['ended-failure', T3]), delivered(['started', T1], ['ended-failure', T3, 'failing']), spec({ state: 'closed' }), spec({ state: 'discarded' })].map(content => standsNow(SPEC, content, ready, how))).toEqual(Array(5).fill('over'))
    // The same of one that reached its limit, whatever word it is told with.
    for (const [kind, checks] of [['ended', 'failing'], ['ended_limit', 'pending']] as const) {
      const limit = { fact: `${kind}:ended-budget:${T1}`, kind }
      expect([delivered(['started', T1], ['ended-budget', T2, checks]), solving, delivered(['started', T1], ['ended-budget', T2, checks], ['finished', T3]), spec({ state: 'closed' })].map(content => standsNow(SPEC, content, limit, how)), kind).toEqual(['yes', 'yes', 'over', 'over'])
    }
    // Once it is known how its checks ended, that alone is told.
    expect(standsNow(SPEC, delivered(['started', T1], ['ended-budget', T3, 'failing']), { fact: `ended_limit:ended-budget:${T1}`, kind: 'ended_limit' }, how)).toBe('over')
    const chain = (change: object): Json => ({ id: 'K1', state: 'done', specs: [16], doneAt: T2, ...change }) as unknown as Json, member = reading({ spec: () => delivered(['started', T1], ['finished', T1]) as unknown as SpecDocument })
    expect([chain({}), chain({ state: 'held', doneAt: undefined })].map(content => standsNow(CHAIN, content, done, member))).toEqual(['yes', 'over'])
    const says = (id: string, change: object = {}): object => ({ id, role: 'user', content: 'x', at: '2026-12-24 10:00:00', ...change }), q1 = says('q1', { byOrder: 'phone' }), a1 = says('a1', { role: 'assistant' })
    const mission = (messages: object[], rest: object = {}): Json => ({ home: 'mac', messages, ...rest }) as unknown as Json
    // Its agent may go on by itself. The person who writes again has read it.
    expect([mission([q1, a1]), mission([q1, a1], { workingSince: T1 }), mission([q1, a1, says('q2')]), mission([q1, a1, says('q2', { byOrder: 'phone' })], { workingSince: T1 })].map(content => standsNow(MISSION, content, answered, how))).toEqual(['yes', 'yes', 'over', 'over'])
  })
  it('waits for the person while it stands, or only happened', () => {
    const kinds = ['waits_you', 'waits_change', 'waits_card', 'waits_delivery', 'stopped', 'ended', 'ended_limit', 'ready', 'ready_chain', 'answers'] as const
    expect(kinds.filter(kind => isWaiting({ kind }))).toEqual(['waits_you', 'waits_change', 'waits_card', 'waits_delivery', 'stopped'])
  })
  it('is none, and is over, once its Spec is in the trash: it keeps there all that it had', () => {
    const how = reading(), asks = { progress: { mac: { workedMs: 0, spentUsd: null, turns: 0, asks: { delivery: { waits: 'word', seen: 's1' } } } } }
    for (const [fact, kind, record, rest] of [
      [`stopped:machine:${T1}`, 'stopped', { state: 'stopped', stop: { rule: 'machine', reason: 'x', at: T1 } }, {}],
      ['amendment:A1', 'waits_change', { amendments: [{ id: 'A1', state: 'pending' }] }, {}],
      [`asks:signin:claude:${T1}`, 'waits_you', { mode: 'alone' }, { rail: { started: true, finished: false, log: [], asks: { of: 'claude', why: 'signin', since: T1 } } }],
      ['delivery:word:s1', 'waits_delivery', {}, asks],
      [`ready:${T1}`, 'ready', { mode: 'alone', state: 'delivered' }, rail(['started', T1], ['finished', T2])],
      [`ended_limit:ended-budget:${T1}`, 'ended_limit', { mode: 'alone', state: 'delivered' }, rail(['started', T1], ['ended-budget', T2])],
    ] as const) {
      const stands = [{}, { trashedAt: T3 }].map(trash => { const content = spec(record, { ...rest, ...trash }); return [told(content).length, standsNow(SPEC, content, { fact, kind }, how)] })
      expect(stands, kind).toEqual([[1, 'yes'], [0, 'over']])
    }
    // Whatever its agent was doing when it was deleted.
    expect(standsNow(SPEC, spec({}, { trashedAt: T3, progress: { mac: { workedMs: 0, spentUsd: null, turns: 0, workingSince: T1 } } }), { fact: 'delivery:word:s1', kind: 'waits_delivery' }, how)).toBe('over')
  })
  it('opens where the person sees it', () => {
    expect([SPEC, CHAIN, MISSION, 'preferences'].map(addressOf)).toEqual([`spec/${P}/15`, `chain/${P}/K1`, `mission/${P}/${M}`, 'inbox'])
  })
})
