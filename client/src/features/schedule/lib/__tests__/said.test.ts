import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import i18n from '../../../../lib/i18n'
import { isHandAtWork, pageGroups } from '../page-groups'
import { holdWords, itemSaid, lackWords, startsWords, type Words } from '../said'
import { doneWords, toldWords } from '../told'
import { stillIn, type GroupView, type Hold, type ItemView, type Lack, type SpecView } from '../view'
import { headingOf } from '../when'
import { withOne } from '../words'

/** The 25th of December in Madrid, or the morning after it. */
const at = (time: string): string => new Date(`2026-12-${Number(time.split(':')[0]) < 12 ? 26 : 25}T${time.padStart(5, '0')}:00+01:00`).toISOString()
const wordsAt = (time: string): Words => {
  const s = withOne(i18n.getFixedT('en', 'schedule') as TFunction<'schedule'>)
  return { s, p: i18n.getFixedT('en', 'specPanel') as Words['p'], inbox: i18n.getFixedT('en', 'inbox') as Words['inbox'], language: 'en', clock: { s, language: 'en', tag: 'en-GB', timeZone: 'Europe/Madrid', now: Date.parse(at(time)) } }
}
const spec = (id: number, standing: SpecView['standing'] = 'saved'): SpecView => ({ id, title: `Spec ${id}`, mission: null, standing, criteria: { proven: 0, total: 3 }, workedMs: 0, spentUsd: null })
const item = (id: number, more: Partial<ItemView> = {}): ItemView => ({ id: `i${id}`, project: { id: 'p', name: 'Shop' }, what: { spec: id }, title: `Spec ${id}`, state: 'waiting', lacks: [], lookedAt: at('23:00'), agent: 'Claude', specs: [spec(id)], ...more })
const begun = (id: number, standing: SpecView['standing']): ItemView => item(id, { state: 'launched', specs: [spec(id, standing)] })
const list = (id: string, more: Partial<GroupView> = {}): GroupView => ({
  id, startsAt: at('23:30'), endsAt: at('7:00'), timeZone: 'Europe/Madrid', spendUsd: 20, awakeFrom: at('18:00'), createdBy: 'app', moment: 'working', night: '2026-12-26', spentUsd: 0, endedAt: null, hold: null, items: [],
  counts: { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }, ...more,
})
const lack = (code: Lack['code'], more: Partial<Lack> = {}): Lack => ({ code, person: false, since: at('23:40'), ...more })

