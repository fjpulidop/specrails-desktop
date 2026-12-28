import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-missions-elsewhere-test-token' }))
import { Router } from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createDesktopRouter } from '../../../desktop-router'
import { addAgentMessage, createAgentConversation, getAgentConversation } from '../../../modules/agents/runtime/agent-store'
import { bindMissionHomes, MISSION_ELSEWHERE, setMissionHome } from '../../../modules/agents/runtime/mission-home'
import { MoreComes } from '../../../modules/cloud-profiles/runtime/refusal'
import { CloudError } from '../../../modules/cloud-profiles/runtime/service'
import type { AgentChatManager } from '../../../modules/missions/runtime/agent-chat-manager'
import { setAgentChatManager } from '../../../modules/missions/runtime/agent-chat-registry'
import { createAgentChatRouter } from '../../../modules/missions/runtime/agent-chat-router'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { registerV2Surface } from '../index'
import { ANA, BEA, createCloudStub, signedInView, type CloudStub } from './__fixtures__/cloud-stub'
import { connectFormClient } from './__fixtures__/form-client'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'
import { clockText } from '../core/lang'

// A mission that another of the person's computers has, end to end: the tool, the app's own mission routes with their
// gate over a real database, and the route that goes on with it here over a cloud that the test writes.

let h: Harness
let desktop: FakeDesktop
let client: Client
let cloud: CloudStub
let mission: string
let ref: string
/** What the manager was asked to do in a mission: nothing, whatever the tool tried. */
let reached: string[]

const SINCE = '2026-12-21T09:12:30.000Z'
const READS: Record<string, () => unknown> = {
  isBusy: () => false, pendingMessages: () => [], conversationLive: () => ({ isStreaming: false, streamingText: '' }), supervisorState: () => ({ hold: null, lastHeal: null }),
  missionPlanReminder: () => ({ settings: {}, overrides: {} }), sessionState: () => null, limitContinueAt: () => null, networkWait: () => null, activeTurns: () => ({ turns: [], sessions: [] }),
  isFlowActive: () => false, notifyConversationCreated: () => {}, notifyTitle: () => {}, closeCoreSession: async () => {}, upsertSystemRow: () => null, sessionRenewal: () => ({ state: () => null }), cutTurnsRead: async () => {},
}
const manager = new Proxy({}, { get: (_target, name) => READS[String(name)] ?? ((id: unknown) => { reached.push(`${String(name)} ${String(id)}`); return null }) }) as AgentChatManager

beforeEach(async () => {
  vi.stubEnv('SPECRAILS_CLOUD_PROFILES', 'true')
  reached = []
  cloud = createCloudStub(CloudError)
  bindMissionHomes({ isHere: (id) => id === ANA, nameOf: (id) => cloud.view.computers.find((item) => item.id === id)?.name ?? '' })
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }] })
  setAgentChatManager(manager)
  desktop = await startDesktop(h, (registry) => Router().use('/agent', createAgentChatRouter({ manager, desktopDb: h.db })).use(createDesktopRouter(registry, vi.fn(), undefined, { cloudProfiles: () => cloud.service })))
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
  mission = createAgentConversation(h.db, { title: 'Checkout', provider: 'claude', pinnedProjectId: 'p1' }).id
  ref = `mission:${mission}`
  addAgentMessage(h.db, { conversationId: mission, role: 'user', content: 'Build the checkout.' })
  addAgentMessage(h.db, { conversationId: mission, role: 'assistant', content: 'Which way?\n\n```options\nCards\nInvoices\n```' })
  setMissionHome(h.db, mission, BEA)
})
afterEach(async () => { await client.close(); await desktop.close(); setAgentChatManager(null as never); bindMissionHomes(null); vi.unstubAllEnvs() })

const missions = async (args: Record<string, unknown>) => (await call(client, 'specrails_missions', args)).envelope
const goOn = async (args: Record<string, unknown> = {}) => (await call(client, 'specrails_projects', { action: 'profiles', ref, options: { op: 'continue_mission' }, ...args })).envelope
const offers = (envelope: Record<string, any>): string[] => envelope.state.offers.map((offer: { id: string }) => offer.id)

