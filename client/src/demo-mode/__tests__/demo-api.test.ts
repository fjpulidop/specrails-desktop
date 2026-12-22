import { afterEach, describe, expect, it } from 'vitest'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { sceneFor } from '../world/scenes'
import { listAgentConversations } from '../../features/missions/lib/agent-api'

const original = window.fetch

describe('the demo answers what the app asks at start', () => {
  afterEach(() => { window.fetch = original })

  it('serves the mission list at the path the app reads (a missing list left the demo blank)', async () => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('rails', 'en'), { pace: 0 })
    expect((await listAgentConversations()).length).toBeGreaterThan(0)
    const body = await (await window.fetch('/api/agent/conversations?archiveScope=active')).json()
    expect(Array.isArray(body.conversations)).toBe(true)
  })
})
