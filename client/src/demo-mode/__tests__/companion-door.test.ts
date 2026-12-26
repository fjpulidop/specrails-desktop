import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDemoFetchInterceptor } from '../demo-api'
import { openCompanionDoor } from '../companion/door'
import type { CompanionDoor, PhoneFrame } from '../companion/protocol'
import { agentSession } from '../world/agent-session'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { specWorld } from '../world/spec-world'
import { DEMO_PROJECT } from '../world/project'
import { cloudSceneText } from '../world/scenes/cloud-text'
import { companionSceneText } from '../world/scenes/companion-text'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = DEMO_PROJECT.id
type Envelope = { ok: boolean; summary: string; data: Record<string, never>; error?: { code: string; message: string } }

let door: CompanionDoor, sent: Array<PhoneFrame & Record<string, unknown>>
/** One request as the phone's `RpcChannel` sends it. */
async function rpc(method: string, path: string, body?: unknown): Promise<{ status: number; json: Envelope & Record<string, unknown> }> {
  const id = `r${Math.random()}`
  door.receive({ type: 'rpc', id, method, path, body })
  for (let tries = 0; tries < 400; tries++) {
    const answer = sent.find(frame => frame.type === 'rpc_result' && frame.id === id)
    if (answer) return answer as never
    await new Promise(resolve => { setTimeout(resolve, 5) })
  }
  throw new Error(`No answer to ${method} ${path}`)
}
const call = async (tool: string, args: Record<string, unknown>) => (await rpc('POST', `/v1/mcp/${tool}`, { ...args, lang: 'es' })).json
const record = (op: string, args: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => call('specrails_specs', { action: 'record', project, ...args, options: { op, ...options } })

describe('the phone beside the demo', () => {
  beforeEach(() => {
    installDemoFetchInterceptor()
    demoServer.open(sceneFor('companion', 'es'), { pace: 0 })
    sent = []
    door = openCompanionDoor(frame => { sent.push(frame as never) })
  })
  afterEach(() => { door.close(); agentSession.reset(undefined); missionWorld.reset(); window.fetch = original })

  it.each([
    ['specrails_overview', { action: 'app' }],
    ['specrails_overview', { action: 'project', project }],
    ['specrails_projects', { action: 'list', view: 'detail', limit: 100 }],
    ['specrails_projects', { action: 'get', project }],
    ['specrails_projects', { action: 'repositories', project }],
    ['specrails_inbox', { action: 'list', view: 'detail', limit: 100 }],
    ['specrails_missions', { action: 'list', filter: { project }, limit: 100, options: { view: 'mobile' } }],
    ['specrails_missions', { action: 'list', limit: 50 }],
    ['specrails_missions', { action: 'trash', project }],
    ['specrails_specs', { action: 'list', project, filter: { status: 'all' }, limit: 100 }],
    ['specrails_specs', { action: 'get', project, ref: '47', view: 'detail', fields: ['criteria'] }],
    ['specrails_specs', { action: 'trash', project }],
    ['specrails_specs', { action: 'record', project }],
    ['specrails_specs', { action: 'record', project, ref: '48', options: { op: 'state' } }],
    ['specrails_specs', { action: 'record', project, options: { op: 'summaries' } }],
    ['specrails_specs', { action: 'record', project, options: { op: 'rails' } }],
    ['specrails_specs', { action: 'record', project, options: { op: 'chains' } }],
    ['specrails_specs', { action: 'record', project, ref: '47', options: { op: 'merge_state' } }],
    ['specrails_insights', { action: 'spend', project, since: '30d', view: 'detail' }],
    ['specrails_insights', { action: 'spend', since: 'today' }],
    ['specrails_insights', { action: 'usage' }],
    ['specrails_insights', { action: 'quota' }],
    ['specrails_insights', { action: 'limits', project }],
    ['specrails_providers', { action: 'models', provider: 'claude' }],
    ['specrails_settings', { action: 'get', project, options: { sections: ['agent_instructions', 'verification', 'subagents', 'branch', 'env', 'budget', 'telemetry', 'rules'] } }],
    ['specrails_system', { action: 'continuity' }],
  ])('%s %o', async (tool, args) => {
    const answer = await call(tool, args)
    expect(answer.error).toBeUndefined()
    expect(answer.ok).toBe(true)
  })

  it('reads the code of a project, as the computer shows it', async () => {
    const code = async (args: Record<string, unknown>) => (await call('specrails_integrations', { project, ...args })).data as Record<string, unknown>
    expect((await code({ action: 'code_tree', options: { filter: 'all', dir: '.' }, limit: 200 })).items).toEqual(expect.arrayContaining([{ path: 'src/pages', kind: 'dir' }, { path: 'src/pages/OrderList.tsx', kind: 'file' }]))
    expect((await code({ action: 'code_find', query: 'orderlist', limit: 8 })).items).toEqual([expect.objectContaining({ path: 'src/pages/OrderList.tsx' })])
    const file = await code({ action: 'code_read', path: 'src/pages/OrderList.tsx', options: { startLine: 1, startColumn: 1 } })
    expect(file.content).toContain('export function OrderList')
    expect(file.totalLines).toBe(String(file.content).split('\n').length)
  })

  it('says what this Desktop serves', async () => {
    const { status, json } = await rpc('GET', '/v1/capabilities')
    expect(status).toBe(200)
    expect(json).toMatchObject({ protocolVersion: 3, features: { missions: true, codeExplorer: true } })
  })

  it('knows what another computer of the person has, and goes on here with it', async () => {
    const elsewhere = async (): Promise<unknown[]> => {
      const { items } = (await call('specrails_specs', { action: 'list', project, filter: { status: 'all' }, limit: 100 })).data as unknown as { items: Array<{ id: number; hold?: { kind: string; reason: string } }> }
      return items.flatMap(({ id, hold }) => hold ? [[id, hold.kind, hold.reason.includes(cloudSceneText('es').laptop)]] : [])
    }
    expect(await elsewhere()).toEqual([])
    const scene = sceneFor('cloud', 'es')
    expect(scene.phone).toBe(true)
    demoServer.open(scene, { pace: 0 })
    expect(await elsewhere()).toEqual([[55, 'elsewhere', true], [56, 'elsewhere', true]])
    const mission = 'mission:demo-mission-56'
    expect((await call('specrails_missions', { action: 'send', ref: mission, message: 'Lo paga la tienda' })).error).toMatchObject({ code: 'conflict', backendCode: 'mission-elsewhere' })
    // From the phone too it goes on here, once the person says yes.
    const asked = (await call('specrails_projects', { action: 'profiles', ref: mission, options: { op: 'continue_mission' } })).error as unknown as { code: string; resend: { tool: string; args: Record<string, unknown> } }
    expect(asked.code).toBe('confirmation_required')
    expect((await call(asked.resend.tool, asked.resend.args)).ok).toBe(true)
    expect(await elsewhere()).toEqual([[55, 'elsewhere', true]])
    expect((await call('specrails_missions', { action: 'send', ref: mission, message: 'Lo paga la tienda' })).ok).toBe(true)
  })

  it('hears an answer while it is written, a part at a time', async () => {
    const mission = 'demo-mission-55'
    demoServer.open(sceneFor('companion', 'es'), { pace: 0.3 })
    door.receive({ type: 'subscribe', projects: [project], topics: ['missions'] } as never)
    door.receive({ type: 'watch_missions', conversationIds: [mission] } as never)
    expect((await call('specrails_missions', { action: 'send', ref: `mission:${mission}`, message: 'El precio de hoy' })).error).toBeUndefined()
    await vi.waitFor(() => expect(missionWorld.busy(mission)).toBe(false), 10_000)
    const parts = sent.filter(({ event, messageId }) => event === 'agent_stream' && messageId === missionWorld.messages(mission).slice(-1)[0]!.id)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.map(({ delta }) => delta).join('')).toBe(missionWorld.messages(mission).slice(-1)[0]!.content)
  })

  it('hears each thing that the agent does, also before it has said a word', async () => {
    const mission = 'demo-mission-55'
    demoServer.open(sceneFor('companion', 'es'))
    door.receive({ type: 'subscribe', projects: [project], topics: ['missions'] } as never)
    door.receive({ type: 'watch_missions', conversationIds: [mission] } as never)
    void missionWorld.automatic(mission, 'q1', 'Sigue', async stage => {
      await stage.tool({ tool: 'Read', input: 'src/orders/export.ts', ms: 1 })
      await stage.tool({ tool: 'Bash', input: 'npm test', ms: 60_000 })
    })
    // The second one begins right after the first ends, and lasts.
    await vi.waitFor(() => expect(sent.filter(({ event }) => event === 'agent_tool').map(({ do: kind }) => kind)).toEqual(['read', 'run']), 3_000)
    missionWorld.abort(mission)
  })

  it('agrees to an Intent in one press, told first what goes with it, and it is built', async () => {
    const mission = 'demo-mission-55'
    expect((await call('specrails_missions', { action: 'send', ref: `mission:${mission}`, message: 'El precio de hoy' })).error).toBeUndefined()
    await vi.waitFor(() => expect(missionWorld.busy(mission)).toBe(false))
    const { version: seen } = ((await record('state', { ref: '55' })).data as unknown as { summary: { intent: { version: string } } }).summary.intent
    expect((await record('agree', { ref: '55' }, { then: 'alone', seen: 'another' })).error).toMatchObject({ backendCode: 'changed-since' })
    const asked = (await record('agree', { ref: '55' }, { then: 'alone', seen })).error as unknown as { code: string; preview: { effect: string; version: string }; resend: { tool: string; args: Record<string, unknown> } }
    expect(asked).toMatchObject({ code: 'confirmation_required', preview: { version: seen } })
    for (const { text } of specWorld.get(55)!.criteria) expect(asked.preview.effect).toContain(text)
    expect(specWorld.get(55)?.state).toBe('intent')
    expect((await call(asked.resend.tool, asked.resend.args)).error).toBeUndefined()
    await vi.waitFor(() => expect(specWorld.get(55)?.state).toBe('delivered'))
  })

  it('answers the agent, saves its Intent, builds it and merges, as the computer would see it', async () => {
    const mission = 'demo-mission-55'
    door.receive({ type: 'subscribe', projects: [project], topics: ['missions', 'tickets', 'rails', 'inbox'] } as never)
    door.receive({ type: 'watch_missions', conversationIds: [mission] } as never)
    expect((await call('specrails_missions', { action: 'send', ref: `mission:${mission}`, message: 'El precio de hoy' })).error).toBeUndefined()
    await vi.waitFor(() => expect(missionWorld.busy(mission)).toBe(false))
    const opened = await call('specrails_missions', { action: 'get', ref: `mission:${mission}`, options: { view: 'mobile' } })
    expect(JSON.stringify(opened.data)).toContain(companionSceneText('es').understood.slice(0, 20))
    expect(sent.filter(({ type, event }) => type === 'mission.updated' && event === 'agent_stream').map(({ delta }) => delta).join('')).toContain('El Intent está listo')
    expect((await record('accept', { ref: '55' })).ok).toBe(true)
    expect((await record('save', { ref: '55' })).ok).toBe(true)
    expect((await record('start', { ref: '55' }, { mode: 'alone' })).ok).toBe(true)
    await vi.waitFor(() => expect(specWorld.get(55)?.state).toBe('delivered'))
    // The whole Spec, not cut to an agent's reading size: the phone shows each criterion with its proof.
    const delivered = (await record('state', { ref: '55' })).data as unknown as { record: { proofs: unknown[]; reviews: unknown[]; criteria: unknown[] }; gaps: unknown[] }
    expect([delivered.record.criteria.length, delivered.record.proofs.length, delivered.record.reviews.length]).toEqual([2, 2, 1])
    const asked = await record('merge', { ref: '55' })
    // What cannot be undone waits for the person's yes, as on any phone.
    expect(asked.error?.code).toBe('confirmation_required')
    const { tool, args } = (asked.error as unknown as { resend: { tool: string; args: Record<string, unknown> } }).resend
    expect((await call(tool, args)).ok).toBe(true)
    expect(specWorld.get(55)?.state).toBe('closed')
    // The phone was told of every change without asking.
    expect(sent.map(({ type }) => type)).toEqual(expect.arrayContaining(['mission.updated', 'spec_record_updated', 'ticket_updated', 'inbox.changed']))
  })
})
