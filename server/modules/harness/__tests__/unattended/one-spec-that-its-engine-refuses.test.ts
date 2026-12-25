// The service of the provider fails with one conversation, always the same one, and works with the rest. It is no reason for
// the others to wait, and that one does not come back by itself: it stops, and says what it was told.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the provider fails with one Spec and works with the others', () => {
  it.each([1, 2])('builds the others, with %i at a time', async places => {
    app = await unattended({ places })
    const [refused, ...others] = Array.from({ length: 4 }, () => app.rail())
    app.engine.answers = ({ spec }) => spec === refused ? { kind: 'fails', ...WORDS.overloaded } : { kind: 'works', minutes: 20, delivers: true }
    // An hour of work one at a time, and what it takes to see that the service is there.
    await app.goesBy({ hours: 1, minutes: 30 })
    expect(others.map(id => app.standing(id))).toEqual(others.map(() => 'delivered'))
  })

  it('stops that one, with the words of the provider', async () => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const refused = app.rail()
    for (let left = 0; left < 12; left++) app.rail()
    app.engine.answers = ({ spec }) => spec === refused ? { kind: 'fails', ...WORDS.overloaded } : { kind: 'works', minutes: 30, delivers: true }
    await app.goesBy({ hours: 4 })
    expect((app.record(refused).stop as { said?: string }).said).toMatch(/Overloaded/)
  })
})
