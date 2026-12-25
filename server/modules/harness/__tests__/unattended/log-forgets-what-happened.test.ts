// The log of a rail keeps its last two hundred lines. While the engine does not start the same line is written every fifteen
// seconds, and in the morning nothing says when the Spec started nor what it did before.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the log of a rail after hours with nobody looking', () => {
  it('still says when it started, and writes a line only when something happened', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 5 })
    await app.goesBy({ minutes: 12 })
    await app.closesApp()
    app.engine.refuses = 'start'
    await app.opensApp()
    await app.goesBy({ hours: 2 })
    expect(app.codes(id)[0]).toBe('started')
    expect(app.codes(id).length).toBeLessThan(30)
  })
})
