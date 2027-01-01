// The provider answers with errors for half an hour. In two minutes the Spec has used the turns it may spend without
// changing anything, and stops.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the service of the provider is down for half an hour', () => {
  it('waits for it and goes on by itself', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded })
    await app.goesBy({ minutes: 30 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['delivered', undefined])
  })
})
