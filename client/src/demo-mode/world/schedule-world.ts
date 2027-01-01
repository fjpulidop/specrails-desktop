/** What is scheduled, in each of the moments it is drawn in (`?state=`). It answers what `/api/schedule` would. */
import { dayOf } from '../../features/schedule/lib/hours'
import type { PlanPreview } from '../../features/schedule/lib/schedule-api'
import { leftOf } from '../../features/schedule/lib/view'
import type { Choices, Counts, GroupView, ItemView, Lack, LackCode, ScheduleView, Scheduled, SpecView } from '../../features/schedule/lib/view'
import { broadcast } from './live'
import { nightText, type NightText } from './night-text'
import { DEMO_PROJECT } from './project'

export const SHOP = DEMO_PROJECT.id, BOOKING = 'demo-project-002', WEB = 'demo-project-003'
const params = new URLSearchParams(window.location.search), language = (params.get('lang') ?? 'en').slice(0, 2), asked = params.get('state') ?? 'tonight'
const text = nightText(language), HALF_DAY = 12 * 3_600_000
/** The evening of the night that is shown: at 1:00 and at 8:05 it is the day before. */
const evening = new Date(Date.now() - HALF_DAY)
/** `at(0, '23:30')`: that evening; `at(1, '1:12')`: what came after midnight. */
const at = (day: number, time: string): string => { const [hour, minute] = time.split(':').map(Number); return new Date(evening.getFullYear(), evening.getMonth(), evening.getDate() + day, hour!, minute!).toISOString() }
const MINUTE = 60_000

type Id = keyof NightText['specs']
const HOME: Record<Id, 'shop' | 'booking' | 'web'> = { 17: 'booking', 18: 'booking', 19: 'booking', 20: 'booking', 31: 'web', 32: 'web', 51: 'shop', 52: 'shop', 53: 'shop', 54: 'shop', 55: 'shop' }
const PROJECT = { shop: { id: SHOP, name: text.shop }, booking: { id: BOOKING, name: text.booking }, web: { id: WEB, name: text.web } }
const CRITERIA: Record<Id, number> = { 17: 5, 18: 4, 19: 6, 20: 5, 31: 3, 32: 4, 51: 5, 52: 4, 53: 4, 54: 4, 55: 3 }
const MISSION: Record<Id, string> = { 17: 'm-week', 18: 'm-remind', 19: 'm-cancel', 20: 'm-remind', 31: 'm-search', 32: 'm-home', 51: 'm-choose', 52: 'm-email', 53: 'm-chain', 54: 'm-dates', 55: 'm-dates' }
const spec = (id: Id, more: Partial<SpecView> = {}): SpecView => ({ id, title: text.specs[id], mission: MISSION[id], standing: 'saved', criteria: { proven: 0, total: CRITERIA[id] }, workedMs: 0, spentUsd: null, ...more })
const pull = (number: number, repository: string) => ({ number, url: `https://github.com/example/${repository}/pull/${number}` })
const done = (id: Id, minutes: number, spentUsd: number, number: number, more: Partial<SpecView> = {}): SpecView => spec(id, { standing: 'delivered', criteria: { proven: CRITERIA[id], total: CRITERIA[id] }, workedMs: minutes * MINUTE, spentUsd, pullRequest: pull(number, text[HOME[id]]), ...more })
const looked = new Date(Date.now() - 3 * MINUTE).toISOString()
const item = (one: SpecView, more: Partial<ItemView> = {}): ItemView => ({ id: `i${one.id}`, project: PROJECT[HOME[one.id as Id]], what: { spec: one.id }, title: one.title, state: 'waiting', lacks: [], lookedAt: looked, agent: 'Claude', specs: [one], ...more })
const chainOf = (specs: SpecView[], chain: NonNullable<ItemView['chain']>, more: Partial<ItemView> = {}): ItemView => ({ id: 'iK1', project: PROJECT.shop, what: { chain: 'K1' }, title: text.chain, state: 'waiting', lacks: [], lookedAt: looked, agent: 'Claude', specs, chain, ...more })
const saved = (id: Id): SpecView => spec(id), begun: Partial<ItemView> = { state: 'launched' }
const lack = (code: LackCode, person: boolean, more: Partial<Lack> = {}): Lack => ({ code, person, since: looked, ...more })
const SIGNIN = lack('signin', true, { detail: 'Codex', command: 'codex login' })
const NONE: Counts = { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }
/** The night a list is of, by the morning it ends in: as the server says it (`nightOf`). */
const nightOf = (startsAt: string, endsAt: string): string | null => { const start = new Date(startsAt), midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + (start.getHours() < 7 ? 0 : 1)).getTime(); return Date.parse(endsAt) > midnight ? dayOf(midnight) : null }
const group = (id: string, startsAt: string, endsAt: string, items: ItemView[], counts: Partial<Counts>, more: Partial<GroupView> = {}): GroupView => ({ id, startsAt, endsAt, timeZone: 'Europe/Madrid', spendUsd: null, keepFree: 20, planSpent: [], awakeFrom: new Date(Date.now() - MINUTE).toISOString(), createdBy: 'app', moment: 'ahead', night: nightOf(startsAt, endsAt), counts: { ...NONE, ...counts }, spentUsd: 0, endedAt: null, hold: null, items, ...more })

