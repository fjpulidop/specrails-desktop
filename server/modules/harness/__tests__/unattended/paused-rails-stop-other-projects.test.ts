// Two Specs that wait keep the two places there are: nothing of the other projects starts, though nothing holds it.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the rails that hold the places are only waiting', () => {
  it('lets the Specs of another project in when the limit of one is used up', async () => {
    app = await unattended({ projects: ['shop', 'bookings'], places: 2 })
    let builder: string | undefined
    app.engine.answers = ({ conversationId }) => ({ kind: 'works', minutes: 10, delivers: conversationId === builder })
    const waiting = [app.rail('shop'), app.rail('shop')]
    await app.goesBy({ minutes: 1 })
    const other = app.rail('bookings')
    builder = app.record(other, 'bookings').conversationId
    app.told.limitSpent = project => project === 'shop' ? "Today's spend of $20.00 has reached the project's daily limit of $20.00." : null
    await app.goesBy({ hours: 1 })
    expect(waiting.map(id => app.standing(id))).toEqual(['paused-limit', 'paused-limit'])
    expect(app.standing(other, 'bookings')).toBe('delivered')
  })

  it('lets the Specs of another engine in when the plan of one is used up', async () => {
    app = await unattended({ places: 2 })
    const waiting = [app.rail(), app.rail()], other = app.rail('shop', { provider: 'codex' })
    app.engine.answers = ({ spec }) => spec === other ? { kind: 'works', minutes: 10, delivers: true } : { kind: 'fails', ...WORDS.limitUntil('in 5 hours') }
    await app.goesBy({ hours: 1 })
    expect(waiting.map(id => app.standing(id))).toEqual(['paused-quota', 'paused-quota'])
    expect(app.standing(other)).toBe('delivered')
  })

  it('asks for its place again before it goes on: never more than the places there are', async () => {
    app = await unattended({ projects: ['shop', 'bookings'], places: 1 })
    app.engine.answers = () => ({ kind: 'works', minutes: 30, delivers: false })
    const first = app.rail('shop')
    await app.goesBy({ minutes: 1 })
    app.told.limitSpent = project => project === 'shop' ? 'Used up.' : null
    const other = app.rail('bookings')
    await app.goesBy({ minutes: 40 })
    expect([app.standing(first), app.standing(other, 'bookings')]).toEqual(['paused-limit', 'working'])
    app.told.limitSpent = () => null
    await app.goesBy({ minutes: 1 })
    expect([app.turnsOf(first).length, app.standing(other, 'bookings')]).toEqual([1, 'working'])
  })
})
