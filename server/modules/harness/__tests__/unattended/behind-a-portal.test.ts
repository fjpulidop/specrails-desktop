// A network that answers whatever it is asked (the page of a hotel, a company's proxy) and does not let the provider
// through: the connection looks fine, so the only retry is spent in seconds and the Spec waits for the person.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the network answers and the provider is not behind it', () => {
  it('keeps trying, less and less often, and goes on when the way is open', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'portal'
    await app.goesBy({ hours: 2 })
    const tried = app.engine.turns.length
    app.network = 'up'
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
    // A turn a minute for two hours would be as wrong as none.
    expect(tried).toBeLessThan(20)
  })
})
