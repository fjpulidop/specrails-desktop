// One night of each rule: what is asked, what counts against a Spec, what is said again, where it stands and who goes first. Each
// case holds one piece by itself: without it, only that case fails.
import { MISSING, unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { setDesktopSetting } from '../../../../desktop-db'
import { RAIL_TEXTS } from '../../domain/supervisor'
import { specProgress } from '../../runtime/rail-view'

let app: Unattended
afterEach(async () => { await app.ends() })
const at = '2026-12-25T00:00:00.000Z'
const worked = (id: number): number => { const { conversationId, savedAt } = app.record(id); return app.ports.conversation(conversationId!, savedAt!)!.workedMs / 60_000 }

describe('who is asked, and when', () => {
  it('for an engine that does not open, only after half an hour', async () => {
    app = await unattended({ at })
    app.rail()
    app.engine.refuses = 'open'
    await app.goesBy({ minutes: 20 })
    const before = app.inbox().length
    await app.goesBy({ minutes: 45 })
    expect([before, app.inbox().map(({ engine }) => engine)]).toEqual([0, [{ of: 'claude', why: 'engine' }]])
  })

  it('the computer is not kept awake for a session that only the person can open', async () => {
    app = await unattended({ at })
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ minutes: 25 })
    expect(app.keepsAwake()).toEqual([])
  })

  it('a Spec goes back to its rail half an hour after its agent answered, and not after the person asked', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = ({ text }) => text.includes('How is it going?') ? { kind: 'idles', minutes: 25 } : { kind: 'works', minutes: 10 }
    await app.goesBy({ minutes: 9 })
    app.writes(id, 'How is it going?')
    await app.goesBy({ minutes: 45 })
    const reading = app.record(id).mode
    await app.goesBy({ minutes: 30 })
    expect([reading, app.record(id).mode]).toEqual(['live', 'alone'])
  })

  it('and half an hour after the last thing that they wrote, not after the first', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = ({ text }) => text.includes('How is it going?') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 10 }
    await app.goesBy({ minutes: 9 })
    app.writes(id, 'How is it going?')
    await app.goesBy({ minutes: 25 })
    app.writes(id, 'How is it going? And the tests?')
    await app.goesBy({ minutes: 20 })
    const reading = app.record(id).mode
    await app.goesBy({ minutes: 20 })
    expect([reading, app.record(id).mode]).toEqual(['live', 'alone'])
  })
})

describe('what does not count against a Spec', () => {
  it('a usage limit, also when the others are answered', { timeout: 60_000 }, async () => {
    app = await unattended({ at, everyMs: 60_000 })
    const limited = app.rail(), other = app.rail()
    app.engine.answers = ({ spec }) => spec === limited ? { kind: 'fails', ...WORDS.limitWithoutHour } : { kind: 'works', minutes: 10 }
    await app.goesBy({ hours: 8 })
    expect([limited, other].map(id => app.record(id).stop?.reason)).toEqual([undefined, undefined])
  })

  it('words that nobody knows, when two of them hear the same', { timeout: 60_000 }, async () => {
    app = await unattended({ at, everyMs: 60_000 })
    const ids = [app.rail(), app.rail()]
    app.engine.answers = () => ({ kind: 'fails', text: 'Execution error: unexpected end of stream (code 17)' })
    await app.goesBy({ hours: 8 })
    expect(ids.map(id => app.record(id).stop?.reason)).toEqual([undefined, undefined])
  })

  it('a service that says nothing for hours', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.silent })
    await app.goesBy({ hours: 4 })
    expect([app.record(id).stop?.reason, app.standing(id)]).toEqual([undefined, 'paused-provider'])
  })

  it('the tries that nobody answered: it still has its minutes of work after two days', { timeout: 60_000 }, async () => {
    app = await unattended({ at, everyMs: 60_000, places: 1 })
    const id = app.rail('shop', { minutes: 240 })
    let isBack = false
    app.engine.answers = () => isBack ? { kind: 'works', minutes: 20, delivers: true } : { kind: 'fails', ...WORDS.silent }
    await app.goesBy({ hours: 48 })
    isBack = true
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })

  it('the hours that the computer slept in a turn that has ended', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 40 })
    await app.goesBy({ minutes: 10 })
    await app.sleeps({ hours: 3 })
    await app.goesBy({ minutes: 45 })
    expect(worked(id)).toBeLessThan(60)
  })

  it('the turns before one that its engine cut: the row begins again', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = (_turn, number) => number === 5 ? { kind: 'fails', ...WORDS.overloaded } : { kind: 'idles', minutes: 5 }
    await app.goesBy({ minutes: 45 })
    expect(app.engine.turns.length).toBeGreaterThan(8)
    expect(app.record(id).stop?.reason).toBeUndefined()
  })

  it('a turn that the person stopped', async () => {
    app = await unattended({ at })
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.manager.abort(app.record(id).conversationId!)
    await app.goesBy({ seconds: 40 })
    expect(app.codes(id)).not.toContain('waiting-engine')
  })
})

