import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { abortAgentTurn, editQueuedAgentMessage, getAgentConversation, listAgentConversations, removeQueuedAgentMessage, sendAgentMessage, steerQueuedAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi } from '../../features/specs/lib/spec-record-api'
import { ApiResponseError, requestJson } from '../../lib/api-response'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import type { Scene } from '../world/scene'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = DEMO_PROJECT.id, ofProject = `/api/projects/${project}`
const ask = <T = Record<string, never>>(method: string, path: string, body?: unknown): Promise<T> => requestJson<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const until = async (reached: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 800; tries++) { if (await reached()) return; await new Promise(resolve => { setTimeout(resolve, 5) }) }
  throw new Error('It never got there')
}

let heard: Array<Record<string, unknown>> = [], stop = (): void => undefined
beforeEach(() => { installDemoFetchInterceptor(); heard = []; stop = onBroadcast(message => { heard.push(message) }) })
afterEach(() => { stop(); missionWorld.reset(); window.fetch = original })
/** The scene at a pace that leaves time to do something while the agent works. */
const play = (scene: Scene, pace = 0): Scene => { demoServer.open(scene, { pace }); return scene }
const said = (id: string): Array<[string, string]> => missionWorld.messages(id).filter(({ role }) => role !== 'system').map(({ role, content }) => [role, content])

describe('a mission in the hands of the visitor', () => {
  it('is set aside and comes back, but never with its agent at work', async () => {
    const id = play(sceneFor('intent', 'en'), 0.02).opens!
    await sendAgentMessage(id, 'Hello')
    const refused = await ask('POST', `/api/agent/conversations/${id}/archive`).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 409, code: 'MISSION_LIVE' })
    await until(() => !missionWorld.busy(id))
    await ask('POST', `/api/agent/conversations/${id}/archive`)
    expect((await listAgentConversations()).some(mission => mission.id === id)).toBe(false)
    await ask('POST', `/api/agent/conversations/${id}/unarchive`)
    expect((await listAgentConversations()).some(mission => mission.id === id)).toBe(true)
  })

  it('goes on in another mission from one of its messages', async () => {
    const id = play(sceneFor('intent', 'en')).opens!, first = missionWorld.messages(id)[0]!
    const { conversation } = await ask<{ conversation: { id: string } }>('POST', `/api/agent/conversations/${id}/branch`, { throughMessageId: first.id })
    expect(conversation).toMatchObject({ forkSource: { conversationId: id, messageId: first.id } })
    expect(said(conversation.id)).toEqual([['user', first.content]])
  })

  it('tells what it is when a scene has it only for the list', async () => {
    const scene = play(sceneFor('intent', 'es')), example = scene.missions.find(({ messages }) => !messages.length)!.conversation
    const { messages } = await getAgentConversation(example.id)
    expect(messages).toMatchObject([{ role: 'user', content: example.title }, { role: 'assistant' }])
    expect(messages[1]!.content.length).toBeGreaterThan(20)
  })

  it('takes a name from the first words written in it', async () => {
    play(sceneFor('rails', 'en'))
    const { conversation } = await ask<{ conversation: { id: string } }>('POST', '/api/agent/conversations', { pinnedProjectId: project })
    await sendAgentMessage(conversation.id, 'Show the delivery date in the order')
    expect(missionWorld.get(conversation.id)!.title).toMatch(/delivery date/i)
  })
})

