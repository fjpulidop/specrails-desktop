import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { specApi, SpecRefusal } from '../../features/specs/lib/spec-record-api'
import { getAgentConversation } from '../../features/missions/lib/agent-api'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = DEMO_PROJECT.id
const until = async (reached: () => Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 400; tries++) { if (await reached()) return; await new Promise(resolve => { setTimeout(resolve, 5) }) }
  throw new Error('It never got there')
}

describe('the Rails scene', () => {
  let heard: Array<Record<string, unknown>> = []
  let stop = (): void => undefined
  beforeEach(() => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('rails', 'es')!, { pace: 0 })
    heard = []
    stop = onBroadcast(message => { heard.push(message) })
  })
  afterEach(() => { stop(); missionWorld.reset(); window.fetch = original })
  const chain = async () => (await specApi.chains(project))[0]!

  it('opens with a chain ready to launch, a rail that needs the person and one that finished', async () => {
    expect(await chain()).toMatchObject({ name: 'Avisos de pedidos', standing: 'ready', total: 3, done: 0 })
    expect((await specApi.rails(project)).rails).toMatchObject([{ id: 48, standing: 'stopped', stop: { rule: 'personOnly' }, last: { code: 'stopped' } }, { id: 47, standing: 'delivered' }])
  })

  it('builds the chain in order, on one branch, to one pull request that the person merges', async () => {
    const { id } = await chain()
    expect(await specApi.launchChain(project, id, { budget: { minutes: 60, spendUsd: 3 } })).toMatchObject({ state: 'running', standing: 'working', current: 51 })
    await until(async () => (await chain()).state === 'done')
    const finished = await chain()
    expect(finished).toMatchObject({ standing: 'done', done: 3, branch: 'feat/avisos-de-pedidos' })
    const specs = await Promise.all([51, 52, 53].map(async specId => (await specApi.standing(project, specId)).record))
    expect(new Set(specs.map(record => record.delivery!.prUrl)).size).toBe(1)
    expect(new Set(specs.map(record => record.conversationId)).size).toBe(3)
    expect(specs.map(record => record.updatedAt)).toEqual([...specs.map(record => record.updatedAt)].sort())
    expect(specs[2]).toMatchObject({ rules: { budget: { minutes: 60, spendUsd: 3 } } })
    expect((await getAgentConversation(specs[0]!.conversationId!)).conversation.title).toBe('Elegir qué avisos recibir')
    expect(await specApi.mergeState(project, 51)).toMatchObject({ state: 'none', reason: 'in-chain' })
    expect(await specApi.chainMergeState(project, id)).toMatchObject({ state: 'ready' })
    expect(await specApi.mergeChain(project, id)).toMatchObject({ closed: [51, 52, 53], merge: { state: 'merged' } })
    expect(heard.some(message => message.type === 'spec_chain_updated')).toBe(true)
  })

  it('keeps the order of the chain when a Spec of it is started by itself', async () => {
    const refusal = await specApi.start(project, 52, 'alone').catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(SpecRefusal)
    expect(refusal).toMatchObject({ code: 'in-chain', status: 409 })
    await specApi.start(project, 51, 'alone')
    expect(await chain()).toMatchObject({ state: 'running' })
  })

  it('gives a rail the next free place', async () => {
    demoServer.open(sceneFor('rails', 'es')!, { pace: 1 })
    await specApi.start(project, 51, 'alone')
    await specApi.start(project, 54, 'alone')
    await specApi.start(project, 48, 'alone')
    const { rails, capacity } = await specApi.rails(project)
    expect(capacity).toBe(2)
    expect(rails.map(rail => [rail.id, rail.standing])).toEqual(expect.arrayContaining([[51, 'working'], [54, 'working'], [48, 'queued']]))
  })

  it('merges by itself a Spec that is in no chain', async () => {
    expect(await specApi.mergeState(project, 47)).toMatchObject({ state: 'ready' })
    expect(await specApi.merge(project, 47)).toMatchObject({ closed: [47] })
  })
})
