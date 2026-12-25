// A line that comes and goes: the second cut of the same half hour leaves the Spec waiting for the person.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the connection is lost twice in half an hour', () => {
  it('goes on by itself after each cut', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 3 })
    app.network = 'up'
    await app.goesBy({ minutes: 5 })
    expect(app.standing(id)).toBe('working')
    app.network = 'down'
    await app.goesBy({ minutes: 3 })
    app.network = 'up'
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
