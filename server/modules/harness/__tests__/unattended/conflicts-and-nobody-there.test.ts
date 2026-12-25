// The pull requests of what was delivered stop merging, because another one went in first, or their checks fail all at once.
// Each agent is told, once, when it can work, and only a few of them at a time.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('what was delivered no longer merges', () => {
  it.each(['signedOut', 'overloaded', 'unreachable'] as const)('while its engine is away: its agent is told when it is back (%s)', { timeout: 60_000 }, async words => {
    app = await unattended({ places: 2 })
    const id = app.rail()
    let isAway = false, isSolved = false, isMerged = false
    app.told.ci = () => isMerged && !isSolved ? { state: 'conflict', head: 'first', detail: 'main moved' } : { state: 'passing', head: isSolved ? 'second' : 'first' }
    app.engine.answers = () => {
      if (isAway) return { kind: 'fails', ...WORDS[words] }
      if (app.record(id).state !== 'delivered') return { kind: 'works', minutes: 20, delivers: true }
      isSolved = true
      return { kind: 'works', minutes: 10 }
    }
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
    isAway = true; isMerged = true
    await app.goesBy({ hours: 1 })
    isAway = false
    await app.goesBy({ hours: 2 })
    expect(isSolved).toBe(true)
  })

  it.each([2, 9])('is told once to its agent, that puts it right in %i minutes: before or after the next look at the merges', async minutes => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    let isSolved = false
    app.told.ci = () => isSolved ? { state: 'passing', head: 'second' } : { state: 'conflict', head: 'first', detail: 'main moved' }
    app.engine.answers = () => {
      // Not at the very minute of a look at the merges, which is each five.
      if (app.record(id).state !== 'delivered') return { kind: 'works', minutes: 22, delivers: true }
      setTimeout(() => { isSolved = true }, (minutes - 0.5) * 60_000)
      return { kind: 'works', minutes }
    }
    await app.goesBy({ hours: 2 })
    expect([app.turnsOf(id).filter(turn => turn.text.includes('no longer merges')).length, isSolved]).toEqual([1, true])
  })

  it('with the daily limit used up: nobody is told until it is another day', async () => {
    app = await unattended({ places: 2 })
    const id = app.rail()
    let isMerged = false, isSpent = false
    app.told.limitSpent = () => isSpent ? 'The daily limit of the project is used up.' : null
    app.told.ci = () => ({ state: isMerged ? 'conflict' : 'passing', head: 'first' })
    await app.goesBy({ hours: 1 })
    isMerged = true; isSpent = true
    await app.goesBy({ hours: 1 })
    expect(app.turnsOf(id)).toHaveLength(1)
  })
})

describe('eight delivered Specs have something to put right at once, with two places', () => {
  it.each(['conflict', 'failing'] as const)('no more than one over the places work (%s)', { timeout: 60_000 }, async state => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    Array.from({ length: 8 }, () => app.rail())
    const solved = new Set<number>()
    let isBroken = false
    app.told.ci = record => solved.has(record.id) ? { state: 'passing', head: 'second' } : { state: isBroken ? state : state === 'conflict' ? 'passing' : 'pending', head: 'first', detail: 'main moved' }
    app.engine.answers = turn => {
      if (app.turnsOf(turn.spec).length === 1) return { kind: 'works', minutes: 10, delivers: true }
      setTimeout(() => { solved.add(turn.spec) }, 14 * 60_000)
      return { kind: 'works', minutes: 15 }
    }
    await app.goesBy({ hours: 1 })
    expect(app.engine.peak).toBe(2)
    isBroken = true
    await app.goesBy({ hours: 2 })
    expect([app.engine.peak, solved.size]).toEqual([3, 8])
  })
})
