import { describe, expect, it } from 'vitest'
import { saysAt, statusAt, type MissionStatus, type StatusSaid, type TurnNews } from '../mission-status'
import wordCases from './status-word-cases.json'

const T = 1_000_000
const news = (some: Partial<TurnNews> = {}): TurnNews => ({ isStopping: false, isRetrying: false, isCalling: false, isComingOut: false, sentAt: null, calledAt: null, saidAt: null, heardAt: T, ...some })

describe('what the agent is doing', () => {
  it('thinks until something is heard, and says that it goes on after 45 s without news', () => {
    expect(statusAt(news(), T)).toEqual({ status: 'thinking', until: T + 45_000 })
    expect(statusAt(news(), T + 44_999).status).toBe('thinking')
    expect(statusAt(news(), T + 45_000)).toEqual({ status: 'stillThinking', until: null })
  })

  it('works while a call runs, and for a second after it', () => {
    expect(statusAt(news({ isCalling: true }), T + 10).status).toBe('working')
    expect(statusAt(news({ isCalling: true }), T + 60_000).status).toBe('stillWorking')
    expect(statusAt(news({ calledAt: T }), T + 999)).toEqual({ status: 'working', until: T + 1_000 })
    expect(statusAt(news({ calledAt: T }), T + 1_000).status).toBe('thinking')
  })

  it('writes while text comes out or came a moment ago: an open text says nothing by itself', () => {
    expect(statusAt(news({ saidAt: T }), T + 100)).toEqual({ status: 'writing', until: T + 1_000 })
    expect(statusAt(news({ saidAt: T, isComingOut: true }), T + 1_060).status).toBe('writing')
    expect(statusAt(news({ saidAt: T }), T + 1_000).status).toBe('thinking')
    expect(statusAt(news({ saidAt: T, calledAt: T }), T + 100).status).toBe('writing')
    expect(statusAt(news({ saidAt: T, isComingOut: true, isCalling: true }), T + 100).status).toBe('working')
  })

  it('says that a message is on its way when it takes two seconds to get there', () => {
    expect(statusAt(news({ sentAt: T }), T + 1_999)).toEqual({ status: 'thinking', until: T + 2_000 })
    expect(statusAt(news({ sentAt: T }), T + 2_000)).toEqual({ status: 'sending', until: null })
    expect(statusAt(news({ sentAt: T, isRetrying: true }), T + 2_000).status).toBe('retrying')
  })

  it('says before anything else that it is being stopped, and then that there is no connection', () => {
    expect(statusAt(news({ isStopping: true, isRetrying: true, isCalling: true }), T)).toEqual({ status: 'stopping', until: null })
    expect(statusAt(news({ isRetrying: true, isCalling: true }), T + 90_000)).toEqual({ status: 'retrying', until: null })
  })

  it.each(wordCases)('stays long enough to be read: $of', ({ is, says }) => {
    const said: Array<[number, MissionStatus]> = []
    let word: StatusSaid | null = null
    for (let now = 0; now < 8_000; now += 10) {
      const status = is.filter(([at]) => (at as number) <= now).pop()![1] as MissionStatus
      word = saysAt(word, { status, until: null }, now)
      if (word.status !== said[said.length - 1]?.[1]) said.push([now, word.status])
      // It says when to look again: what waits is not said late.
      if (word.status !== status) expect(word.until).toBe(word.since + 700)
    }
    expect(said).toEqual(says)
  })
})
