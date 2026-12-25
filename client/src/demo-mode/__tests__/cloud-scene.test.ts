import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RAIL_TEXTS } from '../../../../server/modules/harness/domain/supervisor'
import type { SpendingResponse } from '../../features/analytics/types/spending'
import { cloudApi, CloudError } from '../../features/cloud-profiles/lib/cloud-api'
import { cloudStore } from '../../features/cloud-profiles/lib/cloud-store'
import type { CloudView, OrderRequest, OrderView } from '../../features/cloud-profiles/lib/types'
import { getAgentConversation, listAgentConversations, sendAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi } from '../../features/specs/lib/spec-record-api'
import type { DesktopAnalyticsResponse } from '../../types'
import { installDemoFetchInterceptor } from '../demo-api'
import { cloudWorld } from '../world/cloud-world'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor, sceneIds } from '../world/scenes'
import { cloudSceneText } from '../world/scenes/cloud-text'
import { companionSceneText } from '../world/scenes/companion-text'

const original = window.fetch
const project = DEMO_PROJECT.id, LAPTOP = 'laptop', PHONE = 'phone', DOCS = 'demo-project-002'
/** Built alone on the other computer, and the one whose agent waits there for the person. */
const ALONE = 55, ASKING = 56, MISSION = `demo-mission-${ASKING}`
const own = cloudSceneText('es'), { laptop: LAPTOP_NAME } = own

const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
/** What is asked, while the time that it takes goes by. */
async function after<Answer>(ms: number, act: Promise<Answer>): Promise<Answer> {
  const end = act.then(value => ({ value }), (error: unknown) => ({ error }))
  await wait(ms)
  const reached = await end
  if ('error' in reached) throw reached.error
  return reached.value
}
const refusal = (ms: number, act: Promise<unknown>): Promise<unknown> => after(ms, act).then(() => 'not refused', (error: unknown) => error)
const read = async <Answer>(path: string, method = 'GET'): Promise<Answer> => (await fetch(path, { method })).json() as Promise<Answer>
const cloud = async (): Promise<CloudView> => (await read<{ cloud: CloudView }>('/api/cloud')).cloud
const recordOf = async (id: number) => (await specApi.standing(project, id)).record
const spending = (more = ''): Promise<SpendingResponse> => read(`/api/projects/${project}/spending?period=30d${more}`)
/** What each computer has, as this one is told it. */
const built = async () => (await cloud()).builds.map(({ item, computer, progress }) => [Object.values(item)[0], computer.name, progress?.step?.number])
/** Asked of the other computer, until it says how it went. */
async function order(kind: OrderRequest['kind'], item: string, more: Partial<OrderRequest> = {}): Promise<OrderView> {
  const { order: { id, state } } = await after(500, cloudApi.sendOrder({ to: LAPTOP, projectId: project, kind, item, ...more }))
  expect(state).toBe('waiting')
  await wait(5_000)
  return (await cloudApi.order(id)).order
}

