// Before going to bed the person asks the agent how it goes. It answers, and from then on nobody tells it to go on: the Spec
// is still there in the morning, as it was.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the person writes to the agent of a rail and leaves', () => {
  it('goes on by itself once nobody has written for a while', async () => {
    app = await unattended({ at: '2026-12-24T22:45:00.000Z' })
    const id = app.rail()
    app.engine.answers = ({ text }) => text.includes('How is it going?') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 20, delivers: app.engine.turns.length > 3 }
    await app.goesBy({ minutes: 25 })
    app.writes(id, 'How is it going?')
    await app.goesBy({ minutes: 25 })
    // Whoever has just asked is still there: nothing goes on behind their back.
    const asked = app.engine.turns.findIndex(turn => turn.text.includes('How is it going?'))
    expect(asked).toBeGreaterThan(0)
    expect(app.engine.turns.length).toBe(asked + 1)
    await app.goesBy({ hours: 3 })
    expect([app.record(id).mode, app.record(id).state]).toEqual(['alone', 'delivered'])
  })

  it('goes on by itself also when the connection went before the answer, and the question is heard', async () => {
    app = await unattended({ at: '2026-12-24T22:45:00.000Z', everyMs: 60_000 })
    const id = app.rail()
    app.engine.answers = ({ text }) => text.includes('How is it going?') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 20, delivers: app.engine.turns.length > 3 }
    await app.goesBy({ minutes: 25 })
    app.network = 'down'
    app.writes(id, 'How is it going?')
    await app.goesBy({ hours: 1, minutes: 30 })
    const cut = app.engine.turns.length
    app.network = 'up'
    await app.goesBy({ hours: 3 })
    expect([app.record(id).mode, app.record(id).state]).toEqual(['alone', 'delivered'])
    expect(app.engine.turns.slice(cut).some(({ text }) => text.includes('How is it going?'))).toBe(true)
  })

  it('stays with them when they say that they work with it live', async () => {
    app = await unattended({ at: '2026-12-24T22:45:00.000Z', everyMs: 60_000 })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'idles', minutes: 1 })
    await app.goesBy({ minutes: 2 })
    app.writes(id, 'How is it going?')
    await app.goesBy({ minutes: 10 })
    app.launch('shop', id, 'live')
    await app.goesBy({ hours: 3 })
    expect(app.record(id).mode).toBe('live')
  })
})
