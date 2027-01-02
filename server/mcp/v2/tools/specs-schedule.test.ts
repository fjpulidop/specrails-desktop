import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-schedule-test-token' }))
import { Router } from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createScheduleRouter } from '../../../modules/schedule/adapters/http'
import { at, settle, world, type World } from '../../../modules/schedule/__fixtures__/world'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { registerV2Surface } from '../index'
import { otherComputer, type OtherComputer } from './__fixtures__/other-computer'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'

// The schedule through an assistant: the real routes and the real rules over a computer that is made up, so that what is asked,
// what the person is told before their yes and what is answered are the ones they would have.

let h: Harness, desktop: FakeDesktop, client: Client, w: World, pc: World
let other: OtherComputer
beforeEach(async () => {
  w = world({ now: at('18:00') }); pc = world({ now: at('18:00') }); other = otherComputer(pc)
  for (const id of [41, 43, 47, 52, 53]) { w.has(id, { title: `Title ${id}` }); pc.has(id, { title: `Title ${id}` }) }
  h = createHarness({ projects: [{ id: 'shop', slug: 'shop', name: 'Shop', path: '/tmp/v2-schedule-shop' }, { id: 'booking', slug: 'booking', name: 'Booking', path: '/tmp/v2-schedule-booking' }] })
  desktop = await startDesktop(h, () => Router().use('/schedule', createScheduleRouter(w.schedule)).use(other.router))
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
})
afterEach(async () => { await client.close(); await desktop.close() })

const schedule = async (args: Record<string, unknown> = {}) => { const { envelope } = await call(client, 'specrails_specs', { action: 'schedule', ...args }); await settle(); return envelope }
const refs = (...ids: Array<number | string>) => ids.map(id => typeof id === 'number' ? `spec:shop/${id}` : `chain:shop/${id}`)
/** Asked, and then the person's yes. */
const agreed = async (args: Record<string, unknown>) => {
  const asked = await schedule(args)
  expect(asked.error, JSON.stringify(asked)).toMatchObject({ code: 'confirmation_required' })
  return { effect: String(asked.error.preview.effect), done: await schedule({ ...args, confirm: asked.error.confirmToken }) }
}
const tonight = (...ids: Array<number | string>) => agreed({ refs: refs(...ids), options: { op: 'add', at: 'tonight' } })

