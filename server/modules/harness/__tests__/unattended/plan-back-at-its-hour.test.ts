// The plan says at what hour it comes back, in the zone of the person or in another one, and sometimes with its day. The Spec
// went on at its next try, up to half an hour later. And a clock that is put right does not make it wait for an hour to go by twice.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { quotaResumeAt } from '../../../provider-quota/runtime/quota-reports'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the plan is used up and says when it comes back', () => {
  it.each([['midnight', '12am (UTC)', 2], ['three in the morning', '3am (UTC)', 5]] as const)('the Spec goes on within two minutes of %s', { timeout: 60_000 }, async (_, words, hours) => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    const id = app.rail(), back = Date.now() + hours * 60 * 60_000
    app.engine.answers = () => Date.now() >= back ? { kind: 'works', minutes: 20, delivers: true } : { kind: 'fails', ...WORDS.limitUntil(words) }
    await app.goesBy({ hours: hours + 1 })
    const first = app.turnsOf(id).find(turn => Date.parse(turn.at) >= back)
    expect(first && (Date.parse(first.at) - back) / 60_000).toBeLessThanOrEqual(2)
  })

  it.each([
    ['3am (America/Los_Angeles)', '2026-12-25T11:00:00.000Z'],
    ['9am (Asia/Tokyo)', '2026-12-25T00:00:00.000Z'],
    ['Dec 28 at 9am (Asia/Tokyo)', '2026-12-28T00:00:00.000Z'],
  ])('its hour is read in its own zone: %s', async (when, instant) => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil(when) })
    await app.goesBy({ minutes: 5 })
    expect(quotaResumeAt('claude')).toBe(instant)
  })
})

describe('the clock was three hours ahead and is put right', () => {
  it('the Spec that waited is tried soon, and not when that hour comes again', async () => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    let isDown = true
    app.engine.answers = () => isDown ? { kind: 'fails', ...WORDS.overloaded } : { kind: 'works', minutes: 10 }
    await app.goesBy({ minutes: 4 })
    vi.setSystemTime(Date.now() - 3 * 60 * 60_000)
    isDown = false
    const before = app.turnsOf(id).length
    await app.goesBy({ minutes: 35 })
    expect(app.turnsOf(id).length).toBeGreaterThan(before)
  })
})
