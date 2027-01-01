// A Spec that was delivered waits for the checks of its pull request, and nothing else starts until they end.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a delivered Spec waits for its checks', () => {
  it('leaves its place to the next one', async () => {
    app = await unattended({ places: 1 })
    app.told.ci = () => ({ state: 'pending' })
    const delivered = app.rail(), next = app.rail()
    await app.goesBy({ minutes: 25 })
    expect(app.standing(delivered)).toBe('watching-ci')
    await app.goesBy({ minutes: 30 })
    expect(app.record(next).state).toBe('delivered')
  })
})