const chainAhead = (): ItemView => chainOf([spec(51, { mission: 'm-chain' }), spec(52, { mission: 'm-chain', waitsFor: 51 }), spec(53, { mission: 'm-chain', waitsFor: 52 })], { id: 'K1', standing: 'ready', done: 0, spentUsd: null })
const tomorrow = (day = 1): GroupView => group('g2', at(day, '22:00'), at(day + 1, '7:00'), [item(saved(55)), item(saved(18))], { ready: 2 })
const tonight = (items = [chainAhead(), item(saved(54)), item(saved(31)), item(saved(19), { agent: 'Codex', lacks: [SIGNIN] })], counts: Partial<Counts> = { needsYou: 1, ready: 5 }, more: Partial<GroupView> = {}): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), items, counts, more)
const byHandNow = item(spec(17, { standing: 'working', criteria: { proven: 3, total: 5 }, step: { number: 3, of: 4, text: text.steps.week }, workedMs: 42 * MINUTE, spentUsd: 1.52, about: true, launchedAt: at(0, '22:05') }), begun)
const byHandDone = item(done(17, 67, 2.43, 57, { mergeable: true, launchedAt: at(0, '22:05') }), begun)
const earlier = [1, 2].map((days) => group(`g-${days}`, at(-days, '23:30'), at(1 - days, '7:00'), [item(done(days === 1 ? 32 : 20, 40, 2.1, 50 - days, { standing: 'merged' }), begun)], { delivered: 1 }, { moment: 'over', spentUsd: 2.1, endedAt: at(1 - days, '0:58') }))

