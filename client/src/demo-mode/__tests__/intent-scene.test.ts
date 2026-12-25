import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAgentConversation, sendAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi, SpecRefusal } from '../../features/specs/lib/spec-record-api'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = DEMO_PROJECT.id
const until = async (reached: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 400; tries++) { if (await reached()) return; await new Promise(resolve => { setTimeout(resolve, 5) }) }
  throw new Error('It never got there')
}

/** The scene through the app's own clients: what a visitor's clicks call. */
describe('the Intent scene', () => {
  const scene = sceneFor('intent', 'es')
  const id = scene.records[0]!.id, conversation = scene.opens!
  let heard: Array<Record<string, unknown>> = []
  let stop = (): void => undefined

  beforeEach(() => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('intent', 'es'), { pace: 0 })
    heard = []
    stop = onBroadcast(message => { heard.push(message) })
  })
  afterEach(() => { stop(); missionWorld.reset(); window.fetch = original })

  const save = async (): Promise<void> => {
    await specApi.accept(project, id)
    const { record } = await specApi.standing(project, id)
    await specApi.answerMark(project, id, record.marks[0]!.id, { answer: 'Coma.' })
    await specApi.save(project, id)
  }

  it('opens on a mission whose Intent waits for the person', async () => {
    const { conversation: mission, messages } = await getAgentConversation(conversation)
    expect(mission.title).toBe('Exportar clientes a CSV')
    expect(messages).toHaveLength(2)
    expect(await specApi.ofConversation(project, conversation)).toMatchObject({ id, state: 'intent', summary: { marks: 1, criteria: { total: 3, accepted: 0 } } })
  })

  it('refuses to save what is not settled, with the words of the real rules', async () => {
    const refusal = await specApi.save(project, id).catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(SpecRefusal)
    expect(refusal).toMatchObject({ code: 'not-sufficient', status: 409 })
  })

  it('is built live up to the person\'s word, then delivered and merged', async () => {
    await save()
    await specApi.start(project, id, 'live', conversation)
    await until(() => !missionWorld.busy(conversation))
    const ready = await specApi.standing(project, id)
    expect(ready.gaps).toEqual([])
    expect(ready.record).toMatchObject({ state: 'building', mode: 'live' })
    expect(ready.record.proofs.map(proof => proof.criterionId)).toEqual(['C1', 'C2', 'C3'])

    expect(await specApi.deliver(project, id)).toMatchObject({ delivered: true, pullRequests: [{ prUrl: expect.stringContaining('/pull/') as string }] })
    expect(await specApi.mergeState(project, id)).toMatchObject({ state: 'ready' })
    expect(await specApi.merge(project, id)).toMatchObject({ closed: [id], merge: { state: 'merged' } })
    expect((await specApi.standing(project, id)).record.state).toBe('closed')
    expect(heard.some(message => message.type === 'spec_record_updated' && message.ticketId === id)).toBe(true)
  })

  it('on a rail it delivers by itself', async () => {
    await save()
    await specApi.start(project, id, 'alone', conversation)
    expect((await specApi.rails(project)).rails).toMatchObject([{ id, standing: 'working', last: { code: 'started' } }])
    await until(async () => (await specApi.standing(project, id)).record.state === 'delivered')
    expect((await specApi.rails(project)).rails).toMatchObject([{ id, criteria: { total: 3, proven: 3 } }])
    // Its pull request's checks pass by themselves a moment later.
    await until(async () => (await specApi.rails(project)).rails[0]!.standing === 'delivered')
    expect((await specApi.rails(project)).rails).toMatchObject([{ id, last: { code: 'finished' } }])
  })

  it('still delivers when the person removed a criterion the script would have proven', async () => {
    const { record } = await specApi.standing(project, id)
    await specApi.editIntent(project, id, { criteria: record.criteria.slice(1).map(({ id: key, text, kind }) => ({ id: key, text, kind })) })
    await save()
    await specApi.start(project, id, 'alone', conversation)
    await until(async () => (await specApi.standing(project, id)).record.state === 'delivered')
  })

  it('still delivers when the person said which criteria are theirs to judge', async () => {
    const { record } = await specApi.standing(project, id)
    await specApi.editIntent(project, id, { criteria: record.criteria.map(({ id: key, text, kind }) => ({ id: key, text, kind: kind === 'judgement' ? 'checkable' as const : 'judgement' as const })) })
    await save()
    await specApi.start(project, id, 'alone', conversation)
    await until(async () => (await specApi.standing(project, id)).record.state === 'delivered')
    const { proofs } = (await specApi.standing(project, id)).record
    expect(Object.fromEntries(proofs.map(({ criterionId, kind }) => [criterionId, kind]))).toEqual({ C1: 'note', C2: 'note', C3: 'test' })
  })

  it('keeps what the visitor changes, and brings a version back', async () => {
    const { record } = await specApi.standing(project, id), title = record.title
    await specApi.editIntent(project, id, { title: 'Otra cosa' })
    const { changes } = await specApi.history(project, id)
    expect(changes).toMatchObject([{ op: 'edited', actor: 'person', changed: ['title'], current: true, kept: true }, { op: 'baseline', current: false }])
    const before = changes[1]!.id, preview = await specApi.version(project, id, before)
    expect(preview).toMatchObject({ way: 'intent', version: { title }, now: { title: 'Otra cosa' }, changes: ['title'], stays: [] })
    await specApi.editIntent(project, id, { title: 'Y otra' })
    expect(await specApi.bringBack(project, id, before, preview.expect).catch((error: unknown) => error)).toMatchObject({ code: 'changed-since' })
    await specApi.bringBack(project, id, before, (await specApi.version(project, id, before)).expect)
    expect((await specApi.standing(project, id)).record.title).toBe(title)
    expect((await specApi.history(project, id)).changes[0]).toMatchObject({ op: 'brought_back', ref: before, current: true })
  })

  it('brings back only the criteria of a saved Spec, makes a new Intent out of a version, and forgets one', async () => {
    await save()
    const saved = (await specApi.history(project, id)).changes.find(({ kept }) => kept)!
    await specApi.amend(project, id, { change: 'retired', criterionId: 'C2', reason: 'No hace falta.' })
    const preview = await specApi.version(project, id, saved.id)
    expect(preview).toMatchObject({ way: 'amendments', changes: ['criteria'] })
    await specApi.bringBack(project, id, saved.id, preview.expect)
    expect((await specApi.standing(project, id)).record.criteria.filter(({ retiredBy }) => !retiredBy)).toHaveLength(3)
    const asNew = await specApi.version(project, id, saved.id, true), made = await specApi.bringBack(project, id, saved.id, asNew.expect, true)
    expect(made.way).toBe('new')
    expect((await specApi.standing(project, made.id)).record).toMatchObject({ state: 'intent', title: asNew.version.title })
    expect(heard.some((message) => message.type === 'ticket_created' && (message.ticket as { id: number }).id === made.id)).toBe(true)
    await specApi.forgetVersion(project, id, saved.id)
    expect(await specApi.version(project, id, saved.id).catch((error: unknown) => error)).toMatchObject({ code: 'unknown-version' })
    await specApi.clearHistory(project, id)
    expect((await specApi.history(project, id)).changes).toMatchObject([{ op: 'cleared' }])
  })

  it('answers whatever the visitor writes, and says it is a demo', async () => {
    expect(await sendAgentMessage(conversation, 'Hola')).toMatchObject({ queued: false, message: { role: 'user', content: 'Hola' } })
    await until(() => !missionWorld.busy(conversation))
    expect(missionWorld.messages(conversation).slice(-1)[0]).toMatchObject({ role: 'assistant', content: expect.stringContaining('demo') as string })
  })
})
