// In the morning a Spec is where it was, and nothing says why: Specrails was closed at midnight, or the computer slept.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a night in which nothing ran', () => {
  it('is said when Specrails was closed', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    await app.closesApp()
    await app.sleeps({ hours: 8 })
    await app.opensApp()
    await app.goesBy({ minutes: 1 })
    expect(app.codes(id)).toEqual(expect.arrayContaining(['started', 'closed']))
  })

  it('is said when the computer slept', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    await app.sleeps({ hours: 8 })
    await app.goesBy({ minutes: 1 })
    expect(app.codes(id)).toEqual(expect.arrayContaining(['started', 'slept']))
  })
})
