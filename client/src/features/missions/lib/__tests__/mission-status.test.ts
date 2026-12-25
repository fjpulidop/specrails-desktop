import { describe, expect, it } from 'vitest'
import { statusAt, type TurnNews } from '../mission-status'

const T = 1_000_000
const news = (some: Partial<TurnNews> = {}): TurnNews => ({ isStopping: false, isRetrying: false, isCalling: false, isComingOut: false, calledAt: null, saidAt: null, heardAt: T, ...some })

describe('what the agent is doing', () => {
  it('thinks until something is heard, and says that it goes on after 45 s without news', () => {
    expect(statusAt(news(), T)).toEqual({ status: 'thinking', until: T + 45_000 })
    expect(statusAt(news(), T + 44_999).status).toBe('thinking')
    expect(statusAt(news(), T + 45_000)).toEqual({ status: 'stillThinking', until: null })
  })

  it('works while a call runs, and for half a second after it', () => {
    expect(statusAt(news({ isCalling: true }), T + 10).status).toBe('working')
    expect(statusAt(news({ isCalling: true }), T + 60_000).status).toBe('stillWorking')
    expect(statusAt(news({ calledAt: T }), T + 499)).toEqual({ status: 'working', until: T + 500 })
    expect(statusAt(news({ calledAt: T }), T + 500).status).toBe('thinking')
  })

  it('writes while text comes out or came a moment ago: an open text says nothing by itself', () => {
    expect(statusAt(news({ saidAt: T }), T + 100)).toEqual({ status: 'writing', until: T + 500 })
    expect(statusAt(news({ saidAt: T, isComingOut: true }), T + 560).status).toBe('writing')
    expect(statusAt(news({ saidAt: T }), T + 500).status).toBe('thinking')
    expect(statusAt(news({ saidAt: T, calledAt: T }), T + 100).status).toBe('writing')
    expect(statusAt(news({ saidAt: T, isComingOut: true, isCalling: true }), T + 100).status).toBe('working')
  })

  it('says before anything else that it is being stopped, and then that there is no connection', () => {
    expect(statusAt(news({ isStopping: true, isRetrying: true, isCalling: true }), T)).toEqual({ status: 'stopping', until: null })
    expect(statusAt(news({ isRetrying: true, isCalling: true }), T + 90_000)).toEqual({ status: 'retrying', until: null })
  })
})
