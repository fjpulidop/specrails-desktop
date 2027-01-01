// A whole night, one thing after another: a cut of more than an hour, the plan used up until five, the session expired, the
// service down, and the app closed and opened for an update. In the morning everything is built, with nobody having touched it.
import { unattended, WORDS, type Answer, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('from eleven at night to eight in the morning', () => {
  it('builds everything that was left', async () => {
    app = await unattended({ at: '2026-12-24T22:00:00.000Z', places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 8 }, () => app.rail()), work: Answer = { kind: 'works', minutes: 30, delivers: true }
    app.engine.answers = () => work
    await app.goesBy({ hours: 1, minutes: 10 })
    app.network = 'down'
    await app.goesBy({ hours: 1, minutes: 10 })
    app.network = 'up'
    await app.goesBy({ minutes: 40 })
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 3 hours') })
    await app.goesBy({ minutes: 40 })
    app.engine.answers = () => work
    await app.goesBy({ hours: 2, minutes: 40 })
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ minutes: 40 })
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded })
    await app.goesBy({ minutes: 20 })
    app.engine.answers = () => work
    await app.closesApp()
    await app.opensApp()
    await app.goesBy({ hours: 1, minutes: 50 })
    expect(ids.map(id => [app.standing(id), app.record(id).stop?.reason])).toEqual(ids.map(() => ['delivered', undefined]))
    expect(app.engine.peak).toBe(2)
    // What it cost to find out that nobody answered, and what there is to read of each one.
    expect(app.engine.turns.length).toBeLessThan(40)
    expect(Math.max(...ids.map(id => app.codes(id).length))).toBeLessThan(16)
  })
})