describe('leaving Specs for an hour', () => {
  it('says all of it before the yes, and does it with what is usual for what was not said', async () => {
    w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex', command: 'codex login' }])
    w.plans.set('Claude', [])
    const { effect, done } = await tonight(41, 52)
    expect(effect).toBe('Tonight at 11:30 PM, 2 Specs start on this computer, 2 at once. They are #41 Title 41 and #52 Title 52. From 7:00 AM on, nothing else starts; those already at work finish. If less than 20% of your plan is left, they stop and wait.')
    expect(w.groups).toMatchObject([{ startsAt: at('23:30'), endsAt: at('7:00'), spendUsd: null, keepFree: 20, createdBy: 'mcp' }])
    expect(done).toMatchObject({ ok: true, data: { list: { when: 'Tonight, 11:30 PM', counts: { ready: 1, needsYou: 1 } } }, refs: { schedule: `schedule:${w.groups[0]!.id}` } })
    expect(done.summary).toBe('2 Specs scheduled for tonight at 11:30 PM.')
    const read = await schedule()
    expect(read.data.lists[0]).toMatchObject({ status: 'needs_you', items: [{ ref: 'spec:shop/52', state: 'needs_you', needs: [{ code: 'signin', command: 'codex login', text: 'Its agent, Codex, is signed out. Without it, it does not start tonight.' }] }, { ref: 'spec:shop/41', state: 'ready' }] })
    expect(read.summary).toBe('Tonight, 11:30 PM: 1 ready to start, 1 needs you before 11:30 PM.')
  })

  it('takes a whole chain, also by one of its Specs, in its order', async () => {
    w.hasChain('K3', [47, 52, 53])
    const { effect } = await tonight(41, 52)
    expect(effect).toContain('4 Specs start on this computer, 2 at once. They are #41 Title 41 and K3 Chain K3.')
    expect((await schedule()).data.lists[0].items[1]).toMatchObject({ ref: 'chain:shop/K3', state: 'ready', specs: [{ ref: 'spec:shop/47' }, { ref: 'spec:shop/52' }, { ref: 'spec:shop/53' }] })
    await w.until(at('23:40'))
    expect(w.starts.map(({ spec }) => spec)).toEqual(['shop/41', 'shop/47'])
  })

  it('joins the list of that hour, says what stays out and why, and asks nothing when nothing would change', async () => {
    w.has(63, { title: 'Gift cards', standing: 'intent' })
    await tonight(41)
    const { effect, done } = await agreed({ refs: refs(43, 63), options: { op: 'add', at: '23:30', until: '6:00', spendUsd: 15, keepFree: 30 } })
    expect(effect).toContain('That list already has 1 more')
    expect(effect).toContain('If less than 30% of your plan is left')
    expect(effect).toContain('Not included, because they cannot be launched yet: #63 Gift cards (Its Intent is not saved yet).')
    expect(w.groups).toMatchObject([{ endsAt: at('6:00'), spendUsd: 15, keepFree: 30 }])
    expect(done.data.notIncluded).toEqual([{ ref: 'spec:shop/63', title: 'Gift cards', why: 'intent', text: 'Its Intent is not saved yet' }])
    expect(await schedule({ refs: refs(41), options: { op: 'add', at: 'tonight' } })).toMatchObject({ ok: true, summary: expect.stringContaining('#41 Title 41') })
  })

  it('lets the person pick the hour when nobody said it', async () => {
    const asked = await schedule({ refs: refs(41), options: { op: 'add' } })
    expect(asked.data).toMatchObject({ question: 'When do they start?', choices: [{ label: 'Tonight, 11:30 PM' }, { label: 'Tomorrow, 11:30 PM' }] })
    expect(w.groups).toEqual([])
  })

  it.each([
    [{ at: 'soon' }, 'is not a time'], [{ at: '2026-12-20T22:00' }, 'has passed'], [{ at: 'tonight', until: '2026-12-25T20:00' }, 'after the start'], [{ at: 'tonight', spendUSD: 5 }, 'spendUSD'],
  ])('refuses %j and says why', async (options, why) => {
    expect((await schedule({ refs: refs(41), options: { op: 'add', ...options } })).error.message).toContain(why)
    expect(w.groups).toEqual([])
  })

  it('does not ask twice for the same yes: a list that somebody changed in between is asked again', async () => {
    const args = { refs: refs(41), options: { op: 'add', at: 'tonight' } }, asked = await schedule(args)
    await w.leave([43])
    expect((await schedule({ ...args, confirm: asked.error.confirmToken })).error).toMatchObject({ code: 'stale', preview: { effect: expect.stringContaining('That list already has 1 more') } })
  })
})