describe('a mission that another computer has', () => {
  it('says which one in the lists and in itself, and offers only what can be done from here', async () => {
    const own = createAgentConversation(h.db, { title: 'Here', provider: 'claude', pinnedProjectId: 'p1' }).id
    const listed = await missions({ action: 'list', project: 'shop-api' })
    const rows = Object.fromEntries(listed.data.items.map((item: { ref: string }) => [item.ref, item]))
    expect(rows[ref]).toMatchObject({ status: 'idle', elsewhere: { computer: 'Tower' } })
    expect(rows[`mission:${own}`]).not.toHaveProperty('elsewhere')

    const { data, state, untrusted } = await missions({ action: 'get', ref })
    expect(data.elsewhere).toEqual({ computer: 'Tower' })
    // Its question is answered there.
    expect(data).not.toHaveProperty('pendingCards')
    expect(state).toMatchObject({ status: 'succeeded', hold: { kind: 'elsewhere', reason: 'This mission is on Tower, another computer: here it can only be read until it is continued on this computer.' } })
    expect(state.offers).toMatchObject([{ id: 'continue_here', label: 'Continue here', call: { tool: 'specrails_projects', args: { action: 'profiles', ref, options: { op: 'continue_mission' } } } }])
    for (const field of ['/data/elsewhere/computer', '/state/hold/reason', '/state/offers/0/effect']) expect((untrusted as string[]).some((pattern) => matchesPointer(pattern, field)), field).toBe(true)
    expect((await missions({ action: 'search', query: 'checkout' })).data.items).toMatchObject([{ ref, elsewhere: { computer: 'Tower' } }])
  })

  it('says since when its agent works there, in the language of the person', async () => {
    setMissionHome(h.db, mission, BEA, SINCE)
    expect((await missions({ action: 'list' })).data.items[0].elsewhere).toEqual({ computer: 'Tower', workingSince: '2026-12-21T09:12Z' })
    const { state } = await missions({ action: 'get', ref, lang: 'es' })
    expect(state).toMatchObject({ status: 'running', hold: { reason: `Su agente está trabajando en Tower, otro ordenador, desde ${clockText('es', '2026-12-21T09:12:00.000Z')}: aquí solo se puede leer hasta que se siga en este ordenador.` } })
    expect(state.offers[0].label).toBe('Seguir aquí')
  })

  it('one whose computer left the account, and one that is on its way here, are said as they are', async () => {
    setMissionHome(h.db, mission, 'a computer that left')
    expect((await missions({ action: 'get', ref })).state.hold.reason).toContain('on another computer')
    setMissionHome(h.db, mission, ANA)
    const coming = await missions({ action: 'get', ref })
    expect(coming.data.elsewhere).toEqual({ computer: 'Laptop', coming: true })
    expect(coming.state).toMatchObject({ status: 'waiting', hold: { reason: 'It is on its way; nothing can be said in it until it is on this computer.' }, offers: [] })
    expect((await missions({ action: 'send', ref, message: 'Go on' })).error).toMatchObject({ backendCode: MISSION_ELSEWHERE, message: expect.stringContaining('try again in a moment'), next: [{ args: { options: { op: 'sync' } } }] })
  })

  it('the phone is told too, and nothing in it is left to decide', async () => {
    setMissionHome(h.db, mission, BEA, SINCE)
    expect((await missions({ action: 'get', ref, options: { view: 'mobile', cards: 'all' } })).data).toMatchObject({ conversation: { elsewhere: { name: 'Tower', workingSince: SINCE } }, cards: [] })
    expect((await missions({ action: 'list', project: 'shop-api', options: { view: 'mobile' } })).data.items[0]).toMatchObject({ ref, elsewhere: { name: 'Tower' }, isStreaming: false })
  })
})