/** How the rails of a list stand, by what holds all of it. */
const PAUSED = { quota: 'paused-quota', engine: 'paused-engine', signin: 'paused-signin', spend: 'paused-limit' } as const
const working = (hold: (NonNullable<GroupView['hold']> & { code: keyof typeof PAUSED }) | null = null): GroupView => {
  const held = hold ? { standing: PAUSED[hold.code] } : {}
  // What holds all of them is of one agent: what waits to begin lacks it too.
  const lacks = hold && hold.code !== 'spend' ? [lack(hold.code, hold.code === 'signin', { detail: hold.agent, until: hold.until, command: hold.command })] : []
  return group('g1', at(0, '23:30'), at(1, '7:00'), [
    chainOf([done(51, 49, 2.05, 142), spec(52, { standing: 'working', criteria: { proven: 1, total: 4 }, step: { number: 2, of: 3, text: text.steps.email }, workedMs: 23 * MINUTE, spentUsd: 0.77, about: true, ...held }), spec(53, { mission: null, waitsFor: 52 })], { id: 'K1', standing: 'working', done: 1, spentUsd: 2.82, about: true, pullRequest: pull(142, text.shop) }, begun),
    item(spec(31, { standing: 'working', criteria: { proven: 2, total: 3 }, step: { number: 3, of: 3, text: text.steps.search }, workedMs: 41 * MINUTE, spentUsd: 1.45, about: true, ...held }), begun),
    item(saved(19), hold ? { lacks } : { agent: 'Codex' }),
    item(done(54, 67, 2.47, 143, { mergeable: true }), begun),
  ], hold ? { paused: 2, waiting: lacks.some(({ person }) => person) ? 1 : 2, needsYou: lacks.some(({ person }) => person) ? 1 : 0, delivered: 2 } : { working: 2, waiting: 2, delivered: 2 }, { moment: 'working', spentUsd: 6.74, about: true, hold })
}
const STOP = { rule: 'noProgress' as const, reason: '', at: at(1, '1:18') }
const morning = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [
  chainOf([done(51, 49, 2.05, 142), spec(52, { standing: 'stopped', criteria: { proven: 2, total: 4 }, workedMs: 41 * MINUTE, spentUsd: 1.38, stop: STOP }), spec(53, { mission: null, waitsFor: 52 })], { id: 'K1', standing: 'stopped', done: 1, spentUsd: 3.43, pullRequest: pull(142, text.shop) }, begun),
  item(done(19, 95, 3.62, 58, { notes: ['findings'] }), { ...begun, agent: 'Codex' }),
  item(done(54, 67, 2.47, 143, { mergeable: true }), begun),
  item(done(31, 53, 1.88, 27, { mergeable: true }), begun),
], { delivered: 4, mergeable: 2, stopped: 1, behind: 1 }, { moment: 'over', planSpent: [{ agent: 'Claude', window: 'weekly', used: 14 }], spentUsd: 11.4, endedAt: at(1, '2:47') })

