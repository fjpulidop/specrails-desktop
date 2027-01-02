// The schedule over the real rails, the real missions and the real records, with an engine that is made up: a night in seconds.
import { MISSING, unattended, WORDS, type Answer, type Unattended } from '../modules/harness/__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../db'
import { getAgentConversation } from '../modules/agents/runtime/agent-store'
import { quotaResumeAt } from '../modules/provider-quota/runtime/quota-reports'
import { passBuildSession } from '../modules/harness/runtime/build-turns'
import type { ChainPorts } from '../modules/harness/runtime/chain-build'
import { createChain, launchChainByPerson, loadChain } from '../modules/harness/runtime/chain-service'
import { resetRailState, type RailPorts } from '../modules/harness/runtime/rail-supervisor'
import { railRows } from '../modules/harness/runtime/rail-view'
import { writeSpecWorkspace } from '../modules/harness/runtime/spec-workspace'
import type { ScheduleItem } from '../modules/schedule/domain/schedule'
import type { Answer as DoorAnswer } from '../modules/schedule/domain/pass'
import { PERSON, SPECRAILS, type ChangeAuthor } from '../modules/specs/domain/spec-history'
import { startBuilding } from '../modules/specs/domain/spec-record'
import { bindSpecHistory } from '../modules/specs/runtime/spec-history-binding'
import { createSpecHistory } from '../modules/specs/runtime/spec-history'
import { changeSpec, loadSpec, type SpecChange } from '../modules/specs/runtime/spec-records'
import { createScheduleHost, type ScheduleHost } from '../schedule-host'

const MINUTE = 60_000, MADRID = 'Europe/Madrid'
const at = (hour: string, day = 24): string => new Date(`2026-12-${day}T${hour.padStart(5, '0')}:00+01:00`).toISOString()

let app: Unattended, host: ScheduleHost, facts: RailPorts['conversation'], histories: Map<string, DbInstance>, undo: Array<() => void> = []
let starts: Array<{ spec: number; at: string; by: string }>, chainsTake = 0, door: Array<(item: ScheduleItem, launch: () => DoorAnswer) => Promise<DoorAnswer>> = []
afterEach(async () => { for (const one of undo.splice(0)) one(); chainsTake = 0; door = []; await app.ends() })

