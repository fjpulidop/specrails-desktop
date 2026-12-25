import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindTurnNews, turnNews } from './turn-news'

afterEach(() => { bindTurnNews(null); vi.restoreAllMocks() })

describe('what a turn begins with that happened outside it', () => {
  it('is what the one who knows says of that conversation, and nothing when nobody is bound', () => {
    expect(turnNews('conv-1')).toBe('')
    bindTurnNews(conversationId => conversationId === 'conv-1' ? 'They took out C2.' : '')
    expect([turnNews('conv-1'), turnNews('conv-2')]).toEqual(['They took out C2.', ''])
  })
  it('never keeps a turn from beginning', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    bindTurnNews(() => { throw new Error('the record cannot be read') })
    expect(turnNews('conv-1')).toBe('')
    expect(logged).toHaveBeenCalled()
  })
})