describe('a mission whose computer is not seen any more', () => {
  const seen = (lastSeenAt: string | null): void => {
    cloud.view = signedInView({ computers: signedInView().computers.flatMap((item) => (item.id !== BEA ? [item] : lastSeenAt ? [{ ...item, lastSeenAt }] : [])) })
    bindMissionHomes({ isHere: (id) => id === ANA, nameOf: () => 'Tower', isGone: () => true })
    setMissionHome(h.db, mission, BEA, SINCE)
  }
  it('is not said to be worked on there: in the lists, in itself or on the phone', async () => {
    seen('2026-12-20T08:00:00.000Z')
    expect((await missions({ action: 'list' })).data.items[0].elsewhere).toEqual({ computer: 'Tower' })
    const { data, state } = await missions({ action: 'get', ref })
    expect([data.elsewhere, state.status, state.hold.reason]).toEqual([{ computer: 'Tower' }, 'succeeded', expect.stringMatching(/^This mission is on Tower/)])
    const phone = await missions({ action: 'get', ref, options: { view: 'mobile', cards: 'all' } })
    expect(phone.data.conversation.elsewhere).toEqual({ name: 'Tower', computerId: BEA })
  })
  it('is asked about all the same before going on with it, with when that computer was last seen', async () => {
    seen('2026-12-20T08:00:00.000Z')
    const { error } = await goOn()
    expect(error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringContaining(`as soon as it finds out. That computer was last seen: ${clockText('en', '2026-12-20T08:00:00.000Z')}. It changes`) } })
    seen(null)
    expect((await goOn()).error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringMatching(/as soon as it finds out\. It changes/) } })
    expect(cloud.calls).toEqual([])
  })
  it('is not told that it stops there once that computer is not in the account any more', async () => {
    seen(null)
    cloud.view = { ...cloud.view, left: [BEA] }
    cloud.comes = [{ spec: 12, title: 'Export' }]
    const { effect } = (await goOn()).error.preview as { effect: string }
    expect(effect).toMatch(/continues on this computer\. Tower, which had it, is not one of the person's computers any more: what it had not uploaded will not arrive\. Spec #12 .*Export.* comes with it\./)
    expect(effect).not.toContain('stops')
  })
})

describe('what cannot be done from here', () => {
  const REFUSED: Array<[string, Record<string, unknown>]> = [
    ['send', { message: 'Go on' }], ['ask', { message: 'Why?' }], ['abort', {}], ['renew', { confirm: 'x' }], ['network_wait', { options: { op: 'resume' } }], ['update', { model: 'opus' }], ['update', { options: { plan: { planNudge: false } } }],
    ['queue_edit', { options: { queueId: 'q1' }, message: 'other' }], ['queue_steer', { options: { queueId: 'q1' } }], ['queue_remove', { options: { queueId: 'q1' } }], ['limit_continue', { options: { at: null } }],
    ['subagents_stop', {}], ['attach', { options: { file: 'a.txt', base64: 'aG9sYQ==' } }],
  ]
  it.each(REFUSED)('%s %j is refused with the name of the computer and the way to go on here', async (action, args) => {
    const answer = await missions({ action, ref, ...args })
    if (answer.error?.code === 'confirmation_required') expect(await missions({ action, ref, ...args, confirm: answer.error.confirmToken })).toMatchObject({ error: { backendCode: MISSION_ELSEWHERE } })
    else expect(answer.error).toMatchObject({
      code: 'conflict', backendCode: MISSION_ELSEWHERE, message: expect.stringMatching(/^This mission is on Tower: here it can only be read/),
      next: [{ tool: 'specrails_projects', args: { action: 'profiles', ref, options: { op: 'continue_mission' } } }],
    })
    // Only a stop is asked here first: a turn of it may still be ending.
    expect(reached).toEqual(action === 'abort' ? [`abort ${mission}`] : [])
  })

  it('is not archived while that computer is at work in it: the same answer as for one that is live here', async () => {
    bindMissionHomes({ isHere: (id) => id === ANA, nameOf: () => 'Tower', isLive: (id) => id === mission })
    for (const action of ['archive', 'delete']) {
      const asked = await missions({ action, ref }), answer = asked.error?.code === 'confirmation_required' ? await missions({ action, ref, confirm: asked.error.confirmToken }) : asked
      expect([action, answer.ok, answer.error?.backendCode]).toEqual([action, false, 'MISSION_LIVE'])
    }
    expect(getAgentConversation(h.db, mission)!.archivedAt).toBeNull()
  })

  it('is renamed, archived and forked as any other', async () => {
    expect((await missions({ action: 'update', ref, title: 'Payments' })).ok).toBe(true)
    const fork = await missions({ action: 'branch', ref })
    expect(fork.ok).toBe(true)
    expect(getAgentConversation(h.db, String(fork.data.ref).slice('mission:'.length))!.elsewhere).toBeUndefined()
    expect((await missions({ action: 'archive', ref })).ok).toBe(true)
    expect(offers(await missions({ action: 'get', ref }))).toEqual(['continue_here', 'unarchive'])
  })
})