describe('what waits behind an agent at work', () => {
  const PACE = 0.05
  const writeTwo = async (id: string) => {
    await sendAgentMessage(id, 'Hello')
    for (const [queueId, text] of [['q1', 'One'], ['q2', 'Two']] as const) expect(await sendAgentMessage(id, text, { queueId, deliveryMode: 'queue' })).toMatchObject({ queued: true })
  }

  it('is written again, or taken back, until its moment comes', async () => {
    const id = play(sceneFor('intent', 'en'), PACE).opens!
    await writeTwo(id)
    expect((await getAgentConversation(id)).pendingMessages).toMatchObject([{ queueId: 'q1', text: 'One' }, { queueId: 'q2', text: 'Two' }])
    expect(await editQueuedAgentMessage(id, 'q1', 'One, better')).toBe('saved')
    expect(await removeQueuedAgentMessage(id, 'q2')).toBe('saved')
    await until(() => !missionWorld.busy(id))
    expect(said(id).filter(([role]) => role === 'user').map(([, content]) => content).slice(-2)).toEqual(['Hello', 'One, better'])
    expect(await editQueuedAgentMessage(id, 'q1', 'Late')).toBe('conflict')
  })

  it('stays, or goes with the turn that the person stops', async () => {
    const id = play(sceneFor('intent', 'en'), PACE).opens!
    await writeTwo(id)
    await abortAgentTurn(id)
    await until(() => !missionWorld.busy(id))
    const [one, two, end] = missionWorld.messages(id).slice(-3)
    expect([one, two]).toMatchObject([{ content: 'One', delivery_status: 'cancelled' }, { content: 'Two', delivery_status: 'cancelled' }])
    expect(JSON.parse(end!.content)).toMatchObject({ kind: 'turn-end', status: 'stopped', code: 'stopped' })

    await writeTwo(id)
    await ask('POST', `/api/agent/conversations/${id}/abort`, { keepQueue: true })
    await until(() => !missionWorld.busy(id))
    expect(missionWorld.messages(id).filter(({ role }) => role === 'user').slice(-2)).toMatchObject([{ content: 'One', delivery_status: 'delivered' }, { content: 'Two', delivery_status: 'delivered' }])
  })

  it('reaches the agent at its next step when the person asks for it', async () => {
    play(sceneFor('rails', 'en'), PACE)
    const { record } = await specApi.start(project, 54, 'live'), id = record.conversationId!
    await until(() => heard.some(({ type }) => type === 'agent_tool'))
    await sendAgentMessage(id, 'Use the date of the order', { queueId: 'q1', deliveryMode: 'queue' })
    expect(await steerQueuedAgentMessage(id, 'q1')).toBe('saved')
    expect(await removeQueuedAgentMessage(id, 'q1')).toBe('conflict')
    await until(() => heard.some(({ type }) => type === 'agent_steered'))
    // The build is still under way: nothing was cut, and what the agent had said and done stays above.
    expect((await specApi.standing(project, 54)).record.proofs.length).toBeLessThan(2)
    expect(heard.find(({ type }) => type === 'agent_steered')).toMatchObject({ queueId: 'q1', text: 'Use the date of the order' })
    const written = missionWorld.messages(id), at = written.findIndex(({ queue_id }) => queue_id === 'q1')
    expect(JSON.parse(written[at - 1]!.content)).toMatchObject({ kind: 'turn-work', running: 0 })
    await until(() => !missionWorld.busy(id))
    expect(said(id).filter(([, content]) => content === 'Use the date of the order')).toHaveLength(1)
    expect((await specApi.standing(project, 54)).gaps).toEqual([])
  })

  it('reaches it without being asked for, in a mission of a project', async () => {
    play(sceneFor('rails', 'en'), PACE)
    const { record } = await specApi.start(project, 54, 'live')
    await until(() => heard.some(({ type }) => type === 'agent_tool'))
    expect(await sendAgentMessage(record.conversationId!, 'Use the date of the order', { queueId: 'q1' })).toMatchObject({ queued: true, deliveryMode: 'steer' })
    await until(() => heard.some(({ type, queueId }) => type === 'agent_steered' && queueId === 'q1'))
  })
})

describe('a build that the visitor stops', () => {
  const PACE = 0.02

  it('leaves its rail, and goes on from where it was when it starts again', async () => {
    play(sceneFor('rails', 'en'), PACE)
    await specApi.start(project, 54, 'alone')
    await until(async () => (await specApi.standing(project, 54)).record.proofs.length === 1)
    await specApi.stop(project, 54)
    await until(() => !missionWorld.busy(specWorldMission(54)))
    expect((await specApi.standing(project, 54)).record).toMatchObject({ state: 'stopped', stop: { rule: 'person' } })
    heard = []
    await specApi.start(project, 54, 'alone')
    await until(async () => (await specApi.standing(project, 54)).record.state === 'delivered')
    // The step that was done is not done again.
    expect(heard.filter(({ type, input }) => type === 'agent_tool' && input === 'src/orders/query.ts')).toEqual([])
  })

  it('goes on by itself on a rail when only its turn is cut', async () => {
    play(sceneFor('rails', 'en'), PACE)
    const { record } = await specApi.start(project, 54, 'alone')
    await until(() => heard.some(({ type }) => type === 'agent_tool'))
    await abortAgentTurn(record.conversationId!)
    await until(async () => (await specApi.standing(project, 54)).record.state === 'delivered')
    expect((await specApi.standing(project, 54)).supervisor.log.map(({ code }) => code)).toContain('continued')
  })

  it('waits for what the person says when they are with it', async () => {
    play(sceneFor('rails', 'en'), PACE)
    const { record } = await specApi.start(project, 54, 'live'), id = record.conversationId!
    await until(() => heard.some(({ type }) => type === 'agent_tool'))
    await abortAgentTurn(id)
    await until(() => !missionWorld.busy(id))
    expect((await specApi.standing(project, 54)).record.state).toBe('building')
    await sendAgentMessage(id, 'Go on')
    await until(() => !missionWorld.busy(id))
    expect((await specApi.standing(project, 54)).gaps).toEqual([])
  })
})
const specWorldMission = (id: number): string => `${heardMission(id)}`
const heardMission = (id: number): string | undefined => (heard.find(({ type, ticketId }) => type === 'spec_record_updated' && ticketId === id)?.summary as { conversationId?: string } | undefined)?.conversationId

