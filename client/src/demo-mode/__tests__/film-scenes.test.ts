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

  it('plugins: connected to Jira, its issues become cards that follow their Specs', async () => {
    open('plugins')
    const jira = `/api/projects/${project}/jira`
    const cards = async () => (await call<{ tickets: LocalTicket[] }>('GET', `/api/projects/${project}/tickets`)).tickets.filter(card => card.source === 'jira')
    expect(await call('GET', `${jira}/connection`)).toEqual({ connected: false })
    expect(await call('POST', `${jira}/test`)).toMatchObject({ ok: true, displayName: 'Ana Vega' })
    expect(await call('POST', `${jira}/discover-projects`, { query: 'shop' })).toMatchObject({ projects: [{ key: 'SHOP' }] })
    const { statuses } = await call<{ statuses: Array<{ name: string }> }>('POST', `${jira}/discover-statuses`, {})
    expect(statuses).toHaveLength(4)
    expect(await cards()).toEqual([])
    await call('POST', `${jira}/connect`, { baseUrl: 'https://acme.atlassian.net/', jiraProjectKey: 'SHOP' })
    await call('POST', `${jira}/sync`)
    await until(async () => (await cards()).length === 3)
    const first = (await cards()).find(card => card.jira_key === 'SHOP-214')!
    expect(first).toMatchObject({ jira_url: 'https://acme.atlassian.net/browse/SHOP-214', jira_status: statuses[0]!.name, jira_epic_key: 'SHOP-180' })
    // An issue is only an Intent: its person says what has to be true at the end before it is built.
    await specApi.editIntent(project, first.id, { outcome: 'The order says where it is.', criteria: [{ text: 'The order shows its status.', kind: 'checkable' }] })
    await specApi.agree(project, first.id, { then: 'alone', seen: (await specApi.standing(project, first.id)).summary.intent!.version })
    await until(async () => (await specApi.standing(project, first.id)).record.state === 'delivered')
    await until(async () => (await cards()).find(card => card.id === first.id)!.jira_status === statuses[2]!.name)
    expect(await call('GET', `${jira}/specs/${first.id}/details`)).toMatchObject({ development: { pullRequests: [{ status: 'OPEN' }] } })
    await call('DELETE', `${jira}/connection`)
    expect(await call('GET', `${jira}/connection`)).toEqual({ connected: false })
  })

  it('plugins: each one is installed and turned on where it belongs', async () => {
    open('plugins')
    const of = async () => (await call<{ plugins: Array<{ name: string; status: string }> }>('GET', `/api/projects/${project}/plugins`)).plugins
    expect(await of()).toMatchObject([{ name: 'serena', status: 'not-installed' }])
    expect(await call('GET', `/api/projects/${project}/plugins/serena/preview-install`)).toMatchObject({ files: [{ path: '.mcp.json' }, { path: '.serena/project.yml' }] })
    await call('POST', `/api/projects/${project}/plugins/serena/install`)
    expect(await of()).toMatchObject([{ name: 'serena', status: 'installed' }])
    // A new visit starts with nothing installed.
    open('plugins')
    expect(await of()).toMatchObject([{ name: 'serena', status: 'not-installed' }])
  })
})
