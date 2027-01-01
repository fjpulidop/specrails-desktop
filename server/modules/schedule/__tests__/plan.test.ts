// What a list leaves free of the plan of its agents. That plan is of the whole account: the person uses it too, and so does what they
// launched by hand, so it is read again and again, and never worked out from what the list has spent.
import { describe, expect, it } from 'vitest'
import { at, world } from '../__fixtures__/world'

const WEEK = '2026-12-29T09:00:00.000Z'
const week = (usedPercent: number, until = WEEK) => [{ usedPercent, until }]

describe('what a list leaves free of a plan', () => {
  it('stops what works and begins nothing else when that is all that is left, and goes on by itself when the plan begins again', async () => {
    const w = world(); for (const id of [41, 42, 43]) w.has(id, { minutes: 120 })
    w.plans.set('Claude', week(79, at('3:00')))
    await w.leave([41, 42, 43]); await w.until(at('0:00'))
    expect([41, 42, 43].map(id => w.spec(id).standing)).toEqual(['working', 'working', 'saved'])
    // The person, or anything else of the account, has used the rest of it.
    w.plans.set('Claude', week(80, at('3:00'))); await w.until(at('0:10'))
    expect([41, 42, 43].map(id => w.spec(id).standing)).toEqual(['paused-quota', 'paused-quota', 'saved'])
    expect(w.group()).toMatchObject({ keepFree: 20, hold: { code: 'plan', agent: 'Claude', free: 20 }, counts: { paused: 2, waiting: 1 } })
    expect(w.group().items.at(-1)!.lacks).toMatchObject([{ code: 'plan', detail: 'Claude', free: 20, until: at('3:00'), person: false }])
    await w.until(at('2:55'))
    expect(w.starts).toHaveLength(2)
    await w.until(at('7:00'))
    expect([41, 42, 43].map(id => w.spec(id).standing)).toEqual(['delivered', 'delivered', 'delivered'])
  })

  it('waits for every window that is at its limit, and not for one that begins again before the list does', async () => {
    const w = world(); w.has(41)
    w.plans.set('Claude', [{ usedPercent: 95, until: at('22:00') }, { usedPercent: 60, until: WEEK }])
    await w.leave([41]); await w.round()
    expect(w.group()).toMatchObject({ counts: { ready: 1 }, items: [{ lacks: [] }] })
    w.plans.set('Claude', [{ usedPercent: 85, until: at('2:00') }, { usedPercent: 90, until: WEEK }, { usedPercent: 10, until: '2027-01-20T09:00:00.000Z' }]); await w.until(at('23:45'))
    expect(w.group().hold).toMatchObject({ code: 'plan', until: WEEK })
    // One that does not say when it begins again: nobody knows when it goes on.
    w.plans.set('Claude', [{ usedPercent: 90 }]); await w.round()
    expect(w.group().hold).not.toHaveProperty('until')
  })

  it('is of each agent: the others go on, and so does one without a plan that can be read', async () => {
    const w = world({ places: 3 }); w.has(41, { minutes: 240 }); w.has(42, { agent: 'Codex', minutes: 240 }); w.has(43, { agent: 'Local', minutes: 240 })
    w.plans.set('Claude', week(50)); w.plans.set('Codex', week(50))
    await w.leave([41, 42, 43]); await w.until(at('23:45')); w.plans.set('Claude', week(81)); await w.until(at('0:00'))
    expect([41, 42, 43].map(id => w.spec(id).standing)).toEqual(['paused-quota', 'working', 'working'])
    // Something still works: the list is not stopped.
    expect(w.group().hold).toBeNull()
  })

  it('may be another figure, or none', async () => {
    const w = world(); w.has(41, { minutes: 240 }); w.has(42, { minutes: 240, projectId: 'booking' }); w.plans.set('Claude', week(70))
    await w.leave([41], { keepFree: null }); await w.until(at('23:45')); w.plans.set('Claude', week(99)); await w.until(at('0:00'))
    expect(w.spec(41).standing).toBe('working')
    const { id } = w.group()
    await w.schedule.act({ do: 'change', groupId: id, keepFree: 30 }); await w.until(at('0:05'))
    expect(w.spec(41).standing).toBe('paused-quota')
    for (const keepFree of [0, 96, 12.5, -3]) expect(() => w.schedule.preview({ do: 'change', groupId: id, keepFree })).toThrow('whole percent')
    expect(w.schedule.view().last).toMatchObject({ keepFree: 30 })
  })

  it('asks for no second yes to leave more of it free, and does to leave less', async () => {
    const w = world(); w.has(41); await w.leave([41]); const { id } = w.group(), to = (keepFree: number | null) => w.schedule.preview({ do: 'change', groupId: id, keepFree }).letsMore
    expect([40, 20, 10, null].map(to)).toEqual([false, false, true, true])
  })

  it('does not begin the next Spec of a chain', async () => {
    const w = world(); w.has(51, { minutes: 40 }); w.has(52, { minutes: 20 }); w.hasChain('K1', [51, 52]); w.plans.set('Claude', week(50))
    await w.leave(['K1']); await w.until(at('23:45')); w.plans.set('Claude', week(85)); await w.until(at('0:30'))
    expect([51, 52].map(id => w.spec(id).standing)).toEqual(['paused-quota', 'saved'])
    w.plans.set('Claude', week(5, '2027-01-05T09:00:00.000Z')); await w.until(at('1:30'))
    expect([51, 52].map(id => w.spec(id).standing)).toEqual(['delivered', 'delivered'])
  })

  it('leaves for the person what is on hold by it when the hour limit comes, and it goes on once they leave less of it free', async () => {
    const w = world(); w.has(41, { minutes: 120 }); w.has(42); w.plans.set('Claude', week(50))
    await w.leave([41, 42], { to: at('1:00') }); w.most = 1; await w.until(at('0:00')); w.plans.set('Claude', week(85)); await w.until(at('1:05'))
    expect(w.row(41)).toMatchObject({ heldAt: expect.any(String), reason: { code: 'lacks', lack: { code: 'plan', detail: 'Claude', free: 20 } } })
    expect(w.row(42)).toMatchObject({ state: 'missed', reason: { code: 'lacks', lack: { code: 'plan' } } })
    await w.schedule.act({ do: 'change', groupId: w.group().id, keepFree: 10 }); await w.until(at('3:00'))
    expect(w.spec(41).standing).toBe('delivered')
  })

  it('has the usual figure in the list of what is launched now', async () => {
    const w = world(); w.has(41); await w.leave([41], { keepFree: 35 })
    await w.schedule.act({ do: 'launch', ids: [w.row(41).id] })
    expect(w.groups.map(({ keepFree }) => keepFree)).toEqual([35, 35])
  })
})
