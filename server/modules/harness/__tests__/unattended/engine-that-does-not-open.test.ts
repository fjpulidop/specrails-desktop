// The engine refuses for ten minutes: it is being updated, or its host does not start. What the supervisor said counts as
// said, no turn was ever opened, and hours later the Spec still reads as being worked on.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { RAIL_TEXTS } from '../../domain/supervisor'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the engine does not open a turn for ten minutes', () => {
  it('goes on when its host does not start and then does', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.refuses = 'start'
    await app.goesBy({ minutes: 10 })
    app.engine.refuses = null
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.engine.turns.length > 0]).toEqual(['delivered', true])
    // The first words that reach its agent are the ones of a beginning, not that it goes on with what it never heard of.
    expect(app.engine.turns[0]!.text).toContain(RAIL_TEXTS.start)
  })

  it('goes on when somebody updated it by hand, and the one it can talk to is back', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.refuses = 'version'
    await app.goesBy({ minutes: 10 })
    app.engine.refuses = null
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })

  it('goes on when it is there, takes no session, and then does', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.refuses = 'open'
    await app.goesBy({ minutes: 10 })
    app.engine.refuses = null
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })

  it('goes on when the app was closed in the middle of a turn, and the engine does not start at once after it opens', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 5 })
    await app.goesBy({ minutes: 12 })
    await app.closesApp()
    app.engine.refuses = 'start'
    await app.opensApp()
    await app.goesBy({ minutes: 10 })
    app.engine.refuses = null
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })

  it('does not read as being worked on while nothing works', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.refuses = 'start'
    await app.goesBy({ minutes: 5 })
    expect(app.standing(id)).not.toBe('working')
  })
})
