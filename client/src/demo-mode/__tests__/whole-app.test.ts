import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAppResources } from '../../features/background/lib/app-resources-api'
import { getMissionResources, startWorktreeScan } from '../../features/background/lib/mission-resources-api'
import { fetchSampleStatus } from '../../features/onboarding/lib/sample-api'
import { isAgentRuntimeSettingsResponse, isRuntimeProvidersResponse, isVerificationSuggestionsResponse } from '../../features/settings/lib/agent-runtime'
import { specApi } from '../../features/specs/lib/spec-record-api'
import { requestJson } from '../../lib/api-response'
import i18n from '../../lib/i18n'
import { estimateCostUsd } from '../../../../server/modules/accounting/runtime/pricing'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { nothingRuns, notInTheDemo } from '../world/not-in-the-demo'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../world/project'
import { projectWorld } from '../world/project-world'
import { sceneFor, sceneIds } from '../world/scenes'
import { specWorld } from '../world/spec-world'
import { terminalWorld } from '../world/terminal-world'

const original = window.fetch
const project = `/api/projects/${DEMO_PROJECT.id}`
const ask = <T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> =>
  requestJson<T>(path, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
const get = <T = Record<string, unknown>>(path: string): Promise<T> => ask<T>('GET', path)

/** A visitor presses everything: what is off the path of a scene answers too. */
describe('the rest of the app, beside what a scene tells', () => {
  beforeEach(() => { installDemoFetchInterceptor(); demoServer.open(sceneFor('rails', 'en'), { pace: 0 }) })
  afterEach(async () => { missionWorld.reset(); window.fetch = original; await i18n.changeLanguage('en') })

  it.each([
    // The settings of the app ask for all their sections at once.
    '/api/settings', '/api/interface', '/api/attention-prefs', '/api/code-explorer-settings', '/api/terminal-settings', '/api/user-environment', '/api/webhooks', '/api/runtime-providers', '/api/mission-connectors', '/api/external-mcp',
    '/api/mcp-admin/status', '/api/mcp-admin/config', '/api/mcp-admin/connect', '/api/mobile/status', '/api/mobile/devices', '/api/providers/detected', '/api/core-update/status', '/api/subscription-usage', '/api/budget', '/api/budget/caps',
    // What runs on the computer.
    '/api/resources', '/api/resources/ports', '/api/execution-slots', '/api/diagnostics/crashes', '/api/diagnostics/stalls', '/api/setup-prerequisites',
    // The settings of a project, its terminals and its code.
    ...['settings', 'repositories', 'integration-branch', 'env-passthrough/status', 'agent-env/status', 'agent-instructions', 'agent-runtime/config', 'agent-runtime/verification-suggestions', 'spec-rules', 'rules', 'budget', 'budget/caps', 'terminal-settings', 'terminals', 'tickets/trash', 'git', 'plugins', 'code/tree', 'code/activity', 'jira/connection'].map(path => `${project}/${path}`),
  ])('answers %s', async path => { expect((await fetch(path)).status).toBe(200) })

  it('answers what the settings read, in the shape they read it', async () => {
    expect(isRuntimeProvidersResponse(await get('/api/runtime-providers'))).toBe(true)
    expect(isAgentRuntimeSettingsResponse(await get(`${project}/agent-runtime/config`))).toBe(true)
    expect(isVerificationSuggestionsResponse(await get(`${project}/agent-runtime/verification-suggestions`))).toBe(true)
  })

  it('has its agents ready for somebody without a project too', async () => {
    await ask('DELETE', project)
    expect(await fetchSampleStatus()).toMatchObject({ launch: { ready: true, preset: { provider: 'claude' } } })
  })

  it('refuses what a page cannot do, and says so in the language of the visitor', async () => {
    const silent = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
    await i18n.changeLanguage('es')
    const response = await fetch('/api/diagnostics/report', { method: 'POST' })
    expect(response.status).toBe(501)
    expect(await response.json()).toEqual({ error: notInTheDemo() })
    expect(notInTheDemo()).toContain('demo')
    expect(notInTheDemo()).not.toBe('This part does not work in the demo.')
    silent.mockRestore()
  })

  it('tells how much each mission has used, and it is what its cost pays for', async () => {
    type Used = { totals: { costUsd: number; processedTokens: number; tokens: Record<'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'outputTokens', number> }; agents: { provider: string; model: string }[] }
    const built = []
    for (const scene of sceneIds()) {
      demoServer.open(sceneFor(scene, 'en'), { pace: 0 })
      for (const { id, conversationId } of specWorld.all()) {
        const usage = specWorld.persisted(id) && conversationId ? (await specApi.standing(projectWorld.homeOf(id), id)).usage : undefined
        if (!usage?.spentUsd) continue
        const { totals: { costUsd, tokens }, agents } = await get<Used>(`/api/agent/conversations/${conversationId}/usage`)
        // The build of its Spec is in it, whether it was talked over or built alone.
        expect(costUsd).toBeGreaterThanOrEqual(Math.round(usage.spentUsd * 100) / 100)
        const [{ provider, model }] = agents as [{ provider: string; model: string }]
        expect(estimateCostUsd(provider, model, { tokens_in: tokens.inputTokens, tokens_out: tokens.outputTokens, tokens_cache_read: tokens.cacheReadTokens, tokens_cache_create: tokens.cacheWriteTokens })).toBeCloseTo(costUsd, 1)
        built.push(id)
      }
    }
    expect(built.length).toBeGreaterThan(4)
  })

  it('keeps what the person sets in the app until the scene is played again', async () => {
    await ask('PUT', '/api/settings', { keepAwake: 'never' })
    await ask('PATCH', '/api/attention-prefs', { sound: true, categories: { done: false } })
    await ask('POST', '/api/mcp-admin/disable')
    const { webhook } = await ask<{ webhook: { id: string } }>('POST', '/api/webhooks', { url: 'https://hooks.example.com/orders', secret: '', events: ['spec.delivered'] })
    expect(await get('/api/settings')).toMatchObject({ keepAwake: 'never' })
    expect(await get('/api/attention-prefs')).toMatchObject({ sound: true, categories: { done: false, question: true } })
    expect(await get('/api/mcp-admin/status')).toMatchObject({ enabled: false, running: false })
    expect(await ask('PATCH', `/api/webhooks/${webhook.id}`, { enabled: false })).toMatchObject({ webhook: { enabled: 0 } })
    await ask('DELETE', `/api/webhooks/${webhook.id}`)
    expect(await get('/api/webhooks')).toEqual({ webhooks: [] })

    demoServer.open(sceneFor('rails', 'en'), { pace: 0 })
    expect(await get('/api/settings')).toMatchObject({ keepAwake: 'runs' })
    expect(await get('/api/mcp-admin/status')).toMatchObject({ enabled: true })
  })

  it('has a paired phone only beside a scene that shows one', async () => {
    expect(await get('/api/mobile/status')).toMatchObject({ enabled: false })
    demoServer.open(sceneFor('companion', 'en'), { pace: 0 })
    expect(await get('/api/mobile/status')).toMatchObject({ enabled: true, running: true })
    const { devices: [phone] } = await get<{ devices: Array<{ id: string }> }>('/api/mobile/devices')
    // It goes on working beside this page, and no other can be paired with it.
    await expect(fetch(`/api/mobile/devices/${phone!.id}`, { method: 'DELETE' })).rejects.toThrow(notInTheDemo())
    await expect(fetch('/api/mobile/pair-code/start', { method: 'POST' })).rejects.toThrow(notInTheDemo())
    expect((await get<{ devices: unknown[] }>('/api/mobile/devices')).devices).toHaveLength(1)
  })

  it('keeps the rules that a project changes, and a rail follows them', async () => {
    const limit = (await specApi.rails(DEMO_PROJECT.id)).rails[0]!.limit, shorter = { minutes: 60, spendUsd: 2 }
    await ask('PUT', `${project}/spec-rules/budget`, { value: shorter })
    expect(await get(`${project}/spec-rules`)).toMatchObject({ rules: { budget: shorter }, changed: ['budget'], defaults: { budget: limit } })
    expect((await specApi.rails(DEMO_PROJECT.id)).rails[0]!.limit).toEqual(shorter)
    // Without a value, the one the app comes with is back.
    await ask('PUT', `${project}/spec-rules/budget`, {})
    expect(await get(`${project}/spec-rules`)).toMatchObject({ rules: { budget: limit }, changed: [] })
  })

  it('keeps the branch and the variables of a project, and looks at no variable of the visitor', async () => {
    await ask('PATCH', `${project}/settings`, { integrationBranch: 'develop', worktreeEnvPassthrough: ['NPM_TOKEN'] })
    expect(await get(`${project}/integration-branch`)).toEqual({ configured: 'develop', branch: 'develop', source: 'project' })
    expect(await ask('POST', `${project}/env-passthrough/recheck`)).toMatchObject({ names: [{ name: 'NPM_TOKEN', status: 'not-defined' }] })
    expect(await get(`${project}/agent-env/status`)).toMatchObject({ passthrough: ['NPM_TOKEN'], providers: [{ id: 'claude' }, { id: 'codex' }] })
  })

  it('says what takes something of the computer: the agents at work and nothing else', async () => {
    const idle = await getAppResources()
    expect(idle.categories.map(({ id }) => id)).toEqual(['server'])
    demoServer.open(sceneFor('rails', 'en'))
    const { record } = await specApi.start(DEMO_PROJECT.id, 54, 'alone'), mission = record.conversationId!
    await vi.waitFor(async () => { expect((await getAppResources()).categories.map(({ id }) => id)).toEqual(['missions', 'server']) })
    expect(await getMissionResources(DEMO_PROJECT.id, mission)).toMatchObject({ entries: [{ kind: 'agent-session', running: true }], worktree: { path: DEMO_REPOSITORY.path } })
    expect(await startWorktreeScan(DEMO_PROJECT.id, mission)).toMatchObject({ status: 'done' })
  })

  it('shows the files of the project, finds in them, and tells which Spec wrote each one', async () => {
    const { entries } = await get<{ entries: Array<{ path: string; kind: string }> }>(`${project}/code/tree`)
    const file = entries.find(({ kind }) => kind === 'file')!.path
    expect((await get(`${project}/code/file?path=${encodeURIComponent(file)}`)).content).toBeTruthy()
    const { matches } = await get<{ matches: Array<{ path: string; snippet: string; lineNumber: number }> }>(`${project}/code/search?q=export`)
    expect(matches.length).toBeGreaterThan(3)
    const { content } = await get<{ content: string }>(`${project}/code/file?path=${encodeURIComponent(matches[0]!.path)}`)
    expect(content.split('\n')[matches[0]!.lineNumber - 1]).toContain(matches[0]!.snippet)

    const written = async () => (await get<{ entries: Array<{ path: string; ticketId: number }> }>(`${project}/code/activity?ticketId=54`)).entries
    expect(await written()).toEqual([])
    await specApi.start(DEMO_PROJECT.id, 54, 'live')
    await vi.waitFor(async () => { expect((await specApi.standing(DEMO_PROJECT.id, 54)).gaps).toEqual([]) })
    const [first] = await written()
    expect(first!.ticketId).toBe(54)
    expect((await get<{ story: unknown[] }>(`${project}/code/file/story?path=${encodeURIComponent(first!.path)}`)).story).toHaveLength(1)
  })

  it('opens terminals that take what is typed and run nothing', async () => {
    const { session } = await ask<{ session: { id: string; cwd: string } }>('POST', `${project}/terminals`, { cols: 80, rows: 24 })
    expect(session.cwd).toBe(DEMO_REPOSITORY.path)
    let screen = ''
    const decoder = new TextDecoder(), { type } = terminalWorld.attach(session.id, { write: bytes => { screen += decoder.decode(bytes) }, ended: () => undefined })
    expect(screen).toContain(DEMO_REPOSITORY.path.split('/').pop())
    type('npm tesx'); type('\x7f'); type('t'); type('\r')
    expect(screen).toContain('npm tesx\b \bt')
    expect(screen).toContain(nothingRuns())
    // Enter alone, or a key that is a sequence, says nothing.
    const before = screen.split(nothingRuns()).length
    type('\r'); type('\x1b[A')
    expect(screen.split(nothingRuns())).toHaveLength(before)

    await ask('PATCH', `${project}/terminals/${session.id}`, { name: 'server' })
    expect(await get(`${project}/terminals`)).toMatchObject({ sessions: [{ id: session.id, name: 'server' }] })
    await ask('DELETE', `${project}/terminals/${session.id}`)
    expect(await get(`${project}/terminals`)).toMatchObject({ sessions: [] })
  })

  it('ends a terminal that was opened for one command', async () => {
    const { session } = await ask<{ session: { id: string } }>('POST', `${project}/terminals`, { run: 'gh auth login' }), ended = vi.fn()
    terminalWorld.attach(session.id, { write: () => undefined, ended })
    expect(ended).toHaveBeenCalledWith(1)
  })
})
