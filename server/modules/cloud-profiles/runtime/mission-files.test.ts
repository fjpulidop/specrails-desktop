import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbInstance } from '../../../db'
import { addProject, initDesktopDb } from '../../../desktop-db'
import { addAgentMessage, archiveAgentConversation, deleteAgentConversation, findMcpLogMission, listAgentConversations, listAgentMessages, listDeletedAgentConversations, restoreAgentConversation, searchAgentConversations, setAgentConversationFavorite, softDeleteAgentConversation } from '../../agents/runtime/agent-store'
import { setAgentChatManager } from '../../missions/runtime/agent-chat-registry'
import type { AgentChatManager } from '../../missions/runtime/agent-chat-manager'
import { currentMissionPlan, forgetMissionPlan, latestMissionPlan } from '../../missions/runtime/mission-plan'
import { personWroteSince } from '../../missions/runtime/person-messages'
import { SAID_AT, idOf, message, mission, missionsOf, type Missions } from '../__fixtures__/missions'
import { documentName, type Json, JsonObject, LocalName, MissionDocument } from '../domain/contract'
import { mergeDocument, sameContent } from '../domain/merge'
import type { DocumentSource, SharedNames } from '../ports'
import { missionDeletedForGood } from './mission-files'
import { createCloudStore } from './store'

const M = '11111111-0000-4000-8000-000000000001', LOCAL = `mission/${M}`, NOW = Date.parse('2026-12-22T12:00:00Z')
const at = (second: number): string => `2026-12-22 10:00:${String(second).padStart(2, '0')}`

/** What is published, with how many times it has been. */
type Cloud = Map<LocalName, { content: Json; rev: number }>
interface Side { id: string; db: DbInstance; missions: Missions; source: DocumentSource; known: Cloud; clock: { now: number }; here: { id: string | null; formerly: string[] }; bring(): void; publish(): LocalName[]; restart(): void }
let cloud: Cloud, dbs: DbInstance[]
beforeEach(() => { cloud = new Map(); dbs = [] })
afterEach(() => { for (const db of dbs) db.close() })

/** A computer with the project `shop-<id>`, and what a round does with its missions. */
function side(id: string, names?: SharedNames): Side {
  const db = initDesktopDb(':memory:'), clock = { now: NOW }, here = { id: id as string | null, formerly: [] as string[] }, missions = missionsOf(db, () => clock.now), projectId = `shop-${id}`
  dbs.push(db)
  addProject(db, { id: projectId, slug: projectId, name: 'Shop', path: `/${id}/shop` })
  const start = (): DocumentSource => missions.source(projectId, { here: () => here.id, isHere: other => other === here.id || here.formerly.includes(other), nameOf: other => other }, names)
  const self: Side = {
    id, db, missions, source: start(), known: new Map(), clock, here,
    bring() {
      for (const [local, there] of cloud) {
        const before = self.known.get(local)
        if (before?.rev === there.rev) continue
        const mine = self.source.readOne(local, name => self.known.get(name)?.content)
        const merged = mine === undefined ? there.content : mergeDocument('mission', before?.content, mine, there.content).content
        if (mine === undefined || !sameContent(merged, mine)) self.source.write(local, merged)
        self.known.set(local, there)
      }
    },
    publish() {
      const changed = [...self.source.read(name => self.known.get(name)?.content, new Map([...self.known].map(([name, { rev }]) => [name, `${rev}`])))].filter(([local, content]) => !sameContent(content, self.known.get(local)?.content ?? null))
      for (const [local, content] of changed) { const next = { content: structuredClone(content), rev: (cloud.get(local)?.rev ?? 0) + 1 }; cloud.set(local, next); self.known.set(local, next) }
      return changed.map(([local]) => local)
    },
    restart() { self.source = start() },
  }
  return self
}
/** Until nobody has anything to say. How many times something was published. */
function settle(...sides: Side[]): number {
  let published = 0
  for (let time = 0; time < 8; time++) { let some = 0; for (const one of sides) { one.bring(); some += one.publish().length } if (!some) return published; published += some }
  throw new Error('it never ends')
}
const documentOf = (one: Side, local = LOCAL): MissionDocument => one.source.readOne(local, name => one.known.get(name)?.content) as unknown as MissionDocument
const there = (local = LOCAL): MissionDocument => cloud.get(local)!.content as unknown as MissionDocument
const invocation = ({ db }: Side, id: string, change: Record<string, string | number | null> = {}): void => { db.prepare("INSERT INTO agent_invocations (id, conversation_id, surface, status, started_at, finished_at, duration_ms, total_cost_usd) VALUES (@id, @mission, @surface, 'success', @at, @finished, @ms, @spent)").run({ id, mission: M, surface: 'agent-chat', at: SAID_AT, finished: SAID_AT, ms: 1000, spent: 0.1, ...change }) }
const input = ({ db }: Side, messageId: string, status: string): void => { db.prepare("INSERT INTO agent_inputs (id, conversation_id, queue_id, message_id, text, enqueue_payload, status) VALUES (@id, @mission, @id, @message, '', '{}', @status)").run({ id: `input-${messageId}`, mission: M, message: messageId, status }) }

