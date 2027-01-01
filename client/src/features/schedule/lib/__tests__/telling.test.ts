import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import i18n from '../../../../lib/i18n'
import type { Words } from '../said'
import { isTooLate, tellingEvent, tellingWords } from '../telling'
import type { Counts, Telling } from '../view'
import { withOne } from '../words'

const FROM = '2026-12-25T22:30:00.000Z', TO = '2026-12-26T06:00:00.000Z'
const wordsAt = (now: string): Words => {
  const s = withOne(i18n.getFixedT('en', 'schedule') as TFunction<'schedule'>)
  return { s, p: i18n.getFixedT('en', 'specPanel') as Words['p'], inbox: i18n.getFixedT('en', 'inbox') as Words['inbox'], language: 'en', clock: { s, language: 'en', tag: 'en-GB', timeZone: 'Europe/Madrid', now: Date.parse(now) } }
}
const counts = (more: Partial<Counts> = {}): Counts => ({ needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0, ...more })
const night = (more: Partial<Extract<Telling, { kind: 'night' }>> = {}): Telling => ({ id: 'night:1', kind: 'night', night: '2026-12-26', from: FROM, to: TO, counts: counts({ delivered: 4, stopped: 1, missed: 1 }), byHand: counts(), first: null, gap: null, ...more })
const missing: Telling = { id: 'missing:1', kind: 'missing', groupId: 'g', startsAt: FROM, timeZone: 'Europe/Madrid', count: 2, first: { projectId: 'p', spec: 7, title: 'Export orders', lack: { code: 'signin', detail: 'Claude', person: true, since: FROM } } }
const said = (telling: Telling, now = TO) => tellingWords(telling, wordsAt(now))

describe('the two notices of what is scheduled', () => {
  it('says before its hour how many need the person, and for what the first one does', () => {
    const { title, body } = said(missing, '2026-12-25T22:00:00.000Z')
    expect(title).toMatch(/^2 Specs need you before /); expect(body).toMatch(/^Export orders: .*Claude/)
  })
  it('says in the morning how it went, and leaves out what there is none of', () => {
    expect(said(night())).toEqual({ title: 'Last night: 4 delivered, 1 stopped, 1 did not start', body: 'Open Scheduled to see each one.' })
    expect(said(night({ counts: counts({ delivered: 1, working: 1, paused: 1 }) })).title).toBe('Last night: 1 delivered, 2 still working')
  })
  it('names the first one that stopped', () => {
    expect(said(night({ first: { projectId: 'p', spec: 7, title: 'Export orders', stop: { rule: 'machine', reason: 'x', at: TO } as never } })).body).toMatch(/^“Export orders” stopped\. /)
  })
  it('says that the computer was asleep, or closed, when nothing was done for that', () => {
    const gap = { from: '2026-12-25T22:10:00.000Z', to: '2026-12-26T06:30:00.000Z' }, missed = counts({ missed: 2 })
    expect(said(night({ counts: missed, gap })).body).toMatch(/asleep/)
    expect(said(night({ counts: missed, gap: { ...gap, closed: true } })).body).toMatch(/closed/)
    expect(said(night({ gap })).body).toBe('Open Scheduled to see each one.')
  })
  it('tells apart what the person launched by hand, and alone when there is nothing else', () => {
    const byHand = counts({ delivered: 2 })
    expect(said(night({ byHand })).body).toMatch(/2 delivered\.$/)
    expect(said(night({ byHand, counts: counts() })).title).toMatch(/2 delivered$/)
  })
})

describe('when they are told', () => {
  it('is not once the hour has passed, nor a day after the night', () => {
    const at = (time: string): number => Date.parse(time)
    expect([isTooLate(missing, at('2026-12-25T22:29:00Z')), isTooLate(missing, at('2026-12-25T22:31:00Z')), isTooLate(night(), at('2026-12-26T20:00:00Z')), isTooLate(night(), at('2026-12-27T06:01:00Z'))]).toEqual([false, true, false, true])
  })
  it('stays on the screen at its hour, and not for whoever comes back later to the app', () => {
    const event = (telling: Telling, now: string) => tellingEvent(telling, wordsAt(now), () => {})
    expect(event(night(), TO)).toMatchObject({ key: 'schedule:night:1', category: 'schedule', projectId: null, persistent: true })
    expect(event(night(), '2026-12-26T06:10:00.000Z')).not.toHaveProperty('persistent')
    expect(event(missing, '2026-12-25T22:00:00.000Z')).toHaveProperty('persistent', true)
  })
})
