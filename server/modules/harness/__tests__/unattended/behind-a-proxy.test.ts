// The network of an office lets nothing out but through its proxy. The engine goes through it; what Specrails asks to know
// whether there is connection does not, and after a cut it goes on hearing that there is none.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('only the engine finds the way out', () => {
  it('goes on after a cut all the same', async () => {
    app = await unattended()
    app.told.probe = 'down'
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 5 })
    app.network = 'up'
    await app.goesBy({ hours: 2 })
    expect(app.standing(id)).toBe('delivered')
  })
})