describe('what travels', () => {
  it('is what was said, who said it and what became of it, and nothing of how it was done here', () => {
    const mac = side('mac')
    mac.missions.files.set('file-1', 'screenshot.png')
    mac.missions.open(M, 'shop-mac', { title: 'Checkout', reasoning_effort: 'high', session_id: 'SECRET-session', context_usage: '{"SECRET":1}', origin: 'mcp', origin_client: 'an-agent', favorited_at: '2026-12-22T09:00:00.000Z' })
    mac.missions.say(M, 'a', 'Look at /Users/anna/shop/a.ts', { attachment_ids: '["file-1","file-gone"]', turn_origin: 'user', surface: 'mcp' })
    mac.missions.say(M, 'b', 'Stopped here', { role: 'assistant', created_at: at(1), core_turn_id: 'turn-1' })
    input(mac, 'a', 'interrupted')
    invocation(mac, 'one'); invocation(mac, 'two', { ms: 500, spent: null }); invocation(mac, 'title', { surface: 'agent-title', ms: 9000, spent: 0.02 }); invocation(mac, 'now', { finished: null })
    expect(documentOf(mac)).toEqual({
      title: 'Checkout', provider: 'claude', model: 'opus', effort: 'high', createdAt: SAID_AT, origin: 'mcp', originClient: 'an-agent', favoritedAt: '2026-12-22T09:00:00.000Z', home: 'mac',
      usage: { mac: { workedMs: 1500, spentUsd: 0.12, turns: 2 } },
      messages: [
        { id: 'a', role: 'user', content: 'Look at /Users/anna/shop/a.ts', at: SAID_AT, delivery: 'interrupted', turnOrigin: 'user', surface: 'mcp', files: ['screenshot.png'] },
        { id: 'b', role: 'assistant', content: 'Stopped here', at: at(1), turn: 'turn-1' },
      ],
    })
  })

  it('what an agent did along a turn goes in its place, without where its calls are here', () => {
    const mac = side('mac'), pc = side('pc'), work = { kind: 'turn-work', v: 1, turnId: 'turn-1', calls: 2, did: { read: 2 } }, own = JSON.stringify({ ...work, session: 'SECRET', seq: [3, 9] })
    mac.missions.open(M, 'shop-mac')
    mac.missions.say(M, 'a', 'Look'); mac.missions.say(M, 'b', 'I look at it.', { role: 'assistant', created_at: at(1), core_turn_id: 'turn-1' })
    mac.missions.say(M, 'w', own, { role: 'system', created_at: at(2), core_turn_id: 'turn-1' }); mac.missions.say(M, 'c', 'Done.', { role: 'assistant', created_at: at(3), core_turn_id: 'turn-1' })
    settle(mac, pc)
    const rows = ({ db }: Side): unknown[] => listAgentMessages(db, M).map(({ id, content, core_turn_id }) => [id, content, core_turn_id])
    const others = [['a', 'Look', undefined], ['b', 'I look at it.', 'turn-1'], ['w', JSON.stringify(work), 'turn-1'], ['c', 'Done.', 'turn-1']]
    expect([rows(pc), JSON.stringify(there()).includes('SECRET')]).toEqual([others, false])
    // The other one renames it, and here it still says where they are.
    pc.missions.set(M, { title: 'Another' }); settle(pc, mac)
    expect(rows(mac)).toEqual(others.map(row => row[0] === 'w' ? ['w', own, 'turn-1'] : row))
  })

  it('a session that was continued in another one is told without the names of either', () => {
    const mac = side('mac'), row = { kind: 'session-handoff', reason: 'compacted', fromSession: 'SECRET-1', toSession: 'SECRET-2', providerSession: 'SECRET-3', dedupeKey: 'handoff:SECRET-1' }, plan = JSON.stringify({ kind: 'mission-plan', dedupeKey: 'plan', items: [] })
    mac.missions.open(M, 'shop-mac')
    mac.missions.say(M, 'a', JSON.stringify(row), { role: 'system' }); mac.missions.say(M, 'b', plan, { role: 'system' }); mac.missions.say(M, 'c', 'I read "session-handoff"')
    expect(documentOf(mac).messages.map(({ content }) => content)).toEqual([JSON.stringify({ kind: 'session-handoff', reason: 'compacted' }), plan, 'I read "session-handoff"'])
  })

  it('what a message names is of this project in every computer, and of another one only its name', () => {
    const names: SharedNames = { sharedOf: id => id === 'repo-mac' ? 'main' : id, localOf: id => id, portable: text => text }, pcNames: SharedNames = { ...names, localOf: id => id === 'main' ? 'repo-pc' : undefined, sharedOf: id => id === 'repo-pc' ? 'main' : id }
    const mac = side('mac', names), pc = side('pc', pcNames), scope = (projectId: string | null) => ({ projectId, projectName: 'Shop', repositoryId: 'repo-mac', repositoryName: 'shop' })
    const refs = (id: string, repository: string): Json[] => [
      { kind: 'project', id, label: 'Shop', token: '@shop', scope: { projectId: id, projectName: 'Shop', repositoryId: null, repositoryName: null }, status: 'ready' },
      { kind: 'alias', id: `current:${id}`, label: 'current', token: '@current', scope: { projectId: id, projectName: 'Shop', repositoryId: null, repositoryName: null }, status: 'ready' },
      { kind: 'spec', id: '7', label: '#7', token: '#7', scope: { projectId: id, projectName: 'Shop', repositoryId: repository, repositoryName: 'shop' }, status: 'ready', metadata: { ticketId: 7 } },
      { kind: 'file', id: 'src/a.ts', label: 'a.ts', token: '@a.ts', scope: { projectId: id, projectName: 'Shop', repositoryId: repository, repositoryName: 'shop' }, status: 'ready', metadata: { path: 'src/a.ts' } },
    ]
    const local = (refs('shop-mac', 'repo-mac') as JsonObject[]).map(ref => ref.kind === 'project' || ref.kind === 'alias' ? { ...ref, metadata: { slug: 'shop-mac', path: '/Users/anna/shop' } } : ref)
    mac.missions.open(M, 'shop-mac')
    const written = JSON.stringify([...local, { kind: 'spec', id: '3', label: 'Notes #3', token: '#3', scope: scope('notes'), metadata: { path: '/Users/anna/notes' } }, { kind: 'project', id: 'notes', label: 'Notes', token: '@notes' }])
    mac.missions.say(M, 'a', 'x', { context_refs: written })
    settle(mac, pc)
    expect(JSON.stringify(there())).not.toMatch(/anna|shop-mac|repo-mac|"notes"/)
    expect(JSON.parse(listAgentMessagesRaw(pc)[0]!.context_refs!)).toEqual([...refs('shop-pc', 'repo-pc'), { kind: 'spec', id: 'Notes #3', label: 'Notes #3', token: '#3' }, { kind: 'project', id: 'Notes', label: 'Notes', token: '@notes' }])
    // And here it stays as it was.
    expect(listAgentMessagesRaw(mac)[0]!.context_refs).toBe(written)
    expect([documentOf(mac), documentOf(pc)]).toEqual([there(), there()])
  })
  const listAgentMessagesRaw = ({ db }: Side): Array<{ id: string; context_refs: string | null; remote_files: string | null }> => db.prepare('SELECT * FROM agent_messages ORDER BY created_at, rowid').all() as never

  it('is nothing while this computer is nobody in the account', () => {
    const mac = side('mac')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Hello')
    mac.here.id = null
    expect([mac.source.read(() => undefined).size, mac.source.readOne(LOCAL, () => undefined), mac.source.fingerprint()]).toEqual([0, undefined, ''])
  })
})

