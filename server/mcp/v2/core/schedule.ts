/**
 * What is scheduled, for an assistant: the words of its page, each list and row with its state and why, and what the person can do.
 * The figures and the codes come counted from `/api/schedule`, and the sentences are the page's own (`modules/schedule/words`).
 */
import type { DbInstance } from '../../../db'
import { readSchedule } from '../../../modules/schedule/adapters/store'
import type { Counts, GroupView, ItemView, Mark, Outcome, PlanLeft, Scheduled, ScheduleView } from '../../../modules/schedule'
import { marksOf } from '../../../modules/schedule'
import type { InboxSchedule } from '../../../modules/inbox/domain'
import { amountOf, oneStop, sentences } from '../../../modules/schedule/words/put-together'
import { goneWords, holdWords, lackWords, missedWords, startsWords, type Words } from '../../../modules/schedule/words/said'
import { heading, isTonight, phrase, sentence } from '../../../modules/schedule/words/when'
import { stoppedWhy, type Projected } from './decision-sources'
import type { DecisionStateInput, OfferDraft } from './decision-state'
import { LOCALE, hasMessage, type Lang, type Translate } from './lang'
import { formatRef, type Ref } from './refs'
import type { CanonicalStatus } from './status-map'
import { asRecord, type Row } from './text'

const SPECS = 'specrails_specs'
export const scheduleRef = (groupId: string): Ref => formatRef('schedule', groupId)
/** The schedule as its route answers it, with the names that an assistant calls its projects by. */
export interface Reading { view: ScheduleView; words: Words; slugOf: (projectId: string) => string; /** The name of the computer that it is of, when it is another one. */ computer?: string }

// ── Words ───────────────────────────────────────────────────────────────

/** The texts of the page, by the same keys: with their plural, and without a full stop after another. `computer`: what says «this computer» is said of that one (`…_there`). */
export function scheduleWords(t: Translate, language: Lang, now: number, timeZone: string, computer?: string): Words {
  const plural = new Intl.PluralRules(language)
  const s = (key: string, params: Record<string, string | number | undefined> = {}): string => {
    const { count } = params, there = `schedule.${key}_there`, of = computer && (hasMessage(there) || hasMessage(`${there}_one`)) ? there : `schedule.${key}`, one = `${of}_one`
    const full = typeof count !== 'number' || !hasMessage(one) ? of : count === 1 || plural.select(count) === 'one' ? one : `${of}_other`
    return oneStop(t(full, computer ? { computer, ...params } : params))
  }
  return { s, language, clock: { s, language, tag: LOCALE[language], timeZone, now } }
}
export const readingOf = (view: ScheduleView, t: Translate, language: Lang, slugOf: Reading['slugOf'], computer?: string): Reading =>
  ({ view, slugOf, words: scheduleWords(t, language, Date.parse(view.at), view.timeZone, computer), ...(computer ? { computer } : {}) })
/** A call about the schedule of another computer names it: a list, or what is in it, is only found there. */
export function callThere<Call extends { args: Row }>({ computer }: Pick<Reading, 'computer'>, said: Call): Call {
  return computer && said.args.action === 'schedule' ? { ...said, args: { ...said.args, options: { ...asRecord(said.args.options), computer } } } : said
}
/** What can be done with it, from here. */
export const offersThere = (reading: Pick<Reading, 'computer'>, offers: readonly OfferDraft[], t: Translate): readonly OfferDraft[] => !reading.computer ? offers : offers.map(one => {
  const effectKey = one.effectKey ?? one.labelKey.replace('.offer.', '.choice.')
  return { ...one, call: callThere(reading, one.call), ...(hasMessage(effectKey) ? { effect: t(effectKey, { onThisComputer: t('core.word.on_computer', { name: reading.computer }) }) } : {}) }
})

