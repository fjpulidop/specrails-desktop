// The provider takes the turn and says nothing, neither an answer nor an error, for three quarters of an hour. The engine
// cuts each turn after five minutes of silence, and six of those are enough for the Spec to stop as if its agent got nowhere.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a turn that says nothing more', () => {
  it('because the provider is silent for a while: the Spec goes on once it answers again', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.silent })
    await app.goesBy({ minutes: 45 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })

  it('because a command of the agent never ends: it is cut within the hour and the Spec goes on', async () => {
    app = await unattended()
    const id = app.rail('shop', { minutes: 240 })
    app.engine.answers = (_, count) => count === 1 ? { kind: 'fails', ...WORDS.hungCommand } : { kind: 'works', minutes: 20, delivers: true }
    await app.goesBy({ hours: 2 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })
})
