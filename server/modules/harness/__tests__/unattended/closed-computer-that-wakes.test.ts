// A closed computer is not asleep all night: it wakes for some seconds two or three times each hour, and sleeps again. The person
// read twenty lines of one closed lid; and a turn begun in those seconds is cut by the next sleep.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a lid that is closed', () => {
  it('for eight hours is one line, however many times the computer wakes for some seconds, and nothing begins in them', async () => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 5 })
    await app.goesBy({ minutes: 12 })
    const before = app.engine.turns.length
    for (let wake = 0; wake < 20; wake++) { await app.sleeps({ minutes: 24 }); await app.goesBy({ seconds: 40 }) }
    expect(app.engine.turns.length).toBe(before)
    await app.goesBy({ minutes: 30 })
    expect(app.codes(id).filter(code => code === 'slept')).toEqual(['slept'])
    expect(app.standing(id)).toBe('working')
  })

  it('a dozen times in a day does not stop what was being built', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 2 })
    const ids = Array.from({ length: 3 }, () => app.rail('shop', { minutes: 240 }))
    app.engine.answers = () => ({ kind: 'works', minutes: 30, delivers: true })
    for (let wake = 0; wake < 12; wake++) {
      await app.goesBy({ minutes: 14 })
      // On waking, the connection that its turn had is no longer there.
      app.network = 'down'
      await app.sleeps({ minutes: 40 })
      app.network = 'up'
    }
    await app.goesBy({ hours: 3 })
    expect(ids.map(id => [app.record(id).state, app.record(id).stop?.reason])).toEqual(ids.map(() => ['delivered', undefined]))
  })
})
