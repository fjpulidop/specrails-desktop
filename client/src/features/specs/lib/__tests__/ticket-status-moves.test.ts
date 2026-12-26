import { describe, expect, it } from 'vitest'
import { boardStatus, followCardMove, newIntent, type SpecRecord } from '../../../../../../server/modules/specs/domain/spec-record'
import type { SpecState } from '../spec-record'
import { cardMoves, sharedCardMoves } from '../ticket-status-moves'

const NOW = '2026-12-01T10:00:00.000Z'
const card = (id: number, state: SpecState) => ({ id, status: boardStatus(state) })

describe('the moves of a card by hand', () => {
  it.each<[SpecState, string[]]>([
    ['intent', ['cancelled']], ['saved', ['cancelled']], ['building', ['cancelled']], ['stopped', ['cancelled']],
    ['delivered', ['done']], ['closed', []], ['discarded', ['todo']],
  ])('of a Spec that is %s are %j, and the server follows them', (state, moves) => {
    expect(cardMoves(boardStatus(state), { state })).toEqual(moves)
    const record: SpecRecord = { ...newIntent(1, NOW, { title: 'Export the customers' }), state }
    for (const move of cardMoves(boardStatus(state), { state })) expect(followCardMove(record, move, NOW).state).not.toBe(state)
  })

  it('are the person\'s when the card has no Spec behind it', () => {
    expect(cardMoves('todo', undefined)).toEqual(['done', 'cancelled'])
    expect(cardMoves('done', undefined)).toEqual(['todo'])
    expect(cardMoves('cancelled', undefined)).toEqual(['todo'])
  })

  it('of several cards are the ones that all of them take', () => {
    const states: Array<[number, SpecState]> = [[1, 'saved'], [2, 'stopped'], [3, 'delivered']]
    const specs = new Map(states.map(([id, state]) => [id, { state }])), cards = states.map(([id, state]) => card(id, state))
    expect(sharedCardMoves(cards.slice(0, 2), specs)).toEqual(['cancelled'])
    expect(sharedCardMoves(cards, specs)).toEqual([])
    expect(sharedCardMoves([], specs)).toEqual([])
  })
})
