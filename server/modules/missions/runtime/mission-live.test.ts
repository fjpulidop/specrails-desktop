import { describe, expect, it } from 'vitest'
import { backgroundTurnEnded, backgroundTurnOf, backgroundTurnSaid, backgroundTurnStarted, backgroundTurnUsed } from './mission-live'

describe('a mission turn the session started itself', () => {
  it('keeps what a client opening the mission mid-turn would have heard', () => {
    backgroundTurnStarted('c', 't1', 'now')
    backgroundTurnSaid('c', 't1', 'Hello ')
    backgroundTurnSaid('c', 't1', 'there')
    backgroundTurnUsed('c', 't1', 'Read')
    backgroundTurnSaid('c', 'stale', 'nope')
    expect(backgroundTurnOf('c')).toEqual({ turnId: 't1', startedAt: 'now', text: 'Hello there', tool: 'Read' })
    backgroundTurnEnded('c', 'stale')
    expect(backgroundTurnOf('c')).not.toBeNull()
    backgroundTurnEnded('c', 't1')
    expect(backgroundTurnOf('c')).toBeNull()
  })
})
