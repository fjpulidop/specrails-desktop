// The work is finished, checked and reviewed, and it cannot go out: GitHub is down, git asks to sign in, or its reviewer has no
// plan left. Asked for again by its agent, each try was a whole turn: paid, counted as work, and with its own limits.
import { MISSING, unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { noteHarnessOutcome } from '../../runtime/rail-supervisor'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('finished Specs that cannot be delivered', () => {
  it.each([['git asks to sign in', MISSING.gitSignedOut, 1], ['git asks to sign in', MISSING.gitSignedOut, 5], ['the reviewer has no plan left', MISSING.reviewerWithoutPlan, 1]] as const)('because %s for a weekend: they wait and are delivered on Monday', { timeout: 120_000 }, async (_, missing, howMany) => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: howMany }, () => app.rail('shop', { minutes: 240 }))
    app.told.missing = missing
    app.engine.answers = turn => ({ kind: 'works', minutes: app.turnsOf(turn.spec).length === 1 ? 180 : 2, delivers: true })
    await app.goesBy({ hours: 60 })
    expect(ids.map(id => [app.record(id).state, app.record(id).stop?.reason])).toEqual(ids.map(() => ['building', undefined]))
    app.told.missing = null
    await app.goesBy({ hours: 1 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'delivered'))
    // The work was asked for once: what is asked for again is only its delivery.
    expect(ids.map(id => app.turnsOf(id).length)).toEqual(ids.map(() => 1))
  })

  it.each([0.5, 4])('are out a few minutes after GitHub is back (away for %s hours)', { timeout: 60_000 }, async hours => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const ids = [app.rail(), app.rail(), app.rail()], back = Date.now() + (0.75 + hours) * 60 * 60_000
    app.told.missing = MISSING.github
    app.engine.answers = () => ({ kind: 'works', minutes: 3, delivers: true })
    while (Date.now() < back) await app.goesBy({ minutes: 1 })
    app.told.missing = null
    await app.goesBy({ minutes: 10 })
    expect(ids.map(id => app.record(id).state)).toEqual(['delivered', 'delivered', 'delivered'])
  })

  it('go out one after another when the person signs in and says so, however few places there are', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1 })
    const ids = Array.from({ length: 5 }, () => app.rail())
    app.told.missing = MISSING.gitSignedOut
    app.engine.answers = turn => ({ kind: 'works', minutes: app.turnsOf(turn.spec).length === 1 ? 10 : 2, delivers: true })
    await app.goesBy({ hours: 6 })
    const asked = app.inbox()
    expect(asked).toHaveLength(1)
    app.told.missing = null
    app.retries(asked[0]!)
    await app.goesBy({ minutes: 13 })
    expect(ids.map(id => app.record(id).state)).toEqual(ids.map(() => 'delivered'))
  })

  it('say once what they wait for, with what git said, and nothing at each try', async () => {
    app = await unattended({ at: '2026-12-25T00:00:00.000Z', everyMs: 60_000 })
    const id = app.rail()
    app.told.missing = MISSING.github
    await app.goesBy({ hours: 3 })
    const waits = app.log(id).filter(line => line.code.startsWith('waiting-'))
    expect(waits).toEqual([expect.objectContaining({ code: 'waiting-delivery', detail: expect.stringContaining('Could not resolve host') })])
    while (app.standing(id) === 'delivering') await app.goesBy({ minutes: 1 })
    expect(app.standing(id)).toBe('paused-network')
  })
})

