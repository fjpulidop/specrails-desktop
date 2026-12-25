// The provider says that the limit is reached and not when it comes back: nothing holds the rail, every turn is refused,
// and the Spec stops saying that nothing was changing.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the usage limit does not say when it comes back', () => {
  it('waits, tries now and then, and goes on by itself', async () => {
    app = await unattended()
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitWithoutHour })
    await app.goesBy({ minutes: 10 })
    expect([app.standing(id), app.record(id).stop?.reason]).toEqual(['paused-quota', undefined])
    await app.goesBy({ hours: 3 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 2 })
    expect(app.standing(id)).toBe('delivered')
  })
})
