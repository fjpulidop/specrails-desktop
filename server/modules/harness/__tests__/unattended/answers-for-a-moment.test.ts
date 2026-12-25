// On a bad day of the service a turn begins well and breaks minutes later. Its first words looked like an answer, so all began
// again at once, each time, and each wrote its lines; and a turn that had lived for a while began the count of tries anew.
import { unattended, WORDS, type Turn, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

interface Speaker { live: Map<string, { turnId: string }>; emit(sessionId: string, events: unknown[]): void }
/** The agent says something in the turn that is running. */
function speaks({ spec, conversationId }: Turn): void {
  const engine = app.engine as unknown as Speaker, sessionId = [...engine.live.keys()].find(id => id.startsWith(`flow:spec-${spec}:${conversationId}:`))
  if (sessionId) engine.emit(sessionId, [{ type: 'turn.output', turnId: engine.live.get(sessionId)!.turnId, channel: 'text', delta: 'On it. ' }])
}

describe('the service answers the first words of each turn and refuses the rest', () => {
  it.each([1, 4])('one tries now and then, and all go on when it is back (turns of %i minutes)', { timeout: 60_000 }, async minutes => {
    app = await unattended({ places: 3, everyMs: 30_000 })
    const ids = Array.from({ length: 4 }, () => app.rail('shop', { minutes: 240 }))
    let isBack = false
    app.engine.answers = turn => {
      if (isBack) return { kind: 'works', minutes: 20, delivers: true }
      setTimeout(() => speaks(turn), 5_000)
      return { kind: 'fails', ...WORDS.overloaded, minutes }
    }
    await app.goesBy({ hours: 10 })
    expect(Math.max(...ids.map(id => app.log(id).length))).toBeLessThan(12)
    isBack = true
    await app.goesBy({ hours: 2 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'delivered'))
  })
})

describe('every turn dies after some minutes of work', () => {
  it.each([7, 5.5])('they are spaced like any other failure (turns of %s minutes)', async minutes => {
    app = await unattended({ places: 1 })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded, minutes })
    await app.goesBy({ hours: 8 })
    expect(app.turnsOf(id).length).toBeLessThan(25)
    expect(app.record(id).stop?.reason).toBeUndefined()
  })
})