describe('the agent of a finished Spec', () => {
  it('that verifies once more before it delivers is not asked for more turns, and the person is asked to sign in', async () => {
    app = await unattended({ places: 1 })
    const id = app.rail(), { env } = app.projects.get('shop')!
    app.told.missing = MISSING.gitSignedOut
    app.engine.answers = turn => {
      const minutes = app.turnsOf(turn.spec).length === 1 ? 30 : 3
      // Its checks work: nothing of Specrails failed.
      setTimeout(() => { noteHarnessOutcome(env, id, false) }, (minutes - 1) * 60_000)
      return { kind: 'works', minutes, delivers: true }
    }
    await app.goesBy({ hours: 10 })
    expect(app.turnsOf(id).length).toBeLessThan(30)
    expect(app.inbox().map(({ kind }) => kind as string)).toEqual(['engine'])
  }, 60_000)

  it('that does not ask for the delivery again is not told to go on for ever', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.told.missing = MISSING.github
    app.engine.answers = () => app.turnsOf(id).length === 1 ? { kind: 'works', minutes: 20, delivers: true } : { kind: 'idles', minutes: 0.2 }
    await app.goesBy({ hours: 8 })
    app.told.missing = null
    await app.goesBy({ minutes: 15 })
    expect(app.turnsOf(id).length).toBeLessThan(20)
    expect(app.record(id).state).toBe('delivered')
  })

  it('spends nothing while it waits: a limit in dollars does not stop it', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    const id = app.rail('shop', { spendUsd: 10 })
    app.told.missing = MISSING.gitSignedOut
    app.engine.answers = () => ({ kind: 'works', minutes: 1, delivers: true })
    // What each turn costs is made up here, as its engine would have said it: six dollars the work, a quarter each one after it.
    const costs = app.db.prepare('UPDATE agent_invocations SET total_cost_usd = CASE WHEN rowid = (SELECT MIN(rowid) FROM agent_invocations) THEN 6 ELSE 0.25 END WHERE finished_at IS NOT NULL')
    for (let step = 0; step < 24 * 6; step++) { await app.goesBy({ minutes: 10 }); costs.run() }
    app.told.missing = null
    await app.goesBy({ hours: 1 })
    expect([app.record(id).state, app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })
})

describe('what was delivered and has to go out again', () => {
  // Its checks failed, its agent put them right, and GitHub was not there to take the new commits.
  it.each(['github', 'gitSignedOut'] as const)('goes out when it can (%s)', async missing => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.told.ci = () => app.turnsOf(id).length > 1 && !app.told.missing ? { state: 'passing', head: 'second' } : { state: 'failing', head: 'first', detail: 'Failing: test' }
    app.engine.answers = () => {
      if (app.turnsOf(id).length === 1) { setTimeout(() => { app.told.missing = MISSING[missing] }, 21 * 60_000); return { kind: 'works', minutes: 20, delivers: true } }
      return { kind: 'works', minutes: 10, delivers: true }
    }
    await app.goesBy({ hours: 1, minutes: 30 })
    const waits = app.standing(id)
    app.told.missing = null
    await app.goesBy({ hours: 1 })
    expect([waits, app.deliveries.at(-1)?.went, app.standing(id)]).toEqual([missing === 'github' ? 'paused-network' : 'paused-signin', true, 'delivered'])
  })

  // Hours went by before it went out, and the branch it started from moved on meanwhile.
  it('is told once to its agent when it does not merge, and is put right', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1 })
    const id = app.rail('shop', { minutes: 60 })
    let isSolved = false
    app.told.missing = MISSING.github
    app.told.ci = () => isSolved ? { state: 'passing', head: 'second' } : { state: 'conflict', head: 'first', detail: 'main moved' }
    app.engine.answers = () => {
      if (app.record(id).state === 'delivered') { setTimeout(() => { isSolved = true }, 9 * 60_000); return { kind: 'works', minutes: 10 } }
      return { kind: 'works', minutes: app.turnsOf(id).length === 1 ? 45 : 2, delivers: true }
    }
    await app.goesBy({ hours: 4 })
    app.told.missing = null
    await app.goesBy({ hours: 2 })
    expect([app.record(id).state, isSolved, app.engine.turns.filter(turn => turn.text.includes('no longer merges')).length]).toEqual(['delivered', true, 1])
  })
})