function start(projectId: string, id: number, author: ChangeAuthor): void {
  const { env, path: repo } = app.projects.get(projectId)!, { record: { conversationId } } = loadSpec(env, id)
  changeSpec(author, env, id, (record, when) => startBuilding(record, 'alone', when, conversationId!))
  passBuildSession(env, id, conversationId, undefined, true)
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: 'a'.repeat(40), branch: `spec/${id}` }], createdAt: new Date().toISOString() })
  resetRailState(env, id)
  starts.push({ spec: id, at: new Date().toISOString(), by: author.via === 'schedule' ? 'schedule' : author.actor })
}
function launch(item: ScheduleItem): DoorAnswer {
  const { projectId, what } = item, { env } = app.projects.get(projectId)!, author: ChangeAuthor = { actor: 'person', via: 'schedule', ref: item.id }
  if ('spec' in what) {
    const { record } = loadSpec(env, what.spec)
    if (record.state !== 'saved' && record.state !== 'stopped') return { is: 'refused', why: `It is ${record.state}.` }
    start(projectId, what.spec, author)
    return { is: 'began' }
  }
  if (loadChain(env, what.chain).state !== 'running') launchChainByPerson(author, env, what.chain)
  const next = loadChain(env, what.chain).specs.map(id => loadSpec(env, id).record).find(({ state }) => state !== 'delivered' && state !== 'closed' && state !== 'discarded')
  if (next?.state === 'stopped') start(projectId, next.id, author)
  return { is: 'began' }
}
const chains: ChainPorts = {
  projects: () => [...app.projects.values()],
  start: async (projectId, _env, _chain, { id }) => { if (chainsTake) await new Promise(resolve => { setTimeout(resolve, chainsTake * MINUTE) }); start(projectId, id, SPECRAILS); return {} as SpecChange },
  changed: () => {}, moved: () => {}, now: () => new Date(),
}
const lastStarted = (projectId: string, spec: number) => {
  const row = histories.get(projectId)!.prepare("SELECT c.at, c.actor, c.via, c.ref FROM spec_changes c JOIN spec_histories h ON h.id = c.history_id WHERE h.ticket_id = ? AND h.gone = 0 AND c.computer = '' AND c.op = 'started' ORDER BY c.at DESC, c.rowid DESC LIMIT 1").get(spec) as { at: string; actor: string; via: string; ref: string | null } | undefined
  return row && { at: row.at, ...(row.via === 'schedule' && row.ref ? { by: row.ref } : row.actor === 'person' ? { isByHand: true as const } : {}) }
}
const opens = (): Promise<void> => app.opensApp(chains, ({ ports, awake }) => {
  facts = ports.conversation
  host = createScheduleHost({
    db: app.db, isOpen: () => true, rails: ports, awake, quotaResumeAt, dayLimit: () => null, lastStarted, look: async () => [], changed: () => {},
    projects: () => [...app.projects.values()].map(({ projectId, env }) => ({ id: projectId, name: projectId, env })),
    mission: id => { const found = getAgentConversation(app.db, id); return found ? { provider: found.provider, model: found.model ?? null } : null },
    builder: () => ({ provider: 'claude', model: 'haiku' }),
    door: { launch: async item => { const next = door.shift(); return next ? next(item, () => launch(item)) : launch(item) }, goOnPastChecks: () => {} },
  })
  return host
})
async function evening({ places = 2, projects = ['shop'] }: { places?: number; projects?: string[] } = {}): Promise<void> {
  app = await unattended({ at: at('22:00'), places, projects }); starts = []; histories = new Map()
  for (const { projectId, env } of app.projects.values()) {
    const db = initDb(':memory:'), history = createSpecHistory({ db, projectHome: env.projectHome, ticketStorePath: () => env.ticketStorePath })
    histories.set(projectId, db); undo.push(bindSpecHistory(() => env.ticketStorePath, history), () => { db.close() })
  }
  await app.closesApp(); await opens()
}
const spec = (): number => app.rail('shop', { launch: false })
const chain = (name: string, specs: number[]): string => createChain(app.projects.get('shop')!.env, { name, specs }).id
const leave = (what: Array<number | string>, { from = at('23:30'), to = at('7:00', 25), spendUsd = null as number | null } = {}) =>
  host.schedule.act({ do: 'add', items: what.map(one => ({ projectId: 'shop', what: typeof one === 'number' ? { spec: one } : { chain: one } })), startsAt: from, endsAt: to, timeZone: MADRID, spendUsd })
const until = async (time: string): Promise<void> => { await app.goesBy({ seconds: Math.max(0, (Date.parse(time) - Date.now()) / 1000) }) }
const list = (index = 0) => host.schedule.view().groups[index]!
const work: Answer = { kind: 'works', minutes: 30, delivers: true }

