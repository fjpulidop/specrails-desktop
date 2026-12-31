import { afterEach, describe, expect, it, vi } from 'vitest'
import { boundary, callEnded, callStarted, newTurn, said, type PieceChange, type TurnPieces } from '../../agent-sessions'
import { liveTurnEnded, liveTurnMoved, liveTurnOf, liveTurnsOf, liveTurnsRetrying, liveTurnStarted, liveTurnView, onBackgroundTurnEnded, openTextOf, sendableText } from './mission-live'

const at = (second: number) => `2026-12-25T10:00:0${second}.000Z`

describe('what the agent of a mission is doing now', () => {
  let pieces: TurnPieces = newTurn('t1', at(0))
  const tell = ([next, changes]: [TurnPieces, PieceChange[]], input?: string): void => {
    pieces = next
    for (const change of changes) liveTurnMoved('c', 't1', `p${change.piece.index}`, change, input)
  }
  const start = (lane: 'person' | 'background' = 'person'): void => {
    pieces = newTurn('t1', at(0))
    liveTurnStarted('c', lane, { turnId: 't1', origin: 'user', startedAt: at(0) })
  }
  afterEach(() => { liveTurnEnded('c', 'person'); liveTurnEnded('c', 'background') })

  it('keeps the piece that is open for whoever opens the mission in the middle of it, and forgets it when it closes', () => {
    start()
    expect(liveTurnOf('c', 'person')).toEqual({ turnId: 't1', origin: 'user', startedAt: at(0), coreSessionId: null, piece: null, tool: null, isRetrying: false })
    tell(said(pieces, { delta: 'Hello ', at: at(1) }))
    tell(said(pieces, { delta: 'there', at: at(2) }))
    expect(liveTurnOf('c', 'person')!.piece).toEqual({ kind: 'said', id: 'p0', startedAt: at(1), grewAt: expect.any(String), text: 'Hello there' })
    expect(openTextOf(liveTurnOf('c', 'person'))).toBe('Hello there')
    // The text goes beside it, once.
    expect(liveTurnView(liveTurnOf('c', 'person')!)).toEqual({ id: 't1', origin: 'user', startedAt: at(0), piece: { kind: 'said', id: 'p0', startedAt: at(1), grewAt: expect.any(String) } })
    tell(boundary(pieces, at(3)))
    expect([liveTurnOf('c', 'person')!.piece, openTextOf(liveTurnOf('c', 'person'))]).toEqual([null, ''])
  })

  it('says which call runs now, the newest of them, and what the piece has done until here', () => {
    start()
    tell(callStarted(pieces, { id: 'a', tool: 'Read', input: { file_path: 'a.ts' }, at: at(1) }), '{"file_path":"a.ts"}')
    tell(callStarted(pieces, { id: 'b', tool: 'Bash', input: { command: 'npm test' }, at: at(2) }), '{"command":"npm test"}')
    expect(liveTurnOf('c', 'person')).toMatchObject({ tool: 'Bash', piece: { kind: 'work', id: 'p0', now: { toolId: 'b', tool: 'Bash', do: 'run', input: '{"command":"npm test"}', startedAt: at(2) }, work: { calls: 2, running: 2, did: [] } } })
    tell(callEnded(pieces, { id: 'b', state: 'failed', at: at(3) }))
    expect(liveTurnOf('c', 'person')!.piece).toMatchObject({ now: { toolId: 'a', input: '{"file_path":"a.ts"}' }, work: { running: 1, failed: 0, erred: 1 } })
    tell(callEnded(pieces, { id: 'a', state: 'done', at: at(4) }))
    expect(liveTurnOf('c', 'person')!.piece).toMatchObject({ now: null, work: { running: 0 } })
  })

  it('says to a window whether the calls can be read again, and never where they are', () => {
    start()
    tell(callStarted(pieces, { id: 'a', tool: 'Bash', input: {}, at: at(1), seq: 7 }))
    expect(liveTurnView(liveTurnOf('c', 'person')!).piece).toMatchObject({ work: expect.not.objectContaining({ canOpen: true }) })
    liveTurnStarted('c', 'person', { turnId: 't1', origin: 'user', startedAt: at(0), coreSessionId: 'c' })
    pieces = newTurn('t1', at(0))
    tell(callStarted(pieces, { id: 'a', tool: 'Bash', input: {}, at: at(1), seq: 7 }))
    expect(liveTurnOf('c', 'person')).toMatchObject({ coreSessionId: 'c', piece: { firstSeq: 7 } })
    const { piece } = liveTurnView(liveTurnOf('c', 'person')!)
    expect(piece).toMatchObject({ kind: 'work', work: { calls: 1, canOpen: true } })
    expect(piece).not.toHaveProperty('firstSeq')
  })

  it('says that the provider is being tried again, until its next news', () => {
    liveTurnsRetrying('c')
    start()
    liveTurnsRetrying('c')
    expect(liveTurnView(liveTurnOf('c', 'person')!)).toEqual({ id: 't1', origin: 'user', startedAt: at(0), isRetrying: true, piece: null })
    tell(said(pieces, { delta: 'Back', at: at(1) }))
    expect(liveTurnView(liveTurnOf('c', 'person')!)).not.toHaveProperty('isRetrying')
  })

  it('a call that ends after its piece closed does not bring that piece back', () => {
    start()
    tell(callStarted(pieces, { id: 'a', tool: 'Bash', input: {}, at: at(1) }))
    tell(said(pieces, { delta: 'Meanwhile', at: at(2) }))
    tell(callEnded(pieces, { id: 'a', state: 'done', at: at(3) }))
    expect(liveTurnOf('c', 'person')!.piece).toMatchObject({ kind: 'said', text: 'Meanwhile' })
  })

  it('has the turn that the person asked for and the one the agent runs on its own apart, and tells when the second ends', () => {
    const ended = vi.fn(), off = onBackgroundTurnEnded(ended)
    start('background')
    liveTurnStarted('c', 'person', { turnId: 't2', origin: 'user', startedAt: at(1) })
    tell(said(pieces, { delta: 'The tests pass', at: at(1) }))
    expect([openTextOf(liveTurnOf('c', 'background')), openTextOf(liveTurnOf('c', 'person'))]).toEqual(['The tests pass', ''])
    expect(liveTurnsOf('c').map(({ turnId }) => turnId)).toEqual(['t2', 't1'])
    // Another turn's end, or one of another lane, ends nothing here.
    liveTurnEnded('c', 'background', 'stale')
    liveTurnEnded('c', 'person', 't2')
    expect([liveTurnOf('c', 'background')?.turnId, ended.mock.calls]).toEqual(['t1', []])
    liveTurnEnded('c', 'background', 't1')
    expect([liveTurnOf('c', 'background'), ended.mock.calls]).toEqual([null, [['c']]])
    off()
    start('background'); liveTurnEnded('c', 'background')
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('what is said of a turn that is not open is not kept', () => {
    start()
    liveTurnEnded('c', 'person', 't1')
    tell(said(pieces, { delta: 'late', at: at(1) }))
    expect(liveTurnOf('c', 'person')).toBeNull()
  })
})

describe('what can leave this computer of a text that is being written', () => {
  it('all but its last word, until a second goes by without news', () => {
    expect(sendableText('It is in /Users/an', 0)).toBe('It is in ')
    expect(sendableText('It is in /Users/an', 1_000)).toBe('It is in /Users/an')
    expect(sendableText('It is there. ', 0)).toBe('It is there. ')
    expect(sendableText('/Users', 0)).toBe('')
  })

  it('a word that no path or key would be is not waited for, nor what is not ASCII', () => {
    expect(sendableText(`See ${'a'.repeat(512)}`, 0)).toBe('See ')
    expect(sendableText(`See ${'a'.repeat(513)}`, 0)).toHaveLength(517)
    expect(sendableText('三つの試験が失敗しました', 0)).toBe('三つの試験が失敗しました')
  })
})