/** «4 listas para empezar, 1 te necesita antes de las 23:30»: first what waits for the person, except before the hour, when nothing has gone wrong yet. */
export function countsWords(counts: Counts, group: Pick<GroupView, 'moment' | 'startsAt'> | null, { s, clock }: Words): string {
  const said = (key: string, count: number, params: Record<string, string> = {}): string[] => count ? [s(`sum.${key}`, { count, ...params })] : []
  const parts = group?.moment === 'ahead'
    ? [...said('ready', counts.ready), ...said('waiting', counts.waiting), ...said('needsYouBefore', counts.needsYou, { before: phrase(clock, 'before', Date.parse(group.startsAt)) })]
    : [...said('delivered', counts.delivered), ...said('mergeable', counts.mergeable), ...said('working', counts.working), ...said('paused', counts.paused), ...said('waiting', counts.waiting), ...said('needsYou', counts.needsYou),
      ...said('stopped', counts.stopped), ...said('missed', counts.missed)]
  return parts.reduce((first, second) => first ? s('sum.join', { first, second }) : second, '')
}
export const listName = (group: Pick<GroupView, 'startsAt'>, { clock, language }: Words): string => sentence(heading(clock, Date.parse(group.startsAt)), language)
/** «shop/41 Sizes in the shop»: with its project only where there is more than one. */
export function nameOf({ projectId, what, title }: { projectId: string; what: Scheduled; title: string }, slugOf: Reading['slugOf'], isOneProject: boolean): string {
  return `${isOneProject ? '' : `${slugOf(projectId)}/`}${'spec' in what ? `${isOneProject ? '#' : ''}${what.spec}` : what.chain} ${title}`
}

// ── A row ───────────────────────────────────────────────────────────────

export const refOfWhat = (slug: string, what: Scheduled): Ref => 'spec' in what ? formatRef('spec', what.spec, slug) : formatRef('chain', what.chain, slug)
const DELIVERED: ReadonlySet<string> = new Set(['delivered', 'watching-ci'])
function stateOf(item: ItemView, group: Pick<GroupView, 'moment'> | null): string {
  const standings = item.specs.map(({ standing }) => standing), [first] = standings
  if (item.state === 'waiting') return item.lacks.some(({ person }) => person) ? 'needs_you' : !item.lookedAt ? 'checking' : group?.moment === 'ahead' && !item.lacks.length ? 'ready' : 'waiting'
  if (item.state === 'launching') return 'starting'
  if (item.state === 'missed') return 'did_not_start'
  if (item.state === 'left') return 'left'
  if (item.waits || item.heldAt) return 'halfway'
  if (standings.some(standing => standing.startsWith('paused'))) return 'paused'
  if (item.chain) return { ready: 'waiting', working: 'working', checks: 'waiting', stopped: 'stopped', held: 'paused', done: standings.every(standing => standing === 'merged') ? 'merged' : 'delivered' }[item.chain.standing]
  return !first || first === 'gone' ? 'left' : first === 'saved' || first === 'queued' ? 'waiting' : first === 'live' ? 'with_you' : first === 'stopped' || first === 'merged' ? first : DELIVERED.has(first) ? 'delivered' : 'working'
}
/** The call that puts right what is missing, when there is one. The rest is only said. */
function mends(item: Pick<ItemView, 'specs' | 'what'>, code: string, ref: Ref, slug: string): { tool: string; args: Row; needs?: string[] } | null {
  const spec = item.specs.find(({ standing }) => standing === 'saved' || standing === 'stopped') ?? item.specs[0], own = spec ? formatRef('spec', spec.id, slug) : ref
  const record = (options: Row) => ({ tool: SPECS, args: { action: 'record', ref: own, options } })
  if (code === 'commands') return record({ op: 'commands' })
  if (code === 'own_limit') return record({ op: 'rule', rule: 'budget' })
  if (code === 'question' && spec?.mission) return { tool: 'specrails_missions', args: { action: 'get', ref: formatRef('mission', spec.mission) } }
  return code === 'agent' ? { tool: SPECS, args: { action: 'schedule', refs: [ref], options: { op: 'set' } }, needs: ['options.engine'] } : null
}
export function rowLine(item: ItemView, group: GroupView | null, reading: Reading, t: Translate): Row {
  const { words, slugOf } = reading, slug = slugOf(item.project.id), ref = refOfWhat(slug, item.what), state = stateOf(item, group), tonight = !!group && isTonight(words.clock, Date.parse(group.startsAt))
  const lacks = item.state === 'waiting' ? item.lacks : [], stopped = item.specs.find(({ standing }) => standing === 'stopped'), pr = item.chain?.pullRequest ?? item.specs[0]?.pullRequest
  const why = item.reason && (item.state === 'missed' || item.waits || item.heldAt) && group ? missedWords(item.reason, group, words, !!item.heldAt)
    : item.reason && item.state === 'left' ? goneWords(item.reason, words) : stopped?.stop ? t(stoppedWhy(stopped.stop).reasonKey, stoppedWhy(stopped.stop).params) : null
  const spent = item.chain ? item.chain.spentUsd : item.specs[0]?.spentUsd
  return {
    ref, title: item.title, state, agent: item.agent,
    ...('chain' in item.what ? { specs: item.specs.map(({ id, title, standing }) => ({ ref: formatRef('spec', id, slug), title, standing })) } : {}),
    ...(lacks.length ? { needs: lacks.map(lack => { const next = lack.person ? mends(item, lack.code, ref, slug) : null; return { code: lack.code, person: lack.person, text: lackWords(lack, tonight, words, group?.endsAt), ...(lack.command ? { command: lack.command } : {}), ...(next ? { next: callThere(reading, next) } : {}) } }) } : {}),
    ...(why ? { why } : {}), ...(stopped ? { stop: stopped.stop?.rule } : {}), ...(pr ? { pr: pr.number } : {}), ...((item.chain ?? item.specs[0])?.mergeable ? { mergeable: true } : {}),
    ...(item.specs[0]?.notes?.length && !item.chain ? { notes: item.specs[0].notes } : {}), ...(spent ? { spentUsd: Number(spent.toFixed(2)) } : {}),
  }
}

