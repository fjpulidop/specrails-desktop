// The plan comes back at four, the computer went to sleep at one because nothing was running, and at eight nothing has
// moved.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the rails wait for something that comes back by itself', () => {
  it('keeps the computer awake until it comes back', async () => {
    app = await unattended()
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 3 hours') })
    await app.goesBy({ minutes: 5 })
    expect(app.keepsAwake()).not.toEqual([])
  })

  it('not for longer than six hours', async () => {
    app = await unattended({ everyMs: 60_000 })
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitWithoutHour })
    await app.goesBy({ hours: 5 })
    expect(app.keepsAwake()).not.toEqual([])
    await app.goesBy({ hours: 2 })
    expect(app.keepsAwake()).toEqual([])
  })

  it('nor for something that comes back in two days', async () => {
    app = await unattended()
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 40 hours') })
    await app.goesBy({ minutes: 5 })
    expect(app.keepsAwake()).toEqual([])
  })

  it('also for the checks of what was delivered: they may take the agent back to work', async () => {
    app = await unattended({ everyMs: 60_000 })
    app.told.ci = () => ({ state: 'pending' })
    const id = app.rail()
    await app.goesBy({ minutes: 40 })
    expect(app.standing(id)).toBe('watching-ci')
    expect(app.keepsAwake()).not.toEqual([])
    await app.goesBy({ hours: 6 })
    expect(app.keepsAwake()).toEqual([])
  })
})
