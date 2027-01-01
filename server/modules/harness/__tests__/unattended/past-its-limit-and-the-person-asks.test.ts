// The limit of a Spec ran out, and it was delivered. Another pull request goes in first, and the person asks its agent to put
// its own right: some seconds later that turn is cut, because the limit has run out, and nothing is ever put right.
import { unattended, WORDS, type Answer, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { specUsage } from '../../runtime/rail-view'

let app: Unattended
afterEach(async () => { await app.ends() })
const used = (id: number): { minutes: number; spentUsd: number } => { const { workedMs, spentUsd } = specUsage(app.record(id), app.ports.conversation)!; return { minutes: Math.round(workedMs / 60_000), spentUsd: spentUsd! } }

/** Delivered with its twenty minutes used up, and its pull request does not merge any more. `whenAsked`: what its agent does then. */
async function pastItsLimit(whenAsked: () => Answer = () => ({ kind: 'works', minutes: 30, delivers: true })): Promise<number> {
  app = await unattended({ places: 1 })
  const id = app.rail('shop', { minutes: 20 })
  let isBehind = false
  app.told.ci = ({ delivery }) => ({ state: isBehind && delivery!.commits.length === 1 ? 'conflict' : 'passing', head: delivery!.commits.at(-1)! })
  app.engine.answers = () => app.record(id).state === 'delivered' ? whenAsked() : { kind: 'works', minutes: 20, delivers: true }
  await app.goesBy({ minutes: 30 })
  expect([app.record(id).state, app.codes(id).at(-1), used(id).minutes]).toEqual(['delivered', 'finished', 20])
  isBehind = true
  return id
}

describe('a delivered Spec whose limit has run out', () => {
  it.each([
    ['with the button for it', (id: number) => app.presses(id)],
    ['writing to its agent', async (id: number) => { app.writes(id, 'It does not merge any more. Put it right.') }],
    ['writing to it from their phone', async (id: number) => { app.writes(id, 'It does not merge any more. Put it right.', 'shop', 'their phone') }],
  ] as const)('is asked to put its pull request right %s: that turn goes on until it ends, and what it took is counted', async (_, ask) => {
    const id = await pastItsLimit(), turns = app.turnsOf(id).length, { spentUsd } = used(id)
    await ask(id)
    await app.goesBy({ minutes: 29 })
    expect([app.turnsOf(id).length - turns, used(id).minutes, app.record(id).delivery!.commits.length]).toEqual([1, 49, 1])
    await app.goesBy({ minutes: 10 })
    expect([app.turnsOf(id).length - turns, used(id).minutes, app.record(id).delivery!.commits.length, app.codes(id).at(-1)]).toEqual([1, 50, 2, 'finished'])
    expect(used(id).spentUsd).toBeGreaterThan(spentUsd)
  })

  it('is asked again when that turn could not go on: it is told again', async () => {
    let isBack = false
    const id = await pastItsLimit(() => isBack ? { kind: 'works', minutes: 30, delivers: true } : { kind: 'fails', ...WORDS.signedOut })
    await app.presses(id)
    await app.goesBy({ minutes: 25 })
    isBack = true
    await app.presses(id)
    await app.goesBy({ minutes: 40 })
    expect(app.record(id).delivery!.commits.length).toBe(2)
  })

  it('ends its turn while what it did is still going out: what is said of its checks is of that, and not of what was there before', async () => {
    const id = await pastItsLimit(() => { setTimeout(() => { app.ports.deliverAgain!('shop', id) }, 29.5 * 60_000); return { kind: 'works', minutes: 30 } })
    await app.presses(id)
    await app.goesBy({ minutes: 40 })
    expect(app.log(id).slice(-3).map(({ code, checks }) => [code, checks])).toEqual([['woken-conflict', undefined], ['ended-budget', 'pending'], ['finished', undefined]])
  })
})

describe('a Spec that is being built', () => {
  it.each([[true, 'delivered', undefined], [false, 'stopped', 'budget']] as const)('is written to from their phone, and its limit runs out in that turn: it goes on until it ends (delivers: %s), and then the limit rules again', async (delivers, state, rule) => {
    app = await unattended({ places: 1 })
    const id = app.rail('shop', { minutes: 60 })
    app.engine.answers = ({ text }) => ({ kind: 'works', minutes: text.includes('small logo') ? 30 : 50, delivers: delivers && text.includes('small logo') })
    await app.goesBy({ minutes: 10 })
    app.writes(id, 'Use the small logo.', 'shop', 'their phone')
    await app.goesBy({ minutes: 69 })
    expect([app.standing(id), used(id).minutes]).toEqual(['working', 79])
    await app.goesBy({ minutes: 10 })
    expect([app.record(id).state, app.record(id).stop?.rule, app.record(id).mode]).toEqual([state, rule, 'alone'])
  })

  it('is launched again with nothing left of its limit: it stops, and no turn is paid', async () => {
    app = await unattended({ places: 1 })
    const id = app.rail('shop', { minutes: 20 })
    app.engine.answers = () => ({ kind: 'works', minutes: 15 })
    await app.goesBy({ hours: 1 })
    const turns = app.turnsOf(id)
    expect([app.record(id).stop?.rule, turns.at(-1)!.text]).toEqual(['budget', expect.stringContaining('In one short turn, record with decide where you are leaving it')])
    app.launch('shop', id)
    await app.goesBy({ hours: 1 })
    expect([app.record(id).state, app.record(id).stop?.rule, app.turnsOf(id).length]).toEqual(['stopped', 'budget', turns.length])
  })

  it('was working with them when they left it alone: that turn has the limits of whoever works by itself', async () => {
    app = await unattended({ places: 1 })
    const id = app.rail('shop', { minutes: 60, launch: false })
    app.engine.answers = () => ({ kind: 'works', minutes: 300 })
    app.launch('shop', id, 'live')
    app.writes(id, 'Do all of it.')
    await app.goesBy({ minutes: 10 })
    app.launch('shop', id)
    await app.goesBy({ minutes: 55 })
    expect([app.record(id).state, app.record(id).stop?.rule]).toEqual(['stopped', 'budget'])
  })
})