// ── A list ──────────────────────────────────────────────────────────────

const call = (groupId: string, options?: Row): OfferDraft['call'] => ({ tool: SPECS, args: { action: 'schedule', ref: scheduleRef(groupId), ...(options ? { options } : {}) } })
const offer = (groupId: string, id: string, options?: Row, needs?: string[]): OfferDraft => ({ id, labelKey: `schedule.offer.${id}`, call: call(groupId, options), ...(needs ? { needs } : {}) })
const AT_REST = { quota: 'quota', quotaNoHour: 'quota', plan: 'quota', network: 'network', provider: 'provider', engine: 'engine', limit: 'limit' } as const
/** Its state, what holds it and what can be done with it: the first one is what is recommended. */
export function projectSchedule(group: GroupView, words: Words): Projected {
  const { id, moment, hold, counts, items } = group, see = offer(id, 'see'), set = offer(id, 'set', { op: 'set' }, ['options'])
  const held = (kind: NonNullable<Projected['hold']>['kind'], code: string, since: string | null, reason: string, resumeAt?: string): Pick<Projected, 'hold'> => ({ hold: { kind, code, since, reason, ...(resumeAt ? { resumeAt } : {}) } })
  if (moment === 'ahead') {
    const lacking = items.flatMap(({ state, lacks }) => state === 'waiting' ? lacks.filter(({ person }) => person) : []), acts = [see, offer(id, 'now', { op: 'now' }), offer(id, 'move', { op: 'move' }, ['options.at']), set, offer(id, 'remove', { op: 'remove' })]
    return lacking.length ? { status: 'needs_you', ...held('schedule', 'missing', lacking.map(({ since }) => since).sort()[0] ?? null, lackWords(lacking[0]!, isTonight(words.clock, Date.parse(group.startsAt)), words, group.endsAt)), offers: acts } : { status: 'queued', offers: acts }
  }
  if (moment === 'over') {
    if (items.some(({ waits, heldAt }) => waits || heldAt)) return { status: 'needs_you', ...held('schedule', 'left', group.endsAt, hold ? holdWords(hold, group, words) : countsWords(counts, group, words)), offers: [see, ...overOffers(id)] }
    return { status: counts.working ? 'running' : 'succeeded', offers: [see] }
  }
  const why = hold ? holdWords(hold, group, words) : ''
  if (hold?.code === 'signin') return { status: 'needs_you', ...held('signin', 'signin', hold.since ?? null, why), offers: [see] }
  if (hold?.code === 'spend') return { status: 'needs_you', ...held('schedule', 'spend', hold.since ?? null, why), offers: [raise(id), see] }
  if (hold?.code === 'sameCause') return { status: 'needs_you', ...held('schedule', hold.detail === 'atOnce' ? 'atOnce' : 'sameCause', hold.since ?? null, why), offers: [see, offer(id, 'go_on', { op: 'go_on' })] }
  const rest = hold && AT_REST[hold.code as keyof typeof AT_REST]
  return rest ? { status: 'blocked', ...held(rest, hold.code, hold.since ?? null, why, hold.until), offers: [see] } : { status: 'running', offers: [see, set] }
}
const overOffers = (id: string): OfferDraft[] => [offer(id, 'tonight_all', { op: 'move', at: 'tonight' }), offer(id, 'now', { op: 'now' })]
const raise = (id: string): OfferDraft => offer(id, 'raise', { op: 'set' }, ['options.spendUsd'])