describe('what is said again, and what is not', () => {
  it('a Spec whose first words were never heard is told from the beginning', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ minutes: 5 })
    const [, second] = app.turnsOf(id)
    expect(second?.text).toContain(RAIL_TEXTS.start.slice(0, 60))
    expect(second?.text).not.toContain(RAIL_TEXTS.continue.slice(0, 60))
  })

  it('one line says that a wait began, and one that it is over', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 60 })
    await app.goesBy({ minutes: 10 })
    app.network = 'down'
    await app.goesBy({ minutes: 20 })
    app.network = 'up'
    await app.goesBy({ minutes: 40 })
    expect(app.codes(id).filter(code => code !== 'started')).toEqual(['waiting-network', 'resumed'])
  })

  it('of one that waits since it was launched, that it begins: not that its wait is over', async () => {
    app = await unattended({ at })
    app.engine.answers = () => ({ kind: 'works', minutes: 60 })
    app.network = 'down'
    const before = app.rail()
    await app.goesBy({ minutes: 5 })
    const during = app.rail()
    await app.goesBy({ minutes: 20 })
    app.network = 'up'
    await app.goesBy({ minutes: 40 })
    expect([before, during].map(id => app.codes(id))).toEqual([['started', 'waiting-network', 'resumed'], ['waiting-network', 'started']])
  })

  it('nothing is said of an app that was closed for five minutes, nor of a night after the Spec was over', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 10, delivers: app.engine.turns.length > 1 })
    await app.goesBy({ minutes: 5 })
    await app.closesApp(); await app.sleeps({ minutes: 5 }); await app.opensApp()
    await app.goesBy({ hours: 1 })
    const short = app.codes(id)
    await app.closesApp(); await app.sleeps({ hours: 8 }); await app.opensApp()
    await app.goesBy({ minutes: 5 })
    expect([app.standing(id), short.includes('closed'), app.codes(id).includes('closed')]).toEqual(['delivered', false, false])
  })
})

describe('where a rail stands', () => {
  it('says that it lacks a place, and not that it works, of one that had begun', async () => {
    app = await unattended({ at, places: 2 })
    const ids = [app.rail(), app.rail()]
    app.engine.answers = () => ({ kind: 'works', minutes: 300 })
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 5 })
    setDesktopSetting(app.db, 'harness_rail_capacity', '1')
    app.network = 'up'
    await app.goesBy({ minutes: 10 })
    expect(ids.map(id => app.standing(id)).sort()).toEqual(['queued', 'working'])
  })

  it('and once the person has signed in: that it lacks a place, and not that somebody has to sign in', async () => {
    app = await unattended({ at, places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 5 }, () => app.rail()), after: string[] = []
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ hours: 7 })
    app.engine.answers = () => ({ kind: 'works', minutes: 60, delivers: true })
    app.retries(app.inbox()[0]!)
    for (const minutes of [4, 10, 20, 20, 10]) { await app.goesBy({ minutes }); after.push(...ids.map(id => app.standing(id))) }
    expect(after).not.toContain('paused-signin')
  })

  it('tells the other computers and the phone why it waits', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ minutes: 5 })
    expect(specProgress(app.record(id), app.ports.conversation, { delivering: false, limitSpent: () => false })).toMatchObject({ held: 'network', why: 'signin' })
  })

  it('says that the checks of a delivered one are being watched, and not that it waits for git, while they run', async () => {
    app = await unattended({ at, places: 1 })
    const id = app.rail()
    app.told.ci = () => ({ state: 'pending' })
    app.engine.answers = () => ({ kind: 'works', minutes: 10, delivers: true })
    await app.goesBy({ minutes: 15 })
    app.engine.refuses = 'open'
    app.network = 'down'
    await app.goesBy({ minutes: 30 })
    expect(app.standing(id)).toBe('watching-ci')
  })
})

