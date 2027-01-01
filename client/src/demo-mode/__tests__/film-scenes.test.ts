import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAgentConversation, sendAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi } from '../../features/specs/lib/spec-record-api'
import type { LocalTicket } from '../../types'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = DEMO_PROJECT.id
const until = async (reached: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 400; tries++) { if (await reached()) return; await new Promise(resolve => { setTimeout(resolve, 5) }) }
  throw new Error('It never got there')
}
const open = (id: string) => { const scene = sceneFor(id, 'en'); demoServer.open(scene, { pace: 0 }); return scene }
const call = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
  (await (await window.fetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json()) as T

/** The scenes the films of the web start from, through the app's own clients. */
describe('the scenes of the films', () => {
  beforeEach(() => { installDemoFetchInterceptor() })
  afterEach(() => { missionWorld.reset(); window.fetch = original })

  it.each(['idea', 'day'])('%s: whatever is said first becomes an Intent, and the mission gets its name', async id => {
    const mission = open(id).opens!
    expect(await specApi.ofConversation(project, mission)).toBeNull()
    await sendAgentMessage(mission, 'Support copies the customers by hand.')
    await until(() => !missionWorld.busy(mission))
    // Read before it is presented: the only thing left is the person's yes.
    expect(await specApi.ofConversation(project, mission)).toMatchObject({ state: 'intent', summary: { criteria: { total: 3, accepted: 0 }, intent: { stage: 'ready', asks: 1 } } })
    expect((await getAgentConversation(mission)).conversation.title).toBe('Export customers to CSV')
    // Said again, it is an answer: there is one Intent.
    await sendAgentMessage(mission, 'Something else.')
    await until(() => !missionWorld.busy(mission))
    expect((await call<{ records: unknown[] }>('GET', `/api/projects/${project}/spec-records`)).records).toHaveLength(1)
  })

  it('deliver: a conflict with the main branch is resolved, delivered again and merged', async () => {
    const [{ id }] = open('deliver').records as [{ id: number }]
    await specApi.deliver(project, id)
    await until(async () => (await specApi.mergeState(project, id)).state !== 'checking')
    await call('POST', `/api/projects/${project}/tickets/${id}/build/resolve`)
    await until(async () => (await specApi.mergeState(project, id)).state === 'ready')
    expect(await specApi.merge(project, id)).toMatchObject({ closed: [id], merge: { state: 'merged' } })
  })

  it('launch: loose Specs, that the person joins in a chain', async () => {
    open('launch')
    expect(await specApi.chains(project)).toEqual([])
    const { chain } = await call<{ chain: { id: string } }>('POST', `/api/projects/${project}/spec-chains`, { name: 'Order notices', specs: [51, 52, 53] })
    expect(await specApi.chains(project)).toMatchObject([{ id: chain.id, name: 'Order notices', total: 3 }])
    await specApi.launchChain(project, chain.id, {})
    await until(async () => (await specApi.chains(project))[0]!.state === 'done')
  })
})