const missed = (reason: ItemView['reason']): Partial<ItemView> => ({ state: 'missed', reason, waits: true })
const slept = { code: 'asleep' as const, from: at(0, '23:10'), to: at(1, '7:30') }
const notBegun = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [chainOf(chainAhead().specs, chainAhead().chain!, missed(slept)), item(saved(54), missed(slept)), item(saved(31), missed(slept)), item(saved(19), missed(slept))], { missed: 6 }, { moment: 'over', hold: { code: 'slept', from: slept.from, to: slept.to } })
/** Two in a row stopped for the same: the others wait for the person. */
const cause = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [
  item(spec(54, { standing: 'stopped', criteria: { proven: 1, total: 4 }, workedMs: 12 * MINUTE, spentUsd: 0.6, stop: { ...STOP, at: at(0, '23:52') } }), begun),
  item(spec(31, { standing: 'stopped', criteria: { proven: 0, total: 3 }, workedMs: 9 * MINUTE, spentUsd: 0.41, stop: { ...STOP, at: at(1, '0:04') } }), begun),
  item(saved(19), { agent: 'Codex' }), item(saved(18)),
], { stopped: 2, waiting: 2 }, { moment: 'working', spentUsd: 1.01, hold: { code: 'sameCause', stop: STOP } })
/** A chain whose first Spec is delivered and whose checks do not finish: the others wait behind it. */
const checks = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [
  chainOf([done(51, 49, 2.05, 142, { standing: 'watching-ci' }), spec(52, { mission: null, waitsFor: 51 }), spec(53, { mission: null, waitsFor: 52 })], { id: 'K1', standing: 'checks', done: 0, spentUsd: 2.05, pullRequest: pull(142, text.shop) }, { ...begun, waits: true, reason: { code: 'checks', detail: '51' } }),
  item(spec(31, { standing: 'working', criteria: { proven: 2, total: 3 }, step: { number: 3, of: 3, text: text.steps.search }, workedMs: 41 * MINUTE, spentUsd: 1.45, about: true }), begun),
], { needsYou: 1, behind: 1, working: 1, delivered: 1 }, { moment: 'working', spentUsd: 3.5, about: true })
/** What did not begin, each for its own reason; and two that the hour found on hold. */
const reasons = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [
  item(spec(31, { standing: 'paused-quota', criteria: { proven: 2, total: 3 }, workedMs: 41 * MINUTE, spentUsd: 1.45 }), { ...begun, waits: true, heldAt: at(1, '7:00'), reason: { code: 'lacks', lack: lack('quota', false, { detail: 'Claude', until: at(1, '9:00') }) } }),
  item(spec(20, { standing: 'paused-limit', criteria: { proven: 3, total: 5 }, workedMs: 58 * MINUTE, spentUsd: 2.9 }), { ...begun, waits: true, heldAt: at(1, '7:00'), reason: { code: 'limit', usd: 20 } }),
  item(saved(19), { agent: 'Codex', ...missed({ code: 'lacks', lack: SIGNIN }) }),
  item(saved(54), missed({ code: 'limit', usd: 20 })),
  // It has another hour already: tomorrow's list.
  item(saved(55), { ...missed({ code: 'time' }), waits: undefined }),
  item(saved(18), missed({ code: 'lacks', lack: lack('provider', false, { detail: 'Claude' }) })),
  item(done(51, 49, 2.05, 142, { mergeable: true }), begun),
  item(saved(32), { state: 'left', reason: { code: 'started', live: true, at: at(0, '23:12') } }),
  item(saved(53), { state: 'left', reason: { code: 'closed' } }),
], { needsYou: 2, delivered: 1, mergeable: 1, missed: 4 }, { moment: 'over', spentUsd: 19.6, endedAt: at(1, '7:00') })
/** Its hour limit has passed, and one still finishes. */
const late = (): GroupView => group('g1', at(0, '23:30'), at(1, '7:00'), [
  item(saved(18), { ...missed({ code: 'time' }), waits: undefined }), item(saved(19), { agent: 'Codex', ...missed({ code: 'lacks', lack: SIGNIN }) }),
  item(spec(31, { standing: 'working', criteria: { proven: 2, total: 3 }, step: { number: 3, of: 3, text: text.steps.search }, workedMs: 41 * MINUTE, spentUsd: 1.45, about: true }), begun),
  item(done(54, 67, 2.47, 143, { mergeable: true }), begun),
], { working: 1, delivered: 1, mergeable: 1, missed: 2 }, { moment: 'over', spentUsd: 3.92, about: true, hold: { code: 'hourPassed' } })
/** One of the evening before it whose hour limit has passed too, and that still finishes: both are at work. */
const evening21 = (): GroupView => group('g0', at(0, '21:00'), at(1, '0:30'), [
  item(saved(32), { ...missed({ code: 'time' }) }), item(spec(20, { standing: 'working', criteria: { proven: 4, total: 5 }, step: { number: 3, of: 3, text: text.steps.week }, workedMs: 74 * MINUTE, spentUsd: 2.31, about: true }), begun), item(done(17, 58, 2.2, 56, { mergeable: true }), begun),
], { working: 1, delivered: 1, mergeable: 1, missed: 1 }, { moment: 'over', spentUsd: 4.51, about: true, hold: { code: 'hourPassed' } })
/** Its hour has come and nothing has begun: there is no place yet, the computer has just woken up, or what may be spent in a day is spent. */
const about = (hold: NonNullable<GroupView['hold']>, lacks: Lack[] = []): GroupView => tonight([chainAhead(), item(saved(54)), item(saved(31))].map((one) => ({ ...one, lacks })), { waiting: 5 }, { moment: 'working', hold })
/** One row for each thing that can be missing: the longest sentences of the page. */
const LACKS: Array<[Id, Lack]> = [
  [54, lack('agent', true, { detail: 'Codex' })], [19, SIGNIN], [31, lack('commands', true, { count: 3 })], [55, lack('repository', true, { detail: 'orders-api' })], [18, lack('no_access', true, { repository: 'example/orders-api' })],
  [20, lack('disk', true, { bytes: 1.4e9 })], [32, lack('own_limit', true, { minutes: 240 })], [51, lack('question', true)], [52, lack('quota', false, { detail: 'Claude', until: at(1, '3:20') })], [53, lack('network', false)],
]
const lacking = (): GroupView => tonight(LACKS.map(([id, one]) => item(saved(id), { lacks: [one] })), { needsYou: 8, waiting: 2 })
const forty = (): GroupView => tonight(Array.from({ length: 40 }, (_, index) => { const id = ([54, 31, 19, 55, 18, 32, 20, 51, 52, 53] as Id[])[index % 10]!; return { ...item(saved(id)), id: `n${index}`, what: { spec: 100 + index }, specs: [{ ...saved(id), id: 100 + index }] } }), { ready: 40 }, { spendUsd: 60 })