/** What of it waits for the person, as Needs attention has it. */
export function projectWaiting(item: InboxSchedule & { at: string; ref: Ref }, words: Words): Projected {
  const { groupId: id, why, at: since, count, halfway = 0 } = item, group = item as unknown as GroupView, see = offer(id, 'see')
  const held = (code: string, reason: string) => ({ status: 'needs_you' as CanonicalStatus, hold: { kind: 'schedule' as const, code, since, reason } })
  const all = count > 1 ? words.s('inbox.leftGroup', { count }) : ''
  switch (why) {
    case 'missing': return { ...held(why, lackWords(item.lack as never, isTonight(words.clock, Date.parse(item.startsAt)), words, item.endsAt)), offers: [offer(id, 'check', { op: 'check' }), see] }
    case 'over': return { ...held('left', sentences([all, item.reason && missedWords(item.reason as never, group, words, halfway > 0)], words.language)), offers: [...overOffers(id), see], recommended: 'tonight_all' }
    case 'spend': return { ...held(why, words.s('group.spend', { amount: amountOf(item.usd ?? 0, words.language) })), offers: [raise(id), see] }
    default: return { ...held(why, words.s(`group.${why}`)), offers: [offer(id, 'go_on', { op: 'go_on' }), see], recommended: 'see' }
  }
}

