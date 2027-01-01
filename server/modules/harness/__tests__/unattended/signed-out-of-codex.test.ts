// The session of Codex expires. It says so with words of its own, and nothing recognised them.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the session of Codex expired', () => {
  it.each([1, 3])('%i Specs wait for it, and the person is asked to sign in', async howMany => {
    app = await unattended({ places: 1 })
    const ids = Array.from({ length: howMany }, () => app.rail('shop', { provider: 'codex' }))
    let isSignedIn = false
    app.engine.answers = () => isSignedIn ? { kind: 'works', minutes: 20, delivers: true } : { kind: 'fails', text: 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.' }
    await app.goesBy({ hours: 2 })
    expect(app.inbox().map(({ kind, engine }) => [kind, engine])).toEqual([['engine', { of: 'codex', why: 'signin' }]])
    isSignedIn = true
    await app.goesBy({ hours: 2 })
    expect(ids.map(id => app.standing(id))).toEqual(ids.map(() => 'delivered'))
  })
})