describe('what arrives', () => {
  const whole = mission('mac', [
    message('a', 'Hello', { delivery: 'cancelled', turnOrigin: 'user', surface: 'mcp', files: ['plan.pdf'], intent: [{ kind: 'spec', status: 'pending' }], refs: [{ kind: 'spec', id: '7', label: '#7', token: '#7', scope: { projectName: 'Shop' } }] }),
    message('c', 'Third in the same second', { role: 'assistant' }), message('b', 'Fourth', { role: 'assistant' }), message('s', '{"kind":"note"}', { role: 'system', at: at(5) }),
  ], { effort: 'high', workingSince: '2026-12-22T10:00:05.000Z', archivedAt: '2026-12-22T11:00:00.000Z', usage: { mac: { workedMs: 10, spentUsd: null, turns: 1 } }, title: null, model: null })

  it('says the same once it is here, whatever it has, also what only a newer Specrails knows', () => {
    const pc = side('pc'), newer = { ...whole as JsonObject, colour: 'blue', messages: (whole as unknown as MissionDocument).messages.map(one => one.id === 'a' ? { ...one, mood: 'good' } : one) } as unknown as Json
    cloud.set(LOCAL, { content: newer, rev: 1 })
    pc.bring()
    expect(documentOf(pc)).toEqual(newer)
    expect(pc.publish()).toEqual([])
    // And when it is written again on what is here.
    pc.source.write(LOCAL, newer)
    expect(documentOf(pc)).toEqual(newer)
  })

  it('is a mission like any other: listed, read, found, and with the ids it had', () => {
    const pc = side('pc')
    cloud.set(LOCAL, { content: mission('mac', [message('a', 'A slow checkout'), message('b', 'I see', { role: 'assistant', at: at(4), files: ['a.png'] })], { provider: 'one-that-is-not-here' }), rev: 1 })
    pc.bring()
    expect(listAgentConversations(pc.db)).toMatchObject([{ id: M, title: 'Checkout', provider: 'one-that-is-not-here', pinned_project_id: 'shop-pc', updated_at: at(4), session_id: null }])
    expect(listAgentMessages(pc.db, M)).toMatchObject([{ id: 'a', content: 'A slow checkout' }, { id: 'b', role: 'assistant' }])
    expect(searchAgentConversations(pc.db, 'slow')).toMatchObject([{ conversation: { id: M }, messageId: 'a' }])
  })

  it('keeps what is only of this computer', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac', { session_id: 'session', context_usage: '{}' }); mac.missions.say(M, 'a', 'Hello', { core_turn_id: 'turn', attachment_ids: '["file-1"]' })
    settle(mac, pc)
    pc.missions.say(M, 'b', 'From there', { created_at: at(3) }); pc.missions.set(M, { title: 'Another title' })
    settle(pc, mac)
    expect(mac.missions.row(M)).toMatchObject({ session_id: 'session', context_usage: '{}', title: 'Another title', home_computer: null })
    expect(mac.db.prepare('SELECT core_turn_id, attachment_ids, remote_files FROM agent_messages ORDER BY created_at').all()).toEqual([{ core_turn_id: 'turn', attachment_ids: '["file-1"]', remote_files: null }, { core_turn_id: null, attachment_ids: null, remote_files: '[]' }])
  })

  it('is no answer of the person to what is asked here', () => {
    const pc = side('pc')
    cloud.set(LOCAL, { content: mission('pc', [message('a', 'Yes, delete it', { at: at(9) })]), rev: 1 })
    pc.bring()
    const asked = Date.parse('2026-12-22T10:00:01Z')
    expect(personWroteSince(pc.db, M, asked)).toBe(false)
    pc.missions.say(M, 'b', 'Yes', { created_at: at(10) })
    expect(personWroteSince(pc.db, M, asked)).toBe(true)
  })

  it('keeps where it was sent from, also when it comes back without it', () => {
    const mac = side('mac'), pc = side('pc'), byOn = ({ db }: Side) => (db.prepare('SELECT by_order FROM agent_messages WHERE id = ?').get('a') as { by_order: string | null }).by_order
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Yes, delete it', { by_order: 'PC', created_at: at(9) })
    settle(mac, pc)
    expect([there().messages[0]!.byOrder, byOn(pc)]).toEqual(['PC', 'PC'])
    // Somebody writes the mission again without it: here it still says where they wrote it, and it is what the person said.
    const { byOrder: _gone, ...bare } = there().messages[0]!
    cloud.set(LOCAL, { content: { ...there(), title: 'Again', messages: [bare] } as unknown as Json, rev: 9 }); mac.bring()
    expect([mac.missions.row(M)!.title, byOn(mac), personWroteSince(mac.db, M, Date.parse('2026-12-22T10:00:01Z'))]).toEqual(['Again', 'PC', true])
  })

  it('has the cards that wait for the person where it is, only while they can be answered from elsewhere', () => {
    const mac = side('mac'), pc = side('pc'), card = { card: 'b:options:0', options: ['Yes', 'No'], seen: 's' }
    let carries = false, leaving = false
    const names = undefined
    mac.source = mac.missions.source('shop-mac', { here: () => 'mac', isHere: id => id === 'mac', nameOf: id => id, carriesOrders: () => carries, isLeaving: () => leaving }, names)
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'b', 'Which?', { role: 'assistant' }); mac.missions.asks = () => [card]
    // The cloud of today: nothing is said that nobody could answer.
    const before = mac.source.fingerprint()
    expect(documentOf(mac)).not.toHaveProperty('asks')
    carries = true
    expect(mac.source.fingerprint()).not.toBe(before)
    settle(mac, pc)
    expect(there().asks).toEqual([card])
    // What waits there is not of the other one to change.
    expect(documentOf(pc).asks).toEqual([card])
    mac.missions.working.set(M, '2026-12-22T11:59:00.000Z')
    expect(documentOf(mac)).not.toHaveProperty('asks')
    mac.missions.working.clear(); leaving = true
    expect(documentOf(mac)).not.toHaveProperty('asks')
  })

  it('tells the windows once of each mission, however many of its messages changed', async () => {
    const pc = side('pc'), next = (): Promise<void> => new Promise(done => setImmediate(done))
    cloud.set(LOCAL, { content: mission('mac', [message('a', 'One'), message('b', 'Two')]), rev: 1 })
    pc.bring(); await next()
    expect(pc.missions.told).toEqual([{ type: 'agent_conversation_created', conversationId: M }])
    cloud.set(LOCAL, { content: mission('mac', [message('a', 'One'), message('b', 'Two'), message('c', 'Three'), message('d', 'Four')]), rev: 2 })
    pc.bring(); await next()
    expect(pc.missions.told.slice(1)).toEqual([{ type: 'agent_conversation_changed', conversationId: M }])
    // Whoever hears of a new one reads the whole list: of a project that enters whole, once is enough.
    for (let one = 0; one < 40; one++) cloud.set(`mission/${idOf(`n${one}`)}`, { content: mission('mac', []), rev: 1 })
    pc.bring(); await next()
    expect(pc.missions.told.slice(2)).toEqual([{ type: 'agent_conversation_created', conversationId: idOf('n39') }])
  })

  it('its plan is read again when it is another', () => {
    const pc = side('pc'), plan = (text: string): string => JSON.stringify({ kind: 'mission-plan', dedupeKey: `mission-plan:${M}`, v: 2, title: null, source: 'agent', at: SAID_AT, steps: [{ id: 's1', content: text, status: 'pending' }] })
    cloud.set(LOCAL, { content: mission('mac', [message('p', plan('First'), { role: 'system' })]), rev: 1 })
    pc.bring()
    setAgentChatManager({ latestPlanRow: (id: string) => ({ ...latestMissionPlan(pc.db, id), dedupeKey: 'plan' }) } as unknown as AgentChatManager)
    const before = currentMissionPlan(M)
    cloud.set(LOCAL, { content: mission('mac', [message('p', plan('Other'), { role: 'system' })]), rev: 2 })
    pc.bring()
    expect(pc.missions.said(M)).toEqual([plan('Other')])
    try { expect([before, currentMissionPlan(M)]).toMatchObject([{ steps: [{ content: 'First' }] }, { steps: [{ content: 'Other' }] }]) } finally { setAgentChatManager(null); forgetMissionPlan() }
  })
})

