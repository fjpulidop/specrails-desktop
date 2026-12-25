// What the computer does for a rail that waits: it stays awake for some hours and not for days, and the update that would cure an
// engine that does not open is not held by the rail that waits for that engine.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a rail that waits', () => {
  it('for a service that is down, with a connection that comes and goes, does not keep the computer awake for days', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded })
    let awake = 0
    // Two days, and each three hours there is no connection for twenty minutes.
    for (let minute = 0; minute < 48 * 60; minute += 10) {
      app.network = minute % 180 >= 160 ? 'down' : 'up'
      await app.goesBy({ minutes: 10 })
      if (app.keepsAwake().some(key => key.startsWith('rail:'))) awake += 10
    }
    expect(awake / 60).toBeGreaterThan(2)
    expect(awake / 60).toBeLessThanOrEqual(13)
  })

  it('for an engine that does not open lets that engine be updated', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    app.rail()
    app.engine.refuses = 'start'
    await app.goesBy({ hours: 12 })
    const { missions, runs = 0 } = app.activeWork()
    expect(missions + runs).toBe(0)
  })
})
