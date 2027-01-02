// The lid is closed for eight hours in the middle of a turn. Opened again, the Spec stops: its four hours of work are used
// up, and it had worked ten minutes.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the computer sleeps in the middle of a turn', () => {
  it('counts what was worked and not what was slept', async () => {
    app = await unattended()
    const id = app.rail('shop', { minutes: 240 })
    await app.goesBy({ minutes: 10 })
    await app.sleeps({ hours: 8 })
    await app.goesBy({ minutes: 2 })
    expect([app.record(id).state, app.record(id).stop?.reason]).toEqual(['building', undefined])
    await app.goesBy({ minutes: 20 })
    expect(app.standing(id)).toBe('delivered')
    const { conversationId, savedAt } = app.record(id)
    expect(app.ports.conversation(conversationId!, savedAt!)!.workedMs / 60_000).toBeLessThan(30)
  })
})