describe('the Cloud scene', () => {
  let heard: Array<Record<string, unknown>> = []
  let stop = (): void => undefined
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-10T09:00:00Z') })
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('cloud', 'es'))
    heard = []
    stop = onBroadcast(message => { heard.push(message) })
  })
  afterEach(() => { stop(); demoServer.open(sceneFor('intent', 'es')); missionWorld.reset(); cloudStore.reset(); vi.useRealTimers(); window.fetch = original })

  it('opens on one of the two computers of a person, who sees what the other one is building and since when it is known', async () => {
    const { computers, projects, profiles, builds, ...view } = await cloud()
    expect(view).toMatchObject({ enabled: true, session: 'in', active: 'shop', orders: { from: [PHONE], sent: [] }, conflicts: [], untrusted: [] })
    expect(computers.map(({ name, here, phone }) => [name, here, !!phone])).toEqual([[own.office, true, false], [LAPTOP_NAME, false, false], [own.phone, false, true]])
    expect(profiles).toMatchObject([{ name: own.profile, sync: { state: 'synced', pending: 0 } }])
    expect(projects).toMatchObject([{ projectId: project, name: 'my-saas-app', profileId: 'shop' }])
    expect(builds.map(({ computer }) => computer.lastSeenAt)).toEqual(['2026-12-10T09:00:00.000Z', '2026-12-10T09:00:00.000Z'])
    expect(await built()).toEqual([[ALONE, LAPTOP_NAME, 2], [ASKING, LAPTOP_NAME, 2]])
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toMatchObject({ computerId: LAPTOP, name: LAPTOP_NAME })
  })

  it('builds the Spec that was left alone in a mission of its own, apart from the one where it was defined with the person', async () => {
    const asked = async (id: string) => (await getAgentConversation(id)).messages.filter(({ role }) => role === 'user')
    const { title, conversationId } = await recordOf(ALONE), missions = await listAgentConversations()
    expect(conversationId).toBe(`demo-mission-${ALONE}`)
    expect(missions.find(({ id }) => id === conversationId)).toMatchObject({ title, elsewhere: { computerId: LAPTOP } })
    expect((await asked(conversationId!)).map(({ content }) => content)).toEqual([RAIL_TEXTS.start])
    const defined = missions.find(mission => mission.title === companionSceneText('es').asked)!
    expect(defined.elsewhere).toMatchObject({ computerId: LAPTOP, name: LAPTOP_NAME })
    expect((await asked(defined.id)).map(({ content, by_order: from }) => [content, from])).toEqual([[defined.title, undefined], [own.price, PHONE]])
  })

  it('moves on by itself what the other computer builds alone, up to its pull request, while the other one waits for the person', async () => {
    const said = async (id: number): Promise<number> => (await getAgentConversation(`demo-mission-${id}`)).messages.length
    const [alone, asking] = [await said(ALONE), await said(ASKING)]
    await wait(30_000)
    expect(await built()).toEqual([[ALONE, LAPTOP_NAME, 3], [ASKING, LAPTOP_NAME, 2]])
    expect(await said(ALONE)).toBeGreaterThan(alone)
    // It is told as what comes from another computer, never as what an agent does here.
    const news = new Set(heard.map(({ type }) => String(type)))
    expect(news).toContain('desktop.cloud')
    expect([...news].filter(type => type.startsWith('agent_'))).toEqual(['agent_conversation_changed'])
    await wait(90_000)
    expect(await recordOf(ALONE)).toMatchObject({ state: 'delivered', delivery: { prUrl: expect.stringMatching(/\/pull\/136$/) } })
    expect((await recordOf(ASKING)).state).toBe('building')
    expect(await said(ASKING)).toBe(asking)
  })

  it('has the other computers there at any hour that a film moves it to', async () => {
    await wait(120_000)
    vi.setSystemTime(Date.now() + 25 * 60_000)
    heard = []
    await wait(1_000)
    expect(Date.now() - Date.parse((await cloud()).computers[1]!.lastSeenAt)).toBeLessThanOrEqual(1_000)
    expect(heard.map(({ type }) => type)).toEqual(expect.arrayContaining(['desktop.cloud', 'spec_record_updated']))
  })

  it('lets nothing of the other computer be changed from here, and what is of this one can be', async () => {
    expect(await refusal(0, specApi.stop(project, ALONE))).toMatchObject({ code: 'built-elsewhere', status: 409, details: [LAPTOP_NAME] })
    expect(await refusal(0, sendAgentMessage(MISSION, 'Hola'))).toMatchObject({ code: 'mission-elsewhere' })
    const remove = async (id: number): Promise<number> => (await fetch(`/api/projects/${project}/tickets/${id}`, { method: 'DELETE' })).status
    const board = async (): Promise<number[]> => (await read<{ tickets: Array<{ id: number }> }>(`/api/projects/${project}/tickets`)).tickets.map(({ id }) => id)
    expect([await remove(ALONE), await remove(54)]).toEqual([409, 200])
    expect(await board()).toContain(ALONE)
    expect(await board()).not.toContain(54)
    expect((await specApi.summaries(project)).map(({ id }) => id)).not.toContain(54)
    expect((await read<{ items: Array<{ ticket: { id: number } }> }>(`/api/projects/${project}/tickets/trash`)).items.map(({ ticket }) => ticket.id)).toEqual([54])
    await read(`/api/projects/${project}/tickets/54/restore`, 'POST')
    expect(await board()).toContain(54)
  })

  it('goes on here with a mission of the other computer, once the person knows what comes with it', async () => {
    const { comes } = await cloudApi.comesWithMission(MISSION), { title } = await recordOf(ASKING)
    expect(comes).toEqual([{ spec: ASKING, title }])
    expect(await refusal(1_000, cloudApi.continueMission(MISSION, []))).toMatchObject({ code: 'more_comes', details: [LAPTOP_NAME], comes })
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toBeDefined()
    await after(1_000, cloudApi.continueMission(MISSION, comes))
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toBeUndefined()
    expect(await recordOf(ASKING)).toMatchObject({ state: 'stopped', stop: { reason: expect.stringContaining(LAPTOP_NAME) } })
    expect((await built()).map(([id]) => id)).toEqual([ALONE])

    // Its agent takes it up where it was. Nobody had answered it, so it says what it takes.
    await specApi.start(project, ASKING, 'live', MISSION)
    await wait(40_000)
    expect((await getAgentConversation(MISSION)).messages.map(({ content }) => content).join('\n')).toContain(own.returns.unsaid.says)
    await after(3_000, specApi.deliver(project, ASKING))
    expect(await recordOf(ASKING)).toMatchObject({ state: 'delivered', proofs: [{ criterionId: 'C1' }, { criterionId: 'C2' }] })
  })

  it('answers from here what its agent asks there, which goes on, and has it delivered there', async () => {
    const item = `mission/${MISSION}`, { asks: [ask] } = await cloudApi.missionAsks(MISSION), { card, options, seen } = ask!
    expect(options).toEqual(own.returns.options)
    expect(await order('mission.card', item, { card, answer: 1, seen: 'something else' })).toMatchObject({ state: 'refused', code: 'changed' })
    expect(await order('mission.card', item, { card, answer: 1, seen })).toMatchObject({ state: 'done', computer: { name: LAPTOP_NAME } })
    expect((await getAgentConversation(MISSION)).messages).toContainEqual(expect.objectContaining({ role: 'user', content: options[1], by_order: 'office' }))
    expect((await recordOf(ASKING)).decisions).toMatchObject([{ text: expect.stringContaining(options[1]!) }])
    expect((await cloudApi.missionAsks(MISSION)).asks).toEqual([])
    await wait(60_000)
    const { delivery } = (await cloud()).builds.find(({ item: { spec } }: { item: { spec?: number } }) => spec === ASKING)!.progress!.asks!
    expect(delivery).toMatchObject({ waits: 'word' })
    expect(await order('spec.deliver', `spec/${ASKING}`, { seen: delivery!.seen })).toMatchObject({ state: 'done' })
    expect(await recordOf(ASKING)).toMatchObject({ state: 'delivered', delivery: { prUrl: expect.stringMatching(/\/pull\/138$/) } })
  })

  it('writes to an agent that is at work there: nothing of it is known here until it pauses, and then it answers and goes on', async () => {
    const mission = `demo-mission-${ALONE}`, item = `mission/${mission}`, words = 'Avisa antes de pagar.', { last } = await cloudApi.missionAsks(mission)
    const said = async () => (await getAgentConversation(mission)).messages.filter(({ role }) => role !== 'system')
    expect(await order('mission.stop', item)).toMatchObject({ state: 'refused', code: 'built_alone' })
    const { order: { id } } = await after(500, cloudApi.sendOrder({ to: LAPTOP, projectId: project, kind: 'mission.send', item, text: words, seen: last! }))
    await wait(2_500)
    expect((await cloudApi.order(id)).order).toMatchObject({ state: 'done' })
    expect((await said()).map(({ content }) => content)).not.toContain(words)
    expect(await read(`/api/agent/conversations/${mission}`)).toMatchObject({ pendingMessages: [] })
    expect(await read(`/api/agent/conversations/${mission}/abort`, 'POST')).toEqual({ aborted: false })
    await wait(8_000)
    expect((await said()).slice(-3)).toMatchObject([{ role: 'user', content: words, by_order: 'office' }, { role: 'assistant', content: own.anything }, { role: 'user', content: RAIL_TEXTS.continue }])
    expect((await recordOf(ALONE)).state).toBe('building')
    await wait(100_000)
    // It went on from where it was: nothing is told twice, and it is out.
    expect((await said()).filter(({ content }) => content.includes(own.unsold.says))).toHaveLength(1)
    expect((await recordOf(ALONE)).state).toBe('delivered')
  })

  it('writes to one that builds with the person: it answers, and goes on by itself until it needs their word', async () => {
    const item = `mission/${MISSION}`, { asks: [ask] } = await cloudApi.missionAsks(MISSION), { card, seen } = ask!, words = 'Gracias.'
    await order('mission.card', item, { card, answer: 0, seen })
    await order('mission.send', item, { text: words, seen: (await cloudApi.missionAsks(MISSION)).last! })
    await wait(5_000)
    const { messages } = await getAgentConversation(MISSION), at = messages.findIndex(({ content }) => content === words)
    expect(messages[at + 1]).toMatchObject({ role: 'assistant', content: expect.stringContaining(own.anything) })
    await wait(60_000)
    expect((await cloud()).builds.find(({ item: { spec } }: { item: { spec?: number } }) => spec === ASKING)!.progress!.asks!.delivery).toMatchObject({ waits: 'word' })
  })

  it('builds a Spec on the computer that the person says, which first tells what it has', async () => {
    expect(await order('check', 'spec/54')).toMatchObject({ state: 'done', check: { item: 'free', places: { total: 2, taken: 1 }, agents: [{ id: 'claude', usual: true }, { id: 'codex' }] } })
    expect(await order('spec.start', 'spec/54')).toMatchObject({ state: 'done' })
    expect(await built()).toContainEqual([54, LAPTOP_NAME, 1])
    expect(await order('spec.start', 'spec/54')).toMatchObject({ state: 'refused', code: 'not_to_start' })
    await wait(90_000)
    expect((await recordOf(54)).state).toBe('delivered')
  })

  it('has a chain moved by the other computer, and brings it back whole', async () => {
    expect(await order('chain.launch', 'chain/K1')).toMatchObject({ state: 'done' })
    expect(await built()).toEqual(expect.arrayContaining([['K1', LAPTOP_NAME, undefined], [51, LAPTOP_NAME, 1]]))
    const { title } = await recordOf(51), [{ name }] = await specApi.chains(project) as [{ name: string }]
    expect(await refusal(1_000, cloudApi.takeOver(project, { spec: 51 }))).toMatchObject({ code: 'more_comes', comes: [{ spec: 51, title, chain: { id: 'K1', name } }] })
    await after(1_000, cloudApi.takeOver(project, { chain: 'K1' }))
    expect((await built()).map(([id]) => id)).toEqual([ALONE, ASKING])
    expect((await specApi.chains(project))[0]).toMatchObject({ id: 'K1', state: 'held' })
    await specApi.launchChain(project, 'K1')
    expect((await specApi.chains(project))[0]).toMatchObject({ state: 'running', current: 51 })
  })

  it('keeps the profiles and what is in each, and nobody loses what they are building', async () => {
    expect(await refusal(1_000, cloudApi.createProfile(own.profile))).toMatchObject({ code: 'profile_exists' })
    const { id } = await after(1_000, cloudApi.createProfile('Ayuda'))
    await after(1_000, cloudApi.shareProject(DOCS, id))
    await after(1_000, cloudApi.renameProfile(id, 'Centro de ayuda'))
    expect((await cloud()).profiles.map(({ name }) => name)).toEqual([own.profile, 'Centro de ayuda'])
    expect((await cloud()).projects.map(({ name, profileId }) => [name, profileId])).toEqual([['my-saas-app', 'shop'], ['help-center', id]])
    for (const act of [() => cloudApi.removeProject('app'), () => cloudApi.deleteProfile('shop')]) expect(await refusal(1_000, act())).toMatchObject({ code: 'built-elsewhere', details: [LAPTOP_NAME] })
    await cloudApi.setActive(id)
    await after(1_000, cloudApi.deleteProfile(id))
    expect(await cloud()).toMatchObject({ active: 'local', profiles: [{ id: 'shop' }], projects: [{ id: 'app' }] })
  })

  it('goes on alone with a project that this computer takes out, and finds what the other one has when it comes back', async () => {
    await after(1_000, cloudApi.leaveProject('app'))
    expect(await cloud()).toMatchObject({ builds: [], projects: [{ id: 'app', projectId: null }] })
    expect(await recordOf(ALONE)).toMatchObject({ state: 'stopped', stop: { reason: expect.stringContaining(LAPTOP_NAME) } })
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toBeUndefined()
    expect(await refusal(3_000, cloudApi.openProject('app', { destination: '/Users/demo/code' }))).toMatchObject({ detail: own.own.copy })
    expect(await refusal(1_000, cloudApi.openProject('app', { projectId: DOCS }))).toMatchObject({ code: 'other_repository' })
    await after(1_000, cloudApi.openProject('app', { projectId: project }))
    expect((await built()).map(([id, name]) => [id, name])).toEqual([[ALONE, LAPTOP_NAME], [ASKING, LAPTOP_NAME]])
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toBeDefined()
  })

  it('adds up what both computers have spent, and holds the limits of this one against its own', async () => {
    const { elsewhere, summary, topTickets } = await spending(), built = elsewhere!.byCategory.find(({ category }) => category === 'implementation')!
    expect(elsewhere!.computers).toMatchObject([{ id: LAPTOP, name: LAPTOP_NAME, costUsd: elsewhere!.costUsd }])
    // The two Specs that it is building have cost there what their panels say, and nothing here.
    const used = await Promise.all([ALONE, ASKING].map(async id => (await specApi.standing(project, id)).usage!.spentUsd!))
    expect(built.costUsd).toBeCloseTo(used[0]! + used[1]!, 1)
    expect(topTickets.map(({ ticketId }) => ticketId).filter(id => id === ALONE || id === ASKING)).toEqual([])
    expect(summary.totalCostUsd).toBeGreaterThan(elsewhere!.costUsd)
    // Of what is not in its sums, it is said that something is left out.
    expect(await spending('&ticketId=47')).toMatchObject({ elsewhereLeftOut: true })
    expect((await read<DesktopAnalyticsResponse>('/api/analytics?period=30d')).elsewhere).toMatchObject({ costUsd: elsewhere!.costUsd, byProject: [{ projectId: project }] })
    expect(await read(`/api/projects/${project}/budget`)).toMatchObject({ onlyThisComputer: true, elsewhereToday: { count: expect.any(Number) } })
    expect(await read(`/api/projects/${DOCS}/budget`)).not.toHaveProperty('onlyThisComputer')
    expect(await (await fetch(`/api/projects/${project}/analytics/export?period=30d&mode=summary&format=csv`)).text()).toContain(`# Other computers\ncomputer,count,costUsd,estimatedCostUsd,tokens\n${LAPTOP_NAME},${elsewhere!.count},`)

    await after(1_000, cloudApi.leaveProject('app'))
    expect(await spending()).toEqual(expect.not.objectContaining({ elsewhere: expect.anything() }))
    expect(await read(`/api/projects/${project}/budget`)).not.toHaveProperty('onlyThisComputer')
  })

  it('takes a computer and the phone out of the account: what they had stays as they left it', async () => {
    await after(1_500, cloudApi.removeComputer(PHONE))
    expect(await cloud()).toMatchObject({ computers: [{ here: true }, { id: LAPTOP }], orders: { from: [] }, recovery: { exists: false } })
    await after(1_500, cloudApi.removeComputer(LAPTOP))
    const { computers, left, builds } = await cloud()
    expect([computers.length, left]).toEqual([1, [PHONE, LAPTOP]])
    expect(builds.map(({ computer }) => computer)).toMatchObject([{ name: LAPTOP_NAME, lastSeenAt: null }, { name: LAPTOP_NAME, lastSeenAt: null }])
    expect((await spending()).elsewhere!.computers).toMatchObject([{ id: LAPTOP, name: '' }])
    const { messages } = await getAgentConversation(`demo-mission-${ALONE}`)
    await wait(60_000)
    expect((await getAgentConversation(`demo-mission-${ALONE}`)).messages).toEqual(messages)
    await after(1_000, cloudApi.takeOver(project, { spec: ALONE }))
    expect((await recordOf(ALONE)).state).toBe('stopped')
  })

  it('compares letters, renames a computer and tells the phone something', async () => {
    expect(await refusal(0, cloudApi.compare(LAPTOP, 'ABCD-ABCD'))).toMatchObject({ code: 'letters_differ' })
    await after(500, cloudApi.renameComputer(LAPTOP, 'Portátil de casa'))
    expect((await cloud()).computers[1]).toMatchObject({ name: 'Portátil de casa' })
    expect((await getAgentConversation(MISSION)).conversation.elsewhere).toMatchObject({ name: 'Portátil de casa' })
    expect(await after(1_000, cloudApi.testNotice(PHONE))).toMatchObject({ how: 'taken' })
    // Not one right after another.
    expect(await refusal(0, cloudApi.testNotice(PHONE))).toMatchObject({ code: 'slow_down' })
    await wait(10_000)
    expect(await after(1_000, cloudApi.testNotice(PHONE))).toMatchObject({ how: 'taken' })
    await cloudApi.sendNotices(PHONE, false)
    expect((await cloud()).computers[2]).toMatchObject({ notices: { on: true, sends: false, last: { how: 'taken', test: true } } })
    expect(await refusal(1_000, cloudApi.testNotice(PHONE))).toMatchObject({ code: 'notices_off' })
  })

  it('says no in its own words to what needs an account', async () => {
    const { account, code } = own.own
    for (const [act, words] of [[() => cloudApi.signOut(), account], [() => cloudApi.signIn(), account], [() => cloudApi.deleteAccount('ana-vega', []), account], [() => cloudApi.createRecoveryCode(), code]] as const) {
      const error = await refusal(0, act())
      expect(error).toBeInstanceOf(CloudError)
      expect(error).toMatchObject({ code: 'bad_request', detail: words })
    }
  })

  it('opens the settings of the app, which read what all of their sections show', async () => {
    for (const path of ['settings', 'webhooks', 'code-explorer-settings', 'core-update/status', 'mobile/status', 'runtime-providers', 'providers/detected', 'mission-connectors', 'external-mcp', 'mcp-admin/status', 'mcp-admin/config'])
      expect(Object.keys(await read<object>(`/api/${path}`)), path).not.toEqual([])
  })
})

describe('the other scenes', () => {
  afterEach(() => { missionWorld.reset(); window.fetch = original })
  it.each(sceneIds().filter(id => id !== 'cloud'))('%s has no cloud', async id => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor(id, 'en'), { pace: 0 })
    expect(await read('/api/cloud')).toEqual({ cloud: { enabled: false } })
    expect(cloudWorld.isOn()).toBe(false)
    expect(Object.keys(await read<object>('/api/budget')).filter(key => /computer|elsewhere/i.test(key))).toEqual([])
    expect((await fetch('/api/cloud/sync', { method: 'POST' })).status).toBe(404)
  })
})