describe('what is said of what comes back by itself', () => {
  const said = (hold: Hold): string => holdWords(hold, list('a'), wordsAt('1:00'))
  it('is that they go on by themselves, only if it is before their hour limit', () => {
    expect(said({ code: 'quota', agent: 'Claude', until: at('3:20') })).toContain('They go on by themselves')
    expect(said({ code: 'quota', agent: 'Claude', until: at('8:10') })).toBe('Claude reached its usage limit. It comes back today at 8:10.')
    expect(said({ code: 'limit', until: at('0:00') })).toContain('They go on by themselves')
    expect(holdWords({ code: 'limit', until: at('7:00') }, list('a'), wordsAt('1:00'))).not.toContain('by themselves')
    const quota = lack('quota', { detail: 'Claude', until: at('8:10') })
    expect(lackWords(quota, false, wordsAt('1:00'), at('9:00'))).toContain('It starts when it comes back')
    expect(lackWords(quota, false, wordsAt('1:00'), at('7:00'))).toBe('Claude reached its usage limit. It comes back today at 8:10.')
  })
  it('does not say that everything is still saved of a night that had begun', () => {
    const slept: Hold = { code: 'slept', from: at('23:10'), to: at('7:30') }, over = { moment: 'over' as const, hold: slept, counts: { ...list('a').counts, missed: 2 } }
    expect(holdWords(slept, list('a', { ...over, items: [item(1, { state: 'missed' }), item(2, { state: 'missed' })] }), wordsAt('8:05'))).toContain('The Specs are still saved.')
    expect(holdWords(slept, list('a', { ...over, items: [begun(1, 'delivered'), item(2, { state: 'missed' })] }), wordsAt('8:05'))).toBe('The computer was asleep from 23:10 to 7:30.')
  })
})
describe('what a row says while it waits', () => {
  const label = (hold: Hold | null, isFull: boolean, lacks: Lack[] = []): string => itemSaid(item(1, { lacks }), list('a', { hold }), wordsAt('1:00'), isFull).label
  it('is that it waits for a place only when a place is what is missing', () => {
    expect(label(null, true)).toBe('Waiting for a place')
    expect(label({ code: 'slow' }, true)).toBe('Waiting for a place')
    expect([label(null, false), label({ code: 'spend' }, true), label({ code: 'sameCause' }, true), label(null, true, [lack('quota')])]).toEqual(['Waiting', 'Waiting', 'Waiting', 'Waiting'])
    expect(itemSaid(item(1), list('a', { moment: 'ahead' }), wordsAt('22:00')).label).toBe('Ready')
  })
})
describe('when one that has an hour starts', () => {
  it('is said while its hour is ahead, and once its list is at work, that it waits for its turn', () => {
    expect(startsWords(list('a', { moment: 'ahead' }), wordsAt('22:47'))).toBe('It starts by itself tonight at 23:30.')
    expect(startsWords(list('a'), wordsAt('1:00'))).toBe('It is waiting for its turn on the list that is running now.')
    // The evening to come, seen at the same moment.
    expect(startsWords(list('b', { moment: 'ahead', startsAt: '2026-12-26T21:00:00.000Z' }), wordsAt('1:00'))).toBe('It starts by itself today at 22:00.')
  })
})
describe('what is going to happen', () => {
  const night = { startsAt: Date.parse(at('23:30')), endsAt: Date.parse(at('7:00')), spendUsd: 20, keepFree: null, most: 2 }
  it('is told by its hour, and without it once it has gone by', () => {
    expect(toldWords({ count: 3, rows: 2, ...night }, wordsAt('22:31'))).toContain('Tonight at 23:30, 3 Specs start on this computer, 2 at once.')
    expect(toldWords({ count: 3, rows: 2, others: 4, ...night }, wordsAt('1:20'))).toBe('3 Specs start on this computer as soon as there is a place, 2 at once. That list already has 4 more, and they share its limits. From 7:00 on, nothing else starts; those already at work finish. If together they reach $20, they are paused until you raise the limit.')
    // A chain works on one Spec at a time.
    expect(toldWords({ count: 3, rows: 1, ...night }, wordsAt('22:31'))).toContain('3 Specs start on this computer, one at a time.')
    expect([doneWords(2, night.startsAt, wordsAt('22:31')), doneWords(2, night.startsAt, wordsAt('1:20'))]).toEqual(['2 Specs scheduled for tonight at 23:30.', '2 Specs launched. They start as soon as there is a place.'])
  })
  it('is named by the hour that is really used', () => {
    expect(headingOf(wordsAt('8:05').clock, Date.parse('2026-12-26T23:30:00+01:00'))).toBe('Tonight, 23:30')
    expect(headingOf(wordsAt('8:05').clock, Date.parse('2026-12-27T10:30:00+01:00'))).toBe('Tomorrow, 10:30')
    expect(headingOf(wordsAt('1:20').clock, night.startsAt)).toBe('Tonight')
  })
  it('counts what a list still has to do', () => {
    expect(stillIn(list('a', { items: [item(1), begun(2, 'working'), begun(3, 'delivered'), begun(4, 'stopped'), item(5, { state: 'missed' }), { ...begun(6, 'paused-hour' as SpecView['standing']), heldAt: at('7:00') }] }))).toBe(2)
  })
})
describe('what the page shows open', () => {
  const now = Date.parse(at('1:00')), late = list('late', { moment: 'over', startsAt: at('21:00'), endsAt: at('0:30'), hold: { code: 'hourPassed' }, items: [begun(1, 'working')] }), ended = list('ended', { moment: 'over', startsAt: at('22:00'), endsAt: at('0:45'), endedAt: at('0:40') })
  it('is everything that works, also past its hour limit', () => {
    const working = list('a')
    expect(pageGroups({ groups: [working, ended, late], byHand: [] }, now)).toMatchObject({ working: [late, working], last: null, earlier: [ended] })
    expect(pageGroups({ groups: [ended, late], byHand: [] }, now)).toMatchObject({ working: [late], last: ended, earlier: [] })
    // Alone, it is the last night, with its own hour.
    expect(pageGroups({ groups: [late, ended], byHand: [] }, now)).toMatchObject({ working: [], last: late, earlier: [ended] })
  })
  it('keeps what was launched by hand among what works until it is delivered', () => {
    expect([begun(1, 'working'), begun(1, 'delivering'), begun(1, 'paused-network'), begun(1, 'delivered'), begun(1, 'stopped')].map(isHandAtWork)).toEqual([true, true, true, false, false])
    const between = { ...begun(1, 'delivered'), specs: [spec(1, 'delivered'), spec(2)], chain: { id: 'K1', standing: 'working' as const, done: 1, spentUsd: 1 } }
    expect(isHandAtWork(between)).toBe(true)
  })
})
