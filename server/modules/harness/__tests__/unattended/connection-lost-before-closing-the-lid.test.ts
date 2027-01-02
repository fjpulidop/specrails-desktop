// The connection drops a minute before the lid is closed. Open again hours later, with connection, nothing goes on.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the connection is lost and then the lid is closed', () => {
  it('goes on by itself once the computer is awake and there is connection', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 1 })
    await app.sleeps({ hours: 8 })
    app.network = 'up'
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
