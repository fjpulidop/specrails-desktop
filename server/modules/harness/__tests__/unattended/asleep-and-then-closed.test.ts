// The lid is closed for hours in the middle of a turn. Opened again, Specrails is restarted before that turn ends: of the hour
// that its Spec may take, neither the hours of the sleep nor the one with the app closed are work.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a turn in which the computer slept, and that a restart cut', () => {
  it('does not use up the time of its Spec, which goes on', async () => {
    app = await unattended()
    const id = app.rail('shop', { minutes: 60 })
    app.engine.answers = () => ({ kind: 'works', minutes: 30 })
    await app.goesBy({ minutes: 10 })
    await app.sleeps({ hours: 3 })
    await app.goesBy({ minutes: 1 })
    await app.closesApp()
    await app.sleeps({ hours: 1 })
    await app.opensApp()
    await app.goesBy({ minutes: 35 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['working', undefined])
    expect(app.codes(id)).toEqual(expect.arrayContaining(['started', 'slept', 'closed']))
    const { conversationId, savedAt } = app.record(id)
    expect(app.ports.conversation(conversationId!, savedAt!)!.workedMs / 60_000).toBeLessThan(47)
  })
})