describe('two computers', () => {
  it('end with the same, in the same order, and with nothing left to say', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac')
    for (const id of ['z', 'y', 'x']) mac.missions.say(M, id, `Mac ${id}`)
    expect(settle(mac, pc)).toBe(1)
    // The same second on both, and one in the middle.
    pc.missions.say(M, 'k', 'PC k'); pc.missions.say(M, 'l', 'PC l', { created_at: at(5) }); mac.missions.say(M, 'c', 'Mac c'); mac.missions.say(M, 'a', 'Mac a', { created_at: at(9) }); mac.missions.say(M, 'b', 'Mac b', { created_at: at(5) })
    settle(pc, mac)
    expect(mac.missions.said(M)).toEqual(pc.missions.said(M))
    expect(mac.missions.said(M).slice().sort()).toEqual(['Mac a', 'Mac b', 'Mac c', 'Mac x', 'Mac y', 'Mac z', 'PC k', 'PC l'])
    expect(mac.missions.said(M).slice(0, 3)).toEqual(['Mac z', 'Mac y', 'Mac x'])
    expect([documentOf(mac), documentOf(pc)]).toEqual([there(), there()])
    mac.restart(); pc.restart()
    expect(settle(mac, pc)).toBe(0)
  })

  it('agree after a hundred rounds of both talking at once', () => {
    const mac = side('mac'), pc = side('pc'), mini = side('mini'), sides = [mac, pc, mini]
    mac.missions.open(M, 'shop-mac')
    settle(...sides)
    let state = 7
    const next = (below: number): number => { state = (state * 1103515245 + 12345) % 2 ** 31; return state % below }
    for (let turn = 0; turn < 100; turn++) {
      const one = sides[next(3)]!
      if (next(3)) one.missions.say(M, `${one.id}-${turn}`, `${one.id} ${turn}`, { created_at: at(next(6)) }); else { one.bring(); if (next(2)) one.publish() }
    }
    settle(...sides)
    expect(new Set(sides.map(one => one.missions.said(M).join('|'))).size).toBe(1)
    expect(sides.map(one => documentOf(one))).toEqual([there(), there(), there()])
  })

  it('say what each agent used of the ones somebody may still look at, and go on saying it', () => {
    const mac = side('mac'), agents = { agents: [{ id: 'main' }] }
    mac.missions.agents = () => agents
    mac.missions.open(M, 'shop-mac', { updated_at: '2020-01-01 10:00:00' }); invocation(mac, 'one')
    settle(mac)
    expect(there().usage!.mac).not.toHaveProperty('agents')
    mac.missions.set(M, { updated_at: '2099-01-01 10:00:00' }); settle(mac)
    expect(there().usage!.mac).toEqual({ workedMs: 1000, spentUsd: 0.1, turns: 1, agents })
    mac.missions.set(M, { updated_at: '2020-01-01 10:00:00' }); settle(mac)
    expect(there().usage!.mac!.agents).toEqual(agents)
  })
  it('keep their own part of what it has taken', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); invocation(mac, 'one', { spent: null })
    settle(mac, pc)
    pc.missions.say(M, 'a', 'x'); invocation(pc, 'two')
    settle(pc, mac)
    expect(there().usage).toEqual({ mac: { workedMs: 1000, spentUsd: null, turns: 1 }, pc: { workedMs: 1000, spentUsd: 0.1, turns: 1 } })
  })
})

