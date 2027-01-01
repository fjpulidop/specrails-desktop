// With nothing wrong, and with a cut of a few minutes, what was left alone is delivered. What the other files show is not
// the fault of how these hours are told.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('hours with nobody and nothing wrong', () => {
  it('builds what was left, two at a time, and delivers it', async () => {
    app = await unattended({ places: 2 })
    const ids = [app.rail(), app.rail(), app.rail()]
    await app.goesBy({ minutes: 1 })
    expect(ids.map(id => app.standing(id))).toEqual(['working', 'working', 'queued'])
    await app.goesBy({ hours: 1 })
    expect(ids.map(id => app.standing(id))).toEqual(['delivered', 'delivered', 'delivered'])
    expect(app.engine.turns).toHaveLength(3)
    expect(app.failures).toEqual([])
  })

  it('goes on by itself after a cut of five minutes', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 1 })
    expect(app.standing(id)).toBe('paused-network')
    await app.goesBy({ minutes: 4 })
    app.network = 'up'
    await app.goesBy({ minutes: 30 })
    expect(app.standing(id)).toBe('delivered')
  })

  it('goes on after the app was closed in the middle of a turn', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    await app.closesApp()
    await app.goesBy({ minutes: 5 })
    await app.opensApp()
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