describe('a Spec that no scene tells how to build', () => {
  it.each(['projects', 'analytics'])('is built by what it says, in the repository of its project (%s)', async name => {
    const { records, homes, projects } = play(sceneFor(name, 'es')), saved = records.filter(({ state }) => state === 'saved')
    const pullRequests = new Set(records.flatMap(({ delivery }) => delivery?.prUrl ?? []))
    expect(saved.length).toBeGreaterThan(1)
    for (const { id } of saved) {
      const home = projects!.find(item => item.id === (homes![id] ?? project))!
      await specApi.start(home.id, id, 'alone')
      await until(async () => (await specApi.standing(home.id, id)).record.state === 'delivered')
      const { record, verification } = await specApi.standing(home.id, id)
      expect(record.proofs).toHaveLength(record.criteria.length)
      expect(verification).toMatchObject({ status: 'passed' })
      expect(record.delivery!.prUrl).toContain(`/${home.name}/pull/`)
      pullRequests.add(record.delivery!.prUrl!)
    }
    expect(pullRequests.size).toBe(records.length)
  })

  it('goes on again when the visitor takes back what was delivered', async () => {
    play(sceneFor('rails', 'en'))
    await specApi.takeBack(project, 47, 'Not yet')
    await specApi.start(project, 47, 'alone')
    await until(async () => (await specApi.standing(project, 47)).record.state === 'delivered')
  })
})

describe('a Spec that the visitor deletes', () => {
  beforeEach(() => { play(sceneFor('rails', 'en')) })
  const cards = async (): Promise<number[]> => (await ask<{ tickets: Array<{ id: number }> }>('GET', `${ofProject}/tickets?limit=200`)).tickets.map(({ id }) => id)
  const trash = async () => (await ask<{ items: Array<{ ticket: { id: number }; purgeAt: string; deletedAt: string }> }>('GET', `${ofProject}/tickets/trash`)).items

  it('leaves the board for the trash, and comes back as it was', async () => {
    expect(await ask('DELETE', `${ofProject}/tickets/54`)).toMatchObject({ restorable: true })
    expect(await cards()).not.toContain(54)
    expect((await specApi.summaries(project)).some(({ id }) => id === 54)).toBe(false)
    expect(heard).toContainEqual(expect.objectContaining({ type: 'ticket_deleted', ticketId: 54 }))
    const [{ ticket, purgeAt, deletedAt }] = await trash() as [Awaited<ReturnType<typeof trash>>[number]]
    expect(ticket.id).toBe(54)
    expect(Date.parse(purgeAt) - Date.parse(deletedAt)).toBe(30 * 86_400_000)

    await ask('POST', `${ofProject}/tickets/54/restore`)
    expect(await cards()).toContain(54)
    expect(await trash()).toEqual([])
    expect((await specApi.standing(project, 54)).record.state).toBe('saved')
  })

  it('is gone when it is deleted from there', async () => {
    await ask('DELETE', `${ofProject}/tickets/54`)
    await ask('DELETE', `${ofProject}/tickets/trash/54`)
    expect(await trash()).toEqual([])
    expect(await ask('POST', `${ofProject}/tickets/54/restore`).catch((error: unknown) => error)).toBeInstanceOf(ApiResponseError)
  })

  it('is found by its number, its title or what it says', async () => {
    const find = async (text: string) => (await ask<{ results: Array<{ id: number; field: string }> }>('GET', `${ofProject}/search/specs?q=${encodeURIComponent(text)}`)).results
    expect(await find('#54')).toMatchObject([{ id: 54, field: 'id' }])
    expect(await find('filter orders')).toMatchObject([{ id: 54, field: 'title' }])
    await ask('DELETE', `${ofProject}/tickets/54`)
    expect(await find('filter orders')).toEqual([])
  })
})

describe('what the history of a Spec says of the visitor', () => {
  it('puts in their name what they asked for, though it took its time', async () => {
    play(sceneFor('rails', 'en'))
    await specApi.start(project, 54, 'live')
    await until(async () => (await specApi.standing(project, 54)).gaps.length === 0)
    await specApi.deliver(project, 54)
    expect((await specApi.history(project, 54)).changes.find(({ op }) => op === 'delivered')).toMatchObject({ actor: 'person' })
    await specApi.merge(project, 54)
    expect((await specApi.history(project, 54)).changes.find(({ op }) => op === 'closed')).toMatchObject({ actor: 'person' })
  })
})
