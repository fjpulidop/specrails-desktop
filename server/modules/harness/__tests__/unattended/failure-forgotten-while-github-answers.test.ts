// Specrails notes in the state of each Spec what failed while it was delivered: that is how a delivery that never works ends.
// A look at the rails that is waiting for GitHub writes afterwards what it had read before, and the failure is forgotten.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { noteHarnessOutcome } from '../../runtime/rail-supervisor'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a delivery fails while GitHub is slow to answer about another Spec', () => {
  it('is still counted afterwards', async () => {
    app = await unattended()
    app.told.ci = () => ({ state: 'pending' })
    app.rail()
    await app.goesBy({ minutes: 21 })
    const other = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 60 })
    await app.goesBy({ minutes: 1 })
    app.told.ciTakesMs = 60_000
    await app.goesBy({ seconds: 30 })
    noteHarnessOutcome(app.projects.get('shop')!.env, other, true)
    await app.goesBy({ minutes: 2 })
    expect(app.state(other)!.harnessFailures).toBe(1)
  })
})