const views: Record<string, () => Partial<ScheduleView>> = {
  tonight: () => ({ places: { running: 1, most: 2 }, byHand: [byHandNow], groups: [tonight(), tomorrow()] }),
  ready: () => ({ groups: [tonight([chainAhead(), item(saved(54)), item(saved(31)), item(saved(19))], { ready: 6 })] }),
  missing: () => ({ groups: [lacking()] }),
  battery: () => ({ awake: 'battery', groups: [tonight()] }),
  off: () => ({ awake: 'off', groups: [tonight([item(saved(54), { lookedAt: null })], { waiting: 1 })] }),
  later: () => ({ groups: [group('g3', at(3, '22:00'), at(4, '7:00'), [item(saved(55)), item(saved(18), { lacks: [lack('question', true)] })], { needsYou: 1, ready: 1 }, { awakeFrom: at(3, '10:00') })] }),
  working: () => ({ places: { running: 2, most: 2 }, groups: [working(), tomorrow()] }),
  hold: () => ({ groups: [working({ code: 'quota', agent: 'Claude', until: at(1, '3:20') })] }),
  // It comes back after the hour limit: they do not go on by themselves.
  planLater: () => ({ groups: [working({ code: 'quota', agent: 'Claude', until: at(1, '8:10') })] }),
  failing: () => ({ groups: [working({ code: 'engine', agent: 'Claude', since: at(1, '0:41') })] }),
  signin: () => ({ groups: [working({ code: 'signin', agent: 'Claude', since: at(1, '0:41'), command: 'claude auth login' })] }),
  several: () => ({ places: { running: 4, most: 4 }, byHand: [byHandNow], groups: [working(), group('g4', at(1, '0:30'), at(1, '6:00'), [item(spec(20, { standing: 'working', workedMs: 9 * MINUTE, spentUsd: 0.2, about: true }), begun), item(saved(32))], { working: 1, waiting: 1 }, { moment: 'working', spentUsd: 0.2, about: true, spendUsd: null })] }),
  morning: () => ({ byHand: [byHandDone], groups: [tomorrow(), morning(), ...earlier] }),
  missed: () => ({ groups: [notBegun(), ...earlier] }),
  reasons: () => ({ groups: [tomorrow(), reasons()] }),
  one: () => ({ groups: [group('g1', at(0, '23:30'), at(1, '7:00'), [item(saved(19), { agent: 'Codex', ...missed({ code: 'lacks', lack: SIGNIN }) }), item(done(54, 67, 2.47, 143, { mergeable: true }), begun)], { delivered: 1, mergeable: 1, missed: 1 }, { moment: 'over', spentUsd: 2.47, endedAt: at(1, '0:37') })] }),
  cause: () => ({ groups: [cause()] }),
  checks: () => ({ places: { running: 1, most: 2 }, groups: [checks()] }),
  spend: () => ({ groups: [{ ...working({ code: 'spend' }), spendUsd: 20, spentUsd: 20.4 }] }),
  plan: () => ({ groups: [about({ code: 'plan', agent: 'Claude', free: 20, until: at(1, '3:20') }, [lack('plan', false, { detail: 'Claude', free: 20, until: at(1, '3:20') })])] }),
  late: () => ({ places: { running: 1, most: 2 }, groups: [tomorrow(), late()] }),
  overlapping: () => ({ places: { running: 3, most: 3 }, groups: [working(), tomorrow(), evening21()] }),
  slow: () => ({ places: { running: 1, most: 1 }, byHand: [byHandNow], groups: [about({ code: 'slow' })] }),
  dayLimit: () => ({ groups: [about({ code: 'limit', until: at(1, '0:00') }, [lack('limit', false, { until: at(1, '0:00') })])] }),
  awake: () => ({ groups: [about({ code: 'justAwake' })] }),
  forty: () => ({ groups: [forty()] }),
  none: () => ({ last: null }),
}
let view: ScheduleView = { at: new Date().toISOString(), timeZone: 'Europe/Madrid', places: { running: 0, most: 2 }, awake: 'plugged', groups: [], byHand: [], last: { hour: '23:30', endHour: '07:00', spendUsd: null, keepFree: 20 }, ...views[asked]?.(), quiet: null, tell: [] }
if (params.get('last') === 'none') view = { ...view, last: null }