describe('what there is already', () => {
  beforeEach(async () => { await tonight(41, 43, 47) })
  const list = () => `schedule:${w.groups[0]!.id}`

  it('is moved, ordered, taken off and put back', async () => {
    expect((await schedule({ ref: list(), refs: refs(47), options: { op: 'order' } })).data.list.items.map(({ ref }: { ref: string }) => ref)).toEqual(refs(47, 41, 43))
    const off = await schedule({ refs: refs(43), options: { op: 'remove' } })
    expect(off.data).toMatchObject({ next: [{ args: { refs: refs(43), ref: list(), options: { op: 'add' } } }] })
    await agreed(off.data.next[0].args)
    expect((await schedule({ ref: list() })).data.list).toMatchObject({ counts: { ready: 3 }, state: { status: 'queued', offers: expect.arrayContaining([expect.objectContaining({ id: 'move' })]) } })
    expect((await agreed({ refs: refs(41), options: { op: 'move', at: '2026-12-26T22:00' } })).done.summary).toContain('1 Spec moved to tomorrow')
    expect(w.groups).toHaveLength(2)
    expect((await agreed({ ref: list(), options: { op: 'remove' } })).effect).toContain('Nothing will start at that time')
  })

  it('asks only for what lets more happen', async () => {
    expect(await schedule({ ref: list(), options: { op: 'set', spendUsd: 10, until: '5:00' } })).toMatchObject({ ok: true, data: { list: { spendUsd: 10, endsAt: at('5:00') } } })
    expect((await agreed({ ref: list(), options: { op: 'set', keepFree: 5 } })).effect).toContain('5%')
    expect(await schedule({ refs: refs(41), options: { op: 'set', engine: { provider: 'codex' }, each: { minutes: 30, spendUsd: null } } })).toMatchObject({ ok: true })
    expect(w.row(41).engine).toEqual({ provider: 'codex' })
  })

  it('is launched without waiting, and looked at again', async () => {
    const { effect, done } = await agreed({ refs: refs(41), options: { op: 'now' } })
    expect(effect).toContain('without waiting until 11:30 PM')
    expect(done.summary).toContain('starts as soon as there is a place')
    w.missing.set('shop/43', [{ code: 'commands', count: 2 }])
    expect((await schedule({ refs: refs(43, 53), options: { op: 'check' } })).data.checked).toMatchObject([{ ref: 'spec:shop/43', needs: [{ code: 'commands', next: { args: { action: 'record', options: { op: 'commands' } } } }] }, { ref: 'spec:shop/53', needs: [] }])
  })

  it('tells the night in the morning, and leaves what did not start for the next one', async () => {
    w.spec(43).ends = { rule: 'budget', reason: 'Spent.' }
    w.missing.set('shop/47', [{ code: 'signin', detail: 'Codex' }])
    await w.until(at('7:05'))
    const { data, summary } = await schedule()
    expect(summary).toBe('Last night: 1 delivered, 1 stopped, 1 did not start.')
    expect(data).toMatchObject({ lists: [], lastNight: { counts: { delivered: 1, stopped: 1, missed: 1 } } })
    expect(data.lastNight.lists[0].items).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'spec:shop/43', state: 'stopped', stop: 'budget' }), expect.objectContaining({ ref: 'spec:shop/47', state: 'did_not_start', why: 'Its agent, Codex, is signed out. Without it, it does not start.' })]))
    w.missing.clear()
    expect((await agreed({ ref: list(), options: { op: 'move', at: 'tonight' } })).effect).toMatch(/^Today at 11:30 PM|^Tonight at 11:30 PM/)
    expect(w.groups).toHaveLength(2)
  })
})

it('is the person\'s: the agent of a mission reads it, and proposes the rest on a card', async () => {
  Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'm1', requestProjectId: 'shop', agentMode: 'live' })
  expect(await schedule()).toMatchObject({ ok: true, summary: 'Nothing is scheduled.' })
  expect((await schedule({ refs: refs(41), options: { op: 'add', at: 'tonight' } })).error).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('```schedule-plan') })
  expect(w.groups).toEqual([])
})

