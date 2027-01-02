import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '../agent-api'
import { EMPTY_LIVE, type AgentConvLive, type LivePiece, type LiveTurn } from '../live-store'
import { isToRead, lastToRead, transcriptItems } from '../transcript-list'

const at = (second: number): string => new Date(Date.UTC(2026, 11, 25, 10, 0, second)).toISOString()
const row = (id: string, second: number, some: Partial<AgentMessage> = {}): AgentMessage => ({ id, conversation_id: 'm', role: 'assistant', content: id, created_at: at(second), ...some })
const user = (id: string, second: number, some: Partial<AgentMessage> = {}): AgentMessage => row(id, second, { role: 'user', ...some })
const said = (id: string, second: number, turn = 't1', some: Partial<AgentMessage> = {}): AgentMessage => row(id, second, { core_turn_id: turn, turn_origin: 'user', ...some })
const group = (turn: string) => ({ kind: 'turn-work' as const, turnId: turn, startedAt: at(0), endedAt: null, calls: 1, running: 1, failed: 0, asked: 0, did: [] })
const work = (id: string, second: number, turn = 't1'): AgentMessage => said(id, second, turn, { role: 'system', content: JSON.stringify(group(turn)) })
const record = (id: string, second: number, kind: string): AgentMessage => row(id, second, { role: 'system', content: JSON.stringify({ kind }) })
const turnOf = (piece: LivePiece | null, id = 't1', origin: LiveTurn['origin'] = 'user'): LiveTurn => ({ id, origin, startedAt: at(1), piece })
const running = (some: Partial<AgentConvLive>): AgentConvLive => ({ ...EMPTY_LIVE, isStreaming: true, startedAt: at(1), ...some })
const items = (rows: AgentMessage[], live: AgentConvLive = EMPTY_LIVE) => transcriptItems('m', rows, live)
const order = (rows: AgentMessage[], live?: AgentConvLive) => items(rows, live).map(({ row: { id } }) => id)

