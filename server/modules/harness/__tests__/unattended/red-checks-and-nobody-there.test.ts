// A delivered Spec whose checks fail: its agent is told, and that turn is cut by something that passes. It counted as told, so
// nobody told it again and the pull request was red in the morning.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })
const at = (when: string): number => Date.parse(`2026-12-25T${when}:00.000Z`)
/** How many times what was running was cut. */
let cuts = 0

/** Delivered at 00:20. Its checks fail at 00:40, and its agent needs a quarter of an hour to put them right. Answers whether they pass at noon. */
async function night(refuses: (now: number) => typeof WORDS.signedOut | { text: string } | null, meanwhile: () => Promise<void>): Promise<boolean> {
  cuts = 0
  app = await unattended({ at: '2026-12-25T00:00:00.000Z', places: 2, everyMs: 60_000 })
  app.rail()
  let isFixed = false
  app.told.ci = () => Date.now() < at('00:40') ? { state: 'pending' } : isFixed ? { state: 'passing' } : { state: 'failing', detail: 'build: exit 1' }
  app.engine.answers = () => {
    if (Date.now() < at('00:25')) return { kind: 'works', minutes: 20, delivers: true }
    const words = refuses(Date.now()), mine = cuts
    if (words) return { kind: 'fails', ...words }
    setTimeout(() => { if (cuts === mine) isFixed = true }, 15 * 60_000)
    return { kind: 'works', minutes: 15 }
  }
  await meanwhile()
  while (Date.now() < at('12:00')) await app.goesBy({ minutes: 30 })
  return isFixed
}

describe('the checks of a delivered Spec fail, and its agent is told', () => {
  it('puts them right when nothing else happens', async () => { expect(await night(() => null, async () => {})).toBe(true) })

  it('also when there is no connection as it is told', async () => {
    expect(await night(() => null, async () => { await app.goesBy({ minutes: 35 }); app.network = 'down'; await app.goesBy({ minutes: 15 }); app.network = 'up' })).toBe(true)
  })

  it('also when the connection drops in the middle of that turn', async () => {
    expect(await night(() => null, async () => { await app.goesBy({ minutes: 46 }); cuts++; app.network = 'down'; await app.goesBy({ minutes: 10 }); app.network = 'up' })).toBe(true)
  })

  it('also when the plan is used up until three', async () => {
    expect(await night(now => now < at('03:00') ? WORDS.limitUntil('3am (UTC)') : null, async () => {})).toBe(true)
  })

  it('also when the session expired and the person signs in at eight', async () => {
    expect(await night(now => now < at('08:00') ? WORDS.signedOut : null, async () => {
      await app.goesBy({ hours: 8 })
      const [asked] = app.inbox()
      expect(asked).toBeDefined()
      app.retries(asked!)
    })).toBe(true)
  })

  it('also when the app is closed and opened in the middle of that turn', async () => {
    expect(await night(() => null, async () => { await app.goesBy({ minutes: 46 }); cuts++; await app.closesApp(); await app.goesBy({ minutes: 5 }); await app.opensApp() })).toBe(true)
  })

  it('also when another Spec is the one that finds the engine back', async () => {
    app = await unattended({ places: 2 })
    const id = app.rail(), other = app.rail()
    let isFixed = false, isDown = false
    app.told.ci = record => record.id === other || isFixed ? { state: 'passing' } : { state: 'failing', head: 'first', detail: 'Failing: test' }
    app.engine.answers = turn => {
      if (isDown) return { kind: 'fails', ...WORDS.overloaded }
      if (turn.spec === other) return { kind: 'works', minutes: 45, delivers: true }
      if (app.turnsOf(id).length === 1) { setTimeout(() => { isDown = true }, 19 * 60_000); setTimeout(() => { isDown = false }, 30 * 60_000); return { kind: 'works', minutes: 20, delivers: true } }
      setTimeout(() => { isFixed = true }, 9 * 60_000)
      return { kind: 'works', minutes: 10 }
    }
    await app.goesBy({ hours: 4 })
    expect(app.standing(id)).toBe('delivered')
  })
})
