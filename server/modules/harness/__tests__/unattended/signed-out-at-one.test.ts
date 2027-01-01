// The session of the engine expires at one in the morning. Each Spec burns its turns against it and stops, one behind the
// other, saying that nothing was changing.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the engine asks to sign in, with five Specs in line', () => {
  it('stops none, tries now and then, and goes on by itself once somebody signs in', async () => {
    app = await unattended({ at: '2026-12-25T00:00:00.000Z', places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 5 }, () => app.rail())
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ hours: 7 })
    expect(ids.map(id => [app.record(id).state, app.record(id).stop?.reason])).toEqual(ids.map(() => ['building', undefined]))
    // It is one session and not five: a handful of tries tell it from a mistake of the moment.
    expect(app.engine.turns.length).toBeLessThan(20)
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 3 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'delivered'))
  })

  it('asks for it once, not once for each Spec, and goes on as soon as the person says that it is done', async () => {
    app = await unattended({ at: '2026-12-25T00:00:00.000Z', places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 5 }, () => app.rail())
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ hours: 7 })
    const asked = app.inbox()
    expect(asked).toHaveLength(1)
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    app.retries(asked[0]!)
    await app.goesBy({ minutes: 4 })
    expect(app.inbox()).toEqual([])
    expect(ids.filter(id => app.standing(id) === 'working')).toHaveLength(2)
  })
})