describe('who goes first, and how soon', () => {
  it('goes on at once when the app is opened, and does not wait as after a sleep', async () => {
    app = await unattended({ at })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 60 })
    await app.goesBy({ minutes: 5 })
    await app.closesApp(); await app.sleeps({ hours: 1 }); await app.opensApp()
    const turns = app.engine.turns.length
    await app.goesBy({ seconds: 80 })
    expect([app.engine.turns.length, app.standing(id)]).toEqual([turns + 1, 'working'])
  })

  it('the one that had begun has its place before the one that never did', async () => {
    app = await unattended({ at })
    // It was saved before them, and launched when they had the two places.
    const late = app.rail('shop', { launch: false }), begun = [app.rail(), app.rail()]
    app.engine.answers = () => ({ kind: 'works', minutes: 10 })
    await app.goesBy({ minutes: 5 })
    app.launch('shop', late)
    app.told.limitSpent = () => 'The daily limit is spent.'
    await app.goesBy({ minutes: 20 })
    expect([...begun, late].map(id => app.standing(id))).toEqual(['paused-limit', 'paused-limit', 'paused-limit'])
    app.told.limitSpent = () => null
    await app.goesBy({ minutes: 1 })
    expect([...begun.map(id => app.standing(id)), app.standing(late)]).toEqual(['working', 'working', 'queued'])
  })

  it('one minute after a cut that took four turns at once, one tries, and the others follow it', async () => {
    app = await unattended({ at, places: 4 })
    const ids = Array.from({ length: 4 }, () => app.rail())
    app.engine.answers = () => ({ kind: 'works', minutes: 300 })
    await app.goesBy({ minutes: 3 })
    app.network = 'down'
    await app.goesBy({ seconds: 20 })
    app.network = 'up'
    await app.goesBy({ minutes: 3 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'working'))
  })

  it('the pauses begin again after a turn that its engine answered for a while', { timeout: 60_000 }, async () => {
    app = await unattended({ at })
    app.rail()
    app.engine.answers = () => ({ kind: 'works', minutes: 300 })
    for (let cut = 0; cut < 10; cut++) {
      await app.goesBy({ minutes: 9 })
      app.network = 'down'
      await app.goesBy({ seconds: 30 })
      app.network = 'up'
      await app.goesBy({ minutes: 1, seconds: 30 })
    }
    // A line that drops every ten minutes: the Spec works nearly all of the time.
    expect(app.engine.turns.length).toBeGreaterThanOrEqual(10)
  })

  it('a finished one goes out at once when the person says that git is signed in, and not at its own hour', async () => {
    app = await unattended({ at, everyMs: 60_000 })
    const id = app.rail()
    app.told.missing = MISSING.gitSignedOut
    await app.goesBy({ hours: 3 })
    // Right after a try, the next one is half an hour away.
    const tries = app.deliveries.length
    while (app.deliveries.length === tries) await app.goesBy({ minutes: 1 })
    app.told.missing = null
    app.retries(app.inbox()[0]!)
    await app.goesBy({ minutes: 4 })
    expect(app.record(id).state).toBe('delivered')
  })
})
