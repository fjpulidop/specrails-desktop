// GitHub does not answer. The supervisor asks it about each delivered Spec, one behind the other, and looks at nothing else
// until each question has timed out: the more was delivered, the later everything else starts and goes on.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('GitHub takes two minutes to answer each question', () => {
  it('does not keep a Spec with a free place from starting', async () => {
    app = await unattended({ places: 5 })
    app.told.ci = () => ({ state: 'pending' })
    const delivered = Array.from({ length: 4 }, () => app.rail())
    await app.goesBy({ minutes: 30 })
    expect(delivered.map(id => app.record(id).state)).toEqual(delivered.map(() => 'delivered'))
    app.told.ciTakesMs = 120_000
    await app.goesBy({ minutes: 1 })
    const next = app.rail()
    await app.goesBy({ minutes: 1 })
    expect(app.turnsOf(next)).toHaveLength(1)
  })
})