describe('nothing said is lost', () => {
  it('what the cloud has and is gone from here is put back, and not taken as a deletion', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'One'); mac.missions.say(M, 'b', 'Two', { role: 'assistant', created_at: at(1) }); mac.missions.say(M, 'c', 'Three', { created_at: at(2) })
    settle(mac, pc)
    mac.db.prepare("DELETE FROM agent_messages WHERE id = 'b'").run()
    expect(settle(mac, pc)).toBe(0)
    expect(mac.missions.said(M)).toEqual(['One', 'Two', 'Three'])
    deleteAgentConversation(pc.db, M)
    expect(settle(mac, pc)).toBe(0)
    expect([pc.missions.said(M), pc.missions.row(M)]).toMatchObject([['One', 'Two', 'Three'], { home_computer: 'mac', pinned_project_id: 'shop-pc' }])
  })

  it('what the app wrote by itself can be taken back', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'One'); mac.missions.say(M, 's', '{"kind":"note"}', { role: 'system' })
    settle(mac, pc)
    mac.db.prepare("DELETE FROM agent_messages WHERE id = 's'").run()
    settle(mac, pc)
    expect([mac.missions.said(M), pc.missions.said(M)]).toEqual([['One'], ['One']])
  })
})

describe('a deletion', () => {
  const shared = (): { mac: Side; pc: Side } => { const mac = side('mac'), pc = side('pc'); mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'One'); settle(mac, pc); return { mac, pc } }
  const trash = ({ db }: Side): void => { archiveAgentConversation(db, M); softDeleteAgentConversation(db, M) }

  it('is one everywhere, can be undone everywhere, and says so once', () => {
    const { mac, pc } = shared()
    trash(mac)
    expect(settle(mac, pc)).toBe(1)
    expect([cloud.get(LOCAL)!.content, listAgentConversations(pc.db), listDeletedAgentConversations(pc.db).map(({ id }) => id)]).toEqual([null, [], [M]])
    restoreAgentConversation(pc.db, M)
    settle(pc, mac)
    expect([mac, pc].map(one => [one.missions.row(M)!.deleted_at, one.missions.said(M)])).toEqual([[null, ['One']], [null, ['One']]])
  })

  it('stays one when it is deleted for good, before or after the cloud knew', () => {
    const { mac, pc } = shared()
    trash(mac); mac.publish()
    deleteAgentConversation(mac.db, M)
    expect([settle(mac, pc), mac.missions.row(M)]).toEqual([0, undefined])
  })

  it('stays one when it is deleted for good without a connection', () => {
    const { mac, pc } = shared()
    // As the app writes down what the cloud has.
    const store = createCloudStore(mac.db)
    store.saveProfile({ id: 'p', position: 0, format: 1 })
    store.saveDocument('p', { name: documentName('cloud', LOCAL), recordId: 'record', rev: 1, changedAt: 1, content: cloud.get(LOCAL)!.content, applied: true, ground: undefined, owed: false, fresh: false, writes: {} })
    trash(mac); deleteAgentConversation(mac.db, M); missionDeletedForGood(mac.db, M)
    mac.restart()
    settle(mac, pc)
    expect([cloud.get(LOCAL)!.content, mac.missions.row(M), pc.missions.row(M)!.deleted_at]).toEqual([null, undefined, expect.any(String)])
    // Once the cloud knows, it is not remembered any more.
    mac.publish()
    expect(mac.db.prepare("SELECT value FROM desktop_settings WHERE key = 'cloud_missions_gone'").get()).toEqual({ value: '[]' })
  })

  it('is not followed where its agent is working: it comes back for everybody', () => {
    const { mac, pc } = shared()
    mac.missions.working.set(M, '2026-12-22T11:59:00.000Z')
    settle(mac, pc)
    trash(pc)
    settle(pc, mac)
    expect([mac.missions.row(M)!.deleted_at, pc.missions.row(M)!.deleted_at]).toEqual([null, null])
  })

  it('is not followed either where a Spec is being built in it, nor is that it was archived: it is as it was for everybody', () => {
    for (const change of [{ archived_at: at(5) }, { archived_at: at(5), deleted_at: at(6) }] as Array<Record<string, string>>) {
      cloud = new Map()
      const mac = side('mac'), pc = side('pc')
      mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Hello')
      settle(mac, pc)
      // Between one turn of its agent and the next.
      mac.missions.building = id => id === M
      pc.missions.set(M, change)
      expect(settle(pc, mac)).toBe(2)
      for (const { missions } of [mac, pc]) expect(missions.row(M)).toMatchObject({ archived_at: null, deleted_at: null })
      // One that was already archived here can be brought back from any of them.
      mac.missions.set(M, { archived_at: at(7) }); settle(mac, pc)
      expect(pc.missions.row(M)!.archived_at).toBe(at(7))
      pc.missions.set(M, { archived_at: null }); settle(pc, mac)
      expect(mac.missions.row(M)!.archived_at).toBeNull()
    }
  })

  it('that it was archived is followed where the mission is of another computer, whatever is built here', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Hello')
    settle(mac, pc)
    pc.missions.building = () => true
    mac.missions.set(M, { archived_at: at(5) }); settle(mac, pc)
    expect(pc.missions.row(M)!.archived_at).toBe(at(5))
    mac.missions.set(M, { deleted_at: at(6) }); settle(mac, pc)
    expect(pc.missions.row(M)!.deleted_at).toEqual(expect.any(String))
  })

  it('is followed where its last turn has not ended yet, once the mission goes on in another computer', () => {
    const { mac, pc } = shared()
    mac.missions.working.set(M, '2026-12-22T11:59:00.000Z'); settle(mac, pc)
    pc.missions.set(M, { home_computer: null }); settle(pc, mac)
    // It was told to stop, and it takes a moment.
    mac.missions.working.set(M, '2026-12-22T11:59:00.000Z')
    trash(pc); settle(pc, mac)
    expect([mac.missions.row(M)!.deleted_at, pc.missions.row(M)!.deleted_at]).toEqual([expect.any(String), expect.any(String)])
  })

  it('one that goes to another project leaves this one, and its rows stay where they are', () => {
    const { mac, pc } = shared()
    addProject(mac.db, { id: 'notes', slug: 'notes', name: 'Notes', path: '/mac/notes' })
    mac.missions.set(M, { pinned_project_id: 'notes' })
    settle(mac, pc)
    expect([cloud.get(LOCAL)!.content, mac.missions.row(M)]).toMatchObject([null, { deleted_at: null, pinned_project_id: 'notes' }])
    expect(mac.missions.source('notes', { here: () => 'mac', isHere: id => id === 'mac', nameOf: id => id }).read(() => undefined).get(LOCAL)).toMatchObject({ messages: [{ content: 'One' }] })
    // It arrives in the other project of the PC before it leaves this one: it is not deleted there.
    addProject(pc.db, { id: 'notes-pc', slug: 'notes-pc', name: 'Notes', path: '/pc/notes' })
    pc.missions.set(M, { deleted_at: null, pinned_project_id: 'notes-pc' })
    pc.source.write(LOCAL, null)
    expect(pc.missions.row(M)!.deleted_at).toBeNull()
  })

  it('one that the cloud puts in another project is not said to have left this one: whoever moved it says it', () => {
    const { mac, pc } = shared(), here = { here: () => 'pc', isHere: (id: string) => id === 'pc', nameOf: (id: string) => id }
    addProject(pc.db, { id: 'notes-pc', slug: 'notes-pc', name: 'Notes', path: '/pc/notes' })
    pc.missions.source('notes-pc', here).write(LOCAL, cloud.get(LOCAL)!.content)
    expect([pc.missions.row(M)!.pinned_project_id, pc.publish(), settle(mac, pc)]).toEqual(['notes-pc', [], 0])
    // The person puts it back, and takes it out again: that is said.
    pc.missions.set(M, { pinned_project_id: 'shop-pc' }); expect(settle(pc, mac)).toBe(0)
    pc.missions.set(M, { pinned_project_id: 'notes-pc' })
    expect([pc.publish(), cloud.get(LOCAL)!.content]).toEqual([[LOCAL], null])
  })

  it('the project that was removed from this computer deletes nothing', () => {
    const { mac } = shared()
    mac.db.prepare("UPDATE agent_conversations SET pinned_project_id = NULL").run(); mac.db.prepare("DELETE FROM projects WHERE id = 'shop-mac'").run()
    expect(mac.publish()).toEqual([])
  })
})

