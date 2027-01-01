import { describe, expect, it } from 'vitest'
import { at, settle, world, type World } from '../__fixtures__/world'

const started = (w: World): string[] => w.starts.map(({ spec }) => spec)
/** A chain of some Specs of an hour and a half. */
function withChain({ places = 2, members = [51, 52, 53] }: { places?: number; members?: number[] } = {}): World {
  const w = world({ places })
  for (const id of members) w.has(id, { minutes: 90 })
  w.hasChain('K1', members)
  return w
}

describe('a chain', () => {
  it('is left whole, whichever of its Specs is chosen', async () => {
    const w = withChain(); await w.leave([52, 53]); await settle()
    expect(w.items).toHaveLength(1)
    expect(w.group()).toMatchObject({ counts: { ready: 3 }, items: [{ what: { chain: 'K1' }, title: 'Chain K1', chain: { standing: 'ready', done: 0 }, specs: [{ id: 51 }, { id: 52, waitsFor: 51 }, { id: 53, waitsFor: 52 }] }] })
  })
  it('goes on by itself, each Spec when the one before it is finished, and before the ones that wait', async () => {
    const w = withChain({ places: 1 }); w.has(41, { minutes: 60 }); await w.leave(['K1', 41]); await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/51', 'shop/52', 'shop/53', 'shop/41'])
    expect(w.group().counts).toMatchObject({ delivered: 4 })
  })
  it('keeps its place while its first one, or the next one, is being started', async () => {
    const w = withChain({ places: 1 }); w.chainsTake = 2; w.has(41, { minutes: 60 }); await w.leave(['K1', 41]); await w.until(at('7:00'), 1)
    expect(started(w)).toEqual(['shop/51', 'shop/52', 'shop/53', 'shop/41'])
  })
  it('keeps it too when the person launched it by hand', async () => {
    const w = world({ now: at('22:30'), places: 1 }); w.chainsTake = 2; for (const id of [51, 52, 41]) w.has(id, { minutes: 90 })
    w.hasChain('K1', [51, 52], { state: 'running' }); await w.leave([41]); await w.until(at('7:00'), 1)
    expect(started(w)).toEqual(['shop/51', 'shop/52', 'shop/41'])
  })
  it('leaves it to the others when its next one has not begun in ten minutes, or its list does not let it go on', async () => {
    const w = withChain({ places: 1 }); w.chainsTake = 60; w.has(41, { minutes: 90 }); await w.leave(['K1', 41]); await w.until(at('3:00'), 1)
    const [first, second] = w.starts, launched = Date.parse(w.row('K1').launchedAt!)
    expect([first!.spec, second!.spec]).toEqual(['shop/41', 'shop/51'])
    expect((Date.parse(first!.at) - launched) / 60_000).toBeCloseTo(11, -0.5)
    const v = withChain({ places: 1 }); v.estimateUsd = 2; v.has(41); await v.leave(['K1'], { spendUsd: 3 }); await v.leave([41], { from: at('23:31') }); await v.until(at('3:00'), 1)
    expect(started(v)).toEqual(['shop/51', 'shop/41'])
    expect(Date.parse(v.starts[1]!.at) - Date.parse(v.spec(51).deliveredAt!)).toBeLessThanOrEqual(60_000)
  })
  it('has the money of its next one from when its turn comes', async () => {
    const w = withChain({ places: 3, members: [51, 52] }); w.estimateUsd = 2; w.chainsTake = 2; w.has(41, { minutes: 120, usd: 0.5 }); w.has(42)
    await w.leave(['K1', 41, 42], { spendUsd: 5 }); await w.until(at('7:00'), 1)
    // Once 41 is over there is money for one more, and two places.
    expect(started(w)).toEqual(['shop/41', 'shop/51', 'shop/52'])
    expect(w.group().spentUsd).toBeCloseTo(4.5)
  })
  it('does not begin its next Spec once the hour limit has passed, and waits for the person', async () => {
    const w = withChain(); await w.leave(['K1'], { to: at('2:00') }); await w.until(at('4:00'))
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
    expect(w.row('K1')).toMatchObject({ state: 'launched', reason: { code: 'time' } })
    expect(w.group()).toMatchObject({ counts: { delivered: 2, needsYou: 1 }, items: [{ waits: true, chain: { standing: 'held', done: 2 } }] })
    // Launched now, it goes on from where it was, in a list of its own.
    await w.schedule.act({ do: 'launch', ids: [w.row('K1').id] }); await w.until(at('6:00'))
    expect(started(w)).toEqual(['shop/51', 'shop/52', 'shop/53'])
    expect(w.chain('K1').state).toBe('done')
  })
  it('is still of its list from when one of its Specs is delivered until its rail says so, also past the hour limit', async () => {
    const w = withChain({ members: [51, 52] }); await w.leave(['K1'], { from: at('23:30'), to: at('1:00') }); await w.until(at('1:10'), 1)
    expect(w.spec(51).standing).toBe('delivered')
    expect(w.row('K1')).toMatchObject({ state: 'launched', endedAt: null, reason: { code: 'time' } })
    await w.until(at('4:00'), 1)
    expect(started(w)).toEqual(['shop/51'])
  })
  it('ends for its list when one of its Specs stops: the others go on, and the ones behind it did not begin', async () => {
    const w = withChain(); w.spec(52).ends = { rule: 'budget', reason: 'It used up its four hours.' }; w.has(41, { minutes: 300 }); w.has(42)
    await w.leave(['K1', 41, 42]); await w.until(at('7:05'))
    expect(w.group()).toMatchObject({ counts: { delivered: 3, stopped: 1, behind: 1, missed: 0 }, items: [{ chain: { standing: 'stopped' } }, {}, {}] })
    expect(w.row('K1')).toMatchObject({ state: 'launched', reason: null })
    expect(w.row('K1').endedAt).not.toBeNull()
  })
  it('is out of its list as soon as the person launches again the one that stopped: its next one begins by itself, whatever the hour', async () => {
    const w = withChain(); w.spec(52).ends = { rule: 'budget', reason: 'It used up its four hours.' }; await w.leave(['K1']); await w.until(at('8:05'))
    w.spec(52).ends = 'delivered'; w.byHand(52); await w.until(at('11:30'))
    expect(started(w)).toEqual(['shop/51', 'shop/52', 'shop/52', 'shop/53'])
    expect(w.spec(53).standing).toBe('delivered')
  })
  it('goes on from the one that stopped when what is left of it is left for another night', async () => {
    const w = withChain(); w.spec(51).standing = 'delivered'; w.spec(51).deliveredAt = at('17:00'); w.spec(52).standing = 'stopped'; w.chain('K1').state = 'running'
    await w.leave([53]); await settle()
    expect(w.group()).toMatchObject({ counts: { ready: 2, delivered: 0 } })
    await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/52', 'shop/53'])
    expect(w.group().counts).toMatchObject({ delivered: 2 })
  })
  it('says after two hours that the checks of a Spec do not finish, and goes on without them if the person wants', async () => {
    const w = withChain({ members: [51, 52] }); w.spec(51).ends = 'checks'; await w.leave(['K1']); await w.until(at('2:55'))
    expect(w.group()).toMatchObject({ counts: { delivered: 1, waiting: 1, needsYou: 0 }, items: [{ chain: { standing: 'checks' } }] })
    await w.until(at('3:05'))
    expect(w.group()).toMatchObject({ counts: { delivered: 1, needsYou: 1 }, items: [{ waits: true, reason: { code: 'checks', detail: '51' } }] })
    await w.schedule.act({ do: 'launch', ids: [w.row('K1').id] })
    expect(w.pastChecks).toEqual(['shop/51'])
    await w.until(at('3:15'))
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
    expect(w.groups).toHaveLength(1)
  })
  it('is on hold in the morning when the checks still have not finished, and launching it goes on past them', async () => {
    const w = withChain({ members: [51, 52] }); w.spec(51).ends = 'checks'; await w.leave(['K1']); await w.until(at('8:05'))
    expect(w.row('K1')).toMatchObject({ heldAt: at('7:00'), reason: { code: 'checks', detail: '51' } })
    await w.schedule.act({ do: 'launch', ids: [w.row('K1').id] }); await w.until(at('8:20'))
    expect(w.pastChecks).toEqual(['shop/51'])
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
  })
  it('can be given another hour while it waits for checks that do not finish: it stays on hold where it is, and goes on at that hour without them', async () => {
    const w = withChain({ members: [51, 52] }); w.spec(51).ends = 'checks'; await w.leave(['K1']); await w.until(at('4:00'))
    const old = w.row('K1'); expect(w.group().items[0]).toMatchObject({ waits: true, reason: { code: 'checks' } })
    await w.schedule.act({ do: 'move', ids: [old.id], startsAt: at('23:30', 26), endsAt: at('7:00', 27), timeZone: 'Europe/Madrid', spendUsd: null })
    expect(w.pastChecks).toEqual(['shop/51'])
    expect(w.rows('K1')).toMatchObject([{ id: old.id, state: 'launched', heldAt: at('4:00'), reason: { code: 'checks', detail: '51' } }, { state: 'waiting' }])
    await w.until(at('23:00', 26), 30)
    expect(started(w)).toEqual(['shop/51'])
    await w.until(at('23:40', 26))
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
    expect(w.rows('K1')).toMatchObject([{ id: old.id, endedAt: at('23:30', 26) }, { state: 'launched', launchedAt: at('23:30', 26) }])
  })
  it('does not begin its next Spec when it does not fit in what all of them may spend, or two in a row had stopped', async () => {
    const w = withChain(); w.estimateUsd = 2; await w.leave(['K1'], { spendUsd: 5 }); await w.until(at('5:00'))
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
    expect(w.group().hold).toEqual({ code: 'spend', detail: 'fits' })
    // The checks of the first one finish once two of the others have stopped for the same.
    const stops = { ends: { rule: 'machine', reason: 'The tests cannot run here.' } }, other = withChain({ places: 3, members: [51, 52] }); other.spec(51).ends = 'checks'; other.spec(51).minutes = 30; other.has(41, { ...stops, minutes: 40 }); other.has(42, { ...stops, minutes: 50 })
    await other.leave(['K1', 41, 42]); await other.until(at('0:40')); other.spec(51).standing = 'delivered'; await other.until(at('5:00'))
    expect(started(other)).toEqual(['shop/51', 'shop/41', 'shop/42'])
    expect(other.group().hold).toMatchObject({ code: 'sameCause', stop: { rule: 'machine' } })
  })
  it('takes with it the Spec that is put in it after having an hour, once', async () => {
    const w = world(); for (const id of [51, 52]) w.has(id); await w.leave([51, 52]); w.hasChain('K1', [51, 52]); await w.until(at('18:05'))
    expect(w.items.map(({ what, state, reason }) => ({ what, state, reason }))).toEqual([{ what: { chain: 'K1' }, state: 'waiting', reason: null }, { what: { spec: 52 }, state: 'left', reason: { code: 'in_chain', detail: 'Chain K1' } }])
    await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/51', 'shop/52'])
  })
  it('leaves the list when somebody launches it, finishes it or opens one of its Intents again', async () => {
    const launched = withChain(); await launched.leave(['K1']); launched.byHand(51); await launched.until(at('18:05'))
    expect(launched.row('K1')).toMatchObject({ state: 'left', reason: { code: 'started', at: at('18:00') } })
    const run = withChain(); await run.leave(['K1']); Object.assign(run.chain('K1'), { state: 'running', changedAt: at('18:00') }); await run.until(at('18:05'))
    expect(run.row('K1')).toMatchObject({ state: 'left', reason: { code: 'started', at: at('18:00') } })
    const intent = withChain(); await intent.leave(['K1']); intent.spec(53).standing = 'intent'; await intent.until(at('18:05'))
    expect(intent.row('K1')).toMatchObject({ state: 'left', reason: { code: 'intent' } })
    const done = withChain(); await done.leave(['K1']); done.chain('K1').state = 'done'; await done.until(at('18:05'))
    expect(done.row('K1')).toMatchObject({ state: 'left', reason: { code: 'delivered' } })
    const empty = withChain(); await empty.leave(['K1']); for (const id of [51, 52, 53]) empty.spec(id).standing = 'discarded'; await empty.until(at('18:05'))
    expect(empty.row('K1')).toMatchObject({ state: 'left', reason: { code: 'discarded' } })
  })
})
