// The daily limit of the person is used up while the Specs wait for their engine. The limit was read only for a Spec that waited for
// nothing: the try went out, the engine answered it, and a whole turn was paid past the limit; and so did all that waited with it.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the daily limit is used up while the service is down', () => {
  it.each([1, 4])('nothing begins until there is limit again (%i at a time)', async places => {
    app = await unattended({ places })
    Array.from({ length: 4 }, () => app.rail())
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded })
    await app.goesBy({ minutes: 20 })
    app.told.limitSpent = () => 'The daily limit of the project is used up.'
    const before = app.engine.turns.length
    app.engine.answers = () => ({ kind: 'works', minutes: 50 })
    await app.goesBy({ hours: 3 })
    expect(app.engine.turns.length).toBe(before)
  })
})
