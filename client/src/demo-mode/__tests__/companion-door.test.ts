import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDemoFetchInterceptor } from '../demo-api'
import { openCompanionDoor } from '../companion/door'
import type { CompanionDoor, PhoneFrame } from '../companion/protocol'
import { agentSession } from '../world/agent-session'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { specWorld } from '../world/spec-world'
import { DEMO_PROJECT } from '../world/project'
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

  it('says what this Desktop serves', async () => {
    const { status, json } = await rpc('GET', '/v1/capabilities')
    expect(status).toBe(200)
    expect(json).toMatchObject({ protocolVersion: 3, features: { missions: true, codeExplorer: false } })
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

  it('answers the agent, saves its Intent, builds it and merges, as the computer would see it', async () => {
    const mission = 'demo-mission-55'
    door.receive({ type: 'subscribe', projects: [project], topics: ['missions', 'tickets', 'rails', 'inbox'] } as never)
    door.receive({ type: 'watch_missions', conversationIds: [mission] } as never)
    expect((await call('specrails_missions', { action: 'send', ref: `mission:${mission}`, message: 'El precio de hoy' })).error).toBeUndefined()
    await vi.waitFor(() => expect(missionWorld.busy(mission)).toBe(false))
    const opened = await call('specrails_missions', { action: 'get', ref: `mission:${mission}`, options: { view: 'mobile' } })
    expect(JSON.stringify(opened.data)).toContain(companionSceneText('es').understood.slice(0, 20))
    expect(sent.filter(({ type, event }) => type === 'mission.updated' && event === 'agent_stream').map(({ delta }) => delta).join('')).toContain('El Intent está escrito')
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
