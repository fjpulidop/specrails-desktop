import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { inOwnWords, tellOwnWordsAsNotes } from '../own-words'

describe('what the demo says no to in its own words', () => {
  const { error, info } = toast
  const [failed, noted] = [vi.fn(), vi.fn()]
  beforeEach(() => { Object.assign(toast, { error: failed, info: noted }); tellOwnWordsAsNotes() })
  afterEach(() => { Object.assign(toast, { error, info }); vi.resetAllMocks() })

  it('is told as a note, without the title of something that failed', () => {
    toast.error('It could not be done', { description: inOwnWords('This is a demo.'), id: 'one' })
    expect(noted).toHaveBeenCalledWith('This is a demo.', { id: 'one', description: undefined })
    expect(failed).not.toHaveBeenCalled()
  })
  it('leaves what did fail as the app tells it', () => {
    toast.error('It could not be done', { description: 'There is no connection.' })
    toast.error('It could not be done')
    expect(failed.mock.calls).toEqual([['It could not be done', { description: 'There is no connection.' }], ['It could not be done', undefined]])
    expect(noted).not.toHaveBeenCalled()
  })
})