describe('whose it is', () => {
  it('it leaves and it comes back, and whoever has to know is told after it is written', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); settle(mac, pc)
    expect([mac.missions.lost, pc.missions.taken, pc.missions.row(M)!.home_computer]).toEqual([[], [], 'mac'])
    // "Continue here".
    pc.missions.set(M, { home_computer: null, home_working_since: null })
    settle(pc, mac)
    expect([mac.missions.lost, mac.missions.row(M)!.home_computer, there().home]).toEqual([[{ id: M, computer: 'pc' }], 'pc', 'pc'])
    mac.missions.set(M, { home_computer: null })
    settle(mac, pc)
    expect([pc.missions.lost, mac.missions.taken, there().home]).toEqual([[{ id: M, computer: 'mac' }], [], 'mac'])
    // The cloud says that it is here, and here it was not known.
    cloud.set(LOCAL, { content: { ...there() as unknown as JsonObject, home: 'pc' }, rev: 99 })
    pc.bring()
    expect([pc.missions.taken, pc.missions.row(M)!.home_computer]).toEqual([[M], null])
  })

  it('what was said there and arrives when it is here already is told to its agent once, however often it travels and whatever becomes of it', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Build it'); settle(mac, pc)
    pc.missions.set(M, { home_computer: null, home_working_since: null }); settle(pc, mac)
    // What came with it, or while it was there, its next session reads by itself.
    expect([mac.missions.late, pc.missions.late]).toEqual([[], []])
    pc.missions.say(M, 'b', 'Go on here')
    // It had no connection: its last words, and a row of the app.
    mac.missions.say(M, 'c', 'I prop', { role: 'assistant' }); mac.missions.say(M, 'd', '{"kind":"note"}', { role: 'system' }); mac.missions.say(M, 'e', 'Only cards')
    settle(mac, pc)
    expect([pc.missions.late, mac.missions.late]).toEqual([['c', 'e'], []])
    // Completed later, published again from the start, and put back when its row was lost.
    mac.missions.say(M, 'f', '{"kind":"other"}', { role: 'system' }); mac.db.prepare("UPDATE agent_messages SET content = 'I propose two steps' WHERE id = 'c'").run(); settle(mac, pc)
    pc.known.clear(); pc.restart(); settle(pc, mac)
    pc.db.prepare("DELETE FROM agent_messages WHERE id = 'e'").run(); settle(pc, mac)
    expect(pc.missions.said(M)).toEqual(expect.arrayContaining(['I propose two steps', 'Only cards']))
    expect(pc.missions.late).toEqual(['c', 'e'])
  })

  it('who signs in again tells once that it is the same computer', () => {
    const mac = side('mac'), pc = side('pc')
    mac.missions.open(M, 'shop-mac'); invocation(mac, 'one'); settle(mac, pc)
    mac.here.id = 'mac-again'; mac.here.formerly = ['mac']
    expect(settle(mac, pc)).toBe(1)
    expect([there().home, there().usage, mac.missions.lost]).toEqual(['mac-again', { 'mac-again': { workedMs: 1000, spentUsd: 0.1, turns: 1 } }, []])
  })
})