describe('going on with it here', () => {
  it('is done at once when nobody works there', async () => {
    cloud.then = () => { h.db.prepare('UPDATE agent_conversations SET home_computer = NULL WHERE id = ?').run(mission) }
    const envelope = await goOn()
    expect(cloud.calls).toEqual([['continueMission', mission, []]])
    expect(envelope).toMatchObject({ ok: true, data: { mission: ref, from: 'Tower' }, refs: { mission: ref }, summary: expect.stringContaining('The mission “Checkout” is on this computer: it can be written in.') })
    // Again: it is here, so there is nothing to do.
    expect(await goOn()).toMatchObject({ ok: true, summary: 'The mission “Checkout” is already on this computer: write in it.' })
    expect(cloud.calls).toHaveLength(1)
  })

  it('asks first when its agent is working there, and the yes is for that', async () => {
    setMissionHome(h.db, mission, BEA, SINCE)
    const { error } = await goOn()
    expect(error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringContaining(`Its agent has been working there since ${clockText('en', '2026-12-21T09:12:00.000Z')}: it will be interrupted, and what it had said is kept.`) } })
    expect(cloud.calls).toEqual([])
    // What it says meanwhile changes nothing of what was asked.
    addAgentMessage(h.db, { conversationId: mission, role: 'assistant', content: 'Done with the cards.' })
    expect((await goOn({ confirm: error.confirmToken })).ok).toBe(true)
    expect(cloud.calls).toEqual([['continueMission', mission, []]])
  })

  it('asks first, by its name, when a Spec is being built in it, and the yes is for what was named', async () => {
    cloud.comes = [{ spec: 15, title: 'Slow «checkout»' }]
    const { error } = await goOn()
    expect(error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringContaining(' Spec #15 «Slow checkout» comes with it, and Tower stops building it.') } })
    // Meanwhile a chain took it: that is something else.
    cloud.comes = [{ spec: 15, title: 'Slow «checkout»', chain: { id: 'K1', name: 'First steps' } }]
    const again = (await goOn({ confirm: error.confirmToken })).error
    expect([cloud.calls, again.preview.effect]).toEqual([[], expect.stringContaining('and so does its whole chain (Chain K1 «First steps»). Tower stops building them.')])
    expect((await goOn({ confirm: again.confirmToken })).ok).toBe(true)
    expect(cloud.calls).toEqual([['continueMission', mission, [{ spec: 15, chain: 'K1' }]]])
  })

  /** The Tower had begun it, and nothing of it had arrived here: it is found when the profile is brought up to date. */
  const beganThere = (): void => { cloud.refuse = new MoreComes([{ spec: 16, title: 'Cart', chain: { id: 'K1', name: 'First steps' } }], 'Tower') }

  it('what began there and nobody knew of here is asked first, with nothing to ask before', async () => {
    beganThere()
    const { error } = await goOn()
    expect(error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringContaining('Spec #16 «Cart» comes with it, and so does its whole chain (Chain K1 «First steps»).') }, resend: { args: { confirm: error.confirmToken } } })
    expect((await goOn({ confirm: error.confirmToken })).ok).toBe(true)
    expect(cloud.calls).toEqual([['continueMission', mission, []], ['continueMission', mission, [{ spec: 16, chain: 'K1' }]]])
  })

  it('what began there after the yes voids it, in the chat', async () => {
    setMissionHome(h.db, mission, BEA, SINCE)
    const { error } = await goOn()
    beganThere()
    const stale = (await goOn({ confirm: error.confirmToken })).error
    expect(stale).toMatchObject({ code: 'stale', reason: 'stale', preview: { effect: expect.stringContaining('Spec #16 «Cart» comes with it') } })
    expect((await goOn({ confirm: stale.confirmToken })).ok).toBe(true)
    expect(cloud.calls.map(([, , told]) => told)).toEqual([[], [{ spec: 16, chain: 'K1' }]])
  })

  it('and also the yes that was given in the dialog of the client', async () => {
    setMissionHome(h.db, mission, BEA, SINCE)
    const form = await connectFormClient(h)
    try {
      const inDialog = async () => (await call(form.client, 'specrails_projects', { action: 'profiles', ref, options: { op: 'continue_mission' } })).envelope
      form.replies = ['yes', 'yes']
      beganThere()
      expect((await inDialog()).error).toMatchObject({ code: 'stale', preview: { effect: expect.stringContaining('Spec #16 «Cart» comes with it') } })
      expect((await inDialog()).ok).toBe(true)
      expect(form.asked.map((said) => said.includes('Spec #16 «Cart»'))).toEqual([false, true])
      expect(cloud.calls.map(([, , told]) => told)).toEqual([[], [{ spec: 16, chain: 'K1' }]])
    } finally { await form.client.close() }
  })

  it('a preview costs nothing and says what would happen', async () => {
    expect(await goOn({ dryRun: true })).toMatchObject({ ok: true, data: { wouldExecute: false, preview: { effect: expect.stringContaining('Tower stops writing in it as soon as it finds out') } } })
    expect(cloud.calls).toEqual([])
  })

  it('refused: another one was first, no connection, signed out, no mission', async () => {
    cloud.refuse = new CloudError('mission-elsewhere', 'server words', ['Office'])
    expect((await goOn()).error).toMatchObject({ code: 'conflict', backendCode: MISSION_ELSEWHERE, message: expect.stringMatching(/^This mission is on Office/) })
    cloud.refuse = new CloudError('offline')
    expect((await goOn()).error).toMatchObject({ code: 'provider_unavailable', backendCode: 'offline' })
    cloud.view = signedInView({ session: 'out' })
    expect((await goOn()).error).toMatchObject({ code: 'unauthorized', backendCode: 'signed_out' })
    cloud.view = signedInView()
    expect((await goOn({ ref: 'mission:none' })).ok).toBe(false)
    expect((await goOn({ ref: 'spec:shop-api/7' })).error.code).toBe('invalid_input')
  })

  it('put out of the account, the person knows that nobody else will hear of it before it goes on', async () => {
    cloud.view = signedInView({ session: 'out', account: null, signInError: 'signed_out', putOut: true, computers: [], profiles: [], projects: [] })
    const asked = await goOn()
    expect([asked.error, cloud.calls]).toMatchObject([{ code: 'confirmation_required', preview: { effect: expect.stringContaining('continues on this computer, which is not signed in to the cloud:') } }, []])
    expect((await goOn({ confirm: asked.error.confirmToken })).ok).toBe(true)
    expect(cloud.calls).toEqual([['continueMission', mission, []]])
    // On its way here, or here already, no other computer has anything of it.
    setMissionHome(h.db, mission, ANA)
    expect((await goOn()).ok).toBe(true)
    h.db.prepare('UPDATE agent_conversations SET home_computer = NULL WHERE id = ?').run(mission)
    expect(await goOn()).toMatchObject({ ok: true, summary: 'The mission “Checkout” is already on this computer: write in it.' })
  })

  it('the agent of a mission does not decide it for the person', async () => {
    h.ctx.firstPartyAgent = true
    expect((await goOn()).error.code).toBe('unauthorized')
    expect(cloud.calls).toEqual([])
  })
})
