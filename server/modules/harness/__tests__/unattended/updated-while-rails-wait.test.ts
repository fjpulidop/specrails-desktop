// An update asks whether anything is running. While the rails only wait the answer is no, and the app, or its engine,
// restarts under them.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('an update asks whether anything is running', () => {
  it('counts the rails that wait to go on', async () => {
    app = await unattended()
    app.rail(); app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 3 hours') })
    await app.goesBy({ minutes: 5 })
    const { missions, runs = 0 } = app.activeWork()
    expect(missions + runs).toBe(2)
  })
})
