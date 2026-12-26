import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fetchInbox } from '../../features/inbox/lib/inbox-api'
import { getAgentConversation, sendAgentMessage } from '../../features/missions/lib/agent-api'
import { specApi, SpecRefusal } from '../../features/specs/lib/spec-record-api'
import type { AgreeInput, SpecChain } from '../../features/specs/lib/spec-record'
import { requestJson } from '../../lib/api-response'
import { defineIntent } from '../../../../server/modules/specs/domain/intent-card'
import { newIntent, setRepositories } from '../../../../server/modules/specs/domain/spec-record'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../world/project'
import { alreadyRead, cardOf } from '../world/spec-seeds'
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

  const intentNow = async () => (await specApi.standing(project, id)).record
  /** The person's one gesture, over the card as they have it in front. */
  const agree = async (then: AgreeInput['then'], more: Partial<AgreeInput> = {}) => specApi.agree(project, id, { then, seen: (await specApi.standing(project, id)).summary.intent!.version, ...more })

  it('opens on a mission whose Intent is read and only waits for the person\'s yes', async () => {
    const { conversation: mission, messages } = await getAgentConversation(conversation)
    expect(mission.title).toBe('Exportar clientes a CSV')
    expect(messages).toHaveLength(2)
    expect(await specApi.ofConversation(project, conversation)).toMatchObject({ id, state: 'intent', summary: { marks: 0, criteria: { total: 3, accepted: 0 }, intent: { stage: 'ready', asks: 1 } } })
    // What the reading asked was already answered in the project: it never reached them.
    expect((await intentNow()).marks).toMatchObject([{ state: 'resolved', settled: { by: 'agent', where: 'src/hooks/useCustomers.ts' } }])
  })

  it('takes the recommended answer with their yes, and says so', async () => {
    const recommended = (await intentNow()).openQuestions[0]!.options!.find(option => option.recommended)!.text
    expect(await agree('save')).toMatchObject({ record: { state: 'saved', openQuestions: [{ answer: recommended, settledBy: 'recommended' }] }, summary: { criteria: { total: 3, accepted: 3 } }, took: [{ answer: recommended }] })
  })

  it('another answer, or another way, changes what has to be true', async () => {
    const before = await intentNow()
    await specApi.changeItem(project, id, { question: 0, asked: before.openQuestions[0]!.question, option: 1 })
    await specApi.changeItem(project, id, { decision: before.decisions[0]!.id, turn: true })
    const after = await intentNow()
    expect(after.criteria.map(({ id: key }) => key)).toEqual(['C1', 'C2', 'C3', 'C4'])
    expect(after.criteria[1]!.text).toContain('los 2140')
    expect(after.criteria[3]!.text).toBe('Los valores van separados por comas.')
    expect((await agree('save')).record.criteria[1]).toMatchObject({ text: after.criteria[1]!.text, accepted: true })
  })

  it('does not take a yes to something they did not see', async () => {
    const { version } = (await specApi.standing(project, id)).summary.intent!
    await specApi.editIntent(project, id, { title: 'Otra cosa' })
    const refusal = await specApi.agree(project, id, { then: 'live', seen: version }).catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(SpecRefusal)
    expect(refusal).toMatchObject({ code: 'changed-since', status: 409 })
    expect((await intentNow()).state).toBe('intent')
  })

  it('is built live up to the person\'s word, then delivered and merged', async () => {
    expect(await agree('live')).toMatchObject({ started: { mode: 'live', conversationId: conversation } })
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

  it('starts a plan with the person from its first Spec, and one that asks them something waits for its turn', async () => {
    const later = 77, at = new Date().toISOString(), question = '¿Quién puede importar?'
    const imports = defineIntent(setRepositories(newIntent(later, at), [DEMO_REPOSITORY.id], at), { title: 'Importar clientes', problem: 'Se copian a mano.', outcome: 'Entran desde un archivo.', criteria: [{ text: 'Se lee un CSV.' }], openQuestions: [{ question }] }, 'agent', at)
    demoServer.open({ ...scene, records: [...scene.records, alreadyRead(imports, { reader: () => [] }, at)], tickets: [...scene.tickets, cardOf(imports)] }, { pace: 0 })
    const { chain } = await requestJson<{ chain: SpecChain }>(`/api/projects/${project}/spec-chains`, { method: 'POST', body: JSON.stringify({ name: 'Clientes', specs: [id, later], conversationId: conversation }) })
    expect(chain.intent).toMatchObject({ stage: 'asks', asks: 2, first: { id, stage: 'ready', asks: 1 } })
    const { chain: agreed, started, asks } = await specApi.agreeChain(project, chain.id, { then: 'live', seen: chain.intent!.version })
    expect([started, asks, agreed.state, agreed.members.map(({ state }) => state)]).toEqual([{ mode: 'live', conversationId: conversation }, [{ spec: later, question }], 'running', ['building', 'intent']])
    await until(() => !missionWorld.busy(conversation))
    await specApi.deliver(project, id)
    expect((await specApi.chains(project))[0]).toMatchObject({ standing: 'asks', current: later })
  })

  it('left alone it has a mission of its own, and delivers by itself', async () => {
    const { started } = await agree('alone')
    expect(started).toMatchObject({ mode: 'alone' })
    expect(started!.conversationId).not.toBe(conversation)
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
    await agree('alone')
    await until(async () => (await specApi.standing(project, id)).record.state === 'delivered')
  })

  it('still delivers when the person said which criteria are theirs to judge', async () => {
    const { record } = await specApi.standing(project, id)
    await specApi.editIntent(project, id, { criteria: record.criteria.map(({ id: key, text, kind }) => ({ id: key, text, kind: kind === 'judgement' ? 'checkable' as const : 'judgement' as const })) })
    await agree('alone')
    await until(async () => (await specApi.standing(project, id)).record.state === 'delivered')
    const { proofs } = (await specApi.standing(project, id)).record
    expect(Object.fromEntries(proofs.map(({ criterionId, kind }) => [criterionId, kind]))).toEqual({ C1: 'note', C2: 'note', C3: 'test' })
  })

  it.each(['live', 'alone'] as const)('takes back a yes (%s) while nothing is built, and gives the Intent again where it was defined', async then => {
    // Slow enough to be caught before its first change.
    demoServer.open(sceneFor('intent', 'es'), { pace: 1 })
    const { started } = await agree(then)
    expect(await specApi.standing(project, id)).toMatchObject({ undoable: true, record: { state: 'building' } })
    expect((await specApi.undoAgree(project, id)).record).toMatchObject({ state: 'intent', conversationId: conversation })
    await until(() => !missionWorld.busy(started!.conversationId))
    // Its agent stopped where it was: nothing was built.
    expect(await specApi.ofConversation(project, conversation)).toMatchObject({ id, state: 'intent', summary: { intent: { stage: 'ready', asks: 1 } } })
    if (then === 'alone') expect((await getAgentConversation(started!.conversationId)).conversation.archivedAt).toBeTruthy()
  })

  it.each(['live', 'alone'] as const)('takes back only the start (%s) of one that was saved before, and its yes after that', async mode => {
    demoServer.open(sceneFor('intent', 'es'), { pace: 1 })
    await agree('save')
    await specApi.start(project, id, mode, conversation)
    expect(await specApi.standing(project, id)).toMatchObject({ undoable: true, record: { state: 'building' } })
    expect((await specApi.undoAgree(project, id)).record).toMatchObject({ state: 'saved', conversationId: conversation })
    await until(() => !missionWorld.busy(conversation))
    expect(await specApi.standing(project, id)).toMatchObject({ undoable: true, record: { state: 'saved' } })
    expect((await specApi.undoAgree(project, id)).record.state).toBe('intent')
  })

  it('is in the inbox while it waits for the person, and no longer once they have said yes', async () => {
    const waiting = async () => (await fetchInbox()).items.filter(({ specId }) => specId === id)
    const { title } = await intentNow()
    expect(await waiting()).toMatchObject([{ kind: 'intent', title, action: 'open-spec', conversationId: conversation, intent: { asks: 0 } }])
    await agree('save')
    expect(await waiting()).toEqual([])
  })

  it('does not take back what is already being built', async () => {
    await agree('live')
    await until(async () => (await specApi.standing(project, id)).record.proofs.length > 0)
    expect((await specApi.standing(project, id)).undoable).toBeUndefined()
    expect(await specApi.undoAgree(project, id).catch((error: unknown) => error)).toMatchObject({ code: 'being-built' })
  })

  it('reads again by itself what the person changed by hand', async () => {
    await specApi.editIntent(project, id, { outcome: 'Soporte descarga la lista.' })
    expect((await specApi.standing(project, id)).summary.intent).toMatchObject({ stage: 'unread' })
    await until(async () => (await specApi.standing(project, id)).summary.intent!.stage === 'ready')
  })

  it('keeps a yes given while it is read, and goes on with it by itself, unless they think better of it', async () => {
    demoServer.open(sceneFor('intent', 'es'), { pace: 0.03 })
    const changed = async (title: string) => { await specApi.editIntent(project, id, { title }); expect((await specApi.standing(project, id)).summary.intent!.stage).not.toBe('ready') }
    await changed('Exportar los clientes')
    expect(await agree('live')).toMatchObject({ kept: { then: 'live' }, record: { state: 'intent' } })
    expect((await specApi.undoAgree(project, id, { waiting: true })).kept).toBeNull()
    await until(async () => (await specApi.standing(project, id)).summary.intent!.stage === 'ready')
    expect((await intentNow()).state).toBe('intent')

    await changed('Exportar clientes a un archivo')
    expect(await agree('live')).toMatchObject({ kept: { then: 'live' } })
    await until(async () => (await intentNow()).state === 'building')
    expect(await specApi.standing(project, id)).toMatchObject({ kept: null, record: { title: 'Exportar clientes a un archivo', mode: 'live' } })
  })

  it('puts what the person asks after the delivery in the Spec, in their words, before it is built', async () => {
    await agree('alone')
    await until(async () => (await specApi.rails(project)).rails[0]!.standing === 'delivered')
    const { conversationId } = await intentNow(), asks = 'Pon la fecha en el nombre del archivo'
    await sendAgentMessage(conversationId!, asks)
    await until(() => !missionWorld.busy(conversationId!))
    const standing = await specApi.standing(project, id)
    expect(standing.record.amendments).toMatchObject([{ change: 'added', by: 'person', state: 'applied', criterionId: 'C4', said: { text: asks } }])
    expect(standing.record.proofs.map(proof => proof.criterionId)).toContain('C4')
    // Only the review of what is new is missing, which delivering it asks for.
    expect(standing).toMatchObject({ gaps: [{ kind: 'review' }], undelivered: true })
    expect((await specApi.deliver(project, id)).delivered).toBe(true)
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
    await agree('save')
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
