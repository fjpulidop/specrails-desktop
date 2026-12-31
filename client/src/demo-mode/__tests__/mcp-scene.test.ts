import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { specApi } from '../../features/specs/lib/spec-record-api'
import { installDemoFetchInterceptor } from '../demo-api'
import { agentSession, type SessionLine } from '../world/agent-session'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'
import { mcpSceneText } from '../world/scenes/mcp-text'

const original = window.fetch
const project = DEMO_PROJECT.id
const { ask } = mcpSceneText('es')
const until = async (reached: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 1_000; tries++) { if (reached()) return; await new Promise(resolve => { setTimeout(resolve, 5) }) }
  throw new Error('It never got there')
}
const of = <Kind extends SessionLine['kind']>(kind: Kind) => agentSession.state.lines.filter((line): line is Extract<SessionLine, { kind: Kind }> & { id: number } => line.kind === kind)
const last = () => agentSession.state.lines[agentSession.state.lines.length - 1]

describe('the MCP scene', () => {
  beforeEach(() => { installDemoFetchInterceptor(); demoServer.open(sceneFor('mcp', 'es'), { pace: 0 }) })
  afterEach(() => { agentSession.reset(undefined); missionWorld.reset(); window.fetch = original })

  it('launches the chain from the terminal, follows it, and leaves what it did in a mission', async () => {
    expect(agentSession.state).toMatchObject({ project: 'my-saas-app', busy: false, suggestions: [{ text: ask.launch }, { text: ask.idea }, { text: ask.waiting }] })
    await agentSession.prompt(ask.launch)
    expect((await specApi.chains(project))[0]).toMatchObject({ id: 'K1', state: 'done', standing: 'done' })
    expect(of('call').map(({ tool }) => tool)).toEqual(['specrails_specs', 'specrails_specs', 'specrails_wait', 'specrails_wait', 'specrails_wait', 'specrails_wait'])
    expect(of('call')[0]!.args).toContain('lang: "es"')
    expect(of('call')[1]!.args).not.toContain('lang')
    // The server's own sentences, in the visitor's language.
    expect(of('result').map(({ text }) => text)).toEqual(['1 cadena en my-saas-app.', 'Cadena Avisos de pedidos: 0 de 3 Specs terminadas.', 'spec:my-saas-app/51 está Entregada.', 'spec:my-saas-app/52 está Entregada.', 'spec:my-saas-app/53 está Entregada.', 'chain:my-saas-app/K1 está Hecha.'])
    expect(last()).toMatchObject({ kind: 'say', text: expect.stringContaining('#140') })
    const kept = missionWorld.list().find(mission => mission.origin === 'mcp')!
    expect(kept).toMatchObject({ title: 'MCP · claude-code', origin_client: 'claude-code' })
    // Only what changes something is kept: the list and the waits are not.
    expect(missionWorld.messages(kept.id).map(row => JSON.parse(row.content))).toMatchObject([{ kind: 'mcp-action', tool: 'specrails_specs', action: 'record' }])
    expect(agentSession.state.suggestions[0]).toMatchObject({ id: 'mergeChain' })
  })

  it('merges only when the person says yes in the client\'s own question', async () => {
    const refused = agentSession.prompt(ask.mergeInvoice)
    await until(() => last()?.kind === 'confirm')
    expect(last()).toMatchObject({ text: expect.stringMatching(/pull\/131 en main .*No se puede deshacer\. ¿Adelante\?/), yes: 'Sí, adelante' })
    agentSession.answer(false)
    await refused
    expect((await specApi.standing(project, 47)).record.state).toBe('delivered')
    const agreed = agentSession.prompt(ask.mergeInvoice)
    await until(() => last()?.kind === 'confirm')
    agentSession.answer(true)
    await agreed
    expect((await specApi.standing(project, 47)).record.state).toBe('closed')
    expect(of('result').at(-1)!.text).toBe('spec:my-saas-app/47: 1 pull request(s) fusionadas, 1 Spec(s) cerradas.')
  })

  /** Asks for the build and answers the client's question. Returns what the question said. */
  const answering = async (yes: boolean): Promise<string> => { const asked = agentSession.prompt(ask.build); await until(() => last()?.kind === 'confirm'); const { text } = of('confirm').at(-1)!; agentSession.answer(yes); await asked; return text }

  it('turns an idea into an Intent in a mission, and into a Spec that builds itself', async () => {
    await agentSession.prompt(ask.idea)
    expect(await specApi.standing(project, 55)).toMatchObject({ record: { state: 'intent', title: 'Repetir un pedido anterior' }, summary: { intent: { stage: 'ready', asks: 0 } } })
    expect(missionWorld.list().find(mission => mission.title === 'Repetir un pedido anterior')).toMatchObject({ origin: 'mcp' })
    // The yes is theirs, given in the client's own question with all it takes. A no changes nothing.
    const { record } = await specApi.standing(project, 55), question = await answering(false)
    for (const said of [record.outcome, ...record.criteria.map(({ text }) => text), 'Puedes deshacerlo mientras no se haya construido nada.']) expect(question).toContain(said)
    expect((await specApi.standing(project, 55)).record.state).toBe('intent')
    expect(last()).toMatchObject({ kind: 'say', text: mcpSceneText('es').build.declined })
    await answering(true)
    // One yes is one call: accepted, saved and left on a rail.
    expect(of('call').flatMap(({ args }) => /"op":"(\w+)"/.exec(args)?.[1] ?? []).filter(op => op !== 'state')).toEqual(['agree', 'agree'])
    expect(of('result').map(({ text }) => text)).toContain('spec:my-saas-app/55 se ha guardado y se construye por su cuenta.')
    expect((await specApi.standing(project, 55)).record).toMatchObject({ state: 'delivered', mode: 'alone' })
    expect(last()).toMatchObject({ text: expect.stringContaining('#136') })
  })

  it('offers to merge what it built once its checks have passed, not before', async () => {
    demoServer.open(sceneFor('mcp', 'es'), { pace: 0.01 })
    await agentSession.prompt(ask.idea)
    await answering(true)
    expect(agentSession.state.suggestions[0]).toMatchObject({ id: 'mergeAgain' })
    expect(await specApi.mergeState(project, 55)).toMatchObject({ state: 'ready' })
    expect(of('result').at(-1)!.text).toBe('spec:my-saas-app/55 está Entregada.')
  })

  it('says what waits for the person, and answers anything else honestly', async () => {
    await agentSession.prompt(ask.waiting)
    expect(of('result').map(({ text }) => text)).toEqual(['1 cosa requiere a la persona: «Probar pagos con tarjeta» en my-saas-app.', 'Fusión de spec:my-saas-app/47: ready.'])
    expect(last()).toMatchObject({ text: expect.stringContaining('PAYMENTS_TEST_KEY') })
    await agentSession.prompt('¿Qué tiempo hace?')
    expect(last()).toMatchObject({ kind: 'say', text: mcpSceneText('es').anything })
  })
})
