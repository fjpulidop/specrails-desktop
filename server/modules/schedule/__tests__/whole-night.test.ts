import { describe, expect, it } from 'vitest'
import { at, settle, world } from '../__fixtures__/world'

describe('a whole night', () => {
  it('begins what was left at its hour, two at once and in the order of the person, and by the morning it is told', async () => {
    const w = world({ now: at('22:31') })
    for (const id of [41, 43, 47, 53, 60]) w.has(id, { minutes: 90 })
    await w.leave([41, 43, 47, 53, 60], { spendUsd: 20 })
    await settle()
    expect(w.group()).toMatchObject({ moment: 'ahead', counts: { ready: 5, needsYou: 0 }, hold: null })

    await w.until(at('23:29'), 1)
    expect(w.starts).toEqual([])
    await w.until(at('23:32'), 1)
    expect(w.starts.map(({ spec }) => spec)).toEqual(['shop/41', 'shop/43'])
    expect(w.group()).toMatchObject({ moment: 'working', counts: { working: 2, waiting: 3 } })

    await w.until(at('7:00'))
    expect(w.starts.map(({ spec }) => spec)).toEqual(['shop/41', 'shop/43', 'shop/47', 'shop/53', 'shop/60'])
    expect(w.group()).toMatchObject({ moment: 'over', counts: { delivered: 5, missed: 0, stopped: 0 }, spentUsd: expect.closeTo(10) })
    expect(w.schedule.view().tell).toMatchObject([{ kind: 'night', night: '2026-12-26', counts: { delivered: 5 } }])
  })
})