describe('what a conversation draws', () => {
  it('puts what is open where its time says, with the key that its row will have', () => {
    const rows = [user('u1', 0, { queue_id: 'q1' }), said('a1', 2)]
    const piece: LivePiece = { kind: 'said', id: 'a2', startedAt: at(4) }
    const open = items(rows, running({ turn: turnOf(piece) }))
    expect(open.map(({ key, isOpen, isLive }) => [key, isOpen, isLive])).toEqual([['q1', false, false], ['a1', false, true], ['a2', true, true]])
    // The same object while the piece is the same: a word that comes does not draw it again.
    expect(items([...rows], running({ turn: turnOf(piece) }))[2].row).toBe(open[2].row)
    // A message in the middle came before what the agent says now.
    expect(order([...rows, user('u2', 3)], running({ turn: turnOf(piece) }))).toEqual(['u1', 'a1', 'u2', 'a2'])
    // Its row is there already: it is not drawn twice.
    expect(order([...rows, said('a2', 4)], running({ turn: turnOf(piece) }))).toEqual(['u1', 'a1', 'a2'])
  })

  it('gives a message that is on its way and its row the same key, and two of the same message two', () => {
    expect(items([user('local-u-q1', 0)]).map(({ key }) => key)).toEqual(['q1'])
    expect(items([user('u1', 0, { queue_id: 'q1' })]).map(({ key }) => key)).toEqual(['q1'])
    expect(items([user('u1', 0, { queue_id: 'q1' }), user('u2', 1, { queue_id: 'q1' })]).map(({ key }) => key)).toEqual(['q1', 'u2'])
  })

  it('keeps what a turn of the agent does on its own beside the one of the person', () => {
    const own = turnOf({ kind: 'said', id: 'b1', startedAt: at(2) }, 'own', 'subagent')
    const person = turnOf({ kind: 'work', id: 'w1', startedAt: at(3), work: group('t1') })
    expect(order([user('u1', 0)], running({ turn: person, background: own }))).toEqual(['u1', 'b1', 'w1'])
  })

  it('leaves out records, and what waits for the text before it to be out', () => {
    const rows = [user('u1', 0), record('plan', 1, 'mission-plan'), record('framing', 1, 'spec-framing.committed'), said('a1', 2), work('w1', 3)]
    expect(order(rows)).toEqual(['u1', 'a1', 'w1'])
    expect(order(rows, { ...EMPTY_LIVE, waiting: new Set(['w1']) })).toEqual(['u1', 'a1'])
    const piece: LivePiece = { kind: 'said', id: 'a2', startedAt: at(4) }
    expect(order(rows, running({ turn: turnOf(piece), waiting: new Set(['a2']) }))).toEqual(['u1', 'a1', 'w1'])
  })

  it('draws once what was asked again and again while nobody could answer', () => {
    const asked = (id: string, second: number): AgentMessage => user(id, second, { context_refs: [{ kind: 'system-briefing', id }] as never })
    const wait = record('wait', 3, 'rail-wait')
    // The line of the wait is no answer, and neither is a record: the last time stands for all.
    expect(order([asked('r1', 0), wait, asked('r2', 4), record('plan', 5, 'mission-plan'), asked('r3', 6), said('a1', 7)])).toEqual(['wait', 'r3', 'a1'])
    // What the agent did or said, and what the person wrote, is.
    expect(order([asked('r1', 0), work('w1', 1), wait, asked('r2', 4), said('a1', 5), asked('r3', 6), user('u1', 7), asked('r4', 8)])).toEqual(['r1', 'w1', 'wait', 'r2', 'a1', 'r3', 'u1', 'r4'])
    expect(order([asked('r1', 0), asked('r2', 4)], running({ turn: turnOf({ kind: 'said', id: 'a1', startedAt: at(2) }) }))).toEqual(['r1', 'a1', 'r2'])
  })

  it('puts the pieces of a turn closer than two turns, what it does right under the words that go with it, and gives the time to the last thing said of each one', () => {
    const drawn = items([user('u1', 0), said('a1', 1), work('w1', 2), said('a2', 3), user('u2', 4), said('b1', 5, 't2'), work('w2', 6, 't2'), user('u3', 7), row('old', 8)])
    expect(drawn.map(({ gap }) => gap)).toEqual(['none', 'turn', 'work', 'piece', 'turn', 'turn', 'work', 'turn', 'turn'])
    expect(drawn.filter(({ begins }) => begins).map(({ row: { id } }) => id)).toEqual(['u1', 'a1', 'u2', 'b1', 'u3', 'old'])
    expect(drawn.filter(({ ends }) => ends).map(({ row: { id } }) => id)).toEqual(['a2', 'b1', 'old'])
  })

  it('puts the line of what runs where its row will be, and one that follows no words of its turn as any other piece', () => {
    const end = said('e1', 4, 't1', { role: 'system', content: JSON.stringify({ kind: 'turn-end', turnId: 't1', status: 'stopped', code: 'stopped' }) })
    const gaps = (rows: AgentMessage[], live?: AgentConvLive) => items(rows, live).map(({ gap }) => gap)
    expect(gaps([user('u1', 0), said('a1', 1)], running({ turn: turnOf({ kind: 'work', id: 'w1', startedAt: at(2), work: group('t1') }) }))).toEqual(['none', 'turn', 'work'])
    expect(gaps([user('u1', 0), work('w1', 1), user('u2', 2), work('w2', 3), end])).toEqual(['none', 'turn', 'turn', 'turn', 'piece'])
    expect(gaps([said('a1', 1), work('w2', 3, 't2'), work('w3', 5, 't2')])).toEqual(['none', 'turn', 'piece'])
  })

  it('has no last thing said while the turn goes on, also when it is tried again as another one', () => {
    const rows = [user('u1', 0), said('a1', 2)]
    const ends = (live: AgentConvLive) => items(rows, live).filter((item) => item.ends).map(({ row: { id } }) => id)
    expect(ends(running({ turn: turnOf(null) }))).toEqual([])
    expect(ends(running({ turn: turnOf(null, 't1-again') }))).toEqual([])
    expect(ends(running({ startedAt: at(3) }))).toEqual(['a1'])
    // A turn of the agent's own does not take the time from what was said before.
    expect(ends({ ...EMPTY_LIVE, background: turnOf(null, 'own', 'subagent') })).toEqual(['a1'])
  })

  it('answers the last thing to read, not the lines of what the agent did or how it ended', () => {
    const end = said('e1', 5, 't1', { role: 'system', content: JSON.stringify({ kind: 'turn-end', turnId: 't1', status: 'stopped', code: 'stopped' }) })
    const rows = [user('u1', 0), said('a1', 1), work('w1', 2), record('plan', 3, 'mission-plan'), end]
    expect(lastToRead(rows)?.id).toBe('a1')
    expect(rows.filter(isToRead).map(({ id }) => id)).toEqual(['u1', 'a1'])
    expect(lastToRead([...rows, record('limit', 6, 'usage-limit')])?.id).toBe('limit')
    // What a Spec that is built alone waits for calls nobody.
    expect(lastToRead([...rows, record('wait', 6, 'rail-wait')])?.id).toBe('a1')
    expect(lastToRead([])).toBeNull()
  })
})
