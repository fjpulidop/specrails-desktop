import { beforeEach, describe, expect, it } from 'vitest'
import { countCards, findAnchor, FRESH_TOURS, nextStep, placeCard, readTours, TOURS, TOURS_KEY, writeTours } from '../lib/tour-model'
import onboarding from '../../../locales/en/onboarding.json'

beforeEach(() => { localStorage.clear(); document.body.innerHTML = '' })

describe('tours', () => {
  it('has copy for every step of both modes, and no step in both', () => {
    for (const id of ['mission', 'board'] as const) {
      expect(Object.keys(onboarding.tour[id])).toEqual(TOURS[id].map((step) => step.id))
    }
    const mission = new Set(TOURS.mission.map((step) => step.id))
    expect(TOURS.board.filter((step) => mission.has(step.id))).toEqual([])
  })

  it('skips steps whose target is not on screen, both ways', () => {
    const onScreen = (step: { id: string }) => step.id === 'modes'
    // The differentiators stop stands in the centre (no target): it is always offered.
    const beyond = TOURS.mission.findIndex((step) => step.id === 'beyond')
    expect(beyond).toBe(1)
    expect(nextStep('mission', 0, 1, onScreen)).toBe(beyond)
    expect(nextStep('mission', beyond, 1, onScreen)).toBe(TOURS.mission.length - 1)
    expect(nextStep('mission', TOURS.mission.length - 1, -1, onScreen)).toBe(beyond)
    expect(nextStep('mission', TOURS.mission.length - 1, 1, onScreen)).toBeNull()
  })

  it('counts the cards that the person sees, so that the last one is the last', () => {
    const last = TOURS.mission.length - 1
    expect(countCards('mission', last, () => true)).toEqual({ current: last + 1, total: last + 1 })
    // The switch of the two modes, its last stop, is not there until there is a Spec: the one before it ends the tour.
    const noSwitch = (step: { id: string }) => step.id !== TOURS.mission[last].id
    expect(nextStep('mission', last - 1, 1, noSwitch)).toBeNull()
    expect(countCards('mission', last - 1, noSwitch)).toEqual({ current: last, total: last })
    expect(countCards('mission', 0, noSwitch)).toEqual({ current: 1, total: last })
  })

  it('frames the first anchor on screen, or every match of a row', () => {
    const place = (id: string, left: number) => {
      const el = document.createElement('div')
      el.className = id
      el.getBoundingClientRect = () => ({ top: 10, left, width: 20, height: 20 } as DOMRect)
      document.body.append(el)
    }
    place('a', 100)
    place('a', 200)
    expect(findAnchor({ id: 'x', anchors: ['.missing', '.a'] })).toEqual({ top: 10, left: 100, width: 20, height: 20 })
    expect(findAnchor({ id: 'x', anchors: ['.a'], union: true })).toEqual({ top: 10, left: 100, width: 120, height: 20 })
    expect(findAnchor({ id: 'x', anchors: ['.missing'] })).toBeNull()
  })

  it('frames only the part of a long list that shows', () => {
    document.body.innerHTML = '<div style="overflow-y: auto"><ul></ul></div>'
    const at = (selector: string, rect: object) => { document.querySelector(selector)!.getBoundingClientRect = () => rect as DOMRect }
    at('div', { top: 50, left: 0, width: 100, height: 200 })
    at('ul', { top: 50, left: 0, width: 100, height: 900 })
    expect(findAnchor({ id: 'x', anchors: ['ul'] })).toEqual({ top: 50, left: 0, width: 100, height: 200 })
  })
})

describe('placeCard', () => {
  const view = { width: 1200, height: 800 }
  const card = { width: 300, height: 200 }

  it('stands in the centre without a target', () => {
    expect(placeCard(null, card, view)).toEqual({ top: 300, left: 450 })
  })

  it.each([
    ['below a title bar tool', { top: 6, left: 1100, width: 80, height: 24 }],
    ['beside a full-height sidebar', { top: 0, left: 0, width: 300, height: 800 }],
    ['beside a right panel', { top: 0, left: 900, width: 300, height: 800 }],
    ['above the status bar', { top: 764, left: 1000, width: 190, height: 36 }],
  ])('never covers its target: %s', (_label, target) => {
    const at = placeCard(target, card, view)
    const apart = at.left >= target.left + target.width || at.left + card.width <= target.left
      || at.top >= target.top + target.height || at.top + card.height <= target.top
    expect(apart).toBe(true)
  })

  it('stays on screen even when the target fills it', () => {
    const at = placeCard({ top: 0, left: 0, width: 1200, height: 800 }, card, view)
    expect(at.left + card.width).toBeLessThanOrEqual(view.width)
    expect(at.top + card.height).toBeLessThanOrEqual(view.height)
  })
})

describe('progress', () => {
  it('round-trips, and survives rubbish', () => {
    expect(readTours()).toEqual(FRESH_TOURS)
    writeTours({ mission: { step: 2, done: false }, board: { step: 0, done: true } })
    expect(readTours()).toEqual({ mission: { step: 2, done: false }, board: { step: 0, done: true } })
    localStorage.setItem(TOURS_KEY, '{"mission":{"step":99},"board":7}')
    expect(readTours()).toEqual({ mission: { step: TOURS.mission.length - 1, done: false }, board: { step: 0, done: false } })
    localStorage.setItem(TOURS_KEY, '{nope')
    expect(readTours()).toEqual(FRESH_TOURS)
  })

  it('does not tour someone who already saw the old wizard', () => {
    localStorage.setItem('specrails-desktop:onboarding-dismissed', 'true')
    expect(readTours().mission.done && readTours().board.done).toBe(true)
  })
})