describe('while its agent works', () => {
  const START = '2026-12-22T11:59:30.000Z'
  const working = (): Side => { const mac = side('mac'); mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Do it'); mac.publish(); mac.missions.working.set(M, START); return mac }

  const agoIn = ({ clock }: Side, minutes: number): string => new Date(clock.now - minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')

  /** By second, those at which it goes up, when it is looked at every second and it says something at each of `says`. */
  function goingUp(mac: Side, seconds: number, says: Record<number, string>): number[] {
    const went: number[] = []
    for (let second = 1; second <= seconds; second++) {
      mac.clock.now += 1_000
      if (says[second]) addAgentMessage(mac.db, { conversationId: M, role: 'assistant', content: says[second]! })
      const before = mac.source.fingerprint(), changed = mac.publish()
      if (changed.length) went.push(second)
      // Whoever only looks at whether something changed looks again when there is something to take, and not before.
      expect(mac.source.fingerprint(), `second ${second}`).toBe(before)
    }
    return went
  }

  it('that it starts, the first thing it says and that it ends go at once, and the rest when it has rested', () => {
    const mac = working()
    expect([mac.publish(), there().workingSince]).toEqual([[LOCAL], START])
    expect(goingUp(mac, 40, { 2: 'One', 3: 'Two', 4: 'Three', 30: 'Four' })).toEqual([2, 5, 30])
    addAgentMessage(mac.db, { conversationId: M, role: 'assistant', content: 'Five' }); mac.missions.working.delete(M)
    expect(mac.publish()).toEqual([LOCAL])
    expect([there().workingSince, there().messages.length]).toEqual([undefined, 6])
  })

  it.each([[1_000, 4], [100_000, 27], [2_000_000, 61]])('the more it weighs the longer it rests: with %i letters at the first second, it goes up again at %i', (letters, second) => {
    const mac = working()
    mac.publish()
    expect(goingUp(mac, 100, { 1: 'x'.repeat(letters), 2: 'More' })).toEqual([1, second])
  })

  it.each([[1_000, 4], [100_000, 8], [2_000_000, 61]])('weighs less for whoever has just written in it from somewhere else, who is in front of it there: with %i letters, again at %i', (letters, second) => {
    const written = (minutesAgo: number): Side => { const mac = working(); mac.missions.say(M, 'b', 'And this', { by_order: 'phone', created_at: agoIn(mac, minutesAgo) }); mac.publish(); return mac }
    expect(goingUp(written(8), 100, { 1: 'x'.repeat(letters), 2: 'More' })).toEqual([1, second])
    // After ten minutes it weighs as it does for everybody.
    expect(goingUp(written(11), 30, { 1: 'x'.repeat(100_000), 2: 'More' })).toEqual([1, 27])
  })

  // The table of the README. Something is finished every four seconds, and nothing else goes on in the project.
  it.each([[10, 12, 12], [100, 2, 7], [300, 1, 3]])('a turn of 47 seconds in a mission of %i KB goes up %i times, and %i when it is followed from somewhere else', (kilobytes, alone, followed) => {
    const says = Object.fromEntries(Array.from({ length: 12 }, (_, at) => [1 + at * 4, 'y'.repeat(300)]))
    const times = (from?: string): number => {
      const mac = working()
      mac.missions.say(M, 'b', 'x'.repeat(kilobytes * 1_000), from ? { by_order: from, created_at: agoIn(mac, 0) } : {})
      mac.publish()
      return goingUp(mac, 47, says).length
    }
    expect([times(), times('phone')]).toEqual([alone, followed])
  })

  it('what could not go up does not wait', () => {
    const mac = working()
    mac.publish(); mac.missions.say(M, 'b', 'More')
    const read = (): number => mac.source.read(name => mac.known.get(name)?.content, new Map([...mac.known].map(([name, { rev }]) => [name, `${rev}`]))).size
    expect([read(), read()]).toEqual([1, 1])
    expect([mac.publish(), mac.publish()]).toEqual([[LOCAL], []])
  })

  it('is known to be so only from the computer that has it', () => {
    const mac = working(), pc = side('pc')
    settle(mac, pc)
    expect([documentOf(pc).workingSince, pc.missions.row(M)!.home_working_since]).toEqual([START, START])
    mac.missions.working.delete(M); settle(mac, pc)
    expect(pc.missions.row(M)!.home_working_since).toBeNull()
  })
})

describe('what it costs', () => {
  it('a mission is only read again when something of it changed, here or there', () => {
    const mac = side('mac')
    for (let one = 0; one < 5; one++) { mac.missions.open(idOf(`m${one}`), 'shop-mac'); mac.missions.say(idOf(`m${one}`), `a${one}`, 'Hello') }
    mac.publish()
    const asked = (): LocalName[] => { const names: LocalName[] = []; mac.source.read(name => { names.push(name); return mac.known.get(name)?.content }, new Map([...mac.known].map(([name, { rev }]) => [name, `${rev}`]))); return [...new Set(names)] }
    expect([asked().length, asked()]).toEqual([5, []])
    const before = mac.source.fingerprint()
    expect(mac.source.fingerprint()).toBe(before)
    mac.missions.say(idOf('m3'), 'b', 'More')
    expect([mac.source.fingerprint() === before, asked(), asked()]).toEqual([false, [`mission/${idOf('m3')}`], [`mission/${idOf('m3')}`]])
    mac.publish(); asked()
    expect(asked()).toEqual([])
  })

  it('one with an id that is not of the app stays here, and stops nothing', () => {
    const mac = side('mac')
    mac.missions.open('an-old-one', 'shop-mac'); mac.missions.open(M, 'shop-mac')
    expect(mac.publish()).toEqual([LOCAL])
  })

  it.each<[string, (mac: Side) => void]>([
    ['a row of the app that is changed where it stands, and is as long as before', ({ db }) => { db.prepare("UPDATE agent_messages SET content = '{\"n\":2}' WHERE id = 's'").run() }],
    ['a card that is answered', ({ db }) => { db.prepare("UPDATE agent_messages SET intent = '[1,2]' WHERE id = 'a'").run() }],
    ['a row of the app that is taken away', ({ db }) => { db.prepare("DELETE FROM agent_messages WHERE id = 's'").run() }],
    ['a message that waited and is stopped', ({ db }) => { db.prepare("UPDATE agent_inputs SET status = 'interrupted'").run() }],
    ['its title', ({ missions }) => missions.set(M, { title: 'Another' })],
    ['a favourite', ({ db }) => { setAgentConversationFavorite(db, M, true) }],
    ['a turn that ended', mac => invocation(mac, 'one')],
    ['a Spec with another number', ({ db }) => { db.prepare("UPDATE agent_messages SET context_refs = '[{\"kind\":\"spec\",\"id\":\"8\"}]' WHERE id = 'a'").run() }],
  ])('%s is seen', (_, change) => {
    const mac = side('mac')
    mac.missions.open(M, 'shop-mac'); mac.missions.say(M, 'a', 'Hello', { intent: '[1]', context_refs: '[{"kind":"spec","id":"7"}]' }); mac.missions.say(M, 's', '{"n":1}', { role: 'system' })
    input(mac, 'a', 'pending')
    mac.publish(); expect(mac.publish()).toEqual([])
    const before = mac.source.fingerprint()
    // Nothing of a turn is told until it is over.
    invocation(mac, 'now', { finished: null }); expect(mac.source.fingerprint()).toBe(before)
    change(mac)
    expect(mac.source.fingerprint()).not.toBe(before)
    expect(mac.publish()).toEqual([LOCAL])
  })
})

describe('the rest of the app', () => {
  it('writes the log of an agent only in a mission of this computer', () => {
    const { db, missions } = side('pc'), log = { origin: 'mcp', origin_client: 'an-agent', title: 'Log' }
    missions.open('there', 'shop-pc', { ...log, home_computer: 'mac', updated_at: at(9) })
    expect(findMcpLogMission(db, 'an-agent', 'Log', 'shop-pc')).toBeUndefined()
    missions.open('here', 'shop-pc', log)
    expect(findMcpLogMission(db, 'an-agent', 'Log', 'shop-pc')?.id).toBe('here')
  })

  it('lists the last hundred of this computer, however many others have', () => {
    const { db, missions } = side('pc')
    for (let one = 0; one < 130; one++) { missions.open(`here-${one}`, 'shop-pc', { updated_at: `2026-12-01 10:${String(Math.floor(one / 60)).padStart(2, '0')}:${String(one % 60).padStart(2, '0')}` }); missions.open(`there-${one}`, 'shop-pc', { home_computer: 'mac', updated_at: `2026-12-02 10:${String(Math.floor(one / 60)).padStart(2, '0')}:${String(one % 60).padStart(2, '0')}` }) }
    const listed = listAgentConversations(db).map(({ id }) => id)
    expect([listed.length, listed[0], listed[100], listed.at(-1)]).toEqual([200, 'there-129', 'here-129', 'here-30'])
  })
})