describe('a list over the real rails', { timeout: 120_000 }, () => {
  it('builds in the night what was left, and a chain in its order', async () => {
    await evening(); app.engine.answers = () => work
    const [a, b, c, d] = [spec(), spec(), spec(), spec()], k = chain('Checkout', [c, d])
    await leave([a, k, b]); await until(at('23:29'))
    expect([starts, list().moment, list().counts.ready]).toEqual([[], 'ahead', 4])
    await until(at('23:40'))
    expect(list()).toMatchObject({ moment: 'working', counts: { working: 2, waiting: 2, ready: 0 } })
    await until(at('8:00', 25))
    expect(starts.map(({ spec: id }) => id)).toEqual([a, c, b, d])
    expect(starts.every(one => one.at >= at('23:30'))).toBe(true)
    expect(app.engine.peak).toBe(2)
    expect(list()).toMatchObject({ moment: 'over', counts: { delivered: 4, working: 0, waiting: 0 }, hold: null })
    expect(list().spentUsd).toBeCloseTo(0.08)
    expect(host.store.read().items.every(({ state, endedAt }) => state === 'launched' && endedAt)).toBe(true)
    expect([loadChain(app.projects.get('shop')!.env, k).state, app.failures]).toEqual(['done', []])
  })
  it('keeps the place of a chain whose next Spec takes a while to be started', async () => {
    await evening({ places: 1 }); app.engine.answers = () => work; chainsTake = 3
    const [a, b, c] = [spec(), spec(), spec()], k = chain('Checkout', [a, b])
    await leave([k, c]); await until(at('7:00', 25))
    expect(starts.map(({ spec: id }) => id)).toEqual([a, b, c])
    expect(app.failures).toEqual([])
  })
  it('goes through a cut of an hour', async () => {
    await evening(); app.engine.answers = () => work
    const ids = [spec(), spec(), spec()]; await leave(ids); await until(at('23:45')); app.network = 'down'; await until(at('0:30', 25))
    expect(list()).toMatchObject({ hold: { code: 'network' }, counts: { paused: 2, waiting: 1 } })
    await until(at('0:45', 25)); app.network = 'up'; await until(at('7:30', 25))
    expect(list().counts).toMatchObject({ delivered: 3 }); expect(starts).toHaveLength(3); expect(app.failures).toEqual([])
  })
  it('leaves for the person what was waiting at its hour limit, and goes on when they launch it again', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'works', minutes: 30 })
    const [a, b] = [spec(), spec()]; await leave([a, b], { to: at('2:00', 25) }); await until(at('1:45', 25)); app.network = 'down'; await until(at('2:10', 25))
    expect([list().moment, list().counts.needsYou, app.standing(a), app.standing(b)]).toEqual(['over', 2, 'paused-hour', 'paused-hour'])
    const turns = app.engine.turns.length; app.network = 'up'; await until(at('7:30', 25))
    expect([app.engine.turns.length - turns, app.standing(a), app.codes(a).at(-1)]).toEqual([0, 'paused-hour', 'waiting-hour'])
    app.engine.answers = () => work
    const { groupId } = await host.schedule.act({ do: 'launch', ids: list().items.map(({ id }) => id) })
    const now = () => host.schedule.view().groups.find(({ id }) => id === groupId)!
    // The first goes on: nobody has gone by its rail yet, and what that one had written does not count any more. The second one, in the next round.
    await app.goesBy({ seconds: 1 }); expect([app.state(a)!.waiting, now().counts.needsYou, now().items.map(({ specs }) => specs[0]!.standing)]).toEqual(['hour', 0, ['queued', 'paused-hour']])
    await until(at('7:31', 25))
    expect(now().counts).toMatchObject({ needsYou: 0, working: 2 })
    await until(at('8:30', 25))
    expect([now().counts.delivered, starts.length, app.failures]).toEqual([2, 2, []])
  })
  it('stops at what all of them may spend, and goes on when it is raised', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'works', minutes: 10 })
    const [a, b, c] = [spec(), spec(), spec()], { groupId } = await leave([a, b, c], { spendUsd: 0.1 }); await until(at('3:00', 25))
    expect([app.standing(a), app.standing(b), app.codes(a).at(-1)]).toEqual(['paused-limit', 'paused-limit', 'waiting-limit'])
    expect(list()).toMatchObject({ hold: { code: 'spend' }, counts: { paused: 2, waiting: 1 } })
    expect(list().spentUsd).toBeLessThan(0.15)
    app.engine.answers = () => work
    await host.schedule.act({ do: 'change', groupId, spendUsd: 5 } as never); await until(at('5:00', 25))
    expect([list().counts.delivered, app.failures]).toEqual([3, []])
  })
  it('does not begin the next Spec of a chain after its hour limit', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'works', minutes: 60, delivers: true })
    const [a, b] = [spec(), spec()], k = chain('Checkout', [a, b]); await leave([k], { to: at('0:15', 25) }); await until(at('3:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(a).state, app.record(b).state]).toEqual([[a], 'delivered', 'saved'])
    expect(list()).toMatchObject({ moment: 'over', counts: { delivered: 1, needsYou: 1 } })
    await host.schedule.act({ do: 'launch', ids: [list().items[0]!.id] }); await until(at('5:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(b).state, app.failures]).toEqual([[a, b], 'delivered', []])
  })
  it('does not let go of a chain whose Specs go out with no pull request: it keeps its place, and its hour limit', async () => {
    await evening({ places: 1 }); app.told.isOnlyPushed = true; app.engine.answers = () => work
    const [a, b, c, d] = [spec(), spec(), spec(), spec()], k = chain('Checkout', [a, b, c]); await leave([k, d], { to: at('0:25', 25) }); await until(at('5:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(b).state, app.record(c).state]).toEqual([[a, b], 'delivered', 'saved'])
    expect(list()).toMatchObject({ moment: 'over', counts: { delivered: 2, needsYou: 1, missed: 1 } })
    await host.schedule.act({ do: 'launch', ids: [list().items[0]!.id] }); await until(at('7:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(c).state, app.failures]).toEqual([[a, b, c], 'delivered', []])
  })
  it('starts nothing twice when the app is closed and opened, also in the middle of a launch', async () => {
    await evening(); app.engine.answers = () => work
    const ids = [spec(), spec(), spec()]; await leave(ids)
    door.push((_, go) => { go(); return new Promise(() => {}) })
    await until(at('23:31')); await app.closesApp(); await app.sleeps({ minutes: 10 }); await opens(); await until(at('7:30', 25))
    expect(starts.map(({ spec: id }) => id)).toEqual(ids)
    expect([list().counts.delivered, app.failures]).toEqual([3, []])
  })
  it('says in the morning that the computer slept, and launches nothing by itself', async () => {
    await evening(); app.engine.answers = () => work
    const [a, b] = [spec(), spec()]; await leave([a, b]); await until(at('23:00')); await app.sleeps({ hours: 9 }); await app.goesBy({ minutes: 5 })
    expect([starts, list().counts.missed, list().hold?.code]).toEqual([[], 2, 'slept'])
    expect(app.failures).toEqual([])
  })
  it('begins at once what the person launches as soon as they open the lid', async () => {
    await evening(); app.engine.answers = () => work
    const [a, b] = [spec(), spec()]; await leave([a, b]); await until(at('23:00')); await app.sleeps({ hours: 9 })
    await host.schedule.act({ do: 'launch', ids: list().items.map(({ id }) => id) }); await app.goesBy({ seconds: 60 })
    expect(starts.map(({ spec: id }) => id)).toEqual([a, b])
    await until(at('9:30', 25)); expect([app.record(a).state, app.record(b).state, app.failures]).toEqual(['delivered', 'delivered', []])
  })
  it('gives its places to what the person launches by hand, and lets go of what they launch', async () => {
    await evening({ places: 1 }); app.engine.answers = () => work
    const [a, b, c] = [spec(), spec(), spec()]; await leave([a, b]); await until(at('23:20')); start('shop', c, PERSON); start('shop', b, PERSON); await until(at('23:35'))
    expect(host.schedule.view()).toMatchObject({ places: { running: 1, most: 1 }, byHand: [{ specs: [{ id: b }] }, { specs: [{ id: c }] }] })
    expect(list()).toMatchObject({ hold: { code: 'slow' }, counts: { waiting: 1 } })
    await until(at('3:00', 25))
    expect(starts.map(({ spec: id, by }) => [id, by])).toEqual([[c, 'person'], [b, 'person'], [a, 'schedule']])
    expect(host.store.read().items.map(({ state, reason }) => [state, reason?.code])).toEqual(expect.arrayContaining([['launched', undefined], ['left', 'started']]))
    expect(app.failures).toEqual([])
  })
  it('waits for a plan that is used up, and begins nothing meanwhile', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 3 hours') })
    const ids = [spec(), spec(), spec()]; await leave(ids); await until(at('0:00', 25))
    expect(list()).toMatchObject({ hold: { code: 'quota' }, counts: { paused: 1, waiting: 2 } })
    app.engine.answers = () => work; await until(at('6:00', 25))
    expect([list().counts.delivered, starts.length, app.failures]).toEqual([3, 3, []])
  })
  it('asks an agent whose last turn failed when nobody on a rail waits for it, and does not begin the others until it answers', async () => {
    await evening(); const [x] = [spec()]; app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut }); start('shop', x, PERSON); await until(at('22:10'))
    expect(app.standing(x)).toBe('paused-signin')
    // One that waits on a rail says it for the others.
    const ids = [spec(), spec()]; await leave(ids); await until(at('0:10', 25))
    expect([starts.length, list().hold?.code, list().counts.needsYou]).toEqual([1, 'signin', 2])
    expect(list().items.map(({ lacks }) => lacks)).toMatchObject(ids.map(() => [{ code: 'signin', detail: 'Claude', command: 'claude auth login' }]))
    app.engine.answers = () => work; await until(at('4:00', 25))
    expect([list().counts.delivered, starts.length, app.failures]).toEqual([2, 3, []])
  })
  it('builds with another model of the same agent while the week of the first one is used up', async () => {
    await evening(); const ofOpus = (): number => app.rail('shop', { model: 'opus', launch: false }), [x, y, z] = [ofOpus(), ofOpus(), ofOpus()], others = [spec(), spec(), spec()]
    app.engine.answers = ({ spec: id }) => others.includes(id!) ? work : { kind: 'fails', text: "You've reached your Opus limit for this week. Switch models?" }
    start('shop', x, PERSON); start('shop', y, PERSON); await leave([z, ...others]); await until(at('23:35'))
    const last = () => list().items.find(({ specs }) => specs[0]!.id === z)!
    expect([starts.map(({ spec: id }) => id), last()]).toMatchObject([[x, y, others[0], others[1]], { state: 'waiting', lacks: [{ code: 'quota', detail: 'Claude' }] }])
    // The third one has not begun: it would only wait in line behind what comes back.
    await until(at('0:45', 25)); expect(others.map(id => app.record(id).state)).toEqual(['delivered', 'delivered', 'delivered'])
    // The agent is there again for its other models, and not for this one.
    await until(at('7:30', 25)); expect([last(), starts.map(({ spec: id }) => id), app.failures]).toMatchObject([{ state: 'missed', waits: true, reason: { code: 'lacks', lack: { code: 'quota', detail: 'Claude' } } }, [x, y, ...others], []])
  })
  it('begins although the last turn of an agent failed, if nobody waits for it', async () => {
    await evening(); const [x] = [spec()]; app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut }); const { env } = app.projects.get('shop')!
    void app.manager.sendMessage(loadSpec(env, x).record.conversationId!, 'How is it going?').catch(() => {}); await until(at('22:10'))
    const ids = [spec(), spec()]; await leave(ids); app.engine.answers = () => work; await until(at('3:00', 25))
    expect([list().counts.delivered, app.failures]).toEqual([2, []])
  })
  it('stays with the person who writes to one of them, and that one goes back to its rail', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'works', minutes: 20 }); const [a, b] = [spec(), spec()]; await leave([a, b]); await until(at('23:45')); app.writes(a, 'How is it going?'); await until(at('0:10', 25))
    expect(list().items.find(({ specs }) => specs[0]!.id === a)!.specs[0]!.standing).toBe('live')
    app.engine.answers = () => work; await until(at('4:00', 25))
    expect([list().counts.delivered, starts.length, app.failures]).toEqual([2, 2, []])
  })
  it('goes through a whole night of everything that may happen, with eight and a chain', async () => {
    await evening(); app.engine.answers = () => work
    const ids = Array.from({ length: 6 }, spec), members = [spec(), spec(), spec()], k = chain('Checkout', members)
    await leave([...ids.slice(0, 2), k, ...ids.slice(2)], { spendUsd: 20, to: at('9:00', 25) }); chainsTake = 2
    await until(at('0:40', 25)); app.network = 'down'; await app.goesBy({ minutes: 70 }); app.network = 'up'; await app.goesBy({ minutes: 40 })
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.limitUntil('in 1 hour') }); await app.goesBy({ minutes: 40 }); app.engine.answers = () => work; await app.goesBy({ minutes: 60 })
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.overloaded }); await app.goesBy({ minutes: 20 }); app.engine.answers = () => work
    await app.closesApp(); await app.sleeps({ minutes: 4 }); await opens(); await app.goesBy({ minutes: 30 }); await app.sleeps({ minutes: 45 }); await until(at('10:00', 25))
    const { counts, moment, spentUsd } = list()
    expect([moment, counts.delivered, counts.missed + counts.stopped + counts.needsYou]).toEqual(['over', 9, 0])
    expect(starts.map(({ spec: id }) => id).sort((one, other) => one - other)).toEqual([...ids, ...members].sort((one, other) => one - other))
    expect([app.engine.peak, app.failures]).toEqual([2, []])
    expect(spentUsd).toBeGreaterThan(0.17)
  })
  it('reads everything in little time with a project of two hundred Specs', async () => {
    await evening(); app.engine.answers = () => work; const ids = Array.from({ length: 200 }, spec); await leave(ids.slice(0, 40)); await until(at('23:32'))
    const time = (work: () => unknown): number => { const times = Array.from({ length: 5 }, () => { const from = performance.now(); work(); return performance.now() - from }).sort((x, y) => x - y); return Math.round(times[2]! * 10) / 10 }
    const real = { view: time(() => host.schedule.view()), says: time(() => host.schedule.says().holds('shop', ids[0]!)), keepsAwake: time(() => host.schedule.keepsAwake()) }
    process.stdout.write(`\nMS ${JSON.stringify(real)}\n`)
  })
  it('asks nobody to sign in for what its hour limit left for the person, and keeps no computer awake for it', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'works', minutes: 30 })
    const [a, b] = [spec(), spec()]; await leave([a, b], { to: at('2:00', 25) }); await until(at('0:15', 25)); app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut }); await until(at('1:50', 25))
    expect([app.standing(a), app.standing(b), [a, b].filter(id => app.state(id)!.asks).length]).toEqual(['paused-signin', 'paused-signin', 1])
    expect(list().hold).toMatchObject({ code: 'signin', agent: 'Claude', command: 'claude auth login' })
    const waits = () => railRows(app.projects.get('shop')!.env, { facts, delivering: () => false }).map(({ wait }) => !!wait); expect(waits()).toEqual([true, true])
    await until(at('2:10', 25)); const turns = app.engine.turns.length; await until(at('6:00', 25))
    expect([app.standing(a), app.standing(b), [a, b].filter(id => app.state(id)!.asks).length, app.keepsAwake(), app.engine.turns.length - turns]).toEqual(['paused-hour', 'paused-hour', 0, [], 0])
    expect(list().counts).toMatchObject({ needsYou: 2 }); expect([waits(), app.failures]).toEqual([[false, false], []])
  })
  it('lets out by itself what was finished and could not go out at its hour limit', async () => {
    await evening(); app.engine.answers = () => work
    const [a, b] = [spec(), spec()]; await leave([a, b], { to: at('0:30', 25) }); await until(at('23:45')); app.told.missing = MISSING.github; await until(at('0:45', 25))
    expect([app.standing(a), app.standing(b), list().moment, list().counts.needsYou]).toEqual(['paused-network', 'paused-network', 'over', 0])
    app.told.missing = null; await until(at('2:00', 25))
    expect([app.standing(a), app.standing(b), list().counts.delivered, app.failures]).toEqual(['delivered', 'delivered', 2, []])
  })
  it('does not begin the next Spec of a chain without money for it, nor after one that stopped', async () => {
    await evening({ places: 1 }); app.engine.answers = () => ({ kind: 'works', minutes: 60, delivers: true }); app.told.limitSpent = () => null
    const [a, b] = [spec(), spec()], k = chain('Checkout', [a, b]), { groupId } = await leave([k], { spendUsd: 0.01 }); await until(at('3:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(a).state, list().hold?.code]).toEqual([[a], 'delivered', 'spend'])
    app.engine.answers = () => ({ kind: 'idles', minutes: 5 }); await host.schedule.act({ do: 'change', groupId, spendUsd: 5 } as never); await until(at('5:00', 25))
    expect([starts.map(({ spec: id }) => id), app.record(b).state]).toEqual([[a, b], 'stopped'])
    const { counts } = list(); expect([counts.delivered, counts.stopped, loadChain(app.projects.get('shop')!.env, k).state]).toEqual([1, 1, 'running'])
    // Given another hour, the same chain goes on from the one that stopped.
    app.engine.answers = () => work; await leave([k], { from: at('5:30', 25), to: at('7:00', 25) }); await until(at('6:30', 25))
    expect([starts.map(({ spec: id }) => id), app.record(b).state, app.failures]).toEqual([[a, b, b], 'delivered', []])
  })
  it('begins another list with the agent that one on hold was waiting for', async () => {
    await evening(); app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    const [a, b, c] = [spec(), spec(), spec()]; await leave([a, b], { to: at('0:30', 25) }); await until(at('0:45', 25))
    // The first one waits for its agent, and so nothing else begins; at the hour limit both wait for the person.
    expect([starts.map(({ spec: id }) => id), app.standing(a), list().counts.needsYou, list().counts.missed]).toEqual([[a], 'paused-hour', 1, 1])
    await leave([c], { from: at('1:00', 25), to: at('7:00', 25) }); app.engine.answers = () => work; await until(at('2:00', 25))
    expect([app.record(c).state, starts.at(-1)!.spec, app.failures]).toEqual(['delivered', c, []])
  })
})
