// The person stops a Spec, writes to it or launches it at any moment, also while the supervisor is looking at it. Whether a turn
// changed something is read from its files, and that takes seconds: what they did meanwhile was not seen.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PERSON } from '../../../specs/domain/spec-history'
import { RAIL_TEXTS } from '../../domain/supervisor'
import { stopByPerson } from '../../runtime/stop-build'

let app: Unattended
afterEach(async () => { await app.ends() })
const stops = (id: number): void => { stopByPerson(PERSON, app.projects.get('shop')!.env, 'shop', id, conversationId => { app.manager.abort(conversationId) }) }

/** A Spec whose turn has just ended and whose files take six seconds to be read. Goes to the middle of that reading. */
async function whileItIsLookedAt(): Promise<number> {
  app = await unattended({ places: 1 })
  const id = app.rail(), { env } = app.projects.get('shop')!
  app.engine.answers = () => ({ kind: 'works', minutes: 9.9 })
  let content = 0, isReading = false
  env.verification.identify = vi.fn(async () => { isReading = true; await new Promise(resolve => { setTimeout(resolve, 6_000) }); isReading = false; return `content-${++content}` }) as never
  await app.goesBy({ minutes: 9 })
  while (!isReading) await app.goesBy({ seconds: 1 })
  await app.goesBy({ seconds: 1 })
  expect(isReading).toBe(true)
  return id
}

describe('while the files of a Spec are read', () => {
  it('the person stops it: its agent is not told to go on', async () => {
    const id = await whileItIsLookedAt(), before = app.turnsOf(id).length
    stops(id)
    await app.goesBy({ minutes: 30 })
    expect([app.record(id).state, app.turnsOf(id).length]).toEqual(['stopped', before])
  })

  it('the person writes to it: its agent answers, and is not told that nobody is there', async () => {
    const id = await whileItIsLookedAt(), before = app.turnsOf(id).length
    app.writes(id, 'Wait: do not touch the database.')
    await app.goesBy({ minutes: 15 })
    expect(app.turnsOf(id).slice(before).filter(turn => !turn.text.includes('Wait: do not'))).toEqual([])
    expect(app.record(id).mode).toBe('live')
  })

  it('the person launches it again: it begins as one that was just launched', async () => {
    const id = await whileItIsLookedAt()
    stops(id)
    app.launch('shop', id)
    await app.goesBy({ seconds: 30 })
    expect([app.codes(id).at(-1), app.turnsOf(id).at(-1)?.text.includes(RAIL_TEXTS.start)]).toEqual(['started', true])
  })
})

describe('the person launches a Spec', () => {
  it.each([['as they launch it', 0], ['a minute after', 1]] as const)('and writes to it %s, and leaves: it goes back to its rail and is delivered', { timeout: 60_000 }, async (_, minutes) => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.engine.answers = turn => turn.text.includes('By the way') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 20, delivers: true }
    if (minutes) await app.goesBy({ minutes })
    app.writes(id, 'By the way, use the small logo.')
    await app.goesBy({ hours: 2 })
    expect(app.record(id).state).toBe('delivered')
  })

  it('and writes to it while it works, and another one takes its place: it goes back in line, and no more of them work than there are places', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1 })
    const id = app.rail(), other = app.rail()
    app.engine.answers = turn => turn.text.includes('By the way') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 20, delivers: app.turnsOf(other).length > 4 }
    await app.goesBy({ minutes: 5 })
    app.writes(id, 'By the way, use the small logo.')
    // It is answered when its turn ends, a quarter of an hour later, and half an hour after that it goes back.
    await app.goesBy({ hours: 1 })
    expect([app.record(id).mode, app.standing(id), app.standing(other)]).toEqual(['alone', 'queued', 'working'])
    expect(app.codes(id).slice(-2)).toEqual(['rejoined', 'waiting-queue'])
    app.engine.peak = 0
    await app.goesBy({ hours: 3 })
    expect([app.standing(id), app.standing(other), app.engine.peak]).toEqual(['delivered', 'delivered', 1])
  })

  it.each(['signedOut', 'overloaded'] as const)('that waited, once they put right what was missing: it begins within a minute (%s)', async words => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS[words] })
    await app.goesBy({ hours: 3 })
    // Right after a try, the next one is half an hour away.
    const tries = app.turnsOf(id).length
    while (app.turnsOf(id).length === tries) await app.goesBy({ minutes: 1 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    stops(id)
    const before = app.turnsOf(id).length
    app.launch('shop', id)
    await app.goesBy({ minutes: 1 })
    expect(app.turnsOf(id).length).toBe(before + 1)
  })
})
