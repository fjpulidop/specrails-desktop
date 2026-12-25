import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyWorkspacePlan, previewWorkspacePlan } from '../../features/missions/lib/workspace-plan'
import { createAgentConversation, getAgentConversation, patchAgentConversation, sendAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi } from '../../features/specs/lib/spec-record-api'
import en from '../../locales/en/agent.json'
import es from '../../locales/es/agent.json'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { projectWorld } from '../world/project-world'
import { sceneFor } from '../world/scenes'
import { projectsSceneText } from '../world/scenes/projects-text'

const original = window.fetch
const MISSION = 'demo-mission-workspace', PLAN = 'demo-plan'
const quiet = async (id: string): Promise<void> => { while (missionWorld.busy(id)) await new Promise(resolve => { setTimeout(resolve, 5) }) }
const post = async (url: string, body: unknown, method = 'POST') => (await fetch(url, { method, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>

describe('the Projects scene', () => {
  let heard: Array<Record<string, unknown>> = []
  let stop = (): void => undefined
  beforeEach(() => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('projects', 'es'), { pace: 0 })
    heard = []
    stop = onBroadcast(message => { heard.push(message) })
  })
  afterEach(() => { stop(); missionWorld.reset(); window.fetch = original })

  it('opens with the words the app itself opens such a mission with', () => {
    expect(projectsSceneText('es').opening).toBe(es.workspaceMission.opening)
    expect(projectsSceneText('en').opening).toBe(en.workspaceMission.opening)
  })

  it('says what approving would do with each repository', async () => {
    const { preview, reason } = await previewWorkspacePlan(MISSION, PLAN, 0)
    expect(reason).toBe(projectsSceneText('es').reason)
    expect(preview.repositories.map(item => [item.name, item.action.kind])).toEqual([['orders-api', 'existing_clone'], ['shop-web', 'clone'], ['delivery-map', 'new_repository']])
    const less = await previewWorkspacePlan(MISSION, PLAN, 0, { include: [], destinations: {} })
    expect(less.preview.canApply).toBe(false)
  })

  it('sets the project up, and the mission goes on to an Intent that is built in its three repositories', async () => {
    const applied = await applyWorkspacePlan(MISSION, PLAN, 0, { include: [0, 1, 2], destinations: {}, projectName: 'Entregas' }, { 1: 'clone-1' })
    expect(applied).toMatchObject({ projectName: 'Entregas', created: true })
    expect(heard.filter(message => message.type === 'repository.clone_progress').length).toBeGreaterThan(2)
    expect((await getAgentConversation(MISSION)).messages.find(row => row.id === PLAN)?.intents).toMatchObject([{ kind: 'workspace-plan', status: 'accepted' }])
    await patchAgentConversation(MISSION, { pinnedProjectId: applied.projectId })
    await sendAgentMessage(MISSION, 'Listo, continúa.')
    await quiet(MISSION)
    const { projectId } = applied
    expect((await specApi.summaries(projectId)).map(record => record.id)).toEqual([1])
    const { summary } = await specApi.standing(projectId, 1)
    expect(summary.intent).toMatchObject({ stage: 'ready', asks: 0 })
    expect(await specApi.agree(projectId, 1, { then: 'live', seen: summary.intent!.version })).toMatchObject({ started: { mode: 'live', conversationId: MISSION } })
    await quiet(MISSION)
    await specApi.deliver(projectId, 1)
    const { record } = await specApi.standing(projectId, 1)
    expect(record).toMatchObject({ state: 'delivered' })
    expect(record.delivery!.pullRequests!.map(item => item.prUrl)).toEqual(['https://github.com/example/orders-api/pull/212', 'https://github.com/example/shop-web/pull/88', 'https://github.com/example/delivery-map/pull/1'])
    expect(new Set(record.proofs.map(proof => proof.command!.repositoryId)).size).toBe(3)
  })

  it('keeps the cards of each project apart', async () => {
    expect((await specApi.summaries('demo-project-001')).map(record => record.id).sort()).toEqual([41, 42, 43])
    expect((await specApi.summaries('demo-project-002')).map(record => record.id).sort()).toEqual([11, 12])
  })

  it('adds a project by hand, with its repositories, and removes it', async () => {
    const { project } = await post('/api/projects', { path: '/Users/demo/code/blog', name: 'Blog' }) as { project: { id: string } }
    expect(heard.some(message => message.type === 'desktop.project_added')).toBe(true)
    const { repository } = await post(`/api/projects/${project.id}/repositories`, { path: '/Users/demo/code/blog-theme' }) as { repository: { id: string; name: string } }
    expect(repository.name).toBe('blog-theme')
    await post(`/api/projects/${project.id}/repositories/${repository.id}`, { integrationBranch: 'develop' }, 'PATCH')
    expect(projectWorld.repositories(project.id).repositories).toMatchObject([{ name: 'blog', isPrimary: true }, { name: 'blog-theme', integrationBranch: 'develop' }])
    expect(await post('/api/projects', { path: '/Users/demo/code/blog' })).toMatchObject({ error: expect.any(String) })
    await fetch(`/api/projects/${project.id}`, { method: 'DELETE' })
    expect(projectWorld.list()).toHaveLength(2)
  })

  it('starts a mission that looks for its project with the words of the app', async () => {
    const created = await createAgentConversation({ pinnedProjectId: null, opening: { kind: 'workspace', text: 'Hola' } })
    expect(created.pinned_project_id).toBeNull()
    expect((await getAgentConversation(created.id)).messages).toMatchObject([{ role: 'assistant', content: 'Hola' }])
  })
})