describe('on the screen of a phone', () => {
  const page = async (args: Record<string, unknown> = {}) => (await schedule({ options: { view: 'mobile' }, ...args })).data
  it('has every list in the words of the page, with what can be done with each row', async () => {
    w.hasChain('K3', [47, 52, 53]); w.missing.set('shop/43', [{ code: 'signin', detail: 'Codex', command: 'codex login' }])
    await tonight('K3', 41, 43)
    const { lists: [list], empty } = await page()
    expect(empty).toBeUndefined()
    expect(list).toMatchObject({ start: { at: at('23:30'), until: '07:00', keepFree: 20, spendUsd: null }, title: 'Tonight, 11:30 PM', aside: '', where: expect.stringMatching(/^Nothing starts after 7:00 AM · .*20%/), state: { offers: expect.arrayContaining([expect.objectContaining({ id: 'set' })]) } })
    expect(list.rows.map(({ title, line, mark }: Record<string, unknown>) => [title, line, mark])).toEqual([
      ['Chain K3', 'shop · 3 in a chain', 'queued'], ['Title 41', 'shop', 'queued'], ['Title 43', 'shop · Needs you', 'needs-input'],
    ])
    expect(list.rows[2]).toMatchObject({ why: expect.stringContaining('Codex'), forYou: true, state: { offers: [{ id: 'check' }, { id: 'now' }, { id: 'remove' }] } })
    expect((await page({ lang: 'es' })).lists[0].title).toBe('Esta noche, 23:30')
  })
  it('says how last night went, and what it left with its two ways on', async () => {
    await tonight(41, 43)
    await w.until(at('7:10'))
    const { last, lists } = await page()
    expect(lists).toEqual([])
    expect(last).toMatchObject({ title: 'Last night', rows: [{ title: 'Title 41' }, { title: 'Title 43' }] })
  })
  it('says that there is nothing', async () => { expect(await page()).toMatchObject({ lists: [], empty: { title: expect.any(String) } }) })
  it('offers what can be chosen, the hours with their limits and what each share leaves', async () => {
    w.hasChain('K3', [47, 52, 53]); w.has(63, { title: 'Gift cards', standing: 'intent' })
    const { data } = await schedule({ options: { view: 'mobile_new' } })
    expect(data.ready.map(({ ref, line, count }: Record<string, unknown>) => [ref, line, count])).toContainEqual(['chain:shop/K3', 'shop · 3 in a chain', 3])
    expect(data.notYet).toMatchObject([{ ref: 'spec:shop/63', line: expect.stringContaining('shop · ') }])
    expect(data.starts).toMatchObject([{ at: 'tonight', label: 'Tonight, 11:30 PM', until: '07:00', keepFree: 20, spendUsd: null }, { at: 'tomorrow', until: '07:00' }])
    expect([data.today, data.days[0].day, data.shares[0].value, data.shares[2].value]).toEqual(['2026-12-25', '2026-12-25', null, 20])
    await tonight(41)
    expect((await schedule({ options: { view: 'mobile_new' } })).data.starts[0]).toMatchObject({ ref: `schedule:${w.groups[0]!.id}`, at: at('23:30'), aside: '1 ready to start' })
  })
})

describe('of some projects only', () => {
  const ofShop = { filter: { project: ['shop'] } }
  it('has nothing of the others, but how many there are', async () => {
    w.has(7, { title: 'Secret', projectId: 'booking' })
    await tonight(41)
    await agreed({ refs: ['spec:booking/7'], options: { op: 'add', at: 'tonight' } })
    const read = await schedule(ofShop), { lists: [list] } = (await schedule({ ...ofShop, options: { view: 'mobile' } })).data
    expect([JSON.stringify([read, list]).includes('Secret'), read.data.lists[0].counts, list.others]).toEqual([false, { ready: 1 }, 'And 1 more, of a project that is not seen here.'])
    const id = `schedule:${w.groups[0]!.id}`, { done } = await agreed({ ...ofShop, ref: id, options: { op: 'remove' } })
    expect([done.ok, (await schedule()).data.lists[0].items.map(({ ref }: { ref: string }) => ref)]).toEqual([true, ['spec:booking/7']])
  })
})

