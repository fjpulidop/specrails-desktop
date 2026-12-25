// The app is closed and opened while the rails wait for something. What was known of the wait goes with it: they neither
// stop nor begin to knock on the door again as if it were the first time.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the app is closed and opened in the middle of a wait', () => {
  it.each([
    ['for somebody to sign in', () => { app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut }) }],
    ['for the service of the provider', () => { app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded }) }],
    ['for a usage limit without an hour', () => { app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitWithoutHour }) }],
    ['for the engine to open', () => { app.engine.refuses = 'open' }],
  ])('%s', async (_, begin) => {
    app = await unattended()
    const id = app.rail()
    begin()
    await app.goesBy({ hours: 1 })
    await app.closesApp()
    await app.sleeps({ minutes: 10 })
    const before = app.engine.turns.length
    await app.opensApp()
    await app.goesBy({ minutes: 40 })
    expect([app.record(id).state, app.record(id).stop?.reason]).toEqual(['building', undefined])
    expect(app.engine.turns.length - before).toBeLessThanOrEqual(3)
    app.engine.refuses = null
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
