// The engine fails with words that Specrails does not know. In two minutes the Spec has used the turns it may spend without
// changing anything, and all it says in the morning is that nothing changed.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

const broken = { kind: 'fails', text: 'Execution error: unexpected end of stream (code 17)' } as const

describe('the engine fails and nobody knows why', () => {
  it('gives it half an hour to pass, and goes on', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => broken
    await app.goesBy({ minutes: 25 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })

  it('stops when it does not pass, with what the engine said', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => broken
    await app.goesBy({ hours: 3 })
    expect(app.record(id).state).toBe('stopped')
    expect((app.record(id).stop as { said?: string }).said).toContain('unexpected end of stream')
  })

  it('stops none when it is the same for all of them', async () => {
    app = await unattended({ everyMs: 60_000 })
    const ids = Array.from({ length: 5 }, () => app.rail())
    app.engine.answers = () => broken
    await app.goesBy({ hours: 4 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 3 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'delivered'))
  })
})