/** A list as it is read. `most`: how many of its rows; the ones that need the person go first. */
export function listLine(group: GroupView, reading: Reading, t: Translate, most: number): Row {
  const { words } = reading, { status, hold } = projectSchedule(group, words), needs = (item: ItemView): number => ['needs_you', 'halfway', 'did_not_start', 'stopped'].indexOf(stateOf(item, group)) >= 0 ? 0 : 1
  const counts = Object.fromEntries(Object.entries(group.counts).filter(([, count]) => count)), rows = [...group.items].sort((a, b) => needs(a) - needs(b))
  return {
    ref: scheduleRef(group.id), when: listName(group, words), startsAt: group.startsAt, endsAt: group.endsAt, timeZone: group.timeZone, moment: group.moment, status, ...(hold?.reason ? { why: hold.reason } : {}),
    keepFree: group.keepFree, spendUsd: group.spendUsd, spentUsd: Number(group.spentUsd.toFixed(2)), ...(group.planSpent.length ? { planSpent: group.planSpent } : {}), counts,
    items: rows.slice(0, most).map(item => rowLine(item, group, reading, t)), ...(rows.length > most ? { more: rows.length - most } : {}),
  }
}
/** The lists of the last night that is over, while it is a day old at most and nothing later has begun. */
export function lastNightOf({ groups, at }: Pick<ScheduleView, 'groups' | 'at'>): GroupView[] {
  const last = groups.find(({ moment }) => moment === 'over')
  if (!last || Date.parse(at) - Date.parse(last.endsAt) > 86_400_000 || groups.some(({ moment, startsAt }) => moment === 'working' && startsAt > last.startsAt)) return []
  return groups.filter(({ moment, id, night }) => moment === 'over' && (id === last.id || (!!night && night === last.night)))
}
export const addUp = (groups: readonly GroupView[]): Counts => groups.reduce((sum, { counts }) => Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, count + (sum[key as keyof Counts] ?? 0)])) as unknown as Counts, {} as Counts)

// ── Said elsewhere ──────────────────────────────────────────────────────

/** Which Specs and chains have an hour, for the lists and the offers of everybody else: read from the database, which is what those have. */
export function scheduledMarks(db: DbInstance, now = Date.now()): (projectId: string, what: Scheduled) => Mark | undefined {
  const marks = marksOf(readSchedule(db), new Date(now).toISOString())
  const key = (projectId: string, what: Scheduled): string => `${projectId}/${'spec' in what ? what.spec : what.chain}`, known = new Map(marks.map(mark => [key(mark.projectId, mark.what), mark]))
  return (projectId, what) => known.get(key(projectId, what))
}
const HERE = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
export function markLine(mark: Mark, t: Translate, language: Lang, now = Date.now()): Row {
  const words = scheduleWords(t, language, now, HERE())
  return { ref: scheduleRef(mark.groupId), startsAt: mark.startsAt, when: mark.startsAt > new Date(now).toISOString() ? listName(mark, words) : startsWords(mark, words) }
}
/** What a Spec or a chain of the lists says of its hour. */
export const hourField = (mark: Mark | undefined, t: Translate, language: Lang): { schedule?: Row } => mark ? { schedule: markLine(mark, t, language) } : {}
const LAUNCHES = ['build.alone', 'chain.launch']
/** The state of one that could be launched, with its hour: to leave it for tonight, or to see its list and take it off. A yes that was given without an hour does not serve with one. */
export function withHour(ref: Ref, state: DecisionStateInput, mark: Mark | undefined): DecisionStateInput {
  const at = state.offers.findIndex(({ id }) => LAUNCHES.includes(id)), ofRef = (id: string, options: Row): OfferDraft => ({ id: `schedule.${id}`, labelKey: `schedule.offer.${id}`, call: { tool: SPECS, args: { action: 'schedule', refs: [ref], options } } })
  if (at < 0) return state
  const offers = mark ? state.offers.map((each, index) => index === at ? { ...each, whyKey: 'schedule.spec.buildingTakesOut' } : each) : [...state.offers]
  offers.splice(at + 1, 0, ...(mark ? [{ ...offer(mark.groupId, 'see'), id: 'schedule.see' }, ofRef('remove', { op: 'remove' })] : [ofRef('tonight', { op: 'add', at: 'tonight' })]))
  return { ...state, offers, ...(mark ? { versionFacts: { ...asRecord(state.versionFacts), h: mark.groupId } } : {}) }
}
export const wordsNow = (t: Translate, language: Lang): Words => scheduleWords(t, language, Date.now(), HERE())

export type { Counts, GroupView, ItemView, Mark, Outcome, PlanLeft, Words }
export const viewOf = (body: unknown): ScheduleView => asRecord(body) as unknown as ScheduleView
