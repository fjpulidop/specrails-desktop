// A closed computer wakes for some seconds now and then to look after itself. The supervisor looks too, a turn begins, and
// the computer sleeps again under it.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a closed computer wakes for some seconds', () => {
  it('starts nothing until the computer has been awake for two minutes', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 1 hour') })
    await app.goesBy({ minutes: 5 })
    const before = app.engine.turns.length
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.sleeps({ hours: 3 })
    await app.goesBy({ seconds: 40 })
    expect(app.engine.turns.length).toBe(before)
    await app.sleeps({ hours: 4 })
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
