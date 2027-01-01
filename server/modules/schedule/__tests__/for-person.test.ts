import { describe, expect, it } from 'vitest'
import { forPerson } from '../domain/for-person'
import type { GroupView, ItemView, LackView } from '../domain/view'

const AT = '2026-12-25T21:00:00.000Z', START = '2026-12-25T22:30:00.000Z', END = '2026-12-26T06:00:00.000Z'
const lack = (code: LackView['code'], more: Partial<LackView> = {}): LackView => ({ code, since: AT, person: true, ...more })
const row = (id: number, more: Partial<ItemView> = {}): ItemView => ({ id: `i${id}`, project: { id: 'shop', name: 'Shop' }, what: { spec: id }, title: `Spec ${id}`, state: 'waiting', lacks: [], lookedAt: AT, agent: 'Claude', specs: [{ id, standing: 'saved' }], ...more }) as unknown as ItemView
const list = (items: ItemView[], more: Partial<GroupView> = {}): GroupView => ({ id: 'g1', startsAt: START, endsAt: END, moment: 'ahead', hold: null, spendUsd: null, items, ...more }) as unknown as GroupView
const said = (...groups: GroupView[]) => forPerson(groups).map(({ why, count, specId, projectId, halfway, at, usd }) => ({ why, count, specId, projectId, at, ...(halfway ? { halfway } : {}), ...(usd ? { usd } : {}) }))

describe('what of the schedule waits for the person', () => {
  it('is one for each cause before its hour, and nothing for what comes back by itself', () => {
    const commands = lack('commands', { detail: undefined }), signin = lack('signin', { detail: 'Claude' }), other = { project: { id: 'web', name: 'Web' } }
    expect(said(list([row(1, { lacks: [signin] }), row(2, { lacks: [signin], ...other }), row(3, { lacks: [commands] }), row(4, { lacks: [commands], ...other }), row(5, { lacks: [lack('quota', { person: false })] }), row(6)]))).toEqual([
      // Signing in is once for all the projects; its commands are accepted in each one.
      { why: 'missing', count: 2, specId: 1, projectId: 'shop', at: AT }, { why: 'missing', count: 1, specId: 3, projectId: 'shop', at: AT }, { why: 'missing', count: 1, specId: 4, projectId: 'web', at: AT },
    ])
  })
  it('is the next Spec of a chain, and not the one that is done', () => {
    const chain = row(0, { what: { chain: 'K1' }, title: 'Checkout', lacks: [lack('commands')], specs: [{ id: 7, standing: 'delivered' }, { id: 8, standing: 'saved' }] as ItemView['specs'] })
    expect(said(list([chain]))).toMatchObject([{ why: 'missing', specId: 8 }])
  })
  it('is what stopped all of it while it works, and nothing of each row', () => {
    const waiting = [row(1), row(2), row(3, { state: 'launched' })], works = (hold: GroupView['hold'], more: Partial<GroupView> = {}) => said(list(waiting, { moment: 'working', hold, ...more }))
    expect(works({ code: 'spend', since: AT }, { spendUsd: 20 })).toEqual([{ why: 'spend', count: 2, specId: 1, projectId: 'shop', at: AT, usd: 20 }])
    expect(works({ code: 'sameCause', since: AT })).toMatchObject([{ why: 'sameCause' }]); expect(works({ code: 'sameCause', detail: 'atOnce' })).toMatchObject([{ why: 'atOnce', at: START }])
    expect([works({ code: 'quota' }), works(null)]).toEqual([[], []])
  })
  it('is what did not start, and what was left halfway, once its hour limit came: one for each project', () => {
    const left = { state: 'missed' as const, waits: true as const }
    // The fifth one was launched again, or has another hour: it is of another list now.
    expect(said(list([row(1, left), row(2, { state: 'launched', heldAt: END, waits: true }), row(3, { ...left, project: { id: 'web', name: 'Web' } }), row(4, { state: 'launched' }), row(5, { state: 'launched', heldAt: END })], { moment: 'over' }))).toEqual([
      { why: 'over', count: 2, specId: 1, projectId: 'shop', at: END, halfway: 1 }, { why: 'over', count: 1, specId: 3, projectId: 'web', at: END },
    ])
  })
})