const choice = (id: Id) => ({ what: { spec: id } as Scheduled, title: text.specs[id], count: 1, criteria: CRITERIA[id], lacks: [], agent: 'Claude', minutes: 240 })
const choices = (): Choices => {
  const has = new Set(view.groups.filter(({ moment }) => moment !== 'over').flatMap(({ items }) => items.flatMap(({ specs }) => specs.map((one) => one.id)))), isFirst = !has.size
  const free = (ids: Id[]) => ids.filter((id) => !has.has(id)).map(choice), many = asked === 'forty' || params.has('many') ? Array.from({ length: 33 }, (_, index) => ({ ...choice(([55, 18, 32, 20] as Id[])[index % 4]!), what: { spec: 200 + index } })) : []
  return {
    projects: [
      { id: SHOP, name: text.shop, items: [...(has.has(51) ? [] : [{ what: { chain: 'K1' }, title: text.chain, count: 3, criteria: 13, lacks: [], agent: 'Claude', minutes: 240 }]), ...free([54, 55]), ...many] },
      { id: BOOKING, name: text.booking, items: free(isFirst ? [18] : [18, 20]) }, { id: WEB, name: text.web, items: free(isFirst ? [31] : [31, 32]) },
    ].filter(({ items }) => items.length && !params.has('nothing')),
    notYet: [
      { projectId: BOOKING, what: { spec: 17 }, id: 17, title: text.specs[17], why: 'building' }, { projectId: BOOKING, what: { spec: 19 }, id: 19, title: text.specs[19], why: has.has(19) ? 'scheduled' : 'waitsForYou', ...(has.has(19) ? { at: view.groups[0]!.startsAt } : {}) },
      ...(isFirst ? [{ projectId: BOOKING, what: { spec: 20 }, id: 20, title: text.specs[20], why: 'intent' as const }, { projectId: WEB, what: { spec: 32 }, id: 32, title: text.specs[32], why: 'elsewhere' as const, detail: text.laptop }] : []),
    ],
    estimate: { perSpecUsd: 2.4 }, silent: params.has('silent') ? ['Kimi'] : [], dailyLimit: params.has('daily'), plans: params.has('key') ? [] : [{ agent: 'Claude', left: params.has('plan') ? 14 : 71, window: 'weekly' }, { agent: 'Codex', left: 88, window: 'weekly' }], paid: params.has('key') ? ['Claude'] : [],
  }
}

