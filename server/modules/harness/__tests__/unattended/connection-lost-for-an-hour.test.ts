// The router restarts itself, the line is down for an hour, and what was being built is found stopped hours later.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { setDesktopSetting } from '../../../../desktop-db'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the connection is lost for longer than half an hour', () => {
  it('goes on by itself when it comes back', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ hours: 1, minutes: 5 })
    app.network = 'up'
    await app.goesBy({ hours: 1 })
    expect([app.standing(id), app.manager.networkWait(app.record(id).conversationId!)?.mode]).toEqual(['delivered', undefined])
  })

  it('also when the app was closed and opened while it waited', async () => {
    app = await unattended()
    const id = app.rail()
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 40 })
    await app.closesApp()
    await app.opensApp()
    await app.goesBy({ minutes: 20 })
    app.network = 'up'
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })

  it('goes on with what an earlier version left waiting for the person', async () => {
    app = await unattended({ everyMs: 60_000 })
    const id = app.rail(), { conversationId } = app.record(id), since = new Date(Date.now() - 3 * 60 * 60_000).toISOString()
    await app.goesBy({ minutes: 5 })
    await app.closesApp()
    setDesktopSetting(app.db, `mission_network_wait:${conversationId}`, JSON.stringify({ key: 'network:one', since, deadline: since, provider: 'claude', reason: WORDS.unreachable.text, mode: 'manual', paused: false, probes: 9, nextProbeAt: null, resumes: 1, message: null }))
    await app.opensApp()
    await app.goesBy({ hours: 1 })
    expect(app.standing(id)).toBe('delivered')
  })
})