describe('on another computer of the person', () => {
  const onPc = { computer: 'pc' }
  it('leaves them there, and says where in every sentence', async () => {
    pc.missing.set('shop/52', [{ code: 'agent', detail: 'Codex' }])
    const { effect, done } = await agreed({ refs: refs(41, 52), options: { op: 'add', at: 'tonight', ...onPc } })
    expect(effect).toMatch(/^Tonight at 11:30 PM, 2 Specs start on PC, 2 at once\./); expect(effect).not.toContain('this computer')
    expect([w.groups.length, pc.groups.length]).toEqual([0, 1])
    expect(done).toMatchObject({ ok: true, summary: '2 Specs scheduled on PC for tonight at 11:30 PM.', data: { computer: 'PC', list: { ref: `schedule:${pc.groups[0]!.id}` } } })
    const all = await schedule({ options: onPc })
    expect(all.data).toMatchObject({ computer: 'PC', lists: [{ items: [{ ref: 'spec:shop/52', needs: [{ text: 'Its agent, Codex, is not installed on PC.', next: { args: { options: { op: 'set', computer: 'PC' } } } }] }, { ref: 'spec:shop/41' }] }] })
    expect((await schedule()).data.lists).toEqual([])
  })

  it('reads a list of it whole, and what can be done with it names the computer', async () => {
    await pc.leave([41]); await settle()
    const { data: { list } } = await schedule({ ref: `schedule:${pc.groups[0]!.id}`, options: onPc })
    expect(list.items).toMatchObject([{ ref: 'spec:shop/41' }])
    for (const { call: { args } } of list.state.offers) expect(args.options).toMatchObject({ computer: 'PC' })
    expect((await schedule({ ref: `schedule:${pc.groups[0]!.id}` })).error.code).toBe('not_found')
  })

  it('moves, takes off and launches there, asking how it stayed only once', async () => {
    await pc.leave([41, 43]); await settle(); other.asked = []
    expect(await schedule({ refs: refs(41), options: { op: 'remove', ...onPc } })).toMatchObject({ ok: true, data: { next: [{ args: { options: { op: 'add', computer: 'PC' } } }] } })
    expect(other.asked).toEqual(['GET /', 'POST /items/remove'])
    const { effect, done } = await agreed({ refs: refs(43), options: { op: 'now', ...onPc } })
    expect(effect).toMatch(/^It starts now on PC/); expect(done.summary).toMatch(/^Launched on PC\./)
    await settle(); expect([pc.starts.map(({ spec }) => spec), w.starts]).toEqual([['shop/43'], []])
  })

  it('keeps it awake, says how many at once and tries again what waits there, and of this one says who does it', async () => {
    expect(await schedule({ options: { op: 'settings', awake: true, atOnce: 3, ...onPc } })).toMatchObject({ ok: true, data: { computer: 'PC', places: {} } })
    expect(await schedule({ refs: refs(41), options: { op: 'retry', ...onPc } })).toMatchObject({ ok: true })
    expect(other.asked.filter(one => one.startsWith('P'))).toEqual(['PUT /settings {"keepAwake":"runs","railCapacity":3}', 'POST /retry {"projectId":"shop","spec":41}'])
    expect((await schedule({ options: { op: 'settings', awake: true } })).error.message).toContain('specrails_settings')
    expect((await schedule({ options: { op: 'settings', awake: false, ...onPc } })).error.code).toBe('invalid_input')
  })

  it('says why it did not answer, and never that it was done', async () => {
    for (const [code, said] of [['there-off', /^PC did not answer/], ['there-older', /^PC has an earlier version/], ['there-refused', /^PC did not take/]] as const) {
      other.no = { code, error: code }; expect((await schedule({ options: onPc })).error).toMatchObject({ code: 'conflict', message: expect.stringMatching(said) })
    }
    other.no = { code: 'there-silent', error: 'x' }
    expect((await schedule({ options: onPc })).error).toMatchObject({ message: expect.stringContaining('PC has not said how it ended'), next: [{ args: { action: 'schedule', options: { computer: 'PC' } } }] })
  })

  it('is one of theirs: this one by its name, and no other', async () => {
    await schedule({ options: { computer: 'Mac' } }); expect(other.asked).toEqual([])
    expect((await schedule({ options: { computer: 'Nobody' } })).error.code).toBe('not_found')
    expect((await schedule({ options: { computer: 'Phone' } })).error.code).toBe('not_found')
    expect((await schedule({ filter: { project: 'shop' }, options: onPc })).error.code).toBe('invalid_input')
  })

  it('can be read by the agent of a mission, and not changed', async () => {
    h.ctx.firstPartyAgent = true
    expect(await schedule({ options: onPc })).toMatchObject({ ok: true, data: { computer: 'PC' } })
    expect((await schedule({ refs: refs(41), options: { op: 'add', at: 'tonight', ...onPc } })).error.code).toBe('unauthorized')
  })
})
