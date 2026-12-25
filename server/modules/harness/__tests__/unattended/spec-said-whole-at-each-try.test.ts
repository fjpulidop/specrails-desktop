// Until a Spec is answered once, each try says it whole again, and the session of its engine keeps what was said to it: after a
// night of tries its agent began with the same Spec a hundred times in front, and all of it was paid.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a Spec that was never answered', () => {
  it('is not said again and again in one session', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 1, everyMs: 60_000 })
    app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ hours: 12 })
    const wholes = [...app.engine.journals.values()].map(session => session.filter(({ event }) => event.type === 'input.accepted' && (event as { text: string }).text.includes('# The Spec you are building')).length)
    expect(Math.max(...wholes)).toBeLessThanOrEqual(2)
  })
})