let taken: Array<{ groupId: string; index: number; item: ItemView }> = []
const tell = (): void => broadcast({ type: 'desktop.schedule' })
const change = (next: (groups: GroupView[]) => GroupView[]): void => { view = { ...view, groups: next(view.groups), at: new Date().toISOString() }; tell() }
const recount = (one: GroupView): GroupView => { const waiting = one.items.filter(({ state }) => state === 'waiting'), sum = (items: ItemView[]) => items.reduce((all, { specs }) => all + specs.length, 0), needs = waiting.filter(({ lacks }) => lacks.some(({ person }) => person)); return one.moment === 'ahead' ? { ...one, counts: { ...NONE, needsYou: sum(needs), ready: sum(waiting) - sum(needs) } } : one }
const without = (ids: string[]) => (groups: GroupView[]): GroupView[] => groups.map((one) => recount({ ...one, items: one.items.filter(({ id }) => !ids.includes(id)) })).filter(({ items }) => items.length)
const made = (projectId: string, what: Scheduled): ItemView => ('chain' in what ? chainAhead() : { ...item(spec(what.spec as Id)), project: Object.values(PROJECT).find(({ id }) => id === projectId)! })

/** The answer to a call of `/api/schedule…`; undefined: it does not come (no connection). */
export function scheduleAnswer(method: string, path: string, body: Record<string, unknown>): { status: number; body: unknown } | undefined | 'never' {
  if (method === 'GET' && path === '') return asked === 'loading' ? 'never' : asked === 'failed' || window.sessionStorage.getItem('schedule-down') ? { status: 503, body: {} } : { status: 200, body: view }
  if (method === 'GET' && path === '/choices') return params.has('slow-choices') ? 'never' : { status: 200, body: choices() }
  // For one that is launched by hand: `?lacks=push`.
  if (path === '/look') { const code = params.get('lacks') as LackCode | null; return { status: 200, body: { lacks: code ? [lack(code, code !== 'fetch', { repository: 'example/orders-api' })] : [] } } }
  const ids = (body.ids as string[] | undefined) ?? [], place = (items: ItemView[]): void => {
    // As the server gives them: what is ahead by its hour, and what is over from the last one back.
    const inOrder = (a: GroupView, b: GroupView): number => Number(a.moment === 'over') - Number(b.moment === 'over') || (a.moment === 'over' ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt))
    if (typeof body.groupId === 'string') { change((groups) => groups.map((one) => (one.id === body.groupId ? recount({ ...one, items: [...one.items, ...items] }) : one))); return }
    change((groups) => [...groups, recount(group(`g${Date.now()}`, String(body.startsAt), String(body.endsAt), items, {}, { spendUsd: body.spendUsd as number | null, keepFree: body.keepFree as number | null }))].sort(inOrder))
  }
  const found = view.groups.flatMap((one) => one.items.map((entry, index) => ({ groupId: one.id, index, item: entry }))).filter((entry) => ids.includes(entry.item.id))
  if (path === '/items' && method === 'PATCH') change((groups) => groups.map((one) => recount({ ...one, items: one.items.map((entry) => (ids.includes(entry.id) ? { ...entry, lacks: entry.lacks.filter(({ code }) => code !== 'agent') } : entry)) })))
  else if (path === '/items') place((body.items as Array<{ projectId: string; what: Scheduled }>).map(({ projectId, what }) => made(projectId, what)))
  // What a night left stays in it as it was, and gets a new row.
  else if (path === '/items/move') { const isLeft = found.some((entry) => entry.item.waits); if (isLeft) change((groups) => groups.map((one) => ({ ...one, items: one.items.map((entry) => (ids.includes(entry.id) ? { ...entry, waits: undefined } : entry)) }))); else change(without(ids)); place(found.map((entry) => ({ ...entry.item, id: isLeft ? `${entry.item.id}-again` : entry.item.id, state: 'waiting', reason: undefined, heldAt: undefined, waits: undefined }))) }
  else if (path === '/items/remove' || path === '/items/launch') { taken = found; change(without(ids)) }
  else if (path === '/items/restore') change((groups) => groups.map((one) => { const items = [...one.items]; for (const entry of taken) if (entry.groupId === one.id) items.splice(entry.index, 0, entry.item); return recount({ ...one, items }) }))
  else if (path.endsWith('/go-on')) change((groups) => groups.map((one) => (path.includes(one.id) ? { ...one, hold: null } : one)))
  else if (path.startsWith('/groups/')) {
    const { order, startsAt, endsAt, spendUsd, keepFree } = body as { order?: string[]; startsAt?: string; endsAt?: string; spendUsd?: number | null; keepFree?: number | null }
    change((groups) => groups.map((one) => (one.id !== path.slice(8) ? one : { ...one, ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}), ...(spendUsd === undefined ? {} : { spendUsd, hold: null }), ...(keepFree === undefined ? {} : { keepFree }), ...(order ? { items: order.map((id) => one.items.find((entry) => entry.id === id)!) } : {}) })))
  }
  // What came of it, as the server answers it.
  const to = view.groups.find(({ id }) => id === body.groupId), count = found.length ? found.map(({ item: entry }) => leftOf(entry)) : ((body.items as Array<{ what: Scheduled }> | undefined) ?? []).map(({ what }) => ('chain' in what ? 3 : 1))
  return { status: 200, body: { groupId: body.groupId ?? 'g1', startsAt: body.startsAt ?? to?.startsAt ?? view.at, goes: count.map((one) => ({ count: one })), already: [], not: [] } }
}
/** The person says that what they waited for is there: they go on, a moment later. */
export function triedAgain(): void { window.setTimeout(() => change((groups) => groups.map((one) => (one.hold?.agent ? working() : one))), 4000) }
/** What the page changes of the settings of the app. */
export function settingsChanged({ keepAwake, railCapacity }: { keepAwake?: unknown; railCapacity?: unknown }): void {
  if (keepAwake === 'runs') view = { ...view, awake: 'plugged' }
  if (typeof railCapacity === 'number') view = { ...view, places: { ...view.places, most: railCapacity } }
  tell()
}
/** What the plan of an agent would do, as its card reads it; and what it answers once it is accepted. */
export const planAnswer = (isApplied: boolean): PlanPreview | { groupId: string; startsAt: string } => {
  const goes = [{ projectId: SHOP, project: text.shop, what: { chain: 'K1' }, title: text.chain, count: 3, agent: 'Claude', lacks: [] }, { projectId: SHOP, project: text.shop, what: { spec: 54 }, title: text.specs[54], count: 1, agent: 'Claude', lacks: [] }, { projectId: BOOKING, project: text.booking, what: { spec: 19 }, title: text.specs[19], count: 1, agent: 'Codex', lacks: [SIGNIN] }]
  if (isApplied) { change((groups) => [...groups, recount(group('g1', at(0, '23:30'), at(1, '7:00'), goes.map(({ projectId, what, lacks }) => ({ ...made(projectId, what), lacks })), {}))]); return { groupId: 'g1', startsAt: at(0, '23:30') } }
  return {
    reason: params.get('reason') === 'none' ? null : text.reason, decided: false,
    outcome: { groupId: null, startsAt: at(0, '23:30'), endsAt: at(1, '7:00'), timeZone: 'Europe/Madrid', spendUsd: null, keepFree: 20, goes, already: [], not: params.has('left-out') ? [{ projectId: BOOKING, what: { spec: 20 }, id: 20, title: text.specs[20], why: 'intent' }] : [], others: 0, running: 0, letsMore: true, seen: 'drawing' },
  }
}
/** Somebody else changes it (the phone, an assistant): the page learns it as it would from the server. */
Object.assign(window, { scheduleDrawing: { change: () => change(without(['i54'])), down: () => { window.sessionStorage.setItem('schedule-down', '1'); tell() }, tell } })
